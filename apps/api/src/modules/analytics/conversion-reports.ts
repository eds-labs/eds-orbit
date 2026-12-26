import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { conversionFilters } from "../../../../../packages/analytics-store/src/conversion-report-v2.ts";
import { analyticsReportQuery } from "./report-contract.ts";
import {
  withAuthorizedAnalyticsStore,
  analyticsStoreInput,
  analyticsConfigurationQuality,
} from "./reports.ts";
export const conversionReportQuery = analyticsReportQuery
  .safeExtend({
    goalId: z.uuid().optional(),
    goalRevision: z.coerce.number().int().positive().optional(),
    ...conversionFilters,
  })
  .superRefine((query, context) => {
    if (
      !query.conversionDefinition &&
      (query.conversionClass || query.conversionSource || query.outcomeKind)
    )
      context.addIssue({
        code: "custom",
        message: "CONVERSION_DEFINITION_REQUIRED",
      });
  });
export const funnelReportQuery = analyticsReportQuery.safeExtend({
  funnelId: z.uuid().optional(),
});
export async function readAnalyticsConversions(
  scope: Scope,
  id: string,
  input: unknown,
) {
  const {
    goalId,
    goalRevision,
    conversionDefinition,
    conversionClass,
    conversionSource,
    outcomeKind,
    ...query
  } = conversionReportQuery.parse(input);
  const { result, site, remote } = await withAuthorizedAnalyticsStore(
    scope,
    id,
    (store, tenant, site) =>
      store.readConversions(tenant, {
        ...analyticsStoreInput(query, site.timezone),
        goalId,
        goalRevision,
        ...(conversionDefinition && {
          conversionDefinition,
          conversionClass,
          conversionSource,
          outcomeKind,
        }),
      }),
  );
  return { ...analyticsConfigurationQuality(result, remote), site };
}
export async function readAnalyticsFunnels(
  scope: Scope,
  id: string,
  input: unknown,
) {
  const { funnelId, ...query } = funnelReportQuery.parse(input);
  const { result, site, remote } = await withAuthorizedAnalyticsStore(
    scope,
    id,
    (store, tenant, site) =>
      store.readFunnels(tenant, {
        ...analyticsStoreInput(query, site.timezone),
        funnelId,
      }),
  );
  return { ...analyticsConfigurationQuality(result, remote), site };
}
export async function readAnalyticsGoals(scope: Scope, id: string) {
  const { result, site, remote } = await withAuthorizedAnalyticsStore(
    scope,
    id,
    (store, tenant) => store.readGoals(tenant),
  );
  return {
    ...analyticsConfigurationQuality(
      {
        ...result,
        dataThrough: null,
        quality: {
          status: "observed" as const,
          reasons: ["CONFIGURATION_CATALOG"],
          configurationVersion: remote.configVersion,
          configurationValidUntil: remote.validUntil.toISOString(),
        },
      },
      remote,
    ),
    site,
  };
}
