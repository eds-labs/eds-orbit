import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const actors = ["owner", "editor", "viewer"] as const;
type Actor = (typeof actors)[number];

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02.2 Sales customer master", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];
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
    method: "GET" | "POST" | "PATCH",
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
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
  });

  it("authorizes Sales-only identity reuse and scoped customer profiles under concurrent allocation", async () => {
    const directory = await request(
      "editor",
      "GET",
      "customer-partners?q=Synthetic%20supplier",
    );
    expect(directory.statusCode).toBe(200);
    expect(directory.json().items).toEqual([
      { id: sharedPartnerId, name: "Synthetic supplier and customer" },
    ]);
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
});
