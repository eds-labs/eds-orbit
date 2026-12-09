import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  studioComponents,
  validateStudioLayout,
  type StudioLayout,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import type { RouteContext } from "../http/routes.ts";
import { assertModuleEnabled, enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { authorize } from "../tenancy/permissions.ts";
import {
  studioDesignerEntitled,
  studioPermissions,
  type StudioViewRegistration,
} from "./access.ts";
import {
  changeStudioLayout,
  formStudioLayout,
  readActiveStudioLayout,
  readStudioLayout,
  readStudioVersions,
} from "./layouts.ts";

import {
  contract,
  draftInput,
  expectedInput,
  jsonObject,
  layoutInput,
  permissionShape,
  projectIdInput,
  requireBusinessProject,
  restoreInput,
  revisionShape,
  revisionSummary,
  versionsInput,
} from "./http.ts";

const base = "/api/projects/:projectId/studio/views";
const viewPath = `${base}/:viewKey`;
const viewShape = z.object({
  key: z.string(),
  module: z.string(),
  entity: z.string(),
  label: z.object({ en: z.string(), de: z.string() }),
  permissions: permissionShape,
});
const detailShape = z.object({
  view: viewShape,
  fields: z.array(jsonObject),
  components: z.array(jsonObject),
  standardLayout: jsonObject,
  definition: jsonObject.optional(),
  layoutId: z.uuid().nullable(),
  revision: z.int(),
  draft: revisionShape.nullable(),
  published: revisionShape.nullable(),
});

type StudioPermissions = ReturnType<typeof studioPermissions>;

const describe = (view: StudioView, permissions: StudioPermissions) => ({
  key: view.key,
  module: view.module,
  entity: view.entity,
  label: view.label,
  permissions,
});

/** Modules contribute eligible views at the application composition root. */
export function registerStudioRoutes(
  { app, auth }: RouteContext,
  registrations: readonly StudioViewRegistration[],
) {
  const registered = new Map(
    registrations.map((entry) => [entry.view.key, entry]),
  );
  if (registered.size !== registrations.length)
    throw new Error("Duplicate Studio view registration");

  function projectScope(req: FastifyRequest) {
    const { projectId } = req.params as { projectId: string };
    return scopeFor(auth, req, projectIdInput.parse(projectId));
  }

  function inView<T>(
    req: FastifyRequest,
    access: keyof StudioPermissions | "runtime",
    run: (
      tx: DbTx,
      scope: Scope,
      view: StudioView,
      permissions: StudioPermissions,
    ) => Promise<T> | T,
  ) {
    const { viewKey } = req.params as { viewKey: string };
    const registration = registered.get(viewKey);
    if (!registration) throw new DomainError("NOT_FOUND", 404);
    return projectScope(req).then((scope) =>
      scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await requireBusinessProject(tx, scope);
        await assertModuleEnabled(tx, scope, registration.view.module);
        authorize(
          moduleScope(scope, registration.view.module),
          registration.runtimeRead,
        );
        const permissions = studioPermissions(scope, registration);
        if (access === "runtime") {
          // Module access governs runtime use. The designer entitlement only affects the edit affordance.
          if (permissions.edit)
            permissions.edit = await studioDesignerEntitled(scope.workspaceId);
        } else {
          if (!permissions[access]) throw new DomainError("FORBIDDEN", 403);
          if (!(await studioDesignerEntitled(scope.workspaceId)))
            throw new DomainError("STUDIO_ENTITLEMENT_REQUIRED", 403);
        }
        return run(tx, scope, registration.view, permissions);
      }),
    );
  }

  app.get(
    base,
    contract(z.object({ views: z.array(viewShape) })),
    async (req) => {
      if (!registrations.length) throw new DomainError("NOT_FOUND", 404);
      const scope = await projectScope(req);
      return scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await requireBusinessProject(tx, scope);
        if (!(await studioDesignerEntitled(scope.workspaceId)))
          return { views: [] };
        const modules = await enabledModules(tx, scope);
        return {
          views: registrations.flatMap((entry) => {
            const permissions = studioPermissions(scope, entry);
            return permissions.view && modules.has(entry.view.module)
              ? [describe(entry.view, permissions)]
              : [];
          }),
        };
      });
    },
  );

  const detail = (
    view: StudioView,
    permissions: StudioPermissions,
    state: Awaited<ReturnType<typeof readStudioLayout<StudioLayout>>>,
  ) => ({
    view: describe(view, permissions),
    fields: view.fields,
    components: view.layoutTypes?.length
      ? studioComponents
      : studioComponents.filter(({ kind }) =>
          [
            "field",
            "group",
            "section",
            "row",
            "column",
            "heading",
            "divider",
          ].includes(kind),
        ),
    ...(view.layoutTypes?.length
      ? {
          definition: {
            layoutTypes: view.layoutTypes,
            conditionSources: view.conditionSources,
            complexComponents: view.complexComponents,
            modes: view.modes,
            limits: view.limits,
            previewContexts: view.previewContexts,
            conditionallyRequiredFields: view.conditionallyRequiredFields,
          },
        }
      : {}),
    standardLayout: view.standardLayout,
    ...state,
  });

  app.get(viewPath, contract(detailShape), (req) =>
    inView(req, "view", async (tx, scope, view, permissions) =>
      detail(
        view,
        permissions,
        await readStudioLayout(tx, scope, formStudioLayout(view)),
      ),
    ),
  );
  app.get(
    `${viewPath}/active`,
    contract(
      z.object({
        layout: jsonObject,
        source: z.enum(["published", "standard"]),
        canEdit: z.boolean(),
      }),
    ),
    (req) =>
      inView(req, "runtime", async (tx, scope, view, permissions) => ({
        ...(await readActiveStudioLayout(tx, scope, formStudioLayout(view))),
        canEdit: permissions.edit,
      })),
  );
  app.get(
    `${viewPath}/versions`,
    contract(
      z.object({
        versions: z.array(revisionSummary),
        nextBeforeRevision: z.int().nullable(),
      }),
      undefined,
      versionsInput,
    ),
    (req) =>
      inView(req, "view", (tx, scope, view) =>
        readStudioVersions(
          tx,
          scope,
          view,
          versionsInput.parse(req.query).beforeRevision,
        ),
      ),
  );
  const diagnostic = z.object({
    path: z.string(),
    message: z.string(),
    nodeId: z.string().optional(),
  });
  app.post(
    `${viewPath}/validate`,
    contract(
      z.object({
        valid: z.boolean(),
        issues: z.array(diagnostic),
        warnings: z.array(diagnostic).optional(),
        information: z.array(diagnostic).optional(),
      }),
      layoutInput,
    ),
    (req) =>
      inView(req, "edit", (_tx, _scope, view) => {
        const result = validateStudioLayout(
          view,
          layoutInput.parse(req.body).layout,
          "publish",
        );
        return {
          valid: result.ok,
          issues: result.ok ? [] : result.issues,
          ...(view.layoutTypes?.length
            ? {
                warnings: result.warnings,
                information: result.information,
              }
            : {}),
        };
      }),
  );
  app.put(`${viewPath}/draft`, contract(detailShape, draftInput), (req) =>
    inView(req, "edit", async (tx, scope, view, permissions) => {
      const { layout, expectedRevision, name } = draftInput.parse(req.body);
      return detail(
        view,
        permissions,
        await changeStudioLayout(
          tx,
          scope,
          formStudioLayout(view),
          expectedRevision,
          {
            kind: "save_draft",
            layout,
            name,
          },
        ),
      );
    }),
  );
  app.post(`${viewPath}/publish`, contract(detailShape, expectedInput), (req) =>
    inView(req, "publish", async (tx, scope, view, permissions) => {
      const { expectedRevision } = expectedInput.parse(req.body);
      return detail(
        view,
        permissions,
        await changeStudioLayout(
          tx,
          scope,
          formStudioLayout(view),
          expectedRevision,
          {
            kind: "publish",
          },
        ),
      );
    }),
  );
  app.post(`${viewPath}/restore`, contract(detailShape, restoreInput), (req) =>
    inView(req, "restore", async (tx, scope, view, permissions) => {
      const { revision, expectedRevision } = restoreInput.parse(req.body);
      return detail(
        view,
        permissions,
        await changeStudioLayout(
          tx,
          scope,
          formStudioLayout(view),
          expectedRevision,
          {
            kind: "restore",
            revision,
          },
        ),
      );
    }),
  );
  app.post(
    `${viewPath}/restore-standard`,
    contract(detailShape, expectedInput),
    (req) =>
      inView(req, "admin", async (tx, scope, view, permissions) => {
        const { expectedRevision } = expectedInput.parse(req.body);
        return detail(
          view,
          permissions,
          await changeStudioLayout(
            tx,
            scope,
            formStudioLayout(view),
            expectedRevision,
            {
              kind: "restore_standard",
            },
          ),
        );
      }),
  );
}
