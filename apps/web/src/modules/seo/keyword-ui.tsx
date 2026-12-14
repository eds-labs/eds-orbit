"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  KeywordMeasurement,
  Opportunity,
  SearchConsoleVisibility,
} from "./keyword-api";
import { keywordText } from "./keyword-labels";
import {
  SeoRequestError,
  SeoWorkspace,
  type SelectedWebsite,
} from "./workspace";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

export const uiLocale = (locale: Locale) =>
  locale === "de" ? "de-DE" : "en-GB";

export function numberLabel(locale: Locale, value: number | null | undefined) {
  return value == null
    ? "—"
    : new Intl.NumberFormat(uiLocale(locale), {
        maximumFractionDigits: 4,
      }).format(value);
}

export function usdLabel(locale: Locale, micros: number | null | undefined) {
  if (micros == null) return "—";
  return new Intl.NumberFormat(uiLocale(locale), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
}

export function dateLabel(locale: Locale, value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(uiLocale(locale), {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(date);
}

export function providerLabel(provider: string) {
  if (provider === "dataforseo") return "DataForSEO";
  if (provider === "google-search-console" || provider === "search-console")
    return "Google Search Console";
  return provider;
}

export function keywordIntentLabel(
  locale: Locale,
  intent: string | null | undefined,
) {
  const known = (
    ["informational", "navigational", "commercial", "transactional"] as const
  ).find((key) => key === intent);
  return known ? keywordText(locale)(known) : (intent ?? "—");
}

export function keywordFailure(
  code: string | undefined | null,
  locale: Locale,
  status?: number,
) {
  const t = keywordText(locale);
  if (code === "SEO_KEYWORD_PRICE_DRIFT") return t("providerPriceChanged");
  if (code === "SEO_KEYWORD_LANDING_PAGES_INVALID")
    return t("invalidLandingPages");
  if (code?.includes("BUDGET"))
    return t(
      /REQUIRED|MISSING|UNCONFIGURED/.test(code)
        ? "budgetNeeded"
        : "budgetReached",
    );
  if (code && /PROVIDER.*(DISABLED|CREDENTIAL|UNAVAILABLE)/.test(code))
    return t("providerDisabled");
  if (code && /ESTIMATE_CHANGED|QUOTE_EXPIRED/.test(code))
    return t("estimateChanged");
  if (code?.includes("UNCERTAIN")) return t("providerUncertain");
  if (status === 429 || code?.includes("LIMIT")) return t("providerLimited");
  if (status === 409) return t("conflict");
  if (status === 400 || status === 422) return t("invalid");
  return t("genericError");
}

export function useKeywordMutation() {
  const { locale } = useWorkspace();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  async function run<T>(task: () => Promise<T>): Promise<{ value: T } | null> {
    if (lock.current) return null;
    lock.current = true;
    setPending(true);
    setError(null);
    setSucceeded(false);
    try {
      const value = await task();
      setSucceeded(true);
      return { value };
    } catch (failure) {
      setError(
        keywordFailure(
          failure instanceof ApiError ? failure.code : undefined,
          locale,
          failure instanceof ApiError ? failure.status : undefined,
        ),
      );
      return null;
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return { run, pending, error, succeeded };
}

export function KeywordResourceState({
  state,
  path,
}: {
  state: Pick<
    ReturnType<typeof useResource>,
    "path" | "errorPath" | "error" | "refresh" | "loading"
  >;
  path: string | null;
}) {
  const { locale } = useWorkspace();
  if (!path) return null;
  if (state.errorPath === path && state.error)
    return <SeoRequestError error={state.error} retry={state.refresh} />;
  return state.loading || state.path !== path ? (
    <Loading label={keywordText(locale)("loading")} />
  ) : null;
}

export function KeywordIntelWorkspace({
  title,
  description,
  onWebsiteChange,
  children,
}: {
  title: string;
  description: string;
  onWebsiteChange?: (websiteId: string) => void;
  children: (value: SelectedWebsite) => ReactNode;
}) {
  const websiteId = useSearchParams()?.get("website") ?? undefined;
  return (
    <SeoWorkspace
      title={title}
      description={description}
      initialWebsiteId={websiteId}
      onWebsiteChange={onWebsiteChange}
      requireProperty={false}
      showPropertyPicker={false}
    >
      {children}
    </SeoWorkspace>
  );
}

export function KeywordMarketFields({
  country,
  language,
  onCountry,
  onLanguage,
  disabled,
}: {
  country: string;
  language: string;
  onCountry: (value: string) => void;
  onLanguage: (value: string) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-country`}>{t("country")}</FieldLabel>
        <Input
          id={`${id}-country`}
          value={country}
          required
          maxLength={2}
          pattern="[A-Za-z]{2}"
          placeholder={locale === "de" ? "DE" : "GB"}
          onChange={(event) =>
            onCountry(event.currentTarget.value.toUpperCase())
          }
          disabled={disabled}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-language`}>{t("language")}</FieldLabel>
        <Input
          id={`${id}-language`}
          value={language}
          required
          maxLength={16}
          pattern="[A-Za-z]{2,3}(?:\\x2D[A-Za-z0-9]{2,8})*"
          placeholder={locale}
          onChange={(event) =>
            onLanguage(event.currentTarget.value.toLowerCase())
          }
          disabled={disabled}
        />
      </Field>
    </>
  );
}

export function KeywordPager({
  offset,
  limit,
  total,
  onOffset,
  disabled,
}: {
  offset: number;
  limit: number;
  total: number;
  onOffset: (offset: number) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  if (!total && !offset) return null;
  return (
    <div className={styles.actions}>
      <span role="status">
        {numberLabel(locale, total ? offset + 1 : 0)}–
        {numberLabel(locale, Math.min(offset + limit, total))} /{" "}
        {numberLabel(locale, total)}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || offset === 0}
        onClick={() => onOffset(Math.max(0, offset - limit))}
      >
        {t("previous")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || offset + limit >= total}
        onClick={() => onOffset(offset + limit)}
      >
        {t("next")}
      </Button>
    </div>
  );
}

export function MeasurementSummary({
  measurement,
}: {
  measurement: KeywordMeasurement;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const metrics = [
    ["searchVolume", measurement.searchVolume],
    ["cpcUsd", measurement.cpcUsd],
    ["adsCompetition", measurement.adsCompetition],
    ["organicDifficulty", measurement.organicDifficulty],
  ] as const;
  return (
    <dl className={styles.details}>
      {metrics.map(([key, value]) => (
        <div key={key}>
          <dt>{t(key)}</dt>
          <dd>{numberLabel(locale, value)}</dd>
        </div>
      ))}
      <div>
        <dt>{t("intent")}</dt>
        <dd>{keywordIntentLabel(locale, measurement.intent)}</dd>
      </div>
      <div>
        <dt>{t("source")}</dt>
        <dd>{providerLabel(measurement.provider)}</dd>
      </div>
      <div>
        <dt>{t("observedAt")}</dt>
        <dd>{dateLabel(locale, measurement.observedAt)}</dd>
      </div>
      <div>
        <dt>{t("sourceUpdatedAt")}</dt>
        <dd>{dateLabel(locale, measurement.sourceUpdatedAt)}</dd>
      </div>
    </dl>
  );
}

export function SearchConsoleVisibilitySummary({
  visibility,
}: {
  visibility: SearchConsoleVisibility;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <dl className={styles.details}>
      <div>
        <dt>{t("source")}</dt>
        <dd>Google Search Console · {t("sitewide")}</dd>
      </div>
      <div>
        <dt>{t("averagePosition")}</dt>
        <dd>{numberLabel(locale, visibility.averagePosition)}</dd>
      </div>
      <div>
        <dt>{t("clicks")}</dt>
        <dd>{numberLabel(locale, visibility.clicks)}</dd>
      </div>
      <div>
        <dt>{t("impressions")}</dt>
        <dd>{numberLabel(locale, visibility.impressions)}</dd>
      </div>
      <div>
        <dt>{t("observedAt")}</dt>
        <dd>{dateLabel(locale, visibility.observedAt)}</dd>
      </div>
      <div>
        <dt>{t("searchedPeriod")}</dt>
        <dd>
          {dateLabel(locale, visibility.startDate)} –{" "}
          {dateLabel(locale, visibility.endDate)}
        </dd>
      </div>
    </dl>
  );
}

export function KeywordMonthlyHistory({
  monthly,
}: {
  monthly: KeywordMeasurement["monthlySearchVolumes"];
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  if (!monthly.length) return <p>{t("noTrends")}</p>;
  const points = monthly.toSorted((a, b) => a.month.localeCompare(b.month));
  const maximum = Math.max(
    1,
    ...points.flatMap(({ searchVolume }) => searchVolume ?? []),
  );
  return (
    <figure className={styles.chart} aria-label={t("monthly")}>
      <figcaption>{t("monthly")}</figcaption>
      <ul className={intel.months}>
        {points.map(({ month, searchVolume }) => (
          <li key={month}>
            <span>{month}</span>
            {searchVolume != null && (
              <meter
                aria-hidden="true"
                min={0}
                max={maximum}
                value={searchVolume}
              />
            )}
            <strong>{numberLabel(locale, searchVolume)}</strong>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function OpportunitySummary({
  opportunity,
}: {
  opportunity: Opportunity | null;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  if (!opportunity) return <p>{t("noOpportunity")}</p>;
  const factors = opportunity.factors;
  const labels = [
    "searchVolume",
    "organicDifficulty",
    "intent",
    "businessRelevance",
    "priority",
    "trend",
    "visibility",
    "dataQuality",
  ] as const;
  const trend = opportunity.trend;
  const percent = (value: number | null | undefined) =>
    value == null
      ? "—"
      : new Intl.NumberFormat(uiLocale(locale), {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(value);
  return (
    <div className={styles.form}>
      <dl className={styles.details}>
        <div>
          <dt>{t("opportunity")}</dt>
          <dd>{numberLabel(locale, opportunity.score)}</dd>
        </div>
        <div>
          <dt>{t("coverage")}</dt>
          <dd>
            <Badge>{t(opportunity.complete ? "complete" : "partial")}</Badge>
          </dd>
        </div>
        <div>
          <dt>{t("scoreVersion")}</dt>
          <dd>{opportunity.version}</dd>
        </div>
        {trend && (
          <>
            <div>
              <dt>{t("trend")}</dt>
              <dd>{trend.direction ? t(trend.direction) : "—"}</dd>
            </div>
            <div>
              <dt>{t("quarterChange")}</dt>
              <dd>{percent(trend.change)}</dd>
            </div>
            <div>
              <dt>{t("yearOverYear")}</dt>
              <dd>{percent(trend.yearOverYear)}</dd>
            </div>
            <div>
              <dt>{t("peakMonths")}</dt>
              <dd>{trend.peakMonths.join(", ") || "—"}</dd>
            </div>
          </>
        )}
      </dl>
      {(opportunity.quickWin || opportunity.highBusinessPotential) && (
        <div className={styles.actions}>
          {opportunity.quickWin && <Badge tone="blue">{t("quickWin")}</Badge>}
          {opportunity.highBusinessPotential && (
            <Badge tone="blue">{t("highBusinessPotential")}</Badge>
          )}
        </div>
      )}
      {factors.length > 0 && (
        <div
          className={styles.table}
          role="region"
          aria-label={t("opportunity")}
          tabIndex={0}
        >
          <table className="table-plain-head">
            <thead>
              <tr>
                <th scope="col">{t("factor")}</th>
                <th scope="col">{t("value")}</th>
                <th scope="col">{t("weight")}</th>
              </tr>
            </thead>
            <tbody>
              {factors.map(({ factor, weight, value }) => {
                const label = labels.find((label) => label === factor);
                return (
                  <tr key={factor}>
                    <th scope="row">{label ? t(label) : factor}</th>
                    <td>{percent(value)}</td>
                    <td>{percent(weight / 100)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function KeywordFeedback({
  error,
  saved,
}: {
  error: string | null;
  saved?: boolean;
}) {
  const { locale } = useWorkspace();
  return error ? (
    <Alert kind="error">{error}</Alert>
  ) : saved ? (
    <Alert kind="success">{keywordText(locale)("saved")}</Alert>
  ) : null;
}
