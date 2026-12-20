import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  createDashboardInstance,
  getDashboardWidget,
  type DashboardLayout,
} from "../../../packages/studio/src/dashboard.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const prefix = "/studio/dashboards";
const home = `${prefix}/orbit.home`;
const marketing = `${prefix}/marketing.overview`;
const profiles = "/studio/profiles";
const placements = (layout: DashboardLayout) =>
  layout.sections.flatMap(({ widgets }) => widgets);
const personal = (state: {
  personal: { revision: number; baseToken: string };
}) => ({
  expectedRevision: state.personal.revision,
  baseToken: state.personal.baseToken,
});

type Actor = "owner" | "editor" | "viewer" | "outsider";
type Method = "GET" | "PUT" | "POST";

describe.skipIf(!enabled)("Orbit Studio dashboard persistence", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let requestNo = 0;
  const userIds: string[] = [];
  const actors = new Map<Actor, { id: string; cookie: string }>();

  function request(
    projectId: string,
    path: string,
    actor: Actor = "owner",
    method: Method = "GET",
    payload?: unknown,
    server = app,
  ) {
    requestNo += 1;
    return server.inject({
      method,
      url: `/api/projects/${projectId}${path}`,
      remoteAddress: "198.19.87." + ((requestNo % 250) + 1),
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: actors.get(actor)?.cookie,
      },
      ...(payload === undefined
        ? {}
        : {
            payload: JSON.stringify(payload),
            headers: {
              origin: process.env.APP_ORIGIN!,
              cookie: actors.get(actor)?.cookie,
              "content-type": "application/json",
            },
          }),
    });
  }

  async function response(
    pending: ReturnType<typeof request>,
    status = 200,
    code?: string,
  ) {
    const reply = await pending;
    expect(reply.statusCode, reply.body).toBe(status);
    if (code) expect(reply.json()).toMatchObject({ error: { code } });
    return reply.json();
  }

  async function project() {
    return (
      await authDb.project.create({
        data: {
          workspaceId,
          name: "Synthetic dashboard project",
          members: {
            create: [
              { userId: actors.get("editor")!.id, role: "editor" },
              { userId: actors.get("viewer")!.id, role: "viewer" },
            ],
          },
        },
      })
    ).id;
  }

  function enableModule(projectId: string, moduleId: string, allowed: boolean) {
    return scoped(workspaceId, projectId, (tx) =>
      tx.projectModule.upsert({
        where: {
          workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId },
        },
        create: {
          workspaceId,
          projectId,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: allowed,
        },
        update: { enabled: allowed },
      }),
    );
  }

  beforeAll(async () => {
    for (const [flag, value] of Object.entries({
      ORBIT_HOME_WIDGETS: "true",
      ORBIT_STUDIO_DASHBOARDS: "true",
      ORBIT_STUDIO_PROFILES: "true",
      ORBIT_MARKETING: "true",
      ORBIT_FINANCE: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(flag, value);
    app = await buildServer();
    const auth = makeAuth();
    for (const actor of ["owner", "editor", "viewer", "outsider"] as const) {
      const email = `studio09-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const signed = await auth.api.signUpEmail({
        body: { email, password, name: actor },
      });
      userIds.push(signed.user.id);
      const session = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: {
          origin: process.env.APP_ORIGIN!,
          [CLIENT_IP_HEADER]: "198.19.87." + ++requestNo,
        },
        payload: { email, password },
      });
      expect(session.statusCode, session.body).toBe(200);
      const cookie = (
        Array.isArray(session.headers["set-cookie"])
          ? session.headers["set-cookie"]
          : [session.headers["set-cookie"]]
      )
        .map((value) => value!.split(";")[0])
        .join("; ");
      actors.set(actor, { id: signed.user.id, cookie });
    }
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic dashboard test organization",
          members: {
            create: [
              { userId: actors.get("owner")!.id, role: "owner" },
              { userId: actors.get("editor")!.id, role: "viewer" },
              { userId: actors.get("viewer")!.id, role: "viewer" },
            ],
          },
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (workspaceId)
      await authDb.workspace.delete({ where: { id: workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: userIds } } });
    await app?.close();
    vi.unstubAllEnvs();
  });

  it("preserves old data and explicit empty layouts, serializes writes, and blocks legacy overwrites even when disabled", async () => {
    const id = await project();
    const other = await project();
    const original = [
      { id: "platform.system-status", size: "wide" },
      { id: "future.widget", size: "compact" },
    ];
    await response(
      request(id, "/home-layout", "viewer", "PUT", {
        revision: 0,
        widgets: original,
      }),
    );
    const first = await response(request(id, home + "/active", "viewer"));
    expect(first.personal).toMatchObject({
      status: "applied",
      revision: 0,
      legacyRevision: 1,
    });
    expect(placements(first.layout)).toMatchObject([
      { widgetId: "platform.system-status", width: 6 },
    ]);
    expect(
      placements(
        (await response(request(other, home + "/active", "viewer"))).layout,
      ).length,
    ).toBeGreaterThan(0);
    await response(request(id, home + "/active", "outsider"), 404);
    const changed = { ...first.layout, sections: [] };
    const writes = await Promise.all([
      request(id, home + "/personal", "viewer", "PUT", {
        ...personal(first),
        layout: changed,
      }),
      request(id, home + "/personal", "viewer", "PUT", {
        ...personal(first),
        layout: changed,
      }),
    ]);
    expect(writes.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    const saved = await response(request(id, home + "/active", "viewer"));
    expect(placements(saved.layout)).toEqual([]);
    await response(
      request(id, "/home-layout", "viewer", "PUT", {
        revision: 1,
        widgets: [],
      }),
      409,
      "HOME_LAYOUT_STUDIO_CONFLICT",
    );
    expect(await response(request(id, "/home-layout", "viewer"))).toEqual({
      revision: 1,
      widgets: original,
    });
    expect(
      placements((await response(request(id, home + "/active"))).layout).length,
    ).toBeGreaterThan(0);
    vi.stubEnv("ORBIT_STUDIO_DASHBOARDS", "false");
    const previous = await buildServer();
    try {
      await response(
        request(id, home + "/active", "viewer", "GET", undefined, previous),
        404,
      );
      await response(
        request(
          id,
          "/home-layout",
          "viewer",
          "PUT",
          { revision: 1, widgets: [] },
          previous,
        ),
        409,
        "HOME_LAYOUT_STUDIO_CONFLICT",
      );
    } finally {
      await previous.close();
      vi.stubEnv("ORBIT_STUDIO_DASHBOARDS", "true");
    }
    const reset = await response(
      request(id, home + "/personal/reset", "viewer", "POST", personal(saved)),
    );
    expect(reset.personal).toMatchObject({
      status: "standard",
      revision: 2,
      hasSaved: false,
    });
    expect(placements(reset.layout).length).toBeGreaterThan(0);

    await response(
      request(other, "/home-layout", "viewer", "PUT", {
        revision: 0,
        widgets: [],
      }),
    );
    const empty = await response(request(other, home + "/active", "viewer"));
    expect(empty.personal.status).toBe("applied");
    expect(placements(empty.layout)).toEqual([]);
  });

  it("publishes, restores and selects a dashboard via the AP06 role resolver, with personal changes limited by policy", async () => {
    const id = await project();
    const { standardLayout: layout }: { standardLayout: DashboardLayout } =
      await response(request(id, home));
    layout.sections[0]!.title = "Synthetic dashboard layout";
    const draft = await response(
      request(id, home + "/draft", "editor", "PUT", {
        expectedRevision: 0,
        layout,
      }),
    );
    expect(draft.draft.revision).toBe(1);
    await response(
      request(id, home + "/publish", "editor", "POST", { expectedRevision: 1 }),
      403,
      "FORBIDDEN",
    );
    const published = await response(
      request(id, home + "/publish", "owner", "POST", { expectedRevision: 1 }),
    );
    expect(published.published.layout.sections[0].title).toBe(
      "Synthetic dashboard layout",
    );

    const lockLayout = {
      ...layout,
      sections: layout.sections.map((entry) => ({
        ...entry,
        title: "Synthetic viewer profile",
      })),
    };
    const profile = await response(
      request(id, profiles, "owner", "POST", {
        document: {
          schemaVersion: 1,
          name: "Synthetic viewer profile",
          assignments: { userIds: [], roles: [{ role: "viewer" }] },
          policy: { dashboardSections: false, widgetSelection: false },
          views: [
            {
              kind: "dashboard",
              viewKey: "orbit.home",
              source: "configuration",
              configuration: lockLayout,
            },
          ],
        },
      }),
    );
    await response(
      request(id, profiles + "/" + profile.id + "/publish", "owner", "POST", {
        expectedRevision: profile.revision,
      }),
    );
    const viewer = await response(request(id, home + "/active", "viewer"));
    expect(viewer.profile.level).toBe("role");
    expect(viewer.layout.sections[0].title).toBe("Synthetic viewer profile");
    await response(
      request(id, "/home-layout", "viewer", "PUT", {
        revision: 0,
        widgets: [],
      }),
      409,
      "HOME_LAYOUT_STUDIO_CONFLICT",
    );
    await response(
      request(id, home + "/personal", "viewer", "PUT", {
        ...personal(viewer),
        layout: { ...viewer.layout, sections: [] },
      }),
      403,
      "STUDIO_DASHBOARD_PERSONAL_LOCKED",
    );
    const owner = await response(request(id, home + "/active"));
    expect(owner.profile.level).toBe("project");
    const standard = await response(
      request(id, home + "/restore-standard", "owner", "POST", {
        expectedRevision: 2,
      }),
    );
    expect(standard.published.layout).toBeNull();
    const restored = await response(
      request(id, home + "/restore", "owner", "POST", {
        expectedRevision: 3,
        revision: 2,
      }),
    );
    expect(restored.published.layout.sections[0].title).toBe(
      "Synthetic dashboard layout",
    );
    expect(
      (await response(request(id, home + "/versions"))).versions.map(
        (row: { status: string }) => row.status,
      ),
    ).toEqual(["published", "archived", "archived"]);
  });

  it("copies effective source configuration to a distinct global placement and removes it independently", async () => {
    const id = await project();
    const source = await response(request(id, marketing + "/active", "viewer"));
    source.layout.filters = { period: "28d", metric: "pageviews" };
    const saved = await response(
      request(id, marketing + "/personal", "viewer", "PUT", {
        ...personal(source),
        layout: source.layout,
      }),
    );
    const global = await response(request(id, home + "/active", "viewer"));
    const widget = placements(saved.layout).find(
      ({ widgetId }) => widgetId === "marketing.matomo",
    )!;
    expect(widget).toBeDefined();
    const placed = await response(
      request(id, home + "/personal/place", "viewer", "POST", {
        ...personal(global),
        sourceDashboardId: "marketing.overview",
        sourceInstanceId: widget.id,
        sourceBaseToken: saved.personal.baseToken,
        sourceRevision: saved.personal.revision,
      }),
    );
    const copy = placements(placed.layout).find(
      ({ widgetId }) => widgetId === widget.widgetId,
    )!;
    expect(copy.id).not.toBe(widget.id);
    expect(copy.config).toEqual({
      period: "28d",
      metric: "pageviews",
      filterMode: "own",
    });
    for (const section of placed.layout.sections)
      section.widgets = section.widgets.filter(
        ({ id }: { id: string }) => id !== copy.id,
      );
    await response(
      request(id, home + "/personal", "viewer", "PUT", {
        ...personal(placed),
        layout: placed.layout,
      }),
    );
    expect(
      placements(
        (await response(request(id, marketing + "/active", "viewer"))).layout,
      ),
    ).toContainEqual(widget);
  });

  it("rejects unauthorized and malformed placements and preserves metadata across module disable and re-enable", async () => {
    const id = await project();
    await enableModule(id, "finance", true);
    const owner = await response(request(id, home + "/active"));
    const viewer = await response(request(id, home + "/active", "viewer"));
    const definition = getDashboardWidget("finance.overview")!;
    const finance = {
      ...createDashboardInstance(definition, "finance"),
      config: { title: "Synthetic finance data" },
    };
    expect(owner.availableWidgetIds).toContain(finance.widgetId);
    expect(viewer.availableWidgetIds).not.toContain(finance.widgetId);
    viewer.layout.sections[0].widgets.push(finance);
    await response(
      request(id, home + "/personal", "viewer", "PUT", {
        ...personal(viewer),
        layout: viewer.layout,
      }),
      403,
      "STUDIO_DASHBOARD_WIDGET_UNAVAILABLE",
    );
    owner.layout.sections[0].widgets.push(finance);
    await response(
      request(id, home + "/personal", "owner", "PUT", {
        ...personal(owner),
        layout: owner.layout,
      }),
    );

    await enableModule(id, "finance", false);
    const suppressed = await response(request(id, home + "/active"));
    expect(suppressed.availableWidgetIds).not.toContain(finance.widgetId);
    expect(JSON.stringify(suppressed.layout)).not.toContain(
      "Synthetic finance data",
    );
    expect(placements(suppressed.layout)).not.toContainEqual(finance);
    suppressed.layout.sections[0].title = "Synthetic change while disabled";
    await response(
      request(id, home + "/personal", "owner", "PUT", {
        ...personal(suppressed),
        layout: suppressed.layout,
      }),
    );
    await enableModule(id, "finance", true);
    const again = await response(request(id, home + "/active"));
    expect(placements(again.layout)).toContainEqual(finance);
    expect(again.layout.sections[0].title).toBe(
      "Synthetic change while disabled",
    );

    again.layout.sections[0].widgets.push({
      ...createDashboardInstance(
        getDashboardWidget("marketing.matomo")!,
        "chart",
      ),
      config: {
        period: "28d",
        href: "https://example.invalid",
        refreshSeconds: 30,
      },
    });
    await response(
      request(id, home + "/personal", "owner", "PUT", {
        ...personal(again),
        layout: again.layout,
      }),
      400,
      "STUDIO_LAYOUT_INVALID",
    );
  });

  it("preserves unavailable widget placements when an inline AP06 profile is edited and republished", async () => {
    const id = await project();
    await enableModule(id, "finance", true);
    const { standardLayout } = await response(request(id, home));
    const finance = {
      ...createDashboardInstance(
        getDashboardWidget("finance.overview")!,
        "private-finance",
      ),
      config: { title: "Synthetic restricted finance label" },
    };
    standardLayout.sections[0].widgets.push(finance);
    const document = {
      schemaVersion: 1,
      name: "Synthetic organization dashboard profile",
      defaultForProject: true,
      views: [
        {
          kind: "dashboard",
          viewKey: "orbit.home",
          source: "configuration",
          configuration: standardLayout,
        },
      ],
    };
    const profile = await response(
      request(id, profiles, "owner", "POST", { document }),
    );
    const path = profiles + "/" + profile.id;
    await response(
      request(id, path + "/publish", "owner", "POST", {
        expectedRevision: profile.revision,
      }),
    );

    await enableModule(id, "finance", false);
    const suppressed = await response(request(id, home + "/active"));
    expect(placements(suppressed.layout)).not.toContainEqual(finance);
    suppressed.layout.sections[0].title = "Synthetic projected edit";
    document.views[0]!.configuration = suppressed.layout;
    const draft = await response(
      request(id, path + "/draft", "owner", "PUT", {
        expectedRevision: 2,
        document,
      }),
    );
    await response(
      request(id, path + "/publish", "owner", "POST", {
        expectedRevision: draft.revision,
      }),
    );

    await enableModule(id, "finance", true);
    const resumed = await response(request(id, home + "/active"));
    expect(placements(resumed.layout)).toContainEqual(finance);
    expect(resumed.layout.sections[0].title).toBe("Synthetic projected edit");
  });

  it("projects operational widgets and counts only for authorized Inventory and Logistics scopes", async () => {
    const id = await project();
    const other = await project();
    const inventory = {
      module: "inventory",
      dashboard: "erp.inventory",
      widget: "inventory.stock-operations",
      endpoint: "/inventory/operation-summary",
      drilldowns: ["/inventory/articles", "/inventory/warehouses"],
      empty: {
        activeWarehouses: 0,
        stockedPositions: 0,
        reservedPositions: 0,
        blockedPositions: 0,
      },
    };
    const logistics = {
      module: "logistics",
      dashboard: "erp.logistics",
      widget: "logistics.shipment-operations",
      endpoint: "/finance/shipping/operation-summary",
      drilldowns: ["/finance/shipping", "/finance/returns"],
      empty: { awaitingDispatch: 0, inTransit: 0, openReturns: 0 },
    };
    await scoped(workspaceId, id, (tx) =>
      tx.inventoryWarehouse.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId: id,
          code: "STUDIO",
          name: "Synthetic warehouse",
        },
      }),
    );

    for (const scope of [inventory, logistics]) {
      await enableModule(id, scope.module, true);
      await enableModule(other, scope.module, true);
      const activePath = `${prefix}/${scope.dashboard}/active`;
      const editorLayout = await response(request(id, activePath, "editor"));
      expect(
        placements(editorLayout.layout).map(({ widgetId }) => widgetId),
      ).toContain(scope.widget);
      const viewerHome = await response(
        request(id, home + "/active", "viewer"),
      );
      expect(viewerHome.availableWidgetIds).not.toContain(scope.widget);
      await response(request(id, activePath, "viewer"), 404);

      const editor = await request(id, scope.endpoint, "editor");
      expect(editor.statusCode, editor.body).toBe(200);
      expect(editor.headers["cache-control"]).toBe("private, no-store");
      expect(editor.json()).toEqual(
        scope === inventory
          ? { ...inventory.empty, activeWarehouses: 1 }
          : logistics.empty,
      );
      expect(await response(request(other, scope.endpoint))).toEqual(
        scope.empty,
      );
      await response(request(id, scope.endpoint, "viewer"), 403);
      for (const destination of scope.drilldowns) {
        await response(request(id, destination, "editor"));
        await response(request(id, destination, "viewer"), 403);
      }
      const outsider = await request(id, scope.endpoint, "outsider");
      expect([403, 404]).toContain(outsider.statusCode);

      const editorModuleRole = {
        projectId: id,
        userId: actors.get("editor")!.id,
        moduleId: scope.module,
      };
      await authDb.projectMemberModuleRole.create({
        data: { ...editorModuleRole, workspaceId, role: "viewer" },
      });
      try {
        await response(request(id, scope.endpoint, "editor"), 403);
        await response(request(id, activePath, "editor"), 404);
        for (const destination of scope.drilldowns)
          await response(request(id, destination, "editor"), 403);
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: editorModuleRole },
        });
      }

      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set<string>(),
      }));
      try {
        await response(
          request(id, scope.endpoint),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        await response(request(id, activePath), 404);
      } finally {
        setEntitlementsResolver();
      }

      await enableModule(id, scope.module, false);
      await response(request(id, scope.endpoint), 404, "MODULE_DISABLED");
      await response(request(id, activePath), 404);
    }
  });

  it("keeps published layouts available after the designer entitlement is withdrawn while applying domain entitlements", async () => {
    const id = await project();
    await enableModule(id, "finance", true);
    await authDb.organizationModule.upsert({
      where: { workspaceId_moduleId: { workspaceId, moduleId: "finance" } },
      create: {
        workspaceId,
        moduleId: "finance",
        enabled: true,
        changedBy: actors.get("owner")!.id,
      },
      update: { enabled: true },
    });
    const { standardLayout: layout } = await response(request(id, home));
    const finance = createDashboardInstance(
      getDashboardWidget("finance.overview")!,
      "synthetic-finance",
    );
    layout.sections[0].widgets.push(finance);
    await response(
      request(id, home + "/draft", "owner", "PUT", {
        expectedRevision: 0,
        layout,
      }),
    );
    await response(
      request(id, home + "/publish", "owner", "POST", { expectedRevision: 1 }),
    );
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    setEntitlementsResolver(() => ({ ...defaultEntitlements(), features: {} }));
    try {
      const runtime = await response(request(id, home + "/active"));
      expect(runtime).toMatchObject({
        canEdit: false,
        canEditPersonal: true,
        profile: { level: "project" },
      });
      expect(placements(runtime.layout)).toContainEqual(finance);
      await response(request(id, home), 403, "STUDIO_ENTITLEMENT_REQUIRED");

      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set<string>(),
        features: { studioDesigner: true },
      }));
      const revoked = await response(request(id, home + "/active"));
      expect(revoked.profile.level).toBe("project");
      expect(revoked.availableWidgetIds).not.toContain(finance.widgetId);
      expect(placements(revoked.layout)).not.toContainEqual(finance);
      await response(request(id, prefix + "/finance.overview/active"), 404);
    } finally {
      setEntitlementsResolver();
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    }
  });
});
