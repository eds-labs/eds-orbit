"use client";

import { useId, useState } from "react";
import { googleSearchReport, matomoReportLabel } from "./matomo-reports";
import styles from "./matomo-trend.module.css";

const metrics = {
  sessions: ["Visits", "Besuche"],
  pageviews: ["Page views", "Seitenaufrufe"],
  outlinkClicks: ["Outbound link clicks", "Klicks auf externe Links"],
  impressions: ["Google Search impressions", "Google-Suchimpressionen"],
  clicks: ["Google Search clicks", "Google-Suchklicks"],
} as const;
type Metric = keyof typeof metrics;
type Measurement = Partial<
  Record<
    | Metric
    | "accountId"
    | "siteId"
    | "date"
    | "timezone"
    | "currency"
    | "reportMethod",
    unknown
  >
>;
export type MatomoTrendData = {
  items: Measurement[];
  truncated: boolean;
  window?: { startDate: string; endDate: string };
  days?: number;
  rowLimit?: number;
};
const reportMetrics: ReadonlyMap<string, readonly Metric[]> = new Map([
  ["VisitsSummary.get", ["sessions"]],
  ["Actions.get", ["pageviews", "outlinkClicks"]],
  [googleSearchReport, ["impressions", "clicks"]],
]);

type Series = {
  key: string;
  method: string;
  siteId: number;
  timezone: string;
  metrics: readonly Metric[];
  byDay: Map<string, Measurement | null>;
};

function reportSeries(items: Measurement[]) {
  const groups = new Map<string, Series>();
  for (const data of items) {
    const { reportMethod, accountId, siteId, date, timezone, currency } = data;
    const fields =
      typeof reportMethod === "string"
        ? reportMetrics.get(reportMethod)
        : undefined;
    if (
      !fields ||
      typeof reportMethod !== "string" ||
      typeof accountId !== "string" ||
      typeof siteId !== "number" ||
      typeof timezone !== "string" ||
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      continue;
    const key = JSON.stringify([accountId, timezone, currency]);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        method: reportMethod,
        siteId,
        timezone,
        metrics: fields,
        byDay: new Map(),
      };
      groups.set(key, group);
    }
    // A duplicate date is ambiguous within one reporting dimension.
    group.byDay.set(date, group.byDay.has(date) ? null : data);
  }
  return [...groups.values()].sort((a, b) => {
    const methods = [...reportMetrics.keys()];
    return (
      methods.indexOf(a.method) - methods.indexOf(b.method) ||
      a.siteId - b.siteId
    );
  });
}

const TREND_DAYS = 30;
function dailyValues(series: Series, metric: Metric, data: MatomoTrendData) {
  const last = data.window?.endDate ?? [...series.byDay.keys()].sort().at(-1)!;
  const days = data.days ?? TREND_DAYS;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.parse(last) - (days - 1 - index) * 86_400_000);
    const day = date.toISOString().slice(0, 10);
    const value = series.byDay.get(day)?.[metric];
    return {
      day,
      date,
      value:
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0
          ? value
          : null,
    };
  });
}

