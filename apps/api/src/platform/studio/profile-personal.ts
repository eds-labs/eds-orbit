import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type StudioLayout,
  type StudioView,
  validateStudioLayout,
} from "../../../../../packages/studio/src/layout.ts";
import {
  type StudioPersonalFormPolicy,
  rebaseStudioPersonalForm,
  stableStudioJson,
  validateStudioPersonalForm,
} from "../../../../../packages/studio/src/profile-personal.ts";
import { DomainError } from "../shared.ts";
import { jsonObject } from "./http.ts";
import { StudioLayoutError } from "./layouts.ts";

export type StudioPersonalFormBase = Readonly<{
  layout: StudioLayout;
  layoutId: string | null;
  layoutRevision: number | null;
  profileId: string | null;
  profileRevision?: number | null;
  policy: StudioPersonalFormPolicy;
}>;

export const studioPersonalBaseToken = z.string().regex(/^[a-f0-9]{64}$/);
export const studioPersonalBaseReference = z.strictObject({
  layoutId: z.uuid().nullable(),
  layoutRevision: z.int().positive().nullable(),
  profileId: z.uuid().nullable(),
  profileRevision: z.int().positive().nullable(),
});

const personalStorage = z.strictObject({
  schemaVersion: z.literal(1),
  revision: z.int().positive().max(2147483647),
  active: z.boolean(),
  saved: z
    .strictObject({
      base: studioPersonalBaseReference,
      baseToken: studioPersonalBaseToken,
      baseLayout: jsonObject,
      layout: jsonObject,
    })
    .nullable(),
});
type PersonalStorage = z.infer<typeof personalStorage>;

function baseReference({
  layoutId,
  layoutRevision,
  profileId,
  profileRevision,
}: StudioPersonalFormBase) {
  return {
    layoutId,
    layoutRevision,
    profileId,
    profileRevision: profileRevision ?? null,
  };
}

function token(base: StudioPersonalFormBase) {
  const {
    personalForm,
    fieldOrder,
    optionalVisibility,
    tabOrder,
    customGroups,
    lockedNodeIds,
  } = base.policy;
  return createHash("sha256")
    .update(
      stableStudioJson({
        ...baseReference(base),
        layout: base.layout,
        policy: {
          personalForm,
          fieldOrder,
          optionalVisibility,
          tabOrder,
          customGroups,
          lockedNodeIds,
        },
      }),
    )
    .digest("hex");
}

function preferenceKey(
  scope: Scope,
  view: StudioView,
  base: StudioPersonalFormBase,
) {
  return {
    projectId: scope.projectId,
    userId: scope.userId,
    listId: `studio.form:${view.key}:${base.profileId ?? "project"}`,
  };
}

async function readStorage(
  tx: DbTx,
  scope: Scope,
  view: StudioView,
  base: StudioPersonalFormBase,
) {
  const row = await tx.projectListPreference.findUnique({
    where: { projectId_userId_listId: preferenceKey(scope, view, base) },
    select: { preferences: true },
  });
  const result = personalStorage.safeParse(row?.preferences);
  return {
    rowExists: Boolean(row),
    stored: result.success ? result.data : null,
  };
}

export const personalFormStatus = z.enum([
  "none",
  "applied",
  "rebased",
  "incompatible",
  "locked",
]);

export type StudioPersonalFormState = {
  status: z.infer<typeof personalFormStatus>;
  layout: StudioLayout;
  revision: number;
  hasSaved: boolean;
  base: z.infer<typeof studioPersonalBaseReference>;
  baseToken: string;
};

function resolveState(
  view: StudioView,
  base: StudioPersonalFormBase,
  { rowExists, stored }: Awaited<ReturnType<typeof readStorage>>,
): StudioPersonalFormState {
  const saved = stored?.active ? stored.saved : null;
  const fallback = {
    layout: base.layout,
    revision: stored?.revision ?? 0,
    hasSaved: Boolean(saved) || (rowExists && !stored),
    base: baseReference(base),
    baseToken: token(base),
  };
  if (!base.policy.personalForm)
    return { ...fallback, status: fallback.hasSaved ? "locked" : "none" };
  if (!saved)
    return { ...fallback, status: fallback.hasSaved ? "incompatible" : "none" };
  if (saved.baseToken === fallback.baseToken) {
    const checked = validateStudioPersonalForm(
      view,
      base.layout,
      saved.layout,
      base.policy,
    );
    return checked.ok
      ? { ...fallback, layout: checked.layout, status: "applied" }
      : { ...fallback, status: "incompatible" };
  }
  if (saved.base.profileId !== base.profileId)
    return { ...fallback, status: "incompatible" };

  const previous = validateStudioLayout(view, saved.baseLayout, "draft");
  const personal = validateStudioLayout(view, saved.layout, "draft");
  if (!previous.ok || !personal.ok)
    return { ...fallback, status: "incompatible" };
  const reapplied = rebaseStudioPersonalForm(
    view,
    previous.layout,
    personal.layout,
    base.layout,
    base.policy,
  );
  return reapplied
    ? { ...fallback, layout: reapplied, status: "rebased" }
    : { ...fallback, status: "incompatible" };
}

/** Run under userScoped when resolving a personalized form. */
export async function resolveStudioPersonalForm(
  tx: DbTx,
  scope: Scope,
  view: StudioView,
  base: StudioPersonalFormBase,
): Promise<StudioPersonalFormState> {
  return resolveState(view, base, await readStorage(tx, scope, view, base));
}

/** The project writer lock serializes changes to the base and to the override. */
export async function updateStudioPersonalForm(
  tx: DbTx,
  scope: Scope,
  view: StudioView,
  base: StudioPersonalFormBase,
  input: { expectedRevision: number; baseToken: string; layout?: unknown },
): Promise<StudioPersonalFormState> {
  const { stored } = await readStorage(tx, scope, view, base);
  if (input.baseToken !== token(base))
    throw new DomainError("STUDIO_PERSONAL_BASE_CONFLICT", 409);
  if (input.expectedRevision !== (stored?.revision ?? 0))
    throw new DomainError("STUDIO_PERSONAL_REVISION_CONFLICT", 409);

  let saved: PersonalStorage["saved"] = stored?.saved ?? null;
  if (input.layout !== undefined) {
    const checked = validateStudioPersonalForm(
      view,
      base.layout,
      input.layout,
      base.policy,
    );
    if (!checked.ok) throw new StudioLayoutError(checked.issues);
    saved = {
      base: baseReference(base),
      baseToken: input.baseToken,
      baseLayout: base.layout,
      layout: checked.layout,
    };
  }
  const next: PersonalStorage = {
    schemaVersion: 1,
    revision: input.expectedRevision + 1,
    active: input.layout !== undefined,
    saved,
  };
  const key = preferenceKey(scope, view, base);
  const preferences = next as Prisma.InputJsonValue;
  await tx.projectListPreference.upsert({
    where: { projectId_userId_listId: key },
    create: { ...key, workspaceId: scope.workspaceId, preferences },
    update: { preferences },
  });
  return resolveState(view, base, { rowExists: true, stored: next });
}
