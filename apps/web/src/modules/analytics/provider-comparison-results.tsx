"use client";
import { useState } from "react";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { dateLabel } from "./api";
import type { ProviderComparisonRow, ProviderComparisonV2 } from "./assessment-api";
import { assessmentText } from "./assessment-labels";
import { AssessmentPagination, AssessmentReasons, AssessmentStatus, AssessmentTable, NumberOrMissing } from "./assessment-ui";
import { reportText } from "./report-labels";
import styles from "./reports.module.css";

const dimensions = [
  ["metric", "metricGroup"],
  ["source", "sourceGroup"],
  ["landing", "landingGroup"],
  ["goal", "goalGroup"],
] as const;
type Dimension = typeof dimensions[number][0];

const nativeMetricLabels = {
  pageviews: "pageviews",
  sessions: "sessions",
  visitors: "visitorsMetric",
  averageDurationSeconds: "duration",
  bounceRate: "bounce",
  conversions: "conversions",
} as const;

export function ComparisonResults({ report, locale }: { report: ProviderComparisonV2; locale: Locale }) {
  const t = assessmentText(locale);
  const [dimension, setDimension] = useState<Dimension>("metric");
  const [offset, setOffset] = useState(0);
  const rows = report.rows.filter((row) => row.dimension === dimension);
  const limit = 25;
  const noticeableDifference = report.rows.some((row) => row.reasons.includes("LARGE_OBSERVED_DIFFERENCE"));
  return (
    <>
      <section className="panel" aria-labelledby="provider-coverage">
        <div className="panel-head"><h2 id="provider-coverage">{t.evidence}</h2></div>
        <div className={`panel-body ${styles.body}`}>
          <p>
            {report.period.startDate} – {report.period.endDate} · {t[report.segment]}
          </p>
          <p className="field-hint">{report.source} · {report.metricDefinition}</p>
          <div className={styles.providerEvidence}>
            <div className={styles.body}>
              <h3>{t.native}</h3>
              <div><AssessmentStatus state={report.native.quality.status} locale={locale} /></div>
              <dl className={styles.coverage}>
                <div><dt>{t.zone}</dt><dd>{report.period.nativeTimezone}</dd></div>
                {report.period.nativeStart && report.period.nativeEnd && (
                  <div>
                    <dt>{t.nativeTimeWindow}</dt>
                    <dd>{dateLabel(report.period.nativeStart, locale)} – {dateLabel(report.period.nativeEnd, locale)}</dd>
                  </div>
                )}
                <div><dt>{t.metricDefinition}</dt><dd>{report.native.metricDefinition}</dd></div>
                <div><dt>{t.through}</dt><dd>{dateLabel(report.native.dataThrough, locale)}</dd></div>
              </dl>
              <AssessmentReasons reasons={report.native.quality.reasons} locale={locale} />
            </div>
            <div className={styles.body}>
              <h3>{t.matomo}</h3>
              <div><AssessmentStatus state={report.matomo.quality.status} locale={locale} /></div>
              <dl className={styles.coverage}>
                <div><dt>{t.dataset}</dt><dd>{report.matomo.dataset.label}</dd></div>
                <div><dt>{t.zone}</dt><dd>{report.period.matomoTimezone}</dd></div>
                {report.period.matomoStart && report.period.matomoEnd && (
                  <div>
                    <dt>{t.matomoTimeWindow}</dt>
                    <dd>{dateLabel(report.period.matomoStart, locale)} – {dateLabel(report.period.matomoEnd, locale)}</dd>
                  </div>
                )}
                <div><dt>{t.metricDefinition}</dt><dd>{report.matomo.dataset.metricDefinition}</dd></div>
                <div><dt>{t.through}</dt><dd>{dateLabel(report.matomo.dataThrough, locale)}</dd></div>
                <div><dt>{t.lastCheck}</dt><dd>{dateLabel(report.matomo.lastCheckedAt, locale)}</dd></div>
              </dl>
              <AssessmentReasons reasons={report.matomo.quality.reasons} locale={locale} />
            </div>
          </div>
          <p className="field-hint">{t.consentHint}</p>
          {noticeableDifference && <Alert kind="warning">{t.differenceHint}</Alert>}
        </div>
      </section>
      <section className="panel" aria-labelledby="provider-metrics">
        <div className="panel-head"><h2 id="provider-metrics">{t.metric}</h2></div>
        <div className={`panel-body ${styles.body}`}>
          <div className={styles.actions} role="group" aria-label={t.dimension}>
            {dimensions.map(([key, label]) => (
              <Button
                key={key}
                variant={key === dimension ? undefined : "outline"}
                aria-pressed={key === dimension}
                onClick={() => { setDimension(key); setOffset(0); }}
              >{t[label]}</Button>
            ))}
          </div>
          {rows.length ? (
            <AssessmentTable label={t.metric}>
              <thead>
                <tr>
                  <th scope="col">{t.metric}</th>
                  <th scope="col">{t.native}</th>
                  <th scope="col">{t.matomo}</th>
                  <th scope="col">{t.delta}</th>
                  <th scope="col">{t.deltaRelative}</th>
                  <th scope="col">{t.status}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(offset, offset + limit).map((row) => <ComparisonCells key={row.key} row={row} locale={locale} />)}
              </tbody>
            </AssessmentTable>
          ) : <p>{t.noRows}</p>}
          <AssessmentPagination offset={offset} limit={limit} total={rows.length} onChange={setOffset} locale={locale} />
        </div>
      </section>
      {report.timeSeries.length > 0 && <ComparisonTrend days={report.timeSeries} locale={locale} />}
    </>
  );
}

