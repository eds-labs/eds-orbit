import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { listRankHistory } from "./competitive-store.ts";
import {
  auditInventorySnapshot,
  type ContentInventoryItem,
  type ContentPageListQuery,
  type ContentPageSource,
  type InventoryKeyword,
  type ManualContentPageInput,
} from "./competitive-content-contract.ts";
import { readSeoContentFacts } from "./content-mapping.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSettings } from "./intelligence-contract.ts";
import {
  DAY_MS,
  seoSite,
  seoTenant,
  type SeoIdentity,
} from "./intelligence-store.ts";
import {
  prepareSeoPropertyProof,
  verifiedSeoProperty,
  type KeywordVisibilityProof,
} from "./keyword-visibility.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";

const manualLimit = 1_000;
const mappingLimit = 1_000;
const auditLimit = 3;
const pageSchema = z
  .array(
    z.object({
      keys: z.tuple([z.string().max(2048)]),
      clicks: z.number().nonnegative(),
      impressions: z.number().nonnegative(),
      ctr: z.number().min(0).max(1).nullish(),
      position: z.number().min(1).nullish(),
    }),
  )
  .max(100);
const inspectionSchema = z.object({
  verdict: z.string().max(40).optional(),
  indexingState: z.string().max(80).optional(),
  googleCanonical: z.string().max(2048).optional(),
  userCanonical: z.string().max(2048).optional(),
});
const mappingsSchema = z
  .array(
    z.object({
      url: z.string().max(2048),
      role: z.enum(["primary", "secondary"]),
    }),
  )
  .max(20);

export const prepareInventoryEvidence = prepareSeoPropertyProof;

function blank(url: string): ContentInventoryItem {
  return {
    url,
    sources: [],
    canonicalUrl: null,
    redirectUrl: null,
    httpStatus: null,
    language: null,
    hreflang: [],
    indexStatus: null,
    pageType: null,
    title: null,
    description: null,
    headings: [],
    keywords: [],
    internalLinks: [],
    noindex: null,
    observedAt: null,
    lastPublishedAt: null,
    searchConsole: null,
  };
}

function note(
  page: ContentInventoryItem,
  source: ContentPageSource,
  observedAt: string | null,
) {
  if (!page.sources.some((evidence) => evidence.source === source))
    page.sources.push({ source, observedAt });
  if (observedAt && (!page.observedAt || observedAt > page.observedAt))
    page.observedAt = observedAt;
}

function savedPagePeriod(key: string) {
  const [startDate, endDate] = key.split(":");
  return (
    z
      .object({ startDate: z.iso.date(), endDate: z.iso.date() })
      .refine((period) => period.startDate <= period.endDate)
      .safeParse({ startDate, endDate }).data ?? null
  );
}

function byAuditRecency<T>(rows: T[], read: (row: T) => string) {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = read(row);
    if (!byKey.has(key)) byKey.set(key, row);
  }
  return [...byKey.values()];
}

const auditFinding = z.object({
  code: z.string().max(100),
  severity: z.enum(["error", "warning", "info"]),
  url: z.string().max(2048),
  evidence: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()]),
  ),
});

async function savedInventoryEvidence(
  tx: DbTx,
  identity: SeoIdentity,
  retentionDays: number,
) {
  const after = new Date(Date.now() - retentionDays * DAY_MS);
  const scope = { ...identity, fetchedAt: { gte: after } };
  const [audit, performance, inspections, previousAudit] = await Promise.all([
    tx.seoSnapshot.findMany({
      where: { ...scope, kind: "inventory_audit" },
      orderBy: [{ fetchedAt: "desc" }, { key: "desc" }],
      take: auditLimit,
      select: { fetchedAt: true, value: true },
    }),
    tx.seoSnapshot.findMany({
      where: { ...scope, kind: "page" },
      orderBy: [{ key: "desc" }, { fetchedAt: "desc" }],
      take: 2,
      select: { key: true, fetchedAt: true, value: true },
    }),
    tx.seoSnapshot.findMany({
      where: { ...scope, kind: "inspection" },
      orderBy: [{ fetchedAt: "desc" }, { key: "asc" }],
      take: 30,
      select: { key: true, fetchedAt: true, value: true },
    }),
    tx.seoIntelligenceRun.findFirst({
      where: {
        ...identity,
        kind: "audit",
        status: "succeeded",
        finishedAt: { gte: after },
      },
      orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
      select: { id: true, result: true, finishedAt: true },
    }),
  ]);

  const findings =
    z
      .object({ findings: z.array(auditFinding).max(400) })
      .safeParse(previousAudit?.result).data?.findings ?? [];
  const observedAt = previousAudit?.finishedAt?.toISOString();
  return {
    audit: audit.flatMap((row) => {
      const inventory = auditInventorySnapshot.safeParse(row.value);
      return inventory.success
        ? [{ ...inventory.data, observedAt: row.fetchedAt.toISOString() }]
        : [];
    }),
    performance: performance.flatMap((row) => {
      const parsed = pageSchema.safeParse(row.value);
      return parsed.success
        ? [
            {
              rows: parsed.data,
              observedAt: row.fetchedAt.toISOString(),
              period: savedPagePeriod(row.key),
            },
          ]
        : [];
    }),
    inspections: inspections.flatMap((row) => {
      const parsed = inspectionSchema.safeParse(row.value);
      return parsed.success
        ? [
            {
              ...parsed.data,
              url: row.key,
              observedAt: row.fetchedAt.toISOString(),
            },
          ]
        : [];
    }),
    findings:
      previousAudit && observedAt
        ? findings.map((finding) => ({
            ...finding,
            auditRunId: previousAudit.id,
            observedAt,
          }))
        : [],
  };
}

