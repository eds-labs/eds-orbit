import { studioProfileResolutionSchema } from "../../../../../packages/studio/src/profile.ts";
import { resolveStudioProfileLayout } from "./profile-runtime.ts";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  projectStudioTableDefinition,
  studioTableLayoutSchema,
  studioTablePreferencesSchema,
  validateStudioTableLayout,
  type StudioTableDefinition,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table.ts";
import {
  entitled,
  entitlementMode,
  entitlementsFor,
} from "../entitlements/entitlements.ts";
import type { RouteContext } from "../http/routes.ts";
import { registeredRegistry } from "../modules/contributions.ts";
import { assertModuleEnabled, enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { effectiveRole, moduleScope } from "../tenancy/module-roles.ts";
import { authorize, can } from "../tenancy/permissions.ts";
import { userScoped } from "../tenancy/scope.ts";
import { studioDesignerEntitled, studioPermissions } from "./access.ts";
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
import {
  changeStudioLayout,
  readActiveStudioLayout,
  readStudioLayout,
  readStudioVersions,
  type StudioLayoutContract,
} from "./layouts.ts";
import {
  readStudioTablePreferences,
  studioPreferenceContext,
  writeStudioTablePreferences,
} from "./table-preferences.ts";

const base = "/api/projects/:projectId/studio/tables";
const tablePath = `${base}/:tableId`;
const tableSummary = z.object({
  id: z.string(),
  key: z.string(),
  module: z.string(),
  entity: z.string(),
  label: z.object({ en: z.string(), de: z.string() }),
  permissions: permissionShape,
});
const tableRevisionShape = revisionShape.extend({
  layout: studioTableLayoutSchema.nullable(),
});
const detailShape = z.object({
  table: tableSummary,
  definition: jsonObject,
  standardLayout: studioTableLayoutSchema,
  layoutId: z.uuid().nullable(),
  revision: z.int(),
  draft: tableRevisionShape.nullable(),
  published: tableRevisionShape.nullable(),
});
const activeShape = z.object({
  definition: jsonObject,
  layout: studioTableLayoutSchema,
  source: z.enum(["published", "standard"]),
  canEdit: z.boolean(),
  permissions: permissionShape,
  profile: studioProfileResolutionSchema.optional(),
  preferenceContext: z.string().optional(),
});
const preferenceState = z.object({
  revision: z.int(),
  context: z.string().optional(),
  preferences: studioTablePreferencesSchema,
});
const preferenceInput = expectedInput.extend({ preferences: jsonObject, context: z.string().max(4096).optional() });

type StudioPermissions = ReturnType<typeof studioPermissions>;
type Access = keyof StudioPermissions | "runtime";

export type StudioTableRegistration = {
  definition: StudioTableDefinition;
  runtimeRead: PermissionDef;
  runtimeWrite: PermissionDef;
};

function tablePermissions(scope: Scope, registration: StudioTableRegistration) {
  return studioPermissions(scope, {
    ...registration,
    view: registration.definition,
  });
}

function summarize(
  definition: StudioTableDefinition,
  permissions: StudioPermissions,
) {
  return {
    id: definition.id,
    key: definition.viewKey,
    module: definition.module,
    entity: definition.entity,
    label: definition.label,
    permissions,
  };
}

export function tableLayout(
  definition: StudioTableDefinition,
): StudioLayoutContract<StudioTableLayout> {
  return {
    key: definition.viewKey,
    module: definition.module,
    entity: definition.entity,
    label: definition.label,
    standardLayout: definition.standardLayout,
    validate: (input, mode) =>
      validateStudioTableLayout(definition, input, mode),
  };
}

/** The resulting document does not expose metadata for inaccessible filters or fields. */
export async function allowedDefinition(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
  knownModules?: ReadonlySet<string>,
) {
  const entries = [
    ...definition.columns,
    ...definition.filters,
    ...definition.sorts,
    ...definition.actions,
  ];
  const requestedPermissions = new Set(
    entries.flatMap(({ permission, requiresPermissions }) =>
      [permission, ...(requiresPermissions ?? [])].filter(
        (key): key is string => key !== undefined && key !== definition.permission,
      ),
    ),
  );
  const permissionMap = new Map(
    requestedPermissions.size
      ? registeredRegistry().modules.flatMap((module) =>
          module.permissions.flatMap((rule) =>
            requestedPermissions.has(rule.key)
              ? [[rule.key, { moduleId: module.id, rule }] as const]
              : [],
          ),
        )
      : [],
  );
  const licenses = [definition.license, ...entries.map(({ license }) => license)].filter(
    (license): license is string => Boolean(license),
  );
  const needsAdditionalModules =
    licenses.some((license) => license.startsWith("module:")) ||
    [...permissionMap.values()].some(({ moduleId }) => moduleId !== definition.module);
  const needsFeatures = entitlementMode() !== "internal" &&
    licenses.some((license) => !license.startsWith("module:"));
  const [authority, activeModules] = await Promise.all([
    needsFeatures ? entitlementsFor(scope.workspaceId) : null,
    needsAdditionalModules ? (knownModules ?? enabledModules(tx, scope)) : null,
  ]);
  const licensed = (license: string | undefined) => {
    if (!license) return true;
    if (license.startsWith("module:")) {
      const moduleId = license.slice("module:".length);
      return activeModules?.has(moduleId) === true &&
        effectiveRole(scope, moduleId) !== "none";
    }
    return !authority || entitled(authority, { feature: license });
  };
  if (!licensed(definition.license)) return null;
  function allowed(permission: string) {
    if (permission === definition.permission) return true;
    const entry = permissionMap.get(permission);
    if (
      !entry ||
      (entry.moduleId !== definition.module &&
        !activeModules?.has(entry.moduleId))
    )
      return false;
    const role = effectiveRole(scope, entry.moduleId);
    return role !== "none" && can({ role }, entry.rule);
  }
  return projectStudioTableDefinition(definition, ({ permission, requiresPermissions, license }) =>
    licensed(license) &&
    (!permission || allowed(permission)) &&
    (requiresPermissions ?? []).every(allowed),
  );
}

export function registerStudioTableRoutes(
  { app, auth, config }: RouteContext,
  registrations: readonly StudioTableRegistration[],
) {
  const profilesEnabled = config.ORBIT_STUDIO_PROFILES === "true";
  const activeProfile = (tx: DbTx, scope: Scope, definition: StudioTableDefinition) =>
    profilesEnabled ? resolveStudioProfileLayout(tx, scope, tableLayout(definition), "table") : undefined;
  const tables = new Map(
    registrations.map((entry) => [entry.definition.id, entry]),
  );
  const viewKeys = new Set(
    registrations.map(({ definition }) => definition.viewKey),
  );
  if (
    tables.size !== registrations.length ||
    viewKeys.size !== registrations.length
  )
    throw new Error("Duplicate Studio table registration");
  for (const { definition, runtimeRead, runtimeWrite } of registrations) {
    if (
      runtimeRead.key !== definition.permission ||
      runtimeWrite.key !== definition.writePermission
    )
      throw new Error(`Studio table permission mismatch: ${definition.id}`);
  }

  function projectScope(req: FastifyRequest) {
    const { projectId } = req.params as { projectId: string };
    return scopeFor(auth, req, projectIdInput.parse(projectId));
  }

  async function inTable<T>(
    req: FastifyRequest,
    access: Access,
    run: (
      tx: DbTx,
      scope: Scope,
      definition: StudioTableDefinition,
      permissions: StudioPermissions,
    ) => T | Promise<T>,
  ) {
    const { tableId } = req.params as { tableId: string };
    const registration = tables.get(tableId);
    if (!registration) throw new DomainError("NOT_FOUND", 404);
    const scope = await projectScope(req);
    return userScoped(scope, async (tx) => {
      await requireBusinessProject(tx, scope);
      await assertModuleEnabled(tx, scope, registration.definition.module);
      authorize(
        moduleScope(scope, registration.definition.module),
        registration.runtimeRead,
      );
      const permissions = tablePermissions(scope, registration);
      if (access === "runtime") {
        if (!(await studioDesignerEntitled(scope.workspaceId))) {
          permissions.edit = false;
          permissions.publish = false;
          permissions.restore = false;
          permissions.admin = false;
        }
      } else {
        if (!permissions[access]) throw new DomainError("FORBIDDEN", 403);
        if (!(await studioDesignerEntitled(scope.workspaceId)))
          throw new DomainError("STUDIO_ENTITLEMENT_REQUIRED", 403);
      }
      const definition = await allowedDefinition(
        tx,
        scope,
        registration.definition,
      );
      if (!definition) throw new DomainError("FORBIDDEN", 403);
      return run(tx, scope, definition, permissions);
    });
  }

  async function detail(
    tx: DbTx,
    scope: Scope,
    definition: StudioTableDefinition,
    permissions: StudioPermissions,
  ) {
    return tableDetail(
      definition,
      permissions,
      await readStudioLayout(tx, scope, tableLayout(definition)),
    );
  }

  function tableDetail(
    definition: StudioTableDefinition,
    permissions: StudioPermissions,
    state: Awaited<ReturnType<typeof readStudioLayout<StudioTableLayout>>>,
  ) {
    return {
      table: summarize(definition, permissions),
      definition,
      standardLayout: definition.standardLayout,
      ...state,
    };
  }

  app.get(
    base,
    contract(z.object({ tables: z.array(tableSummary) })),
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      if (!registrations.length) throw new DomainError("NOT_FOUND", 404);
      const scope = await projectScope(req);
      return userScoped(scope, async (tx) => {
        await requireBusinessProject(tx, scope);
        if (!(await studioDesignerEntitled(scope.workspaceId)))
          return { tables: [] };
        const modules = await enabledModules(tx, scope);
        const visible = await Promise.all(
          registrations.map(async (entry) => {
            const permissions = tablePermissions(scope, entry);
            if (!permissions.view || !modules.has(entry.definition.module))
              return null;
            const definition = await allowedDefinition(
              tx,
              scope,
              entry.definition,
              modules,
            );
            return definition ? summarize(definition, permissions) : null;
          }),
        );
        return { tables: visible.filter((table) => table !== null) };
      });
    },
  );

  app.get(tablePath, contract(detailShape), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inTable(req, "view", detail);
  });
  app.get(`${tablePath}/active`, contract(activeShape), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inTable(
      req,
      "runtime",
      async (tx, scope, definition, permissions) => {
        const profile = await activeProfile(tx, scope, definition);
        const { layout, source } = profile ?? await readActiveStudioLayout(tx, scope, tableLayout(definition));
        return {
          layout, source, definition, canEdit: permissions.edit, permissions,
          profile: profile?.profile,
          preferenceContext: studioPreferenceContext(profile),
        };
      },
    );
  });
  app.get(
    `${tablePath}/versions`,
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
      return inTable(req, "view", (tx, scope, definition) =>
        readStudioVersions(
          tx,
          scope,
          tableLayout(definition),
          versionsInput.parse(req.query).beforeRevision,
        ),
      );
    },
  );
  app.post(
    `${tablePath}/validate`,
    contract(
      z.object({
        valid: z.boolean(),
        issues: z.array(z.object({ path: z.string(), message: z.string() })),
      }),
      layoutInput.extend({ layout: studioTableLayoutSchema }),
    ),
    (req) =>
      inTable(req, "edit", (_tx, _scope, definition) => {
        const result = validateStudioTableLayout(
          definition,
          layoutInput.parse(req.body).layout,
          "publish",
        );
        return { valid: result.ok, issues: result.ok ? [] : result.issues };
      }),
  );

  async function mutate<T>(
    req: FastifyRequest,
    access: Access,
    input: z.ZodType<T & { expectedRevision: number }>,
    change: (raw: T) => Parameters<typeof changeStudioLayout>[4],
  ) {
    return inTable(req, access, async (tx, scope, definition, permissions) => {
      const parsed = input.parse(req.body);
      const state = await changeStudioLayout(
        tx,
        scope,
        tableLayout(definition),
        parsed.expectedRevision,
        change(parsed),
      );
      return tableDetail(definition, permissions, state);
    });
  }

  app.put(
    `${tablePath}/draft`,
    contract(
      detailShape,
      draftInput.extend({ layout: studioTableLayoutSchema }),
    ),
    (req) =>
      mutate(req, "edit", draftInput, ({ layout, name }) => ({
        kind: "save_draft",
        layout,
        name,
      })),
  );
  app.post(
    `${tablePath}/publish`,
    contract(detailShape, expectedInput),
    (req) => mutate(req, "publish", expectedInput, () => ({ kind: "publish" })),
  );
  app.post(`${tablePath}/restore`, contract(detailShape, restoreInput), (req) =>
    mutate(req, "restore", restoreInput, ({ revision }) => ({
      kind: "restore",
      revision,
    })),
  );
  app.post(
    `${tablePath}/restore-standard`,
    contract(detailShape, expectedInput),
    (req) =>
      mutate(req, "admin", expectedInput, () => ({ kind: "restore_standard" })),
  );
  app.get(
    `${tablePath}/preferences`,
    contract(preferenceState),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inTable(req, "runtime", async (tx, scope, definition) => {
        const profile = await activeProfile(tx, scope, definition);
        return readStudioTablePreferences(tx, scope, definition, async () =>
          (profile ?? await readActiveStudioLayout(tx, scope, tableLayout(definition))).layout,
          profile,
        );
      });
    },
  );
  app.put(
    `${tablePath}/preferences`,
    {
      ...contract(
        preferenceState,
        preferenceInput.extend({
          preferences: studioTablePreferencesSchema,
        }),
      ),
      bodyLimit: 262144,
    },
    (req) =>
      inTable(req, "runtime", async (tx, scope, definition) => {
        const input = preferenceInput.parse(req.body);
        return writeStudioTablePreferences(
          tx,
          scope,
          definition,
          input.expectedRevision,
          input.preferences,
          await activeProfile(tx, scope, definition),
          input.context,
        );
      }),
  );
}