function ComparisonCells({ row, locale }: { row: ProviderComparisonRow; locale: Locale }) {
  const labels = reportText(locale);
  const t = assessmentText(locale);
  const known = nativeMetricLabels[row.key as keyof typeof nativeMetricLabels];
  const unit = row.unit === "ratio" ? "ratio" : row.unit === "seconds" ? "seconds" : undefined;
  const points = row.delta?.percentagePoints;
  return (
    <tr>
      <th className={styles.rowLabel} scope="row">{row.dimension === "metric" && known ? labels[known] : row.label}</th>
      <td><NumberOrMissing locale={locale} value={row.native} unit={unit} /></td>
      <td><NumberOrMissing locale={locale} value={row.matomo} unit={unit} /></td>
      <td>
        <NumberOrMissing
          locale={locale}
          value={points ?? row.delta?.absolute}
          unit={points == null ? unit : "points"}
          sign
        />
      </td>
      <td><NumberOrMissing locale={locale} value={row.delta?.relative} unit="ratio" sign /></td>
      <td>
        <AssessmentStatus locale={locale} state={row.status} />
        {row.reasons.includes("LARGE_OBSERVED_DIFFERENCE") && <Badge tone="warning">{t.noticeableDifference}</Badge>}
        <AssessmentReasons reasons={row.reasons} locale={locale} />
      </td>
    </tr>
  );
}

function ComparisonTrend({ days, locale }: { days: ProviderComparisonV2["timeSeries"]; locale: Locale }) {
  const t = assessmentText(locale);
  const labels = reportText(locale);
  const [metric, setMetric] = useState<"pageviews" | "sessions">("pageviews");
  const [offset, setOffset] = useState(0);
  const limit = 14;
  const scale = Math.max(1, ...days.flatMap((day) => [day[metric].native ?? 0, day[metric].matomo ?? 0]));
  return (
    <section className="panel" aria-labelledby="provider-trend">
      <div className="panel-head"><h2 id="provider-trend">{t.trend}</h2></div>
      <div className={`panel-body ${styles.body}`}>
        <div className={styles.actions} role="group" aria-label={t.metric}>
          {(["pageviews", "sessions"] as const).map((key) => (
            <Button
              key={key}
              variant={key === metric ? undefined : "outline"}
              aria-pressed={key === metric}
              onClick={() => setMetric(key)}
            >
              {labels[key]}
            </Button>
          ))}
        </div>
        <AssessmentTable label={t.trend}>
          <thead><tr><th scope="col">{t.date}</th><th scope="col">{t.native}</th><th scope="col">{t.matomo}</th><th scope="col">{t.status}</th></tr></thead>
          <tbody>
            {days.slice(offset, offset + limit).map((day) => (
              <tr key={day.date}>
                <th scope="row">{day.date}</th>
                {(["native", "matomo"] as const).map((provider) => {
                  const value = day[metric][provider];
                  return (
                    <td key={provider} className={styles.trendCell}>
                      <NumberOrMissing value={value} locale={locale} />
                      {value != null && (
                        <span className={styles.trendTrack} aria-hidden="true">
                          <span className={provider === "native" ? styles.trendNative : styles.trendMatomo} style={{ width: `${value / scale * 100}%` }} />
                        </span>
                      )}
                    </td>
                  );
                })}
                <td>
                  <AssessmentStatus state={day[metric].status} locale={locale} />
                  <AssessmentReasons reasons={day[metric].reasons} locale={locale} />
                </td>
              </tr>
            ))}
          </tbody>
        </AssessmentTable>
        <AssessmentPagination offset={offset} limit={limit} total={days.length} onChange={setOffset} locale={locale} />
      </div>
    </section>
  );
}
