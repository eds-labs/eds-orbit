"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, useResource } from "@/lib/api";
import { validRange, type SeoPeriod } from "./api";
import {
  dateLabel,
  KeywordIntelWorkspace,
  KeywordResourceState,
  numberLabel,
  uiLocale,
} from "./keyword-ui";
import {
  conversionMetrics,
  seoAnalyticsPath,
  type ConversionMapping,
} from "./strategy-api";
import { strategyText, strategyViews } from "./strategy-labels";
import {
  formValue,
  StrategyDefinitionList,
  StrategyEditor,
  StrategyFormActions,
  StrategyInput,
  StrategySelect,
  useStrategyMutation,
} from "./strategy-ui";
import type { SelectedWebsite } from "./workspace";
import { SeoAttribution } from "./strategy-attribution";
import styles from "./seo.module.css";

type Coverage = {
  expectedDays: number;
  importedDays: number;
  missingDays: string[];
};
type SourceState =
  | "unconfigured"
  | "auth_error"
  | "permission_denied"
  | "not_imported"
  | "partial"
  | "no_traffic"
  | "stale"
  | "complete";
type MeasuringSource = {
  state: SourceState;
  period: SeoPeriod;
  timezone: string | null;
  coverage: Coverage | null;
  dataThrough: string | null;
  warnings: string[];
};
type Analytics = {
  searchConsole: MeasuringSource & {
    clicks: number | null;
    impressions: number | null;
    pageCoverage: "returned_rows" | "not_imported" | "unavailable";
    pageFetchedAt: string | null;
  };
  analytics: MeasuringSource & {
    source: string | null;
    attribution: string | null;
    visits: number | null;
    pageViews: number | null;
    conversions: number | null;
    conversionRate: number | null;
    pageCoverage: Coverage | null;
  };
  landingPages: {
    url: string;
    googleClicks: number | null;
    googleImpressions: number | null;
    organicEntryVisits: number | null;
  }[];
  goals: {
    mapping: ConversionMapping;
    visits: number | null;
    convertedVisits: number | null;
    conversions: number | null;
    rate: number | null;
    coverage: Coverage;
    state: SourceState;
    attribution: string | null;
  }[];
  warnings: string[];
};
type GoalCatalog = {
  source: string | null;
  state: SourceState;
  options: { externalGoalId: string; label: string }[];
  mappings: ConversionMapping[];
};