export function MatomoTrend({
  data,
  locale,
  fixed,
}: {
  data: MatomoTrendData;
  locale: string;
  fixed?: { metric: Metric; variant: "line" | "bar" };
}) {
  const title = useId();
  const [reportKey, setReportKey] = useState("");
  const [metricKey, setMetricKey] = useState<Metric>("sessions");
  const de = locale === "de";
  const series = reportSeries(data.items);
  const selected = fixed
    ? series.filter((group) => group.metrics.includes(fixed.metric)).length ===
      1
      ? series.find((group) => group.metrics.includes(fixed.metric))
      : undefined
    : (series.find((group) => group.key === reportKey) ?? series[0]);
  const metric =
    fixed?.metric ??
    (selected?.metrics.includes(metricKey) ? metricKey : selected?.metrics[0]);
  const points = selected && metric ? dailyValues(selected, metric, data) : [];
  const observed = points.filter(({ value }) => value !== null);
  const max = Math.max(0, ...observed.map(({ value }) => value ?? 0));
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
  const longDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const metricLabel = (field: Metric) => metrics[field][de ? 1 : 0];

  return (
    <section
      className={fixed ? styles.panel : `panel ${styles.panel}`}
      aria-labelledby={title}
    >
      <div>
        <h2 id={title}>
          {fixed
            ? metricLabel(fixed.metric)
            : de
              ? "Matomo · Tagesverlauf"
              : "Matomo · Daily trend"}
        </h2>
        {!fixed && (
          <p className={styles.note}>
            {de
              ? "Matomo erfasst Website-Besuche und Aktionen. Google-Suchimpressionen und Suchklicks stammen aus der verbundenen Search Console. Für Anzeigen und Social-Posts gelten die Zahlen der jeweiligen Plattform."
              : "Matomo records website visits and actions. Google Search impressions and clicks come from the connected Search Console. Ads and social posts use metrics from their respective platforms."}
          </p>
        )}
      </div>
      {data.truncated && (
        <p className={styles.note}>
          {de
            ? `Angezeigt werden bis zu ${data.rowLimit ?? 500} importierte Matomo-Tagesmessungen.`
            : `The chart uses up to ${data.rowLimit ?? 500} imported daily Matomo measurements.`}
        </p>
      )}
      {selected && metric ? (
        <>
          {!fixed && (
            <div className={styles.controls}>
              <label>
                {de ? "Bericht" : "Report"}
                <select
                  className="input"
                  value={selected.key}
                  onChange={(event) => setReportKey(event.target.value)}
                >
                  {series.map((group) => (
                    <option key={group.key} value={group.key}>
                      {matomoReportLabel(group.method, de)} ·{" "}
                      {de ? "Website" : "Site"} {group.siteId} ·{" "}
                      {group.timezone}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {de ? "Kennzahl" : "Metric"}
                <select
                  className="input"
                  value={metric}
                  onChange={(event) =>
                    setMetricKey(event.target.value as Metric)
                  }
                >
                  {selected.metrics.map((field) => (
                    <option key={field} value={field}>
                      {metricLabel(field)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {fixed && (
            <p className={styles.note}>
              Matomo · {de ? "Website" : "Site"} {selected.siteId} ·{" "}
              {selected.timezone}
            </p>
          )}
          <p className={styles.note}>
            {longDate.format(points[0]!.date)} –{" "}
            {longDate.format(points.at(-1)!.date)} ·{" "}
            {de
              ? `${observed.length} von ${points.length} Tagen mit Messwerten`
              : `${observed.length} of ${points.length} days with measurements`}
          </p>
          {selected.method === googleSearchReport && (
            <p className={styles.note}>
              {de
                ? "Die Suchwerte umfassen die von Matomo gelieferten Keyword-Zeilen und können unvollständig sein."
                : "Search metrics cover the keyword rows returned by Matomo and may be incomplete."}
            </p>
          )}
          {observed.length > 0 ? (
            <>
              {fixed?.variant === "line" ? (
                <svg
                  viewBox="0 0 300 92"
                  className={styles.line}
                  aria-hidden="true"
                >
                  {points.map(({ day, value }, index) => {
                    if (value === null) return null;
                    const x =
                      (index / Math.max(points.length - 1, 1)) * 284 + 8;
                    const y = 84 - (max ? value / max : 0) * 76;
                    const previous = points[index - 1]?.value;
                    return (
                      <g key={day}>
                        {previous !== null && previous !== undefined && (
                          <line
                            x1={
                              ((index - 1) / Math.max(points.length - 1, 1)) *
                                284 +
                              8
                            }
                            y1={84 - (max ? previous / max : 0) * 76}
                            x2={x}
                            y2={y}
                            stroke="currentColor"
                            strokeWidth="2"
                          />
                        )}
                        <circle cx={x} cy={y} r="2" fill="currentColor" />
                      </g>
                    );
                  })}
                </svg>
              ) : (
                <div className={styles.chart} aria-hidden="true">
                  <div className={styles.scale}>
                    {max > 0 && <span>{number.format(max)}</span>}
                    <span>0</span>
                  </div>
                  <div
                    className={styles.bars}
                    style={{
                      gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))`,
                    }}
                    data-dense={points.length > 90 ? "" : undefined}
                  >
                    {points.map((point) => (
                      <div className={styles.slot} key={point.day}>
                        {point.value !== null && (
                          <span
                            className={styles.bar}
                            data-zero={point.value === 0 ? "" : undefined}
                            style={{
                              height: max ? `${(point.value / max) * 100}%` : 0,
                            }}
                            title={`${longDate.format(point.date)} · ${number.format(point.value)}`}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                  <div className={styles.dates}>
                    {[
                      points[0]!,
                      points[Math.floor((points.length - 1) / 2)]!,
                      points.at(-1)!,
                    ].map((point) => (
                      <span key={point.day}>{date.format(point.date)}</span>
                    ))}
                  </div>
                </div>
              )}
              <p className={styles.note}>
                {fixed?.variant === "line"
                  ? de
                    ? "Lücken markieren Tage ohne Messwert."
                    : "Gaps mark days without measurements."
                  : de
                    ? "Lücken markieren Tage ohne Messwert. Ein Strich auf der Nulllinie steht für eine gemessene 0."
                    : "Gaps mark days without measurements. A mark on the baseline represents a measured zero."}
              </p>
              <details>
                <summary>
                  {de ? "Tageswerte anzeigen" : "Show daily values"}
                </summary>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{de ? "Datum" : "Date"}</th>
                      <th scope="col">{metricLabel(metric)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {points.map((point) => (
                      <tr key={point.day}>
                        <th scope="row">{longDate.format(point.date)}</th>
                        <td>
                          {point.value === null
                            ? de
                              ? "Fehlt"
                              : "Missing"
                            : number.format(point.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          ) : (
            <p>
              {de
                ? "Für diese Kennzahl liegen im Zeitraum keine Werte vor."
                : "No values are available for this metric in this period."}
            </p>
          )}
        </>
      ) : (
        <p>
          {de
            ? "Noch keine Matomo-Tageswerte für das Diagramm vorhanden."
            : "No daily Matomo measurements are available for the chart yet."}
        </p>
      )}
    </section>
  );
}
