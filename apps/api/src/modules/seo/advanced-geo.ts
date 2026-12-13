import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import type { AdvancedProviderPort } from "./advanced-contract.ts";
import {
  geoObservation,
  geoPlatforms,
  geoPricingVersion,
  geoPromptRun,
  geoPromptWrite,
  isGeoMarket,
  type GeoObservation,
  type GeoPromptWrite,
} from "./advanced-geo-contract.ts";
import { requireSeoAccess } from "./gate.ts";
import { DAY_MS, seoSite, seoTenant } from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  executeGeoCapture,
  normalizeGeoText,
  planGeoCapture,
} from "./provider/advanced-geo.ts";
import { dataForSeoDomain, DATAFORSEO } from "./provider/dataforseo.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";

const maxStoredPrompts = 250;
const maxMeasuredRuns = 120;

type PromptRow = Awaited<ReturnType<DbTx["seoGeoPrompt"]["findFirstOrThrow"]>>;
type PromptFilter = {
  limit: number;
  offset: number;
  groupName?: string;
  keywordClusterId?: string;
  query?: string;
  active?: boolean;
};

function screenPrompt(input: GeoPromptWrite) {
  const question = normalizeGeoText(input.question);
  const groupName = normalizeGeoText(input.groupName);
  if (
    question.length < 3 ||
    question.length > 300 ||
    !groupName ||
    groupName.length > 100 ||
    /\p{C}/u.test(input.question + input.groupName) ||
    !isGeoMarket(input.platform, input.country, input.language)
  ) {
    throw new DomainError("SEO_GEO_PROMPT_INVALID", 422);
  }
  const names = new Set<string>();
  const entities = input.entities.map((entity) => {
    const name = normalizeGeoText(entity.name);
    const key = entity.kind + ":" + name.toLocaleLowerCase(input.language);
    if (
      name.length < 2 ||
      name.length > 100 ||
      !/\p{L}|\p{N}/u.test(name) ||
      /\p{C}/u.test(entity.name) ||
      names.has(key)
    )
      throw new DomainError("SEO_GEO_ENTITY_INVALID", 422);
    names.add(key);
    let domain: string | null = null;
    if (entity.domain) {
      try {
        domain = dataForSeoDomain(entity.domain);
      } catch {
        throw new DomainError("SEO_GEO_ENTITY_DOMAIN_INVALID", 422);
      }
    }
    return { kind: entity.kind, name, domain };
  });
  // Keep the paid acquisition request admissible at the documented base price.
  try {
    planGeoCapture({
      ...input,
      question,
      groupName,
      entities,
      promptId: "",
      websiteUrl: "",
    });
  } catch {
    throw new DomainError("SEO_GEO_PROMPT_INVALID", 422);
  }
  return {
    ...input,
    question,
    groupName,
    keywordClusterId: input.keywordClusterId ?? null,
    entities,
  };
}