export async function collectContentInventory(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  proof?: KeywordVisibilityProof | null,
  options: { includeCms?: boolean } = {},
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const where = { ...seoTenant(scope), websiteId };
  const settings = seoSettings.parse(site.intelligence?.settings ?? {});
  const sourceProof = await verifiedSeoProperty(tx, scope, websiteId, proof);
  const [manualRows, mappings, cms, saved, rankings] = await Promise.all([
    tx.seoContentPage.findMany({
      where,
      orderBy: { url: "asc" },
      take: manualLimit,
    }),
    tx.seoKeyword.findMany({
      where: { ...where, status: "active", landingPages: { not: [] } },
      orderBy: [{ normalized: "asc" }, { id: "asc" }],
      select: {
        id: true,
        keyword: true,
        language: true,
        country: true,
        clusterId: true,
        landingPages: true,
      },
      take: mappingLimit,
    }),
    options.includeCms === false
      ? []
      : readSeoContentFacts(tx, scope, site.url, {
          cmsSiteId: settings.cmsSiteId,
          limit: 100,
        }),
    sourceProof
      ? savedInventoryEvidence(tx, sourceProof.identity, settings.retentionDays)
      : null,
    listRankHistory(tx, scope, websiteId, { limit: 100, offset: 0 }),
  ]);
  const pages = new Map<string, ContentInventoryItem>();
  const get = (input: string) => {
    const url = seoPageUrl(input, site.url);
    if (!url) return null;
    const existing = pages.get(url);
    if (existing) return existing;
    const page = blank(url);
    pages.set(url, page);
    return page;
  };

  const root = get(site.url);
  if (root) note(root, "registered_website", site.createdAt.toISOString());
  for (const row of manualRows) {
    const target = get(row.url);
    if (!target) continue;
    target.language = row.language;
    target.pageType = row.pageType;
    note(target, "manual", row.updatedAt.toISOString());
  }
  for (const run of saved?.audit ?? []) {
    for (const url of run.sitemapUrls) {
      const page = get(url);
      if (page) note(page, "sitemap", run.observedAt);
    }
    for (const row of run.pages) {
      const page = get(row.url);
      if (!page || page.sources.some(({ source }) => source === "audit"))
        continue;
      note(page, "audit", run.observedAt);
      page.httpStatus = row.httpStatus;
      page.redirectUrl = row.redirectUrl
        ? seoPageUrl(row.redirectUrl, site.url)
        : null;
      page.canonicalUrl = row.canonicalUrl
        ? seoPageUrl(row.canonicalUrl, site.url)
        : null;
      page.language ??= row.language;
      page.pageType ??= row.pageType;
      page.title = row.title;
      page.description = row.description;
      page.headings = row.headings;
      page.hreflang = row.hreflang.map(({ language, url }) => ({
        language,
        url: url ? seoPageUrl(url, site.url) : null,
      }));
      page.internalLinks = row.internalLinks.filter(
        (url) => seoPageUrl(url, site.url) !== null,
      );
      page.noindex = row.noindex;
      if (row.noindex) page.indexStatus = "crawl_noindex";
      if (page.redirectUrl) get(page.redirectUrl);
    }
  }
  for (const item of saved?.findings ?? []) {
    const page = get(item.url);
    if (
      page &&
      item.code !== "ROBOTS_MISSING" &&
      item.code !== "SITEMAP_XML_INVALID"
    )
      note(page, "audit", item.observedAt);
  }
  for (const snapshot of saved?.performance ?? []) {
    for (const row of snapshot.rows) {
      const page = get(row.keys[0]);
      if (!page || page.searchConsole) continue;
      note(page, "search_console", snapshot.observedAt);
      page.searchConsole = {
        averagePosition: row.position ?? null,
        ctr: row.ctr ?? null,
        clicks: row.clicks,
        impressions: row.impressions,
        observedAt: snapshot.observedAt,
        period: snapshot.period,
      };
    }
  }
  for (const row of byAuditRecency(
    saved?.inspections ?? [],
    ({ url }) => url,
  )) {
    const page = get(row.url);
    if (!page) continue;
    note(page, "search_console", row.observedAt);
    page.indexStatus = row.indexingState ?? row.verdict ?? page.indexStatus;
    page.canonicalUrl ??= row.userCanonical
      ? seoPageUrl(row.userCanonical, site.url)
      : null;
  }
  for (const entry of cms) {
    const page = get(entry.url);
    if (!page) continue;
    note(page, "cms", entry.lastPublishedAt);
    page.title ??= entry.metaTitle ?? entry.title;
    page.description ??= entry.metaDescription;
    page.language ??= entry.locale;
    page.lastPublishedAt = entry.lastPublishedAt;
  }
  for (const { landingPages, ...keyword } of mappings) {
    for (const mapping of mappingsSchema.safeParse(landingPages).data ?? []) {
      const page = get(mapping.url);
      if (page && page.keywords.length < 50) {
        note(page, "keyword_mapping", null);
        const item: InventoryKeyword = { ...keyword, role: mapping.role };
        if (
          !page.keywords.some(
            ({ id, role }) => id === item.id && role === item.role,
          )
        )
          page.keywords.push(item);
      }
    }
  }
  for (const ranking of rankings.items) {
    const page = ranking.url ? get(ranking.url) : null;
    if (page) note(page, "rank_tracking", ranking.observedAt.toISOString());
  }
  return {
    site,
    settings,
    items: [...pages.values()].sort((a, b) => a.url.localeCompare(b.url)),
    coverage: {
      propertyAuthorized: Boolean(sourceProof),
      auditRuns: saved?.audit.length ?? 0,
      sitemapObserved:
        saved?.audit.some((run) => run.sitemapUrls.length) ?? false,
      searchConsole: Boolean(
        saved?.performance.length || saved?.inspections.length,
      ),
      cmsPages: cms.length,
      manualPages: manualRows.length,
      partial:
        manualRows.length >= manualLimit ||
        mappings.length >= mappingLimit ||
        cms.length >= 100 ||
        rankings.total > rankings.items.length ||
        Boolean(saved?.audit.some((run) => run.truncated)),
    },
    findings: saved?.findings ?? [],
    snapshots: saved?.performance ?? [],
    cms,
    inspections: saved?.inspections ?? [],
    rankObservations: rankings.items,
  };
}

