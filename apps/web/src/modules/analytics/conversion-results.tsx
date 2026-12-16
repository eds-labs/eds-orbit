"use client";
import { useResource } from "@/lib/api";
import { Alert, Loading } from "@/components/ui/primitives";
import { ResourceError } from "@/platform/ui/collection";
import type { AnalyticsSite } from "./api";
import { metricNumber, reportPath, type ReportSelection } from "./report-api";
import { ConversionTable } from "./conversion-table";
import { Quality } from "./report-ui";
import { conversionText } from "./conversion-labels";
import {
  currencyValue,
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
export function ConversionResults({
  projectId,
  site,
  selection,
  locale,
  funnels = false,
}: {
  projectId: string;
  site: AnalyticsSite;
  selection: ReportSelection;
  locale: "de" | "en";
  funnels?: boolean;
}) {
  const t = conversionText(locale);
  const path = reportPath(
    projectId,
    funnels ? { ...selection, compare: "none" } : selection,
    "campaign",
  ).replace("/report?", funnels ? "/funnels?" : "/conversions?");
  const resource = useResource<ConversionReport | FunnelReport>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;
  return (
    <>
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
                      ? t[goal.category]
                      : column === "name"
                        ? goal.name
                        : metricNumber(
                            goal[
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
                      <Revenue totals={goal} locale={locale} />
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