function publicPrompt(row: PromptRow) {
  const { id, createdAt, updatedAt } = row;
  const data = geoPromptWrite.parse({
    question: row.question,
    groupName: row.groupName,
    keywordClusterId: row.keywordClusterId,
    platform: row.platform,
    country: row.country,
    language: row.language,
    entities: row.entities,
    active: row.active,
  });
  return {
    id,
    ...data,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

async function storedPrompt(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const row = await tx.seoGeoPrompt.findFirst({
    where: { ...seoTenant(scope), websiteId, id },
  });
  if (!row) throw new DomainError("SEO_GEO_PROMPT_NOT_FOUND", 404);
  return row;
}

export async function listGeoPlatforms(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "advanced");
  await seoSite(tx, scope, websiteId);
  return { platforms: geoPlatforms };
}

export async function listGeoPrompts(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  filters: PromptFilter,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "advanced");
  await seoSite(tx, scope, websiteId);
  const search = filters.query ? normalizeGeoText(filters.query) : null;
  const where = {
    ...seoTenant(scope),
    websiteId,
    active: filters.active,
    keywordClusterId: filters.keywordClusterId,
    groupName: filters.groupName
      ? normalizeGeoText(filters.groupName)
      : undefined,
    ...(search
      ? {
          OR: [
            { question: { contains: search, mode: "insensitive" as const } },
            { groupName: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const total = await tx.seoGeoPrompt.count({ where });
  const rows = await tx.seoGeoPrompt.findMany({
    where,
    orderBy: [{ groupName: "asc" }, { id: "asc" }],
    skip: filters.offset,
    take: filters.limit,
  });
  return { items: rows.map(publicPrompt), total };
}

export async function prepareGeoPromptWrite(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  value: GeoPromptWrite,
  id?: string,
  expectedUpdatedAt?: string,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "advanced");
  await seoSite(tx, scope, websiteId);
  const data = screenPrompt(geoPromptWrite.parse(value));
  const tenant = { ...seoTenant(scope), websiteId };
  const current = id ? await storedPrompt(tx, scope, websiteId, id) : null;
  if (
    expectedUpdatedAt &&
    current?.updatedAt.toISOString() !== expectedUpdatedAt
  )
    throw new DomainError("SEO_GEO_PROMPT_CHANGED", 409);
  if (
    data.keywordClusterId &&
    !(await tx.seoKeywordCluster.findFirst({
      where: { ...tenant, id: data.keywordClusterId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_CLUSTER_NOT_FOUND", 404);
  if (
    !id &&
    (await tx.seoGeoPrompt.count({ where: tenant })) >= maxStoredPrompts
  ) {
    throw new DomainError("SEO_GEO_PROMPT_LIMIT", 409);
  }
  return { tenant, data, current };
}

export async function saveGeoPrompt(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  value: GeoPromptWrite,
  id?: string,
  expectedUpdatedAt?: string,
) {
  const { tenant, data, current } = await prepareGeoPromptWrite(
    tx,
    scope,
    websiteId,
    value,
    id,
    expectedUpdatedAt,
  );
  const row = current
    ? await tx.seoGeoPrompt.update({
        where: {
          workspaceId_projectId_websiteId_id: { ...tenant, id: current.id },
        },
        data,
      })
    : await tx.seoGeoPrompt.create({
        data: { ...tenant, ...data, ownerId: scope.userId },
      });
  await audit(
    tx,
    scope,
    current ? "seo.geo_prompt_updated" : "seo.geo_prompt_created",
    row.id,
    {
      websiteId,
      platform: row.platform,
      active: row.active,
      entityCount: data.entities.length,
    },
  );
  return publicPrompt(row);
}

export const advancedGeoProvider: AdvancedProviderPort = {
  capability: "aiSearchVisibility",
  pricingVersion: geoPricingVersion,
  async prepare(tx, scope, websiteId, raw) {
    await requireSeoAccess(tx, scope, SEO_MANAGE, "advanced");
    const { promptId } = geoPromptRun.parse(raw);
    const site = await seoSite(tx, scope, websiteId);
    const row = await storedPrompt(tx, scope, websiteId, promptId);
    if (!row.active) throw new DomainError("SEO_GEO_PROMPT_INACTIVE", 409);
    const prompt = publicPrompt(row);
    const input = {
      ...prompt,
      promptId,
      websiteUrl: site.url,
      entities: prompt.entities.map((entity) => ({
        ...entity,
        domain: entity.domain ?? null,
      })),
    };
    const plan = planGeoCapture(input);
    return {
      normalized: {
        ...input,
        locationCode: plan.locationCode,
        endpoint: plan.endpoint,
        payload: plan.payload as Record<string, string | number | boolean>,
      },
      estimateMicros: plan.estimateMicros,
      execute: (credentials, researchId) =>
        executeGeoCapture(input, plan, credentials, researchId),
    };
  },
};

type GeoSummary = {
  comparisonKey: string;
  model: string | null;
  platform: GeoObservation["platform"];
  country: GeoObservation["country"];
  language: GeoObservation["language"];
  question: string;
  sampleCount: number;
  withGeneratedAnswer: number;
  brandMentionedSamples: number;
  productMentionedSamples: number;
  competitorMentionedSamples: number;
  ownCitedSamples: number;
  comparablePeriods: number;
  periodStart: string;
  periodEnd: string;
  daily: Array<{
    day: string;
    sampleCount: number;
    withGeneratedAnswer: number;
    brandMentionedSamples: number;
    productMentionedSamples: number;
    competitorMentionedSamples: number;
    ownCitedSamples: number;
  }>;
};

export function summarizeGeoObservations(
  observations: GeoObservation[],
): GeoSummary[] {
  const groups = new Map<string, GeoObservation[]>();
  for (const sample of observations) {
    if (
      sample.sampleCount !== 1 ||
      !["answer", "no_answer"].includes(sample.quality)
    )
      continue;
    const series = groups.get(sample.comparisonKey) ?? [];
    series.push(sample);
    groups.set(sample.comparisonKey, series);
  }
  function totals(items: GeoObservation[]) {
    const mentioned = (kind: "brand" | "product" | "competitor") =>
      items.filter((item) =>
        item.mentions.some(
          (entity) => entity.kind === kind && entity.mentioned === true,
        ),
      ).length;
    return {
      sampleCount: items.length,
      withGeneratedAnswer: items.filter((item) => item.quality === "answer")
        .length,
      brandMentionedSamples: mentioned("brand"),
      productMentionedSamples: mentioned("product"),
      competitorMentionedSamples: mentioned("competitor"),
      ownCitedSamples: items.filter((item) =>
        item.citations.some(
          (citation) => citation.role === "citation" && citation.landingPage,
        ),
      ).length,
    };
  }
  return [...groups.values()]
    .map((series) => {
      series.sort((left, right) =>
        left.observedAt.localeCompare(right.observedAt),
      );
      const first = series.at(0)!;
      const last = series.at(-1)!;
      const days = new Map<string, GeoObservation[]>();
      for (const sample of series) {
        const day = sample.observedAt.slice(0, 10);
        const points = days.get(day) ?? [];
        points.push(sample);
        days.set(day, points);
      }
      return {
        comparisonKey: first.comparisonKey,
        model: first.model,
        platform: first.platform,
        country: first.country,
        language: first.language,
        question: first.question,
        ...totals(series),
        comparablePeriods: days.size,
        periodStart: first.observedAt,
        periodEnd: last.observedAt,
        daily: [...days.entries()].map(([day, items]) => ({
          day,
          ...totals(items),
        })),
      };
    })
    .sort((left, right) => right.periodEnd.localeCompare(left.periodEnd));
}

async function loadGeoHistory(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  promptId: string,
  options: { offset?: number; limit?: number } = {},
  now = new Date(),
) {
  const entitlements = await requireSeoAccess(tx, scope, SEO_READ, "advanced");
  const site = await seoSite(tx, scope, websiteId);
  await storedPrompt(tx, scope, websiteId, promptId);
  const retentionDays = researchEvidenceDays(entitlements);
  const retentionCutoff = new Date(+now - retentionDays * DAY_MS);
  const rows = !retentionDays
    ? []
    : await tx.seoKeywordResearch.findMany({
        where: {
          ...seoTenant(scope),
          websiteId,
          capability: "aiSearchVisibility",
          provider: DATAFORSEO,
          status: "succeeded",
          observedAt: { gte: retentionCutoff, lte: now },
          input: { path: ["promptId"], equals: promptId },
        },
        select: { id: true, observedAt: true, result: true },
        orderBy: [{ observedAt: "desc" }, { id: "desc" }],
        take: maxMeasuredRuns + 1,
      });
  const observations = rows.slice(0, maxMeasuredRuns).flatMap((row) => {
    const result = geoObservation.safeParse(row.result);
    if (
      !row.observedAt ||
      !result.success ||
      result.data.promptId !== promptId ||
      +new Date(result.data.observedAt) !== +row.observedAt
    )
      return [];
    return [{ id: row.id, ...result.data }];
  });
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 20;
  return {
    siteUrl: site.url,
    history: {
      items: observations.slice(offset, offset + limit),
      total: observations.length,
      series: summarizeGeoObservations(observations),
      retentionDays,
      retentionCutoff: retentionCutoff.toISOString(),
      truncated: rows.length > maxMeasuredRuns,
    },
  };
}

export async function readGeoHistory(
  ...args: Parameters<typeof loadGeoHistory>
) {
  return (await loadGeoHistory(...args)).history;
}

export function geoOwnedCitedPages(
  citations: GeoObservation["citations"],
  siteUrl: string,
) {
  const urls = new Set<string>();
  for (const citation of citations) {
    if (citation.role !== "citation" || !citation.landingPage) continue;
    const url = seoPageUrl(citation.url, siteUrl);
    // Encoded separators can change the path after decoding by the origin.
    if (!url || /%(?:2f|5c|25)/i.test(new URL(url).pathname)) continue;
    urls.add(url);
  }
  return [...urls].slice(0, 12);
}

export async function readGeoHistorySummary(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  promptId: string,
  offset: number,
) {
  const { siteUrl, history } = await loadGeoHistory(
    tx,
    scope,
    websiteId,
    promptId,
    { limit: 5, offset },
  );
  return {
    ...history,
    series: history.series.slice(0, 10).map((summary) => ({
      comparisonKey: summary.comparisonKey,
      model: summary.model,
      platform: summary.platform,
      country: summary.country,
      language: summary.language,
      sampleCount: summary.sampleCount,
      withGeneratedAnswer: summary.withGeneratedAnswer,
      brandMentionedSamples: summary.brandMentionedSamples,
      productMentionedSamples: summary.productMentionedSamples,
      competitorMentionedSamples: summary.competitorMentionedSamples,
      ownCitedSamples: summary.ownCitedSamples,
      comparablePeriods: summary.comparablePeriods,
      periodStart: summary.periodStart,
      periodEnd: summary.periodEnd,
      daily: summary.daily,
    })),
    omittedSeries: Math.max(0, history.series.length - 10),
    items: history.items.map((row) => ({
      id: row.id,
      platform: row.platform,
      country: row.country,
      language: row.language,
      device: row.device,
      model: row.model,
      method: row.method,
      provider: row.provider,
      observedAt: row.observedAt,
      sourceUpdatedAt: row.sourceUpdatedAt,
      sampleCount: row.sampleCount,
      quality: row.quality,
      comparisonKey: row.comparisonKey,
      limitations: row.limitations,
      citationCount: row.citations.filter(({ role }) => role === "citation")
        .length,
      ownedCitedPages: geoOwnedCitedPages(row.citations, siteUrl),
      entityMatchCounts: (["brand", "product", "competitor"] as const).map(
        (kind) => {
          const entities = row.mentions.filter(
            (entity) => entity.kind === kind,
          );
          return {
            kind,
            tracked: entities.length,
            mentioned: entities.filter(({ mentioned }) => mentioned === true)
              .length,
            cited: entities.filter(({ cited }) => cited === true).length,
            mentionUnknown: entities.filter(
              ({ mentioned }) => mentioned === null,
            ).length,
            citationUnknown: entities.filter(({ cited }) => cited === null)
              .length,
          };
        },
      ),
    })),
  };
}
