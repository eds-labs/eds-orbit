"use client";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { DisclosureTabs } from "@/components/ui/disclosure-tabs";
import { Badge } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { dateLabel } from "./api";
import {
  metricNumber,
  sessionQualityMetrics,
  type AnalyticsReport,
  type ReportMetric,
} from "./report-api";
import { reasonText, reportText } from "./report-labels";
import styles from "./reports.module.css";
export const metricLabels = {
  pageviews: "pageviews",
  events: "events",
  sessions: "sessions",
  visitors: "visitorsMetric",
  identifiedSessions: "sessions",
  identifiedVisitors: "visitorsMetric",
  averageDurationSeconds: "duration",
  bounceRate: "bounce",
  pageviewsPerSession: "pageviewsPerSession",
  sessionsWithPageviews: "sessionsWithPageviews",
  eventOnlySessions: "eventOnlySessions",
  averageLastPageDwellSeconds: "averageLastPageDwellSeconds",
  conversions: "conversions",
} as const;
export const overviewMetrics: ReportMetric[] = [
  "pageviews",
  "sessions",
  "visitors",
  "averageDurationSeconds",
  "bounceRate",
  "events",
];
export function MetricsTable({
  report,
  locale,
}: {
  report: AnalyticsReport;
  locale: Locale;
}) {
  const t = reportText(locale);
  return (
    <div
      className={`table-wrap ${styles.scroll}`}
      tabIndex={0}
      role="region"
      aria-label={t.visitors}
    >
      <table className="table">
        <thead>
          <tr>
            <th scope="col">{t.metric}</th>
            <th scope="col">{t.current}</th>
            {report.comparison && (
              <>
                <th scope="col">{t.comparisonPeriod}</th>
                <th scope="col">{t.change}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {(report.metricDefinition === "orbit-native-v2"
            ? [...overviewMetrics, ...sessionQualityMetrics]
            : overviewMetrics
          ).map((metric) => {
            const current = report.metrics[metric];
            const previous = report.comparison?.metrics[metric];
            return (
              <tr key={metric}>
                <th scope="row">{t[metricLabels[metric]]}</th>
                <td>
                  {metricNumber(current, metric, locale)}
                  {current == null && (
                    <span className="sr-only"> {t.missing}</span>
                  )}
                </td>
                {report.comparison && (
                  <>
                    <td>{metricNumber(previous, metric, locale)}</td>
                    <td>
                      {metricNumber(
                        current == null || previous == null
                          ? null
                          : current - previous,
                        metric,
                        locale,
                      )}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
export function Quality({
  report,
  locale,
  compact = false,
}: {
  report: AnalyticsReport;
  locale: Locale;
  compact?: boolean;
}) {
  const t = reportText(locale);
  return (
    <div className={styles.quality}>
      <div>
        <Badge>{t[report.quality.status]}</Badge> <span>{t.sourceName}</span>
        <p className="field-hint">
          {t.metricDefinition}: {report.metricDefinition}
        </p>
      </div>
      <p className="field-hint">
        {t.dataThrough}: {dateLabel(report.dataThrough, locale)}
      </p>
      {!compact && (
        <>
          <p className="field-hint">
            {t.timezone}: {report.site.timezone}
          </p>
          <p className="field-hint">{t.observedHint}</p>
          <p className="field-hint">{t.identityHint}</p>
          <dl className={styles.coverage}>
            <div>
              <dt>{t.sessionIdentified}</dt>
              <dd>
                {report.quality.coverage.sessionIdentifiedEvents} /{" "}
                {report.quality.coverage.totalEvents}
              </dd>
            </div>
            <div>
              <dt>{t.identified}</dt>
              <dd>
                {report.quality.coverage.visitorIdentifiedEvents} /{" "}
                {report.quality.coverage.totalEvents}
              </dd>
            </div>
            <div>
              <dt>{t.missingDays}</dt>
              <dd>{report.quality.missingDays.length}</dd>
            </div>
          </dl>
        </>
      )}
      <DisclosureTabs
        label={locale === "de" ? "Datenqualität" : "Data quality"}
        items={[
          ...(!compact && report.comparison?.quality ? [{
            id: "comparison",
            label: t.comparisonPeriod,
            status: t[report.comparison.quality.status],
            content: (
              <>
                <p>
                  {t.dataThrough}:{" "}
                  {dateLabel(report.comparison.dataThrough ?? null, locale)}
                </p>
                <ul>
                  {[...new Set(report.comparison.quality.reasons)].map((reason) => (
                    <li key={reason}>{reasonText(reason, locale)}</li>
                  ))}
                </ul>
              </>
            ),
          }] : []),
          ...(report.quality.reasons.length ? [{
            id: "limitations",
            label: t.limitations,
            content: (
              <ul>
                {[...new Set(report.quality.reasons)].map((reason) => (
                  <li key={reason}>{reasonText(reason, locale)}</li>
                ))}
              </ul>
            ),
          }] : []),
        ]}
      />
    </div>
  );
}
export function ReportRows({
  report,
  locale,
  projectId,
  studioEnabled = false,
  returnTo = "",
}: {
  report: AnalyticsReport;
  locale: Locale;
  projectId?: string;
  studioEnabled?: boolean;
  returnTo?: string;
}) {
  const fallback = <NativeReportRows report={report} locale={locale} />;
  return studioEnabled && projectId ? (
    <StudioReportRows
      report={report}
      locale={locale}
      projectId={projectId}
      returnTo={returnTo}
      fallback={fallback}
    />
  ) : (
    fallback
  );
}
function NativeReportRows({
  report,
  locale,
}: {
  report: AnalyticsReport;
  locale: Locale;
}) {
  const t = reportText(locale);
  if (!report.rows.length) return <p className="panel-note">{t.noRows}</p>;
  return (
    <div
      className={`table-wrap ${styles.scroll}`}
      tabIndex={0}
      role="region"
      aria-label={t.reports}
    >
      <table className="table">
        <thead>
          <tr>
            <th scope="col">{t.label}</th>
            <th scope="col">{t.pageviews}</th>
            <th scope="col">{t.events}</th>
            <th scope="col">{t.sessions}</th>
            <th scope="col">{t.visitorsMetric}</th>
            <th scope="col">{t.conversions}</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className={styles.rowLabel}>
                {row.label || "—"}
              </th>
              {(
                [
                  "pageviews",
                  "events",
                  "sessions",
                  "visitors",
                  "conversions",
                ] as const
              ).map((metric) => (
                <td key={metric}>
                  {metricNumber(row[metric], metric, locale)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudioReportRows({
  report,
  locale,
  projectId,
  returnTo,
  fallback,
}: {
  report: AnalyticsReport;
  locale: Locale;
  projectId: string;
  returnTo: string;
  fallback: React.ReactNode;
}) {
  const model = useStudioTable(projectId, "analytics.report", true);
  if (!model.definition || !model.layout) return fallback;
  const definition = model.definition;
  const columns = model.columns.flatMap((config) => {
    const column = definition.columns.find((column) => column.id === config.id);
    return column ? [{ config, column }] : [];
  });
  const width = columns.reduce((total, { config }) => total + config.width, 0);
  return (
    <>
      <StudioTableTools model={model} locale={locale} returnTo={returnTo} />
      {!report.rows.length ? (
        fallback
      ) : (
        <div
          className={`table-wrap ${styles.scroll}`}
          tabIndex={0}
          role="region"
          aria-label={definition.label[locale]}
        >
          <table
            className={studioTableClassName(model.layout)}
            data-studio-table="analytics.report"
            style={{ width, minWidth: width, tableLayout: "fixed" }}
          >
            <colgroup>
              {columns.map(({ config }) => (
                <col key={config.id} style={{ width: config.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {columns.map(({ config, column }) => (
                  <th
                    key={column.id}
                    scope="col"
                    style={studioColumnStyle(model.columns, column.id)}
                    data-studio-pin={config.pin}
                  >
                    {config.label ?? column.label[locale]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.key}>
                  {columns.map(({ config, column }) => (
                    <td
                      key={column.id}
                      style={studioColumnStyle(model.columns, column.id)}
                      data-studio-pin={config.pin}
                    >
                      {column.id === "label" ? (
                        <span className={styles.rowLabel}>
                          {row.label || "—"}
                        </span>
                      ) : (
                        metricNumber(
                          column.id === "conversions"
                            ? (row.conversions ?? null)
                            : row[
                                column.id as
                                  | "pageviews"
                                  | "sessions"
                                  | "visitors"
                                  | "events"
                              ],
                          column.id as ReportMetric,
                          locale,
                        )
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
