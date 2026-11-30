import { createHash, randomUUID } from "node:crypto";
import { McpRateLimiter, type RateRule } from "../../platform/mcp/limits.ts";
import type {
  SeoPreparedRead,
  SeoPerformanceInput,
  SeoDimension,
} from "./provider/types.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { z } from "zod";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  bindPropertyInput,
  createWebsiteInput,
  searchPerformanceQuery,
} from "./contract.ts";
import { requireSeoAccess } from "./gate.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { requireSeoProvider } from "./providers.ts";
import { latestSuccessfulSeoSync } from "./intelligence-store.ts";

const project = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const activeWebsites = (scope: Scope) => ({
  ...project(scope),
  archivedAt: null,
});
const websiteFields = {
  id: true,
  name: true,
  url: true,
  properties: {
    orderBy: { provider: "asc" as const },
    select: { provider: true, connectionId: true, propertyId: true },
  },
} as const;

async function requireWebsite(tx: DbTx, scope: Scope, websiteId: string) {
  const site = await tx.seoWebsite.findFirst({
    where: { ...activeWebsites(scope), id: websiteId },
    select: websiteFields,
  });
  if (!site) throw new DomainError("SEO_WEBSITE_NOT_FOUND", 404);
  return site;
}

export async function listSeoWebsites(tx: DbTx, scope: Scope) {
  await requireSeoAccess(tx, scope, SEO_READ);
  return tx.seoWebsite.findMany({
    where: activeWebsites(scope),
    select: websiteFields,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export async function createSeoWebsite(tx: DbTx, scope: Scope, input: unknown) {
  const { seoWebsitesMax } = await requireSeoAccess(tx, scope, SEO_MANAGE);
  const data = createWebsiteInput.parse(input);
  const where = activeWebsites(scope);
  if (
    await tx.seoWebsite.findFirst({
      where: { ...where, url: data.url },
      select: { id: true },
    })
  )
    throw new DomainError("SEO_WEBSITE_EXISTS", 409);
  // Orbit's project transaction serializes the quota check and insert.
  if (
    seoWebsitesMax != null &&
    (await tx.seoWebsite.count({ where })) >= seoWebsitesMax
  )
    throw new DomainError("SEO_WEBSITE_LIMIT", 409);
  const site = await tx.seoWebsite.create({
    data: { ...project(scope), ...data },
    select: websiteFields,
  });
  await audit(tx, scope, "seo.website_created", site.id, {});
  return site;
}

export async function archiveSeoWebsite(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const { count } = await tx.seoWebsite.updateMany({
    where: { ...activeWebsites(scope), id: websiteId },
    data: { archivedAt: new Date() },
  });
  if (!count) throw new DomainError("SEO_WEBSITE_NOT_FOUND", 404);
  await audit(tx, scope, "seo.website_archived", websiteId, {});
}

async function requireCurrentActor(scope: Scope) {
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("NOT_FOUND", 404);
  return current;
}

export async function listSeoProperties(
  scope: Scope,
  providerId: string,
  connectionId: string,
) {
  const provider = requireSeoProvider(providerId);
  const read = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, scope, SEO_MANAGE);
    return provider.preparePropertyListing(tx, scope, connectionId);
  });
  const properties = await read();
  const current = await requireCurrentActor(scope);
  await scoped(current.workspaceId, current.projectId, async (tx) => {
    await requireSeoAccess(tx, current, SEO_MANAGE);
    await provider.preparePropertyListing(tx, current, connectionId);
  });
  return properties.map(({ externalId, label }) => ({ id: externalId, label }));
}

export async function bindSeoProperty(
  scope: Scope,
  websiteId: string,
  providerId: string,
  input: unknown,
) {
  const provider = requireSeoProvider(providerId);
  const { connectionId, propertyId } = bindPropertyInput.parse(input);
  const read = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, scope, SEO_MANAGE);
    await requireWebsite(tx, scope, websiteId);
    return provider.preparePropertyListing(tx, scope, connectionId);
  });
  if (!(await read()).some((property) => property.externalId === propertyId))
    throw new DomainError("SEO_PROPERTY_NOT_AVAILABLE", 404);

  const current = await requireCurrentActor(scope);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireSeoAccess(tx, current, SEO_MANAGE);
    const website = await requireWebsite(tx, current, websiteId);
    // Check that the specific provider connection is still granted after the outbound read.
    await provider.preparePropertyListing(tx, current, connectionId);
    const existing = website.properties.find(
      (binding) => binding.provider === providerId,
    );
    if (
      existing?.connectionId === connectionId &&
      existing.propertyId === propertyId
    )
      return website;
    const key = { ...project(current), websiteId, provider: providerId };
    await tx.seoWebsiteProperty.upsert({
      where: { workspaceId_projectId_websiteId_provider: key },
      create: { ...key, connectionId, propertyId },
      update: { connectionId, propertyId, bindingId: randomUUID() },
    });
    await audit(tx, current, "seo.property_bound", websiteId, {
      provider: providerId,
    });
    return requireWebsite(tx, current, websiteId);
  });
}

