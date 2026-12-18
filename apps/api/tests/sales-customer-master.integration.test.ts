import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { offerProvider } from "../src/modules/sales/customer-objects.ts";

const actors = ["owner", "editor", "viewer"] as const;
type Actor = (typeof actors)[number];

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02.2 Sales customer master", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];
  const additionalUsers: string[] = [];
  let workspaceId: string;
  let primary: string;
  let sibling: string;
  let disabled: string;
  let foreign: string;
  let sharedPartnerId: string;
  let foreignPartnerId: string;
  let groupId: string;
  let siblingGroupId: string;

  function request(
    actor: Actor,
    method: "GET" | "POST" | "PATCH" | "PUT",
    path: string,
    payload?: object,
    projectId = primary,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${projectId}/sales/${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "false",
      ORBIT_CRM: "false",
      ORBIT_SALES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    });
    app = await buildServer();
    for (const [index, actor] of actors.entries()) {
      const email = `finance-customer-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Synthetic Sales ${actor}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 30}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const set = response.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(set) ? set : [set])
          .map((value) => value!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic customer master",
        members: {
          create: [...people].map(([role, { id }]) => ({
            userId: id,
            role: role === "owner" ? "owner" : "viewer",
          })),
        },
      },
    });
    workspaceId = workspace.id;
    workspaces.push(workspaceId);
    async function project(
      name: string,
      enabled: boolean,
      workspace = workspaceId,
    ) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId: workspace,
          name,
          ...(workspace === workspaceId
            ? {
                members: {
                  create: (["editor", "viewer"] as const).map((role) => ({
                    userId: people.get(role)!.id,
                    role,
                  })),
                },
              }
            : {}),
        },
      });
      await scoped(workspace, id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: workspace,
            projectId: id,
            moduleId: "sales",
            moduleVersion: "2.0.0",
            enabled,
          },
        }),
      );
      return id;
    }
    primary = await project("Customers", true);
    sibling = await project("Sibling", true);
    disabled = await project("Sales disabled", false);
    const other = await authDb.workspace.create({
      data: { name: "Foreign synthetic customers" },
    });
    workspaces.push(other.id);
    foreign = await project("Foreign Customers", true, other.id);
    const seedPartner = async (
      workspace: string,
      projectId: string,
      name: string,
    ) => {
      const id = randomUUID();
      await scoped(workspace, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id,
            workspaceId: workspace,
            projectId,
            name,
            normalizedName: name.toLowerCase(),
            roles: ["supplier"],
            taxId: "PRIVATE-FINANCE-METADATA",
            emailDomains: ["example.invalid"],
          },
        }),
      );
      return id;
    };
    sharedPartnerId = await seedPartner(
      workspaceId,
      primary,
      "Synthetic supplier and customer",
    );
    foreignPartnerId = await seedPartner(other.id, foreign, "Foreign partner");
    const group = await request("owner", "POST", "customer-groups", {
      code: "RETAIL",
      name: "Retail",
    });
    expect(group.statusCode).toBe(200);
    groupId = group.json().id;
    const otherGroup = await request(
      "owner",
      "POST",
      "customer-groups",
      { code: "RETAIL", name: "Sibling group" },
      sibling,
    );
    expect(otherGroup.statusCode).toBe(200);
    siblingGroupId = otherGroup.json().id;
  });

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: {
        id: {
          in: [...additionalUsers, ...[...people.values()].map(({ id }) => id)],
        },
      },
    });
  });

  it("searches active customer groups by name or code within the Sales project", async () => {
    const groups = await request(
      "owner",
      "GET",
      "customer-groups?q=retail&active=true",
    );
    expect(groups.statusCode).toBe(200);
    expect(groups.json()).toMatchObject({ total: 1, items: [{ id: groupId }] });
    const outside = await request(
      "owner",
      "GET",
      "customer-groups?q=sibling&active=true",
    );
    expect(outside.statusCode).toBe(200);
    expect(outside.json()).toMatchObject({ total: 0, items: [] });
  });

  it("requires independent current Sales and CRM write access for contextual customer creation", async () => {
    const project = await authDb.project.create({
      data: {
        workspaceId,
        name: "Synthetic contextual customer project",
        members: {
          create: { userId: people.get("editor")!.id, role: "viewer" },
        },
      },
    });
    const location = { workspaceId, projectId: project.id };
    await scoped(workspaceId, project.id, (tx) =>
      tx.projectModule.createMany({
        data: ["sales", "crm"].map((moduleId) => ({
          ...location,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        })),
      }),
    );
    const userId = people.get("editor")!.id;
    async function setRoles(
      sales: "editor" | "viewer",
      crm: "editor" | "viewer" | "none",
    ) {
      for (const [moduleId, role] of Object.entries({ sales, crm })) {
        await authDb.projectMemberModuleRole.upsert({
          where: {
            projectId_userId_moduleId: {
              projectId: project.id,
              userId,
              moduleId,
            },
          },
          create: { ...location, userId, moduleId, role },
          update: { role },
        });
      }
    }
    const setCrmEnabled = (enabled: boolean) =>
      scoped(workspaceId, project.id, (tx) =>
        tx.projectModule.updateMany({
          where: { ...location, moduleId: "crm" },
          data: { enabled },
        }),
      );
    const path = "customers/contextual";
    const payload = {
      partnerName: "Synthetic contextual customer",
      partnerKind: "business",
    };
    const attempt = (body: object = payload, target = project.id) =>
      request("editor", "POST", path, body, target);
    async function denied(
      call: ReturnType<typeof attempt>,
      status: number,
      code: string,
    ) {
      const result = await call;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }
    const counts = () =>
      scoped(workspaceId, project.id, async (tx) => ({
        partners: await tx.financeCounterparty.count({ where: location }),
        profiles: await tx.salesCustomerProfile.count({ where: location }),
        numbers: await tx.salesCustomerNumber.count({ where: location }),
        audits: await tx.auditEvent.count({
          where: { ...location, action: "sales.customer_profile.created" },
        }),
      }));
    const originalCrmFlag = process.env.ORBIT_CRM;
    const originalEntitlementMode = process.env.ORBIT_ENTITLEMENT_MODE;
    process.env.ORBIT_CRM = "true";
    try {
      await setRoles("editor", "viewer");
      await denied(attempt(), 403, "FORBIDDEN");
      await setRoles("editor", "none");
      await denied(attempt(), 404, "MODULE_NOT_AVAILABLE");
      await setRoles("viewer", "editor");
      await denied(attempt(), 403, "FORBIDDEN");
      await setRoles("editor", "editor");
      await setCrmEnabled(false);
      await denied(attempt(), 404, "MODULE_DISABLED");
      await setCrmEnabled(true);
      await denied(attempt(payload, foreign), 404, "NOT_FOUND");
      await denied(
        attempt({ partnerId: foreignPartnerId }),
        404,
        "PARTNER_NOT_FOUND",
      );

      for (const moduleId of ["sales", "crm"]) {
        await authDb.organizationModule.upsert({
          where: { workspaceId_moduleId: { workspaceId, moduleId } },
          create: {
            workspaceId,
            moduleId,
            enabled: true,
            changedBy: people.get("owner")!.id,
          },
          update: { enabled: true },
        });
      }
      process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["sales"]),
      }));
      await denied(attempt(), 403, "MODULE_ENTITLEMENT_REQUIRED");
      expect(await counts()).toEqual({
        partners: 0,
        profiles: 0,
        numbers: 0,
        audits: 0,
      });
      setEntitlementsResolver();
      process.env.ORBIT_ENTITLEMENT_MODE = "internal";

      const result = await attempt();
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      const customer = result.json();
      expect(customer).toMatchObject({
        name: payload.partnerName,
        number: 1,
        active: true,
      });
      expect(
        (
          await request(
            "editor",
            "GET",
            `customers/${customer.id}`,
            undefined,
            project.id,
          )
        ).json(),
      ).toEqual(customer);
      expect(await counts()).toEqual({
        partners: 1,
        profiles: 1,
        numbers: 1,
        audits: 1,
      });

      await setRoles("editor", "viewer");
      const normal = await request(
        "editor",
        "POST",
        "customers",
        { partnerName: "Synthetic ordinary sales customer" },
        project.id,
      );
      expect(normal.statusCode, normal.body).toBe(200);
      expect(normal.json().number).toBe(2);
    } finally {
      setEntitlementsResolver();
      if (originalCrmFlag === undefined) delete process.env.ORBIT_CRM;
      else process.env.ORBIT_CRM = originalCrmFlag;
      if (originalEntitlementMode === undefined)
        delete process.env.ORBIT_ENTITLEMENT_MODE;
      else process.env.ORBIT_ENTITLEMENT_MODE = originalEntitlementMode;
    }
  });

  it("authorizes Sales-only identity reuse and scoped customer profiles under concurrent allocation", async () => {
    const directory = await request(
      "editor",
      "GET",
      "customer-partners?q=Synthetic%20supplier",
    );
    expect(directory.statusCode).toBe(200);
    expect(directory.json().items).toEqual([
      {
        id: sharedPartnerId,
        name: "Synthetic supplier and customer",
        kind: null,
        blocked: false,
        exactMatch: false,
        profile: null,
      },
    ]);
    expect(directory.body).not.toContain("PRIVATE-FINANCE-METADATA");
    const duplicate = await request("editor", "POST", "customers", {
      partnerName: "SYNTHETIC SUPPLIER AND CUSTOMER",
    });
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(duplicate.json()).toMatchObject({
      error: { code: "PARTNER_NAME_CONFLICT" },
    });
    const [linked, created] = await Promise.all([
      request("editor", "POST", "customers", {
        partnerId: sharedPartnerId,
        groupId,
        customerSince: "2020-02-29",
        legalForm: "GmbH",
      }),
      request("editor", "POST", "customers", {
        partnerName: "Synthetic B2C",
        website: "https://example.invalid",
      }),
    ]);
    expect(linked.statusCode).toBe(200);
    expect(created.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({
      partnerId: sharedPartnerId,
      active: true,
      version: 1,
      legalForm: "GmbH",
      groupName: "Retail",
    });
    expect(linked.json()).not.toHaveProperty("taxId");
    const existing = await request(
      "editor",
      "GET",
      `customer-partners?${new URLSearchParams({ q: "Synthetic supplier and customer" })}`,
    );
    expect(existing.statusCode, existing.body).toBe(200);
    expect(existing.json().items).toEqual([
      expect.objectContaining({
        id: sharedPartnerId,
        exactMatch: true,
        profile: expect.objectContaining({
          id: linked.json().id,
          number: linked.json().number,
          active: true,
        }),
      }),
    ]);
    expect(existing.body).not.toContain("PRIVATE-FINANCE-METADATA");
    expect([linked.json().number, created.json().number].sort()).toEqual([
      1, 2,
    ]);
    expect(
      (
        await request("editor", "POST", "customers", {
          partnerId: sharedPartnerId,
        })
      ).statusCode,
    ).toBe(409);
    const filtered = await request(
      "editor",
      "GET",
      `customers?q=supplier&groupId=${groupId}&active=true&page=1&pageSize=1`,
    );
    expect(filtered.json()).toMatchObject({
      total: 1,
      items: [{ id: linked.json().id }],
    });
    const page = await request(
      "editor",
      "GET",
      "customers?sort=number&direction=desc&page=2&pageSize=1",
    );
    expect(page.json()).toMatchObject({ total: 2, items: [{ number: 1 }] });
    expect(
      (
        await request(
          "editor",
          "GET",
          `customers/${linked.json().id}`,
          undefined,
          sibling,
        )
      ).statusCode,
    ).toBe(404);
    expect((await request("viewer", "GET", "customers")).statusCode).toBe(403);
    expect(
      (await request("owner", "GET", "customers", undefined, foreign))
        .statusCode,
    ).toBe(404);
    expect(
      (await request("owner", "GET", "customers", undefined, disabled))
        .statusCode,
    ).toBe(404);
  });

  it("protects group and identity references and rejects stale edits while preserving another role", async () => {
    expect(
      (
        await request("owner", "POST", "customers", {
          partnerId: foreignPartnerId,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request("owner", "POST", "customers", {
          partnerName: "Synthetic failed link",
          groupId: siblingGroupId,
        })
      ).statusCode,
    ).toBe(422);
    const list = await request(
      "editor",
      "GET",
      "customers?q=Synthetic%20supplier",
    );
    expect(list.json().items).toHaveLength(1);
    const { id, version } = list.json().items[0];
    const [first, stale] = (
      await Promise.all([
        request("editor", "PATCH", `customers/${id}`, {
          version,
          active: false,
        }),
        request("editor", "PATCH", `customers/${id}`, {
          version,
          active: false,
        }),
      ])
    ).sort((a, b) => a.statusCode - b.statusCode);
    expect(first!.statusCode).toBe(200);
    expect(first!.json()).toMatchObject({
      active: false,
      version: version + 1,
      groupId,
    });
    expect(stale!.statusCode).toBe(409);
    const shared = await scoped(workspaceId, primary, (tx) =>
      tx.financeCounterparty.findUniqueOrThrow({
        where: { id: sharedPartnerId },
      }),
    );
    expect(shared.roles).toContain("supplier");
    const archived = await request(
      "owner",
      "PATCH",
      `customer-groups/${groupId}`,
      { version: 1, active: false },
    );
    expect(archived.statusCode).toBe(200);
    expect(
      (
        await request("owner", "POST", "customers", {
          partnerName: "Synthetic archived group",
          groupId,
        })
      ).statusCode,
    ).toBe(422);
    const retained = await request("editor", "GET", `customers/${id}`);
    expect(retained.json()).toMatchObject({
      active: false,
      groupId,
      groupName: "Retail",
    });
  });

  it("stores customer column preferences per user and project under Sales access", async () => {
    const path = "customers/list-preference";
    const empty = { preference: null };
    const editorPreference = {
      preference: {
        columns: [
          { id: "number", visible: true, width: 110 },
          { id: "name", visible: true, width: 300 },
        ],
        sort: { id: "number", direction: "desc" },
      },
    };
    const ownerPreference = {
      preference: {
        columns: [{ id: "name", visible: true, width: 150 }],
        sort: { id: "name", direction: "asc" },
      },
    };

    for (const actor of ["editor", "owner"] as const) {
      const initial = await request(actor, "GET", path);
      expect(initial.statusCode, initial.body).toBe(200);
      expect(initial.json()).toEqual(empty);
    }
    const saved = await request("editor", "PUT", path, editorPreference);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual(editorPreference);
    expect((await request("owner", "GET", path)).json()).toEqual(empty);
    const ownerSaved = await request("owner", "PUT", path, ownerPreference);
    expect(ownerSaved.statusCode, ownerSaved.body).toBe(200);
    expect(ownerSaved.json()).toEqual(ownerPreference);
    expect((await request("editor", "GET", path)).json()).toEqual(
      editorPreference,
    );
    expect(
      (await request("editor", "GET", path, undefined, sibling)).json(),
    ).toEqual(empty);

    const forbidden = await request("editor", "PUT", path, {
      preference: {
        ...editorPreference.preference,
        columns: [{ id: "taxId", visible: true, width: 110 }],
      },
    });
    expect(forbidden.statusCode).toBe(400);
    expect((await request("editor", "GET", path)).json()).toEqual(
      editorPreference,
    );
    for (const project of [disabled, foreign]) {
      expect(
        (await request("owner", "GET", path, undefined, project)).statusCode,
      ).toBe(404);
      expect(
        (await request("owner", "PUT", path, ownerPreference, project))
          .statusCode,
      ).toBe(404);
    }
    expect((await request("viewer", "GET", path)).statusCode).toBe(403);
    expect(
      (await request("viewer", "PUT", path, editorPreference)).statusCode,
    ).toBe(403);
    expect((await request("editor", "PUT", path, empty)).json()).toEqual(empty);
    expect((await request("editor", "GET", path)).json()).toEqual(empty);
    expect((await request("owner", "GET", path)).json()).toEqual(
      ownerPreference,
    );
  });

  it("uses a fresh native customer in an offer while CRM and Finance are off", async () => {
    const created = await request("editor", "POST", "customers", {
      partnerName: "Synthetic native offer customer",
      defaultCurrency: "CHF",
      defaultBusinessType: "B2C",
    });
    expect(created.statusCode, created.body).toBe(200);
    const customer = created.json();
    const reference = () =>
      scoped(workspaceId, primary, (tx) =>
        tx.crmCompany.findFirst({
          where: { counterpartyId: customer.partnerId },
        }),
      );
    expect(typeof customer.number).toBe("number");
    expect(await reference()).toBeNull();

    const sales = (
      method: "GET" | "POST",
      path: string,
      payload?: object,
      actor: Actor = "editor",
      project = primary,
    ) =>
      app.inject({
        method,
        url: `/api/projects/${project}/finance/sales/${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    const context = await sales("GET", "context");
    expect(context.statusCode, context.body).toBe(200);
    expect(context.json().customers).toContainEqual({
      customerId: customer.id,
      companyId: null,
      name: customer.name,
      number: customer.number,
      formattedNumber: customer.formattedNumber,
    });
    const defaults = await request(
      "editor",
      "GET",
      `offer-defaults?customerId=${customer.id}`,
    );
    expect(defaults.statusCode, defaults.body).toBe(200);
    expect(defaults.json()).toMatchObject({
      defaultBusinessType: "B2C",
      defaultCurrency: "CHF",
    });
    const addresses = await sales(
      "GET",
      `offer-addresses?customerId=${customer.id}`,
    );
    expect(addresses.statusCode, addresses.body).toBe(200);
    expect(addresses.json()).toMatchObject({ name: customer.name, items: [] });
    expect(await reference()).toBeNull();

    const input = {
      customerId: customer.id,
      externalKey: "synthetic-native-customer-offer",
      revision: 1,
      snapshot: {
        recipient: {
          name: customer.name,
          address: "1 Synthetic Street",
          country: "CH",
        },
        lines: [
          {
            description: "Synthetic service",
            unitNet: "30.00",
            quantity: 1,
            taxBasisPoints: 0,
          },
        ],
      },
    };
    expect((await sales("POST", "offers", input, "viewer")).statusCode).toBe(
      403,
    );
    expect(
      (await sales("POST", "offers", input, "owner", sibling)).statusCode,
    ).toBe(404);
    expect(
      (await sales("POST", "offers", input, "owner", disabled)).statusCode,
    ).toBe(404);
    expect(
      (
        await sales("POST", "offers", {
          ...input,
          snapshot: { ...input.snapshot, recipient: undefined },
        })
      ).statusCode,
    ).toBe(422);
    expect(await reference()).toBeNull();

    const [first, replay] = await Promise.all([
      sales("POST", "offers", input),
      sales("POST", "offers", input),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(replay.statusCode, replay.body).toBe(200);
    const offer = first.json();
    expect(replay.json()).toEqual(offer);
    const company = await reference();
    expect(company).toMatchObject({
      id: offer.companyId,
      counterpartyId: customer.partnerId,
    });
    expect(offer.snapshot).toMatchObject({
      businessType: "B2C",
      currency: "CHF",
    });
    const updatedContext = (await sales("GET", "context")).json();
    expect(updatedContext.companies).toContainEqual({
      id: offer.companyId,
      name: customer.name,
    });
    expect(updatedContext.customers).toContainEqual(
      expect.objectContaining({
        customerId: customer.id,
        companyId: offer.companyId,
      }),
    );
    expect(
      (await sales("POST", "offers", { ...input, companyId: offer.companyId }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await request(
          "editor",
          "GET",
          `offer-defaults?companyId=${offer.companyId}&customerId=${customer.id}`,
        )
      ).statusCode,
    ).toBe(400);
    const revision = await sales("POST", "offers", {
      companyId: offer.companyId,
      externalKey: input.externalKey,
      revision: 2,
      snapshot: input.snapshot,
    });
    expect(revision.statusCode, revision.body).toBe(200);
    expect(revision.json()).toMatchObject({
      companyId: offer.companyId,
      snapshot: { businessType: "B2C", currency: "CHF" },
    });
    expect(
      (await sales("POST", `offers/${revision.json().id}/accept`)).statusCode,
    ).toBe(200);
    expect(
      (await sales("POST", `offers/${revision.json().id}/order`)).statusCode,
    ).toBe(200);
    const archived = await request(
      "editor",
      "PATCH",
      `customers/${customer.id}`,
      {
        version: customer.version,
        active: false,
      },
    );
    expect(archived.statusCode, archived.body).toBe(200);
    const archivedDefaults = await request(
      "editor",
      "GET",
      `offer-defaults?customerId=${customer.id}`,
    );
    expect(archivedDefaults.json()).toMatchObject({ customerArchived: true });
    const rejected = await sales("POST", "offers", {
      ...input,
      externalKey: "synthetic-archived-native-customer",
    });
    expect(rejected.statusCode, rejected.body).toBe(409);
    expect(rejected.json()).toMatchObject({
      error: { code: "CUSTOMER_PROFILE_ARCHIVED" },
    });
    expect((await sales("POST", "offers", input)).json()).toEqual(offer);
  });

  it("uses the scoped customer business type and fences new commitments after archival", async () => {
    const profile = await request("editor", "POST", "customers", {
      partnerName: "Synthetic customer default business type",
      defaultBusinessType: "B2C",
    });
    expect(profile.statusCode).toBe(200);
    const customer = profile.json();
    expect(customer.defaultBusinessType).toBe("B2C");

    const { company, legacy } = await scoped(
      workspaceId,
      primary,
      async (tx) => {
        const company = await tx.crmCompany.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: primary,
            name: customer.name,
            externalKey: "synthetic-sales-default-business-type",
            counterpartyId: customer.partnerId,
          },
        });
        const legacyPartner = await tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: primary,
            name: "Synthetic legacy Sales company",
            normalizedName: "synthetic legacy sales company",
            roles: ["customer"],
          },
        });
        const legacy = await tx.crmCompany.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: primary,
            name: legacyPartner.name,
            externalKey: "synthetic-legacy-sales-company",
            counterpartyId: legacyPartner.id,
          },
        });
        return { company, legacy };
      },
    );
    const sales = (path: string, payload: object = {}) =>
      app.inject({
        method: "POST",
        url: `/api/projects/${primary}/finance/sales/${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get("editor")!.cookie,
        },
        payload,
      });
    const update = (version: number, patch: object) =>
      request("editor", "PATCH", `customers/${customer.id}`, {
        version,
        ...patch,
      });
    const defaults = () =>
      request("editor", "GET", `offer-defaults?companyId=${company.id}`);
    const status = (
      response: Awaited<ReturnType<typeof sales>>,
      code: string,
    ) => {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { code } });
    };
    const snapshot = {
      currency: "EUR",
      recipient: {
        name: company.name,
        address: "1 Synthetic Street",
        country: "DE",
      },
      lines: [
        {
          description: "Synthetic service",
          unitNet: "30.00",
          quantity: 1,
          taxBasisPoints: 0,
        },
      ],
    };
    const input = {
      companyId: company.id,
      externalKey: "synthetic-inherited-customer-type",
      revision: 1,
      snapshot,
    };
    const inheritedRequest = { ...input, expectedDefaultBusinessType: "B2C" };
    expect((await defaults()).json()).toMatchObject({
      defaultBusinessType: "B2C",
    });
    const initial = await sales("offers", inheritedRequest);
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json().snapshot.businessType).toBe("B2C");

    const explicit = await sales("offers", {
      ...input,
      externalKey: "synthetic-explicit-customer-type",
      expectedDefaultBusinessType: "B2C",
      snapshot: { ...snapshot, businessType: "B2B" },
    });
    expect(explicit.statusCode, explicit.body).toBe(200);
    expect(explicit.json().snapshot.businessType).toBe("B2B");

    const legacyDraft = {
      ...input,
      companyId: legacy.id,
      externalKey: "synthetic-legacy-offer",
    };
    const missing = await sales("offers", legacyDraft);
    expect(missing.statusCode).toBe(422);
    expect(missing.json()).toMatchObject({
      error: { code: "OFFER_BUSINESS_TYPE_REQUIRED" },
    });
    const legacyOffer = await sales("offers", {
      ...legacyDraft,
      snapshot: { ...snapshot, businessType: "B2B" },
    });
    expect(legacyOffer.statusCode, legacyOffer.body).toBe(200);

    const change = await update(customer.version, {
      defaultBusinessType: "B2B",
    });
    expect(change.statusCode, change.body).toBe(200);
    expect((await defaults()).json()).toMatchObject({
      defaultBusinessType: "B2B",
    });
    status(
      await sales("offers", {
        ...inheritedRequest,
        externalKey: "synthetic-stale-customer-default",
      }),
      "CUSTOMER_BUSINESS_TYPE_CHANGED",
    );
    const revision = await sales("offers", { ...input, revision: 2 });
    expect(revision.statusCode, revision.body).toBe(200);
    expect(revision.json().snapshot.businessType).toBe("B2C");
    const revisionId = revision.json().id;
    const committed = await sales(`offers/${explicit.json().id}/accept`);
    expect(committed.statusCode, committed.body).toBe(200);

    const archive = await update(change.json().version, { active: false });
    expect(archive.statusCode, archive.body).toBe(200);
    expect((await defaults()).json()).toMatchObject({ customerArchived: true });
    status(
      await sales("offers", {
        ...input,
        externalKey: "synthetic-archived-customer-offer",
        snapshot: { ...snapshot, businessType: "B2B" },
      }),
      "CUSTOMER_PROFILE_ARCHIVED",
    );
    status(
      await sales(`offers/${revisionId}/accept`),
      "CUSTOMER_PROFILE_ARCHIVED",
    );
    const retry = await sales("offers", inheritedRequest);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().id).toBe(initial.json().id);
    expect(retry.json().snapshot.businessType).toBe("B2C");

    const confirmedId = committed.json().id;
    expect((await sales(`offers/${confirmedId}/accept`)).statusCode).toBe(200);
    const order = await sales(`offers/${confirmedId}/order`);
    expect(order.statusCode, order.body).toBe(200);
    const restored = await update(archive.json().version, {
      active: true,
      defaultBusinessType: null,
    });
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json().defaultBusinessType).toBeNull();
    expect((await sales(`offers/${revisionId}/accept`)).statusCode).toBe(200);
  });

  it("pins private delivery details through offer revisions, orders and delivery records", async () => {
    const deliveryTerms = "Use the staffed receiving point";
    const dispatchInstructions = "Private note: call internal receiving desk";
    const created = await request("editor", "POST", "customers", {
      partnerName: "Synthetic delivery customer",
      deliveryTerms,
      dispatchInstructions,
    });
    expect(created.statusCode, created.body).toBe(200);
    const customer = created.json();
    const company = await scoped(workspaceId, primary, (tx) =>
      tx.crmCompany.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId: primary,
          name: customer.name,
          externalKey: "synthetic-delivery-details",
          counterpartyId: customer.partnerId,
        },
      }),
    );
    const sales = (
      method: "GET" | "POST",
      path: string,
      payload?: object,
      actor: Actor = "editor",
    ) =>
      app.inject({
        method,
        url: `/api/projects/${primary}/finance/sales/${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    const endpoint = `customers/${customer.id}/delivery-defaults`;
    const editable = await request("editor", "GET", endpoint);
    expect(editable.statusCode, editable.body).toBe(200);
    expect(editable.headers["cache-control"]).toBe("private, no-store");
    expect(editable.json()).toEqual({
      version: customer.version,
      deliveryTerms,
      dispatchInstructions,
    });
    expect((await request("viewer", "GET", endpoint)).statusCode).toBe(403);
    expect(
      (await request("owner", "GET", endpoint, undefined, sibling)).statusCode,
    ).toBe(404);
    expect(
      (await request("owner", "GET", endpoint, undefined, disabled)).statusCode,
    ).toBe(404);
    expect((await request("editor", "GET", "customers")).body).not.toContain(
      dispatchInstructions,
    );
    expect(
      (
        await request("editor", "GET", `offer-defaults?companyId=${company.id}`)
      ).json().deliveryDefaults,
    ).toEqual(editable.json());

    const input = {
      companyId: company.id,
      externalKey: "synthetic-private-delivery-details",
      revision: 1,
      deliverySelection: { expectedProfileVersion: customer.version },
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        recipient: {
          name: customer.name,
          address: "1 Synthetic Street",
          country: "DE",
        },
        lines: [
          {
            description: "Synthetic service",
            unitNet: "30.00",
            quantity: 1,
            taxBasisPoints: 0,
          },
        ],
      },
    };
    const first = await sales("POST", "offers", input);
    expect(first.statusCode, first.body).toBe(200);
    const firstId = first.json().id;
    expect(first.body).not.toContain(dispatchInstructions);
    const detail = await sales("GET", `records/offer/${firstId}`);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().deliveryDetails).toEqual({
      deliveryTerms,
      dispatchInstructions,
    });
    expect(
      (await sales("GET", `records/offer/${firstId}`, undefined, "viewer"))
        .statusCode,
    ).toBe(403);

    const updated = await request(
      "editor",
      "PATCH",
      `customers/${customer.id}`,
      {
        version: customer.version,
        dispatchInstructions: "Changed customer note",
        deliveryTerms: null,
      },
    );
    expect(updated.statusCode, updated.body).toBe(200);
    const retry = await sales("POST", "offers", input);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().id).toBe(firstId);
    expect(
      (
        await sales("POST", "offers", {
          ...input,
          deliverySelection: { dispatchInstructions: null },
        })
      ).statusCode,
    ).toBe(409);
    const stale = await sales("POST", "offers", {
      ...input,
      externalKey: "synthetic-stale-delivery-defaults",
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("CUSTOMER_DELIVERY_DEFAULTS_CHANGED");
    expect(
      (
        await sales("POST", "offers", {
          ...input,
          externalKey: "synthetic-bad-delivery-text",
          deliverySelection: { dispatchInstructions: "x".repeat(1001) },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await sales("POST", "offers", {
          ...input,
          externalKey: "synthetic-empty-delivery-text",
          deliverySelection: { dispatchInstructions: "   " },
        })
      ).statusCode,
    ).toBe(400);
    const newCustomerDefaults = await sales("POST", "offers", {
      ...input,
      externalKey: "synthetic-new-delivery-defaults",
      deliverySelection: { expectedProfileVersion: updated.json().version },
    });
    expect(newCustomerDefaults.statusCode, newCustomerDefaults.body).toBe(200);
    expect(
      (
        await sales("GET", `records/offer/${newCustomerDefaults.json().id}`)
      ).json().deliveryDetails,
    ).toEqual({
      deliveryTerms: null,
      dispatchInstructions: "Changed customer note",
    });

    const second = await sales("POST", "offers", {
      ...input,
      revision: 2,
      deliverySelection: { deliveryTerms: "Use the north gate" },
    });
    expect(second.statusCode, second.body).toBe(200);
    const secondId = second.json().id;
    expect(
      (await sales("GET", `records/offer/${secondId}`)).json().deliveryDetails,
    ).toEqual({ deliveryTerms: "Use the north gate", dispatchInstructions });
    const third = await sales("POST", "offers", {
      ...input,
      revision: 3,
      deliverySelection: { dispatchInstructions: null },
    });
    expect(third.statusCode, third.body).toBe(200);
    const thirdId = third.json().id;
    expect(
      (await sales("GET", `records/offer/${thirdId}`)).json().deliveryDetails,
    ).toEqual({
      deliveryTerms: "Use the north gate",
      dispatchInstructions: null,
    });

    const orderOffer = await sales("POST", "offers", {
      ...input,
      externalKey: "synthetic-order-delivery-details",
      deliverySelection: { deliveryTerms, dispatchInstructions },
    });
    expect(orderOffer.statusCode, orderOffer.body).toBe(200);
    const orderOfferId = orderOffer.json().id;
    const portalView = await scoped(workspaceId, primary, (tx) =>
      offerProvider.resolve(
        tx,
        {
          workspaceId,
          projectId: primary,
          userId: people.get("editor")!.id,
          role: "editor",
        },
        company.id,
        orderOfferId,
        people.get("owner")!.id,
      ),
    );
    expect(JSON.stringify(portalView)).not.toContain(dispatchInstructions);
    expect(JSON.stringify(portalView)).not.toContain(deliveryTerms);
    expect(
      (await sales("POST", `offers/${orderOfferId}/accept`)).statusCode,
    ).toBe(200);
    const order = await sales("POST", `offers/${orderOfferId}/order`);
    expect(order.statusCode, order.body).toBe(200);
    const { id: orderId } = order.json();
    const orderView = await sales("GET", `orders/${orderId}`);
    expect(orderView.statusCode, orderView.body).toBe(200);
    const orderDetail = await sales("GET", `records/order/${orderId}`);
    expect(orderDetail.json().deliveryDetails).toEqual({
      deliveryTerms,
      dispatchInstructions,
    });
    const delivery = await sales("POST", `orders/${orderId}/deliver`, {
      externalKey: "synthetic-delivery-details-delivery",
      deliveredOn: "2026-11-25",
      lines: [{ lineId: orderView.json().lines[0].id, quantity: 1 }],
    });
    expect(delivery.statusCode, delivery.body).toBe(200);
    const deliveryDetail = await sales(
      "GET",
      `records/delivery/${delivery.json().id}`,
    );
    expect(deliveryDetail.json().deliveryDetails).toEqual({
      deliveryTerms,
      dispatchInstructions,
    });
  });

  it("keeps employee assignment owner-managed and bound to live Sales project eligibility", async () => {
    const editor = people.get("editor")!.id;
    const owner = people.get("owner")!.id;
    const viewer = people.get("viewer")!.id;
    async function memberIn(projectId: string, banned = false) {
      const id = randomUUID();
      await authDb.user.create({
        data: {
          id,
          name: "Private Synthetic employee candidate",
          email: `sales-assignee-${id}@example.invalid`,
          banned,
        },
      });
      additionalUsers.push(id);
      await authDb.workspaceMember.create({
        data: { workspaceId, userId: id, role: "viewer" },
      });
      await authDb.projectMember.create({
        data: { workspaceId, projectId, userId: id, role: "editor" },
      });
      return id;
    }
    const outOfProject = await memberIn(sibling);
    const banned = await memberIn(primary, true);
    const options = () => request("owner", "GET", "customer-assignees");
    const eligible = await options();
    expect(eligible.statusCode, eligible.body).toBe(200);
    expect(eligible.json().items).toEqual([
      { userId: editor, name: "Synthetic Sales editor" },
      { userId: owner, name: "Synthetic Sales owner" },
    ]);
    expect(
      (await request("editor", "GET", "customer-assignees")).statusCode,
    ).toBe(403);
    expect(
      (await request("viewer", "GET", "customer-assignees")).statusCode,
    ).toBe(403);
    expect(
      (await request("owner", "GET", "customer-assignees", undefined, foreign))
        .statusCode,
    ).toBe(404);

    const unauthorizedCreate = await request("editor", "POST", "customers", {
      partnerName: "Synthetic assigned customer",
      assignedEmployeeUserId: editor,
    });
    expect(unauthorizedCreate.statusCode).toBe(403);
    const created = await request("owner", "POST", "customers", {
      partnerName: "Synthetic assigned customer",
      assignedEmployeeUserId: editor,
    });
    expect(created.statusCode, created.body).toBe(200);
    const { id, version } = created.json();
    const customer = `customers/${id}`;
    const expectedEmployee = { userId: editor, name: "Synthetic Sales editor" };
    expect(created.json()).toMatchObject({
      assignedEmployee: expectedEmployee,
    });
    expect(created.json()).not.toHaveProperty("assignedEmployeeUserId");
    expect((await request("editor", "GET", customer)).json()).toMatchObject({
      assignedEmployee: expectedEmployee,
    });
    expect(
      (
        await request(
          "editor",
          "GET",
          "customers?q=Synthetic%20assigned%20customer",
        )
      ).json(),
    ).toMatchObject({
      items: [{ assignedEmployee: expectedEmployee }],
    });
    expect(
      (
        await request("editor", "PATCH", customer, {
          version,
          assignedEmployeeUserId: null,
        })
      ).statusCode,
    ).toBe(403);
    for (const userId of [outOfProject, viewer, banned, randomUUID()]) {
      const blocked = await request("owner", "PATCH", customer, {
        version,
        assignedEmployeeUserId: userId,
      });
      expect(blocked.statusCode, blocked.body).toBe(422);
      expect(blocked.json()).toMatchObject({
        error: { code: "CUSTOMER_EMPLOYEE_NOT_AVAILABLE" },
      });
    }

    await authDb.projectMemberModuleRole.createMany({
      data: [
        {
          workspaceId,
          projectId: primary,
          userId: editor,
          moduleId: "sales",
          role: "viewer",
        },
        {
          workspaceId,
          projectId: primary,
          userId: viewer,
          moduleId: "sales",
          role: "editor",
        },
      ],
    });
    expect((await options()).json().items).toEqual([
      { userId: owner, name: "Synthetic Sales owner" },
      { userId: viewer, name: "Synthetic Sales viewer" },
    ]);
    const stale = await request("owner", "GET", customer);
    expect(stale.json()).toMatchObject({
      version,
      assignedEmployee: { unavailable: true },
    });
    expect(stale.body).not.toContain(editor);
    expect(stale.body).not.toContain("Synthetic Sales editor");
    expect((await request("editor", "GET", customer)).statusCode).toBe(403);
    const unrelated = await request("viewer", "PATCH", customer, {
      version,
      legalForm: "Synthetic LLC",
    });
    expect(unrelated.statusCode, unrelated.body).toBe(200);
    const conflicting = await request("owner", "PATCH", customer, {
      version,
      assignedEmployeeUserId: viewer,
    });
    expect(conflicting.statusCode).toBe(409);
    const reassigned = await request("owner", "PATCH", customer, {
      version: unrelated.json().version,
      assignedEmployeeUserId: viewer,
    });
    expect(reassigned.statusCode, reassigned.body).toBe(200);
    expect(reassigned.json()).toMatchObject({
      assignedEmployee: { userId: viewer, name: "Synthetic Sales viewer" },
    });
    const clear = await request("owner", "PATCH", customer, {
      version: reassigned.json().version,
      assignedEmployeeUserId: null,
    });
    expect(clear.statusCode).toBe(200);
    expect(clear.json()).toMatchObject({ assignedEmployee: null });

    const replaceable = await memberIn(primary);
    const assigned = await request("owner", "PATCH", customer, {
      version: clear.json().version,
      assignedEmployeeUserId: replaceable,
    });
    expect(assigned.statusCode, assigned.body).toBe(200);
    await authDb.user.delete({ where: { id: replaceable } });
    expect((await request("owner", "GET", customer)).json()).toMatchObject({
      assignedEmployee: null,
    });
  });
});
