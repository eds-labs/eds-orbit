"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Skeleton } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { Locale } from "@/lib/i18n";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import { useDashboardWidgetResource } from "@/platform/dashboard/widget-loader";
import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { useShell } from "@/platform/shell/shell-context";
import { HomeCard } from "@/platform/ui/home-card";
import { WidgetResource } from "@/platform/ui/widget-resource";
import {
  dashboardWidgetFilters,
  getDashboardWidget,
  seoDashboardWidgetIds,
  type DashboardWidgetDefinition,
} from "../../../../../packages/studio/src/dashboard";
import { seoPath, type SeoOverview, type SeoWebsite } from "./api";
import { dateLabel, numberLabel, uiLocale } from "./keyword-ui";
import { strategyText } from "./strategy-labels";
import styles from "./seo.module.css";

type DashboardMetric = {
  id: string;
  status: "ready" | "limited" | "unavailable";
  value: number | null;
  unit:
    | "count"
    | "clicks"
    | "conversions"
    | "rank"
    | "percent"
    | "usd"
    | "date"
    | "days";
  source: string;
  asOf: string | null;
  items?: { label: string; value: number | null }[];
  coverage?: { importedDays: number; expectedDays: number };
  emptyReason?: keyof typeof emptyReasons;
};
type DashboardMetrics = { widgets: DashboardMetric[] };

const emptyReasons = {
  rank_comparison_missing: {
    de: "Für diesen Zeitraum fehlen vergleichbare Ranking-Messungen.",
    en: "No comparable ranking measurements for this period.",
  },
  competitors_missing: {
    de: "Für diese Website sind keine aktiven Wettbewerber hinterlegt.",
    en: "This website has no active competitors.",
  },
  competitor_comparison_missing: {
    de: "Für diesen Zeitraum fehlen vergleichbare Messungen der Wettbewerber.",
    en: "No comparable competitor measurements for this period.",
  },
  conversion_counts_missing: {
    de: "Die Quelle liefert keine vollständige Anzahl organischer Conversions.",
    en: "The source does not provide a complete count of organic conversions.",
  },
} satisfies Record<string, Record<Locale, string>>;

const sourceLabels: Readonly<Record<string, string>> = {
  "Orbit keyword opportunity score": "Orbit Keyword-Chancenbewertung",
  "DataForSEO rank tracking": "DataForSEO Rank-Tracking",
  "Orbit SEO audit": "Orbit SEO-Audit",
  "DataForSEO settled usage": "Abgerechnete DataForSEO-Nutzung",
  "Organic analytics": "Organische Analytics",
};
const itemLabelsByWidget: Readonly<Record<string, Record<string, string>>> = {
  "organic-performance": { Impressions: "Impressionen" },
  conversions: { Δ: "Veränderung" },
  goals: { Goals: "Ziele" },
  "content-pipeline": {
    backlog: "Vormerkungen",
    planned: "Geplant",
    ready: "Bereit",
    archived: "Archiviert",
  },
  "open-measures": { Open: "Offen" },
  "completed-measures": { Implemented: "Umgesetzt" },
  "provider-usage": { Requests: "Anfragen" },
  "data-freshness": {
    succeeded: "Synchronisiert",
    not_imported: "Kein Import",
    unconfigured: "Quelle nicht eingerichtet",
    failed: "Synchronisation fehlgeschlagen",
    unavailable: "Nicht verfügbar",
    blocked_dependency: "Verbindung prüfen",
  },
};
const datedWindow = /^(\d{4}-\d{2}-\d{2}) – (\d{4}-\d{2}-\d{2})$/;

function itemLabel(metric: DashboardMetric, label: string, locale: Locale) {
  const match = metric.id === "conversions" ? label.match(datedWindow) : null;
  if (match)
    return `${dateLabel(locale, match[1])} – ${dateLabel(locale, match[2])}`;
  if (label === "Δ") return locale === "de" ? "Veränderung" : "Change";
  return locale === "de"
    ? (itemLabelsByWidget[metric.id]?.[label] ?? label)
    : label;
}

const SeoDashboardWebsite = createContext<SeoWebsite | undefined>(undefined);

export function SeoDashboardWebsiteProvider({
  website,
  children,
}: {
  website: SeoWebsite;
  children: ReactNode;
}) {
  return (
    <SeoDashboardWebsite.Provider value={website}>
      {children}
    </SeoDashboardWebsite.Provider>
  );
}

function SeoDashboardWidget({
  definition,
}: {
  definition: DashboardWidgetDefinition;
}) {
  const website = useContext(SeoDashboardWebsite);
  const dashboard = useDashboardWidget();
  if (!dashboard) return null;
  return website ? (
    <SeoWebsiteWidget definition={definition} website={website} />
  ) : (
    <SeoProjectWidget definition={definition} />
  );
}

