import { enabledModules } from "../modules/enforcement.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  canSelectStudioProfile,
  studioProfilePolicy,
  studioProfileTiers,
  type StudioProfileCandidate,
  type StudioProfileResolution,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile.ts";
import {
  readActiveStudioLayout,
  type StudioLayoutContract,
} from "./layouts.ts";
import { readStudioProfileRuntimeCandidates } from "./profile-store.ts";

const selectionRecord = z.strictObject({ profileId: z.uuid() });
const selectionListId = "studio.profile:selection";

function preferenceKey(scope: Scope) {
  return {
    projectId: scope.projectId,
    userId: scope.userId,
    listId: selectionListId,
  };
}

async function profileSubject(tx: DbTx, scope: Scope, candidates: StudioProfileCandidate[]) {
  const relatedModules = new Set(candidates.flatMap(({ document }) =>
    document.assignments.roles.flatMap(({ module }) => module ? [module] : []),
  ));
  const active = relatedModules.size ? await enabledModules(tx, scope) : null;
  return {
    userId: scope.userId,
    role: scope.projectRole ?? scope.role,
    moduleRoles: scope.moduleRoles,
    disabledModules: new Set([...relatedModules].filter((module) => !active?.has(module))),
  };
}

export async function readStudioProfileSelection(tx: DbTx, scope: Scope) {
  const { preferences } =
    (await tx.projectListPreference.findUnique({
      where: { projectId_userId_listId: preferenceKey(scope) },
      select: { preferences: true },
    })) ?? {};
  return selectionRecord.safeParse(preferences).data?.profileId ?? null;
}

export async function writeStudioProfileSelection(
  tx: DbTx,
  scope: Scope,
  profileId: string | null,
) {
  const key = preferenceKey(scope);
  if (!profileId) {
    await tx.projectListPreference.deleteMany({ where: key });
    return;
  }
  await tx.projectListPreference.upsert({
    where: { projectId_userId_listId: key },
    create: {
      ...key,
      workspaceId: scope.workspaceId,
      preferences: { profileId },
    },
    update: { preferences: { profileId } },
  });
}

export async function studioProfileChoices(
  tx: DbTx,
  candidates: StudioProfileCandidate[],
  scope: Scope,
) {
  const subject = await profileSubject(tx, scope, candidates);
  const { choiceAllowed: allowed } = studioProfileTiers(
    candidates,
    subject,
    null,
    "",
    "form",
  );
  return {
    allowed,
    choices: allowed
      ? candidates
          .filter((candidate) =>
            canSelectStudioProfile(candidate, subject),
          )
          .map(({ id, document }) => ({ id, name: document.name }))
          .sort(
            (left, right) =>
              left.name.localeCompare(right.name, "en") ||
              left.id.localeCompare(right.id, "en"),
          )
      : [],
  };
}

async function resolveProfileView<Layout extends { schemaVersion: number }>(
  tx: DbTx,
  scope: Scope,
  contract: StudioLayoutContract<Layout>,
  entry: StudioProfileView,
) {
  if (entry.source === "standard") {
    return {
      layout: contract.standardLayout,
      source: "standard" as const,
      layoutId: null,
      layoutRevision: null,
    };
  }
  const document =
    entry.source === "configuration"
      ? entry.configuration
      : await tx.studioLayoutRevision.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            layoutId: entry.layoutId,
            revision: entry.revision,
            status: { in: ["published", "archived"] },
            publishedAt: { not: null },
            layout: { viewKey: contract.key, module: contract.module },
          },
          select: { configuration: true },
        });
  if (!document) return null;
  const configuration =
    entry.source === "configuration"
      ? document
      : "configuration" in document
        ? document.configuration
        : null;
  const layoutId = entry.source === "revision" ? entry.layoutId : null;
  const layoutRevision = entry.source === "revision" ? entry.revision : null;
  if (configuration === null)
    return {
      layout: contract.standardLayout,
      source: "standard" as const,
      layoutId,
      layoutRevision,
    };
  const validated = contract.validate(configuration, "stored");
  return validated.ok
    ? {
        layout: validated.layout,
        source: "published" as const,
        layoutId,
        layoutRevision,
      }
    : null;
}

export async function resolveStudioProfileLayout<
  Layout extends { schemaVersion: number },
>(
  tx: DbTx,
  scope: Scope,
  contract: StudioLayoutContract<Layout>,
  kind: StudioProfileView["kind"] = "form",
): Promise<{
  layout: Layout;
  source: "standard" | "published";
  profile: StudioProfileResolution;
}> {
  const candidates = await readStudioProfileRuntimeCandidates(tx, scope, {
    viewKey: contract.key,
    kind,
  });
  const selection = candidates.length
    ? await readStudioProfileSelection(tx, scope)
    : null;
  const { tiers, inheritedPolicies, context } = studioProfileTiers(
    candidates,
    await profileSubject(tx, scope, candidates),
    selection,
    contract.key,
    kind,
  );
  const diagnostics = new Set<StudioProfileResolution["diagnostics"][number]>();
  const inheritedPolicy = studioProfilePolicy(...inheritedPolicies);
  let project:
    Awaited<ReturnType<typeof readActiveStudioLayout<Layout>>> | undefined;

  for (const tier of tiers) {
    if (tier.level === "project") {
      project = await readActiveStudioLayout(tx, scope, contract);
      if (project.incompatible) diagnostics.add("incompatible");
      if (project.source === "published") {
        return {
          layout: project.layout,
          source: project.source,
          profile: {
            level: "project",
            profileId: context?.id ?? null,
            profileName: context?.document.name ?? null,
            profileRevision: context?.revision ?? null,
            layoutId: project.layoutId,
            layoutRevision: project.layoutRevision,
            policy: inheritedPolicy,
            diagnostics: [...diagnostics],
          },
        };
      }
      continue;
    }
    const candidate = tier.candidates[0];
    if (!candidate) continue;
    if (tier.candidates[1]?.document.priority === candidate.document.priority) {
      diagnostics.add("conflict");
      continue;
    }
    const entry = candidate.document.views.find(
      (view) => view.viewKey === contract.key && view.kind === kind,
    );
    if (!entry) continue;
    if (
      tier.level === "choice" &&
      candidate.document.policy.profileChoice === false
    )
      continue;
    const resolved = await resolveProfileView(tx, scope, contract, entry);
    if (!resolved) {
      diagnostics.add("incompatible");
      continue;
    }
    return {
      layout: resolved.layout,
      source: resolved.source,
      profile: {
        level: tier.level,
        profileId: candidate.id,
        profileName: candidate.document.name,
        profileRevision: candidate.revision,
        layoutId: resolved.layoutId,
        layoutRevision: resolved.layoutRevision ?? candidate.revision,
        policy: studioProfilePolicy(
          ...inheritedPolicies,
          candidate.document.policy,
          entry.policy,
        ),
        diagnostics: [...diagnostics],
      },
    };
  }
  return {
    layout: project?.layout ?? contract.standardLayout,
    source: "standard",
    profile: {
      level: "standard",
      profileId: context?.id ?? null,
      profileName: context?.document.name ?? null,
      profileRevision: context?.revision ?? null,
      layoutId: null,
      layoutRevision: null,
      policy: inheritedPolicy,
      diagnostics: [...diagnostics],
    },
  };
}
