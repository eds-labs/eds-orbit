"use client";

import { useId, type FormEventHandler, type ReactNode } from "react";
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  analyticsPath,
  conversionText,
  dateLabel,
  metricNumber,
  reasonText,
  reportText,
} from "./presentation";
import {
  attributionReason,
  attributionText,
  channelLabel,
} from "./attribution-labels";
import { campaignCatalogPath, type CampaignSummary } from "./campaign-links";
import { exactCurrencyValue } from "./conversions";
import {
  attributionDimensions,
  attributionModels,
  type AnalyticsAttributionRow,
  type AnalyticsSiteAttributionReport,
} from "../../../../../packages/module-contracts/src/analytics-attribution";
import styles from "./website-analytics.module.css";

export { attributionDimensions, attributionModels };
export type AttributionModel = (typeof attributionModels)[number];
export type AttributionDimension = (typeof attributionDimensions)[number];

export type AttributionFilters = {
  model: AttributionModel;
  dimension: AttributionDimension;
  campaignId: string;
  macroGoalId: string;
};
export const defaultAttributionFilters: AttributionFilters = {
  model: "last_non_direct",
  dimension: "campaign",
  campaignId: "",
  macroGoalId: "",
};

export type AttributionReport = AnalyticsSiteAttributionReport;

export function moduleAttributionQuery(filters: AttributionFilters | null) {
  if (!filters) return {};
  return {
    attributionModel: filters.model,
    attributionDimension: filters.dimension,
    ...(filters.campaignId && { campaignId: filters.campaignId }),
  };
}