export async function unbindSeoProperty(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  providerId: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  requireSeoProvider(providerId);
  await requireWebsite(tx, scope, websiteId);
  const { count } = await tx.seoWebsiteProperty.deleteMany({
    where: { ...project(scope), websiteId, provider: providerId },
  });
  if (count)
    await audit(tx, scope, "seo.property_unbound", websiteId, {
      provider: providerId,
    });
}

export async function searchPerformance(
  scope: Scope,
  websiteId: string,
  input: z.input<typeof searchPerformanceQuery>,
) {
  const {
    provider: providerId,
    startDate,
    endDate,
    dimension,
    limit,
  } = searchPerformanceQuery.parse(input);
  const { rows } = await readBoundReport(
    scope,
    websiteId,
    providerId,
    "performance",
    { startDate, endDate, dimension, limit },
    (provider, tx, actor, binding) =>
      provider.preparePerformance(tx, actor, {
        connectionId: binding.connectionId,
        externalId: binding.propertyId,
        startDate,
        endDate,
        dimension,
        limit,
      }),
    false,
  );
  return {
    provider: providerId,
    websiteId,
    startDate,
    endDate,
    dimension,
    rows,
  };
}

/** Bound, read-through reports shared by MCP and native Orbit agents. */
const reportCache = new Map<
  string,
  { expiresAt: number; fetchedAt: string; value: unknown }
>();
const REPORT_CACHE_MS = 5 * 60_000;
const REPORT_CACHE_ENTRIES = 128;
const reportLimiter = new McpRateLimiter();

async function requireBoundProperty(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  provider: string,
) {
  await requireWebsite(tx, scope, websiteId);
  const binding = await tx.seoWebsiteProperty.findUnique({
    where: {
      workspaceId_projectId_websiteId_provider: {
        ...project(scope),
        websiteId,
        provider,
      },
    },
    select: { connectionId: true, propertyId: true, bindingId: true },
  });
  if (!binding) throw new DomainError("SEO_PROPERTY_NOT_LINKED", 404);
  return binding;
}

async function readBoundReport<T>(
  scope: Scope,
  websiteId: string,
  providerId: string,
  kind: string,
  input: unknown,
  prepareRead: (
    provider: ReturnType<typeof requireSeoProvider>,
    tx: DbTx,
    actor: Scope,
    binding: { connectionId: string; propertyId: string },
  ) => Promise<SeoPreparedRead<T>>,
  cacheEnabled = true,
) {
  const provider = requireSeoProvider(providerId);
  async function prepare(actor: Scope) {
    return scoped(actor.workspaceId, actor.projectId, async (tx) => {
      await requireSeoAccess(tx, actor, SEO_READ);
      const binding = await requireBoundProperty(
        tx,
        actor,
        websiteId,
        providerId,
      );
      const read = await prepareRead(provider, tx, actor, binding);
      return { binding, read };
    });
  }
  const current = await requireCurrentActor(scope);
  const before = await prepare(current);
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        websiteId,
        providerId,
        before.binding,
        before.read.cacheKey,
        kind,
        input,
      ]),
    )
    .digest("hex");
  // Providers without a credential-sensitive cache identity are never cached.
  const cached =
    cacheEnabled && before.read.cacheKey ? reportCache.get(key) : undefined;
  const hit = cached && cached.expiresAt > Date.now() ? cached : undefined;
  if (!hit) {
    const rules: RateRule[] = [
      { key: `seo:project:${scope.workspaceId}:${scope.projectId}`, max: 60 },
      {
        key: `seo:property:${kind}:${providerId}:${before.binding.propertyId}`,
        max: kind === "inspection" ? 20 : 60,
      },
    ];
    if (kind === "inspection")
      rules.push({
        key: `seo:inspection-day:${providerId}:${before.binding.propertyId}`,
        max: 1900,
        windowMs: 86_400_000,
      });
    if (!reportLimiter.take(rules).allowed)
      throw new DomainError("SEO_PROVIDER_RATE_LIMITED", 429);
  }
  const value = hit ? (structuredClone(hit.value) as T) : await before.read();
  const fetchedAt = hit?.fetchedAt ?? new Date().toISOString();
  const after = await prepare(await requireCurrentActor(scope));
  if (
    after.binding.bindingId !== before.binding.bindingId ||
    after.binding.connectionId !== before.binding.connectionId ||
    after.binding.propertyId !== before.binding.propertyId ||
    after.read.cacheKey !== before.read.cacheKey
  )
    throw new DomainError("SEO_PROPERTY_CHANGED", 409);
  if (
    cacheEnabled &&
    !hit &&
    before.read.cacheKey &&
    Buffer.byteLength(JSON.stringify(value)) <= 512 * 1024
  ) {
    for (const [entryKey, entry] of reportCache) {
      if (entry.expiresAt <= Date.now()) reportCache.delete(entryKey);
    }
    if (reportCache.size >= REPORT_CACHE_ENTRIES)
      reportCache.delete(reportCache.keys().next().value!);
    reportCache.set(key, {
      value: structuredClone(value),
      fetchedAt,
      expiresAt: Date.now() + REPORT_CACHE_MS,
    });
  }
  return {
    provider: providerId,
    websiteId,
    propertyId: before.binding.propertyId,
    authorizationFingerprint: reportAuthorizationFingerprint(
      scope,
      websiteId,
      providerId,
      before.binding,
      before.read.cacheKey,
    ),
    fetchedAt,
    cached: Boolean(hit),
    ...value,
  };
}

