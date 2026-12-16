import { z } from "zod";
import { DomainError, hash } from "../../shared.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ImportedHistoryRow } from "../../../../../packages/analytics-store/src/import-contract.ts";
import { authorizedImportBinding } from "./imports.ts";
import {
  withAuthorizedAnalyticsStore,
  analyticsConfigurationQuality,
} from "./reports.ts";
import { comparisonQuery } from "./comparison-contract.ts";
import {
  calculateComparisonDay,
  comparisonGate,
} from "./comparison-calculation.ts";
export async function readAnalyticsComparison(
  scope: Scope,
  siteId: string,
  input: unknown,
) {
  const query = comparisonQuery.parse(input);
  const before = await authorizedImportBinding(scope, siteId, query.importId);
  if (
    query.startDate < before.spec.startDate ||
    query.endDate > before.spec.endDate
  )
    throw new DomainError("COMPARISON_OUTSIDE_IMPORT_RANGE", 400);
  const { result, site } = await withAuthorizedAnalyticsStore(
    scope,
    siteId,
    async (store, tenant, site) => {
      const spec = before.spec;
      if (site.timezone !== spec.timezone)
        throw new DomainError("COMPARISON_TIMEZONE_MISMATCH", 409);
      const history: ImportedHistoryRow[] = [];
      for (const report of ["daily", "conversion"] as const) {
        if (report === "conversion" && !spec.goalMappings.length) continue;
        for (let offset = 0; offset < 5000; offset += 500) {
          const page = await store.readHistory(tenant, {
            connectionId: spec.connectionId,
            externalSiteId: spec.externalSiteId,
            startDate: query.startDate,
            endDate: query.endDate,
            metricDefinition: spec.metricDefinition,
            timezone: spec.timezone,
            segment: "all",
            report,
            limit: 500,
            offset,
          });
          if (page.totalRows > 5000)
            throw new DomainError("COMPARISON_HISTORY_TOO_LARGE", 422);
          history.push(...page.rows);
          if (offset + page.rows.length >= page.totalRows) break;
          if (!page.rows.length)
            throw new DomainError("COMPARISON_HISTORY_CHANGED", 409);
        }
      }
      const dates: string[] = [];
      for (
        let at = Date.parse(query.startDate);
        at <= Date.parse(query.endDate);
        at += 86400000
      )
        dates.push(new Date(at).toISOString().slice(0, 10));
      const remote = await store.getSite(tenant);
      if (!remote) throw new DomainError("ANALYTICS_SITE_NOT_PROVISIONED", 409);
      const days = [];
      for (const date of dates) {
        const report = await store.readConversions(tenant, {
          startDate: date,
          endDate: date,
          timezone: site.timezone,
          dimension: "date",
          limit: 100,
        });
        days.push(
          calculateComparisonDay(
            date,
            analyticsConfigurationQuality(report, remote),
            history,
            spec,
          ),
        );
      }
      return {
        days,
        gate: comparisonGate(days),
        historyFingerprint: hash(
          history.map((r) => [
            r.rowKey,
            r.correctionVersion,
            r.contentHash,
            r.goalMapping,
          ]),
        ),
      };
    },
  );
  const after = await authorizedImportBinding(scope, siteId, query.importId);
  if (after.fingerprint !== before.fingerprint)
    throw new DomainError("COMPARISON_BINDING_CHANGED", 409);
  const { historyFingerprint, ...publicResult } = result;
  const period = {
    startDate: query.startDate,
    endDate: query.endDate,
    timezone: before.spec.timezone,
  };
  const fingerprint = hash([
    before.fingerprint,
    period,
    historyFingerprint,
    result.days,
  ]);
  return {
    site,
    importId: query.importId,
    period,
    source: "orbit-native-vs-matomo" as const,
    metricDefinition: "orbit-provider-comparison-v1" as const,
    ...publicResult,
    fingerprint,
    reasons: [
      "MEASUREMENT_METHODS_DIFFER",
      "OBSERVATION_COVERAGE_UNKNOWN",
      "DAILY_UNIQUES_MUST_NOT_BE_SUMMED",
      "MANUAL_REVIEW_AND_SEPARATE_SWITCH_APPROVAL_REQUIRED",
    ],
  };
}
