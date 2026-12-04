import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import {
  contractsPartnerHistoryView,
  type ContractsPartnerHistory,
} from "../../../packages/schemas/src/contracts-partner-history.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type { StockPurchaseOrderReleasePreview } from "../../../packages/schemas/src/purchasing-delivery-days.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import type { SupplierAgreementView } from "../../../packages/schemas/src/purchasing-supplier-agreement.ts";
import { makeAuth } from "../src/auth.ts";
import {
  approveContractRevision,
  createContract,
} from "../src/modules/contracts/service.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const privateTitle = "Synthetic contract granted only to another reader";
const privateWording = "Synthetic confidential contract terms";
const fixedCreatedAt = "2026-03-15T10:11:12.123Z";
const actors = ["owner", "editor", "viewer", "outsider"] as const;
type Actor = (typeof actors)[number];

async function linkedPartner(
  tx: DbTx,
  tenant: Pick<Scope, "workspaceId" | "projectId">,
  key: string,
) {
  const identity = await tx.financeCounterparty.create({
    data: {
      ...tenant,
      id: randomUUID(),
      name: `Synthetic contract party ${key}`,
      normalizedName: `synthetic contract party ${key}`,
      roles: ["customer", "supplier"],
    },
  });
  const company = await tx.crmCompany.create({
    data: {
      ...tenant,
      id: randomUUID(),
      counterpartyId: identity.id,
      externalKey: key,
      name: identity.name,
    },
  });
  return { partnerId: identity.id, companyId: company.id };
}
type Partner = Awaited<ReturnType<typeof linkedPartner>>;

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Contracts history by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let scope: Scope;
  let disabledProject: string;
  let siblingPartner: Partner;
  let foreignPartner: Partner;
  let foreignProject: string;
  let partner: Partner;
  let unrelatedPartner: Partner;
  let unlinkedPartner: string;
  let supplierId: string;
  let customerId: string;
  let restrictedId: string;
  let noReaderOwnerId: string;
  let unrelatedId: string;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];

  function call(
    source: string,
    {
      actor = "owner",
      projectId = scope.projectId,
    }: { actor?: Actor; projectId?: string } = {},
  ) {
    return app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/finance/contracts${source}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
    });
  }

  function history(
    query = "",
    {
      partnerId = partner.partnerId,
      ...options
    }: { actor?: Actor; projectId?: string; partnerId?: string } = {},
  ) {
    return call(
      `/partners/${partnerId}/history${query ? `?${query}` : ""}`,
      options,
    );
  }

  async function page(
    response: ReturnType<typeof history>,
  ): Promise<ContractsPartnerHistory> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.body).not.toContain(privateWording);
    return contractsPartnerHistoryView.parse(result.json());
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_CONTRACTS: "true",
      ORBIT_PURCHASING: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_CRM: "false",
      ORBIT_FINANCE: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();

    for (const [index, actor] of actors.entries()) {
      const email = `ap02-contract-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Contract history ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 70}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode, result.body).toBe(200);
      const cookies = result.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const owner = people.get("owner")!.id;
    const editor = people.get("editor")!.id;
    const viewer = people.get("viewer")!.id;
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic Contract history workspace",
        members: {
          create: (
            [
              { userId: owner, role: "owner" },
              { userId: editor, role: "viewer" },
              { userId: viewer, role: "viewer" },
            ] as const
          ).map((member) => ({ ...member })),
        },
      },
    });
    workspaces.push(workspace.id);

    async function project(name: string, enabled: boolean) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name,
          members: {
            create: [
              { userId: editor, role: "editor" },
              { userId: viewer, role: "viewer" },
            ],
          },
        },
      });
      await scoped(workspace.id, id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: workspace.id,
            projectId: id,
            moduleId: "contracts",
            moduleVersion: "1.0.0",
            enabled,
          },
        }),
      );
      return id;
    }

    scope = {
      workspaceId: workspace.id,
      projectId: await project("Contract history", true),
      userId: owner,
      role: "owner",
    };
    const siblingProject = await project("Sibling project", true);
    disabledProject = await project("Contracts disabled", false);
    const foreign = await authDb.workspace.create({
      data: {
        name: "Foreign Contracts tenant",
        projects: { create: { name: "Foreign Contracts project" } },
      },
      include: { projects: true },
    });
    workspaces.push(foreign.id);
    foreignProject = foreign.projects[0]!.id;
    siblingPartner = await scoped(scope.workspaceId, siblingProject, (tx) =>
      linkedPartner(
        tx,
        { workspaceId: scope.workspaceId, projectId: siblingProject },
        "sibling",
      ),
    );
    foreignPartner = await scoped(foreign.id, foreignProject, (tx) =>
      linkedPartner(
        tx,
        { workspaceId: foreign.id, projectId: foreignProject },
        "foreign",
      ),
    );

    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const tenant = {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
      };
      partner = await linkedPartner(tx, tenant, "target");
      unrelatedPartner = await linkedPartner(tx, tenant, "unrelated");
      unlinkedPartner = (
        await tx.financeCounterparty.create({
          data: {
            ...tenant,
            id: randomUUID(),
            name: "Contract partner without a company",
            normalizedName: "contract partner without a company",
            roles: ["supplier"],
          },
        })
      ).id;
      await tx.financeCounterparty.update({
        where: { id: partner.partnerId },
        data: { blockedAt: new Date(fixedCreatedAt) },
      });

      async function create(
        companyId: string,
        kind: "supplier" | "customer",
        title: string,
        creator: Scope,
        readers: string[],
        createdAt = fixedCreatedAt,
      ) {
        const row = await createContract(tx, creator, {
          companyId,
          kind,
          title,
          responsibleId: creator.userId,
          readerIds: readers,
        });
        await tx.financeContract.update({
          where: { id: row.id },
          data: { createdAt: new Date(createdAt) },
        });
        return row.id;
      }

      supplierId = await create(
        partner.companyId,
        "supplier",
        "Supplier agreement",
        scope,
        [owner, editor],
      );
      customerId = await create(
        partner.companyId,
        "customer",
        "Customer agreement",
        scope,
        [owner, editor],
      );
      restrictedId = await create(
        partner.companyId,
        "supplier",
        privateTitle,
        scope,
        [owner],
        "2026-04-04T11:12:13.456Z",
      );
      noReaderOwnerId = await create(
        partner.companyId,
        "customer",
        "Editor-only agreement",
        { ...scope, userId: editor, role: "editor" },
        [editor],
        "2026-03-01T10:11:12.123Z",
      );
      unrelatedId = await create(
        unrelatedPartner.companyId,
        "supplier",
        "Another party agreement",
        scope,
        [owner, editor],
      );

      const revision = (version: number, deadlineLocal: string) => ({
        version,
        wording: privateWording,
        deadlineLocal,
        timeZone: "Europe/Berlin",
        confirmed: true,
      });
      await approveContractRevision(
        tx,
        scope,
        supplierId,
        revision(1, "2026-09-10T09:30"),
      );
      await approveContractRevision(
        tx,
        scope,
        supplierId,
        revision(2, "2026-10-10T09:30"),
      );

      // A stale/corrupt same-project pointer cannot expose another contract's revision.
      const wrongRevision = await approveContractRevision(
        tx,
        scope,
        restrictedId,
        revision(1, "2026-09-17T09:30"),
      );
      await tx.financeContract.update({
        where: { id: customerId },
        data: { activeRevisionId: wrongRevision.id },
      });
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
  });

  it("pages only granted supplier and customer contracts for the archived partner", async () => {
    const ids = [supplierId, customerId, noReaderOwnerId];
    const expected = [...ids.slice(0, 2)].sort().reverse().concat(ids[2]!);
    const result: ContractsPartnerHistory["items"] = [];
    let cursor = new URLSearchParams({ limit: "1" });
    for (const id of expected) {
      const next = await page(history(cursor.toString(), { actor: "editor" }));
      expect(next.items.map((row) => row.id)).toEqual([id]);
      expect(next).not.toHaveProperty("count");
      result.push(...next.items);
      if (id === expected.at(-1)) {
        expect(next.next).toBeNull();
      } else {
        expect(next.next).toEqual({ createdAt: fixedCreatedAt, id });
        cursor = new URLSearchParams({
          limit: "1",
          afterCreatedAt: next.next!.createdAt,
          afterId: next.next!.id,
        });
      }
    }
    expect(result.find(({ id }) => id === supplierId)).toStrictEqual({
      id: supplierId,
      kind: "supplier",
      title: "Supplier agreement",
      createdAt: fixedCreatedAt,
      activeRevision: {
        number: 2,
        deadlineAt: "2026-10-10T07:30:00.000Z",
        timeZone: "Europe/Berlin",
      },
    });
    expect(result.find(({ id }) => id === customerId)).toMatchObject({
      kind: "customer",
      activeRevision: null,
    });
    expect(JSON.stringify(result)).not.toContain(privateTitle);
    const ownerPage = await page(history());
    expect(ownerPage.items.map(({ id }) => id)).not.toContain(noReaderOwnerId);
    expect(ownerPage.items.map(({ id }) => id)).toContain(restrictedId);
    expect(
      ownerPage.items.find(({ id }) => id === customerId)?.activeRevision,
    ).toBeNull();
    expect(ownerPage.items.map(({ id }) => id)).not.toContain(unrelatedId);
    const unrelatedPage = await page(
      history("", { partnerId: unrelatedPartner.partnerId }),
    );
    expect(unrelatedPage.items.map(({ id }) => id)).toEqual([unrelatedId]);
  });

  it("rechecks the exact contract for reader and module grants with the same session", async () => {
    const existing = await call(`/${supplierId}`, { actor: "editor" });
    expect(existing.statusCode, existing.body).toBe(200);
    expect(existing.headers["cache-control"]).toBe("private, no-store");
    expect(existing.body).toContain(privateWording);
    expect(
      (await call(`/${restrictedId}`, { actor: "editor" })).statusCode,
    ).toBe(404);

    const editor = people.get("editor")!.id;
    try {
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        tx.financeContract.update({
          where: { id: supplierId },
          data: { readerIds: [scope.userId] },
        }),
      );
      const remaining = await page(history("", { actor: "editor" }));
      expect(remaining.items.map(({ id }) => id)).not.toContain(supplierId);
      expect(
        (await call(`/${supplierId}`, { actor: "editor" })).statusCode,
      ).toBe(404);
    } finally {
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        tx.financeContract.update({
          where: { id: supplierId },
          data: { readerIds: [scope.userId, editor] },
        }),
      );
    }

    const member = {
      projectId: scope.projectId,
      userId: editor,
      moduleId: "contracts",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...member, workspaceId: scope.workspaceId, role: "viewer" },
    });
    try {
      expect((await history("", { actor: "editor" })).statusCode).toBe(403);
      expect(
        (await call(`/${supplierId}`, { actor: "editor" })).statusCode,
      ).toBe(403);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: member },
      });
    }
  });

  it("validates paging and fences independent Contracts entitlements and tenant access", async () => {
    for (const options of [
      { partnerId: siblingPartner.partnerId },
      { partnerId: foreignPartner.partnerId },
      { partnerId: unlinkedPartner },
      { partnerId: randomUUID() },
      { projectId: foreignProject },
      { actor: "outsider" as const },
    ]) {
      const denied = await history("", options);
      expect(denied.statusCode, denied.body).toBe(404);
      expect(denied.body).not.toContain(privateTitle);
    }
    expect((await history("", { actor: "viewer" })).statusCode).toBe(403);
    expect((await call(`/${supplierId}`, { actor: "viewer" })).statusCode).toBe(
      403,
    );
    const disabled = await history("", { projectId: disabledProject });
    expect(disabled.statusCode).toBe(404);
    expect(disabled.json()).toMatchObject({
      error: { code: "MODULE_DISABLED" },
    });
    for (const query of [
      "limit=101",
      "limit=0",
      `afterId=${supplierId}`,
      "afterCreatedAt=bad-date",
      "unknown=field",
    ])
      expect((await history(query)).statusCode).toBe(400);

    const grant = defaultEntitlements();
    const { contracts: _contracts, ...modules } = grant.license!.modules;
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set(
        [...grant.modulesAllowed!].filter((module) => module !== "contracts"),
      ),
      license: { ...grant.license!, modules },
    }));
    try {
      expect((await history()).statusCode).toBe(403);
      expect((await call(`/${supplierId}`)).statusCode).toBe(403);
    } finally {
      setEntitlementsResolver();
    }
  });

  it("binds a supplier to an exact readable approved agreement revision", async () => {
    const grant = defaultEntitlements();
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set([...grant.modulesAllowed!, "purchasing"]),
      license: {
        ...grant.license!,
        modules: { ...grant.license!.modules, purchasing: "active" },
      },
    }));
    const purchasingId = randomUUID();
    const update = (version: number, revisionId: string | null) =>
      request("PUT", { version, revisionId });
    const path = `/api/projects/${scope.projectId}/purchasing/suppliers/${purchasingId}/agreement`;
    const request = (
      method: "GET" | "PUT",
      payload?: object,
      actor: Actor = "owner",
    ) =>
      app.inject({
        method,
        url: path,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        ...(payload && { payload }),
      });
    const approve = (contractId: string, version: number) =>
      scoped(scope.workspaceId, scope.projectId, (tx) =>
        approveContractRevision(tx, scope, contractId, {
          version,
          wording: privateWording,
          deadlineLocal: "2027-01-30T12:00",
          timeZone: "Europe/Berlin",
          confirmed: true,
        }),
      );
    try {
      const earlier = await scoped(
        scope.workspaceId,
        scope.projectId,
        async (tx) => {
          await tx.projectModule.createMany({
            data: ["purchasing", "inventory"].map((moduleId) => ({
              projectId: scope.projectId,
              workspaceId: scope.workspaceId,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          });
          // Earlier cases exercise history for a blocked party. The test
          // below creates new warehouse commitments for the eligible supplier.
          await tx.financeCounterparty.updateMany({
            where: {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              id: partner.partnerId,
            },
            data: { blockedAt: null, version: { increment: 1 } },
          });
          await tx.purchasingSupplier.create({
            data: {
              id: purchasingId,
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              partnerId: partner.partnerId,
              number: 1,
            },
          });
          return tx.financeContractRevision.findFirstOrThrow({
            where: {
              projectId: scope.projectId,
              contractId: supplierId,
              number: 1,
            },
          });
        },
      );
      const other = await approve(unrelatedId, 1);
      const initial = await request("GET");
      expect(initial.statusCode, initial.body).toBe(200);
      expect(initial.headers["cache-control"]).toBe("private, no-store");
      expect(initial.body).not.toContain(privateWording);
      const { choices, version } = initial.json();
      expect(choices.map((choice: { title: string }) => choice.title)).toEqual([
        "Supplier agreement",
        privateTitle,
      ]);
      const selected = choices.find(
        (choice: { title: string }) => choice.title === "Supplier agreement",
      );
      expect(selected).toMatchObject({ number: 2, active: true });
      expect((await request("GET", undefined, "editor")).statusCode).toBe(403);
      expect((await update(version, earlier.id)).json()).toMatchObject({
        error: { code: "SUPPLIER_AGREEMENT_SUPERSEDED" },
      });
      expect((await update(version, other.id)).statusCode).toBe(404);

      const linked = await update(version, selected.revisionId);
      expect(linked.statusCode, linked.body).toBe(200);
      expect(linked.json()).toMatchObject({
        version: version + 1,
        linked: true,
        current: selected,
      });
      expect((await update(version, null)).json()).toMatchObject({
        error: { code: "VERSION_CONFLICT" },
      });

      const buying = (
        method: "GET" | "POST",
        pathname: string,
        payload?: object,
      ) =>
        app.inject({
          method,
          url: `/api/projects/${scope.projectId}${pathname}`,
          headers: {
            origin: process.env.APP_ORIGIN!,
            cookie: people.get("owner")!.cookie,
          },
          ...(payload && { payload }),
        });
      async function success<T>(
        operation: ReturnType<typeof buying>,
      ): Promise<T> {
        const response = await operation;
        expect(response.statusCode, response.body).toBe(200);
        return response.json<T>();
      }
      const article = await success<{ id: string }>(
        buying("POST", "/inventory/articles", {
          sku: "AP02-DATED-AGREEMENT",
          name: "Synthetic dated agreement article",
          baseUnitCode: "piece",
          location: "Agreement fixture bay",
          activate: true,
        }),
      );
      const sources = `/purchasing/suppliers/${purchasingId}/sources`;
      const source = await success<{ id: string; version: number }>(
        buying("POST", sources, {
          articleId: article.id,
          supplierSku: "AGREEMENT-01",
        }),
      );
      const price = await success<{ id: string; sourceVersion: number }>(
        buying("POST", `${sources}/${source.id}/prices`, {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "12",
          validFrom: "2026-11-01",
        }),
      );
      const draftInput = (priceOn: string) =>
        success<{ id: string }>(
          buying("POST", "/purchasing/order-drafts", {
            requestId: randomUUID(),
            supplierId: purchasingId,
            currency: "EUR",
            priceOn,
            lines: [
              {
                sourceId: source.id,
                expectedSourceVersion: price.sourceVersion,
                expectedPriceId: price.id,
                unitCode: "piece",
                quantity: "1",
              },
            ],
          }),
        );
      const preview = (id: string) =>
        success<StockPurchaseOrderReleasePreview>(
          buying("GET", `/purchasing/order-drafts/${id}/issue-amounts`),
        );
      const draft = await draftInput("2026-12-03");
      expect((await preview(draft.id)).agreement).toBeUndefined();
      const validFrom = "2026-12-01";
      const validUntil = "2026-12-03";
      const datedUpdate = {
        version: version + 1,
        revisionId: selected.revisionId,
      };
      expect(
        (await request("PUT", { ...datedUpdate, validUntil })).json(),
      ).toMatchObject({
        error: { code: "SUPPLIER_AGREEMENT_VALIDITY_INVALID" },
      });
      expect(
        (
          await request("PUT", {
            ...datedUpdate,
            validFrom: validUntil,
            validUntil: validFrom,
          })
        ).json(),
      ).toMatchObject({
        error: { code: "SUPPLIER_AGREEMENT_VALIDITY_INVALID" },
      });
      const dated = await success<SupplierAgreementView>(
        request("PUT", { ...datedUpdate, validFrom, validUntil }),
      );
      expect(dated.current).toMatchObject({ validFrom, validUntil });
      expect(
        (await preview((await draftInput("2026-11-30")).id)).agreement,
      ).toBeUndefined();
      expect(
        (await preview((await draftInput("2026-12-04")).id)).agreement,
      ).toBeUndefined();
      const firstDay = await draftInput(validFrom);
      expect((await preview(firstDay.id)).agreement).toMatchObject({
        validFrom,
        validUntil,
      });
      const reviewed = await preview(draft.id);
      expect(reviewed.agreement).toMatchObject({
        revisionId: selected.revisionId,
        validFrom,
        validUntil,
        priceOn: validUntil,
      });
      const latest = await success<SupplierAgreementView>(
        request("PUT", {
          version: dated.version,
          revisionId: selected.revisionId,
          validFrom: "2026-11-30",
        }),
      );
      const issue = `/purchasing/order-drafts/${draft.id}/issue`;
      const approval = {
        requestId: randomUUID(),
        expectedSupplierVersion: reviewed.supplierVersion,
        agreementRevisionId: selected.revisionId,
        shipTo: {
          name: "Synthetic consignee",
          street: "1 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      };
      const stale = await buying("POST", issue, approval);
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "PURCHASE_SUPPLIER_AGREEMENT_CHANGED" },
      });
      approval.expectedSupplierVersion = (
        await preview(draft.id)
      ).supplierVersion;
      const issued = await success<PurchaseOrder>(
        buying("POST", issue, approval),
      );
      expect(issued.agreement).toMatchObject({
        revisionId: selected.revisionId,
        title: selected.title,
        validFrom: "2026-11-30",
        validUntil,
        supplierVersion: latest.version,
      });
      expect(issued.commercialAmounts?.goodsNet).toBe("12.000000");
      expect(await success(buying("POST", issue, approval))).toEqual(issued);

      const after = await approve(supplierId, 3);
      const historical = await request("GET");
      expect(historical.json()).toMatchObject({
        current: { revisionId: selected.revisionId, number: 2, active: false },
        choices: expect.arrayContaining([
          expect.objectContaining({ revisionId: after.id, number: 3 }),
        ]),
      });
      expect(
        await success(buying("GET", `/purchasing/orders/${issued.id}`)),
      ).toEqual(issued);
      expect((await preview(firstDay.id)).agreement).toBeUndefined();
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId: scope.projectId, moduleId: "contracts" },
          data: { enabled: false },
        }),
      );
      const hidden = await success<PurchaseOrder>(
        buying("GET", `/purchasing/orders/${issued.id}`),
      );
      expect(hidden.id).toBe(issued.id);
      expect(hidden.agreement).toBeUndefined();
      const independent = await success<PurchaseOrder>(
        buying("POST", `/purchasing/order-drafts/${firstDay.id}/issue`, {
          requestId: randomUUID(),
          shipTo: approval.shipTo,
        }),
      );
      expect(independent.agreement).toBeUndefined();
      const unavailable = await request("GET");
      expect(unavailable.json()).toMatchObject({
        linked: true,
        available: false,
        current: null,
        choices: [],
      });
      expect((await update(latest.version, null)).json()).toMatchObject({
        version: latest.version + 1,
        linked: false,
      });
    } finally {
      setEntitlementsResolver();
    }
  });
});
