import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { hash, DomainError } from "../../shared.ts";
import type { AdvancedSeoMetric } from "./advanced-contract.ts";
import { backlinkResult } from "./advanced-backlink-contract.ts";
import {
  geoEntity,
  geoObservation,
  type GeoObservation,
} from "./advanced-geo-contract.ts";
import { requireSeoAccess } from "./gate.ts";
import { DAY_MS, seoSite, seoTenant } from "./intelligence-store.ts";
import { SEO_READ } from "./permissions.ts";
import type { SeoPeriod } from "./report-contract.ts";
import { researchEvidenceDays } from "./seo-licensing.ts";
import type { StrategyReading } from "./strategy-evidence.ts";

export async function activeAdvancedPrompt(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) {
  const prompt = await tx.seoGeoPrompt.findFirst({
    where: { ...seoTenant(scope), websiteId, id, active: true },
  });
  if (!prompt) throw new DomainError("SEO_GEO_PROMPT_NOT_FOUND", 404);
  return prompt;
}

export function matchesGeoQuestion(
  prompt: Awaited<ReturnType<typeof activeAdvancedPrompt>>,
  sample: GeoObservation,
) {
  if (
    sample.question !== prompt.question ||
    sample.platform !== prompt.platform ||
    sample.country !== prompt.country ||
    sample.language !== prompt.language
  )
    return false;
  const parse = geoEntity.array().safeParse(prompt.entities);
  if (!parse.success) return false;
  const key = ({
    kind,
    name,
    domain,
  }: {
    kind: string;
    name: string;
    domain?: string | null;
  }) => JSON.stringify([kind, name, domain ?? null]);
  return (
    JSON.stringify(parse.data.map(key).sort()) ===
    JSON.stringify(sample.mentions.map(key).sort())
  );
}

export async function retainedAdvancedRows(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  capabilities: "backlinkIntelligence" | "aiSearchVisibility",
  days: number,
  take: number,
  promptId?: string,
) {
  if (days === 0) return [];
  return tx.seoKeywordResearch.findMany({
    where: {
      ...seoTenant(scope),
      websiteId,
      capability: capabilities,
      status: "succeeded",
      observedAt: { gte: new Date(Date.now() - days * DAY_MS) },
      ...(promptId ? { input: { path: ["promptId"], equals: promptId } } : {}),
    },
    select: { id: true, input: true, result: true, observedAt: true },
    orderBy: [{ observedAt: "desc" }, { id: "desc" }],
    take,
  });
}

export async function readAdvancedStrategyMetric(
  scope: Scope,
  websiteId: string,
  metric: AdvancedSeoMetric,
  period: SeoPeriod,
  geoPromptId?: string | null,
): Promise<StrategyReading | null> {
  const start = Date.parse(period.startDate);
  const end = Date.parse(period.endDate) + DAY_MS;
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const rights = await requireSeoAccess(tx, scope, SEO_READ, "advanced");
    const site = await seoSite(tx, scope, websiteId);
    const days = researchEvidenceDays(rights);
    if (metric === "referring_domains") {
      const hostname = new URL(site.url).hostname.replace(/^www\./, "");
      const rows = await retainedAdvancedRows(
        tx,
        scope,
        websiteId,
        "backlinkIntelligence",
        days,
        20,
      );
      for (const row of rows) {
        const parsed = backlinkResult.safeParse(row.result);
        if (!parsed.success) continue;
        const sample = parsed.data;
        if (
          sample.mode !== "history" ||
          sample.scope !== "domain" ||
          sample.competitor ||
          sample.domain !== hostname
        )
          continue;
        const point = sample.history
          .filter(
            (item) =>
              item.date >= period.startDate &&
              item.date <= period.endDate &&
              item.referringDomains !== null,
          )
          .sort((a, b) => b.date.localeCompare(a.date))[0];
        if (!point) continue;
        return {
          source: "DataForSEO Backlinks History",
          value: point.referringDomains,
          asOf: point.date,
          sourceCapturedAt: row.observedAt?.toISOString(),
          quality:
            point.date === period.endDate && sample.coverage === "complete"
              ? "ready"
              : "limited",
          accessKey: null,
          comparisonKey: hash([metric, hostname, sample.scope, sample.source]),
        };
      }
      return null;
    }
    if (!geoPromptId) return null;
    const prompt = await activeAdvancedPrompt(
      tx,
      scope,
      websiteId,
      geoPromptId,
    );
    const rows = await retainedAdvancedRows(
      tx,
      scope,
      websiteId,
      "aiSearchVisibility",
      days,
      100,
      prompt.id,
    );
    const cohort = rows.flatMap(({ result }) => {
      const sample = geoObservation.safeParse(result);
      const time = sample.success ? Date.parse(sample.data.observedAt) : NaN;
      return sample.success &&
        time >= start &&
        time < end &&
        matchesGeoQuestion(prompt, sample.data)
        ? [sample.data]
        : [];
    });
    const eligible = cohort.flatMap((sample) => {
      const own = sample.mentions.filter(({ kind }) => kind !== "competitor");
      return sample.quality === "answer" &&
        sample.sampleCount &&
        own.some(({ cited }) => cited !== null)
        ? [{ sample, cited: own.some(({ cited }) => cited === true) }]
        : [];
    });
    const first = eligible[0]?.sample;
    if (!first) return null;
    const comparable = eligible.filter(
      ({ sample }) => sample.comparisonKey === first.comparisonKey,
    );
    return {
      source: "DataForSEO observed citations",
      value:
        (100 * comparable.filter(({ cited }) => cited).length) /
        comparable.length,
      asOf: first.observedAt,
      sourceCapturedAt: comparable.map(({ sample }) => sample.observedAt).sort()[0],
      quality:
        comparable.length >= 2 && rows.length < 100 ? "ready" : "limited",
      accessKey: null,
      comparisonKey: hash([metric, geoPromptId, first.comparisonKey]),
      sampleCount: comparable.length,
    };
  });
}
