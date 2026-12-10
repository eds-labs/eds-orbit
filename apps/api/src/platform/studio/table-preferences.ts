import { createHash } from "node:crypto";
import { z } from "zod";
import { type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  emptyStudioTablePreferences,
  migrateLegacyStudioTableLayout,
  validateStudioTablePreferences,
  type StudioTableDefinition,
  type StudioTableLayout,
  type StudioTablePreferences,
} from "../../../../../packages/studio/src/table.ts";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";
import {
  profileTablePreferences,
  storeProfileTablePreferences,
} from "../../../../../packages/studio/src/profile-table.ts";
import { DomainError } from "../shared.ts";
import { jsonObject } from "./http.ts";
import { StudioLayoutError } from "./layouts.ts";

const preferenceStorage = z.strictObject({
  revision: z.int().positive().max(2147483647),
  preferences: jsonObject,
});

function preferenceKey(scope: Scope, listId: string) {
  return { projectId: scope.projectId, userId: scope.userId, listId };
}

type TableProfile = {
  layout: StudioTableLayout;
  profile: StudioProfileResolution;
};

export function studioPreferenceContext(active: TableProfile | undefined) {
  if (!active) return undefined;
  const { profileId, profileRevision, layoutRevision, policy } = active.profile;
  const restricted =
    !policy.tableColumns ||
    !policy.tableOrder ||
    !policy.tableWidths ||
    !policy.tablePinning ||
    !policy.tableFilters ||
    !policy.tableSorting ||
    !policy.tableViews ||
    policy.lockedNodeIds.length > 0;
  if (!profileId && !restricted) return undefined;
  return createHash("sha256")
    .update(
      JSON.stringify([profileId, profileRevision, layoutRevision, policy]),
    )
    .digest("hex");
}

function studioPreferenceKey(
  scope: Scope,
  definition: StudioTableDefinition,
  active?: TableProfile,
) {
  const profileId = active?.profile.profileId;
  return preferenceKey(
    scope,
    `studio.table:${definition.id}` +
      (profileId ? `:profile:${profileId}` : ""),
  );
}

async function storedPreference(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
  active?: TableProfile,
) {
  const row = await tx.projectListPreference.findUnique({
    where: {
      projectId_userId_listId: studioPreferenceKey(scope, definition, active),
    },
    select: { preferences: true },
  });
  if (!row) return null;
  const parsed = preferenceStorage.safeParse(row.preferences);
  if (!parsed.success)
    throw new DomainError("STUDIO_PREFERENCES_STORAGE_INVALID", 500);
  return parsed.data;
}

export async function readStudioTablePreferences(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
  activeLayout: () => Promise<StudioTableLayout>,
  active?: TableProfile,
) {
  const context = studioPreferenceContext(active);
  const current = await storedPreference(tx, scope, definition, active);
  if (current) {
    const result = validateStudioTablePreferences(
      definition,
      current.preferences,
      "stored",
    );
    return {
      revision: current.revision,
      context,
      preferences: effectivePreferences(
        active,
        result.ok ? result.preferences : emptyStudioTablePreferences,
      ),
    };
  }
  if (!definition.legacyPreferenceId || active?.profile.profileId)
    return { revision: 0, context, preferences: emptyStudioTablePreferences };
  const legacy = await tx.projectListPreference.findUnique({
    where: {
      projectId_userId_listId: preferenceKey(
        scope,
        definition.legacyPreferenceId,
      ),
    },
    select: { preferences: true },
  });
  // The old preference owns only column settings and a single sort. Import
  // against the effective project layout so its other defaults survive.
  const quick = legacy
    ? migrateLegacyStudioTableLayout(
        { ...definition, standardLayout: await activeLayout() },
        legacy.preferences,
      )
    : null;
  return {
    revision: 0,
    context,
    preferences: effectivePreferences(active, {
      ...emptyStudioTablePreferences,
      quick,
    }),
  };
}

function effectivePreferences(
  active: TableProfile | undefined,
  preferences: StudioTablePreferences,
) {
  if (!active || !studioPreferenceContext(active)) return preferences;
  return profileTablePreferences(
    active.layout,
    preferences,
    active.profile.policy,
  );
}

/** Runs inside userScoped with the same project transaction lock as Studio publishes. */
export async function writeStudioTablePreferences(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
  expectedRevision: number,
  raw: unknown,
  active?: TableProfile,
  expectedContext?: string,
) {
  const context = studioPreferenceContext(active);
  if (expectedContext !== context)
    throw new DomainError("STUDIO_PREFERENCES_REVISION_CONFLICT", 409);
  const current = await storedPreference(tx, scope, definition, active);
  if ((current?.revision ?? 0) !== expectedRevision)
    throw new DomainError("STUDIO_PREFERENCES_REVISION_CONFLICT", 409);
  const result = validateStudioTablePreferences(definition, raw, "publish");
  if (!result.ok) throw new StudioLayoutError(result.issues);
  const previous =
    current &&
    validateStudioTablePreferences(definition, current.preferences, "stored");
  const preferences =
    active && context
      ? storeProfileTablePreferences(
          active.layout,
          result.preferences,
          previous?.ok ? previous.preferences : undefined,
          active.profile.policy,
        )
      : result.preferences;
  const data = { revision: expectedRevision + 1, preferences };
  const key = studioPreferenceKey(scope, definition, active);
  await tx.projectListPreference.upsert({
    where: { projectId_userId_listId: key },
    create: { ...key, workspaceId: scope.workspaceId, preferences: data },
    update: { preferences: data },
  });
  return {
    revision: data.revision,
    context,
    preferences: effectivePreferences(active, data.preferences),
  };
}
