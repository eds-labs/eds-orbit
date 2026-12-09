import { z } from "zod";
import { type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  emptyStudioTablePreferences,
  migrateLegacyStudioTableLayout,
  validateStudioTablePreferences,
  type StudioTableDefinition,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table.ts";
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

function studioPreferenceKey(scope: Scope, definition: StudioTableDefinition) {
  return preferenceKey(scope, `studio.table:${definition.id}`);
}

async function storedPreference(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
) {
  const row = await tx.projectListPreference.findUnique({
    where: { projectId_userId_listId: studioPreferenceKey(scope, definition) },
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
) {
  const current = await storedPreference(tx, scope, definition);
  if (current) {
    const result = validateStudioTablePreferences(
      definition,
      current.preferences,
      "stored",
    );
    return {
      revision: current.revision,
      preferences: result.ok ? result.preferences : emptyStudioTablePreferences,
    };
  }
  if (!definition.legacyPreferenceId)
    return { revision: 0, preferences: emptyStudioTablePreferences };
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
    preferences: { ...emptyStudioTablePreferences, quick },
  };
}

/** Runs inside userScoped with the same project transaction lock as Studio publishes. */
export async function writeStudioTablePreferences(
  tx: DbTx,
  scope: Scope,
  definition: StudioTableDefinition,
  expectedRevision: number,
  raw: unknown,
) {
  const current = await storedPreference(tx, scope, definition);
  if ((current?.revision ?? 0) !== expectedRevision)
    throw new DomainError("STUDIO_PREFERENCES_REVISION_CONFLICT", 409);
  const result = validateStudioTablePreferences(definition, raw, "publish");
  if (!result.ok) throw new StudioLayoutError(result.issues);
  const data = {
    revision: expectedRevision + 1,
    preferences: result.preferences,
  };
  const key = studioPreferenceKey(scope, definition);
  await tx.projectListPreference.upsert({
    where: { projectId_userId_listId: key },
    create: { ...key, workspaceId: scope.workspaceId, preferences: data },
    update: { preferences: data },
  });
  return data;
}
