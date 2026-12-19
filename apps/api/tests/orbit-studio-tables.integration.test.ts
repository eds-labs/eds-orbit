import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  emptyStudioTablePreferences,
  projectStudioTableDefinition,
  type StudioTableLayout,
} from "../../../packages/studio/src/table.ts";
import {
  articleListTable,
  articleStockTable,
  partnerListTable,
} from "../../../packages/studio/src/table-references.ts";
import {
  logisticsReturnDetailStudioView,
  logisticsReturnListTable,
  logisticsReturnQuickStudioView,
} from "../../../packages/studio/src/logistics-returns.ts";
import { salesBacklogTable } from "../../../packages/studio/src/sales-backlog.ts";
import { salesCockpitTable } from "../../../packages/studio/src/sales-cockpit.ts";
import { salesDeliveryListTable } from "../../../packages/studio/src/sales-deliveries.ts";
import { salesInvoiceListTable } from "../../../packages/studio/src/sales-invoices.ts";
import { salesOfferListTable } from "../../../packages/studio/src/sales-offer-list.ts";
import { salesOrderConfirmationTable } from "../../../packages/studio/src/sales-order-confirmation.ts";
import { salesOrderListTable } from "../../../packages/studio/src/sales-order-list.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const roles = ["owner", "editor", "viewer", "outsider"] as const;
type Role = (typeof roles)[number];
type Project = { id: string; workspaceId: string };
const studio = "/studio/tables";
const article = `${studio}/${articleListTable.id}`;
const preferences = `${article}/preferences`;
const standard = projectStudioTableDefinition(
  articleListTable,
  ({ permission }) => !permission?.startsWith("sales.") && !permission?.startsWith("purchasing."),
)!.standardLayout;
const custom: StudioTableLayout = {
  ...standard,
  columns: standard.columns.map((column) => {
    if (column.id === "sku") return { ...column, width: 220, pin: "left" };
    if (column.id === "name") return { ...column, width: 390 };
    return column;
  }),
  options: { ...standard.options, density: "compact" },
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Studio table project layouts and preferences",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let primary: string;
    let foreign: string;
    let requestNo = 0;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    const workspaces: string[] = [];

    function request(
      project: Project,
      path: string,
      method: "GET" | "PUT" | "POST" = "GET",
      payload?: object,
      role: Role = "owner",
      server = app,
    ) {
      requestNo += 1;
      return server.inject({
        method,
        url: `/api/projects/${project.id}${path}`,
        remoteAddress: `198.18.${Math.floor(requestNo / 250)}.${(requestNo % 250) + 1}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function response(
      pending: ReturnType<typeof request>,
      status = 200,
      code?: string,
    ) {
      const result = await pending;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
      return result.json();
    }

    async function workspace(owner: Role, members: Role[] = []) {
      const { id } = await authDb.workspace.create({
        data: {
          name: "Synthetic Studio Tables",
          members: {
            create: [
              { role: "owner", userId: accounts.get(owner)!.id },
              ...members.map((role) => ({
                role: "viewer",
                userId: accounts.get(role)!.id,
              })),
            ],
          },
        },
      });
      workspaces.push(id);
      return id;
    }

    async function makeProject(workspaceId = primary, inventoryEnabled = true) {
      const project = await authDb.project.create({
        data: {
          workspaceId,
          name: "Synthetic Studio Table Project",
          ...(workspaceId === primary
            ? {
                members: {
                  create: [
                    { role: "editor", userId: accounts.get("editor")!.id },
                    { role: "viewer", userId: accounts.get("viewer")!.id },
                  ],
                },
              }
            : {}),
        },
      });
      await scoped(workspaceId, project.id, (tx) =>
        tx.projectModule.createMany({
          data: [
            {
              workspaceId,
              projectId: project.id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled: inventoryEnabled,
            },
            {
              workspaceId,
              projectId: project.id,
              moduleId: "crm",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          ],
        }),
      );
      return project;
    }

    const saveDraft = (
      project: Project,
      expectedRevision = 0,
      layout: object = custom,
      role?: Role,
    ) =>
      request(
        project,
        `${article}/draft`,
        "PUT",
        { expectedRevision, layout, name: "Stock workplace" },
        role,
      );
    const publish = (project: Project, expectedRevision: number) =>
      request(project, `${article}/publish`, "POST", { expectedRevision });

    beforeAll(async () => {
      vi.stubEnv("ORBIT_STUDIO_TABLES", "true");
      vi.stubEnv("ORBIT_STUDIO_ARTICLE_FULL", "true");
      vi.stubEnv("ORBIT_INVENTORY", "true");
      vi.stubEnv("ORBIT_CRM", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
      vi.stubEnv("EXECUTION_MODE", "test");
      app = await buildServer();
      for (const role of roles) {
        const email = `studio-tables-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.19.98.${accounts.size + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(login.statusCode).toBe(200);
        const headers = login.headers["set-cookie"];
        expect(headers).toBeDefined();
        const cookie = (Array.isArray(headers) ? headers : [headers!])
          .map((value) => value.split(";")[0])
          .join("; ");
        accounts.set(role, { id: user.id, cookie });
      }
      primary = await workspace("owner", ["editor", "viewer"]);
      foreign = await workspace("outsider");
    });

    afterAll(async () => {
      setEntitlementsResolver();
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    it("reuses the audited revision lifecycle independently across tables and forms", async () => {
      const project = await makeProject();
      const listing = await response(request(project, studio));
      expect(listing.tables).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: articleListTable.id,
            module: "inventory",
          }),
          expect.objectContaining({ id: partnerListTable.id, module: "crm" }),
          expect.objectContaining({
            id: articleStockTable.id,
            module: "inventory",
          }),
        ]),
      );
      expect(
        await response(request(project, `${article}/active`)),
      ).toMatchObject({
        source: "standard",
        layout: standard,
        canEdit: true,
      });
      const draft = await response(saveDraft(project));
      expect(draft).toMatchObject({
        revision: 1,
        draft: { layout: custom },
        published: null,
      });
      expect(
        await response(request(project, `${article}/active`)),
      ).toMatchObject({ source: "standard" });
      const competing = await Promise.all([
        publish(project, 1),
        publish(project, 1),
      ]);
      expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        await response(request(project, `${article}/active`)),
      ).toMatchObject({ source: "published", layout: custom });
      expect(
        await response(
          request(project, `${studio}/${partnerListTable.id}/active`),
        ),
      ).toMatchObject({ source: "standard" });
      expect(
        await response(
          request(project, `${studio}/${articleStockTable.id}/active`),
        ),
      ).toMatchObject({ source: "standard" });
      expect(
        await response(
          request(project, "/studio/views/inventory.article.detail/active"),
        ),
      ).toMatchObject({ source: "standard" });

      await response(
        request(project, `${article}/restore-standard`, "POST", {
          expectedRevision: 2,
        }),
      );
      expect(
        await response(request(project, `${article}/active`)),
      ).toMatchObject({ source: "standard", layout: standard });
      expect(
        await response(
          request(project, `${article}/versions?beforeRevision=3`),
        ),
      ).toMatchObject({
        versions: [{ revision: 2, status: "archived" }],
      });
      await response(
        request(project, `${article}/restore`, "POST", {
          revision: 2,
          expectedRevision: 3,
        }),
      );
      expect(
        await response(request(project, `${article}/active`)),
      ).toMatchObject({ source: "published", layout: custom });
      const audit = await scoped(project.workspaceId, project.id, (tx) =>
        tx.auditEvent.findMany({
          where: { resourceId: draft.layoutId },
          orderBy: { createdAt: "asc" },
          select: { action: true },
        }),
      );
      expect(audit.map(({ action }) => action)).toEqual([
        "studio.save_draft",
        "studio.publish",
        "studio.restore_standard",
        "studio.restore",
      ]);
    });

    it("rejects unregistered fields, filters, sorts, data and cross-scope access", async () => {
      const project = await makeProject();
      const peer = await makeProject();
      const outside = await makeProject(foreign);
      const disabled = await makeProject(primary, false);
      for (const invalid of [
        {
          ...custom,
          columns: [
            ...custom.columns,
            { id: "unknownColumn", visible: true, width: 140 },
          ],
        },
        { ...custom, sorting: [{ id: "unknownOrder", direction: "desc" }] },
        {
          ...custom,
          filters: [...custom.filters, { id: "unknownFilter", visible: true }],
        },
        { ...custom, rows: [{ id: "synthetic-row" }] },
        { ...custom, tableId: articleStockTable.id },
      ]) {
        expect(
          await response(
            request(project, `${article}/validate`, "POST", {
              layout: invalid,
            }),
          ),
        ).toMatchObject({ valid: false });
        await response(
          saveDraft(project, 0, invalid),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
      }
      await response(saveDraft(project, 0, custom, "viewer"), 403, "FORBIDDEN");
      await response(
        request(project, `${article}/active`, "GET", undefined, "outsider"),
        404,
        "NOT_FOUND",
      );
      await response(request(outside, preferences), 404, "NOT_FOUND");
      await response(
        request(disabled, `${article}/active`),
        404,
        "MODULE_DISABLED",
      );
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: project.workspaceId,
          projectId: project.id,
          userId: accounts.get("editor")!.id,
          moduleId: "inventory",
          role: "none",
        },
      });
      await response(
        request(project, preferences, "GET", undefined, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await response(saveDraft(project));
      const released = await response(publish(project, 1));
      expect(await response(request(peer, `${article}/active`))).toMatchObject({
        source: "standard",
      });
      const revisionCount = await scoped(peer.workspaceId, peer.id, (tx) =>
        tx.studioLayoutRevision.count({
          where: { layoutId: released.layoutId },
        }),
      );
      expect(revisionCount).toBe(0);
    });

    it("imports legacy settings read-only and stores personal views with an independent revision", async () => {
      const project = await makeProject();
      const legacy = {
        columns: [{ id: "sku", visible: true, width: 214 }],
        sort: { id: "sku", direction: "asc" },
      };
      await response(
        request(project, "/inventory/article-list-preference", "PUT", {
          preference: legacy,
        }),
      );
      await response(saveDraft(project));
      await response(publish(project, 1));
      const imported = await response(request(project, preferences));
      expect(imported).toMatchObject({
        revision: 0,
        preferences: {
          quick: {
            columns: expect.arrayContaining([
              expect.objectContaining({ id: "sku", width: 214 }),
              expect.objectContaining({ id: "name", width: 390 }),
            ]),
            options: { density: "compact" },
          },
        },
      });
      expect(
        await response(
          request(project, preferences, "GET", undefined, "editor"),
        ),
      ).toEqual({ revision: 0, preferences: emptyStudioTablePreferences });
      const personal = {
        ...emptyStudioTablePreferences,
        activeId: "stock-view",
        defaultId: "stock-view",
        views: [
          { id: "stock-view", name: "Stock", layout: custom },
          { id: "identification", name: "Identification", layout: standard },
        ],
      };
      expect(
        await response(
          request(project, preferences, "PUT", {
            expectedRevision: 0,
            preferences: personal,
          }),
        ),
      ).toEqual({ revision: 1, preferences: personal });
      expect(await response(request(project, preferences))).toEqual({
        revision: 1,
        preferences: personal,
      });
      const adminPublished = await response(request(project, article));
      expect(adminPublished).toMatchObject({
        revision: 2,
        published: { layout: custom },
      });
      await response(
        request(project, preferences, "PUT", {
          expectedRevision: 0,
          preferences: personal,
        }),
        409,
        "STUDIO_PREFERENCES_REVISION_CONFLICT",
      );
      await response(
        request(project, preferences, "PUT", {
          expectedRevision: 1,
          preferences: { ...personal, defaultId: "absent" },
        }),
        400,
        "STUDIO_LAYOUT_INVALID",
      );
      const reset = await response(
        request(project, preferences, "PUT", {
          expectedRevision: 1,
          preferences: emptyStudioTablePreferences,
        }),
      );
      expect(reset).toEqual({
        revision: 2,
        preferences: emptyStudioTablePreferences,
      });
      expect(await response(request(project, preferences))).toEqual(reset);
      expect(
        await response(request(project, "/inventory/article-list-preference")),
      ).toEqual({ preference: legacy });
      const privateRows = await scoped(
        project.workspaceId,
        project.id,
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.user_id', ${accounts.get("editor")!.id}, true)`;
          return tx.projectListPreference.findMany({
            where: { listId: `studio.table:${articleListTable.id}` },
          });
        },
      );
      expect(privateRows).toEqual([]);
    });

    it("registers Logistics returns with the independent reference, current rights and no legacy pilots", async () => {
      const flags = {
        ORBIT_LOGISTICS: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_STUDIO_RETURNS: "true",
        ORBIT_STUDIO_TABLES: "false",
        ORBIT_STUDIO_SALES_WORKSPACES: "false",
        ORBIT_STUDIO_ARTICLE: "false",
        ORBIT_STUDIO_ARTICLE_FULL: "false",
        ORBIT_STUDIO_PARTNER: "false",
        ORBIT_STUDIO_PARTNER_FULL: "false",
        ORBIT_STUDIO_CUSTOMERS: "false",
        ORBIT_STUDIO_SUPPLIERS: "false",
        ORBIT_STUDIO_QUICK_EDIT: "false",
      };
      const previous = Object.entries(flags).map(
        ([key]) => [key, process.env[key]] as const,
      );
      Object.assign(process.env, flags);
      let server: Awaited<ReturnType<typeof buildServer>> | undefined;
      let flagOff: Awaited<ReturnType<typeof buildServer>> | undefined;
      try {
        server = await buildServer();
        const project = await makeProject();
        const sibling = await makeProject();
        const disabled = await makeProject();
        for (const target of [project, sibling, disabled])
          await scoped(target.workspaceId, target.id, (tx) =>
            tx.projectModule.create({
              data: {
                workspaceId: target.workspaceId,
                projectId: target.id,
                moduleId: "logistics",
                moduleVersion: "1.0.0",
                enabled: target.id !== disabled.id,
              },
            }),
          );
        const call = (path: string, role?: Role, target = project) =>
          request(target, path, "GET", undefined, role, server);
        const tablePath = `${studio}/${logisticsReturnListTable.id}`;
        const quickPath = `/studio/views/${logisticsReturnQuickStudioView.key}`;
        const detailPath = `/studio/views/${logisticsReturnDetailStudioView.key}`;

        expect(await response(call(studio))).toEqual({
          tables: [
            expect.objectContaining({
              id: "logistics.returns",
              key: "logistics.return.list",
            }),
          ],
        });
        expect(await response(call("/studio/views"))).toEqual({
          views: [
            expect.objectContaining({ key: "logistics.return.quick" }),
            expect.objectContaining({ key: "logistics.return.detail" }),
          ],
        });
        expect(await response(call("/modules"))).toMatchObject({
          features: {
            studioReturns: true,
            studioTables: false,
            studioSalesWorkspaces: false,
          },
        });
        expect(
          await response(
            server.inject({
              method: "GET",
              url: "/api/management/capabilities",
              headers: { cookie: accounts.get("owner")!.cookie },
            }),
          ),
        ).toMatchObject({ flags: { studio: true, studioTables: true } });

        const paths = [
          [tablePath, logisticsReturnListTable.standardLayout],
          [quickPath, logisticsReturnQuickStudioView.standardLayout],
          [detailPath, logisticsReturnDetailStudioView.standardLayout],
        ] as const;
        for (const [path, layout] of paths) {
          expect(await response(call(path + "/active"))).toMatchObject({
            source: "standard",
            layout,
          });
          expect(
            await response(call(path + "/active", "editor")),
          ).toMatchObject({ source: "standard", layout });
          await response(call(path + "/active", "viewer"), 403, "FORBIDDEN");
          await response(call(path + "/active", "outsider"), 404, "NOT_FOUND");
          await response(
            call(path + "/active", "owner", disabled),
            404,
            "MODULE_DISABLED",
          );
        }
        await response(call(article + "/active"), 404, "NOT_FOUND");

        const editable = {
          ...logisticsReturnListTable.standardLayout,
          columns: logisticsReturnListTable.standardLayout.columns.map(
            (column) =>
              column.id === "shipmentReference"
                ? { ...column, width: 230 }
                : column,
          ),
        };
        await response(
          request(
            project,
            tablePath + "/draft",
            "PUT",
            { expectedRevision: 0, layout: editable },
            "owner",
            server,
          ),
        );
        await response(
          request(
            project,
            tablePath + "/publish",
            "POST",
            { expectedRevision: 1 },
            "owner",
            server,
          ),
        );
        expect(await response(call(tablePath + "/active"))).toMatchObject({
          source: "published",
          layout: editable,
        });
        expect(
          await response(call(tablePath + "/active", "owner", sibling)),
        ).toMatchObject({
          source: "standard",
          layout: logisticsReturnListTable.standardLayout,
        });
        await response(
          request(
            project,
            tablePath + "/restore-standard",
            "POST",
            { expectedRevision: 2 },
            "owner",
            server,
          ),
        );
        expect(await response(call(tablePath + "/active"))).toMatchObject({
          source: "standard",
        });

        await authDb.projectMemberModuleRole.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.id,
            userId: accounts.get("editor")!.id,
            moduleId: "logistics",
            role: "none",
          },
        });
        expect(await response(call(studio, "editor"))).toEqual({ tables: [] });
        expect(await response(call("/studio/views", "editor"))).toEqual({
          views: [],
        });
        for (const [path] of paths)
          await response(
            call(path + "/active", "editor"),
            404,
            "MODULE_NOT_AVAILABLE",
          );

        await authDb.organizationModule.create({
          data: {
            workspaceId: project.workspaceId,
            moduleId: "logistics",
            enabled: true,
            changedBy: accounts.get("owner")!.id,
          },
        });
        process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
        setEntitlementsResolver(() => ({
          ...defaultEntitlements(),
          features: { studioDesigner: false },
        }));
        expect(await response(call(studio))).toEqual({ tables: [] });
        expect(await response(call("/studio/views"))).toEqual({ views: [] });
        for (const [path, layout] of paths) {
          expect(await response(call(path + "/active"))).toMatchObject({
            source: "standard",
            layout,
            canEdit: false,
          });
          await response(call(path), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        }
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";

        process.env.ORBIT_STUDIO_RETURNS = "false";
        flagOff = await buildServer();
        expect(
          await response(
            request(project, "/modules", "GET", undefined, "owner", flagOff),
          ),
        ).toMatchObject({
          features: { studioReturns: false },
        });
        for (const [path] of paths)
          await response(
            request(
              project,
              path + "/active",
              "GET",
              undefined,
              "owner",
              flagOff,
            ),
            404,
            "NOT_FOUND",
          );
      } finally {
        setEntitlementsResolver();
        await flagOff?.close();
        await server?.close();
        for (const [flag, value] of previous) {
          if (value === undefined) delete process.env[flag];
          else process.env[flag] = value;
        }
      }
    });

    it("isolates Orders discovery, publication, profile and Finance permissions from the older table pilots", async () => {
      const flags = {
        ORBIT_STUDIO_TABLES: "false",
        ORBIT_STUDIO_ARTICLE_FULL: "false",
        ORBIT_STUDIO_PARTNER_FULL: "false",
        ORBIT_STUDIO_CUSTOMERS: "false",
        ORBIT_STUDIO_SUPPLIERS: "false",
        ORBIT_STUDIO_SALES_WORKSPACES: "true",
        ORBIT_STUDIO_PROFILES: "true",
        ORBIT_SALES: "true",
        ORBIT_FINANCE: "true",
      };
      const previous = Object.entries(flags).map(
        ([key]) => [key, process.env[key]] as const,
      );
      Object.assign(process.env, flags);
      let ordersServer: Awaited<ReturnType<typeof buildServer>> | undefined;
      try {
        const server = await buildServer();
        ordersServer = server;
        const project = await makeProject();
        const sibling = await makeProject();
        for (const target of [project, sibling]) {
          await scoped(target.workspaceId, target.id, (tx) =>
            tx.projectModule.createMany({
              data: ["sales", "finance"].map((moduleId) => ({
                workspaceId: target.workspaceId,
                projectId: target.id,
                moduleId,
                moduleVersion: "1.0.0",
                enabled: true,
              })),
            }),
          );
        }
        const definition = salesOrderListTable;
        const path = `${studio}/${definition.id}`;
        const call = (
          path: string,
          method: "GET" | "POST" | "PUT" = "GET",
          payload?: object,
          role?: Role,
        ) => request(project, path, method, payload, role, server);
        const active = (role?: Role) =>
          call(path + "/active", "GET", undefined, role);
        const setRole = (
          role: "editor" | "viewer",
          moduleId: "finance" | "sales",
          moduleRole: "editor" | "viewer" | "none",
        ) =>
          authDb.projectMemberModuleRole.create({
            data: {
              workspaceId: project.workspaceId,
              projectId: project.id,
              userId: accounts.get(role)!.id,
              moduleId,
              role: moduleRole,
            },
          });

        const discovered = await response(call(studio));
        expect(discovered.tables).toHaveLength(7);
        expect(discovered.tables).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: definition.id,
              key: definition.viewKey,
            }),
            expect.objectContaining({
              id: salesOfferListTable.id,
              key: salesOfferListTable.viewKey,
            }),
            expect.objectContaining({
              id: salesOrderConfirmationTable.id,
              key: salesOrderConfirmationTable.viewKey,
            }),
            expect.objectContaining({
              id: salesDeliveryListTable.id,
              key: salesDeliveryListTable.viewKey,
            }),
            expect.objectContaining({
              id: salesBacklogTable.id,
              key: salesBacklogTable.viewKey,
            }),
            expect.objectContaining({
              id: salesCockpitTable.id,
              key: salesCockpitTable.viewKey,
            }),
            expect.objectContaining({
              id: salesInvoiceListTable.id,
              key: salesInvoiceListTable.viewKey,
            }),
          ]),
        );
        expect(
          await response(call(`${studio}/${salesOfferListTable.id}/active`)),
        ).toMatchObject({
          source: "standard",
          layout: salesOfferListTable.standardLayout,
        });
        expect(
          await response(
            call(`${studio}/${salesOrderConfirmationTable.id}/active`),
          ),
        ).toMatchObject({
          source: "standard",
          layout: salesOrderConfirmationTable.standardLayout,
        });
        expect(
          await response(call(`${studio}/${salesDeliveryListTable.id}/active`)),
        ).toMatchObject({
          source: "standard",
          layout: salesDeliveryListTable.standardLayout,
        });
        expect(
          await response(call(`${studio}/${salesBacklogTable.id}/active`)),
        ).toMatchObject({
          source: "standard",
          layout: salesBacklogTable.standardLayout,
        });
        const cockpitPath = `${studio}/${salesCockpitTable.id}`;
        const cockpitActive = (role?: Role) =>
          call(cockpitPath + "/active", "GET", undefined, role);
        expect(await response(cockpitActive("editor"))).toMatchObject({
          source: "standard",
          layout: salesCockpitTable.standardLayout,
          definition: { actions: [], features: { exports: [] } },
        });
        await response(cockpitActive("viewer"), 403, "FORBIDDEN");
        await response(cockpitActive("outsider"), 404, "NOT_FOUND");
        expect(
          await response(call(`${studio}/${salesInvoiceListTable.id}/active`)),
        ).toMatchObject({
          source: "standard",
          layout: salesInvoiceListTable.standardLayout,
        });
        expect(await response(call("/modules"))).toMatchObject({
          features: {
            studioSalesWorkspaces: true,
            studioTables: false,
            studioCustomers: false,
          },
        });
        expect(
          await response(
            server.inject({
              method: "GET",
              url: "/api/management/capabilities",
              headers: { cookie: accounts.get("owner")!.cookie },
            }),
          ),
        ).toMatchObject({ flags: { studio: true, studioTables: true } });
        await response(call(`${article}/active`), 404, "NOT_FOUND");
        await response(active("outsider"), 404, "NOT_FOUND");
        await response(active("viewer"), 403, "FORBIDDEN");

        const delivered = definition.standardLayout;
        expect(await response(active())).toMatchObject({
          source: "standard",
          layout: delivered,
        });

        const orderPreferences = path + "/preferences";
        const groupViewId = randomUUID();
        const groupLayout: StudioTableLayout = {
          ...delivered,
          columns: delivered.columns.map((column) =>
            column.id === "customerName"
              ? { ...column, width: 335, visible: false }
              : column,
          ),
          sorting: [{ id: "orderNumber", direction: "asc" }],
          filters: delivered.filters.map((filter) =>
            filter.id === "workGroup"
              ? {
                  ...filter,
                  value: { operator: "equals", value: "partially_delivered" },
                }
              : filter,
          ),
        };
        expect(groupLayout.filters).toContainEqual(
          expect.objectContaining({
            id: "workGroup",
            value: expect.anything(),
          }),
        );
        const personal = {
          ...emptyStudioTablePreferences,
          views: [
            {
              id: groupViewId,
              name: "Synthetic dispatch",
              layout: groupLayout,
            },
          ],
          activeId: groupViewId,
          defaultId: groupViewId,
        };
        const written = await response(
          call(
            orderPreferences,
            "PUT",
            { expectedRevision: 0, preferences: personal },
            "editor",
          ),
        );
        expect(written).toEqual({ revision: 1, preferences: personal });
        expect(
          await response(call(orderPreferences, "GET", undefined, "editor")),
        ).toEqual(written);
        for (const [member, target] of [
          ["owner", project],
          ["editor", sibling],
        ] as const) {
          expect(
            await response(
              request(
                target,
                orderPreferences,
                "GET",
                undefined,
                member,
                server,
              ),
            ),
          ).toEqual({ revision: 0, preferences: emptyStudioTablePreferences });
        }
        await response(
          call(orderPreferences, "GET", undefined, "outsider"),
          404,
          "NOT_FOUND",
        );

        // Simulate a preference saved while an older registry still supported this column.
        const oldPreferences = {
          ...personal,
          views: [
            {
              ...personal.views[0]!,
              layout: {
                ...groupLayout,
                columns: [
                  ...groupLayout.columns,
                  { id: "retiredOrderColumn", visible: true, width: 110 },
                ],
              },
            },
          ],
        };
        const editorId = accounts.get("editor")!.id;
        await scoped(project.workspaceId, project.id, async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.user_id', ${editorId}, true)`;
          await tx.projectListPreference.update({
            where: {
              projectId_userId_listId: {
                projectId: project.id,
                userId: editorId,
                listId: `studio.table:${definition.id}`,
              },
            },
            data: { preferences: { revision: 1, preferences: oldPreferences } },
          });
        });

        await setRole("editor", "finance", "viewer");
        const limited = await response(active("editor"));
        expect(
          limited.layout.columns.map(({ id }: { id: string }) => id),
        ).not.toContain("paymentStatus");
        expect(
          limited.definition.columns.map(({ id }: { id: string }) => id),
        ).not.toContain("paymentStatus");
        const projectedPreference = await response(
          call(orderPreferences, "GET", undefined, "editor"),
        );
        expect(projectedPreference).toEqual({
          revision: 1,
          preferences: {
            ...personal,
            views: [
              {
                ...personal.views[0]!,
                layout: {
                  ...groupLayout,
                  columns: groupLayout.columns.filter(
                    ({ id }) => id !== "paymentStatus",
                  ),
                },
              },
            ],
          },
        });
        await response(
          call(
            orderPreferences,
            "PUT",
            { expectedRevision: 1, preferences: personal },
            "editor",
          ),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
        const custom = {
          ...delivered,
          columns: delivered.columns.map((column) =>
            column.id === "customerName" ? { ...column, width: 350 } : column,
          ),
        };
        const draft = {
          expectedRevision: 0,
          name: "Synthetic Orders layout",
          layout: custom,
        };
        await response(
          call(path + "/draft", "PUT", draft, "editor"),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
        await response(call(path + "/draft", "PUT", draft));
        await response(
          call(path + "/draft", "PUT", draft),
          409,
          "STUDIO_REVISION_CONFLICT",
        );
        await response(
          call(path + "/publish", "POST", { expectedRevision: 1 }),
        );
        expect(await response(active())).toMatchObject({
          source: "published",
          layout: custom,
        });
        const projected = await response(active("editor"));
        expect(projected.source).toBe("published");
        expect(projected.layout.columns).toContainEqual({
          id: "customerName",
          visible: true,
          width: 350,
        });
        expect(
          projected.layout.columns.map(({ id }: { id: string }) => id),
        ).not.toContain("paymentStatus");
        expect(
          await response(
            request(
              sibling,
              `${path}/active`,
              "GET",
              undefined,
              "owner",
              server,
            ),
          ),
        ).toMatchObject({
          source: "standard",
          layout: delivered,
        });

        await response(
          call(path + "/restore-standard", "POST", { expectedRevision: 2 }),
        );
        expect(await response(active())).toMatchObject({
          source: "standard",
          layout: delivered,
        });
        const profilePath = "/studio/profiles";
        const cockpitLayout: StudioTableLayout = {
          ...salesCockpitTable.standardLayout,
          filters: salesCockpitTable.standardLayout.filters.map((filter) =>
            filter.id === "team"
              ? { ...filter, value: { operator: "equals", value: "warehouse" } }
              : filter,
          ),
        };
        const managed = await response(
          call(profilePath, "POST", {
            document: {
              schemaVersion: 1,
              name: "Synthetic Orders profile",
              defaultForProject: true,
              policy: { tableWidths: false },
              views: [
                {
                  viewKey: definition.viewKey,
                  kind: "table",
                  source: "configuration",
                  configuration: custom,
                },
                {
                  viewKey: salesCockpitTable.viewKey,
                  kind: "table",
                  source: "configuration",
                  configuration: cockpitLayout,
                },
              ],
            },
          }),
        );
        await response(
          call(`${profilePath}/${managed.id}/publish`, "POST", {
            expectedRevision: managed.revision,
          }),
        );
        expect(await response(cockpitActive("editor"))).toMatchObject({
          profile: { level: "project-profile", profileId: managed.id },
          layout: cockpitLayout,
        });
        expect(
          await response(
            request(
              sibling,
              cockpitPath + "/active",
              "GET",
              undefined,
              "owner",
              server,
            ),
          ),
        ).toMatchObject({
          profile: { level: "standard" },
          layout: salesCockpitTable.standardLayout,
        });
        const selected = await response(active("editor"));
        expect(selected.profile).toMatchObject({
          level: "project-profile",
          profileId: managed.id,
          policy: { tableWidths: false },
        });
        expect(selected.layout.columns).toContainEqual({
          id: "customerName",
          visible: true,
          width: 350,
        });
        expect(
          selected.layout.columns.map(({ id }: { id: string }) => id),
        ).not.toContain("paymentStatus");
        await response(
          call(`${profilePath}/${managed.id}/archive`, "POST", {
            expectedRevision: 2,
          }),
        );
        await response(
          call(
            path + "/preferences",
            "PUT",
            {
              expectedRevision: 0,
              context: selected.preferenceContext,
              preferences: emptyStudioTablePreferences,
            },
            "editor",
          ),
          409,
          "STUDIO_PREFERENCES_REVISION_CONFLICT",
        );
        expect(await response(active())).toMatchObject({
          profile: { level: "standard" },
          layout: delivered,
        });

        await scoped(project.workspaceId, project.id, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId: project.id, moduleId: "finance" },
            data: { enabled: false },
          }),
        );
        const withoutFinance = await response(active());
        expect(
          withoutFinance.definition.columns.map(({ id }: { id: string }) => id),
        ).not.toContain("paymentStatus");
        await setRole("editor", "sales", "none");
        await response(active("editor"), 404, "MODULE_NOT_AVAILABLE");
        await response(cockpitActive("editor"), 404, "MODULE_NOT_AVAILABLE");

        await authDb.organizationModule.create({
          data: {
            workspaceId: project.workspaceId,
            moduleId: "sales",
            enabled: true,
            changedBy: accounts.get("owner")!.id,
          },
        });
        setEntitlementsResolver(() => ({
          ...defaultEntitlements(),
          features: {},
        }));
        process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
        expect(await response(active())).toMatchObject({
          source: "standard",
          canEdit: false,
        });
        expect(await response(call(studio))).toEqual({ tables: [] });
        expect(await response(cockpitActive())).toMatchObject({
          source: "standard",
          canEdit: false,
        });
        await response(
          call(path + "/draft", "PUT", { ...draft, expectedRevision: 3 }),
          403,
          "STUDIO_ENTITLEMENT_REQUIRED",
        );

        setEntitlementsResolver(() => ({
          ...defaultEntitlements(),
          modulesAllowed: new Set(),
          features: { studioDesigner: true },
        }));
        await response(active(), 403, "MODULE_ENTITLEMENT_REQUIRED");

        await response(request(project, path + "/active"), 404, "NOT_FOUND");
        await response(
          request(project, cockpitPath + "/active"),
          404,
          "NOT_FOUND",
        );
      } finally {
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
        for (const [key, value] of previous) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        await ordersServer?.close();
      }
    });

    it("keeps published layouts and preferences independent of designer licensing and supports flag-off fallback", async () => {
      const project = await makeProject();
      await response(saveDraft(project));
      await response(publish(project, 1));
      await authDb.organizationModule.create({
        data: {
          workspaceId: project.workspaceId,
          moduleId: "inventory",
          enabled: true,
          changedBy: accounts.get("owner")!.id,
        },
      });
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        features: {},
      }));
      process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
      try {
        expect(
          await response(request(project, `${article}/active`)),
        ).toMatchObject({ source: "published", canEdit: false });
        expect(
          await response(
            request(project, preferences, "PUT", {
              expectedRevision: 0,
              preferences: emptyStudioTablePreferences,
            }),
          ),
        ).toMatchObject({ revision: 1 });
        expect(await response(request(project, studio))).toEqual({
          tables: [],
        });
        await response(
          saveDraft(project, 2),
          403,
          "STUDIO_ENTITLEMENT_REQUIRED",
        );
        setEntitlementsResolver(() => ({
          ...defaultEntitlements(),
          modulesAllowed: new Set(),
          features: { studioDesigner: true },
        }));
        await response(
          request(project, `${article}/active`),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
      }
      process.env.ORBIT_STUDIO_TABLES = "false";
      const off = await buildServer();
      try {
        await response(
          request(project, `${article}/active`, "GET", undefined, "owner", off),
          404,
          "NOT_FOUND",
        );
        expect(
          await response(
            request(project, "/modules", "GET", undefined, "owner", off),
          ),
        ).toMatchObject({
          features: { studioTables: false, studioArticleFull: true },
        });
        await response(
          request(
            project,
            "/inventory/articles",
            "GET",
            undefined,
            "owner",
            off,
          ),
        );
        await response(
          request(
            project,
            "/studio/views/inventory.article.detail/active",
            "GET",
            undefined,
            "owner",
            off,
          ),
        );
      } finally {
        await off.close();
        process.env.ORBIT_STUDIO_TABLES = "true";
      }
    });
  },
);
