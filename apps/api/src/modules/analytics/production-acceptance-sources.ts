import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  readAnalyticsConversions,
  readAnalyticsGoals,
} from "./conversion-reports.ts";
import { readAnalyticsDataQuality } from "./data-quality.ts";
import { readProviderComparison } from "./provider-comparison.ts";
import { listSavedMatomoDatasets } from "./saved-matomo.ts";
import {
  pilotMetricDefinition,
  type ProductionPilot,
} from "./production-acceptance-contract.ts";

export {
  listSavedMatomoDatasets,
  readAnalyticsConversions,
  readAnalyticsGoals,
  readAnalyticsDataQuality,
};

export function readPilotComparisons(
  scope: Scope,
  siteId: string,
  pilot: ProductionPilot,
  endDate: string,
) {
  const segments = ["all", "organic_search"] as const;
  return Promise.all(
    segments.map((segment) =>
      readProviderComparison(scope, siteId, {
        startDate: pilot.startDate,
        endDate,
        metricDefinition: pilotMetricDefinition,
        ...pilot.dataset,
        segment,
      }),
    ),
  );
}
