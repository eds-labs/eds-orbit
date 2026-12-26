"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { attributionText } from "@/platform/analytics/attribution-labels";
import { AppLink } from "@/platform/ui/app-link";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  DashboardSurface,
  StandardDashboardGrid,
} from "@/platform/dashboard/runtime";
import { useResource } from "@/lib/api";
import { analyticsPath, analyticsSiteLabel, measurementSite, type AnalyticsSites } from "./api";
import {
  defaultPeriod,
  dimensions,
  filterNames,
  metricNumber,
  reportPath,
  realtimePath,
  validReportRange,
  type AnalyticsReport,
  type Comparison,
  type Dimension,
  type ReportSelection,
} from "./report-api";
import { reportText } from "./report-labels";
import { MetricsTable, Quality, ReportRows } from "./report-ui";
import { AnalyticsDashboardSelection, analyticsWidgetIds } from "./widgets";
import { conversionDefinitionV2 } from "./conversion-api";
import { ConversionResults } from "./conversion-results";
import styles from "./reports.module.css";

export type ReportView =
  | "dashboard"
  | "realtime"
  | "visitors"
  | "countries"
  | "devices"
  | "pages"
  | "entries"
  | "exits"
  | "events"
  | "search"
  | "referrers"
  | "social"
  | "campaigns"
  | "conversions"
  | "funnels"
  | "reports"
  | "sources";
