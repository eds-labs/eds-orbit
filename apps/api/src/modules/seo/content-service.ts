import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { hash, DomainError } from "../../shared.ts";
import { readSeoContentFacts } from "./content-mapping.ts";
import { seoProviderId } from "./contract.ts";
import {
  assertStoredSeoAccess,
  currentSeoActor,
  DEFAULT_SEO_PROVIDER,
  seoIdentity,
  shiftSeoDay,
  DAY_MS,
} from "./intelligence-store.ts";
import { resolveSeoPeriods, seoReportInput } from "./report-contract.ts";
import { readSeoReport } from "./report-service.ts";

export { matchingSeoCmsSite, readSeoContentFacts } from "./content-mapping.ts";

export const seoContentPerformanceInput = z.strictObject({
  websiteId: z.uuid(),
  provider: seoProviderId.default(DEFAULT_SEO_PROVIDER),
  entryId: z.uuid(),
  includeKeywords: z.boolean().default(false),
  compareRevision: z.boolean().default(true),
  preset: z.union([z.literal(7), z.literal(28), z.literal(90)]).default(28),
});

const pacificDay = (value: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));

/** Equal windows around the observed publication, dropping each partial publication day. */
export function seoPublicationComparison(
  published: {
    lastPublishedAt: string | null;
    previousPublishedAt: string | null;
    previousUrl: string | null;
    url: string;
  },
  through: string,
  maxDays: number,
) {
  const { lastPublishedAt, previousPublishedAt, previousUrl, url } = published;
  if (
    !lastPublishedAt ||
    !previousPublishedAt ||
    previousUrl !== url ||
    !Number.isFinite(Date.parse(lastPublishedAt)) ||
    !Number.isFinite(Date.parse(previousPublishedAt))
  )
    return null;
  const changedDay = pacificDay(lastPublishedAt);
  const previousDay = pacificDay(previousPublishedAt);
  const availableBefore =
    (Date.parse(changedDay) - Date.parse(previousDay)) / DAY_MS - 1;
  const availableAfter =
    (Date.parse(through) - Date.parse(changedDay)) / DAY_MS;
  const span = Math.min(availableBefore, availableAfter, maxDays);
  if (!Number.isFinite(span) || span < 7) return null;
  return {
    startDate: shiftSeoDay(changedDay, 1),
    endDate: shiftSeoDay(changedDay, span),
    compareStartDate: shiftSeoDay(changedDay, -span),
    compareEndDate: shiftSeoDay(changedDay, -1),
  };
}

export async function readSeoContentPerformance(
  scope: Scope,
  raw: z.input<typeof seoContentPerformanceInput>,
) {
  const input = seoContentPerformanceInput.parse(raw);
  const prepare = (actor: Scope) =>
    scoped(actor.workspaceId, actor.projectId, async (tx) => {
      const target = await seoIdentity(
        tx,
        actor,
        input.websiteId,
        input.provider,
      );
      const [entry] = await readSeoContentFacts(tx, actor, target.site.url, {
        entryId: input.entryId,
        cmsSiteId: target.settings.cmsSiteId,
        limit: 1,
      });
      if (!entry) throw new DomainError("SEO_CONTENT_NOT_AVAILABLE", 404);
      return {
        identity: target.identity,
        entry,
        keywordsEnabled: target.settings.keywordRetentionDays > 0,
      };
    });
  const initial = await prepare(await currentSeoActor(scope));
  const provider = {
    websiteId: input.websiteId,
    provider: input.provider,
    page: initial.entry.url,
  };
  const basic = { ...provider, preset: input.preset };
  const periods = resolveSeoPeriods(seoReportInput.parse(basic));
  const revisionRange = input.compareRevision
    ? seoPublicationComparison(
        initial.entry,
        periods.period.endDate,
        input.preset,
      )
    : null;
  const [performance, keywords, indexing] = await Promise.all([
    readSeoReport(scope, "search_performance", {
      ...basic,
      ...(revisionRange ?? { comparePrevious: true }),
    }),
    input.includeKeywords && initial.keywordsEnabled
      ? readSeoReport(scope, "keywords", {
          ...basic,
          ...(revisionRange ?? {}),
          limit: 10,
        })
      : null,
    readSeoReport(scope, "indexing", provider),
  ]);
  await assertStoredSeoAccess(scope, initial.identity);
  const final = await prepare(await currentSeoActor(scope));
  if (
    initial.identity.bindingId !== final.identity.bindingId ||
    hash(initial.entry) !== hash(final.entry)
  )
    throw new DomainError("SEO_CONTENT_CHANGED", 409);
  return {
    entry: final.entry,
    performance,
    keywords: final.keywordsEnabled ? keywords : null,
    indexing,
    comparison: revisionRange
      ? "publication_windows_observational"
      : "previous_period_observational",
    warnings: [
      "PUBLICATION_COMPARISON_DOES_NOT_ESTABLISH_CAUSALITY",
      ...(!revisionRange && input.compareRevision
        ? ["REVISION_COMPARISON_NOT_AVAILABLE"]
        : []),
      ...(input.includeKeywords && !final.keywordsEnabled
        ? ["SEO_KEYWORDS_DISABLED_FOR_CONTENT_REPORTS"]
        : []),
    ],
  };
}
