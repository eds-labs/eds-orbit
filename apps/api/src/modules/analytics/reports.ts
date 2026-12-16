import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { data, entity, DomainError } from "../../shared.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { SITE_KIND } from "./service.ts";
import { siteInput } from "./contract.ts";
import { analyticsReportQuery, reportPeriod } from "./report-contract.ts";
import { analyticsReportStore } from "./store.ts";

async function authorizedSite(scope: Scope, id: string) {
  // Preserve any narrowed caller module role before resolving current membership.
  await scoped(scope.workspaceId, scope.projectId, (tx) =>
    requireAnalyticsAccess(tx, scope, ANALYTICS_READ),
  );
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("ANALYTICS_ACCESS_REVOKED", 403);
  return scoped(current.workspaceId, current.projectId, async (tx) => {
    await requireAnalyticsAccess(tx, current, ANALYTICS_READ);
    const row = await entity(tx, current, SITE_KIND, id);
    const state = data(row);
    return {
      id: row.id,
      configVersion: state.configVersion,
      trackingId: state.trackingId,
      ...siteInput.parse(state.config),
    };
  });
}

/** A public tracking ID is never sufficient authority to read analytics. */
export async function readAnalyticsReport(
  scope: Scope,
  id: string,
  input: unknown,
  realtime = false,
) {
  const query = analyticsReportQuery.parse(input);
  const site = await authorizedSite(scope, id);
  const tenant = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    siteId: site.id,
  };
  const store = analyticsReportStore();
  try {
    const remote = await store.getSite(tenant);
    if (!remote) throw new DomainError("ANALYTICS_SITE_NOT_PROVISIONED", 409);
    if (
      remote.id !== site.id ||
      remote.workspaceId !== scope.workspaceId ||
      remote.projectId !== scope.projectId ||
      remote.trackingId !== site.trackingId
    )
      throw new DomainError("ANALYTICS_SITE_BINDING_INVALID", 403);
    if (
      remote.configVersion !== site.configVersion ||
      (remote.timezone ?? "UTC") !== site.timezone
    )
      throw new DomainError("ANALYTICS_CONFIGURATION_PENDING", 409);
    const period = reportPeriod(query, site.timezone);
    const filters = {
      page: query.filterPage,
      source: query.filterSource,
      referrer: query.filterReferrer,
      campaign: query.filterCampaign,
      device: query.filterDevice,
      browser: query.filterBrowser,
      os: query.filterOs,
      event: query.filterEvent,
      country: query.filterCountry,
      region: query.filterRegion,
      searchEngine: query.filterSearchEngine,
      social: query.filterSocial,
    };
    const report = realtime
      ? await store.readRealtime(tenant)
      : await store.readReport(tenant, {
          ...period,
          timezone: site.timezone,
          dimension: query.dimension,
          filters,
          limit: query.limit,
          offset: query.offset,
          ...(query.compare !== "none" ? { comparison: query.compare } : {}),
        });
    // Recheck both membership/module access and desired binding after the external
    // database read. Revoked or changed authority must not release stale facts.
    const after = await authorizedSite(scope, id);
    if (
      after.configVersion !== site.configVersion ||
      after.trackingId !== site.trackingId
    )
      throw new DomainError("ANALYTICS_CONFIGURATION_CHANGED", 409);
    const reasons = [...report.quality.reasons];
    const configurationStale = remote.validUntil.getTime() < Date.now();
    const captureDisabled = !remote.enabled || remote.suspended;
    if (configurationStale) reasons.push("CONFIGURATION_STALE");
    if (captureDisabled) reasons.push("TRACKING_DISABLED");
    return {
      ...report,
      site: { id: site.id, name: site.name, timezone: site.timezone },
      quality: {
        ...report.quality,
        reasons: [...new Set(reasons)],
        status:
          (configurationStale || captureDisabled) &&
          report.quality.status === "observed"
            ? "partial"
            : report.quality.status,
      },
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("ANALYTICS_REPORT_UNAVAILABLE", 503);
  } finally {
    await store.close();
  }
}
