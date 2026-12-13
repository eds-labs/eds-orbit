import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { collectContentInventory } from "./competitive-content-inventory.ts";
import { DAY_MS, seoTenant } from "./intelligence-store.ts";
import type { KeywordVisibilityProof } from "./keyword-visibility.ts";
import {
  describeSeoRecommendation,
  runSeoRecommendationRules,
  seoPageUrl,
} from "./recommendation-rules.ts";

const capturedLandingPages = (value: unknown, websiteUrl: string) =>
  Array.isArray(value) &&
  value.some(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      "url" in entry &&
      typeof entry.url === "string" &&
      seoPageUrl(entry.url, websiteUrl),
  );
const day = (value: number) => new Date(value).toISOString().slice(0, 10);

export function observedLandingVariations(
  rows: readonly {
    trackingId: string;
    contextKey: string;
    observedAt: Date;
    position: number | null;
    url: string | null;
  }[],
  websiteUrl: string,
  now = Date.now(),
) {
  const compared = new Map<
    string,
    {
      trackingId: string;
      contextKey: string;
      observedAt: string;
      observations: number;
      pages: Map<string, number>;
    }
  >();
  for (const row of rows) {
    const url = row.url ? seoPageUrl(row.url, websiteUrl) : null;
    if (
      !url ||
      !row.position ||
      +row.observedAt < now - 90 * DAY_MS ||
      +row.observedAt > now
    )
      continue;
    const key = JSON.stringify([row.trackingId, row.contextKey]);
    const timestamp = row.observedAt.toISOString();
    const context = compared.get(key) ?? {
      trackingId: row.trackingId,
      contextKey: row.contextKey,
      observedAt: timestamp,
      observations: 0,
      pages: new Map<string, number>(),
    };
    context.observations++;
    if (timestamp > context.observedAt) context.observedAt = timestamp;
    context.pages.set(url, (context.pages.get(url) ?? 0) + 1);
    compared.set(key, context);
  }
  return [...compared.values()].flatMap(({ pages, ...variant }) => {
    const repeated = [...pages.entries()]
      .filter(([, appearances]) => appearances >= 2)
      .sort(([urlA, a], [urlB, b]) => b - a || urlA.localeCompare(urlB));
    return repeated.length >= 2
      ? [
          {
            ...variant,
            pages: repeated.map(([url, appearances]) => ({ url, appearances })),
          },
        ]
      : [];
  });
}

export async function listContentRecommendations(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: { offset: number; limit: number },
  proof?: KeywordVisibilityProof | null,
  options: { includeCms?: boolean } = {},
) {
  const {
    settings,
    site,
    items,
    coverage,
    findings,
    snapshots,
    cms,
    inspections,
    rankObservations,
  } = await collectContentInventory(tx, scope, websiteId, proof, options);
  const now = Date.now();
  const targets = await tx.seoKeyword.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      status: "active",
      stage: { in: ["selected", "tracked"] },
      businessRelevance: { gte: 4 },
    },
    orderBy: [{ businessRelevance: "desc" }, { id: "asc" }],
    select: {
      id: true,
      country: true,
      language: true,
      businessRelevance: true,
      landingPages: true,
      measurements: {
        where: { observedAt: { gte: new Date(now - 400 * DAY_MS) } },
        orderBy: [{ observedAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { searchVolume: true, observedAt: true },
      },
    },
    take: 100,
  });
  const current = snapshots[0];
  const previous = snapshots[1];
  const previousMetrics = new Map(
    previous?.rows.map((row) => [row.keys[0], row]),
  );
  const period = current?.period ?? { startDate: day(now), endDate: day(now) };
  const draft = runSeoRecommendationRules({
    websiteUrl: site.url,
    period,
    comparisonPeriod: current?.period ? previous?.period : undefined,
    thresholds: settings.thresholds,
    pages: current?.rows.map((row) => {
      const earlier = previousMetrics.get(row.keys[0]);
      const metrics = {
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr ?? null,
        position: row.position ?? null,
      };
      return {
        key: row.keys[0],
        ...metrics,
        comparison: earlier
          ? {
              clicks: earlier.clicks,
              impressions: earlier.impressions,
              ctr: earlier.ctr ?? null,
              position: earlier.position ?? null,
            }
          : null,
      };
    }),
    inspections,
    auditFindings: findings,
    content: cms,
    inventory: items.map((item) => ({
      ...item,
      crawled: item.sources.some(({ source }) => source === "audit"),
      mappedKeywordCount: item.keywords.length,
    })),
    inventoryLandingVariations: observedLandingVariations(
      rankObservations,
      site.url,
      now,
    ),
    inventoryKeywordGaps: targets.flatMap((keyword) => {
      if (
        !keyword.businessRelevance ||
        capturedLandingPages(keyword.landingPages, site.url)
      )
        return [];
      const measurement = keyword.measurements[0];
      return [
        {
          id: keyword.id,
          country: keyword.country,
          language: keyword.language,
          businessRelevance: keyword.businessRelevance,
          observedSearchVolume: measurement?.searchVolume ?? null,
          observedAt: measurement?.observedAt.toISOString() ?? null,
        },
      ];
    }),
    persistKeywords: false,
  });
  return {
    items: draft
      .slice(query.offset, query.offset + query.limit)
      .map((item) => ({
        ...item,
        ...describeSeoRecommendation(item),
        id: item.key,
      })),
    total: draft.length,
    coverage,
  };
}
