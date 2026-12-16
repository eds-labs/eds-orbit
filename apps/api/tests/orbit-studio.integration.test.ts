import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authDb,
  db,
  type Prisma,
  scoped,
} from "../../../packages/db/src/index.ts";
import { advancedArticleStudioView, articleStockOverviewId, articleStudioView } from "../../../packages/studio/src/inventory.ts";
import { fullArticleStudioView } from "../../../packages/studio/src/inventory-full.ts";
import { partnerContactStudioView } from "../../../packages/studio/src/crm.ts";
import { quickArticleStudioView } from "../../../packages/studio/src/inventory-quick.ts";
import { quickPartnerStudioView } from "../../../packages/studio/src/crm-quick.ts";
import { fullArticleStudioComponentIds } from "../../../packages/studio/src/inventory-full-components.ts";
import { changeStudioLayoutType, migrateStudioLayout, walkStudioNodes } from "../../../packages/studio/src/layout.ts";
import {
  canUseSalesOfferDraftStudioLayout,
  canUseSalesOfferRecordStudioLayout,
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferLineEditorId,
  salesOfferQuickStandardLayout,
  salesOfferQuickStudioView,
  salesOfferTotalsId,
} from "../../../packages/studio/src/sales-offer-editor.ts";
import {
  salesDeliveryDetailStandardLayout,
  salesDeliveryDetailStudioView,
  salesDeliveryListTable,
  salesDeliveryQuickStandardLayout,
  salesDeliveryQuickStudioView,
} from "../../../packages/studio/src/sales-deliveries.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices.ts";
import { salesOfferListTable } from "../../../packages/studio/src/sales-offer-list.ts";
import {
  salesOrderConfirmationStudioView,
  salesOrderConfirmationTable,
} from "../../../packages/studio/src/sales-order-confirmation.ts";
import {
  canUseSalesOrderDraftStudioLayout,
  salesOrderDraftAddressEditorId,
  salesOrderDraftLineEditorId,
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
  salesOrderDraftTotalsId,
  salesOrderDetailStudioView,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
} from "../../../packages/studio/src/sales-order-record.ts";
import { salesRecurringOrdersStudioView } from "../../../packages/studio/src/sales-recurring-orders.ts";
import type { StudioLayout } from "../../../packages/studio/src/layout.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const studioPath = `/studio/views/${articleStudioView.key}`;
const standard = articleStudioView.standardLayout;
const custom: StudioLayout = {
  schemaVersion: 1,
  nodes: [
    {
      id: "primary-details",
      kind: "group",
      title: "Primary details",
      span: 12,
      children: [...standard.nodes]
        .reverse()
        .filter((node) => !node.fieldId.endsWith(".gtin"))
        .map((node) => ({ ...node, span: 4 })),
    },
  ],
};

