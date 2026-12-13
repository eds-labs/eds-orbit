"use client";

import { useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ChartNoAxesCombined,
  Crosshair,
  Eye,
  MousePointer2,
  Percent,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { Metric } from "@/platform/ui/metric";
import {
  dimensions,
  initialRange,
  maxReportRows,
  validRange,
  type Dimension,
  type SeoMatomo,
  type SeoMetrics,
  type SeoPeriod,
  type SeoReport,
  type SeoRow,
} from "./api";
import { seoIntelligenceText, seoViews } from "./workspace-labels";
import { seoError, seoText } from "./labels";
import {
  SeoPager,
  SeoRequestError,
  SeoWorkspace,
  useSeoPagination,
  useSeoReport,
  type SelectedWebsite,
} from "./workspace";
import styles from "./seo.module.css";

const metricKeys = ["clicks", "impressions", "ctr", "position"] as const;
const metricIcons = {
  clicks: MousePointer2,
  impressions: Eye,
  ctr: Percent,
  position: Crosshair,
};
const day = 86_400_000;

export function seoWhen(
  value: string | null | undefined,
  locale: Locale,
  time = false,
) {
  if (!value || !Number.isFinite(Date.parse(value))) return value || "—";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(time && value.includes("T") ? { timeStyle: "short" as const } : {}),
    timeZone: "UTC",
  }).format(Date.parse(value));
}

function periodLabel(period: SeoPeriod, locale: Locale) {
  return `${seoWhen(period.startDate, locale)} – ${seoWhen(period.endDate, locale)}`;
}

function formatMetric(
  value: number | null | undefined,
  locale: Locale,
  percentage = false,
  signed = false,
) {
  return value == null
    ? "—"
    : new Intl.NumberFormat(locale, {
        style: percentage ? "percent" : "decimal",
        maximumFractionDigits: 2,
        signDisplay: signed ? "exceptZero" : "auto",
      }).format(value);
}

