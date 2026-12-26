"use client";
import { useId, useState } from "react";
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
import { collectionPath, useResource, type Entity } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { ResourceError } from "@/platform/ui/collection";
import {
  analyticsPath,
  dateLabel,
  defaultPeriod,
  metricNumber,
  validReportRange,
  reportText,
  conversionText,
  reasonText,
  type AnalyticsSites,
} from "./presentation";
import {
  conversionDefinitionV2,
  exactCurrencyValue,
  type ConversionV2Breakdown,
} from "./conversions";
import { attributionText, performanceReason } from "./attribution-labels";
import {
  AttributionDates,
  AttributionFacts,
  AttributionFields,
  defaultAttributionFilters,
  moduleAttributionQuery,
  type AttributionFilters,
  type AttributionReport,
} from "./attribution-report";
import { CampaignLinks } from "./campaign-links";
import styles from "./website-analytics.module.css";
export type AnalyticsBinding =
  | {
      provider: "native";
      siteId: string;
      conversionDefinition?: typeof conversionDefinitionV2;
    }
  | { provider: "matomo"; connectionId: string; siteId: string };
export const providerText = (locale: string) =>
  locale === "de"
    ? {
        title: "Website- und Kampagnenperformance",
        provider: "Analytics-Quelle",
        none: "Keine Quelle",
        connection: "Matomo-Verbindung",
        site: "Matomo-Site-ID",
        campaign: "Exakter Kampagnenname",
        intro:
          "Website-Ereignisse und Kampagnenzuordnung ergänzen die Statistiken des veröffentlichenden Kanals. Wähle eine freigegebene Quelle ausdrücklich aus.",
        cost: "CPC und ROAS sind nur mit passenden Kosten, Klicks, Umsatz und derselben Währung messbar.",
        unavailable: "Die konfigurierte Quelle ist nicht mehr verfügbar.",
        mapping:
          "Die Quelle wird nur beim Speichern geändert. Bestehende Matomo-Importe bleiben erhalten.",
        currency: "Währung",
        cpa: "CPA",
        cpc: "CPC",
        roas: "ROAS",
      }
    : {
        title: "Website and campaign performance",
        provider: "Analytics source",
        none: "No source",
        connection: "Matomo connection",
        site: "Matomo site ID",
        campaign: "Exact campaign name",
        intro:
          "Website events and campaign attribution complement the publishing channel's statistics. Explicitly select an authorized source.",
        cost: "CPC and ROAS require matching costs, clicks, revenue and the same currency.",
        unavailable: "The configured source is no longer available.",
        mapping:
          "The source changes only when saved. Existing Matomo imports remain available.",
        currency: "Currency",
        cpa: "CPA",
        cpc: "CPC",
        roas: "ROAS",
      };
