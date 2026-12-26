"use client";
import { useState } from "react";
import { Button, Field, FieldLabel, Input, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import type { Locale } from "@/lib/i18n";
import { dateLabel } from "./api";
import {
  assessmentPath,
  datasetFilters,
  type AssessmentPeriod,
  type MatomoDataset,
  type SavedMatomoReports,
  type TrafficSegment,
} from "./assessment-api";
import { assessmentText } from "./assessment-labels";
import {
  AssessmentPagination,
  AssessmentReasons,
  AssessmentStatus,
  AssessmentTable,
  NumberOrMissing,
} from "./assessment-ui";
import { reportText } from "./report-labels";
import styles from "./reports.module.css";

const metricLabels: Record<string, [string, string]> = {
  pageviews: ["Pageviews", "Seitenaufrufe"],
  sessions: ["Visits", "Besuche"],
  visitors: ["Visitors", "Besucher"],
  events: ["Events", "Events"],
  conversions: ["Conversions", "Conversions"],
  convertedSessions: ["Converted visits", "Besuche mit Zielerreichung"],
  revenueMicros: ["Conversion value (millionths)", "Conversion-Wert (Millionstel)"],
  bounceCount: ["Bounces", "Absprünge"],
  visitDurationSeconds: ["Total time", "Gesamtdauer"],
  entryVisits: ["Entrances", "Einstiege"],
  impressions: ["Impressions", "Impressionen"],
  clicks: ["Clicks", "Klicks"],
  outlinkClicks: ["Outlink clicks", "Externe Linkklicks"],
};

export function MatomoArchive({
  projectId, siteId, dataset, period, segment, locale,
}: {
  projectId: string;
  siteId: string;
  dataset: MatomoDataset;
  period: AssessmentPeriod;
  segment: TrafficSegment;
  locale: Locale;
}) {
  const t = assessmentText(locale);
  const [offset, setOffset] = useState(0);
  const [draftMethod, setDraftMethod] = useState("");
  const [method, setMethod] = useState("");
  const limit = 25;
  const path = assessmentPath(projectId, siteId, "/matomo-reports", period, {
    ...datasetFilters(dataset, segment), offset: String(offset), limit: String(limit),
    ...(method && { reportMethod: method }),
  });
  const resource = useResource<SavedMatomoReports>(path);
  const report = resource.path === path && !resource.error ? resource.data : null;

  return (
    <section className="panel" aria-labelledby="stored-matomo">
      <div className="panel-head"><h2 id="stored-matomo">{t.savedReports}</h2></div>
      <div className={`panel-body ${styles.body}`}>
        <form className={styles.filters} onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setMethod(draftMethod.trim());
        }}>
          <Field>
            <FieldLabel htmlFor="stored-method">{t.method}</FieldLabel>
            <Input
              id="stored-method"
              value={draftMethod}
              list="stored-method-list"
              maxLength={120}
              placeholder={t.methodAll}
              onChange={(event) => setDraftMethod(event.target.value)}
            />
            <datalist id="stored-method-list">
              {[...new Set(report?.rows.map((entry) => entry.reportMethod))].map((known) => (
                <option key={known} value={known} />
              ))}
            </datalist>
          </Field>
          <Button type="submit">{t.apply}</Button>
        </form>
        {resource.errorPath === path && <ResourceError error={resource.error} retry={resource.refresh} />}
        {resource.loading && <Loading />}
        {report && (
          <>
            <div className={styles.actions}>
              <AssessmentStatus locale={locale} state={report.quality.status} />
              <span>{report.dataset.label}</span>
              <span className="field-hint">{report.source} · {report.metricDefinition}</span>
            </div>
            <dl className={styles.coverage}>
              <div><dt>{t.zone}</dt><dd>{report.period.timezone}</dd></div>
              <div><dt>{t.through}</dt><dd>{dateLabel(report.dataThrough, locale)}</dd></div>
              <div><dt>{t.lastCheck}</dt><dd>{dateLabel(report.lastCheckedAt, locale)}</dd></div>
            </dl>
            <AssessmentReasons reasons={report.quality.reasons} locale={locale} />
            {report.rows.length ? (
              <AssessmentTable label={t.savedReports}>
                <thead>
                  <tr>
                    <th scope="col">{t.date}</th>
                    <th scope="col">{t.method}</th>
                    <th scope="col">{t.value}</th>
                    <th scope="col">{t.recordState}</th>
                    <th scope="col">{t.through}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">{row.date}</th>
                      <td className={styles.rowLabel}>
                        <span>{row.reportMethod}</span><br />
                        <span>{row.label}</span>
                        {row.externalGoalId && <p className="field-hint">{reportText(locale).conversions} · {row.externalGoalId}</p>}
                      </td>
                      <td>
                        {Object.keys(row.metrics).length ? (
                          <dl className={styles.coverage}>
                            {Object.entries(row.metrics).map(([name, value]) => (
                              <div key={name}>
                                <dt>{metricLabels[name]?.[locale === "de" ? 1 : 0] ?? name}</dt>
                                <dd>
                                  <NumberOrMissing locale={locale} value={value} unit={name === "visitDurationSeconds" ? "seconds" : undefined} />
                                  {value != null && name === "revenueMicros" && row.currency && ` ${row.currency}`}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : <NumberOrMissing locale={locale} value={null} />}
                      </td>
                      <td>
                        {row.deleted ? t.removed : row.complete ? t.states.complete : t.flagged}
                        <p className="field-hint">{t.correction} {row.correctionVersion}</p>
                        <AssessmentReasons reasons={row.limitations} locale={locale} />
                      </td>
                      <td>
                        <div>{dateLabel(row.sourceUpdatedAt, locale)}</div>
                        <div className="field-hint">{t.receivedAt} {dateLabel(row.sourceReceivedAt, locale)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </AssessmentTable>
            ) : <p>{t.noRows}</p>}
            <AssessmentPagination offset={report.offset} limit={report.limit} total={report.totalRows} locale={locale} onChange={setOffset} />
          </>
        )}
      </div>
    </section>
  );
}
