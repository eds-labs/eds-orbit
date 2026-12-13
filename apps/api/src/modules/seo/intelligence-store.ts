import { entitlementsFor, type Entitlements } from "../../platform/entitlements/entitlements.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSettings } from "./intelligence-contract.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { requireSeoProvider } from "./providers.ts";

export const DEFAULT_SEO_PROVIDER = "google-search-console";
export const DAY_MS = 86_400_000;
export const shiftSeoDay = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
export const seoTenant = (scope: Scope) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
});
export type SeoIdentity = ReturnType<typeof seoTenant> & {
  websiteId: string;
  bindingId: string;
  provider: string;
};

export function seoBindingKey({
  workspaceId,
  projectId,
  websiteId,
  bindingId,
}: SeoIdentity) {
  return { workspaceId, projectId, websiteId, bindingId };
}

export async function currentSeoActor(scope: Scope) {
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("SEO_ACTOR_NOT_FOUND", 404);
  return current;
}

export async function seoSite(tx: DbTx, scope: Scope, websiteId: string) {
  const site = await tx.seoWebsite.findFirst({
    where: { ...seoTenant(scope), id: websiteId, archivedAt: null },
    include: { intelligence: true, properties: true },
  });
  if (!site) throw new DomainError("SEO_WEBSITE_NOT_FOUND", 404);
  return site;
}

export async function seoIdentity(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  provider = DEFAULT_SEO_PROVIDER,
  forWrite = false,
) {
  const entitlement = await requireSeoAccess(tx, scope, forWrite ? SEO_MANAGE : SEO_READ);
  const site = await seoSite(tx, scope, websiteId);
  const binding = site.properties.find((p) => p.provider === provider);
  if (!binding) throw new DomainError("SEO_PROPERTY_NOT_LINKED", 404);
  const identity: SeoIdentity = {
    ...seoTenant(scope),
    websiteId,
    bindingId: binding.bindingId,
    provider,
  };
  return {
    site,
    binding,
    identity,
    settings: licensedSeoRetention(seoSettings.parse(site.intelligence?.settings ?? {}), entitlement),
  };
}

/** Provider listing checks actual property access even when historical rows are local. */
export async function assertStoredSeoAccess(
  scope: Scope,
  expected: SeoIdentity,
  write = false,
) {
  const adapter = requireSeoProvider(expected.provider);
  const prepare = async () => {
    const current = await currentSeoActor(scope);
    return scoped(current.workspaceId, current.projectId, async (tx) => {
      const target = await seoIdentity(
        tx,
        current,
        expected.websiteId,
        expected.provider,
        write,
      );
      if (target.binding.bindingId !== expected.bindingId)
        throw new DomainError("SEO_PROPERTY_CHANGED", 409);
      const read = await adapter.preparePropertyListing(
        tx,
        current,
        target.binding.connectionId,
      );
      const auth = await adapter.preparePerformance(tx, current, {
        connectionId: target.binding.connectionId,
        externalId: target.binding.propertyId,
        startDate: "2000-01-01",
        endDate: "2000-01-01",
        limit: 1,
      });
      return {
        read,
        propertyId: target.binding.propertyId,
        credential: auth.cacheKey,
      };
    });
  };
  const first = await prepare();
  if (
    !(await first.read()).some(
      (property) => property.externalId === first.propertyId,
    )
  )
    throw new DomainError("SEO_PROPERTY_NOT_AVAILABLE", 404);
  const after = await prepare();
  if (after.credential !== first.credential)
    throw new DomainError("SEO_PROPERTY_CHANGED", 409);
  return after.credential;
}

export function seoDailyRetentionCutoff(days: number, now = new Date()) {
  return new Date(+now - days * DAY_MS).toISOString().slice(0, 10);
}

function licensedSeoRetention(settings: ReturnType<typeof seoSettings.parse>, entitlement: Entitlements) {
  const retentionDays = researchEvidenceDays(entitlement, settings.retentionDays);
  return { ...settings, retentionDays, keywordRetentionDays: Math.min(settings.keywordRetentionDays, retentionDays) };
}

export async function purgeSeoHistory(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  now = new Date(),
) {
  const where = { ...seoTenant(scope), websiteId };
  const config = await tx.seoWebsiteIntelligence.findUnique({
    where: { workspaceId_projectId_websiteId: where },
  });
  const settings = licensedSeoRetention(seoSettings.parse(config?.settings ?? {}), await entitlementsFor(scope.workspaceId));
  const cutoff = new Date(+now - settings.retentionDays * DAY_MS);
  const keywordCutoff = new Date(+now - settings.keywordRetentionDays * DAY_MS);
  await tx.seoPerformanceDaily.deleteMany({
    where: {
      ...where,
      day: { lt: seoDailyRetentionCutoff(settings.retentionDays, now) },
    },
  });
  await tx.seoSnapshot.deleteMany({
    where: {
      ...where,
      OR: [
        { fetchedAt: { lt: cutoff } },
        {
          kind: { in: ["query", "report_keywords"] },
          ...(settings.keywordRetentionDays
            ? { fetchedAt: { lt: keywordCutoff } }
            : {}),
        },
      ],
    },
  });
  await tx.seoRecommendation.deleteMany({
    where: {
      ...where,
      OR: [
        { lastDetectedAt: { lt: cutoff } },
        {
          containsKeyword: true,
          ...(settings.keywordRetentionDays
            ? { lastDetectedAt: { lt: keywordCutoff } }
            : {}),
        },
      ],
    },
  });
  await tx.seoIntelligenceRun.deleteMany({
    where: {
      ...where,
      OR: [
        { finishedAt: { lt: cutoff } },
        {
          createdAt: { lt: cutoff },
          status: { in: ["queued", "running", "retry_scheduled"] },
        },
      ],
    },
  });
}

export async function readStoredSeo<T>(
  scope: Scope,
  websiteId: string,
  provider: string,
  read: (
    tx: DbTx,
    context: Awaited<ReturnType<typeof seoIdentity>>,
  ) => Promise<T>,
) {
  const current = await currentSeoActor(scope);
  const target = await scoped(scope.workspaceId, scope.projectId, async (tx) =>
    seoIdentity(tx, current, websiteId, provider),
  );
  await assertStoredSeoAccess(current, target.identity);
  const actor = await currentSeoActor(scope);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const latest = await seoIdentity(tx, actor, websiteId, provider);
    if (latest.identity.bindingId !== target.identity.bindingId)
      throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    await requireSeoProvider(provider).preparePropertyListing(
      tx,
      actor,
      latest.binding.connectionId,
    );
    return read(tx, latest);
  });
}

/** Read completion for an already authorized provider binding inside the scoped transaction. */
export async function latestSuccessfulSeoSync(tx: DbTx, identity: SeoIdentity) {
  const run = await tx.seoIntelligenceRun.findFirst({
    where: {
      ...identity,
      kind: "sync",
      status: "succeeded",
      finishedAt: { not: null },
    },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true },
  });
  return run?.finishedAt?.toISOString() ?? null;
}
