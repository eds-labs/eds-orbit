import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Config } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createDashboardInstance,
  dashboardWidgetFilters,
  getDashboardWidget,
  migrateHomeDashboard,
  validateDashboardLayout,
  type DashboardLayout,
  type DashboardPersonalPolicy,
  type DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard.ts";
import {
  studioProfilePolicy,
  type StudioProfileResolution,
} from "../../../../../packages/studio/src/profile.ts";
import { DomainError } from "../shared.ts";
import { dashboardLayoutContract, type Dashboard } from "./dashboard-access.ts";
import {
  dashboardPreferenceKey,
  legacyHomeWidgets,
} from "./dashboard-preferences.ts";
import {
  checkedDashboardLayout,
  dashboardPersonalChangeAllowed,
  onlyAvailablePlacements,
  preserveUnavailablePlacements,
  projectDashboardLayout,
} from "./dashboard-projection.ts";
import { expectedInput, jsonObject, revisionInput } from "./http.ts";
import { readActiveStudioLayout } from "./layouts.ts";
import { resolveStudioProfileLayout } from "./profile-runtime.ts";

const personalStorage = z.strictObject({
  revision: z.int().positive().max(2147483647),
  layout: jsonObject.nullable(),
});
export const dashboardPersonalStatus = z.enum([
  "standard",
  "applied",
  "locked",
  "incompatible",
]);
export const dashboardBaseToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const dashboardExpectedPersonal = expectedInput.extend({
  baseToken: dashboardBaseToken,
});
export const dashboardPersonalWrite = dashboardExpectedPersonal.extend({
  layout: jsonObject,
});
export const dashboardGlobalPlacement = dashboardExpectedPersonal.extend({
  sourceDashboardId: z.string().min(1).max(128),
  sourceInstanceId: z.string().min(1).max(128),
  sourceBaseToken: dashboardBaseToken,
  sourceRevision: revisionInput,
});

type Expected = z.infer<typeof dashboardExpectedPersonal>;
type State = Awaited<ReturnType<typeof readDashboardPersonal>>;

function policyFields(policy = studioProfilePolicy()): DashboardPersonalPolicy {
  return {
    widgetPosition: policy.widgetPosition,
    widgetSize: policy.widgetSize,
    widgetSelection: policy.widgetSelection,
    widgetConfig: policy.widgetConfig,
    dashboardSections: policy.dashboardSections,
    globalPlacement: policy.globalPlacement,
  };
}

function allowedChange(
  before: DashboardLayout,
  after: DashboardLayout,
  allowed: ReadonlySet<string>,
  policy: ReturnType<typeof studioProfilePolicy>,
) {
  return dashboardPersonalChangeAllowed(
    projectDashboardLayout(before, allowed),
    projectDashboardLayout(after, allowed),
    policy,
    (id) => {
      const definition = getDashboardWidget(id);
      return definition ? createDashboardInstance(definition, id) : undefined;
    },
  );
}

export async function readDashboardPersonal(
  tx: DbTx,
  scope: Scope,
  config: Config,
  dashboard: Dashboard,
  available: ReadonlySet<string>,
) {
  const view = dashboardLayoutContract(dashboard);
  const preference = await tx.projectListPreference.findUnique({
    where: {
      projectId_userId_listId: dashboardPreferenceKey(scope, dashboard.id),
    },
    select: { preferences: true },
  });
  const stored = personalStorage.safeParse(preference?.preferences);
  const legacy =
    !preference && dashboard.id === "orbit.home"
      ? await tx.projectHomeLayout.findUnique({
          where: {
            projectId_userId: {
              projectId: scope.projectId,
              userId: scope.userId,
            },
          },
          select: { revision: true, widgets: true },
        })
      : null;
  const legacyWidgets = legacyHomeWidgets.safeParse(legacy?.widgets);
  const legacyLayout = legacyWidgets.success
    ? migrateHomeDashboard(legacyWidgets.data)
    : null;

  const resolved =
    config.ORBIT_STUDIO_PROFILES === "true"
      ? await resolveStudioProfileLayout(tx, scope, view, "dashboard")
      : {
          ...(await readActiveStudioLayout(tx, scope, view)),
          profile: undefined,
        };
  const effective = resolved.profile?.policy ?? studioProfilePolicy();
  const base = resolved.layout;
  const profile = resolved.profile;
  const baseToken = createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        scope.userId,
        profile ??
          ("layoutRevision" in resolved ? resolved.layoutRevision : null),
        base,
        effective,
        [...available].sort(),
        legacy?.revision ?? null,
      ]),
    )
    .digest("base64url");
  const valid = validateDashboardLayout(
    dashboard.id,
    preference ? stored.data?.layout : legacyLayout,
    "stored",
  );
  const hasSaved = preference
    ? !stored.success || stored.data.layout !== null
    : Boolean(legacy && (!legacyWidgets.success || legacyLayout));
  const status: z.infer<typeof dashboardPersonalStatus> = !hasSaved
    ? "standard"
    : !valid.ok
      ? "incompatible"
      : allowedChange(base, valid.layout, available, effective)
        ? "applied"
        : "locked";
  const personal = {
    revision: stored.data?.revision ?? 0,
    legacyRevision: legacy?.revision ?? null,
    baseToken,
    hasSaved,
    status,
  };

  return {
    dashboard,
    available,
    base,
    effective,
    profile,
    personal,
    savedLayout: valid.ok ? valid.layout : null,
    layout: status === "applied" && valid.ok ? valid.layout : base,
  };
}

