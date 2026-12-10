import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  partnerDetailStandardLayout,
  partnerDetailViewKey,
  partnerQuickEditViewKey,
} from "../../../packages/studio/src/crm-partner.ts";
import { quickPartnerStudioViewKey } from "../../../packages/studio/src/crm-quick.ts";
import {
  customerDetailStudioViewKey,
  customerListTable,
  customerQuickStudioViewKey,
} from "../../../packages/studio/src/sales-customer.ts";
import {
  supplierDetailStudioViewKey,
  supplierListTable,
  supplierPriceListsTable,
  supplierQuickStudioViewKey,
} from "../../../packages/studio/src/purchasing-supplier.ts";
import { partnerListTable } from "../../../packages/studio/src/table-references.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const modules = ["crm", "sales", "purchasing", "inventory", "finance"] as const;
type Module = (typeof modules)[number];
type Project = { id: string; workspaceId: string };
type Actor = "owner" | "limited" | "outsider";
const studioFlags = {
  ORBIT_STUDIO_PARTNER_FULL: "true",
  ORBIT_STUDIO_CUSTOMERS: "true",
  ORBIT_STUDIO_SUPPLIERS: "true",
};
const form = (key: string) => "/studio/views/" + key;
const table = (id: string) => "/studio/tables/" + id;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Orbit Studio partner master references",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let organization: string;
    let licensed = true;
    let nextRequest = 0;
    const actors = new Map<Actor, { id: string; cookie: string }>();

    async function project(activeModules: readonly Module[]) {
      const row = await authDb.project.create({
        data: {
          workspaceId: organization,
          name: "Synthetic Partner Studio project",
          members: {
            create: { userId: actors.get("limited")!.id, role: "editor" },
          },
        },
      });
      await scoped(organization, row.id, (tx) =>
        tx.projectModule.createMany({
          data: modules.map((moduleId) => ({
            workspaceId: organization,
            projectId: row.id,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: activeModules.includes(moduleId),
          })),
        }),
      );
      return row;
    }

    async function response(
      target: Project,
      path: string,
      options: {
        status?: number;
        method?: "GET" | "PUT" | "POST";
        payload?: object;
        actor?: Actor;
        server?: typeof app;
      } = {},
    ) {
      const {
        status = 200,
        method = "GET",
        payload,
        actor = "owner",
        server = app,
      } = options;
      const result = await server.inject({
        method,
        url: "/api/projects/" + target.id + path,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: actors.get(actor)!.cookie,
        },
        remoteAddress: "198.19.75." + ((nextRequest++ % 240) + 10),
        ...(payload ? { payload } : {}),
      });
      expect(result.statusCode, result.body).toBe(status);
      return result.json();
    }

    beforeAll(async () => {
      for (const [flag, value] of Object.entries({
        ...studioFlags,
        ORBIT_STUDIO_PROFILES: "true",
        ORBIT_STUDIO_TABLES: "false",
        ORBIT_STUDIO_PARTNER: "false",
        ORBIT_STUDIO_QUICK_EDIT: "false",
        ORBIT_CRM: "true",
        ORBIT_SALES: "true",
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "licensed",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(flag, value);
      app = await buildServer();
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(
          modules.filter((id) => licensed || id !== "purchasing"),
        ),
        features: { studioDesigner: true },
      }));
      for (const actor of ["owner", "limited", "outsider"] as const) {
        const email = "partner-studio-" + randomUUID() + "@example.invalid";
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: actor },
        });
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: "198.19.77." + (actors.size + 10),
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(login.statusCode).toBe(200);
        const headers = login.headers["set-cookie"];
        const cookie = (Array.isArray(headers) ? headers : [headers!])
          .map((value) => value.split(";")[0])
          .join("; ");
        actors.set(actor, { id: user.id, cookie });
      }
      organization = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic Partner Studio organization",
            members: {
              create: [
                { userId: actors.get("owner")!.id, role: "owner" },
                { userId: actors.get("limited")!.id, role: "viewer" },
              ],
            },
          },
        })
      ).id;
      await authDb.organizationModule.createMany({
        data: modules.map((moduleId) => ({
          workspaceId: organization,
          moduleId,
          enabled: true,
          changedBy: actors.get("owner")!.id,
        })),
        skipDuplicates: true,
      });
    });

    afterAll(async () => {
      setEntitlementsResolver();
      await app?.close();
      if (organization)
        await authDb.workspace.delete({ where: { id: organization } });
      await authDb.user.deleteMany({
        where: { id: { in: [...actors.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    it("keeps all three view and table registrations independent of the AP04 and AP05 flags", async () => {
      const target = await project(modules);
      const { views } = await response(target, "/studio/views");
      expect(views.map(({ key }: { key: string }) => key).sort()).toEqual(
        [
          partnerDetailViewKey,
          partnerQuickEditViewKey,
          customerDetailStudioViewKey,
          customerQuickStudioViewKey,
          supplierDetailStudioViewKey,
          supplierQuickStudioViewKey,
        ].sort(),
      );
      const { tables } = await response(target, "/studio/tables");
      expect(tables.map(({ id }: { id: string }) => id)).toEqual(
        expect.arrayContaining([
          partnerListTable.id,
          customerListTable.id,
          supplierListTable.id,
        ]),
      );
      await response(target, form(quickPartnerStudioViewKey) + "/active", {
        status: 404,
      });
      await response(target, table("inventory.article.list") + "/active", {
        status: 404,
      });
    });

    it("lets Sales and Purchasing open their native Studio views with CRM and Finance disabled", async () => {
      const separate = await project(["sales", "purchasing"]);
      for (const key of [
        customerDetailStudioViewKey,
        supplierDetailStudioViewKey,
      ]) {
        expect(await response(separate, form(key) + "/active")).toMatchObject({
          source: "standard",
        });
      }
      await response(separate, form(partnerDetailViewKey) + "/active", {
        status: 404,
      });
      await response(separate, table(partnerListTable.id) + "/active", {
        status: 404,
      });
      await response(separate, table(supplierPriceListsTable.id) + "/active", {
        status: 403,
      });
      const crmOnly = await project(["crm"]);
      await response(crmOnly, form(partnerDetailViewKey) + "/active");
      await response(crmOnly, form(customerDetailStudioViewKey) + "/active", {
        status: 404,
      });
      await response(crmOnly, form(supplierDetailStudioViewKey) + "/active", {
        status: 404,
      });
    });

    it("enforces Purchasing licensing and independent module roles and denies outside organizations", async () => {
      const target = await project(modules);
      await authDb.projectMemberModuleRole.createMany({
        data: [
          {
            workspaceId: target.workspaceId,
            projectId: target.id,
            userId: actors.get("limited")!.id,
            moduleId: "crm",
            role: "none",
          },
          {
            workspaceId: target.workspaceId,
            projectId: target.id,
            userId: actors.get("limited")!.id,
            moduleId: "purchasing",
            role: "viewer",
          },
        ],
      });
      expect(
        await response(target, form(supplierDetailStudioViewKey) + "/active", {
          actor: "limited",
        }),
      ).toMatchObject({ canEdit: false });
      await response(target, table(supplierPriceListsTable.id) + "/active", {
        actor: "limited",
        status: 403,
      });
      await response(target, form(partnerDetailViewKey) + "/active", {
        actor: "limited",
        status: 404,
      });
      await response(target, form(customerDetailStudioViewKey) + "/active", {
        actor: "outsider",
        status: 404,
      });
      const noInventoryRole = await project(modules);
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: noInventoryRole.workspaceId,
          projectId: noInventoryRole.id,
          userId: actors.get("limited")!.id,
          moduleId: "inventory",
          role: "none",
        },
      });
      await response(noInventoryRole, table(supplierListTable.id) + "/active", {
        actor: "limited",
      });
      await response(
        noInventoryRole,
        table(supplierPriceListsTable.id) + "/active",
        {
          actor: "limited",
          status: 403,
        },
      );

      licensed = false;
      try {
        expect(
          await response(target, table(supplierListTable.id) + "/active", {
            status: 403,
          }),
        ).toMatchObject({ error: { code: "MODULE_ENTITLEMENT_REQUIRED" } });
        await response(target, form(customerDetailStudioViewKey) + "/active");
      } finally {
        licensed = true;
      }
    });

    it("preserves CRM publications independently of quick mode, sibling projects and the feature flag", async () => {
      const full = form(partnerDetailViewKey);
      const target = await project(["crm"]);
      const sibling = await project(["crm"]);
      const layout = partnerDetailStandardLayout("en");
      const draft = await response(target, full + "/draft", {
        method: "PUT",
        payload: { expectedRevision: 0, name: "Partner intake", layout },
      });
      const publication = await response(target, full + "/publish", {
        method: "POST",
        payload: { expectedRevision: draft.revision },
      });
      expect(await response(target, full + "/active")).toMatchObject({
        source: "published",
        layout,
      });
      const standard = await response(target, full + "/restore-standard", {
        method: "POST",
        payload: { expectedRevision: publication.revision },
      });
      expect(await response(target, full + "/active")).toMatchObject({
        source: "standard",
      });
      await response(target, full + "/restore", {
        method: "POST",
        payload: {
          expectedRevision: standard.revision,
          revision: publication.revision,
        },
      });
      expect(await response(sibling, full + "/active")).toMatchObject({
        source: "standard",
      });
      expect(
        await response(target, form(partnerQuickEditViewKey) + "/active"),
      ).toMatchObject({ source: "standard" });
      process.env.ORBIT_STUDIO_PARTNER_FULL = "false";
      const other = await buildServer();
      try {
        await response(target, full + "/active", {
          server: other,
          status: 404,
        });
      } finally {
        await other.close();
        process.env.ORBIT_STUDIO_PARTNER_FULL = "true";
      }
      expect(await response(target, full + "/active")).toMatchObject({
        source: "published",
        layout,
      });
    });
  },
);
