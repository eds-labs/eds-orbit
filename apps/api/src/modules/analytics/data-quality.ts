import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { analyticsMetricDefinition, reportPeriod } from "./report-contract.ts";
import { withAuthorizedAnalyticsStore } from "./reports.ts";

export const dataQualityQuery = z
  .strictObject({
    startDate: z.iso.date().optional(),
    endDate: z.iso.date().optional(),
    metricDefinition: analyticsMetricDefinition.optional(),
  })
  .refine(({ startDate, endDate }) => {
    if (!startDate || !endDate) return !startDate && !endDate;
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
    return days >= 0 && days < 366;
  }, "ANALYTICS_DATE_RANGE_INVALID");

export async function readAnalyticsDataQuality(
  scope: Scope,
  siteId: string,
  input: unknown,
) {
  const query = dataQualityQuery.parse(input);
  const { site, remote, result } = await withAuthorizedAnalyticsStore(
    scope,
    siteId,
    async (store, tenant, binding) => ({
      ...(await store.readDataQuality(tenant, {
        ...reportPeriod(query, binding.timezone),
        timezone: binding.timezone,
        metricDefinition: query.metricDefinition,
      })),
      trafficClass: binding.trafficClass,
      testKind: binding.testKind,
      measurementSiteId: binding.measurementSiteId,
    }),
  );
  const stale = remote.validUntil.getTime() < Date.now();
  const disabled = !remote.enabled || remote.suspended === true;
  return {
    ...result,
    site,
    configuration: {
      stale,
      disabled,
      validUntil: remote.validUntil.toISOString(),
    },
    quality: {
      ...result.quality,
      status:
        (stale || disabled) && result.quality.status === "observed"
          ? ("partial" as const)
          : result.quality.status,
      reasons: [
        ...new Set([
          ...result.quality.reasons,
          ...(stale ? ["CONFIGURATION_STALE"] : []),
          ...(disabled ? ["TRACKING_DISABLED"] : []),
        ]),
      ],
    },
  };
}