export function personalDashboardResponse(state: State, canEdit: boolean) {
  const policy = policyFields(state.effective);
  const layout = projectDashboardLayout(state.layout, state.available);
  const visible = new Set(
    layout.sections.flatMap(({ id, widgets }) => [
      id,
      ...widgets.map((widget) => widget.id),
    ]),
  );
  const profile =
    state.profile &&
    ({
      ...state.profile,
      policy: {
        ...state.profile.policy,
        lockedNodeIds: state.profile.policy.lockedNodeIds.filter((id) =>
          visible.has(id),
        ),
      },
      ...(state.personal.status === "applied"
        ? { level: "personal" as const }
        : {}),
      diagnostics: [
        ...state.profile.diagnostics,
        ...(state.personal.status === "locked"
          ? ["personal-paused" as const]
          : state.personal.status === "incompatible"
            ? ["personal-incompatible" as const]
            : []),
      ],
    } satisfies StudioProfileResolution);
  return {
    layout,
    availableWidgetIds: [...state.available],
    canEdit,
    canEditPersonal:
      policy.widgetPosition ||
      policy.widgetSize ||
      policy.widgetSelection ||
      policy.widgetConfig ||
      policy.dashboardSections,
    policy,
    profile,
    personal: state.personal,
  };
}

function expectPersonal(state: State, input: Expected) {
  if (
    input.expectedRevision !== state.personal.revision ||
    input.baseToken !== state.personal.baseToken
  )
    throw new DomainError("STUDIO_DASHBOARD_REVISION_CONFLICT", 409);
}

export async function updateDashboardPersonal(
  tx: DbTx,
  scope: Scope,
  config: Config,
  state: State,
  input: Expected & { layout?: unknown },
) {
  expectPersonal(state, input);
  let layout: DashboardLayout | null = null;
  if (input.layout !== undefined) {
    const submitted = checkedDashboardLayout(state.dashboard.id, input.layout);
    onlyAvailablePlacements(submitted, state.available);
    // Compare with the resolved shared layout so an existing personal override
    // cannot retain modifications that the current profile explicitly disables.
    if (!allowedChange(state.base, submitted, state.available, state.effective))
      throw new DomainError("STUDIO_DASHBOARD_PERSONAL_LOCKED", 403);
    layout = preserveUnavailablePlacements(
      submitted,
      state.savedLayout ?? state.base,
      state.available,
    );
  }
  const key = dashboardPreferenceKey(scope, state.dashboard.id);
  const preferences = { revision: state.personal.revision + 1, layout };
  // A reset keeps a revision tombstone so a legacy client cannot resurrect a
  // historical ProjectHomeLayout or write over a richer layout.
  await tx.projectListPreference.upsert({
    where: { projectId_userId_listId: key },
    create: { ...key, workspaceId: scope.workspaceId, preferences },
    update: { preferences },
  });
  return readDashboardPersonal(
    tx,
    scope,
    config,
    state.dashboard,
    state.available,
  );
}

export async function placeOnProjectHome(
  tx: DbTx,
  scope: Scope,
  config: Config,
  target: State,
  source: State,
  input: z.infer<typeof dashboardGlobalPlacement>,
) {
  expectPersonal(target, input);
  expectPersonal(source, {
    expectedRevision: input.sourceRevision,
    baseToken: input.sourceBaseToken,
  });
  if (
    !target.effective.globalPlacement ||
    !target.effective.widgetSelection ||
    !source.effective.globalPlacement
  )
    throw new DomainError("STUDIO_DASHBOARD_PERSONAL_LOCKED", 403);
  const instance = source.layout.sections
    .flatMap(({ widgets }) => widgets)
    .find(({ id }) => id === input.sourceInstanceId);
  const definition = instance && getDashboardWidget(instance.widgetId);
  if (
    !instance ||
    !definition ||
    !source.available.has(instance.widgetId) ||
    !target.available.has(instance.widgetId)
  )
    throw new DomainError("STUDIO_DASHBOARD_WIDGET_UNAVAILABLE", 403);
  const projected = projectDashboardLayout(target.layout, target.available);
  if (
    !definition.repeatable &&
    projected.sections.some(({ widgets }) =>
      widgets.some(({ widgetId }) => widgetId === instance.widgetId),
    )
  )
    throw new DomainError("STUDIO_DASHBOARD_WIDGET_ALREADY_PLACED", 409);
  const id = randomUUID();
  const placement: DashboardWidgetInstance = {
    ...(target.effective.widgetSize
      ? instance
      : createDashboardInstance(definition, id)),
    id,
    config: target.effective.widgetConfig
      ? {
          ...instance.config,
          ...(definition.periods.length || definition.metrics.length
            ? {
                ...dashboardWidgetFilters(instance, source.layout.filters),
                filterMode: "own",
              }
            : {}),
        }
      : {},
  };
  if (!projected.sections.length) {
    projected.sections = [
      { id: "main", title: "", collapsible: false, widgets: [] },
    ];
  }
  projected.sections[0]!.widgets.push(placement);
  return updateDashboardPersonal(tx, scope, config, target, {
    ...input,
    layout: projected,
  });
}
