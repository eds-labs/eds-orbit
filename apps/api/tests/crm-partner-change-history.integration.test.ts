import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { crmPartnerChangeHistory } from "../../../packages/schemas/src/crm-partner-history.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  changePartnerMaster,
  createPartnerMaster,
} from "../src/modules/crm/partner-master.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const privateValue = "private-fixture-contact@example.invalid";

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 CRM partner change history", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let scope: Scope;
  let editorId: string;
  let partnerId: string;
  let siblingPartnerId: string;
  let emptyPartnerId: string;
  const cookies = new Map<string, string>();
  const userIds: string[] = [];

  async function signIn(name: string, remoteAddress: string) {
    const email = `ap02-crm-history-${randomUUID()}@example.invalid`;
    const password = randomBytes(24).toString("base64url");
    const { user } = await makeAuth().api.signUpEmail({
      body: { email, password, name },
    });
    userIds.push(user.id);
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      remoteAddress,
      headers: { origin: process.env.APP_ORIGIN! },
      payload: { email, password },
    });
    expect(response.statusCode).toBe(200);
    const raw = response.headers["set-cookie"];
    const cookie = (Array.isArray(raw) ? raw : [raw])
      .map((value) => value!.split(";")[0])
      .join("; ");
    cookies.set(user.id, cookie);
    return user.id;
  }

  function history({ id = partnerId, actor = scope.userId, query = "" } = {}) {
    return app.inject({
      method: "GET",
      url: `/api/projects/${scope.projectId}/crm/partners/${id}/changes${query ? `?${query}` : ""}`,
      headers: { cookie: cookies.get(actor)!, origin: process.env.APP_ORIGIN! },
    });
  }

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_CRM", "true");
    vi.stubEnv("ORBIT_SALES", "true");
    vi.stubEnv("ORBIT_PURCHASING", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("EXECUTION_MODE", "test");
    app = await buildServer();
    const ownerId = await signIn("Change history owner", "198.18.96.79");
    editorId = await signIn("Change history editor", "198.18.96.80");
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic CRM changes",
        members: {
          create: [
            { role: "owner", userId: ownerId },
            { role: "viewer", userId: editorId },
          ],
        },
      },
    });
    const project = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "CRM change history",
        members: { create: { userId: editorId, role: "editor" } },
      },
    });
    const sibling = await authDb.project.create({
      data: { workspaceId: workspace.id, name: "Sibling CRM" },
    });
    scope = {
      projectId: project.id,
      workspaceId: workspace.id,
      role: "owner",
      userId: ownerId,
    };
    await scoped(workspace.id, sibling.id, async (tx) => {
      const row = await createPartnerMaster(
        tx,
        { ...scope, projectId: sibling.id },
        { name: "Sibling CRM business", kind: "business" },
      );
      siblingPartnerId = row.id;
    });
    await scoped(workspace.id, project.id, async (tx) => {
      const tenant = { workspaceId: workspace.id, projectId: project.id };
      await tx.projectModule.create({
        data: {
          ...tenant,
          moduleId: "crm",
          moduleVersion: "1.0.0",
          enabled: true,
        },
      });
      const row = await createPartnerMaster(tx, scope, {
        name: "CRM history target",
        kind: "business",
      });
      partnerId = row.id;
      const withContact = await changePartnerMaster(tx, scope, row.id, {
        version: row.version,
        operation: "save_contact",
        contact: { kind: "general", email: privateValue, preferred: false },
      });
      // Blocking the CRM master retains existing change history.
      await changePartnerMaster(tx, scope, row.id, {
        version: withContact.version,
        operation: "update_identity",
        blocked: true,
      });
      // All three real changes use the same transaction timestamp. Other audit
      // namespaces and historical metadata must stay outside the projection.
      await tx.auditEvent.create({
        data: {
          ...tenant,
          resourceId: row.id,
          action: "crm.client.private",
          metadata: { privateValue },
          actorId: editorId,
        },
      });
      const empty = await tx.financeCounterparty.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name: "No audit",
          normalizedName: "no audit",
          roles: ["customer"],
        },
      });
      emptyPartnerId = empty.id;
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (scope)
      await authDb.workspace.delete({ where: { id: scope.workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: userIds } } });
    vi.unstubAllEnvs();
  });

  it("pages only native change metadata for the exact blocked partner without personal content", async () => {
    const seen: string[] = [];
    let query = "limit=1";
    for (let count = 0; count < 3; count++) {
      const response = await history({ query });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).not.toContain(privateValue);
      expect(response.body).not.toContain(scope.userId);
      const page = crmPartnerChangeHistory.parse(response.json());
      expect(page.items).toHaveLength(1);
      seen.push(page.items[0]!.operation);
      if (count < 2) {
        expect(page.next).not.toBeNull();
        query = new URLSearchParams({
          limit: "1",
          afterCreatedAt: page.next!.createdAt,
          afterId: page.next!.id,
        }).toString();
      } else {
        expect(page.next).toBeNull();
      }
    }
    expect(seen.sort()).toEqual([
      "save_contact",
      "update_identity",
      "update_identity",
    ]);
    const empty = await history({ id: emptyPartnerId });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ items: [], next: null });
    expect((await history({ id: partnerId.toUpperCase() })).statusCode).toBe(
      200,
    );
    expect((await history({ id: siblingPartnerId })).statusCode).toBe(404);
    expect((await history({ query: `afterId=${partnerId}` })).statusCode).toBe(
      400,
    );
  });

  it("requires the current CRM owner scope and module activation", async () => {
    expect((await history({ actor: editorId })).statusCode).toBe(403);
    const where = { projectId: scope.projectId, moduleId: "crm" };
    await scoped(scope.workspaceId, scope.projectId, (tx) =>
      tx.projectModule.updateMany({ where, data: { enabled: false } }),
    );
    try {
      expect((await history()).statusCode).toBe(404);
    } finally {
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        tx.projectModule.updateMany({ where, data: { enabled: true } }),
      );
    }
    expect((await history()).statusCode).toBe(200);
  });
  it("rechecks the current CRM role before disclosing or changing partner contact data", async () => {
    const directory = `/api/projects/${scope.projectId}/crm/partners`;
    const detail = `${directory}/${partnerId}`;
    const origin = process.env.APP_ORIGIN!;
    const editorHeaders = { origin, cookie: cookies.get(editorId)! };
    const getMaster = (url: string, headers = editorHeaders) =>
      app.inject({ method: "GET", url, headers });

    const current = await getMaster(detail);
    expect(current.statusCode).toBe(200);
    expect(current.json().contacts).toContainEqual(
      expect.objectContaining({ email: privateValue }),
    );
    expect(
      (await getMaster(`${directory}/${siblingPartnerId}`)).statusCode,
    ).toBe(404);

    const member = {
      projectId: scope.projectId,
      userId: editorId,
      moduleId: "crm",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...member, workspaceId: scope.workspaceId, role: "viewer" },
    });
    try {
      const denied = await getMaster(detail);
      expect(denied.statusCode).toBe(403);
      expect(denied.body).not.toContain(privateValue);
      expect((await getMaster(directory)).statusCode).toBe(403);
      const write = await app.inject({
        method: "PATCH",
        url: detail,
        headers: editorHeaders,
        payload: {
          version: current.json().version,
          operation: "update_identity",
          name: "Denied editor rename",
        },
      });
      expect(write.statusCode).toBe(403);
      const retained = await getMaster(detail, {
        origin,
        cookie: cookies.get(scope.userId)!,
      });
      expect(retained.statusCode).toBe(200);
      expect(retained.json()).toEqual(current.json());
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: member },
      });
    }
  });

  it("merges exact native profile history and drops events from unauthorized sources before paging", async () => {
    const defaults = defaultEntitlements();
    let grantPurchasing = true;
    setEntitlementsResolver(() => {
      const modules = grantPurchasing
        ? { ...defaults.license!.modules, purchasing: "active" as const }
        : defaults.license!.modules;
      return {
        ...defaults,
        modulesAllowed: new Set(Object.keys(modules)),
        license: { ...defaults.license!, modules },
      };
    });
    try {
      const tenant = {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
      };
      await scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await tx.projectModule.createMany({
          data: ["sales", "purchasing"].map((moduleId) => ({
            ...tenant,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          })),
        });
      });
      const base = `/api/projects/${scope.projectId}`;
      const headers = {
        origin: process.env.APP_ORIGIN!,
        cookie: cookies.get(scope.userId)!,
      };
      const send = async (
        method: "POST" | "PATCH",
        path: string,
        payload: object,
      ) => {
        const response = await app.inject({
          method,
          url: base + path,
          headers,
          payload,
        });
        expect(response.statusCode, response.body).toBeLessThan(300);
        return response.json();
      };
      const customer = await send("POST", "/sales/customers", { partnerId });
      const supplier = await send("POST", "/purchasing/suppliers", {
        partnerId,
      });
      await send("PATCH", `/sales/customers/${customer.id}`, {
        version: customer.version,
        website: "https://private-sales.example.invalid",
      });
      await send("PATCH", `/purchasing/suppliers/${supplier.id}`, {
        version: supplier.version,
        ownCustomerNumber: "PRIVATE-PURCHASING-REFERENCE",
      });
      await send("POST", "/sales/customers", { partnerId: emptyPartnerId });

      const first = await history({ query: "limit=2" });
      expect(first.statusCode, first.body).toBe(200);
      const page = crmPartnerChangeHistory.parse(first.json());
      expect(page.items.map(({ operation }) => operation)).toEqual([
        "update_purchasing_supplier",
        "update_sales_customer",
      ]);
      for (const value of [
        customer.id,
        supplier.id,
        scope.userId,
        "private-sales",
        "PRIVATE-PURCHASING-REFERENCE",
        privateValue,
      ])
        expect(first.body).not.toContain(value);
      expect(page.next).not.toBeNull();
      const next = new URLSearchParams({
        limit: "2",
        afterCreatedAt: page.next!.createdAt,
        afterId: page.next!.id,
      });
      const second = await history({ query: next.toString() });
      expect(
        crmPartnerChangeHistory
          .parse(second.json())
          .items.map(({ operation }) => operation),
      ).toEqual(["create_purchasing_supplier", "create_sales_customer"]);
      const distinct = await history({ id: emptyPartnerId });
      expect(
        crmPartnerChangeHistory
          .parse(distinct.json())
          .items.map(({ operation }) => operation),
      ).toEqual(["create_sales_customer"]);

      grantPurchasing = false;
      const withoutPurchasing = await history({ query: "limit=2" });
      expect(
        crmPartnerChangeHistory
          .parse(withoutPurchasing.json())
          .items.map(({ operation }) => operation),
      ).toEqual(["update_sales_customer", "create_sales_customer"]);
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        tx.projectModule.updateMany({
          where: { ...tenant, moduleId: "sales" },
          data: { enabled: false },
        }),
      );
      const crmOnly = await history();
      expect(
        crmPartnerChangeHistory
          .parse(crmOnly.json())
          .items.map(({ operation }) => operation)
          .sort(),
      ).toEqual(["save_contact", "update_identity", "update_identity"]);
    } finally {
      setEntitlementsResolver();
    }
  });
});
