"use client";
import { useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { analyticsHistoryTable } from "../../../../../packages/studio/src/table-references";
import { AnalyticsProfileTable } from "./conversion-table";
import { dateLabel, sitePath } from "./api";
import { metricNumber, validReportRange } from "./report-api";
import { reasonText } from "./report-labels";
import { importText } from "./import-labels";
import {
  importReports,
  type ImportedHistory,
  type ImportRun,
  type ImportedHistoryRow,
} from "./import-api";
import styles from "./reports.module.css";
export function ImportHistory({
  projectId,
  run,
  locale,
}: {
  projectId: string;
  run: ImportRun;
  locale: "de" | "en";
}) {
  const t = importText(locale);
  const [draft, setDraft] = useState({
    startDate: run.spec.startDate,
    endDate: run.spec.endDate,
    report: "",
  });
  const [selection, setSelection] = useState(draft);
  const [offset, setOffset] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const params = new URLSearchParams({
    importId: run.id,
    startDate: selection.startDate,
    endDate: selection.endDate,
    limit: "50",
    offset: String(offset),
    ...(selection.report ? { report: selection.report } : {}),
  });
  const path = sitePath(projectId, run.siteId, `/history?${params}`);
  const resource = useResource<ImportedHistory>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;
  function cell(row: ImportedHistoryRow, column: string) {
    if (
      column === "pageviews" ||
      column === "sessions" ||
      column === "conversions"
    )
      return metricNumber(row.metrics[column], column, locale);
    if (column === "correctionVersion") return row.correctionVersion;
    return (
      row[column as "date" | "label" | "reportMethod" | "metricDefinition"] ??
      "—"
    );
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t.history}</h2>
        <Button variant="outline" onClick={resource.refresh}>
          {t.refresh}
        </Button>
      </div>
      <div className={`panel-body ${styles.body}`}>
        <p className="field-hint">{t.aggregatesOnly}</p>
        <form
          className={styles.filters}
          onSubmit={(event) => {
            event.preventDefault();
            if (!validReportRange(draft.startDate, draft.endDate)) {
              setInvalid(true);
              return;
            }
            setInvalid(false);
            setOffset(0);
            setSelection(draft);
          }}
        >
          <Field>
            <FieldLabel htmlFor="history-start">{t.start}</FieldLabel>
            <Input
              id="history-start"
              type="date"
              required
              value={draft.startDate}
              onChange={(event) =>
                setDraft((value) => ({
                  ...value,
                  startDate: event.target.value,
                }))
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="history-end">{t.end}</FieldLabel>
            <Input
              id="history-end"
              type="date"
              required
              value={draft.endDate}
              onChange={(event) =>
                setDraft((value) => ({ ...value, endDate: event.target.value }))
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="history-report">{t.reportMethod}</FieldLabel>
            <select
              id="history-report"
              value={draft.report}
              onChange={(event) =>
                setDraft((value) => ({ ...value, report: event.target.value }))
              }
            >
              <option value="">{locale === "de" ? "Alle" : "All"}</option>
              {importReports.map((value) => (
                <option key={value} value={value}>
                  {t[value]}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit">{t.apply}</Button>
        </form>
        {invalid && <Alert kind="error">{t.invalid}</Alert>}
        <ResourceError error={resource.error} retry={resource.refresh} />
        {resource.loading && <Loading />}
        {report && (
          <>
            <p>
              {report.source} · {report.metricDefinition}
            </p>
            <p className="field-hint">
              {t.sourceFetched}: {dateLabel(report.dataThrough, locale)} ·{" "}
              {t.rows}: {report.totalRows}
            </p>
            <ul>
              {report.quality.reasons.map((reason) => (
                <li key={reason}>{reasonText(reason, locale)}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      {report && report.rows.length > 0 ? (
        <>
          <AnalyticsProfileTable
            definition={analyticsHistoryTable}
            projectId={projectId}
            locale={locale}
            rows={report.rows}
            rowKey={(row) =>
              `${row.report}:${row.date}:${row.rowKey}:${row.segment}:${row.metricDefinition}:${row.timezone}`
            }
            cell={cell}
          />
          <div className={`panel-body ${styles.body}`}>
            {report.rows.map((row, index) => (
              <details key={index}>
                <summary>
                  {row.date} · {row.label || row.reportMethod} · {t.provenance}
                </summary>
                <p>
                  {row.source} · {row.metricDefinition} · {row.timezone} ·{" "}
                  {row.segment}
                </p>
                <p>
                  {t.sourceFetched}: {dateLabel(row.sourceReceivedAt, locale)} ·{" "}
                  {t.importedAt}: {dateLabel(row.importedAt, locale)}
                </p>
                <p>
                  {t.coverage}:{" "}
                  {row.complete
                    ? locale === "de"
                      ? "Quelle markiert vollständig"
                      : "Source marks complete"
                    : locale === "de"
                      ? "Eingeschränkt"
                      : "Partial"}
                </p>
                {row.goalMapping && (
                  <p>
                    {t.mapping}: {row.goalMapping.externalGoalId} →{" "}
                    {row.goalMapping.nativeGoalId} · v
                    {row.goalMapping.nativeGoalRevision}
                  </p>
                )}
                {row.metrics.revenueMicros != null && row.currency && (
                  <p>
                    {new Intl.NumberFormat(locale, {
                      style: "currency",
                      currency: row.currency,
                    }).format(row.metrics.revenueMicros / 1000000)}
                  </p>
                )}
                <ul>
                  {row.limitations.map((reason) => (
                    <li key={reason}>{reasonText(reason, locale)}</li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </>
      ) : (
        report && <p className="panel-note">{t.noHistory}</p>
      )}
      {report && report.totalRows > 50 && (
        <div className={`panel-body ${styles.actions}`}>
          <Button
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffset((value) => Math.max(0, value - 50))}
          >
            {t.previousPage}
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 50, report.totalRows)} /{" "}
            {report.totalRows}
          </span>
          <Button
            variant="outline"
            disabled={offset + 50 >= report.totalRows || offset >= 100000}
            onClick={() => setOffset((value) => value + 50)}
          >
            {t.nextPage}
          </Button>
        </div>
      )}
    </section>
  );
}