function SeoProjectWidget({
  definition,
}: {
  definition: DashboardWidgetDefinition;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const selectedWebsite = useSearchParams()?.get("website");
  const overview = useDashboardWidgetResource<SeoOverview>(seoPath(project.id));
  const websites = overview.data?.websites;
  const website =
    websites?.find(({ id }) => id === selectedWebsite) ??
    websites?.find(({ properties }) => properties.length) ??
    websites?.[0];
  const t = strategyText(locale);
  if (overview.denied) return null;
  if (website)
    return <SeoWebsiteWidget definition={definition} website={website} />;
  return (
    <HomeCard
      id={definition.id}
      title={definition.title[locale]}
      href={hrefOf(definition.routeKey)}
    >
      {overview.error ? (
        <Alert kind="error">{t("genericError")}</Alert>
      ) : websites ? (
        <p>{t("none")}</p>
      ) : (
        <Skeleton />
      )}
    </HomeCard>
  );
}

function SeoWebsiteWidget({
  definition,
  website,
}: {
  definition: DashboardWidgetDefinition;
  website: SeoWebsite;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const widget = useDashboardWidget()!;
  const t = strategyText(locale);
  const filters = dashboardWidgetFilters(widget.instance, widget.filters);
  const params = new URLSearchParams({
    websiteId: website.id,
    period: filters.period === "7d" ? "7" : "28",
  });
  const href = `${hrefOf(definition.routeKey)}?${new URLSearchParams({ website: website.id })}`;
  function format(metric: DashboardMetric, value: number | null) {
    if (metric.unit === "date") return dateLabel(locale, metric.asOf);
    if (value == null) return "—";
    if (metric.unit === "usd")
      return new Intl.NumberFormat(uiLocale(locale), {
        style: "currency",
        currency: "USD",
      }).format(value);
    if (metric.unit === "clicks")
      return `${numberLabel(locale, value)} ${locale === "de" ? "Klicks" : "clicks"}`;
    if (metric.unit === "percent") return `${numberLabel(locale, value)} %`;
    if (metric.unit === "days")
      return `${numberLabel(locale, value)} ${locale === "de" ? "Tage" : "days"}`;
    return numberLabel(locale, value);
  }

  return (
    <WidgetResource<DashboardMetrics>
      id={definition.id}
      title={definition.title[locale]}
      href={href}
      path={seoPath(project.id, `/strategy/dashboard?${params}`)}
    >
      {({ widgets }) => {
        const metric = widgets.find(({ id }) => `seo.${id}` === definition.id);
        const rows = metric?.items ?? [];
        const maximum = Math.max(
          1,
          ...rows
            .filter(({ label }) => datedWindow.test(label))
            .map(({ value }) => value ?? 0),
        );
        return (
          <>
            <p className="muted">{website.name}</p>
            {metric?.status === "limited" && <Badge>{t("limited")}</Badge>}
            {!metric || metric.status === "unavailable" ? (
              <p>
                {metric?.emptyReason
                  ? (emptyReasons[metric.emptyReason]?.[locale] ?? t("none"))
                  : t("none")}
              </p>
            ) : (
              <p className={styles.widgetMetric}>
                {format(metric, metric.value)}
              </p>
            )}
            {metric?.coverage && (
              <p className="muted">
                {locale === "de"
                  ? `${metric.coverage.importedDays} von ${metric.coverage.expectedDays} Tagen importiert`
                  : `${metric.coverage.importedDays} of ${metric.coverage.expectedDays} days imported`}
              </p>
            )}
            {metric && rows.length > 0 && (
              <ul className={styles.list}>
                {rows.map(({ label, value }, index) => (
                  <li key={`${label}:${index}`} className={styles.widgetItem}>
                    <span>{itemLabel(metric, label, locale)}</span>
                    {value !== null && (
                      <strong>{numberLabel(locale, value)}</strong>
                    )}
                    {metric.id === "conversions" &&
                      datedWindow.test(label) &&
                      value !== null && (
                        <span className={styles.widgetTrend} aria-hidden="true">
                          <span
                            style={{
                              inlineSize: `${(100 * value) / maximum}%`,
                            }}
                          />
                        </span>
                      )}
                  </li>
                ))}
              </ul>
            )}
            {metric && (
              <p className="muted">
                {locale === "de"
                  ? (sourceLabels[metric.source] ?? metric.source)
                  : metric.source}
                {metric.asOf && metric.unit !== "date" && (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={metric.asOf}>
                      {dateLabel(locale, metric.asOf)}
                    </time>
                  </>
                )}
              </p>
            )}
          </>
        );
      }}
    </WidgetResource>
  );
}

export const seoDashboardContributions = seoDashboardWidgetIds.map((id) => {
  const definition = getDashboardWidget(id)!;
  return studioWidgetContribution(id, function SeoWidget() {
    return <SeoDashboardWidget definition={definition} />;
  });
});
