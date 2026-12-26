"use client";
import { useState, useEffect } from "react";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { analyticsComparisonTable } from "../../../../../packages/studio/src/table-references";
import { AnalyticsProfileTable } from "./conversion-table";
import { dateLabel, sitePath, type AnalyticsSite } from "./api";
import { defaultPeriod, metricNumber } from "./report-api";
import { reasonText } from "./report-labels";
import { importText } from "./import-labels";
import {
  validComparisonRange,
  type ProviderComparison,
  type ComparisonDay,
} from "./import-api";
import styles from "./reports.module.css";
export function ImportComparison({
  projectId,
  site,
  importId,
  locale,
  onReview,
}: {
  projectId: string;
  site: AnalyticsSite;
  importId: string;
  locale: "de" | "en";
  onReview?: (report: ProviderComparison | null) => void;
}) {
  const t = importText(locale);
  const [draft, setDraft] = useState(() => defaultPeriod(site.timezone, 7));
  const [period, setPeriod] = useState(draft);
  const [invalid, setInvalid] = useState(false);
  const params = new URLSearchParams({ importId, ...period });
  const path = sitePath(projectId, site.id, `/comparison?${params}`);
  const resource = useResource<ProviderComparison>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;
  useEffect(() => {
    onReview?.(report);
    return () => onReview?.(null);
  }, [report, onReview]);
  function cell(day: ComparisonDay, column: string) {
    const delta = day.comparable ? day.delta : null;
    switch (column) {
      case "date":
        return day.date;
      case "comparable":
        return day.comparable
          ? locale === "de"
            ? "Ja"
            : "Yes"
          : locale === "de"
            ? "Nein"
            : "No";
      case "nativePageviews":
        return metricNumber(day.native.pageviews, "pageviews", locale);
      case "matomoPageviews":
        return metricNumber(day.matomo.pageviews, "pageviews", locale);
      case "pageviewsDifference":
        return metricNumber(delta?.pageviews?.absolute, "pageviews", locale);
      case "pageviewsRelative":
        return metricNumber(
          delta?.pageviews?.relative,
          "bounceRate",
          locale,
        );
      case "nativeSessions":
        return metricNumber(day.native.sessions, "sessions", locale);
      case "matomoSessions":
        return metricNumber(day.matomo.sessions, "sessions", locale);
      case "sessionsDifference":
        return metricNumber(delta?.sessions?.absolute, "sessions", locale);
      default:
        return "—";
    }
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t.comparison}</h2>
        <Button variant="outline" onClick={resource.refresh}>
          {t.refresh}
        </Button>
      </div>
      <div className={`panel-body ${styles.body}`}>
        <Alert>{t.sevenDays}</Alert>
        <form
          className={styles.filters}
          onSubmit={(event) => {
            event.preventDefault();
            if (!validComparisonRange(draft.startDate, draft.endDate)) {
              setInvalid(true);
              return;
            }
            setInvalid(false);
            setPeriod(draft);
          }}
        >
          <Field>
            <FieldLabel htmlFor="compare-import-start">{t.start}</FieldLabel>
            <Input
              id="compare-import-start"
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
            <FieldLabel htmlFor="compare-import-end">{t.end}</FieldLabel>
            <Input
              id="compare-import-end"
              type="date"
              value={draft.endDate}
              onChange={(event) =>
                setDraft((value) => ({ ...value, endDate: event.target.value }))
              }
              required
            />
          </Field>
          <Button type="submit">{t.apply}</Button>
        </form>
        {invalid && (
          <Alert kind="error">
            {locale === "de"
              ? "Wähle höchstens 31 vollständige Kalendertage."
              : "Select at most 31 complete calendar days."}
          </Alert>
        )}
        <ResourceError error={resource.error} retry={resource.refresh} />
        {resource.loading && <Loading />}
        {report && (
          <>
            <Badge>
              {report.gate.minimumWindowMet ? t.gateReady : t.gatePending}
            </Badge>
            <p>
              {t.observedDays}: {report.gate.observedComparableDays}.{" "}
              {locale === "de"
                ? "Davon aufeinanderfolgend"
                : "Consecutive days"}
              : {report.gate.consecutiveDays} / {report.gate.requiredDays}
            </p>
            <p className="field-hint">
              {report.source} · {report.metricDefinition} ·{" "}
              {report.period.timezone}
            </p>
            <p className="field-hint">{t.manual}</p>
            {report.reasons.length > 0 && (
              <ul>
                {report.reasons.map((reason) => (
                  <li key={reason}>{reasonText(reason, locale)}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {report && report.days.length > 0 ? (
        <>
          <AnalyticsProfileTable
            definition={analyticsComparisonTable}
            projectId={projectId}
            locale={locale}
            rows={report.days}
            rowKey={(day) => day.date}
            cell={cell}
          />
          <div className={`panel-body ${styles.body}`}>
            {report.days.map((day) => (
              <details key={day.date}>
                <summary>
                  {day.date} · {t.provenance}
                </summary>
                <p>
                  {t.native}: {dateLabel(day.native.dataThrough, locale)} ·{" "}
                  {day.native.quality.status}
                </p>
                <p>
                  {t.matomo}: {dateLabel(day.matomo.dataThrough, locale)} ·{" "}
                  {day.matomo.metricDefinition}
                </p>
                <p>
                  {t.visitors}:{" "}
                  {metricNumber(day.native.visitors, "visitors", locale)} /{" "}
                  {metricNumber(day.matomo.visitors, "visitors", locale)} ·{" "}
                  {t.conversions}:{" "}
                  {metricNumber(day.native.conversions, "conversions", locale)}{" "}
                  /{" "}
                  {metricNumber(day.matomo.conversions, "conversions", locale)}
                </p>
                {day.goalComparisons?.length ? (
                  <ul>
                    {day.goalComparisons.map((goal) => (
                      <li
                        key={`${goal.nativeGoalId}:${goal.nativeGoalRevision}`}
                      >
                        {goal.nativeGoalName ?? t.conversions} · v
                        {goal.nativeGoalRevision} / Matomo {goal.externalGoalId}
                        : {metricNumber(goal.native, "conversions", locale)} /{" "}
                        {metricNumber(goal.matomo, "conversions", locale)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <ul>
                  {[
                    ...new Set([...day.reasons, ...day.native.quality.reasons]),
                  ].map((reason) => (
                    <li key={reason}>{reasonText(reason, locale)}</li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </>
      ) : (
        report && <p className="panel-note">{t.noComparison}</p>
      )}
    </section>
  );
}
