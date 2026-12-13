"use client";

import { useState } from "react";
import { Alert, Badge, Button, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { useSeoEntitlements } from "./advanced-ui";
import { AppLink } from "@/platform/ui/app-link";
import {
  dateLabel,
  KeywordIntelWorkspace,
  KeywordResourceState,
  numberLabel,
} from "./keyword-ui";
import {
  automationKinds,
  strategyPath,
  type AutomationKind,
  type SeoAutomation,
  type StrategyReport,
} from "./strategy-api";
import { strategyText, strategyViews } from "./strategy-labels";
import {
  formValue,
  StrategyDefinitionList,
  StrategyEditor,
  StrategyFormActions,
  StrategyInput,
  useStrategyMutation,
} from "./strategy-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";

const kinds = {
  advanced_insights: [
    "Backlink and AI visibility recommendations",
    "Backlink- und KI-Sichtbarkeits-Empfehlungen",
    168,
  ],
  daily_summary: ["Daily SEO summary", "Tägliche SEO-Zusammenfassung", 24],
  weekly_report: ["Weekly SEO report", "Wöchentlicher SEO-Bericht", 168],
  monthly_strategy: [
    "Monthly strategy review",
    "Monatliche Strategieanalyse",
    720,
  ],
  rank_loss: ["Ranking loss", "Ranking-Verlust", 24],
  opportunity: ["Keyword opportunities", "Keyword-Chancen", 168],
  competitor: ["Competitor changes", "Wettbewerber-Veränderungen", 168],
  technical: ["Technical SEO alerts", "Technische SEO-Warnungen", 24],
  content: ["Content recommendations", "Content-Empfehlungen", 168],
  measure_followup: [
    "Measure follow-up",
    "Erfolgskontrolle für Maßnahmen",
    168,
  ],
} as const;

const labels = {
  enabled: ["Enabled", "Aktiv"],
  disabled: ["Disabled", "Deaktiviert"],
  interval: ["Interval in hours", "Intervall in Stunden"],
  notifications: [
    "Notify the responsible member",
    "Verantwortliche Person benachrichtigen",
  ],
  nextRun: ["Next run", "Nächste Ausführung"],
  minimum: ["Minimum signal value", "Mindestwert für ein Signal"],
  configured: ["Configure", "Konfigurieren"],
  reports: ["Generated reports", "Erstellte Berichte"],
  showReport: ["Open report", "Bericht öffnen"],
  viewProviders: ["Open SEO connections", "SEO-Verbindungen öffnen"],
  provider: [
    "A data source needs attention.",
    "Eine Datenquelle erfordert Aufmerksamkeit.",
  ],
  noCosts: [
    "These rules analyze stored data with a budget of USD 0 for external calls.",
    "Diese Regeln werten gespeicherte Daten mit einem Budget von 0 USD für externe Aufrufe aus.",
  ],
  missingReport: [
    "No signals met the configured criteria in this report.",
    "In diesem Bericht erfüllten keine Signale die konfigurierten Kriterien.",
  ],
} as const;
const copy = (locale: "de" | "en") => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

export function SeoAutomationPage() {
  const { locale } = useWorkspace();
  return (
    <KeywordIntelWorkspace
      title={strategyViews.automation[locale]}
      description={strategyText(locale)("automationDescription")}
    >
      {(selection) => <AutomationWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function AutomationWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { projectCenterHref } = useShell();
  const t = strategyText(locale);
  const c = copy(locale);
  const localeIndex = locale === "de" ? 1 : 0;
  const { license } = useSeoEntitlements();
  const [editing, setEditing] = useState<AutomationKind | null>(null);
  const [selected, setSelected] = useState<StrategyReport | null>(null);
  const base = strategyPath(project.id, "/automations");
  const query = new URLSearchParams({ websiteId: website.id });
  const automationPath = `${base}?${query}`;
  const reportPath = strategyPath(project.id, `/reports?${query}`);
  const result = useResource<{ items: SeoAutomation[] }>(automationPath);
  const reports = useResource<{ items: StrategyReport[] }>(reportPath);
  const configured =
    result.path === automationPath && !result.error ? result.data?.items : null;
  const reportRows =
    reports.path === reportPath && !reports.error ? reports.data?.items : null;

  return (
    <>
      {!canManage && <Alert>{t("readonly")}</Alert>}
      <p className="muted">{c("noCosts")}</p>
      <KeywordResourceState state={result} path={automationPath} />
      {configured && (
        <section
          className={`card ${styles.form}`}
          aria-label={strategyViews.automation[locale]}
        >
          <ul className={styles.list}>
            {automationKinds
              .filter(
                (kind) => kind !== "advanced_insights" || license?.advanced,
              )
              .map((kind) => {
                const automation = configured.find(
                  (item) => item.kind === kind,
                );
                return (
                  <li key={kind} className={styles.record}>
                    <div className={styles.row}>
                      <div className={styles.record}>
                        <h2>{kinds[kind][localeIndex]}</h2>
                        {automation?.nextRunAt && (
                          <p className="muted">
                            {c("nextRun")} ·{" "}
                            <time dateTime={automation.nextRunAt}>
                              {new Date(automation.nextRunAt).toLocaleString(
                                locale,
                              )}
                            </time>
                          </p>
                        )}
                      </div>
                      <div className={styles.actions}>
                        <Badge>
                          {c(automation?.enabled ? "enabled" : "disabled")}
                        </Badge>
                        {canManage && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditing(kind)}
                          >
                            {c("configured")}
                          </Button>
                        )}
                      </div>
                    </div>
                    {automation?.lastError && (
                      <Alert kind="warning">
                        <p>{c("provider")}</p>
                        {canManage && (
                          <AppLink
                            href={projectCenterHref(
                              "integrations",
                              "seo",
                              "search-console",
                            )}
                          >
                            {c("viewProviders")}
                          </AppLink>
                        )}
                      </Alert>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      )}
      <KeywordResourceState state={reports} path={reportPath} />
      {reportRows && (
        <section className={`card ${styles.form}`}>
          <h2>{c("reports")}</h2>
          {reportRows.length ? (
            <ul className={styles.list}>
              {reportRows.map((report) => (
                <li key={report.id} className={styles.row}>
                  <div className={styles.record}>
                    <strong>{kinds[report.kind][localeIndex]}</strong>
                    <time dateTime={report.generatedAt}>
                      {dateLabel(locale, report.generatedAt)}
                    </time>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelected(report)}
                  >
                    {c("showReport")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("noRecords")}</p>
          )}
        </section>
      )}
      {editing && configured && (
        <AutomationEditor
          key={editing}
          kind={editing}
          rule={configured.find((item) => item.kind === editing)}
          base={base}
          websiteId={website.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            result.refresh();
          }}
        />
      )}
      {selected && (
        <Modal
          title={kinds[selected.kind][localeIndex]}
          onClose={() => setSelected(null)}
          wide
        >
          <div className={styles.form}>
            {selected.quality !== "ready" && (
              <Alert>
                {t(selected.quality === "limited" ? "limited" : "none")}
              </Alert>
            )}
            <StrategyDefinitionList
              entries={[
                [t("observedAt"), dateLabel(locale, selected.evidence.asOf)],
                [
                  t("latestMeasurement"),
                  dateLabel(locale, selected.generatedAt),
                ],
              ]}
            />
            {selected.evidence.items.length ? (
              <ul className={styles.list}>
                {selected.evidence.items.map(({ label, value }, index) => (
                  <li key={`${label}:${index}`} className={styles.widgetItem}>
                    <span>{label}</span>
                    <strong>{numberLabel(locale, value)}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{c("missingReport")}</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function AutomationEditor({
  base,
  websiteId,
  kind,
  rule,
  onClose,
  onSaved,
}: {
  base: string;
  websiteId: string;
  kind: AutomationKind;
  rule?: SeoAutomation;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const c = copy(locale);
  const [dirty, setDirty] = useState(false);
  const change = useStrategyMutation(onSaved);
  const hasThreshold = [
    "rank_loss",
    "opportunity",
    "competitor",
    "technical",
    "content",
  ].includes(kind);
  return (
    <StrategyEditor
      title={kinds[kind][locale === "de" ? 1 : 0]}
      description={c("noCosts")}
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
            const data = new FormData(event.currentTarget);
            void change.run(() =>
              put(base, {
                websiteId,
                kind,
                enabled: data.has("enabled"),
                notification: data.has("notification"),
                intervalHours: Number(formValue(data, "intervalHours")),
                ...(hasThreshold
                  ? { minimumImpact: Number(formValue(data, "minimumImpact")) }
                  : {}),
              }),
            );
          }}
        >
          <label>
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={rule?.enabled ?? true}
            />{" "}
            {c("enabled")}
          </label>
          <label>
            <input
              type="checkbox"
              name="notification"
              defaultChecked={rule?.notification ?? false}
            />{" "}
            {c("notifications")}
          </label>
          <StrategyInput
            type="number"
            name="intervalHours"
            label={c("interval")}
            defaultValue={rule?.intervalHours ?? kinds[kind][2]}
            min={1}
            max={2160}
            step={1}
            required
          />
          {hasThreshold && (
            <StrategyInput
              type="number"
              name="minimumImpact"
              label={c("minimum")}
              defaultValue={rule?.minimumImpact ?? 1}
              min={0}
              max={10000}
              step="any"
              required
            />
          )}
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
