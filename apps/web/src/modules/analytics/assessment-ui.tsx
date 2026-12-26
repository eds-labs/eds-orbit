"use client";
import type { ReactNode } from "react";
import { Badge, Button, Field, FieldLabel, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { analyticsSiteLabel, type AnalyticsSite } from "./api";
import type { AssessmentPeriod } from "./assessment-api";
import { assessmentReason, assessmentText } from "./assessment-labels";
import { reportText } from "./report-labels";
import type { MetricDefinition } from "./report-api";
import styles from "./reports.module.css";

export type AssessmentSelection = AssessmentPeriod & {
  siteId: string;
  metricDefinition: MetricDefinition;
};

export function AssessmentFields({
  sites, selection, locale, onChange,
}: {
  sites: AnalyticsSite[];
  selection: AssessmentSelection;
  locale: Locale;
  onChange(next: AssessmentSelection): void;
}) {
  const t = assessmentText(locale);
  const versions = reportText(locale);
  return (
    <>
      <Field>
        <FieldLabel htmlFor="assessment-site">{t.site}</FieldLabel>
        <select
          id="assessment-site"
          required
          value={selection.siteId}
          onChange={(event) => onChange({ ...selection, siteId: event.target.value })}
        >
          {!selection.siteId && <option value="">{t.site}</option>}
          {selection.siteId && !sites.some((site) => site.id === selection.siteId) && (
            <option value={selection.siteId} disabled>{t.unknownSite}</option>
          )}
          {sites.map((site) => (
            <option key={site.id} value={site.id}>{analyticsSiteLabel(site, locale)}</option>
          ))}
        </select>
      </Field>
      <Field>
        <FieldLabel htmlFor="assessment-start">{t.start}</FieldLabel>
        <Input
          id="assessment-start"
          type="date"
          required
          value={selection.startDate}
          onChange={(event) => onChange({ ...selection, startDate: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="assessment-end">{t.end}</FieldLabel>
        <Input
          id="assessment-end"
          type="date"
          required
          value={selection.endDate}
          onChange={(event) => onChange({ ...selection, endDate: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="assessment-version">{t.version}</FieldLabel>
        <select
          id="assessment-version"
          value={selection.metricDefinition}
          onChange={(event) => onChange({
            ...selection,
            metricDefinition: event.target.value === "orbit-native-v1" ? "orbit-native-v1" : "orbit-native-v2",
          })}
        >
          <option value="orbit-native-v1">{versions.standardMetrics}</option>
          <option value="orbit-native-v2">{versions.browserMetrics}</option>
        </select>
      </Field>
    </>
  );
}

export function AssessmentTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={`table-wrap ${styles.scroll}`} tabIndex={0} role="region" aria-label={label}>
      <table className="table">{children}</table>
    </div>
  );
}

export function AssessmentStatus({ state, locale }: { state: string; locale: Locale }) {
  const t = assessmentText(locale);
  const tone =
    ["healthy", "ready", "ok", "complete", "comparable", "observed"].includes(state) ? "success"
      : ["partial", "limited", "stale", "non_comparable"].includes(state) ? "warning"
        : ["offline", "error", "failed"].includes(state) ? "danger" : "neutral";
  return <Badge tone={tone}>{t.states[state] ?? state}</Badge>;
}

export function AssessmentReasons({ reasons, locale }: { reasons: string[]; locale: Locale }) {
  if (!reasons.length) return null;
  return (
    <details className={styles.quality}>
      <summary>{assessmentText(locale).reasons}</summary>
      <ul>
        {[...new Set(reasons)].map((reason) => <li key={reason}>{assessmentReason(reason, locale)}</li>)}
      </ul>
    </details>
  );
}

export function NumberOrMissing({
  value, locale, unit, sign = false,
}: {
  value: number | null | undefined;
  locale: Locale;
  unit?: "seconds" | "ratio" | "points";
  sign?: boolean;
}) {
  const t = assessmentText(locale);
  if (value == null || !Number.isFinite(value)) {
    return <><span aria-hidden="true">{t.none}</span><span className="sr-only">{t.unmeasured}</span></>;
  }
  const format = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    signDisplay: sign ? "exceptZero" : "auto",
    style: unit === "ratio" ? "percent" : "decimal",
  }).format(value);
  return <>{format}{unit === "seconds" ? " s" : unit === "points" ? " pp" : ""}</>;
}

export function AssessmentPagination({
  offset, limit, total, onChange, locale,
}: {
  offset: number;
  limit: number;
  total: number;
  onChange(offset: number): void;
  locale: Locale;
}) {
  const t = assessmentText(locale);
  if (total <= limit) return null;
  return (
    <div className={styles.actions}>
      <Button variant="outline" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
        {t.firstBack}
      </Button>
      <p className="field-hint" aria-live="polite">
        {t.displayRange} {offset + 1}–{Math.min(total, offset + limit)} {t.of} {total}
      </p>
      <Button variant="outline" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>
        {t.next}
      </Button>
    </div>
  );
}