export function AnalyticsBindingFields({
  value,
  onChange,
  disabled = false,
}: {
  value: AnalyticsBinding | null;
  onChange: (value: AnalyticsBinding | null) => void;
  disabled?: boolean;
}) {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const id = useId();
  const t = providerText(locale);
  const rt = reportText(locale);
  const readable = (id: string) =>
    shell.modules.some(
      (module) =>
        module.id === id && module.enabled && module.access !== "none",
    );
  const sites = useResource<AnalyticsSites>(
    readable("analytics") ? analyticsPath(project.id, "/sites") : null,
  );
  const connectors = useResource<{ items: Entity[] }>(
    readable("marketing") ? collectionPath(project.id, "connectors") : null,
  );
  const connections = (connectors.data?.items ?? []).filter(
    (item) => item.data.provider === "matomo" && item.data.status !== "revoked",
  );
  return (
    <>
      <div className={styles.filters}>
        <Field>
          <FieldLabel htmlFor={`${id}-provider`}>{t.provider}</FieldLabel>
          <select
            id={`${id}-provider`}
            disabled={disabled}
            value={value?.provider ?? ""}
            onChange={(event) =>
              onChange(
                event.target.value === "native"
                  ? { provider: "native", siteId: "" }
                  : event.target.value === "matomo"
                    ? { provider: "matomo", connectionId: "", siteId: "" }
                    : null,
              )
            }
          >
            <option value="">{t.none}</option>
            {(readable("analytics") || value?.provider === "native") && (
              <option value="native">Orbit Native Analytics</option>
            )}
            {(readable("marketing") || value?.provider === "matomo") && (
              <option value="matomo">Matomo</option>
            )}
          </select>
        </Field>
        {value?.provider === "native" && (
          <Field>
            <FieldLabel htmlFor={`${id}-native`}>{rt.site}</FieldLabel>
            <select
              id={`${id}-native`}
              disabled={disabled}
              required
              value={value.siteId}
              onChange={(event) =>
                onChange({ ...value, siteId: event.target.value })
              }
            >
              <option value="">—</option>
              {value.siteId &&
                !sites.data?.sites.some((site) => site.id === value.siteId) && (
                  <option value={value.siteId} disabled>
                    {t.unavailable}
                  </option>
                )}
              {sites.data?.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {value?.provider === "native" && (
          <Field>
            <FieldLabel htmlFor={`${id}-conversion-definition`}>
              {conversionText(locale).reportDefinition}
            </FieldLabel>
            <select
              id={`${id}-conversion-definition`}
              disabled={disabled}
              value={value.conversionDefinition ?? ""}
              onChange={(event) =>
                onChange({
                  provider: "native",
                  siteId: value.siteId,
                  ...(event.target.value && {
                    conversionDefinition: conversionDefinitionV2,
                  }),
                })
              }
            >
              <option value="">
                {conversionText(locale).legacyDefinition}
              </option>
              <option value={conversionDefinitionV2}>
                {conversionText(locale).currentDefinition}
              </option>
            </select>
          </Field>
        )}
        {value?.provider === "matomo" && (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-connection`}>
                {t.connection}
              </FieldLabel>
              <select
                id={`${id}-connection`}
                disabled={disabled}
                required
                value={value.connectionId}
                onChange={(event) =>
                  onChange({
                    ...value,
                    connectionId: event.target.value,
                    siteId: String(
                      connections.find((item) => item.id === event.target.value)
                        ?.data.siteId ?? "",
                    ),
                  })
                }
              >
                <option value="">—</option>
                {value.connectionId &&
                  !connections.some(
                    (item) => item.id === value.connectionId,
                  ) && (
                    <option value={value.connectionId} disabled>
                      {t.unavailable}
                    </option>
                  )}
                {connections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {String(item.data.baseUrl ?? item.id)}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-matomo`}>{t.site}</FieldLabel>
              <Input
                id={`${id}-matomo`}
                disabled={disabled}
                inputMode="numeric"
                required
                pattern="[1-9][0-9]{0,9}"
                value={value.siteId}
                onChange={(event) =>
                  onChange({ ...value, siteId: event.target.value })
                }
              />
            </Field>
          </>
        )}
      </div>
      <ResourceError
        error={sites.error || connectors.error}
        retry={() => {
          sites.refresh();
          connectors.refresh();
        }}
      />
    </>
  );
}
export type WebsiteAnalyticsResult = {
  source: "orbit-native" | "matomo";
  metricDefinition: string;
  conversionDefinition?: typeof conversionDefinitionV2;
  conversionBreakdown?: ConversionV2Breakdown;
  binding: AnalyticsBinding;
  period: { startDate: string; endDate: string; timezone: string | null };
  dataThrough: string | null;
  quality: {
    status: "empty" | "partial" | "observed" | "unavailable";
    reasons: string[];
    missingDays: string[];
  };
  metrics: {
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    conversions: number | null;
    convertedSessions: number | null;
    revenue: { currency: string; revenueMicros: number }[] | null;
  };
  attribution?: AttributionReport;
  performance?: {
    costMicros: number | null;
    currency: string | null;
    cpcMicros: number | null;
    cpaMicros: number | null;
    roas: number | null;
    reasons: string[];
  };
  rows: {
    key: string;
    label: string;
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    events: number | null;
  }[];
};
export function WebsiteAnalyticsFacts({
  report,
  locale,
}: {
  report: WebsiteAnalyticsResult;
  locale: "de" | "en";
}) {
  const t = reportText(locale);
  const ct = conversionText(locale);
  const vt = conversionText(locale);
  const conversion = report.conversionBreakdown;
  return (
    <>
      <Badge>
        {report.quality.status === "unavailable"
          ? ct.unavailable
          : t[report.quality.status]}
      </Badge>
      <p className="field-hint">
        {report.source === "orbit-native" ? t.sourceName : "Matomo"} ·{" "}
        {report.metricDefinition}
        {report.conversionDefinition &&
          ` · ${report.conversionDefinition}`} · {report.period.startDate} –{" "}
        {report.period.endDate} · {report.period.timezone ?? "—"}
      </p>
      <p className="field-hint">
        {t.dataThrough}: {dateLabel(report.dataThrough, locale)}
      </p>
      <p className="field-hint">{t.observedHint}</p>
      <div
        className={`table-wrap ${styles.scroll}`}
        tabIndex={0}
        role="region"
        aria-label={providerText(locale).title}
      >
        <table className="table">
          <thead>
            <tr>
              {[t.pageviews, t.sessions, t.visitorsMetric, ct.conversions].map(
                (label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            <tr>
              {(
                ["pageviews", "sessions", "visitors", "conversions"] as const
              ).map((metric) => (
                <td key={metric}>
                  {metricNumber(report.metrics[metric], metric, locale)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {conversion ? (
        <div>
          <p>
            {vt.macro}:{" "}
            {metricNumber(
              conversion.byClass.macro.outcomes,
              "conversions",
              locale,
            )}{" "}
            · {vt.rate}:{" "}
            {metricNumber(
              conversion.byClass.macro.conversionRate,
              "bounceRate",
              locale,
            )}
          </p>
          <p>
            {vt.micro}:{" "}
            {metricNumber(
              conversion.byClass.micro.outcomes,
              "conversions",
              locale,
            )}{" "}
            · {vt.rate}:{" "}
            {metricNumber(
              conversion.byClass.micro.conversionRate,
              "bounceRate",
              locale,
            )}
          </p>
          <h3>{vt.grossPaid}</h3>
          {conversion.grossPaidByCurrency.length ? (
            <ul>
              {conversion.grossPaidByCurrency.map((value) => (
                <li key={`${value.currency}:${value.minorUnitExponent}`}>
                  {exactCurrencyValue(value, locale)}
                </li>
              ))}
            </ul>
          ) : (
            <p>—</p>
          )}
          {!!conversion.orderValueByCurrency.length && (
            <>
              <h3>{vt.orderValue}</h3>
              <ul>
                {conversion.orderValueByCurrency.map((value) => (
                  <li key={`${value.currency}:${value.minorUnitExponent}`}>
                    {exactCurrencyValue(value, locale)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : (
        <div>
          <h3>{ct.revenue}</h3>
          {report.metrics.revenue?.length ? (
            <ul>
              {report.metrics.revenue.map((value) => (
                <li key={value.currency}>
                  {new Intl.NumberFormat(locale, {
                    style: "currency",
                    currency: value.currency,
                  }).format(value.revenueMicros / 1000000)}
                </li>
              ))}
            </ul>
          ) : (
            <p>—</p>
          )}
        </div>
      )}
      {!!report.quality.reasons.length && (
        <details>
          <summary>{t.limitations}</summary>
          <ul>
            {report.quality.reasons.map((reason) => (
              <li key={reason}>{reasonText(reason, locale)}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="field-hint">
        {t.missingDays}: {report.quality.missingDays.length}
      </p>
      {report.performance && (
        <WebsiteAnalyticsPerformance
          performance={report.performance}
          locale={locale}
        />
      )}
      {report.rows.length ? (
        <div
          className={`table-wrap ${styles.scroll}`}
          tabIndex={0}
          role="region"
          aria-label={t.campaigns}
        >
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.label}</th>
                <th scope="col">{t.pageviews}</th>
                <th scope="col">{t.sessions}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.key}>
                  <td className={styles.rowLabel}>{row.label}</td>
                  <td>{metricNumber(row.pageviews, "pageviews", locale)}</td>
                  <td>{metricNumber(row.sessions, "sessions", locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t.noRows}</p>
      )}
    </>
  );
}
function WebsiteAnalyticsPerformance({
  performance,
  locale,
}: {
  performance: NonNullable<WebsiteAnalyticsResult["performance"]>;
  locale: "de" | "en";
}) {
  const t = providerText(locale);
  const a = attributionText(locale);
  const metrics = {
    costMicros: a("cost"),
    cpcMicros: t.cpc,
    cpaMicros: t.cpa,
    roas: t.roas,
  };
  return (
    <div>
      <h3>
        {t.cpc} / {t.cpa} / {t.roas}
      </h3>
      <dl className={styles.coverage}>
        {(Object.keys(metrics) as (keyof typeof metrics)[]).map((key) => {
          const value = performance[key];
          const formatter =
            key === "roas"
              ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
              : performance.currency
                ? new Intl.NumberFormat(locale, {
                    style: "currency",
                    currency: performance.currency,
                  })
                : null;
          return (
            <div key={key}>
              <dt>{metrics[key]}</dt>
              <dd>
                {value == null || !formatter
                  ? "—"
                  : formatter.format(key === "roas" ? value : value / 1000000)}
              </dd>
            </div>
          );
        })}
      </dl>
      {!!performance.reasons.length && (
        <details>
          <summary>{reportText(locale).limitations}</summary>
          <ul>
            {performance.reasons.map((reason) => (
              <li key={reason}>
                {performanceReason(reason, locale) ??
                  reasonText(reason, locale)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
type WebsiteAnalyticsPanelProps = {
  cmsSites?: { id: string; name: string }[];
  module: "marketing" | "social" | "ads" | "cms";
  articleId?: string;
};

export function WebsiteAnalyticsPanel(props: WebsiteAnalyticsPanelProps) {
  const { project } = useWorkspace();
  return (
    <ScopedWebsiteAnalyticsPanel
      key={`${project.id}:${props.module}:${props.articleId ?? ""}`}
      {...props}
    />
  );
}

function ScopedWebsiteAnalyticsPanel({
  module,
  articleId,
  cmsSites = [],
}: WebsiteAnalyticsPanelProps) {
  const { project, locale } = useWorkspace();
  const rt = reportText(locale);
  const t = providerText(locale);
  const id = useId();
  const [binding, setBinding] = useState<AnalyticsBinding | null>(null);
  const [dates, setDates] = useState(() => defaultPeriod(project.timezone));
  const [campaign, setCampaign] = useState("");
  const [attribution, setAttribution] = useState<AttributionFilters | null>(
    null,
  );
  const at = attributionText(locale);
  const [goalId, setGoalId] = useState("");
  const goals = useResource<{
    goals: {
      id: string;
      name: string;
      classification?: string;
      kind: string;
    }[];
  }>(
    module === "ads" &&
      binding?.provider === "native" &&
      (binding.conversionDefinition || attribution) &&
      binding.siteId
      ? analyticsPath(
          project.id,
          `/sites/${encodeURIComponent(binding.siteId)}/goals`,
        )
      : null,
  );
  const [cmsSiteId, setCmsSiteId] = useState("");
  const [path, setPath] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const result = useResource<WebsiteAnalyticsResult>(path);
  const report = result.path === path && !result.error ? result.data : null;
  const reportPath = `/projects/${encodeURIComponent(project.id)}/${module}/${module === "cms" ? `articles/${encodeURIComponent(articleId ?? "")}/analytics` : "website-analytics"}`;
  const nativeSiteId =
    binding?.provider === "native" ? binding.siteId : undefined;
  const activeCampaign = path
    ? (new URLSearchParams(path.slice(path.indexOf("?") + 1)).get(
        "campaignId",
      ) ?? "")
    : "";

  function drillDown(campaignId: string) {
    if (!path || !report?.attribution) return;
    const query = new URLSearchParams(path.slice(path.indexOf("?") + 1));
    if (campaignId) query.set("campaignId", campaignId);
    else query.delete("campaignId");
    setAttribution({
      ...defaultAttributionFilters,
      model: report.attribution.model,
      dimension: report.attribution.dimension,
      campaignId,
    });
    setPath(`${reportPath}?${query}`);
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t.title}</h2>
      </div>
      <div className={`panel-body ${styles.body}`}>
        <p className="field-hint">{t.intro}</p>
        <form
          className={styles.body}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !binding ||
              !binding.siteId ||
              !validReportRange(dates.startDate, dates.endDate)
            ) {
              setInvalid(true);
              return;
            }
            setInvalid(false);
            const query = new URLSearchParams({
              ...binding,
              ...dates,
              dimension: module === "cms" ? "page" : "campaign",
              ...(!attribution && campaign ? { campaign } : {}),
              ...moduleAttributionQuery(nativeSiteId ? attribution : null),
              ...(module === "ads" && binding.provider === "native" && goalId
                ? attribution
                  ? { macroGoalId: goalId }
                  : binding.conversionDefinition
                    ? { goalId, conversionClass: "macro" }
                    : {}
                : {}),
              ...(module === "cms" && cmsSiteId ? { cmsSiteId } : {}),
            });
            setPath(`${reportPath}?${query}`);
          }}
        >
          <AnalyticsBindingFields
            value={binding}
            onChange={(value) => {
              setBinding(value);
              setGoalId("");
              setAttribution(null);
              setPath(null);
            }}
          />
          <div className={styles.filters}>
            {module === "ads" &&
              binding?.provider === "native" &&
              (binding.conversionDefinition || attribution) && (
                <Field>
                  <FieldLabel htmlFor={`${id}-goal`}>
                    {conversionText(locale).macro} · {t.cpa}
                  </FieldLabel>
                  <select
                    id={`${id}-goal`}
                    value={goalId}
                    onChange={(event) => setGoalId(event.target.value)}
                  >
                    <option value="">{conversionText(locale).allGoals}</option>
                    {goals.data?.goals
                      .filter(
                        (goal) =>
                          goal.classification === "macro" &&
                          (!attribution || goal.kind === "business"),
                      )
                      .map((goal) => (
                        <option key={goal.id} value={goal.id}>
                          {goal.name}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
            {module === "cms" && cmsSites.length > 1 && (
              <Field>
                <FieldLabel htmlFor={`${id}-cms`}>CMS · {rt.site}</FieldLabel>
                <select
                  id={`${id}-cms`}
                  required
                  value={cmsSiteId}
                  onChange={(event) => setCmsSiteId(event.target.value)}
                >
                  <option value="">—</option>
                  {cmsSites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <AttributionDates {...dates} locale={locale} onChange={setDates} />
            {module !== "cms" && !attribution && (
              <Field>
                <FieldLabel htmlFor={`${id}-campaign`}>{t.campaign}</FieldLabel>
                <Input
                  id={`${id}-campaign`}
                  maxLength={100}
                  value={campaign}
                  onChange={(event) => setCampaign(event.target.value)}
                />
              </Field>
            )}
          </div>
          {nativeSiteId && (
            <Field>
              <FieldLabel htmlFor={`${id}-attribution`}>
                <input
                  id={`${id}-attribution`}
                  type="checkbox"
                  checked={attribution !== null}
                  onChange={(event) => {
                    setAttribution(
                      event.target.checked ? defaultAttributionFilters : null,
                    );
                    setGoalId("");
                  }}
                />{" "}
                {at("analysis")}
              </FieldLabel>
            </Field>
          )}
          {nativeSiteId && attribution && (
            <div className={styles.filters}>
              <AttributionFields
                projectId={project.id}
                siteId={nativeSiteId}
                locale={locale}
                selection={attribution}
                onChange={setAttribution}
              />
            </div>
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={!binding}>
              {rt.apply}
            </Button>
          </div>
        </form>
        {invalid && <Alert kind="error">{rt.invalidDates}</Alert>}
        <ResourceError
          error={path && result.errorPath === path ? result.error : null}
          retry={result.refresh}
        />
        {result.loading && path && <Loading />}
        {report?.attribution ? (
          <>
            <AttributionFacts
              report={report.attribution}
              locale={locale}
              activeCampaign={activeCampaign}
              onCampaignChange={drillDown}
            />
            {report.performance && (
              <WebsiteAnalyticsPerformance
                performance={report.performance}
                locale={locale}
              />
            )}
          </>
        ) : (
          report && <WebsiteAnalyticsFacts report={report} locale={locale} />
        )}
        {module === "ads" && (
          <Alert>{report?.attribution ? at("noCost") : t.cost}</Alert>
        )}
        {module !== "cms" && <CampaignLinks />}
      </div>
    </section>
  );
}