export function SeoDetailsGrid({
  entries,
}: {
  entries: { label: string; value: string | number | null | undefined }[];
}) {
  return (
    <dl className={styles.details}>
      {entries.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReportAvailability({
  report,
}: {
  report: Pick<SeoReport, "error">;
}) {
  const { locale } = useWorkspace();
  const labels = seoText(locale);
  const t = seoIntelligenceText(locale);
  if (!report.error) return null;
  return (
    <Alert kind={report.error.retryable ? "warning" : "info"}>
      <p>{seoError(new ApiError(report.error.code, 400), labels)}</p>
      <p className="field-hint">{report.error.code}</p>
    </Alert>
  );
}

export function ReportFreshness({
  report,
}: {
  report: Pick<SeoReport, "freshness" | "completeness" | "warnings">;
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const { freshness, completeness } = report;
  const source =
    freshness.source ??
    (freshness.cached ? "cache" : freshness.fetchedAt ? "live" : null);
  const entries = [
    { label: t.source, value: source ? t[source] : t.unknown },
    { label: t.queriedAt, value: seoWhen(freshness.queriedAt, locale, true) },
    { label: t.fetchedAt, value: seoWhen(freshness.fetchedAt, locale, true) },
    { label: t.dataThrough, value: seoWhen(freshness.dataThrough, locale) },
    { label: t.lastSync, value: seoWhen(freshness.lastSyncedAt, locale, true) },
    {
      label: t.coverage,
      value:
        completeness.state === "not_applicable" ? "—" : t[completeness.state],
    },
  ];
  if (completeness.coveredPeriod) {
    entries.push({
      label: t.periodCovered,
      value: periodLabel(completeness.coveredPeriod, locale),
    });
  }
  if (completeness.missingDays?.length) {
    entries.push({
      label: t.missingDays,
      value: completeness.missingDays
        .map((value) => seoWhen(value, locale))
        .join(", "),
    });
  }
  if (completeness.comparisonMissingDays?.length) {
    entries.push({
      label: t.compareMissingDays,
      value: completeness.comparisonMissingDays
        .map((value) => seoWhen(value, locale))
        .join(", "),
    });
  }
  const limitations = [
    ...new Set([...completeness.reasons, ...report.warnings]),
  ];
  return (
    <div className={styles.body}>
      {freshness.stale && <Alert kind="warning">{t.stale}</Alert>}
      <SeoDetailsGrid entries={entries} />
      {!!limitations.length && (
        <details className={styles.notes}>
          <summary>{t.dataNotes}</summary>
          <ul>
            {limitations.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function SeoMetricStrip({
  metrics,
  comparison,
}: {
  metrics: SeoMetrics | null;
  comparison?: SeoMetrics | null;
}) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  return (
    <div className="metrics-strip">
      {metricKeys.map((key) => {
        const value = metrics?.[key];
        const before = comparison?.[key];
        const change = value != null && before != null ? value - before : null;
        return (
          <Metric
            key={key}
            icon={metricIcons[key]}
            label={t[key]}
            amount={formatMetric(value, locale, key === "ctr")}
            detail={
              change == null
                ? undefined
                : `${copy.comparison} ${formatMetric(before, locale, key === "ctr")} · ${formatMetric(change, locale, key === "ctr", true)}`
            }
          />
        );
      })}
    </div>
  );
}

export function PerformanceTable({
  rows,
  dimension,
  showChanges = false,
}: {
  rows: SeoRow[];
  dimension: Dimension;
  showChanges?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  if (!rows.length)
    return <Empty title={t.emptyReport} icon={ChartNoAxesCombined} />;
  return (
    <div
      role="region"
      aria-label={t.reportTable}
      tabIndex={0}
      className={`table-wrap ${styles.table}`}
    >
      <table className="table-plain-head" aria-label={t.reportTable}>
        <thead>
          <tr>
            <th scope="col">{t.dimensions[dimension]}</th>
            {metricKeys.map((key) => (
              <th key={key} scope="col">
                {t[key]}
              </th>
            ))}
            {showChanges && (
              <th scope="col">
                {copy.change} · {t.clicks}
              </th>
            )}
            {showChanges && (
              <th scope="col">
                {copy.change} · {t.position}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${JSON.stringify(row.keys)}:${index}`}>
              <th scope="row">
                {dimension === "date"
                  ? seoWhen(row.keys[0], locale)
                  : row.keys.join(" · ")}
              </th>
              {metricKeys.map((key) => (
                <td key={key}>
                  {formatMetric(row[key], locale, key === "ctr")}
                </td>
              ))}
              {showChanges && (
                <td>{formatMetric(row.change?.clicks, locale, false, true)}</td>
              )}
              {showChanges && (
                <td>
                  {formatMetric(row.change?.position, locale, false, true)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DailyCharts({ report }: { report: SeoReport }) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  const dates = new Map(report.rows.map((row) => [row.keys[0], row]));
  const start = Date.parse(report.period.startDate);
  const length = Math.min(
    90,
    Math.round((Date.parse(report.period.endDate) - start) / day) + 1,
  );
  const timeline = Array.from({ length }, (_, index) =>
    new Date(start + index * day).toISOString().slice(0, 10),
  );
  if (!report.rows.length)
    return <Empty title={t.emptyReport} icon={ChartNoAxesCombined} />;
  return (
    <section aria-label={copy.timeSeries} className={styles.chartGrid}>
      {(["clicks", "impressions"] as const).map((key) => {
        const max = Math.max(1, ...report.rows.map((row) => row[key] ?? 0));
        return (
          <figure className={styles.chart} key={key}>
            <figcaption>{t[key]}</figcaption>
            <div className={styles.bars} aria-hidden>
              {timeline.map((date) => {
                const value = dates.get(date)?.[key];
                return (
                  <span
                    key={date}
                    title={`${seoWhen(date, locale)} · ${formatMetric(value, locale)}`}
                  >
                    {value != null && (
                      <span
                        data-zero={value === 0 || undefined}
                        style={{ height: `${(value / max) * 100}%` }}
                      />
                    )}
                  </span>
                );
              })}
            </div>
            <div className={styles.chartTicks} aria-hidden>
              <span>{seoWhen(report.period.startDate, locale)}</span>
              <span>{seoWhen(report.period.endDate, locale)}</span>
            </div>
          </figure>
        );
      })}
    </section>
  );
}

export function MatomoMetrics({
  data,
  heading,
}: {
  data: SeoMatomo;
  heading?: string;
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  return (
    <section className="panel" aria-label={heading ?? t.matomo}>
      <div className="panel-head">
        <h2>{heading ?? t.matomo}</h2>
      </div>
      <div className={`panel-body ${styles.body}`}>
        {!data.available ? (
          <p>{t.matomoUnavailable}</p>
        ) : (
          <>
            <p className="field-hint">{t.matomoDefinitions}</p>
            <SeoDetailsGrid
              entries={(
                [
                  [t.organicVisits, data.metrics.organicVisits],
                  [t.organicVisitors, data.metrics.organicVisitors],
                  [t.pageViews, data.metrics.pageViews],
                  [t.bounceRate, data.metrics.bounceRate, true],
                  [t.averageDuration, data.metrics.averageVisitDuration],
                  [t.conversions, data.metrics.conversions],
                  [t.conversionRate, data.metrics.organicConversionRate, true],
                ] as const
              ).map(([label, value, percentage]) => ({
                label,
                value:
                  formatMetric(value, locale, percentage) +
                  (label === t.averageDuration && value != null ? " s" : ""),
              }))}
            />
            <SeoDetailsGrid
              entries={[
                {
                  label: t.dataThrough,
                  value: seoWhen(data.dataThrough, locale),
                },
                {
                  label: t.lastSync,
                  value: seoWhen(data.lastSyncedAt, locale, true),
                },
                ...data.groups.map((group) => ({
                  label: `${group.report} · ${group.siteId ?? "—"}`,
                  value: `${group.timezone ?? t.unknown} · ${group.days} · ${group.complete ? t.complete : t.partial}`,
                })),
              ]}
            />
            {!!data.landingPages.length && (
              <div>
                <h3>{t.landingPages}</h3>
                <ul className={styles.list}>
                  {data.landingPages.slice(0, 20).map((row) => (
                    <li key={row.page} className={styles.row}>
                      <span>{row.page}</span>
                      <strong>
                        {formatMetric(
                          row.organicVisits ?? row.sessions,
                          locale,
                        )}
                      </strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {!!data.warnings.length && (
          <details className={styles.notes}>
            <summary>{t.dataNotes}</summary>
            <ul>
              {data.warnings.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

export function RankingChanges({ report }: { report: SeoReport }) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const changes = report.rows.filter(
    (row) => row.change?.position != null && row.change.position !== 0,
  );
  return (
    <section className="panel" aria-label={`${t.winners} / ${t.losers}`}>
      <div className={`panel-body ${styles.body}`}>
        <div className={styles.chartGrid}>
          {(
            [
              ["winners", -1],
              ["losers", 1],
            ] as const
          ).map(([key, direction]) => (
            <div key={key} className={styles.body}>
              <h2>{t[key]}</h2>
              <ul className={styles.list}>
                {changes
                  .filter(
                    (row) => Math.sign(row.change!.position!) === direction,
                  )
                  .sort(
                    (left, right) =>
                      Math.abs(right.change!.position!) -
                      Math.abs(left.change!.position!),
                  )
                  .slice(0, 5)
                  .map((row) => (
                    <li className={styles.row} key={JSON.stringify(row.keys)}>
                      <span>{row.keys.join(" · ")}</span>
                      <Badge>
                        {formatMetric(
                          row.change?.position,
                          locale,
                          false,
                          true,
                        )}
                      </Badge>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="field-hint">
          {changes.length ? t.rankingSample : t.noRankingChanges}
        </p>
      </div>
    </section>
  );
}

type PerformanceKind = "overview" | "search_performance" | "keywords" | "pages";

export function SearchReport({
  website,
  provider,
  kind,
}: SelectedWebsite & { kind: PerformanceKind }) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  const id = useId();
  const initialDimension =
    kind === "keywords" ? "query" : kind === "pages" ? "page" : "date";
  const [filters, setFilters] = useState(() => ({
    ...initialRange(),
    dimension: initialDimension as Dimension,
    comparePrevious: kind === "overview",
    source: "auto",
  }));
  const [submitted, setSubmitted] = useState<typeof filters | null>(
    kind === "search_performance" ? null : filters,
  );
  const [invalidRange, setInvalidRange] = useState(false);
  const pagination = useSeoPagination();
  const input = submitted
    ? {
        websiteId: website.id,
        provider,
        ...submitted,
        includeMatomo: kind === "overview",
        limit: maxReportRows,
        ...(pagination.cursor ? { cursor: pagination.cursor } : {}),
        ...(submitted.dimension === "date"
          ? { sortBy: "key", sortOrder: "asc" }
          : {}),
      }
    : null;
  const report = useSeoReport(kind, input);
  return (
    <>
      <section className="panel" aria-labelledby={`${id}-heading`}>
        <div className="panel-head">
          <h2 id={`${id}-heading`}>
            {kind === "overview" ? t.performance : seoViews[kind][locale]}
          </h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!validRange(filters.startDate, filters.endDate)) {
                setInvalidRange(true);
                return;
              }
              setInvalidRange(false);
              pagination.reset();
              setSubmitted(filters);
              report.refresh();
            }}
          >
            <div className={styles.fields}>
              <Field>
                <FieldLabel htmlFor={`${id}-start`}>{t.startDate}</FieldLabel>
                <Input
                  id={`${id}-start`}
                  type="date"
                  required
                  value={filters.startDate}
                  onChange={(event) => {
                    setFilters({ ...filters, startDate: event.target.value });
                    setInvalidRange(false);
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-end`}>{t.endDate}</FieldLabel>
                <Input
                  id={`${id}-end`}
                  type="date"
                  required
                  value={filters.endDate}
                  onChange={(event) => {
                    setFilters({ ...filters, endDate: event.target.value });
                    setInvalidRange(false);
                  }}
                />
              </Field>
              {kind === "search_performance" && (
                <Field>
                  <FieldLabel htmlFor={`${id}-dimension`}>
                    {t.groupBy}
                  </FieldLabel>
                  <select
                    className="input"
                    id={`${id}-dimension`}
                    value={filters.dimension}
                    onChange={(event) => {
                      const dimension = event.target.value as Dimension;
                      setFilters({
                        ...filters,
                        dimension,
                        source:
                          dimension !== "date" && filters.source === "persisted"
                            ? "auto"
                            : filters.source,
                      });
                    }}
                  >
                    {dimensions.map((key) => (
                      <option key={key} value={key}>
                        {t.dimensions[key]}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-source`}>{copy.source}</FieldLabel>
                <select
                  id={`${id}-source`}
                  className="input"
                  value={filters.source}
                  onChange={(event) =>
                    setFilters({ ...filters, source: event.target.value })
                  }
                >
                  <option value="auto">{copy.auto}</option>
                  <option value="live">{copy.live}</option>
                  {filters.dimension === "date" && (
                    <option value="persisted">{copy.persisted}</option>
                  )}
                </select>
              </Field>
            </div>
            <div className={styles.actions}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={filters.comparePrevious}
                  onChange={(event) =>
                    setFilters({
                      ...filters,
                      comparePrevious: event.target.checked,
                    })
                  }
                />
                {copy.compare}
              </label>
              <Button type="submit" disabled={report.loading}>
                {t.load}
              </Button>
              <p className="field-hint">{t.range}</p>
            </div>
            {invalidRange && <Alert kind="error">{t.rangeError}</Alert>}
          </form>
          {report.loading && <Loading label={t.waitingReport} />}
          {report.error && (
            <SeoRequestError error={report.error} retry={report.refresh} />
          )}
          {report.data && (
            <>
              <ReportAvailability report={report.data} />
              {!report.data.error && (
                <>
                  <p className="field-hint">
                    {periodLabel(report.data.period, locale)}
                    {report.data.comparisonPeriod &&
                      ` · ${copy.comparison} ${periodLabel(report.data.comparisonPeriod, locale)}`}
                  </p>
                  <SeoMetricStrip
                    metrics={report.data.metrics}
                    comparison={report.data.comparisonMetrics}
                  />
                  {report.data.dimension === "date" && (
                    <DailyCharts report={report.data} />
                  )}
                  {kind === "overview" ? (
                    <details className={styles.notes}>
                      <summary>{t.reportTable}</summary>
                      <PerformanceTable
                        rows={report.data.rows}
                        dimension="date"
                      />
                    </details>
                  ) : (
                    <PerformanceTable
                      rows={report.data.rows}
                      dimension={submitted?.dimension ?? initialDimension}
                      showChanges={Boolean(
                        report.data.comparisonPeriod &&
                        report.data.dimension !== "date",
                      )}
                    />
                  )}
                  <SeoPager
                    pagination={pagination}
                    next={report.data.pagination.nextCursor}
                  />
                </>
              )}
              <ReportFreshness report={report.data} />
            </>
          )}
        </div>
      </section>
      {report.data?.data.matomo && (
        <MatomoMetrics data={report.data.data.matomo} />
      )}
      {report.data?.data.matomoComparison && (
        <MatomoMetrics
          data={report.data.data.matomoComparison}
          heading={`${copy.matomo} · ${copy.comparison}`}
        />
      )}
      {kind === "overview" &&
        submitted?.comparePrevious &&
        submitted.source !== "persisted" && (
          <OverviewRankings
            websiteId={website.id}
            provider={provider}
            startDate={submitted.startDate}
            endDate={submitted.endDate}
          />
        )}
      {kind === "keywords" && report.data?.comparisonPeriod && (
        <RankingChanges report={report.data} />
      )}
    </>
  );
}

function OverviewRankings({
  websiteId,
  provider,
  startDate,
  endDate,
}: {
  websiteId: string;
  provider: string;
  startDate: string;
  endDate: string;
}) {
  const report = useSeoReport("keywords", {
    websiteId,
    provider,
    startDate,
    endDate,
    comparePrevious: true,
    limit: maxReportRows,
  });
  return report.data && !report.data.error ? (
    <RankingChanges report={report.data} />
  ) : null;
}

function SearchPage({ kind }: { kind: Exclude<PerformanceKind, "overview"> }) {
  const { locale } = useWorkspace();
  const websiteId = useSearchParams()?.get("website") ?? undefined;
  const t = seoIntelligenceText(locale);
  return (
    <SeoWorkspace
      title={seoViews[kind][locale]}
      description={t.searchDescription}
      initialWebsiteId={websiteId}
    >
      {(selection) => <SearchReport {...selection} kind={kind} />}
    </SeoWorkspace>
  );
}

export function SeoSearchPage() {
  return <SearchPage kind="search_performance" />;
}
export function SeoKeywordsPage() {
  return <SearchPage kind="keywords" />;
}

function IndexingReport({ website, provider }: SelectedWebsite) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  const id = useId();
  const [page, setPage] = useState(website.url);
  const [checked, setChecked] = useState("");
  const report = useSeoReport(
    "indexing",
    checked ? { websiteId: website.id, provider, page: checked } : null,
  );
  const inspection = report.data?.data.inspection;
  return (
    <section className="panel" aria-label={seoViews.indexing[locale]}>
      <div className={`panel-body ${styles.body}`}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (checked === page.trim()) report.refresh();
            else setChecked(page.trim());
          }}
        >
          <Field>
            <FieldLabel htmlFor={id}>{copy.url}</FieldLabel>
            <Input
              id={id}
              type="url"
              required
              maxLength={2048}
              value={page}
              onChange={(event) => setPage(event.target.value)}
            />
          </Field>
          <div className={styles.actions}>
            <Button type="submit" disabled={report.loading}>
              {copy.inspect}
            </Button>
          </div>
        </form>
        {report.loading && <Loading label={t.waitingReport} />}
        {report.error && (
          <SeoRequestError error={report.error} retry={report.refresh} />
        )}
        {report.data && (
          <>
            <ReportAvailability report={report.data} />
            {inspection && (
              <SeoDetailsGrid
                entries={[
                  { label: copy.url, value: inspection.url },
                  { label: copy.verdict, value: inspection.verdict },
                  {
                    label: copy.coverageState,
                    value: inspection.coverageState,
                  },
                  { label: copy.robotsState, value: inspection.robotsTxtState },
                  {
                    label: copy.indexingState,
                    value: inspection.indexingState,
                  },
                  { label: copy.fetchState, value: inspection.pageFetchState },
                  {
                    label: copy.crawlTime,
                    value: seoWhen(inspection.lastCrawlTime, locale, true),
                  },
                  {
                    label: copy.googleCanonical,
                    value: inspection.googleCanonical,
                  },
                  {
                    label: copy.userCanonical,
                    value: inspection.userCanonical,
                  },
                ]}
              />
            )}
            <ReportFreshness report={report.data} />
          </>
        )}
      </div>
    </section>
  );
}

export function SeoIndexingPage() {
  const { locale } = useWorkspace();
  return (
    <SeoWorkspace
      title={seoViews.indexing[locale]}
      description={seoIntelligenceText(locale).indexingDescription}
    >
      {(selection) => <IndexingReport {...selection} />}
    </SeoWorkspace>
  );
}

function SitemapsReport({ website, provider }: SelectedWebsite) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  const pagination = useSeoPagination();
  const report = useSeoReport("sitemaps", {
    websiteId: website.id,
    provider,
    limit: 20,
    sortOrder: "asc",
    ...(pagination.cursor ? { cursor: pagination.cursor } : {}),
  });
  const rows = report.data?.data.sitemaps;
  return (
    <section className="panel" aria-label={seoViews.sitemaps[locale]}>
      <div className={`panel-body ${styles.body}`}>
        {report.loading && <Loading label={t.waitingReport} />}
        {report.error && (
          <SeoRequestError error={report.error} retry={report.refresh} />
        )}
        {report.data && (
          <>
            <ReportAvailability report={report.data} />
            {!report.data.error &&
              (!rows?.length ? (
                <Empty title={t.emptyReport} />
              ) : (
                <ul className={styles.list}>
                  {rows.map((row) => (
                    <li className={styles.record} key={row.path}>
                      <strong>{row.path}</strong>
                      <SeoDetailsGrid
                        entries={[
                          {
                            label: copy.sitemapSubmitted,
                            value: seoWhen(row.lastSubmitted, locale, true),
                          },
                          {
                            label: copy.sitemapDownloaded,
                            value: seoWhen(row.lastDownloaded, locale, true),
                          },
                          { label: copy.errors, value: row.errors },
                          { label: copy.warnings, value: row.warnings },
                        ]}
                      />
                    </li>
                  ))}
                </ul>
              ))}
            <SeoPager
              pagination={pagination}
              next={report.data.pagination.nextCursor}
            />
            <ReportFreshness report={report.data} />
          </>
        )}
      </div>
    </section>
  );
}

export function SeoSitemapsPage() {
  const { locale } = useWorkspace();
  return (
    <SeoWorkspace
      title={seoViews.sitemaps[locale]}
      description={seoIntelligenceText(locale).sitemapsDescription}
    >
      {(selection) => <SitemapsReport {...selection} />}
    </SeoWorkspace>
  );
}