export async function listContentInventory(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: ContentPageListQuery,
  proof?: KeywordVisibilityProof | null,
  options: { includeCms?: boolean } = {},
) {
  const { items, coverage } = await collectContentInventory(
    tx,
    scope,
    websiteId,
    proof,
    options,
  );
  const needle = query.query?.toLowerCase();
  const matching = needle
    ? items.filter((row) =>
        [row.url, row.title, row.language, row.pageType].some((value) =>
          value?.toLowerCase().includes(needle),
        ),
      )
    : items;
  return {
    items: matching
      .slice(query.offset, query.offset + query.limit)
      .map((page) => ({
        ...page,
        keywords: page.keywords.slice(0, 12),
        internalLinks: page.internalLinks.slice(0, 12),
        hreflang: page.hreflang.slice(0, 8),
        headings: page.headings.slice(0, 8),
      })),
    total: matching.length,
    coverage,
  };
}

export async function getContentInventoryPage(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  url: string,
  proof?: KeywordVisibilityProof | null,
  options: { includeCms?: boolean } = {},
) {
  const { items, coverage, site } = await collectContentInventory(
    tx,
    scope,
    websiteId,
    proof,
    options,
  );
  const normalized = seoPageUrl(url, site.url);
  const item = normalized && items.find((row) => row.url === normalized);
  if (!item) throw new DomainError("SEO_CONTENT_PAGE_NOT_FOUND", 404);
  const history = await listRankHistory(tx, scope, websiteId, {
    limit: 30,
    offset: 0,
    url: item.url,
  });
  return { item, history, coverage };
}

export async function saveManualContentPage(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: ManualContentPageInput,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const url = seoPageUrl(input.url, site.url);
  if (!url) throw new DomainError("SEO_CONTENT_PAGE_OUTSIDE_SITE", 400);
  const where = { ...seoTenant(scope), websiteId, url };
  let changed = false;
  if (input.present) {
    const existing = await tx.seoContentPage.findUnique({
      where: { workspaceId_projectId_websiteId_url: where },
    });
    const data = {
      language:
        input.language === undefined
          ? (existing?.language ?? null)
          : input.language,
      pageType:
        input.pageType === undefined
          ? (existing?.pageType ?? null)
          : input.pageType,
    };
    if (!existing) {
      if (
        (await tx.seoContentPage.count({
          where: { ...seoTenant(scope), websiteId },
        })) >= manualLimit
      )
        throw new DomainError("SEO_CONTENT_MANUAL_LIMIT", 409);
      await tx.seoContentPage.create({ data: { ...where, ...data } });
      changed = true;
    } else if (
      existing.language !== data.language ||
      existing.pageType !== data.pageType
    ) {
      await tx.seoContentPage.update({
        where: { workspaceId_projectId_websiteId_url: where },
        data,
      });
      changed = true;
    }
  } else {
    const removed = await tx.seoContentPage.deleteMany({ where });
    changed = removed.count > 0;
  }
  if (changed)
    await audit(tx, scope, "seo.inventory_manual_page_updated", websiteId, {
      urlDigest: hash(url),
      present: input.present,
    });
  return { url, present: input.present };
}
