import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { data, entity, DomainError } from "../../shared.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { SITE_KIND } from "./service.ts";
import { siteInput } from "./contract.ts";
import {
  analyticsReportQuery,
  nativeAnalyticsReportQuery,
  reportPeriod,
} from "./report-contract.ts";
import { analyticsReportStore } from "./store.ts";

export async function authorizedSite(scope: Scope, id: string) {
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

/** Every consumer uses the same live checks around the independent database read. */
export async function withAuthorizedAnalyticsStore<T>(
  scope: Scope,
  id: string,
  read: (
    store: ReturnType<typeof analyticsReportStore>,
    tenant: { workspaceId: string; projectId: string; siteId: string },
    site: Awaited<ReturnType<typeof authorizedSite>>,
  ) => Promise<T>,
) {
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
    const result = await read(store, tenant, site);
    const after = await authorizedSite(scope, id);
    if (
      after.configVersion !== site.configVersion ||
      after.trackingId !== site.trackingId
    )
      throw new DomainError("ANALYTICS_CONFIGURATION_CHANGED", 409);
    return {
      result,
      site: { id: site.id, name: site.name, timezone: site.timezone },
      remote,
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("ANALYTICS_REPORT_UNAVAILABLE", 503);
  } finally {
    await store.close();
  }
}

export function analyticsStoreInput(
  query: ReturnType<typeof analyticsReportQuery.parse>,
  timezone: string,
) {
  return {
    ...reportPeriod(query, timezone),
    timezone,
    dimension: query.dimension,
    limit: query.limit,
    offset: query.offset,
    filters: {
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
    },
    ...(query.compare !== "none" ? { comparison: query.compare } : {}),
  };
}

export function analyticsConfigurationQuality<
  T extends {
    quality: { reasons: string[]; status: "empty" | "partial" | "observed" };
  },
>(
  result: T,
  remote: { validUntil: Date; enabled: boolean; suspended?: boolean },
) {
  const stale = remote.validUntil.getTime() < Date.now();
  const disabled = !remote.enabled || remote.suspended;
  return {
    ...result,
    quality: {
      ...result.quality,
      reasons: [
        ...new Set([
          ...result.quality.reasons,
          ...(stale ? ["CONFIGURATION_STALE"] : []),
          ...(disabled ? ["TRACKING_DISABLED"] : []),
        ]),
      ],
      status:
        (stale || disabled) && result.quality.status === "observed"
          ? "partial"
          : result.quality.status,
    },
  };
}

/** A public tracking ID is never sufficient authority to read analytics. */
export async function readAnalyticsReport(
  scope: Scope,
  id: string,
  input: unknown,
  realtime = false,
) {
  const query = nativeAnalyticsReportQuery.parse(input);
  const { result, site, remote } = await withAuthorizedAnalyticsStore(
    scope,
    id,
    (store, tenant, site) =>
      realtime
        ? store.readRealtime(tenant, query.metricDefinition)
        : store.readReport(tenant, {
            ...analyticsStoreInput(query, site.timezone),
            ...(query.metricDefinition && {
              metricDefinition: query.metricDefinition,
            }),
          }),
  );
  return { ...analyticsConfigurationQuality(result, remote), site };
}
