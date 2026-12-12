import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { studioProfileResolutionSchema } from "../../../../../packages/studio/src/profile.ts";
import type { RouteContext } from "../http/routes.ts";
import { DomainError } from "../shared.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { userScoped } from "../tenancy/scope.ts";
import { studioDesignerEntitled } from "./access.ts";
import {
  dashboardAccess,
  dashboardLayoutContract,
  dashboardStudioPermissions,
  type Dashboard,
} from "./dashboard-access.ts";
import {
  dashboardBaseToken,
  dashboardExpectedPersonal,
  dashboardGlobalPlacement,
  dashboardPersonalStatus,
  dashboardPersonalWrite,
  personalDashboardResponse,
  placeOnProjectHome,
  readDashboardPersonal,
  updateDashboardPersonal,
} from "./dashboard-personal.ts";
import {
  checkedDashboardLayout,
  onlyAvailablePlacements,
  preserveUnavailablePlacements,
  projectDashboardLayout,
} from "./dashboard-projection.ts";
import {
  contract,
  draftInput,
  expectedInput,
  jsonObject,
  permissionShape,
  projectIdInput,
  requireBusinessProject,
  restoreInput,
  revisionShape,
  revisionSummary,
  versionsInput,
} from "./http.ts";
import {
  changeStudioLayout,
  readStudioLayout,
  readStudioVersions,
} from "./layouts.ts";

const basePath = "/api/projects/:projectId/studio/dashboards";
const dashboardPath = `${basePath}/:dashboardId`;
const detailShape = z.object({
  dashboardId: z.string(),
  permissions: permissionShape,
  standardLayout: jsonObject,
  availableWidgetIds: z.array(z.string()),
  layoutId: z.uuid().nullable(),
  revision: z.int(),
  draft: revisionShape.nullable(),
  published: revisionShape.nullable(),
});
const runtimeShape = z.object({
  layout: jsonObject,
  availableWidgetIds: z.array(z.string()),
  canEdit: z.boolean(),
  canEditPersonal: z.boolean(),
  policy: z.object({
    widgetPosition: z.boolean(),
    widgetSize: z.boolean(),
    widgetSelection: z.boolean(),
    widgetConfig: z.boolean(),
    dashboardSections: z.boolean(),
    globalPlacement: z.boolean(),
  }),
  profile: studioProfileResolutionSchema.optional(),
  personal: z.object({
    revision: z.int(),
    legacyRevision: z.int().nullable(),
    baseToken: dashboardBaseToken,
    hasSaved: z.boolean(),
    status: dashboardPersonalStatus,
  }),
});

type Access = Awaited<ReturnType<typeof dashboardAccess>>;
type Permissions = ReturnType<typeof dashboardStudioPermissions>;
type State = Awaited<
  ReturnType<
    typeof readStudioLayout<
      ReturnType<typeof dashboardLayoutContract>["standardLayout"]
    >
  >
>;

function detail(
  dashboard: Dashboard,
  available: ReadonlySet<string>,
  permissions: Permissions,
  state: State,
) {
  function project(revision: State["draft"]) {
    if (!revision?.layout) return revision;
    return {
      ...revision,
      layout: projectDashboardLayout(revision.layout, available),
    };
  }
  return {
    ...state,
    dashboardId: dashboard.id,
    permissions,
    standardLayout: projectDashboardLayout(
      dashboardLayoutContract(dashboard).standardLayout,
      available,
    ),
    availableWidgetIds: [...available],
    draft: project(state.draft),
    published: project(state.published),
  };
}

