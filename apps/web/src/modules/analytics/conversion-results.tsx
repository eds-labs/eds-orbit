"use client";
import { useId, useState } from "react";
import { useResource } from "@/lib/api";
import { Alert, Field, FieldLabel, Loading } from "@/components/ui/primitives";
import { ResourceError } from "@/platform/ui/collection";
import { sitePath, type AnalyticsSite } from "./api";
import { metricNumber, reportPath, type ReportSelection } from "./report-api";
import { ConversionTable } from "./conversion-table";
import { Quality } from "./report-ui";
import { conversionText } from "./conversion-labels";
import {
  businessOutcomeKinds,
  conversionClasses,
  conversionDefinitionV2,
  conversionSources,
  currencyValue,
  exactCurrencyValue,
  goalCategories,
  type ConversionConfiguration,
  type ConversionV2Counts,
  type ExactConversionValue,
  type ConversionReport,
  type ConversionTotals,
  type FunnelReport,
} from "./conversion-api";
import styles from "./reports.module.css";
export function Revenue({
  totals,
  locale,
}: {
  totals: ConversionTotals;
  locale: string;
}) {
  const t = conversionText(locale);
  return (
    <>
      <ul>
        {totals.revenueByCurrency.map((value) => (
          <li key={value.currency}>{currencyValue(value, locale)}</li>
        ))}
      </ul>
      {!totals.revenueByCurrency.length && <p>—</p>}
      {(totals.unvaluedConversions > 0 ||
        totals.currencyMismatchConversions > 0) && (
        <p className="field-hint">
          {t.missingValue} ({totals.unvaluedConversions} /{" "}
          {totals.currencyMismatchConversions})
        </p>
      )}
    </>
  );
}
export function ExactValues({
  values,
  locale,
}: {
  values: ExactConversionValue[];
  locale: string;
}) {
  return values.length ? (
    <ul>
      {values.map((value) => (
        <li key={`${value.currency}:${value.minorUnitExponent}`}>
          {exactCurrencyValue(value, locale)}
        </li>
      ))}
    </ul>
  ) : (
    <p>—</p>
  );
}
function Rate({
  counts,
  locale,
}: {
  counts: ConversionV2Counts;
  locale: string;
}) {
  const t = conversionText(locale);
  return (
    <p>
      {t.rate}: {metricNumber(counts.conversionRate, "bounceRate", locale)} ·{" "}
      {t.convertedSessions}:{" "}
      {metricNumber(counts.convertedSessions, "sessions", locale)} ·{" "}
      {t.eligibleSessions}:{" "}
      {metricNumber(counts.eligibleSessions, "sessions", locale)}
    </p>
  );
}
function VersionedConversionSummary({
  report,
  locale,
}: {
  report: ConversionReport;
  locale: string;
}) {
  const data = report.conversionBreakdown;
  const t = conversionText(locale);
  if (!data) return null;
  const count = (value: number | null) =>
    metricNumber(value, "conversions", locale);
  return (
    <>
      <p>
        {t.uniqueOutcomes}: {count(data.outcomes)} · {t.goalMatches}:{" "}
        {count(data.goalMatches)}
      </p>
      {conversionClasses.map((classification) => (
        <div key={classification}>
          <h3>{t[classification]}</h3>
          <p>
            {t.uniqueOutcomes}: {count(data.byClass[classification].outcomes)}
          </p>
          {classification !== "legacy" && (
            <Rate counts={data.byClass[classification]} locale={locale} />
          )}
        </div>
      ))}
      {!!data.byCategory &&
        goalCategories.some((category) => data.byCategory?.[category]) && (
          <details>
            <summary>{t.category}</summary>
            {goalCategories.map((category) => {
              const slice = data.byCategory?.[category];
              if (!slice) return null;
              return (
                <div key={category}>
                  <h4>{t[category]}</h4>
                  {conversionClasses
                    .filter(
                      (classification) =>
                        slice[classification].outcomes !== null,
                    )
                    .map((classification) => (
                      <div key={classification}>
                        <p>
                          {t[classification]} · {t.uniqueOutcomes}:{" "}
                          {count(slice[classification].outcomes)}
                        </p>
                        {classification !== "legacy" && (
                          <Rate
                            counts={slice[classification]}
                            locale={locale}
                          />
                        )}
                      </div>
                    ))}
                </div>
              );
            })}
          </details>
        )}
      <h3>{t.evidence}</h3>
      <ul>
        {conversionSources.map((source) => (
          <li key={source}>
            {t[source]}: {count(data.bySource[source])}
          </li>
        ))}
      </ul>
      <p>
        {t.unattributed}: {count(data.unattributedConfirmedOutcomes)}
      </p>
      <p>
        {t.outsideCohort}: {count(data.outsideCohortConfirmedOutcomes)}
      </p>
      <h3>{t.grossPaid}</h3>
      <ExactValues values={data.grossPaidByCurrency} locale={locale} />
      <h3>{t.orderValue}</h3>
      <ExactValues values={data.orderValueByCurrency} locale={locale} />
    </>
  );
}
export function ConversionResults({
  projectId,
  site,
  selection,
  locale,
  funnels = false,
  initialVersioned = false,
  initialClass = "",
}: {
  projectId: string;
  site: AnalyticsSite;
  selection: ReportSelection;
  locale: "de" | "en";
  funnels?: boolean;
  initialVersioned?: boolean;
  initialClass?: string;
}) {
  const t = conversionText(locale);
  const id = useId();
  const [versioned, setVersioned] = useState(initialVersioned);
  const [conversionClass, setConversionClass] = useState(initialClass);
  const [conversionSource, setConversionSource] = useState("");
  const [outcomeKind, setOutcomeKind] = useState("");
  const [goalId, setGoalId] = useState("");
  const catalog = useResource<Pick<ConversionConfiguration, "goals">>(
    !funnels && versioned ? sitePath(projectId, site.id, "/goals") : null,
  );
  const versionedFilters =
    !funnels && versioned
      ? `&${new URLSearchParams({
          conversionDefinition: conversionDefinitionV2,
          ...(conversionClass && { conversionClass }),
          ...(conversionSource && { conversionSource }),
          ...(outcomeKind && { outcomeKind }),
          ...(goalId && { goalId }),
        })}`
      : "";
  const path =
    reportPath(
      projectId,
      {
        ...selection,
        metricDefinition: undefined,
        compare: funnels ? "none" : selection.compare,
      },
      "campaign",
    ).replace("/report?", funnels ? "/funnels?" : "/conversions?") +
    versionedFilters;
  const resource = useResource<ConversionReport | FunnelReport>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;
  return (
    <>
      {!funnels && (
        <div className={styles.filters}>
          <Field>
            <FieldLabel htmlFor={`${id}-definition`}>
              {t.reportDefinition}
            </FieldLabel>
            <select
              id={`${id}-definition`}
              value={versioned ? conversionDefinitionV2 : ""}
              onChange={(event) => setVersioned(Boolean(event.target.value))}
            >
              <option value="">{t.legacyDefinition}</option>
              <option value={conversionDefinitionV2}>
                {t.currentDefinition}
              </option>
            </select>
          </Field>
          {versioned && (
            <>
              <Field>
                <FieldLabel htmlFor={`${id}-class`}>
                  {t.classification}
                </FieldLabel>
                <select
                  id={`${id}-class`}
                  value={conversionClass}
                  onChange={(event) => setConversionClass(event.target.value)}
                >
                  <option value="">{t.allClasses}</option>
                  {conversionClasses.map((value) => (
                    <option key={value} value={value}>
                      {t[value]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-source`}>{t.evidence}</FieldLabel>
                <select
                  id={`${id}-source`}
                  value={conversionSource}
                  onChange={(event) => setConversionSource(event.target.value)}
                >
                  <option value="">{t.allEvidence}</option>
                  {conversionSources.map((value) => (
                    <option key={value} value={value}>
                      {t[value]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-outcome`}>{t.outcome}</FieldLabel>
                <select
                  id={`${id}-outcome`}
                  value={outcomeKind}
                  onChange={(event) => setOutcomeKind(event.target.value)}
                >
                  <option value="">{t.allOutcomes}</option>
                  {businessOutcomeKinds.map((value) => (
                    <option key={value} value={value}>
                      {t[value]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-goal`}>{t.goals}</FieldLabel>
                <select
                  id={`${id}-goal`}
                  value={goalId}
                  onChange={(event) => setGoalId(event.target.value)}
                  disabled={catalog.loading || !!catalog.error}
                >
                  <option value="">{t.allGoals}</option>
                  {catalog.data?.goals.map((goal) => (
                    <option key={goal.id} value={goal.id}>
                      {goal.name}
                    </option>
                  ))}
                </select>
              </Field>
              <ResourceError error={catalog.error} retry={catalog.refresh} />
            </>
          )}
        </div>
      )}
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading && <Loading />}
      {report &&
        ("totals" in report ? (
          <>
            <section className="panel">
              <div className="panel-head">
                <h2>{t.conversions}</h2>
              </div>
              <div className={`panel-body ${styles.body}`}>
                {report.conversionBreakdown ? (
                  <VersionedConversionSummary report={report} locale={locale} />
                ) : (
                  <>
                    <p className={styles.metric}>
                      {metricNumber(
                        report.totals.conversions,
                        "conversions",
                        locale,
                      )}
                    </p>
                    <p>
                      {t.convertedSessions}: {report.totals.convertedSessions}
                    </p>
                    <p>
                      {t.rate}:{" "}
                      {metricNumber(
                        report.totals.conversionRate,
                        "bounceRate",
                        locale,
                      )}
                    </p>
                    <p className="field-hint">{t.attributionHint}</p>
                    <h3>{t.revenue}</h3>
                    <Revenue totals={report.totals} locale={locale} />
                  </>
                )}
              </div>
            </section>
            <section className="panel">
              <div className="panel-head">
                <h2>{t.goals}</h2>
              </div>
              {report.goals.length ? (
                <ConversionTable
                  kind="conversions"
                  projectId={projectId}
                  locale={locale}
                  rows={report.goals}
                  rowKey={(goal) => `${goal.goalId}:${goal.goalRevision}`}
                  cell={(goal, column) =>
                    column === "category"
                      ? goal.classification
                        ? `${t[goal.classification]} · ${t[goal.category]}`
                        : t[goal.category]
                      : column === "name"
                        ? goal.name
                        : metricNumber(
                            column === "convertedSessions" && goal.measurement
                              ? goal.measurement.convertedSessions
                              : goal[
                                  column as
                                    | "goalRevision"
                                    | "conversions"
                                    | "convertedSessions"
                                    | "conversionRate"
                                ],
                            column === "conversionRate"
                              ? "bounceRate"
                              : "conversions",
                            locale,
                          )
                  }
                />
              ) : (
                <p className="panel-note">{t.noConversions}</p>
              )}
            </section>
            {!!report.goals.length && (
              <section className="panel">
                <div className="panel-head">
                  <h2>{t.revenue}</h2>
                </div>
                <div className={`panel-body ${styles.body}`}>
                  {report.goals.map((goal) => (
                    <section key={`${goal.goalId}:${goal.goalRevision}`}>
                      <h3>
                        {goal.name} · v{goal.goalRevision}
                      </h3>
                      {goal.measurement ? (
                        <>
                          {goal.outcomeKind && <p>{t[goal.outcomeKind]}</p>}
                          {goal.classification !== "legacy" && (
                            <Rate counts={goal.measurement} locale={locale} />
                          )}
                          {goal.grossPaidByCurrency &&
                            !!goal.grossPaidByCurrency.length && (
                              <>
                                <h4>{t.grossPaid}</h4>
                                <ExactValues
                                  values={goal.grossPaidByCurrency}
                                  locale={locale}
                                />
                              </>
                            )}
                          {goal.orderValueByCurrency &&
                            !!goal.orderValueByCurrency.length && (
                              <>
                                <h4>{t.orderValue}</h4>
                                <ExactValues
                                  values={goal.orderValueByCurrency}
                                  locale={locale}
                                />
                              </>
                            )}
                        </>
                      ) : (
                        <Revenue totals={goal} locale={locale} />
                      )}
                    </section>
                  ))}
                </div>
              </section>
            )}
            {report.comparison && (
              <p className="field-hint">
                {report.comparison.startDate} – {report.comparison.endDate} ·{" "}
                {t.conversions}:{" "}
                {metricNumber(
                  report.comparison.metrics.conversions,
                  "conversions",
                  locale,
                )}
              </p>
            )}
          </>
        ) : (
          <>
            <Alert>{t.funnelHelp}</Alert>
            {!report.funnels.length && <p>{t.noFunnels}</p>}{" "}
            {!!report.funnels.length && (
              <section className="panel">
                <div className="panel-head">
                  <h2>{t.funnels}</h2>
                </div>
                <ConversionTable
                  kind="funnels"
                  projectId={projectId}
                  locale={locale}
                  rows={report.funnels}
                  rowKey={(funnel) => `${funnel.id}:${funnel.revision}`}
                  cell={(funnel, column) =>
                    column === "name"
                      ? funnel.name
                      : metricNumber(
                          funnel[
                            column as
                              | "revision"
                              | "entrants"
                              | "completed"
                              | "completionRate"
                              | "unknownIdentityConversions"
                          ],
                          column === "completionRate"
                            ? "bounceRate"
                            : "conversions",
                          locale,
                        )
                  }
                />
              </section>
            )}
            {report.funnels.map((funnel) => (
              <section
                className="panel"
                key={`${funnel.id}:${funnel.revision}`}
              >
                <div className="panel-head">
                  <h2>
                    {funnel.name} · v{funnel.revision}
                  </h2>
                </div>
                <div className="panel-body">
                  <p>
                    {t.entrants}: {funnel.entrants} · {t.completed}:{" "}
                    {funnel.completed} · {t.rate}:{" "}
                    {metricNumber(funnel.completionRate, "bounceRate", locale)}
                  </p>
                </div>
                <div
                  className={`table-wrap ${styles.scroll}`}
                  tabIndex={0}
                  role="region"
                  aria-label={funnel.name}
                >
                  <table className="table" style={{ minWidth: 700 }}>
                    <thead>
                      <tr>
                        <th>{t.step}</th>
                        <th>{t.name}</th>
                        <th>{t.convertedSessions}</th>
                        <th>{t.rate}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {funnel.steps.map((step, index) => (
                        <tr
                          key={`${index}:${step.goalId}:${step.goalRevision}`}
                        >
                          <td>{index + 1}</td>
                          <td>
                            {step.name} · v{step.goalRevision}
                          </td>
                          <td>{step.identifiedSessions}</td>
                          <td>
                            {metricNumber(
                              step.rateFromPrevious,
                              "bounceRate",
                              locale,
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </>
        ))}
      {report && (
        <section className="panel">
          <div className="panel-body">
            <Quality
              report={{ ...report, site } as ConversionReport}
              locale={locale}
            />
          </div>
        </section>
      )}
    </>
  );
}
