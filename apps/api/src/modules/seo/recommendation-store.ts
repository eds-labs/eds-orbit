import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { canReadSeoCmsRecommendation } from "./content-mapping.ts";
import { DAY_MS, seoIdentity, type SeoIdentity } from "./intelligence-store.ts";
import { requireSeoProvider } from "./providers.ts";
import {
  runSeoRecommendationRules,
  seoRecommendationStatuses,
  type SeoRecommendationAnalysis,
} from "./recommendation-rules.ts";

const SEO_MAX_RECOMMENDATIONS_PER_ANALYSIS = 500;
type SeoRecommendationStatus = (typeof seoRecommendationStatuses)[number];

export function shouldReopenSeoRecommendation(
  existing: {
    status: string;
    endDate: string;
    lastDetectedAt: Date;
    statusChangedAt: Date | null;
    evidence: unknown;
  },
  detected: { endDate: string; source?: string; evidence: unknown },
  observedAt: Date,
) {
  if (
    existing.status !== "resolved" ||
    observedAt <= existing.lastDetectedAt ||
    (existing.statusChangedAt && observedAt <= existing.statusChangedAt)
  )
    return false;
  const evidenceChanged = hash(detected.evidence) !== hash(existing.evidence);
  if (detected.source === "cms") return evidenceChanged;
  if (
    detected.source === "crawl" ||
    detected.source === "google_sitemaps" ||
    detected.source === "google_url_inspection"
  ) {
    const evidence = detected.evidence;
    const sourceObservedAt =
      evidence &&
      typeof evidence === "object" &&
      "sourceObservedAt" in evidence &&
      typeof evidence.sourceObservedAt === "string"
        ? Date.parse(evidence.sourceObservedAt)
        : NaN;
    return Number.isFinite(sourceObservedAt)
      ? sourceObservedAt >
          +(existing.statusChangedAt ?? existing.lastDetectedAt)
      : evidenceChanged;
  }
  return detected.endDate > existing.endDate || evidenceChanged;
}

/** Run under Orbit's project transaction so refresh and status decisions serialize. */
export async function persistSeoRecommendations(
  tx: DbTx,
  scope: Scope,
  identity: SeoIdentity,
  input: SeoRecommendationAnalysis,
  observedAt = new Date(),
) {
  const {
    identity: current,
    settings,
    site,
  } = await seoIdentity(tx, scope, identity.websiteId, identity.provider, true);
  if (current.bindingId !== identity.bindingId)
    throw new DomainError("SEO_PROPERTY_CHANGED", 409);
  const generated = runSeoRecommendationRules({
    ...input,
    websiteUrl: site.url,
    persistKeywords: input.persistKeywords && settings.keywordRetentionDays > 0,
    thresholds: settings.thresholds,
  });
  const drafts = generated.slice(0, SEO_MAX_RECOMMENDATIONS_PER_ANALYSIS);
  if (!drafts.length)
    return { detected: 0, created: 0, reopened: 0, truncated: false };

  const existing = await tx.seoRecommendation.findMany({
    where: { ...current, key: { in: drafts.map((draft) => draft.key) } },
  });
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const creates = [];
  let reopened = 0;
  for (const draft of drafts) {
    const { key, ...fields } = draft;
    const values = {
      ...fields,
      containsKeyword: Boolean(fields.evidence.keyword),
      ...input.period,
      lastDetectedAt: observedAt,
    };
    const row = byKey.get(key);
    if (!row) {
      creates.push({
        ...current,
        key,
        ...values,
        status: "open",
        detectedAt: observedAt,
      });
      continue;
    }
    if (observedAt <= row.lastDetectedAt || input.period.endDate < row.endDate)
      continue;
    const reopen = shouldReopenSeoRecommendation(row, values, observedAt);
    await tx.seoRecommendation.update({
      where: { id: row.id },
      data: {
        ...values,
        ...(reopen ? { status: "open", statusChangedAt: observedAt } : {}),
      },
    });
    if (reopen) {
      reopened++;
      await audit(tx, scope, "seo.recommendation_reopened", row.id, {
        category: fields.category,
      });
    }
  }
  const created = creates.length
    ? (
        await tx.seoRecommendation.createMany({
          data: creates,
          skipDuplicates: true,
        })
      ).count
    : 0;
  await audit(tx, scope, "seo.recommendations_refreshed", identity.websiteId, {
    detected: drafts.length,
    created,
    reopened,
  });
  return {
    detected: drafts.length,
    created,
    reopened,
    truncated: generated.length > drafts.length,
  };
}

export async function changeSeoRecommendationStatus(
  tx: DbTx,
  scope: Scope,
  identity: SeoIdentity,
  id: string,
  status: SeoRecommendationStatus,
) {
  const {
    identity: current,
    site,
    settings,
    binding,
  } = await seoIdentity(tx, scope, identity.websiteId, identity.provider, true);
  if (current.bindingId !== identity.bindingId)
    throw new DomainError("SEO_PROPERTY_CHANGED", 409);
  const previous = await tx.seoRecommendation.findFirst({
    where: {
      ...current,
      id,
      OR: [
        { containsKeyword: false },
        ...(settings.keywordRetentionDays
          ? [
              {
                containsKeyword: true,
                lastDetectedAt: {
                  gte: new Date(
                    Date.now() - settings.keywordRetentionDays * DAY_MS,
                  ),
                },
              },
            ]
          : []),
      ],
    },
    select: {
      id: true,
      status: true,
      statusChangedAt: true,
      source: true,
      evidence: true,
    },
  });
  if (
    !previous ||
    !(await canReadSeoCmsRecommendation(
      tx,
      scope,
      site.url,
      settings.cmsSiteId,
      previous,
    ))
  )
    throw new DomainError("SEO_RECOMMENDATION_NOT_FOUND", 404);
  const verify = await requireSeoProvider(
    identity.provider,
  ).preparePropertyListing(tx, scope, binding.connectionId);
  if (
    !(await verify()).some(
      (property) => property.externalId === binding.propertyId,
    )
  )
    throw new DomainError("SEO_PROPERTY_NOT_AVAILABLE", 404);
  if (previous.status === status)
    return {
      id: previous.id,
      status: previous.status,
      statusChangedAt: previous.statusChangedAt,
    };
  const updated = await tx.seoRecommendation.update({
    where: { id: previous.id },
    data: { status, statusChangedAt: new Date() },
    select: { id: true, status: true, statusChangedAt: true },
  });
  await audit(tx, scope, "seo.recommendation_status_changed", id, {
    previous: previous.status,
    status,
  });
  return updated;
}