type Role = "owner" | "editor" | "viewer" | "outsider";
type Project = { id: string; workspaceId: string };

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Orbit Studio project layouts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    const workspaces: string[] = [];
    let mainWorkspace: string;
    let isolatedWorkspace: string;
    let reqNo = 0;

    function call(
      project: Project,
      path: string,
      method: "GET" | "POST" | "PUT" | "PATCH" = "GET",
      payload?: object,
      role: Role = "owner",
      server = app,
    ) {
      reqNo += 1;
      return server.inject({
        method,
        url: `/api/projects/${project.id}${path}`,
        remoteAddress: `198.18.${Math.floor(reqNo / 250)}.${(reqNo % 250) + 1}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function response(
      request: ReturnType<typeof call>,
      status = 200,
      code?: string,
    ) {
      const result = await request;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
      return result.json();
    }

    function save(
      project: Project,
      expectedRevision: number,
      layout: object = custom,
      role: Role = "owner",
    ) {
      return call(
        project,
        `${studioPath}/draft`,
        "PUT",
        { expectedRevision, layout, name: "Custom article layout" },
        role,
      );
    }

    async function makeProject(workspaceId = mainWorkspace, enabled = true) {
      const project = await authDb.project.create({
        data: {
          workspaceId,
          name: "Synthetic Studio Project",
          ...(workspaceId === mainWorkspace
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
        tx.projectModule.create({
          data: {
            workspaceId,
            projectId: project.id,
            moduleId: "inventory",
            moduleVersion: "1.0.0",
            enabled,
          },
        }),
      );
      return project;
    }

    beforeAll(async () => {
      vi.stubEnv("ORBIT_STUDIO_ARTICLE", "true");
      vi.stubEnv("ORBIT_STUDIO_QUICK_EDIT", "false");
      vi.stubEnv("ORBIT_INVENTORY", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
      vi.stubEnv("EXECUTION_MODE", "test");
      app = await buildServer();
      for (const role of ["owner", "editor", "viewer", "outsider"] as const) {
        const email = `studio-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.19.91.${accounts.size + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(login.statusCode).toBe(200);
        const cookie = (
          Array.isArray(login.headers["set-cookie"])
            ? login.headers["set-cookie"]
            : [login.headers["set-cookie"]]
        )
          .map((value) => value!.split(";")[0])
          .join("; ");
        accounts.set(role, { id: user.id, cookie });
      }
      const createWorkspace = async (owner: Role, members: Role[] = []) => {
        const { id } = await authDb.workspace.create({
          data: {
            name: "Synthetic Studio workspace",
            members: {
              create: [
                { role: "owner", userId: accounts.get(owner)!.id },
                ...members.map((member) => ({
                  role: "viewer",
                  userId: accounts.get(member)!.id,
                })),
              ],
            },
          },
        });
        workspaces.push(id);
        return id;
      };
      mainWorkspace = await createWorkspace("owner", ["editor", "viewer"]);
      isolatedWorkspace = await createWorkspace("outsider");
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

    it("publishes a validated project layout, reloads it and restores previous and standard versions", async () => {
      const project = await makeProject();
      const article = await response(
        call(project, "/inventory/articles", "POST", {
          sku: "STUDIO-101",
          name: "Synthetic article",
          baseUnitCode: "piece",
          ean: "4006381333931",
        }),
      );
      const list = await response(call(project, "/studio/views"));
      expect(list.views[0]).toMatchObject({
        key: articleStudioView.key,
        permissions: {
          view: true,
          edit: true,
          publish: true,
          restore: true,
          admin: true,
        },
      });
      const initial = await response(call(project, studioPath));
      expect(initial.fields).toHaveLength(articleStudioView.fields.length);
      expect(
        initial.components.map(({ kind }: { kind: string }) => kind),
      ).toEqual([
        "field",
        "group",
        "section",
        "row",
        "column",
        "heading",
        "divider",
      ]);
      expect(initial).toMatchObject({
        standardLayout: standard,
        revision: 0,
        draft: null,
        published: null,
      });
      const attempts = await Promise.all([
        save(project, 0, custom, "editor"),
        save(project, 0, custom, "editor"),
      ]);
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const draft = attempts
        .find(({ statusCode }) => statusCode === 200)!
        .json();
      expect(draft).toMatchObject({
        revision: 1,
        draft: { status: "draft", layout: custom },
        published: null,
      });
      expect(
        await response(call(project, `${studioPath}/active`)),
      ).toMatchObject({ layout: standard, source: "standard" });
      await response(
        call(
          project,
          `${studioPath}/publish`,
          "POST",
          { expectedRevision: 1 },
          "editor",
        ),
        403,
        "FORBIDDEN",
      );
      const first = await response(
        call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }),
      );
      expect(first).toMatchObject({
        revision: 2,
        draft: null,
        published: {
          revision: 2,
          status: "published",
          layout: custom,
          createdBy: accounts.get("editor")!.id,
          updatedBy: accounts.get("owner")!.id,
          publishedBy: accounts.get("owner")!.id,
        },
      });
      const reloaded = await buildServer();
      try {
        expect(
          await response(
            call(
              project,
              `${studioPath}/active`,
              "GET",
              undefined,
              "owner",
              reloaded,
            ),
          ),
        ).toMatchObject({ layout: custom, source: "published" });
      } finally {
        await reloaded.close();
      }
      const afterStudio = await response(
        call(project, `/inventory/articles/${article.id}`),
      );
      expect(afterStudio).toMatchObject({
        name: article.name,
        ean: article.ean,
        version: article.version,
      });
      const edited = await response(
        call(project, `/inventory/articles/${article.id}`, "PATCH", {
          version: article.version,
          name: "Edited Synthetic Article",
        }),
      );
      expect(edited).toMatchObject({
        name: "Edited Synthetic Article",
        ean: "4006381333931",
      });
      await response(
        call(project, `${studioPath}/restore-standard`, "POST", {
          expectedRevision: 2,
        }),
      );
      expect(
        await response(call(project, `${studioPath}/active`)),
      ).toMatchObject({ layout: standard, source: "standard" });
      const past = await response(
        call(project, `${studioPath}/versions?beforeRevision=3`),
      );
      expect(past.versions).toMatchObject([
        { revision: 2, status: "archived" },
      ]);
      await response(
        call(project, `${studioPath}/restore`, "POST", {
          expectedRevision: 3,
          revision: 2,
        }),
      );
      expect(
        await response(call(project, `${studioPath}/active`)),
      ).toMatchObject({ layout: custom, source: "published" });
      const audits = await scoped(project.workspaceId, project.id, (tx) =>
        tx.auditEvent.findMany({
          where: { resourceId: first.layoutId },
          orderBy: { createdAt: "asc" },
        }),
      );
      expect(audits.map(({ action }) => action)).toEqual([
        "studio.save_draft",
        "studio.publish",
        "studio.restore_standard",
        "studio.restore",
      ]);
      expect(audits.at(-1)?.metadata).toEqual({
        viewKey: articleStudioView.key,
        revision: 4,
        sourceRevision: 2,
      });
    });

    it("enforces writes, project and organization boundaries in routes and PostgreSQL", async () => {
      const project = await makeProject();
      const peer = await makeProject();
      const foreign = await makeProject(isolatedWorkspace);
      await response(save(project, 0, custom, "viewer"), 403, "FORBIDDEN");
      await response(save(project, 0, custom, "outsider"), 404, "NOT_FOUND");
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
        save(project, 0, custom, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await response(call(foreign, `${studioPath}/active`), 404, "NOT_FOUND");
      await response(call(project, "/modules"));
      await response(save(project, 0));
      const released = await response(
        call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }),
      );
      expect(await response(call(peer, `${studioPath}/active`))).toMatchObject({
        source: "standard",
      });
      await response(
        call(peer, `${studioPath}/restore`, "POST", {
          expectedRevision: 0,
          revision: 2,
        }),
        404,
        "STUDIO_VERSION_NOT_FOUND",
      );
      expect(await db.studioLayout.count()).toBe(0);
      for (const other of [peer, foreign]) {
        const count = await scoped(other.workspaceId, other.id, (tx) =>
          tx.studioLayoutRevision.count({
            where: { layoutId: released.layoutId },
          }),
        );
        expect(count).toBe(0);
      }
      const publishedDelete = await scoped(
        project.workspaceId,
        project.id,
        (tx) =>
          tx.studioLayoutRevision.deleteMany({
            where: { layoutId: released.layoutId },
          }),
      );
      expect(publishedDelete.count).toBe(0);
      await expect(
        scoped(project.workspaceId, project.id, (tx) =>
          tx.studioLayoutRevision.updateMany({
            where: { layoutId: released.layoutId },
            data: { configuration: { schemaVersion: 99 } },
          }),
        ),
      ).rejects.toThrow();
      const disabled = await makeProject(mainWorkspace, false);
      await response(
        call(disabled, `${studioPath}/active`),
        404,
        "MODULE_DISABLED",
      );
    });

    it("rejects unregistered nodes and properties and protects required form modes", async () => {
      const project = await makeProject();
      const first = standard.nodes[0]!;
      const invalidNodes = [
        { ...first, fieldId: "erp.article.unknown" },
        { ...first, kind: "unknown" },
        { ...first, extra: "forbidden" },
      ];
      for (const node of invalidNodes) {
        await response(
          save(project, 0, { schemaVersion: 1, nodes: [node] }),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
      }
      const empty = { schemaVersion: 1, nodes: [] };
      const validation = await response(
        call(project, `${studioPath}/validate`, "POST", { layout: empty }),
      );
      expect(validation).toMatchObject({
        valid: false,
        issues: expect.any(Array),
      });
      await response(save(project, 0, empty));
      await response(
        call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }),
        400,
        "STUDIO_LAYOUT_INVALID",
      );
      expect(await response(call(project, studioPath))).toMatchObject({
        revision: 1,
        published: null,
      });
      expect(
        await response(call(project, `${studioPath}/active`)),
      ).toMatchObject({ source: "standard" });
    });

    it("serves published layouts independently of designer licensing and keeps old forms available when off", async () => {
      const project = await makeProject();
      await response(save(project, 0));
      await response(
        call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }),
      );
      await authDb.organizationModule.upsert({
        where: {
          workspaceId_moduleId: {
            workspaceId: project.workspaceId,
            moduleId: "inventory",
          },
        },
        create: {
          workspaceId: project.workspaceId,
          moduleId: "inventory",
          enabled: true,
          changedBy: accounts.get("owner")!.id,
        },
        update: { enabled: true },
      });
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        features: {},
      }));
      process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
      try {
        expect(
          await response(call(project, `${studioPath}/active`)),
        ).toMatchObject({ source: "published", canEdit: false });
        await response(save(project, 2), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        expect(await response(call(project, "/studio/views"))).toEqual({
          views: [],
        });
      } finally {
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
      }
      process.env.ORBIT_STUDIO_ARTICLE = "false";
      const off = await buildServer();
      try {
        await response(
          call(project, `${studioPath}/active`, "GET", undefined, "owner", off),
          404,
          "NOT_FOUND",
        );
        const modules = await response(
          call(project, "/modules", "GET", undefined, "owner", off),
        );
        expect(modules.features.studioArticle).toBe(false);
        const item = await response(
          call(
            project,
            "/inventory/articles",
            "POST",
            { sku: "FLAG-OFF", name: "Legacy path", baseUnitCode: "piece" },
            "owner",
            off,
          ),
        );
        expect(item.name).toBe("Legacy path");
      } finally {
        await off.close();
        process.env.ORBIT_STUDIO_ARTICLE = "true";
      }
    });

    it("loads a persisted V1 layout, publishes its deterministic V2 projection, rolls the flag back and restores V1", async () => {
      const project = await makeProject();
      await response(save(project, 0));
      await response(call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }));
      process.env.ORBIT_STUDIO_ADVANCED = "true";
      const advanced = await buildServer();
      try {
        expect(await response(call(project, `${studioPath}/active`, "GET", undefined, "owner", advanced)))
          .toMatchObject({ source: "published", layout: custom });
        const migrated = migrateStudioLayout(advancedArticleStudioView, custom);
        expect(migrated.ok).toBe(true);
        if (!migrated.ok) throw new Error("V1 migration failed");
        expect(migrated.layout.nodes).toEqual(custom.nodes);
        const hybrid = changeStudioLayoutType(migrated.layout, "hybrid");
        if (!hybrid) throw new Error("Hybrid conversion failed");
        const pane = [...walkStudioNodes(hybrid.nodes)].find(({ node }) => node.kind === "tabContent")?.node;
        if (!pane || !("children" in pane)) throw new Error("Missing tab pane");
        pane.children.push({ kind: "registered", componentId: articleStockOverviewId, id: "stock", span: 12 });
        await response(call(project, `${studioPath}/draft`, "PUT", { expectedRevision: 2, layout: hybrid }, "owner", advanced));
        expect(await response(call(project, `${studioPath}/active`, "GET", undefined, "owner", advanced)))
          .toMatchObject({ layout: custom });
        await response(call(project, `${studioPath}/publish`, "POST", { expectedRevision: 3 }, "owner", advanced));
        expect(await response(call(project, `${studioPath}/active`, "GET", undefined, "owner", advanced)))
          .toMatchObject({ source: "published", layout: hybrid });
        expect(await response(call(project, `${studioPath}/active`)))
          .toMatchObject({ source: "standard", layout: standard });
        await response(call(project, `${studioPath}/restore`, "POST", { expectedRevision: 4, revision: 2 }, "owner", advanced));
        expect(await response(call(project, `${studioPath}/active`)))
          .toMatchObject({ source: "published", layout: custom });
        const saved = await scoped(project.workspaceId, project.id, (tx) => tx.studioLayoutRevision.findMany({
          where: { status: { in: ["archived", "published"] } },
          orderBy: { revision: "asc" },
          select: { revision: true, schemaVersion: true },
        }));
        expect(saved).toEqual([{ revision: 2, schemaVersion: 1 }, { revision: 4, schemaVersion: 2 }, { revision: 5, schemaVersion: 1 }]);
      } finally {
        await advanced.close();
        delete process.env.ORBIT_STUDIO_ADVANCED;
      }
    });

    it("validates the CRM contact view under its own module and rejects guarded required inputs and foreign widgets", async () => {
      const project = await makeProject();
      const foreign = await makeProject(isolatedWorkspace);
      const crmPath = "/studio/views/" + partnerContactStudioView.key;
      await scoped(project.workspaceId, project.id, (tx) => tx.projectModule.create({ data: {
        workspaceId: project.workspaceId, projectId: project.id, moduleId: "crm",
        moduleVersion: "1.0.0", enabled: true,
      }}));
      process.env.ORBIT_STUDIO_PARTNER = "true";
      process.env.ORBIT_CRM = "true";
      const advanced = await buildServer();
      try {
        await response(call(project, crmPath), 404, "NOT_FOUND");
        await response(call(foreign, crmPath, "GET", undefined, "owner", advanced), 404, "NOT_FOUND");
        await response(call(project, crmPath, "GET", undefined, "viewer", advanced), 403, "FORBIDDEN");
        const detail = await response(call(project, crmPath, "GET", undefined, "owner", advanced));
        expect(detail.definition.layoutTypes).toContain("hybrid");
        expect(detail.view.module).toBe("crm");
        const layout = structuredClone<StudioLayout>(partnerContactStudioView.standardLayout);
        const field = [...walkStudioNodes(layout.nodes)].find(({ node }) => node.kind === "field" && node.fieldId === "erp.partnerContact.email")?.node;
        if (!field || field.kind !== "field") throw new Error("Expected contact email");
        field.visibility = "view";
        const validation = await response(call(project, crmPath + "/validate", "POST", { layout }, "owner", advanced));
        expect(validation.valid).toBe(false);
        expect(validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: field.id })]));
        field.visibility = "always";
        const pane = [...walkStudioNodes(layout.nodes)].find(({ node }) => node.kind === "tabContent")?.node;
        if (!pane || !("children" in pane)) throw new Error("Expected contact tab content");
        pane.children.push({ kind: "registered", id: "unavailable", componentId: articleStockOverviewId, span: 12 });
        await response(call(project, crmPath + "/draft", "PUT", { expectedRevision: 0, layout }, "owner", advanced), 400, "STUDIO_LAYOUT_INVALID");
      } finally {
        await advanced.close();
        delete process.env.ORBIT_STUDIO_PARTNER;
        delete process.env.ORBIT_CRM;
      }
    });

    it("publishes the full article layout independently of the pilot and preserves the allowed fallback paths", async () => {
      const project = await makeProject();
      const independent = await makeProject();
      const foreign = await makeProject(isolatedWorkspace);
      const disabled = await makeProject(mainWorkspace, false);
      const full = `/studio/views/${fullArticleStudioView.key}`;
      await response(save(project, 0));
      await response(call(project, `${studioPath}/publish`, "POST", { expectedRevision: 1 }));
      await response(call(project, `${full}/active`), 404, "NOT_FOUND");

      vi.stubEnv("ORBIT_STUDIO_ARTICLE_FULL", "true");
      const enabled = await buildServer();
      try {
        const fullCall = (path: string, method: "GET" | "PUT" | "POST" = "GET", body?: object, role: Role = "owner") =>
          call(project, full + path, method, body, role, enabled);
        const delivered = fullArticleStudioView.standardLayout;
        expect(await response(fullCall("/active")))
          .toMatchObject({ source: "standard", layout: delivered, canEdit: true });
        await response(fullCall("/active", "GET", undefined, "viewer"), 403, "FORBIDDEN");
        await response(fullCall("", "GET", undefined, "viewer"), 403, "FORBIDDEN");
        await response(call(foreign, `${full}/active`, "GET", undefined, "owner", enabled), 404, "NOT_FOUND");
        await response(call(disabled, `${full}/active`, "GET", undefined, "owner", enabled), 404, "MODULE_DISABLED");

        const draft = structuredClone(delivered);
        const name = [...walkStudioNodes(draft.nodes)].find(({ node }) => node.kind === "field" && node.fieldId === "erp.article.name")?.node;
        if (name?.kind !== "field") throw new Error("Missing article name field");
        name.visibility = "view";
        const validation = await response(fullCall("/validate", "POST", { layout: draft }));
        expect(validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: name.id })]));
        name.visibility = "always";
        name.label = "Synthetic published article name";
        await response(fullCall("/draft", "PUT", { expectedRevision: 0, layout: draft }));
        await response(fullCall("/publish", "POST", { expectedRevision: 1 }, "viewer"), 403, "FORBIDDEN");
        await response(fullCall("/publish", "POST", { expectedRevision: 1 }));
        expect(await response(fullCall("/active"))).toMatchObject({ source: "published", layout: draft });
        expect(await response(call(independent, `${full}/active`, "GET", undefined, "owner", enabled)))
          .toMatchObject({ source: "standard", layout: delivered });
        expect(await response(call(project, `${studioPath}/active`, "GET", undefined, "owner", enabled)))
          .toMatchObject({ source: "published", layout: custom });
        await response(call(project, `${full}/active`), 404, "NOT_FOUND");
        await response(fullCall("/restore-standard", "POST", { expectedRevision: 2 }));
        expect(await response(fullCall("/active"))).toMatchObject({ source: "standard", layout: delivered });
        await response(fullCall("/restore", "POST", { expectedRevision: 3, revision: 2 }));
        expect(await response(fullCall("/active"))).toMatchObject({ source: "published", layout: draft });
      } finally {
        await enabled.close();
        delete process.env.ORBIT_STUDIO_ARTICLE_FULL;
      }
    });

    it("keeps quick-workspace publications independent and enforces the owning module access", async () => {
      const project = await makeProject();
      const peer = await makeProject();
      const foreign = await makeProject(isolatedWorkspace);
      const quick = `/studio/views/${quickArticleStudioView.key}`;
      const crm = `/studio/views/${quickPartnerStudioView.key}`;
      const full = `/studio/views/${fullArticleStudioView.key}`;
      await scoped(project.workspaceId, project.id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.id,
            moduleId: "crm",
            moduleVersion: "1.0.0",
            enabled: true,
          },
        }),
      );
      for (const path of [quick, crm]) {
        await response(call(project, `${path}/active`), 404, "NOT_FOUND");
      }
      expect(
        (await response(call(project, "/modules"))).features.studioQuickEdit,
      ).toBe(false);

      const flags = {
        ORBIT_STUDIO_ARTICLE: "false",
        ORBIT_STUDIO_ARTICLE_FULL: "false",
        ORBIT_STUDIO_PARTNER: "false",
        ORBIT_STUDIO_TABLES: "false",
        ORBIT_STUDIO_QUICK_EDIT: "true",
        ORBIT_CRM: "true",
      };
      const oldFlags = Object.keys(flags).map(
        (key) => [key, process.env[key]] as const,
      );
      Object.assign(process.env, flags);
      let quickOnly: Awaited<ReturnType<typeof buildServer>> | undefined;
      let withFull: Awaited<ReturnType<typeof buildServer>> | undefined;
      try {
        quickOnly = await buildServer();
        const get = (
          path: string,
          scope = project,
          role: Role = "owner",
          server = quickOnly,
        ) => call(scope, path, "GET", undefined, role, server);
        const change = (path: string, method: "PUT" | "POST", body: object) =>
          call(project, quick + path, method, body, "owner", quickOnly);
        expect((await response(get("/modules"))).features.studioQuickEdit).toBe(
          true,
        );
        const capabilities = await quickOnly.inject({
          method: "GET",
          url: "/api/management/capabilities",
          headers: {
            origin: process.env.APP_ORIGIN!,
            cookie: accounts.get("owner")!.cookie,
          },
        });
        expect(capabilities.statusCode).toBe(200);
        expect(capabilities.json().flags.studio).toBe(true);
        const list = await response(get("/studio/views"));
        expect(
          list.views.map(({ key }: { key: string }) => key).sort(),
        ).toEqual([quickPartnerStudioView.key, quickArticleStudioView.key]);
        await response(get(`${full}/active`), 404, "NOT_FOUND");
        await response(get(`${studioPath}/active`), 404, "NOT_FOUND");
        await response(
          get(`${quick}/active`, project, "viewer"),
          403,
          "FORBIDDEN",
        );
        await response(get(`${quick}/active`, foreign), 404, "NOT_FOUND");
        await response(get(`${crm}/active`, peer), 404, "MODULE_DISABLED");
        await response(
          get(`${crm}/active`, project, "viewer"),
          403,
          "FORBIDDEN",
        );
        expect(await response(get(`${crm}/active`))).toMatchObject({
          source: "standard",
          layout: quickPartnerStudioView.standardLayout,
        });

        const draft = structuredClone(quickArticleStudioView.standardLayout);
        const master = [...walkStudioNodes(draft.nodes)].find(
          ({ node }) => node.id === "master",
        )?.node;
        if (master?.kind !== "tab") throw new Error("Missing quick master tab");
        master.title = "Quick-edit master record";
        const invalid = structuredClone(draft);
        invalid.nodes.push({
          id: "stock-booking",
          kind: "registered",
          componentId: fullArticleStudioComponentIds.stockBooking,
          span: 12,
        });
        await response(
          change("/draft", "PUT", { expectedRevision: 0, layout: invalid }),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
        const saveDraft = () =>
          change("/draft", "PUT", { expectedRevision: 0, layout: draft });
        await response(saveDraft());
        await response(saveDraft(), 409, "STUDIO_REVISION_CONFLICT");
        await response(change("/publish", "POST", { expectedRevision: 1 }));
        expect(await response(get(`${quick}/active`))).toMatchObject({
          source: "published",
          layout: draft,
        });
        expect(await response(get(`${quick}/active`, peer))).toMatchObject({
          source: "standard",
          layout: quickArticleStudioView.standardLayout,
        });
        await response(
          change("/restore-standard", "POST", { expectedRevision: 2 }),
        );
        expect(await response(get(`${quick}/active`))).toMatchObject({
          source: "standard",
        });
        await response(
          change("/restore", "POST", { expectedRevision: 3, revision: 2 }),
        );
        await response(call(project, `${quick}/active`), 404, "NOT_FOUND");

        process.env.ORBIT_STUDIO_ARTICLE_FULL = "true";
        withFull = await buildServer();
        expect(
          await response(get(`${quick}/active`, project, "owner", withFull)),
        ).toMatchObject({ source: "published", layout: draft });
        expect(
          await response(get(`${full}/active`, project, "owner", withFull)),
        ).toMatchObject({
          source: "standard",
          layout: fullArticleStudioView.standardLayout,
        });
      } finally {
        await withFull?.close();
        await quickOnly?.close();
        for (const [key, value] of oldFlags) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    it("isolates independent Orders layouts, version history and profiles within Sales access", async () => {
      const flags = {
        ORBIT_STUDIO_ARTICLE: "false",
        ORBIT_STUDIO_ARTICLE_FULL: "false",
        ORBIT_STUDIO_PARTNER: "false",
        ORBIT_STUDIO_PARTNER_FULL: "false",
        ORBIT_STUDIO_QUICK_EDIT: "false",
        ORBIT_STUDIO_CUSTOMERS: "false",
        ORBIT_STUDIO_SUPPLIERS: "false",
        ORBIT_STUDIO_SALES_WORKSPACES: "true",
        ORBIT_STUDIO_PROFILES: "true",
        ORBIT_SALES: "true",
      };
      const previous = Object.keys(flags).map(
        (key) => [key, process.env[key]] as const,
      );
      Object.assign(process.env, flags);
      let server: Awaited<ReturnType<typeof buildServer>> | undefined;
      let flagOff: Awaited<ReturnType<typeof buildServer>> | undefined;
      try {
        const ordersServer = await buildServer();
        server = ordersServer;
        const project = await makeProject();
        const sibling = await makeProject();
        const disabled = await makeProject();
        const foreign = await makeProject(isolatedWorkspace);
        for (const target of [project, sibling, disabled, foreign]) {
          await scoped(target.workspaceId, target.id, (tx) =>
            tx.projectModule.create({
              data: {
                workspaceId: target.workspaceId,
                projectId: target.id,
                moduleId: "sales",
                moduleVersion: "1.0.0",
                enabled: target.id !== disabled.id,
              },
            }),
          );
        }
        const request = (
          path: string,
          method: "GET" | "PUT" | "POST" = "GET",
          body?: object,
          target = project,
          role: Role = "owner",
        ) => call(target, path, method, body, role, ordersServer);
        const active = (path: string, target = project, role: Role = "owner") =>
          request(path + "/active", "GET", undefined, target, role);
        const detail = `/studio/views/${salesOrderDetailStudioView.key}`;
        const quick = `/studio/views/${salesOrderQuickStudioView.key}`;
        const offer = `/studio/views/${salesOfferDetailStudioView.key}`;
        const offerQuick = `/studio/views/${salesOfferQuickStudioView.key}`;
        const offerTable = `/studio/tables/${salesOfferListTable.id}`;
        const delivery = `/studio/views/${salesDeliveryDetailStudioView.key}`;
        const deliveryQuick = `/studio/views/${salesDeliveryQuickStudioView.key}`;
        const deliveryTable = `/studio/tables/${salesDeliveryListTable.id}`;
        const confirmation = `/studio/views/${salesOrderConfirmationStudioView.key}`;
        const recurring = `/studio/views/${salesRecurringOrdersStudioView.key}`;
        const confirmationTable = `/studio/tables/${salesOrderConfirmationTable.id}`;
        const list = await response(request("/studio/views"));
        expect(list.views.map(({ key }: { key: string }) => key).sort()).toEqual([
          salesDeliveryDetailStudioView.key,
          salesDeliveryQuickStudioView.key,
          salesInvoiceDetailStudioView.key,
          salesInvoiceQuickStudioView.key,
          salesOfferDetailStudioView.key,
          salesOfferQuickStudioView.key,
          salesOrderConfirmationStudioView.key,
          salesOrderDetailStudioView.key,
          salesOrderQuickStudioView.key,
          salesRecurringOrdersStudioView.key,
        ]);
        expect(await response(active(recurring))).toMatchObject({
          source: "standard",
          layout: salesRecurringOrdersStudioView.standardLayout,
        });
        await response(active(recurring, project, "editor"), 403, "FORBIDDEN");
        await response(active(recurring, foreign), 404, "NOT_FOUND");
        await response(active(recurring, disabled), 404, "MODULE_DISABLED");
        for (const invoiceView of [
          salesInvoiceQuickStudioView,
          salesInvoiceDetailStudioView,
        ]) {
          const invoice = `/studio/views/${invoiceView.key}`;
          expect(await response(request(invoice))).toMatchObject({
            definition: {
              complexComponents: expect.arrayContaining([
                expect.objectContaining({
                  id: salesInvoiceComponentIds.settlement,
                  permission: "finance.read",
                  license: "module:finance",
                  modes: ["view"],
                }),
              ]),
            },
          });
          await response(active(invoice, project, "viewer"), 403, "FORBIDDEN");
          await response(active(invoice, foreign), 404, "NOT_FOUND");
          await response(active(invoice, disabled), 404, "MODULE_DISABLED");
          const invalid = structuredClone(invoiceView.standardLayout);
          const payment = [...walkStudioNodes(invalid.nodes)].find(
            ({ node }) =>
              node.kind === "registered" &&
              node.componentId === salesInvoiceComponentIds.settlement,
          )?.node;
          if (!payment || payment.kind !== "registered")
            throw new Error("Missing registered Finance projection");
          payment.componentId = "sales.invoice.record-payment";
          await response(
            request(invoice + "/draft", "PUT", {
              expectedRevision: 0,
              layout: invalid,
            }),
            400,
            "STUDIO_LAYOUT_INVALID",
          );

        }
        expect(await response(active(confirmation))).toMatchObject({
          source: "standard",
          layout: salesOrderConfirmationStudioView.standardLayout,
        });
        expect(await response(request(offer))).toMatchObject({
          definition: {
            modes: [...salesOfferDetailStudioView.modes],
            complexComponents: expect.arrayContaining([
              expect.objectContaining({
                id: salesOfferLineEditorId,
                permission: "sales.write",
                preview: "synthetic",
              }),
              expect.objectContaining({
                id: salesOfferTotalsId,
                permission: "sales.write",
                preview: "synthetic",
              }),
            ]),
          },
        });
        const offerStandard = salesOfferDetailStudioView.standardLayout;
        expect(await response(active(offer))).toMatchObject({
          source: "standard",
          layout: offerStandard,
        });
        await response(active(offer, project, "viewer"), 403, "FORBIDDEN");
        await response(active(offer, project, "outsider"), 404, "NOT_FOUND");
        await response(active(offer, foreign), 404, "NOT_FOUND");
        await response(active(offer, disabled), 404, "MODULE_DISABLED");
        const historical = salesOfferDraftStandardLayout("en");
        const offerLayout = {
          ...historical,
          nodes: [...historical.nodes]
            .filter(({ kind }) => kind === "registered")
            .reverse(),
        };
        const wrongDocument = structuredClone(offerLayout);
        const wrongComponent = wrongDocument.nodes[0];
        if (wrongComponent?.kind !== "registered")
          throw new Error("Missing offer component");
        wrongComponent.componentId = salesOrderDraftTotalsId;
        await response(
          request(offer + "/draft", "PUT", {
            expectedRevision: 0,
            layout: wrongDocument,
          }),
          400,
          "STUDIO_LAYOUT_INVALID",
        );
        await response(
          request(offer + "/draft", "PUT", {
            expectedRevision: 0,
            layout: offerLayout,
          }),
        );
        await response(
          request(offer + "/publish", "POST", { expectedRevision: 1 }),
        );
        const offerPublication = await response(active(offer));
        expect(offerPublication).toMatchObject({
          source: "published",
          layout: offerLayout,
        });
        expect(canUseSalesOfferDraftStudioLayout(offerPublication.layout)).toBe(
          true,
        );
        expect(canUseSalesOfferRecordStudioLayout(offerPublication.layout)).toBe(
          false,
        );
        expect(await response(active(offer, sibling))).toMatchObject({
          source: "standard",
          layout: offerStandard,
        });
        await response(
          request(offer + "/restore-standard", "POST", { expectedRevision: 2 }),
        );
        expect(await response(active(offer))).toMatchObject({
          source: "standard",
          layout: offerStandard,
        });

        const offerQuickLayout = salesOfferQuickStandardLayout("en");
        const offerQuickTabs = offerQuickLayout.nodes[0];
        if (offerQuickTabs?.kind !== "tabs")
          throw new Error("Missing Offer Quick tabs");
        const offerQuickOverview = offerQuickTabs.children.find(
          ({ id }) => id === "overview",
        );
        if (offerQuickOverview?.kind !== "tab")
          throw new Error("Missing Offer Quick overview");
        offerQuickOverview.title = "Synthetic offer quick overview";
        const offerTableLayout = {
          ...salesOfferListTable.standardLayout,
          columns: salesOfferListTable.standardLayout.columns.map((column) =>
            column.id === "validThrough" ? { ...column, visible: false } : column,
          ),
        };
        expect(await response(active(offerQuick))).toMatchObject({
          source: "standard",
          layout: salesOfferQuickStudioView.standardLayout,
        });
        expect(await response(active(offerTable))).toMatchObject({
          source: "standard",
          layout: salesOfferListTable.standardLayout,
        });
        for (const [path, layout] of [
          [offerQuick, offerQuickLayout],
          [offerTable, offerTableLayout],
        ] as const) {
          await response(active(path, project, "viewer"), 403, "FORBIDDEN");
          await response(active(path, foreign), 404, "NOT_FOUND");
          await response(active(path, disabled), 404, "MODULE_DISABLED");
          const draft = await response(
            request(path + "/draft", "PUT", { expectedRevision: 0, layout }),
          );
          await response(
            request(path + "/publish", "POST", { expectedRevision: draft.revision }),
          );
          expect(await response(active(path))).toMatchObject({
            source: "published",
            layout,
          });
          expect(await response(active(path, sibling))).toMatchObject({
            source: "standard",
          });
        }

        const deliveryQuickLayout = salesDeliveryQuickStandardLayout("en");
        const deliveryDetailLayout = salesDeliveryDetailStandardLayout("en");
        const deliveryTabs = deliveryQuickLayout.nodes[0];
        const deliveryNavigation = deliveryDetailLayout.nodes[0];
        if (deliveryTabs?.kind !== "tabs" || deliveryNavigation?.kind !== "navigation")
          throw new Error("Missing delivery navigation");
        deliveryTabs.children.reverse();
        deliveryNavigation.children.reverse();
        const deliveryListLayout = {
          ...salesDeliveryListTable.standardLayout,
          columns: salesDeliveryListTable.standardLayout.columns.map((column) =>
            column.id === "orderRevision" ? { ...column, visible: true } : column,
          ),
        };
        for (const [path, layout, standard] of [
          [delivery, deliveryDetailLayout, salesDeliveryDetailStudioView.standardLayout],
          [deliveryQuick, deliveryQuickLayout, salesDeliveryQuickStudioView.standardLayout],
          [deliveryTable, deliveryListLayout, salesDeliveryListTable.standardLayout],
        ] as const) {
          expect(await response(active(path))).toMatchObject({ source: "standard", layout: standard });
          await response(active(path, project, "viewer"), 403, "FORBIDDEN");
          await response(active(path, project, "outsider"), 404, "NOT_FOUND");
          await response(active(path, foreign), 404, "NOT_FOUND");
          await response(active(path, disabled), 404, "MODULE_DISABLED");
          const draft = await response(
            request(path + "/draft", "PUT", { expectedRevision: 0, layout }),
          );
          await response(
            request(path + "/publish", "POST", { expectedRevision: draft.revision }),
          );
          expect(await response(active(path))).toMatchObject({ source: "published", layout });
          expect(await response(active(path, sibling))).toMatchObject({ source: "standard", layout: standard });
          await response(
            request(path + "/restore-standard", "POST", { expectedRevision: draft.revision + 1 }),
          );
          expect(await response(active(path))).toMatchObject({ source: "standard", layout: standard });
        }

        const views = [
          { path: quick, view: salesOrderQuickStudioView, section: "positions" },
          { path: detail, view: salesOrderDetailStudioView, section: "overview" },
        ];
        for (const { path, view, section } of views) {
          expect(await response(active(path))).toMatchObject({
            source: "standard",
            layout: view.standardLayout,
            profile: { level: "standard" },
            canEdit: true,
          });
          const metadata = await response(request(path));
          expect(metadata.definition.modes).toEqual(view.modes);
          const editorModes = path === quick ? ["edit"] : ["create", "edit"];
          expect(metadata.fields).toContainEqual(
            expect.objectContaining({
              id: salesOrderDraftStudioFieldIds.customerId,
              modes: editorModes,
              writePermission: "sales.write",
            }),
          );
          expect(metadata.definition.complexComponents).toEqual(
            expect.arrayContaining(
              [
                salesOrderDraftAddressEditorId,
                salesOrderDraftLineEditorId,
                salesOrderDraftTotalsId,
              ].map((id) =>
                expect.objectContaining({
                  id,
                  modes: editorModes,
                  views: [view.key],
                  permission: "sales.write",
                }),
              ),
            ),
          );
          expect(metadata.definition.complexComponents).toContainEqual(
            expect.objectContaining({
              id: salesOrderStudioComponentIds.payments,
              permission: "finance.read",
              license: "module:finance",
              preview: "synthetic",
            }),
          );
          expect(metadata.fields).toHaveLength(view.fields.length);
          await response(active(path, project, "viewer"), 403, "FORBIDDEN");
          await response(active(path, project, "outsider"), 404, "NOT_FOUND");
          await response(active(path, foreign), 404, "NOT_FOUND");
          await response(active(path, disabled), 404, "MODULE_DISABLED");

          const next = structuredClone(view.standardLayout);
          const node = [...walkStudioNodes(next.nodes)].find(
            ({ node }) => node.id === section,
          )?.node;
          if (node?.kind !== "tab" && node?.kind !== "navItem")
            throw new Error("Missing order navigation section");
          node.title = `Custom ${section}`;
          const draftPlacements = new Set([
            "field-customerId",
            "panel-draft-address",
            "panel-draft-lines",
            "panel-draft-totals",
          ]);
          for (const { node } of walkStudioNodes(next.nodes)) {
            if (!("children" in node)) continue;
            node.children = node.children.filter(
              ({ id }) => !draftPlacements.has(id),
            );
          }
          const invalid = structuredClone(next);
          const registered = [...walkStudioNodes(invalid.nodes)].find(
            ({ node }) => node.kind === "registered",
          )?.node;
          if (registered?.kind !== "registered")
            throw new Error("Missing registered order component");
          registered.componentId = "sales.order.postPayment";
          await response(
            request(path + "/draft", "PUT", {
              expectedRevision: 0,
              layout: invalid,
            }),
            400,
            "STUDIO_LAYOUT_INVALID",
          );
          const draft = { expectedRevision: 0, layout: next };
          await response(request(path + "/draft", "PUT", draft));
          await response(
            request(path + "/draft", "PUT", draft),
            409,
            "STUDIO_REVISION_CONFLICT",
          );
          await response(
            request(path + "/publish", "POST", { expectedRevision: 1 }),
          );
          const published = await response(active(path));
          expect(published).toMatchObject({ source: "published", layout: next });
          expect(canUseSalesOrderDraftStudioLayout(published.layout, "edit")).toBe(
            false,
          );
          expect(await response(active(path, sibling))).toMatchObject({
            source: "standard",
            layout: view.standardLayout,
          });
          if (path === quick) {
            expect(await response(active(detail))).toMatchObject({
              source: "standard",
              layout: salesOrderDetailStudioView.standardLayout,
            });
          }
          await response(
            request(path + "/restore-standard", "POST", { expectedRevision: 2 }),
          );
          const restored = await response(active(path));
          expect(restored).toMatchObject({
            source: "standard",
            layout: view.standardLayout,
          });
          expect(canUseSalesOrderDraftStudioLayout(restored.layout, "edit")).toBe(
            true,
          );
          await response(
            request(path + "/restore", "POST", {
              expectedRevision: 3,
              revision: 2,
            }),
          );
          expect(await response(active(path))).toMatchObject({
            source: "published",
            layout: next,
          });
          await response(
            request(path + "/restore-standard", "POST", { expectedRevision: 4 }),
          );
        }

        const profileLayout = salesOrderQuickDraftStandardLayout("en");
        const positions = profileLayout.nodes[0];
        if (positions?.kind !== "tabs" || positions.children[0]?.kind !== "tab")
          throw new Error("Missing order tabs");
        positions.children[0].title = "Project profile items";
        const managed = await response(
          request("/studio/profiles", "POST", {
            document: {
              schemaVersion: 1,
              name: "Synthetic Orders forms profile",
              defaultForProject: true,
              policy: { personalForm: false },
              views: [
                {
                  viewKey: salesOrderQuickStudioView.key,
                  kind: "form",
                  source: "configuration",
                  configuration: profileLayout,
                },
              ],
            },
          }),
        );
        const profile = `/studio/profiles/${managed.id}`;
        await response(
          request(profile + "/publish", "POST", {
            expectedRevision: managed.revision,
          }),
        );
        const activeQuickDraft = await response(active(quick, project, "editor"));
        expect(activeQuickDraft).toMatchObject({
          profile: {
            level: "project-profile",
            profileId: managed.id,
            policy: { personalForm: false },
          },
          canEditPersonal: false,
          layout: profileLayout,
        });
        expect(
          canUseSalesOrderDraftStudioLayout(activeQuickDraft.layout, "edit"),
        ).toBe(true);
        expect(await response(active(detail))).toMatchObject({
          profile: { level: "standard" },
          layout: salesOrderDetailStudioView.standardLayout,
        });
        const draftLayout = salesOrderDraftStandardLayout("en");
        const draftSection = [...walkStudioNodes(draftLayout.nodes)].find(
          ({ node }) => node.id === "overview",
        )?.node;
        if (draftSection?.kind !== "navItem")
          throw new Error("Missing draft section");
        draftSection.title = "Draft profile header";
        const draftPositions = [...walkStudioNodes(draftLayout.nodes)].find(
          ({ node }) => node.id === "positions",
        )?.node;
        if (draftPositions?.kind !== "navItem")
          throw new Error("Missing draft positions");
        draftPositions.children = draftPositions.children.filter(
          (node) =>
            node.kind !== "registered" ||
            node.componentId !== salesOrderDraftTotalsId,
        );
        const revised = await response(
          request(profile + "/draft", "PUT", {
            expectedRevision: 2,
            document: {
              ...managed.draft.document,
              views: [
                ...managed.draft.document.views,
                {
                  viewKey: salesOrderDetailStudioView.key,
                  kind: "form",
                  source: "configuration",
                  configuration: draftLayout,
                },
                {
                  viewKey: salesOfferDetailStudioView.key,
                  kind: "form",
                  source: "configuration",
                  configuration: offerLayout,
                },
                {
                  viewKey: salesOfferQuickStudioView.key,
                  kind: "form",
                  source: "configuration",
                  configuration: offerQuickLayout,
                },
                {
                  viewKey: salesOfferListTable.viewKey,
                  kind: "table",
                  source: "configuration",
                  configuration: offerTableLayout,
                },
              ],
            },
          }),
        );
        await response(
          request(profile + "/publish", "POST", {
            expectedRevision: revised.revision,
          }),
        );
        expect(await response(active(offer, project, "editor"))).toMatchObject({
          layout: offerLayout,
          profile: { level: "project-profile", profileId: managed.id },
        });
        expect(await response(active(offerQuick, project, "editor"))).toMatchObject({
          layout: offerQuickLayout,
          profile: { level: "project-profile", profileId: managed.id },
        });
        expect(await response(active(offerTable, project, "editor"))).toMatchObject({
          layout: offerTableLayout,
          profile: { level: "project-profile", profileId: managed.id },
        });
        const activeDraft = await response(active(detail, project, "editor"));
        expect(activeDraft).toMatchObject({
          layout: draftLayout,
          profile: { level: "project-profile", profileId: managed.id },
        });
        expect(
          canUseSalesOrderDraftStudioLayout(activeDraft.layout, "create"),
        ).toBe(true);
        expect(canUseSalesOrderDraftStudioLayout(activeDraft.layout, "edit")).toBe(
          true,
        );
        await authDb.projectMemberModuleRole.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.id,
            userId: accounts.get("editor")!.id,
            moduleId: "sales",
            role: "none",
          },
        });
        const salesPaths = [
          ...views.map(({ path }) => path),
          offer,
          offerQuick,
          offerTable,
          confirmation,
          confirmationTable,
          delivery,
          deliveryQuick,
          deliveryTable,
          recurring,
        ];
        for (const path of salesPaths) {
          await response(
            active(path, project, "editor"),
            404,
            "MODULE_NOT_AVAILABLE",
          );
        }

        await authDb.organizationModule.upsert({
          where: {
            workspaceId_moduleId: {
              workspaceId: project.workspaceId,
              moduleId: "sales",
            },
          },
          create: {
            workspaceId: project.workspaceId,
            moduleId: "sales",
            enabled: true,
            changedBy: accounts.get("owner")!.id,
          },
          update: { enabled: true },
        });
        setEntitlementsResolver(() => ({ ...defaultEntitlements(), features: {} }));
        process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
        expect(await response(active(quick))).toMatchObject({
          canEdit: false,
          profile: { level: "project-profile" },
          layout: profileLayout,
        });
        expect(await response(active(detail))).toMatchObject({
          canEdit: false,
          layout: draftLayout,
        });
        expect(await response(active(offer))).toMatchObject({
          canEdit: false,
          layout: offerLayout,
        });
        for (const path of [
          offerQuick,
          offerTable,
          confirmation,
          confirmationTable,
          delivery,
          deliveryQuick,
          deliveryTable,
          recurring,
        ]) {
          expect(await response(active(path))).toMatchObject({ canEdit: false });
          await response(request(path), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        }
        expect(await response(request("/studio/views"))).toEqual({ views: [] });
        await response(request(offer), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        await response(request(quick), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        await response(request(detail), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        setEntitlementsResolver(() => ({
          ...defaultEntitlements(),
          modulesAllowed: new Set(),
          features: { studioDesigner: true },
        }));
        await response(active(detail), 403, "MODULE_ENTITLEMENT_REQUIRED");

        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
        process.env.ORBIT_STUDIO_SALES_WORKSPACES = "false";
        flagOff = await buildServer();
        for (const path of salesPaths)
          await response(
            call(project, path + "/active", "GET", undefined, "owner", flagOff),
            404,
            "NOT_FOUND",
          );
      } finally {
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
        for (const [flag, value] of previous) {
          if (value === undefined) delete process.env[flag];
          else process.env[flag] = value;
        }
        await flagOff?.close();
        await server?.close();
      }
    });

    it("falls back when a stored publication loses compatibility with the current registry", async () => {
      const project = await makeProject();
      const user = accounts.get("owner")!.id;
      await scoped(project.workspaceId, project.id, async (tx) => {
        const scope = {
          projectId: project.id,
          workspaceId: project.workspaceId,
        };
        const { id: layoutId } = await tx.studioLayout.create({
          data: {
            ...scope,
            module: "inventory",
            entity: "article",
            viewKey: articleStudioView.key,
            revision: 1,
          },
        });
        await tx.studioLayoutRevision.create({
          data: {
            ...scope,
            layoutId,
            revision: 1,
            status: "published",
            name: "Old layout",
            schemaVersion: 99,
            configuration: {
              schemaVersion: 99,
              nodes: [],
            } as Prisma.InputJsonValue,
            createdBy: user,
            updatedBy: user,
            publishedBy: user,
            publishedAt: new Date(),
          },
        });
      });
      expect(
        await response(call(project, `${studioPath}/active`)),
      ).toMatchObject({ layout: standard, source: "standard" });
      expect(await response(call(project, studioPath))).toMatchObject({
        published: { compatible: false, layout: null },
      });
    });
  },
);