const viewDimensions: Record<ReportView, Dimension> = {
  dashboard: "date",
  realtime: "page",
  visitors: "date",
  countries: "country",
  devices: "device",
  pages: "page",
  entries: "entry",
  exits: "exit",
  events: "event",
  search: "searchEngine",
  referrers: "referrer",
  social: "social",
  campaigns: "campaign",
  conversions: "campaign",
  funnels: "date",
  reports: "date",
  sources: "source",
};
export function AnalyticsReportPage({ view }: { view: ReportView }) {
  const { project } = useWorkspace();
  return <ReportWorkspace key={`${project.id}:${view}`} view={view} />;
}
function ReportWorkspace({ view }: { view: ReportView }) {
  const { project, locale, refresh: refreshWorkspace } = useWorkspace();
  const { features, hrefOf } = useShell();
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const t = reportText(locale);
  const sites = useResource<AnalyticsSites>(
    analyticsPath(project.id, "/sites?trafficClass=all"),
  );
  const initialDates = defaultPeriod(project.timezone);
  const [selection, setSelection] = useState<ReportSelection>(() => ({
    siteId: search?.get("site") ?? "",
    startDate: search?.get("startDate") ?? initialDates.startDate,
    endDate: search?.get("endDate") ?? initialDates.endDate,
    compare: ["previous", "year", "none"].includes(search?.get("compare") ?? "")
      ? (search!.get("compare") as Comparison)
      : "previous",
    filter: search?.get("filter") ?? "",
    metricDefinition:
      search?.get("metricDefinition") === "orbit-native-v2"
        ? "orbit-native-v2"
        : undefined,
  }));
  const [draft, setDraft] = useState(selection);
  const [dimension, setDimension] = useState<Dimension>(viewDimensions[view]);
  const [offset, setOffset] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const [conversionRefresh, setConversionRefresh] = useState(0);
  const [versionedConversions] = useState(
    search?.get("conversionDefinition") === conversionDefinitionV2,
  );
  const [initialConversionClass] = useState(() => {
    const value = search?.get("conversionClass");
    return value === "micro" || value === "macro" || value === "legacy"
      ? value
      : "";
  });
  // Only an absent selection may default. A denied/unknown explicit site must never silently become another site's data.
  const chosen =
    sites.data?.sites.find((site) => site.id === selection.siteId) ??
    (!selection.siteId ? measurementSite(sites.data?.sites) : undefined);
  const chosenId = chosen?.id;
  const datesInitialized = useRef(false);
  useEffect(() => {
    if (!chosen || datesInitialized.current) return;
    datesInitialized.current = true;
    if (search?.has("startDate") || search?.has("endDate")) return;
    const dates = defaultPeriod(chosen.timezone);
    setSelection((value) => ({ ...value, ...dates }));
    setDraft((value) => ({ ...value, ...dates }));
  }, [chosen, search]);
  const effective = useMemo(
    () => ({ ...selection, siteId: chosenId ?? selection.siteId }),
    [selection, chosenId],
  );
  const rangeValid = validReportRange(effective.startDate, effective.endDate);
  const conversionView = view === "conversions" || view === "funnels";
  const path =
    !["dashboard", "conversions", "funnels"].includes(view) &&
    chosen &&
    (rangeValid || view === "realtime")
      ? view === "realtime"
        ? realtimePath(project.id, effective)
        : reportPath(project.id, effective, dimension, offset)
      : null;
  const resource = useResource<AnalyticsReport>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;
  useEffect(() => {
    if (view !== "realtime" || !path) return;
    const timer = setInterval(() => {
      if (!document.hidden) resource.refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [view, path, resource.refresh]);
  function apply(event: FormEvent) {
    event.preventDefault();
    if (
      view !== "realtime" &&
      !validReportRange(draft.startDate, draft.endDate)
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setOffset(0);
    const next = { ...draft, siteId: draft.siteId || chosen?.id || "" };
    setSelection(next);
    const params = new URLSearchParams({
      site: next.siteId,
      startDate: next.startDate,
      endDate: next.endDate,
      compare: next.compare,
    });
    if (next.filter) params.set("filter", next.filter);
    if (!conversionView && next.metricDefinition)
      params.set("metricDefinition", next.metricDefinition);
    router.replace(`${pathname}?${params}`, { scroll: false });
  }
  const selectableDimensions =
    view === "reports"
      ? dimensions
      : view === "devices"
        ? (["device", "browser", "os"] as const)
        : view === "countries"
          ? (["country", "region"] as const)
          : null;
  const availableWidgets = useMemo(() => new Set(analyticsWidgetIds), []);
  return (
    <div className={styles.workspace}>
      <PageHead
        title={t[view]}
        description={view === "realtime" ? t.realtimeHint : t.intro}
      >
        {chosen && (view === "dashboard" || view === "campaigns" || view === "sources") && (
          <Button asChild variant="outline">
            <AppLink
              href={`${hrefOf("analytics-attribution")}?${new URLSearchParams({
                site: chosen.id,
                startDate: selection.startDate,
                endDate: selection.endDate,
                dimension: view === "sources" ? "source" : "campaign",
              })}`}
            >
              {attributionText(locale)("title")}
            </AppLink>
          </Button>
        )}
        <Button
          variant="outline"
          disabled={!chosen || (view !== "dashboard" && resource.loading)}
          onClick={
            view === "dashboard"
              ? refreshWorkspace
              : view === "conversions" || view === "funnels"
                ? () => setConversionRefresh((value) => value + 1)
                : resource.refresh
          }
        >
          {t.refresh}
        </Button>
      </PageHead>
      <ResourceError error={sites.error} retry={sites.refresh} />
      {sites.loading && !sites.data && <Loading />}
      {sites.data?.sites.length === 0 && (
        <Empty icon={BarChart3} title={t.noSites} />
      )}
      {!!sites.data?.sites.length && (
        <form className={styles.filters} onSubmit={apply} aria-label={t.apply}>
          <Field>
            <FieldLabel htmlFor="report-site">{t.site}</FieldLabel>
            <select
              id="report-site"
              value={draft.siteId || chosen?.id || ""}
              onChange={(event) =>
                setDraft((value) => ({ ...value, siteId: event.target.value }))
              }
            >
              {draft.siteId &&
                !sites.data.sites.some((site) => site.id === draft.siteId) && (
                  <option value={draft.siteId}>{t.unavailableSite}</option>
                )}
              {!draft.siteId && !chosen && <option value="">{t.unavailableSite}</option>}
              {sites.data.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {analyticsSiteLabel(site, locale)}
                </option>
              ))}
            </select>
          </Field>
          {!conversionView && (
            <Field>
              <FieldLabel htmlFor="report-definition">
                {t.metricDefinition}
              </FieldLabel>
              <select
                id="report-definition"
                value={draft.metricDefinition ?? "orbit-native-v1"}
                onChange={(event) =>
                  setDraft((value) => ({
                    ...value,
                    metricDefinition:
                      event.target.value === "orbit-native-v2"
                        ? "orbit-native-v2"
                        : undefined,
                  }))
                }
              >
                <option value="orbit-native-v1">{t.standardMetrics}</option>
                <option value="orbit-native-v2">{t.browserMetrics}</option>
              </select>
            </Field>
          )}
          {view !== "realtime" && (
            <>
              <Field>
                <FieldLabel htmlFor="report-start">{t.start}</FieldLabel>
                <Input
                  id="report-start"
                  type="date"
                  value={draft.startDate}
                  onChange={(event) =>
                    setDraft((value) => ({
                      ...value,
                      startDate: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="report-end">{t.end}</FieldLabel>
                <Input
                  id="report-end"
                  type="date"
                  value={draft.endDate}
                  onChange={(event) =>
                    setDraft((value) => ({
                      ...value,
                      endDate: event.target.value,
                    }))
                  }
                  required
                />
              </Field>
              {view !== "funnels" && (
                <Field>
                  <FieldLabel htmlFor="report-compare">
                    {t.comparison}
                  </FieldLabel>
                  <select
                    id="report-compare"
                    value={draft.compare}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        compare: event.target.value as Comparison,
                      }))
                    }
                  >
                    <option value="none">{t.none}</option>
                    <option value="previous">{t.previous}</option>
                    <option value="year">{t.year}</option>
                  </select>
                </Field>
              )}
            </>
          )}
          {filterNames[dimension] && view !== "dashboard" && (
            <Field>
              <FieldLabel htmlFor="report-filter">{t.filter}</FieldLabel>
              <Input
                id="report-filter"
                value={draft.filter}
                maxLength={2048}
                onChange={(event) =>
                  setDraft((value) => ({
                    ...value,
                    filter: event.target.value,
                  }))
                }
              />
            </Field>
          )}
          <Button type="submit">{t.apply}</Button>
        </form>
      )}
      {(invalid || !rangeValid) && view !== "realtime" && (
        <Alert kind="error">{t.invalidDates}</Alert>
      )}
      {sites.data && selection.siteId && !chosen && (
        <Alert kind="warning">{t.unavailableSite}</Alert>
      )}
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading && path && view !== "dashboard" && <Loading />}
      {selectableDimensions && (
        <Field>
          <FieldLabel htmlFor="report-dimension">{t.dimension}</FieldLabel>
          <select
            id="report-dimension"
            value={dimension}
            onChange={(event) => {
              setDimension(event.target.value as Dimension);
              setOffset(0);
              setSelection((value) => ({ ...value, filter: "" }));
              setDraft((value) => ({ ...value, filter: "" }));
            }}
          >
            {selectableDimensions.map((value) => (
              <option key={value} value={value}>
                {t[value]}
              </option>
            ))}
          </select>
        </Field>
      )}
      {view === "dashboard" && chosen && rangeValid && (
        <AnalyticsDashboardSelection.Provider
          value={{ site: chosen, selection: effective }}
        >
          {features?.studioDashboards ? (
            <DashboardSurface
              dashboardId="analytics.overview"
              externalFilters={{
                period: "custom",
                startDate: effective.startDate,
                endDate: effective.endDate,
              }}
            />
          ) : (
            <StandardDashboardGrid
              dashboardId="analytics.overview"
              available={availableWidgets}
              externalFilters={{
                period: "custom",
                startDate: effective.startDate,
                endDate: effective.endDate,
              }}
            />
          )}
        </AnalyticsDashboardSelection.Provider>
      )}
      {chosen &&
        rangeValid &&
        (view === "conversions" || view === "funnels") && (
          <ConversionResults
            key={`${chosen.id}:${conversionRefresh}`}
            initialVersioned={versionedConversions}
            initialClass={initialConversionClass}
            projectId={project.id}
            site={chosen}
            selection={effective}
            locale={locale}
            funnels={view === "funnels"}
          />
        )}
      {report && view !== "dashboard" && (
        <>
          <section className="panel">
            <div className="panel-head">
              <h2>{view === "realtime" ? t.active : t.visitors}</h2>
            </div>
            {view === "realtime" ? (
              <div className={`panel-body ${styles.body}`}>
                <p className={styles.metric}>
                  {metricNumber(report.metrics.visitors, "visitors", locale)}
                </p>
                <p className="field-hint">
                  {report.period.start} – {report.period.end}
                </p>
              </div>
            ) : (
              <MetricsTable report={report} locale={locale} />
            )}
          </section>
          {report.comparison && (
            <p className="field-hint">
              {t.comparisonPeriod}: {report.comparison.startDate} –{" "}
              {report.comparison.endDate}
            </p>
          )}
          {view !== "conversions" && (
            <section className="panel">
              <div className="panel-head">
                <h2>{t[dimension]}</h2>
              </div>
              {(dimension === "country" || dimension === "region") &&
                (report.quality.reasons.includes("GEOGRAPHY_UNAVAILABLE") ||
                  !report.rows.length) && (
                  <div className="panel-body">
                    <p>{t.geographyHint}</p>
                  </div>
                )}
              <ReportRows
                report={report}
                locale={locale}
                projectId={project.id}
                studioEnabled={features?.studioTables === true}
                returnTo={`${pathname}?${new URLSearchParams({ site: effective.siteId, startDate: effective.startDate, endDate: effective.endDate, compare: effective.compare, ...(effective.metricDefinition && { metricDefinition: effective.metricDefinition }) })}`}
              />
              {report.totalRows > 50 && (
                <div className={`panel-body ${styles.actions}`}>
                  <Button
                    variant="outline"
                    disabled={offset === 0}
                    onClick={() =>
                      setOffset((value) => Math.max(0, value - 50))
                    }
                  >
                    {t.previousPage}
                  </Button>
                  <span>
                    {t.rows} {offset + 1}–
                    {Math.min(offset + 50, report.totalRows)} {t.of}{" "}
                    {report.totalRows}
                  </span>
                  <Button
                    variant="outline"
                    disabled={
                      offset + 50 >= report.totalRows || offset >= 10000
                    }
                    onClick={() => setOffset((value) => value + 50)}
                  >
                    {t.nextPage}
                  </Button>
                </div>
              )}
            </section>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>{t.quality}</h2>
            </div>
            <div className="panel-body">
              <Quality report={report} locale={locale} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
