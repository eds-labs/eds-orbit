"use client";
import { createContext, useContext } from "react";
import { Alert, Skeleton } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import { useDashboardWidgetResource } from "@/platform/dashboard/widget-loader";
import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { HomeCard } from "@/platform/ui/home-card";
import { WidgetResource } from "@/platform/ui/widget-resource";
import {
  analyticsDashboardWidgetIds,
  dashboardWidgetFilters,
  getDashboardWidget,
  type DashboardWidgetDefinition,
} from "../../../../../packages/studio/src/dashboard";
import { analyticsPath, type AnalyticsSite, type AnalyticsSites } from "./api";
import {
  defaultPeriod,
  metricNumber,
  reportPath,
  realtimePath,
  validReportRange,
  type AnalyticsReport,
  type Dimension,
  type ReportMetric,
  type ReportSelection,
} from "./report-api";
import {
  conversionDefinitionV2,
  type ConversionReport,
} from "./conversion-api";
import { conversionText } from "./conversion-labels";
import { reportText } from "./report-labels";
import { Quality } from "./report-ui";
import styles from "./reports.module.css";
export const analyticsWidgetIds = analyticsDashboardWidgetIds;
export const AnalyticsDashboardSelection = createContext<{
  site: AnalyticsSite;
  selection: ReportSelection;
} | null>(null);
const metricFor: Record<string, ReportMetric> = {
  "analytics.pageviews": "pageviews",
  "analytics.active": "visitors",
  "analytics.duration": "averageDurationSeconds",
  "analytics.bounce": "bounceRate",
  "analytics.conversions": "conversions",
  "analytics.visitors": "visitors",
};
const dimensionFor: Record<string, Dimension> = {
  "analytics.trend": "date",
  "analytics.pages": "page",
  "analytics.sources": "source",
  "analytics.countries": "country",
  "analytics.devices": "device",
};
function AnalyticsWidget({
  definition,
}: {
  definition: DashboardWidgetDefinition;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const scope = useContext(AnalyticsDashboardSelection);
  const widget = useDashboardWidget();
  if (!widget) return null;
  return (
    <AuthorizedWidget
      definition={definition}
      requestedSiteId={widget.instance.config.siteId ?? scope?.site.id}
      includeTest={scope?.site.trafficClass === "test"}
      projectId={project.id}
      locale={locale}
      href={hrefOf(definition.routeKey)}
    />
  );
}
function AuthorizedWidget({
  definition,
  requestedSiteId,
  includeTest,
  projectId,
  locale,
  href,
}: {
  definition: DashboardWidgetDefinition;
  requestedSiteId?: string;
  includeTest: boolean;
  projectId: string;
  locale: "en" | "de";
  href: string;
}) {
  const sites = useDashboardWidgetResource<AnalyticsSites>(
    analyticsPath(projectId, includeTest ? "/sites?trafficClass=all" : "/sites"),
  );
  const site = requestedSiteId
    ? sites.data?.sites.find((site) => site.id === requestedSiteId)
    : sites.data?.sites[0];
  const t = reportText(locale);
  if (sites.denied) return null;
  if (!site)
    return (
      <HomeCard id={definition.id} title={definition.title[locale]} href={href}>
        {sites.error ? (
          <Alert kind="error">{t.unavailableSite}</Alert>
        ) : sites.data ? (
          <p>{requestedSiteId ? t.unavailableSite : t.noSites}</p>
        ) : (
          <Skeleton />
        )}
      </HomeCard>
    );
  return (
    <SiteWidget
      definition={definition}
      site={site}
      projectId={projectId}
      locale={locale}
      href={href}
    />
  );
}
function SiteWidget({
  definition,
  site,
  projectId,
  locale,
  href,
}: {
  definition: DashboardWidgetDefinition;
  site: AnalyticsSite;
  projectId: string;
  locale: "en" | "de";
  href: string;
}) {
  const widget = useDashboardWidget()!;
  const scope = useContext(AnalyticsDashboardSelection);
  const filters = dashboardWidgetFilters(widget.instance, widget.filters);
  const period = filters.period ?? definition.defaultConfig?.period ?? "28d";
  const days =
    period === "1d" ? 1 : period === "7d" ? 7 : period === "90d" ? 90 : 28;
  const range = defaultPeriod(site.timezone, days);
  const own: ReportSelection = {
    siteId: site.id,
    startDate:
      period === "custom" ? (filters.startDate ?? "") : range.startDate,
    endDate: period === "custom" ? (filters.endDate ?? "") : range.endDate,
    compare: "previous",
    filter: "",
    metricDefinition:
      definition.id === "analytics.conversions"
        ? undefined
        : scope?.selection.metricDefinition,
  };
  const baseSelection =
    scope && widget.instance.config.filterMode !== "own"
      ? { ...own, compare: scope.selection.compare }
      : own;
  // The date API is chronological and paginated. Request the final 14 calendar
  // days for the trend so long custom ranges never display an early truncated slice.
  const trendStart = validReportRange(
    baseSelection.startDate,
    baseSelection.endDate,
  )
    ? new Date(Date.parse(baseSelection.endDate) - 13 * 86400000)
        .toISOString()
        .slice(0, 10)
    : baseSelection.startDate;
  const selection =
    definition.id === "analytics.trend" && trendStart > baseSelection.startDate
      ? { ...baseSelection, startDate: trendStart }
      : baseSelection;
  const t = reportText(locale);
  const realtime = definition.id === "analytics.active";
  const conversionClass =
    definition.id === "analytics.conversions"
      ? filters.metric === "observedMicroConversions"
        ? "micro"
        : filters.metric === "confirmedConversions" ||
            scope?.selection.metricDefinition === "orbit-native-v2"
          ? "macro"
          : undefined
      : undefined;
  if (!realtime && !validReportRange(selection.startDate, selection.endDate))
    return (
      <HomeCard id={definition.id} title={definition.title[locale]} href={href}>
        <p>{t.invalidDates}</p>
      </HomeCard>
    );
  const dimension = dimensionFor[definition.id] ?? "date";
  // Shared parameter order lets identical KPI reads share the same bounded loader request.
  const path = realtime
    ? realtimePath(projectId, selection)
    : conversionClass
      ? `${reportPath(projectId, selection, "campaign", 0, 200).replace("/report?", "/conversions?")}&conversionDefinition=${conversionDefinitionV2}&conversionClass=${conversionClass}`
      : reportPath(projectId, selection, dimension, 0, 200);
  const target = `${href}?${new URLSearchParams({ site: site.id, startDate: selection.startDate, endDate: selection.endDate, compare: selection.compare, ...(selection.metricDefinition && { metricDefinition: selection.metricDefinition }), ...(conversionClass && { conversionDefinition: conversionDefinitionV2, conversionClass }) })}`;
  return (
    <WidgetResource<AnalyticsReport | ConversionReport>
      id={definition.id}
      title={definition.title[locale]}
      href={target}
      path={path}
    >
      {(report) => {
        const metric = metricFor[definition.id];
        const trend = definition.id === "analytics.trend";
        const rows = trend
          ? [...report.rows]
              .sort((a, b) => a.key.localeCompare(b.key))
              .slice(-14)
          : report.rows.slice(0, 5);
        const max = Math.max(1, ...rows.map((row) => row.visitors ?? 0));
        return (
          <>
            <p className="field-hint">
              {site.name}
              {conversionClass &&
                ` · ${conversionText(locale)[conversionClass]}`}
            </p>
            {metric && (
              <>
                <p className={styles.metric}>
                  {metricNumber(report.metrics[metric], metric, locale)}
                </p>
                {report.metrics[metric] == null && (
                  <p className="field-hint">{t.missing}</p>
                )}
              </>
            )}
            {definition.id === "analytics.visitors" && (
              <p>
                {t.sessions}:{" "}
                {metricNumber(report.metrics.sessions, "sessions", locale)}
              </p>
            )}
            {definition.id === "analytics.active" && (
              <p className="field-hint">{t.realtimeHint}</p>
            )}
            {definition.id === "analytics.countries" &&
              (report.quality.reasons.includes("GEOGRAPHY_UNAVAILABLE") ||
                !report.rows.length) && (
                <p className="field-hint">{t.geographyHint}</p>
              )}
            {!metric && rows.length > 0 && (
              <>
                <ul className={styles.rows}>
                  {rows.map((row) => (
                    <li key={row.key}>
                      <span>{row.label}</span>
                      <strong>
                        {metricNumber(
                          trend ? row.visitors : row.pageviews,
                          trend ? "visitors" : "pageviews",
                          locale,
                        )}{" "}
                        {!trend && t.pageviews}
                      </strong>
                      {trend && row.visitors !== null && (
                        <span
                          className={styles.bar}
                          style={{ width: `${(row.visitors / max) * 100}%` }}
                          aria-hidden="true"
                        />
                      )}
                    </li>
                  ))}
                </ul>
                <p className="field-hint">
                  {t.rows}: {rows.length} {t.of} {report.totalRows}
                </p>
              </>
            )}
            {!metric &&
              !rows.length &&
              definition.id !== "analytics.countries" && <p>{t.noRows}</p>}
            {!realtime && (
              <p className="field-hint">
                {selection.startDate} – {selection.endDate}
              </p>
            )}
            {metric && report.comparison && (
              <p className="field-hint">
                {t.comparisonPeriod}:{" "}
                {metricNumber(
                  report.comparison.metrics[metric],
                  metric,
                  locale,
                )}
              </p>
            )}
            <Quality report={report} locale={locale} compact />
          </>
        );
      }}
    </WidgetResource>
  );
}
export const analyticsDashboardContributions = analyticsWidgetIds.map((id) => {
  const definition = getDashboardWidget(id)!;
  return studioWidgetContribution(id, function NativeAnalyticsWidget() {
    return <AnalyticsWidget definition={definition} />;
  });
});