export function AttributionFields({
  projectId,
  siteId,
  selection,
  locale,
  onChange,
  includeMacroGoal = false,
  fixedModel = false,
}: {
  projectId: string;
  siteId?: string;
  selection: AttributionFilters;
  locale: Locale;
  onChange(next: AttributionFilters): void;
  includeMacroGoal?: boolean;
  fixedModel?: boolean;
}) {
  const id = useId();
  const t = attributionText(locale);
  const catalogPath = siteId ? campaignCatalogPath(projectId, siteId) : null;
  const catalog = useResource<{ campaigns: CampaignSummary[] }>(catalogPath);
  const campaigns =
    catalog.path === catalogPath && !catalog.error
      ? (catalog.data?.campaigns ?? [])
      : [];
  const goalPath =
    siteId && includeMacroGoal
      ? analyticsPath(projectId, `/sites/${encodeURIComponent(siteId)}/goals`)
      : null;
  const goalCatalog = useResource<{
    goals: {
      id: string;
      name: string;
      classification?: string;
      kind: string;
    }[];
  }>(goalPath);
  const goals =
    goalCatalog.path === goalPath && !goalCatalog.error
      ? (goalCatalog.data?.goals.filter(
          (goal) => goal.classification === "macro" && goal.kind === "business",
        ) ?? [])
      : [];
  return (
    <>
      {!fixedModel && (
        <Field>
          <FieldLabel htmlFor={`${id}-model`}>{t("model")}</FieldLabel>
          <select
            id={`${id}-model`}
            value={selection.model}
            aria-describedby={`${id}-model-hint`}
            onChange={(event) =>
              onChange({
                ...selection,
                model: event.target.value as AttributionModel,
              })
            }
          >
            {attributionModels.map((model) => (
              <option key={model} value={model}>
                {t(model)}
              </option>
            ))}
          </select>
          <p id={`${id}-model-hint`} className="field-hint">
            {t(`${selection.model}_hint`)}
          </p>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-dimension`}>{t("dimension")}</FieldLabel>
        <select
          id={`${id}-dimension`}
          value={selection.dimension}
          onChange={(event) =>
            onChange({
              ...selection,
              dimension: event.target.value as AttributionDimension,
            })
          }
        >
          {attributionDimensions.map((dimension) => (
            <option key={dimension} value={dimension}>
              {t(dimension)}
            </option>
          ))}
        </select>
      </Field>
      {(siteId || selection.campaignId) && (
        <Field>
          <FieldLabel htmlFor={`${id}-campaign`}>{t("campaign")}</FieldLabel>
          <select
            id={`${id}-campaign`}
            value={selection.campaignId}
            onChange={(event) =>
              onChange({ ...selection, campaignId: event.target.value })
            }
          >
            <option value="">{t("allCampaigns")}</option>
            {selection.campaignId &&
              !campaigns.some(
                (campaign) => campaign.id === selection.campaignId,
              ) && (
                <option value={selection.campaignId}>
                  {selection.campaignId}
                </option>
              )}
            {campaigns.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.label} · {campaign.id}
              </option>
            ))}
          </select>
        </Field>
      )}
      {goalPath && (
        <Field>
          <FieldLabel htmlFor={`${id}-goal`}>{t("macroGoal")}</FieldLabel>
          <select
            id={`${id}-goal`}
            value={selection.macroGoalId}
            onChange={(event) =>
              onChange({ ...selection, macroGoalId: event.target.value })
            }
          >
            <option value="">{t("allGoals")}</option>
            {selection.macroGoalId &&
              !goals.some((goal) => goal.id === selection.macroGoalId) && (
                <option value={selection.macroGoalId}>
                  {selection.macroGoalId}
                </option>
              )}
            {goals.map((goal) => (
              <option key={goal.id} value={goal.id}>
                {goal.name}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

export function AttributionDates({
  startDate,
  endDate,
  locale,
  onChange,
}: {
  startDate: string;
  endDate: string;
  locale: Locale;
  onChange(next: { startDate: string; endDate: string }): void;
}) {
  const id = useId();
  const t = reportText(locale);
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-start`}>{t.start}</FieldLabel>
        <Input
          id={`${id}-start`}
          type="date"
          required
          value={startDate}
          onChange={(event) =>
            onChange({ startDate: event.target.value, endDate })
          }
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-end`}>{t.end}</FieldLabel>
        <Input
          id={`${id}-end`}
          type="date"
          required
          value={endDate}
          onChange={(event) =>
            onChange({ startDate, endDate: event.target.value })
          }
        />
      </Field>
    </>
  );
}

export function AttributionReportForm({
  children,
  locale,
  disabled,
  onSubmit,
}: {
  children: ReactNode;
  locale: Locale;
  disabled?: boolean;
  onSubmit: FormEventHandler<HTMLFormElement>;
}) {
  return (
    <form className={styles.filters} onSubmit={onSubmit}>
      {children}
      <Button type="submit" disabled={disabled}>
        {attributionText(locale)("analysis")}
      </Button>
    </form>
  );
}

export function AttributionFacts({
  report,
  locale,
  activeCampaign,
  onCampaignChange,
}: {
  report: AttributionReport;
  locale: Locale;
  activeCampaign?: string;
  onCampaignChange?(campaignId: string): void;
}) {
  const t = attributionText(locale);
  const rt = reportText(locale);
  const ct = conversionText(locale);
  const format = (count: number | null) =>
    metricNumber(count, "events", locale);
  return (
    <div className={styles.body}>
      <div>
        <Badge>{rt[report.quality.status]}</Badge>
        <p className="field-hint">
          {rt.sourceName} · {report.metricDefinition} · {t(report.model)} ·{" "}
          {report.period.startDate} – {report.period.endDate} ·{" "}
          {report.period.timezone}
        </p>
        <p className="field-hint">
          {t("dataThrough")} · {dateLabel(report.dataThrough, locale)}
        </p>
        {report.model !== "session_source" && (
          <p className="field-hint">
            {t("lookback")} · {report.lookbackDays} {t("days")}
          </p>
        )}
      </div>
      {activeCampaign && onCampaignChange && (
        <div className={styles.actions}>
          <Badge>{activeCampaign}</Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onCampaignChange("")}
          >
            {t("clearCampaign")}
          </Button>
        </div>
      )}
      {report.rows.length ? (
        <div
          className={`table-wrap ${styles.scroll}`}
          tabIndex={0}
          role="region"
          aria-label={t(report.dimension)}
        >
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t(report.dimension)}</th>
                {report.dimension === "campaign" && (
                  <th scope="col">{t("channel")}</th>
                )}
                <th scope="col">{rt.visitorsMetric}</th>
                <th scope="col">{rt.sessions}</th>
                <th scope="col">{rt.pageviews}</th>
                <th scope="col">{t("events")}</th>
                <th scope="col">{ct.micro}</th>
                <th scope="col">{ct.macro}</th>
                <th scope="col">
                  {ct.macro} · {ct.rate}
                </th>
                <th scope="col">{ct.grossPaid}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className={styles.rowLabel}>
                    <AttributionRowValue
                      row={row}
                      dimension={report.dimension}
                      locale={locale}
                      onCampaignChange={
                        !activeCampaign ? onCampaignChange : undefined
                      }
                    />
                  </th>
                  {report.dimension === "campaign" && (
                    <td>{channelLabel(row.channel, locale)}</td>
                  )}
                  <td>{format(row.visitors)}</td>
                  <td>{format(row.sessions)}</td>
                  <td>{format(row.pageviews)}</td>
                  <td>{format(row.events)}</td>
                  <td>{format(row.microConversions)}</td>
                  <td>{format(row.macroConversions)}</td>
                  <td>
                    {metricNumber(
                      row.macroConversionRate,
                      "bounceRate",
                      locale,
                    )}
                  </td>
                  <td>
                    {row.grossPaidByCurrency.length
                      ? row.grossPaidByCurrency.map((value) => (
                          <div
                            key={`${value.currency}:${value.minorUnitExponent}`}
                          >
                            {exactCurrencyValue(value, locale)}
                          </div>
                        ))
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{rt.noRows}</p>
      )}
      {report.totalRows > report.rows.length && (
        <p className="field-hint">
          {report.rows.length} {t("shownRows")} {report.totalRows}
        </p>
      )}
      <p className="field-hint">{rt.observedHint}</p>
      {!!report.quality.reasons.length && (
        <details>
          <summary>{rt.limitations}</summary>
          <ul>
            {report.quality.reasons.map((reason) => (
              <li key={reason}>
                {attributionReason(reason, locale) ??
                  reasonText(reason, locale)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function AttributionRowValue({
  row,
  dimension,
  locale,
  onCampaignChange,
}: {
  row: AnalyticsAttributionRow;
  dimension: AttributionDimension;
  locale: Locale;
  onCampaignChange?(campaignId: string): void;
}) {
  const t = attributionText(locale);
  const campaignId = dimension === "campaign" ? row.campaignId : null;
  if (campaignId) {
    return (
      <>
        {onCampaignChange ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onCampaignChange(campaignId)}
          >
            {row.label}
          </Button>
        ) : (
          row.label
        )}
        <p className="field-hint">{campaignId}</p>
      </>
    );
  }
  if (dimension === "source" && row.channel) {
    return [channelLabel(row.channel, locale), row.platform]
      .filter(Boolean)
      .join(" · ");
  }
  if (row.key === "unknown") return t("unknown");
  if (row.key === "unattributed") return t("unattributed");
  if (dimension === "country" && /^[A-Z]{2}$/.test(row.key)) {
    return (
      new Intl.DisplayNames(locale, { type: "region" }).of(row.key) ?? row.label
    );
  }
  return row.label;
}