const labels = {
  period: ["Period", "Zeitraum"],
  timezone: ["Time zone", "Zeitzone"],
  imported: ["Imported days", "Importierte Tage"],
  attribution: ["Attribution", "Attribution"],
  apply: ["Apply filters", "Filter anwenden"],
  reset: ["Use source defaults", "Quellenzeiträume verwenden"],
  invalid: [
    "Select a date range of up to 90 days.",
    "Wähle einen Zeitraum von höchstens 90 Tagen.",
  ],
  organicVisits: ["Organic visits", "Organische Besuche"],
  organicEntryVisits: ["Organic entry visits", "Organische Einstiegsbesuche"],
  pageViews: ["Page views", "Seitenaufrufe"],
  conversions: ["Conversions", "Conversions"],
  convertedVisits: ["Visits with a conversion", "Besuche mit Conversion"],
  page: ["Landing page URL", "Landingpage-URL"],
  landing: ["Landing page performance", "Landingpage-Performance"],
  goalPerformance: [
    "Performance by mapped goal",
    "Performance nach zugeordnetem Ziel",
  ],
  goalMappings: ["Goal mappings", "Zielzuordnungen"],
  providerGoal: ["Provider goal", "Provider-Ziel"],
  category: ["Category", "Kategorie"],
  entry: ["Conversion entry URL", "Conversion-Einstiegs-URL"],
  mapping: ["Map a goal", "Ziel zuordnen"],
  mappingHelp: [
    "Choose a goal from the authorized analytics provider. The optional entry URL identifies an entry point for reporting.",
    "Wähle ein Ziel aus dem freigegebenen Analytics-Provider. Die optionale URL kennzeichnet einen Einstiegspunkt für die Berichterstattung.",
  ],
  sitewide: [
    "The landing page filter applies to the landing page table. Search and conversion totals describe the full website.",
    "Der Landingpage-Filter gilt für die Landingpage-Tabelle. Die Such- und Conversion-Summen beziehen sich auf die gesamte Website.",
  ],
  sourceNote: [
    "Search Console summarizes clicks on Google results. Analytics counts visits classified as organic by the provider. Both sources report aggregated data.",
    "Die Search Console summiert Klicks auf Google-Suchergebnisse. Analytics zählt Besuche, die der Provider als organisch einstuft. Beide Quellen liefern aggregierte Daten.",
  ],
  archive: ["Archive goal mapping", "Zielzuordnung archivieren"],
  archiveHelp: [
    "This mapping will be removed from future reporting. Its historical reference is retained.",
    "Diese Zuordnung entfällt für künftige Berichte. Ihre historische Referenz bleibt erhalten.",
  ],
  unavailable: [
    "There are no authorized provider goals available for mapping.",
    "Für die Zuordnung sind keine freigegebenen Provider-Ziele verfügbar.",
  ],
  complete: ["Complete", "Vollständig"],
  unconfigured: ["Source not configured", "Quelle nicht eingerichtet"],
  auth_error: ["Authentication problem", "Authentifizierungsproblem"],
  permission_denied: [
    "Source access unavailable",
    "Kein Zugriff auf die Quelle",
  ],
  not_imported: ["No imported data", "Keine importierten Daten"],
  partial: ["Partial coverage", "Teilweise Abdeckung"],
  no_traffic: ["Measured without traffic", "Gemessen ohne Traffic"],
  stale: ["Stored data is stale", "Gespeicherte Daten sind veraltet"],
  returned_rows: [
    "Google returned landing page rows",
    "Google hat Landingpage-Zeilen geliefert",
  ],
  pageUnavailable: [
    "Google landing page data is unavailable for this period.",
    "Google-Landingpage-Daten sind für diesen Zeitraum nicht verfügbar.",
  ],
  sourceIssues: ["Data source notices", "Hinweise zu Datenquellen"],
} as const;
type Copy = ReturnType<typeof copy>;
const copy = (locale: "de" | "en") => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

export function SeoAnalyticsPage() {
  const { locale } = useWorkspace();
  const linked = useSearchParams();
  const linkedWebsite = linked?.get("website");
  const linkedPage = linked?.get("page");
  let initialPage: string | undefined;
  if (linkedPage) {
    try {
      const url = new URL(linkedPage);
      if (
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password
      )
        initialPage = url.href;
    } catch {
      initialPage = undefined;
    }
  }
  return (
    <KeywordIntelWorkspace
      title={strategyViews.analytics[locale]}
      description={strategyText(locale)("analyticsDescription")}
    >
      {(selection) => (
        <AnalyticsWorkspace
          {...selection}
          initialPage={
            selection.website.id === linkedWebsite ? initialPage : undefined
          }
        />
      )}
    </KeywordIntelWorkspace>
  );
}

