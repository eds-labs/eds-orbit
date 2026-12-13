import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  assertStoredSeoAccess,
  seoIdentity,
  type SeoIdentity,
} from "./intelligence-store.ts";
import { requireSeoProvider } from "./providers.ts";

const seoQueryRows = z.array(
  z.object({
    keys: z.tuple([z.string().max(2000)]),
    clicks: z.number().nonnegative(),
    impressions: z.number().nonnegative(),
    position: z.number().nonnegative(),
  }),
);
const day = 86_400_000;

export async function savedQueryEvidence(
  tx: DbTx,
  context: Awaited<ReturnType<typeof seoIdentity>>,
) {
  const { identity, settings } = context;
  if (!settings.keywordRetentionDays) return null;
  const snapshot = await tx.seoSnapshot.findFirst({
    where: {
      ...identity,
      kind: "query",
      fetchedAt: {
        gte: new Date(Date.now() - settings.keywordRetentionDays * day),
      },
    },
    orderBy: { fetchedAt: "desc" },
  });
  const result = seoQueryRows.safeParse(snapshot?.value);
  if (!snapshot || !result.success) return null;
  const [startDate, endDate] = snapshot.key.split(":");
  return {
    observedAt: snapshot.fetchedAt,
    startDate,
    endDate,
    rows: result.data,
  };
}

export type KeywordVisibilityProof = {
  identity: SeoIdentity;
  actorId: string;
  credential: string;
  expiresAt: number;
};

/** Perform the provider check with no project transaction held. Evidence is optional. */
export async function prepareSeoPropertyProof(
  scope: Scope,
  websiteId: string,
  requireRetainedQueries = false,
): Promise<KeywordVisibilityProof | null> {
  try {
    const identity = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        const current = await seoIdentity(tx, scope, websiteId);
        return requireRetainedQueries && !current.settings.keywordRetentionDays
          ? null
          : current.identity;
      },
    );
    if (!identity) return null;
    const credential = await assertStoredSeoAccess(scope, identity);
    return credential
      ? {
          identity,
          actorId: scope.userId,
          credential,
          expiresAt: Date.now() + 30_000,
        }
      : null;
  } catch {
    // A disconnected or revoked property leaves its evidence unavailable.
    return null;
  }
}

export function prepareKeywordVisibility(scope: Scope, websiteId: string) {
  return prepareSeoPropertyProof(scope, websiteId, true);
}

export async function verifiedSeoProperty(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  proof?: KeywordVisibilityProof | null,
) {
  if (
    !proof ||
    proof.expiresAt < Date.now() ||
    proof.actorId !== scope.userId ||
    proof.identity.workspaceId !== scope.workspaceId ||
    proof.identity.projectId !== scope.projectId ||
    proof.identity.websiteId !== websiteId
  )
    return null;
  try {
    const current = await seoIdentity(tx, scope, websiteId);
    if (current.identity.bindingId !== proof.identity.bindingId) return null;
    const prepared = await requireSeoProvider(
      current.identity.provider,
    ).preparePerformance(tx, scope, {
      connectionId: current.binding.connectionId,
      externalId: current.binding.propertyId,
      startDate: "2000-01-01",
      endDate: "2000-01-01",
      limit: 1,
    });
    return prepared.cacheKey === proof.credential ? current : null;
  } catch {
    return null;
  }
}

export async function keywordVisibility(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  proof?: KeywordVisibilityProof | null,
) {
  const current = await verifiedSeoProperty(tx, scope, websiteId, proof);
  return current ? savedQueryEvidence(tx, current) : null;
}