export type SeoReportPerformanceInput = Omit<
  SeoPerformanceInput,
  "connectionId" | "externalId" | "dimension"
> & {
  provider?: string;
  dimension?: SeoDimension | null;
};

export async function readSeoPerformance(
  scope: Scope,
  websiteId: string,
  input: SeoReportPerformanceInput,
  cacheEnabled = true,
) {
  const { provider = "google-search-console", dimension, ...query } = input;
  const report = await readBoundReport(
    scope,
    websiteId,
    provider,
    "performance",
    input,
    (adapter, tx, actor, binding) =>
      adapter.preparePerformance(tx, actor, {
        ...query,
        connectionId: binding.connectionId,
        externalId: binding.propertyId,
        ...(dimension ? { dimension } : {}),
      }),
    cacheEnabled,
  );
  return {
    ...report,
    startDate: input.startDate,
    endDate: input.endDate,
    dimension: dimension ?? null,
  };
}

export async function readSeoSitemaps(
  scope: Scope,
  websiteId: string,
  provider = "google-search-console",
) {
  return readBoundReport(
    scope,
    websiteId,
    provider,
    "sitemaps",
    {},
    async (adapter, tx, actor, binding) => {
      if (!adapter.prepareSitemaps)
        throw new DomainError("SEO_PROVIDER_SITEMAPS_UNSUPPORTED", 409);
      return adapter.prepareSitemaps(tx, actor, {
        connectionId: binding.connectionId,
        externalId: binding.propertyId,
      });
    },
  );
}

export async function readSeoIndexing(
  scope: Scope,
  websiteId: string,
  url: string,
  provider = "google-search-console",
) {
  return readBoundReport(
    scope,
    websiteId,
    provider,
    "inspection",
    { url },
    async (adapter, tx, actor, binding) => {
      if (!adapter.prepareInspection)
        throw new DomainError("SEO_PROVIDER_INSPECTION_UNSUPPORTED", 409);
      return adapter.prepareInspection(tx, actor, {
        connectionId: binding.connectionId,
        externalId: binding.propertyId,
        url,
      });
    },
  );
}

/** Internal authorization identity; report adapters must never serialize it. */
function reportAuthorizationFingerprint(
  scope: Scope,
  websiteId: string,
  provider: string,
  binding: { connectionId: string; propertyId: string; bindingId: string },
  credentialIdentity: string | undefined,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        websiteId,
        provider,
        binding.connectionId,
        binding.propertyId,
        binding.bindingId,
        credentialIdentity,
      ]),
    )
    .digest("hex");
}

/** Final release guard for aggregates assembled across multiple provider reads. No HTTP is executed. */
export async function assertSeoReportAccess(
  scope: Scope,
  websiteId: string,
  providerId: string,
  expectedFingerprint?: string,
  includeLocalSync = false,
) {
  const current = await requireCurrentActor(scope);
  const provider = requireSeoProvider(providerId);
  return scoped(current.workspaceId, current.projectId, async (tx) => {
    await requireSeoAccess(tx, current, SEO_READ);
    const binding = await requireBoundProperty(
      tx,
      current,
      websiteId,
      providerId,
    );
    const prepared = await provider.preparePerformance(tx, current, {
      connectionId: binding.connectionId,
      externalId: binding.propertyId,
      startDate: "2000-01-01",
      endDate: "2000-01-01",
      dimension: "date",
      limit: 1,
    });
    if (
      expectedFingerprint &&
      reportAuthorizationFingerprint(
        current,
        websiteId,
        providerId,
        binding,
        prepared.cacheKey,
      ) !== expectedFingerprint
    )
      throw new DomainError("SEO_PROPERTY_CHANGED", 409);
    return includeLocalSync
      ? latestSuccessfulSeoSync(tx, {
          ...project(current),
          websiteId,
          provider: providerId,
          bindingId: binding.bindingId,
        })
      : null;
  });
}