function AnalyticsWorkspace({
  website,
  canManage,
  initialPage,
}: SelectedWebsite & { initialPage?: string }) {
  const { project, locale } = useWorkspace();
  const t = strategyText(locale);
  const c = copy(locale);
  const base = seoAnalyticsPath(project.id, website.id);
  const [report, setReport] = useState<{ dates?: SeoPeriod; page?: string }>({
    page: initialPage,
  });
  const [validation, setValidation] = useState("");
  const [editor, setEditor] = useState<ConversionMapping | "new" | null>(null);
  const [archive, setArchive] = useState<ConversionMapping | null>(null);
  const [formKey, setFormKey] = useState(0);
  const params = new URLSearchParams({
    ...report.dates,
    ...(report.page ? { page: report.page } : {}),
  });
  const path = params.size ? `${base}?${params}` : base;
  const result = useResource<Analytics>(path);
  const catalogPath = `${base}/goals`;
  const goalCatalog = useResource<GoalCatalog>(catalogPath);
  const catalog =
    goalCatalog.path === catalogPath && !goalCatalog.error
      ? goalCatalog.data
      : null;
  const data = result.path === path && !result.error ? result.data : null;
  const mappingsChanged = () => {
    goalCatalog.refresh();
    result.refresh();
  };

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const startDate = formValue(data, "startDate");
    const endDate = formValue(data, "endDate");
    const page = formValue(data, "page");
    if ((startDate || endDate) && !validRange(startDate, endDate)) {
      setValidation(c("invalid"));
      return;
    }
    setValidation("");
    setReport({
      ...(startDate && endDate ? { dates: { startDate, endDate } } : {}),
      ...(page ? { page } : {}),
    });
  }

  return (
    <>
      <form className={`card ${styles.form}`} key={formKey} onSubmit={filter}>
        <div className={styles.fields}>
          <StrategyInput
            type="date"
            name="startDate"
            label={t("startDate")}
            defaultValue={report.dates?.startDate}
          />
          <StrategyInput
            type="date"
            name="endDate"
            label={t("endDate")}
            defaultValue={report.dates?.endDate}
          />
          <StrategyInput
            type="url"
            name="page"
            label={c("page")}
            defaultValue={report.page}
            placeholder={website.url}
          />
        </div>
        {validation && <Alert kind="error">{validation}</Alert>}
        <div className={styles.actions}>
          <Button type="submit">{c("apply")}</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setValidation("");
              setReport({});
              setFormKey((key) => key + 1);
            }}
          >
            {c("reset")}
          </Button>
        </div>
      </form>
      <KeywordResourceState state={result} path={path} />
      {data && <AnalyticsResults data={data} reportPage={report.page} />}
      {data?.analytics.source === "native" && data.analytics.state !== "permission_denied" && (
        <SeoAttribution
          key={`${website.id}:${path}`}
          websiteId={website.id}
          period={data.analytics.period}
          page={report.page}
        />
      )}
      <section className={`card ${styles.form}`} aria-label={c("goalMappings")}>
        <div className={styles.row}>
          <h2>{c("goalMappings")}</h2>
          {canManage && catalog && catalog.options.length > 0 && (
            <Button onClick={() => setEditor("new")}>{c("mapping")}</Button>
          )}
        </div>
        <KeywordResourceState state={goalCatalog} path={catalogPath} />
        {catalog && (
          <>
            {canManage && !catalog.options.length && (
              <Alert>
                {c("unavailable")} {c(catalog.state)}
              </Alert>
            )}
            {catalog.mappings.length ? (
              <ul className={styles.list}>
                {catalog.mappings.map((mapping) => (
                  <li className={styles.row} key={mapping.id}>
                    <div className={styles.record}>
                      <strong>{mapping.label}</strong>
                      <span className="muted">
                        {[t(mapping.category), mapping.entryUrl]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    {canManage && (
                      <div className={styles.actions}>
                        {catalog.options.some(
                          ({ externalGoalId }) =>
                            externalGoalId === mapping.externalGoalId,
                        ) && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditor(mapping)}
                          >
                            {t("edit")}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setArchive(mapping)}
                        >
                          {t("archive")}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("noRecords")}</p>
            )}
          </>
        )}
      </section>
      {editor && catalog && (
        <MappingEditor
          base={catalogPath}
          catalog={catalog}
          existing={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            mappingsChanged();
          }}
        />
      )}
      {archive && (
        <ArchiveMapping
          base={catalogPath}
          mapping={archive}
          onClose={() => setArchive(null)}
          onSaved={() => {
            setArchive(null);
            mappingsChanged();
          }}
        />
      )}
    </>
  );
}

function CoverageDetails({
  coverage,
  c,
}: {
  coverage: Coverage | null;
  c: Copy;
}) {
  if (!coverage) return "—";
  return (
    <>
      {coverage.importedDays} / {coverage.expectedDays}
      {coverage.missingDays.length > 0 && (
        <details>
          <summary>{c("partial")}</summary>
          <p>{coverage.missingDays.join(", ")}</p>
        </details>
      )}
    </>
  );
}

function AnalyticsResults({
  data,
  reportPage,
}: {
  data: Analytics;
  reportPage?: string;
}) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const c = copy(locale);
  const { searchConsole, analytics, landingPages, goals } = data;
  const localNumber = (value: number | null) => numberLabel(locale, value);
  const percent = (value: number | null) =>
    value == null
      ? "—"
      : new Intl.NumberFormat(uiLocale(locale), {
          style: "percent",
          maximumFractionDigits: 2,
        }).format(value);
  function sourceDetails(source: MeasuringSource): [string, React.ReactNode][] {
    return [
      [
        c("period"),
        `${dateLabel(locale, source.period.startDate)} – ${dateLabel(locale, source.period.endDate)}`,
      ],
      [c("timezone"), source.timezone],
      [
        c("imported"),
        <CoverageDetails key="coverage" coverage={source.coverage} c={c} />,
      ],
      [t("latestMeasurement"), dateLabel(locale, source.dataThrough)],
    ];
  }
  const warnings = [
    ...new Set([
      ...data.warnings,
      ...analytics.warnings,
      ...searchConsole.warnings,
    ]),
  ];
  return (
    <>
      <p className="muted">{c("sourceNote")}</p>
      {reportPage && <Alert>{c("sitewide")}</Alert>}
      <div className={styles.chartGrid}>
        <section className={`card ${styles.form}`}>
          <div className={styles.actions}>
            <h2>Google Search Console</h2>
            <Badge>{c(searchConsole.state)}</Badge>
          </div>
          <StrategyDefinitionList
            entries={[
              [t("organic_clicks"), localNumber(searchConsole.clicks)],
              [
                t("organic_impressions"),
                localNumber(searchConsole.impressions),
              ],
              ...sourceDetails(searchConsole),
            ]}
          />
        </section>
        <section className={`card ${styles.form}`}>
          <div className={styles.actions}>
            <h2>
              {analytics.source?.toLowerCase() === "matomo"
                ? "Matomo"
                : (analytics.source ?? "Analytics")}
            </h2>
            <Badge>{c(analytics.state)}</Badge>
          </div>
          <StrategyDefinitionList
            entries={[
              [c("organicVisits"), localNumber(analytics.visits)],
              [c("pageViews"), localNumber(analytics.pageViews)],
              [c("conversions"), localNumber(analytics.conversions)],
              [t("conversion_rate"), percent(analytics.conversionRate)],
              [c("attribution"), analytics.attribution],
              ...sourceDetails(analytics),
            ]}
          />
        </section>
      </div>
      <section className={`card ${styles.form}`}>
        <h2>{c("landing")}</h2>
        <p className="muted">
          {searchConsole.pageCoverage === "returned_rows"
            ? c("returned_rows")
            : c("pageUnavailable")}
        </p>
        {analytics.pageCoverage && (
          <p className="muted">
            {c("imported")} ·{" "}
            <CoverageDetails coverage={analytics.pageCoverage} c={c} />
          </p>
        )}
        {landingPages.length ? (
          <div
            className={styles.table}
            tabIndex={0}
            role="region"
            aria-label={c("landing")}
          >
            <table>
              <thead>
                <tr>
                  {[
                    t("landing_page"),
                    t("organic_clicks"),
                    t("organic_impressions"),
                    c("organicEntryVisits"),
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {landingPages.map((row) => (
                  <tr key={row.url}>
                    <th scope="row">{row.url}</th>
                    <td>{localNumber(row.googleClicks)}</td>
                    <td>{localNumber(row.googleImpressions)}</td>
                    <td>{localNumber(row.organicEntryVisits)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{t("none")}</p>
        )}
      </section>
      <section className={`card ${styles.form}`}>
        <h2>{c("goalPerformance")}</h2>
        {goals.length ? (
          <ul className={styles.list}>
            {goals.map((goal) => (
              <li className={styles.record} key={goal.mapping.id}>
                <div className={styles.actions}>
                  <strong>{goal.mapping.label}</strong>
                  <Badge>{c(goal.state)}</Badge>
                </div>
                <StrategyDefinitionList
                  entries={[
                    [t("landing_page"), goal.mapping.entryUrl],
                    [c("organicVisits"), localNumber(goal.visits)],
                    [c("convertedVisits"), localNumber(goal.convertedVisits)],
                    [c("conversions"), localNumber(goal.conversions)],
                    [t("conversion_rate"), percent(goal.rate)],
                    [c("attribution"), goal.attribution],
                    [
                      c("imported"),
                      <CoverageDetails
                        key="coverage"
                        coverage={goal.coverage}
                        c={c}
                      />,
                    ],
                  ]}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("none")}</p>
        )}
      </section>
      {warnings.length > 0 && (
        <details className={styles.notes}>
          <summary>{c("sourceIssues")}</summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function MappingEditor({
  base,
  catalog,
  existing,
  onSaved,
  onClose,
}: {
  base: string;
  catalog: GoalCatalog;
  existing?: ConversionMapping;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const c = copy(locale);
  const [providerGoal, setProviderGoal] = useState(
    existing?.externalGoalId ?? "",
  );
  const [label, setLabel] = useState(existing?.label ?? "");
  const [dirty, setDirty] = useState(false);
  const change = useStrategyMutation(onSaved);
  return (
    <StrategyEditor
      title={existing ? existing.label : c("mapping")}
      description={c("mappingHelp")}
      dirty={dirty}
      pending={change.pending}
      onClose={onClose}
    >
      {(close) => (
        <form
          className={styles.form}
          onChange={() => setDirty(true)}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void change.run(() =>
              post(base, {
                externalGoalId: providerGoal,
                label: label.trim(),
                category: formValue(form, "category"),
                entryUrl: formValue(form, "entryUrl") || null,
              }),
            );
          }}
        >
          <StrategySelect
            label={c("providerGoal")}
            value={providerGoal}
            required
            disabled={Boolean(existing)}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setProviderGoal(value);
              setLabel(
                catalog.options.find(
                  ({ externalGoalId }) => externalGoalId === value,
                )?.label ?? "",
              );
            }}
          >
            <option value="">{t("choose")}</option>
            {catalog.options
              .filter(({ externalGoalId }) =>
                existing
                  ? externalGoalId === existing.externalGoalId
                  : !catalog.mappings.some(
                      (item) => item.externalGoalId === externalGoalId,
                    ),
              )
              .map(({ externalGoalId, label }) => (
                <option key={externalGoalId} value={externalGoalId}>
                  {label}
                </option>
              ))}
          </StrategySelect>
          <StrategyInput
            label={t("title")}
            value={label}
            maxLength={120}
            required
            onChange={(event) => setLabel(event.currentTarget.value)}
          />
          <StrategySelect
            label={c("category")}
            name="category"
            defaultValue={existing?.category}
          >
            {conversionMetrics.map((category) => (
              <option value={category} key={category}>
                {t(category)}
              </option>
            ))}
          </StrategySelect>
          <StrategyInput
            label={c("entry")}
            name="entryUrl"
            type="url"
            maxLength={2048}
            defaultValue={existing?.entryUrl ?? ""}
          />
          <StrategyFormActions
            pending={change.pending}
            error={change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}

function ArchiveMapping({
  base,
  mapping,
  onSaved,
  onClose,
}: {
  base: string;
  mapping: ConversionMapping;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const c = copy(locale);
  const change = useStrategyMutation(onSaved);
  return (
    <StrategyEditor
      title={c("archive")}
      description={c("archiveHelp")}
      dirty={false}
      pending={change.pending}
      onClose={onClose}
    >
      {(close) => (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void change.run(() =>
              api(`${base}/${encodeURIComponent(mapping.id)}`, {
                method: "DELETE",
              }),
            );
          }}
        >
          <p>{mapping.label}</p>
          <StrategyFormActions
            label={c("archive")}
            pending={change.pending}
            error={change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}