export function registerStudioDashboardRoutes({
  app,
  auth,
  config,
}: RouteContext) {
  const personal = `${dashboardPath}/personal`;

  async function inProject<T>(
    req: FastifyRequest,
    run: (tx: DbTx, scope: Scope, access: Access) => Promise<T>,
  ) {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectIdInput.parse(projectId));
    if (config.ORBIT_STUDIO_DASHBOARDS !== "true")
      throw new DomainError("NOT_FOUND", 404);
    return userScoped(scope, async (tx) => {
      await requireBusinessProject(tx, scope);
      return run(tx, scope, await dashboardAccess(tx, scope, config));
    });
  }

  type Context = {
    tx: DbTx;
    scope: Scope;
    access: Access;
    dashboard: Dashboard;
    available: ReadonlySet<string>;
    permissions: Permissions;
  };

  function withDashboard<T>(
    req: FastifyRequest,
    required: keyof Permissions | "runtime",
    run: (context: Context) => Promise<T>,
  ) {
    return inProject(req, async (tx, scope, access) => {
      const { dashboardId } = req.params as { dashboardId: string };
      const dashboard = access.dashboards.find(({ id }) => id === dashboardId);
      if (!dashboard) throw new DomainError("NOT_FOUND", 404);
      const permissions = dashboardStudioPermissions(scope, dashboard);
      if (required !== "runtime" && !permissions[required])
        throw new DomainError("FORBIDDEN", 403);
      if (
        required !== "runtime" &&
        !(await studioDesignerEntitled(scope.workspaceId))
      )
        throw new DomainError("STUDIO_ENTITLEMENT_REQUIRED", 403);
      if (required === "runtime" && permissions.edit)
        permissions.edit = await studioDesignerEntitled(scope.workspaceId);
      return run({
        tx,
        scope,
        access,
        dashboard,
        permissions,
        available: access.widgetsFor(dashboardId),
      });
    });
  }

  app.get(
    basePath,
    contract(
      z.object({
        dashboards: z.array(
          z.object({ id: z.string(), permissions: permissionShape }),
        ),
      }),
    ),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inProject(req, async (_tx, scope, access) => {
        const licensed = await studioDesignerEntitled(scope.workspaceId);
        return {
          dashboards: access.dashboards.map((dashboard) => {
            const permissions = dashboardStudioPermissions(scope, dashboard);
            return {
              id: dashboard.id,
              permissions: licensed
                ? permissions
                : {
                    view: false,
                    edit: false,
                    publish: false,
                    restore: false,
                    admin: false,
                  },
            };
          }),
        };
      });
    },
  );

  app.get(dashboardPath, contract(detailShape), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return withDashboard(
      req,
      "view",
      async ({ tx, scope, dashboard, permissions, available }) =>
        detail(
          dashboard,
          available,
          permissions,
          await readStudioLayout(tx, scope, dashboardLayoutContract(dashboard)),
        ),
    );
  });

  app.get(
    `${dashboardPath}/versions`,
    contract(
      z.object({
        versions: z.array(revisionSummary),
        nextBeforeRevision: z.int().nullable(),
      }),
      undefined,
      versionsInput,
    ),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return withDashboard(req, "view", async ({ tx, scope, dashboard }) =>
        readStudioVersions(
          tx,
          scope,
          { key: dashboard.id },
          versionsInput.parse(req.query).beforeRevision,
        ),
      );
    },
  );

  app.put(
    `${dashboardPath}/draft`,
    contract(detailShape, draftInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return withDashboard(
        req,
        "edit",
        async ({ tx, scope, dashboard, permissions, available }) => {
          const { layout, expectedRevision, name } = draftInput.parse(req.body);
          const submitted = checkedDashboardLayout(dashboard.id, layout);
          onlyAvailablePlacements(submitted, available);
          const view = dashboardLayoutContract(dashboard);
          const current = await readStudioLayout(tx, scope, view);
          if (expectedRevision !== current.revision)
            throw new DomainError("STUDIO_REVISION_CONFLICT", 409);
          const preserved = preserveUnavailablePlacements(
            submitted,
            current.draft?.layout ??
              current.published?.layout ??
              view.standardLayout,
            available,
          );
          const result = await changeStudioLayout(
            tx,
            scope,
            view,
            expectedRevision,
            {
              kind: "save_draft",
              layout: preserved,
              name,
            },
          );
          return detail(dashboard, available, permissions, result);
        },
      );
    },
  );

  for (const [action, permission] of [
    ["publish", "publish"],
    ["restore", "restore"],
    ["restore-standard", "admin"],
  ] as const) {
    app.post(
      `${dashboardPath}/${action}`,
      contract(
        detailShape,
        action === "restore" ? restoreInput : expectedInput,
      ),
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return withDashboard(
          req,
          permission,
          async ({ tx, scope, dashboard, permissions, available }) => {
            const mutation = () => {
              if (action === "restore") {
                const { revision, expectedRevision } = restoreInput.parse(
                  req.body,
                );
                return {
                  expectedRevision,
                  change: { kind: "restore" as const, revision },
                };
              }
              return {
                expectedRevision: expectedInput.parse(req.body)
                  .expectedRevision,
                change: {
                  kind:
                    action === "publish"
                      ? ("publish" as const)
                      : ("restore_standard" as const),
                },
              };
            };
            const { expectedRevision, change } = mutation();
            const result = await changeStudioLayout(
              tx,
              scope,
              dashboardLayoutContract(dashboard),
              expectedRevision,
              change,
            );
            return detail(dashboard, available, permissions, result);
          },
        );
      },
    );
  }

  app.get(`${dashboardPath}/active`, contract(runtimeShape), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return withDashboard(
      req,
      "runtime",
      async ({ tx, scope, dashboard, permissions, available }) =>
        personalDashboardResponse(
          await readDashboardPersonal(tx, scope, config, dashboard, available),
          permissions.edit,
        ),
    );
  });

  app.put(
    personal,
    contract(runtimeShape, dashboardPersonalWrite),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return withDashboard(
        req,
        "runtime",
        async ({ tx, scope, dashboard, permissions, available }) => {
          const input = dashboardPersonalWrite.parse(req.body);
          const state = await readDashboardPersonal(
            tx,
            scope,
            config,
            dashboard,
            available,
          );
          return personalDashboardResponse(
            await updateDashboardPersonal(tx, scope, config, state, input),
            permissions.edit,
          );
        },
      );
    },
  );

  app.post(
    `${personal}/reset`,
    contract(runtimeShape, dashboardExpectedPersonal),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return withDashboard(
        req,
        "runtime",
        async ({ tx, scope, dashboard, permissions, available }) => {
          const input = dashboardExpectedPersonal.parse(req.body);
          const state = await readDashboardPersonal(
            tx,
            scope,
            config,
            dashboard,
            available,
          );
          return personalDashboardResponse(
            await updateDashboardPersonal(tx, scope, config, state, input),
            permissions.edit,
          );
        },
      );
    },
  );

  app.post(
    `${personal}/place`,
    contract(runtimeShape, dashboardGlobalPlacement),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return withDashboard(
        req,
        "runtime",
        async ({ tx, scope, access, dashboard, permissions, available }) => {
          if (dashboard.id !== "orbit.home")
            throw new DomainError("NOT_FOUND", 404);
          const input = dashboardGlobalPlacement.parse(req.body);
          const source = access.dashboards.find(
            ({ id }) => id === input.sourceDashboardId && id !== dashboard.id,
          );
          if (!source) throw new DomainError("NOT_FOUND", 404);
          const target = await readDashboardPersonal(
            tx,
            scope,
            config,
            dashboard,
            available,
          );
          const sourceState = await readDashboardPersonal(
            tx,
            scope,
            config,
            source,
            access.widgetsFor(source.id),
          );
          return personalDashboardResponse(
            await placeOnProjectHome(
              tx,
              scope,
              config,
              target,
              sourceState,
              input,
            ),
            permissions.edit,
          );
        },
      );
    },
  );
}
