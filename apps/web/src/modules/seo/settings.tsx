"use client";

import { useId, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import {
  collectionPath,
  patch,
  useMutation,
  useResource,
  type Entity,
} from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { intelligencePath, type SeoSettings } from "./api";
import { seoIntelligenceText } from "./workspace-labels";
import { seoError, seoText } from "./labels";
import {
  SeoRequestError,
  SeoWorkspace,
  type SelectedWebsite,
} from "./workspace";
import styles from "./seo.module.css";

type CheckKey =
  | "dailySync"
  | "weeklyReport"
  | "monthlyReport"
  | "crawlEnabled"
  | "notifyRankingLoss"
  | "notifyCriticalAudit";
type NumericKey =
  | "retentionDays"
  | "keywordRetentionDays"
  | "recommendationIntervalDays"
  | "crawlMaxPages"
  | "crawlMaxDepth";
type NumericField = {
  key: NumericKey;
  min: number;
  max: number;
  hint?: "keywordHelp" | "recommendationIntervalHelp";
};
const storageFields: NumericField[] = [
  { key: "retentionDays", min: 30, max: 488 },
  { key: "keywordRetentionDays", min: 0, max: 90, hint: "keywordHelp" },
];
const otherFields: NumericField[] = [
  {
    key: "recommendationIntervalDays",
    min: 0,
    max: 30,
    hint: "recommendationIntervalHelp",
  },
  { key: "crawlMaxPages", min: 1, max: 30 },
  { key: "crawlMaxDepth", min: 0, max: 3 },
];
const checkFields: CheckKey[] = [
  "dailySync",
  "weeklyReport",
  "monthlyReport",
  "crawlEnabled",
  "notifyRankingLoss",
  "notifyCriticalAudit",
];
const thresholds = [
  {
    key: "minImpressions",
    en: "Minimum impressions",
    de: "Mindestens Impressionen",
    min: 1,
    max: 1000000,
    step: 1,
    initial: 100,
  },
  {
    key: "minClicks",
    en: "Minimum clicks",
    de: "Mindestens Klicks",
    min: 1,
    max: 1000000,
    step: 1,
    initial: 20,
  },
  {
    key: "ctrFloor",
    en: "Low CTR below (%)",
    de: "Niedrige Klickrate unter (%)",
    min: 0.01,
    max: 100,
    step: 0.01,
    initial: 2,
    percentage: true,
  },
  {
    key: "rankLoss",
    en: "Ranking drop (positions)",
    de: "Ranking-Verlust in Positionen",
    min: 0.1,
    max: 100,
    step: 0.1,
    initial: 3,
  },
  {
    key: "clickLossRatio",
    en: "Click loss (%)",
    de: "Klickverlust (%)",
    min: 1,
    max: 100,
    step: 0.01,
    initial: 25,
    percentage: true,
  },
  {
    key: "growthRatio",
    en: "Search growth (%)",
    de: "Suchwachstum (%)",
    min: 1,
    max: 1000,
    step: 0.01,
    initial: 30,
    percentage: true,
  },
  {
    key: "minCompetingPageShare",
    en: "Competing page share (%)",
    de: "Anteil konkurrierender Seiten (%)",
    min: 1,
    max: 50,
    step: 0.01,
    initial: 20,
    percentage: true,
  },
  {
    key: "minContentAgeDays",
    en: "Minimum content age (days)",
    de: "Mindestalter der Inhalte in Tagen",
    min: 1,
    max: 730,
    step: 1,
    initial: 90,
  },
  {
    key: "minTitleLength",
    en: "Minimum title length",
    de: "Mindestlänge des Titels",
    min: 1,
    max: 70,
    step: 1,
    initial: 30,
  },
  {
    key: "minDescriptionLength",
    en: "Minimum description length",
    de: "Mindestlänge der Beschreibung",
    min: 1,
    max: 170,
    step: 1,
    initial: 70,
  },
];
type CmsSiteOption = { id: string; name: string; baseUrl: string };
type MatomoConnection = { id: string; label: string; siteId?: number };

function SettingsForm({
  selection,
  settings,
  path,
}: {
  selection: SelectedWebsite;
  settings: SeoSettings;
  path: string;
}) {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const t = seoIntelligenceText(locale);
  const labels = seoText(locale);
  const id = useId();
  const [connection, setConnection] = useState(
    settings.matomo?.connectionId ?? "",
  );
  const [matomoSite, setMatomoSite] = useState(
    settings.matomo?.siteId?.toString() ?? "",
  );
  const [cmsId, setCmsId] = useState(settings.cmsSiteId ?? "");
  const readableModule = (id: string) =>
    shell.modules.some(
      (module) =>
        module.id === id && module.enabled && module.access !== "none",
    );
  const connectors = useResource<{ items: Entity[] }>(
    readableModule("marketing")
      ? collectionPath(project.id, "connectors")
      : null,
  );
  const sites = useResource<{ items: CmsSiteOption[] }>(
    readableModule("cms") ? collectionPath(project.id, "cms/sites") : null,
  );
  const mutation = useMutation();
  const connections: MatomoConnection[] = (connectors.data?.items ?? [])
    .filter(
      (item) =>
        item.data.provider === "matomo" && item.data.status !== "revoked",
    )
    .map((item) => ({
      id: item.id,
      label:
        typeof item.data.baseUrl === "string" ? item.data.baseUrl : item.id,
      siteId:
        typeof item.data.siteId === "number" ? item.data.siteId : undefined,
    }));
  const cmsSites = (sites.data?.items ?? []).filter(
    (site) =>
      URL.parse(site.baseUrl)?.origin ===
      URL.parse(selection.website.url)?.origin,
  );
  const renderNumber = ({ key, min, max, hint }: NumericField) => (
    <Field key={key}>
      <FieldLabel htmlFor={`${id}-${key}`}>{t[key]}</FieldLabel>
      <Input
        id={`${id}-${key}`}
        name={key}
        type="number"
        min={min}
        max={max}
        step={1}
        required
        defaultValue={settings[key]}
        aria-describedby={hint ? `${id}-${hint}` : undefined}
      />
      {hint && (
        <p className="field-hint" id={`${id}-${hint}`}>
          {t[hint]}
        </p>
      )}
    </Field>
  );
  return (
    <form
      className={styles.page}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const payload = {
          ...Object.fromEntries(
            [...storageFields, ...otherFields].map(({ key }) => [
              key,
              Number(form.get(key)),
            ]),
          ),
          ...Object.fromEntries(checkFields.map((key) => [key, form.has(key)])),
          thresholds: Object.fromEntries(
            thresholds.flatMap(({ key, percentage }) => {
              const value = form.get(key);
              return value
                ? [[key, Number(value) / (percentage ? 100 : 1)]]
                : [];
            }),
          ),
          ...(connection !== (settings.matomo?.connectionId ?? "") ||
          matomoSite !== (settings.matomo?.siteId?.toString() ?? "")
            ? {
                matomo: connection
                  ? { connectionId: connection, siteId: Number(matomoSite) }
                  : null,
              }
            : {}),
          ...(cmsId !== (settings.cmsSiteId ?? "")
            ? { cmsSiteId: cmsId || null }
            : {}),
        };
        void mutation.run(async () => {
          try {
            return await patch<SeoSettings>(path, payload);
          } catch (error) {
            throw new Error(seoError(error, labels));
          }
        });
      }}
    >
      <section className="panel" aria-label={t.sync}>
        <div className="panel-head">
          <h3>{t.sync}</h3>
        </div>
        <div className={`panel-body ${styles.body}`}>
          <div className={styles.fields}>
            {[...storageFields, ...otherFields].map(renderNumber)}
          </div>
          <div className={styles.fields}>
            {checkFields.map((key) => (
              <label key={key} className={styles.check}>
                <input
                  type="checkbox"
                  name={key}
                  defaultChecked={settings[key]}
                />
                {t[key]}
              </label>
            ))}
          </div>
        </div>
      </section>
      <section className="panel" aria-label={t.analyticsMapping}>
        <div className="panel-head">
          <h3>{t.analyticsMapping}</h3>
        </div>
        <div className={`panel-body ${styles.body}`}>
          <div className={styles.fields}>
            <Field>
              <FieldLabel htmlFor={`${id}-connection`}>
                {t.matomoConnection}
              </FieldLabel>
              <select
                className="input"
                id={`${id}-connection`}
                value={connection}
                onChange={(event) => {
                  const value = event.target.value;
                  setConnection(value);
                  setMatomoSite(
                    connections
                      .find((item) => item.id === value)
                      ?.siteId?.toString() ?? "",
                  );
                }}
              >
                <option value="">{labels.choose}</option>
                {connection &&
                  !connections.some((item) => item.id === connection) && (
                    <option value={connection}>{connection}</option>
                  )}
                {connections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-matomo-site`}>
                {t.matomoSiteId}
              </FieldLabel>
              <Input
                id={`${id}-matomo-site`}
                type="number"
                min={1}
                step={1}
                disabled={!connection}
                required={Boolean(connection)}
                value={matomoSite}
                onChange={(event) => setMatomoSite(event.target.value)}
              />
            </Field>
          </div>
          <p className="field-hint">{t.matomoHelp}</p>
          {connectors.error && readableModule("marketing") && (
            <SeoRequestError
              error={connectors.error}
              retry={connectors.refresh}
            />
          )}
          {readableModule("marketing") &&
            connectors.data &&
            !connections.length && (
              <AppLink className="text-link" href={shell.connectionsHref()}>
                {labels.projectConnections}
              </AppLink>
            )}
        </div>
      </section>
      {(readableModule("cms") || cmsId) && (
        <section className="panel" aria-label={t.publishedContent}>
          <div className="panel-head">
            <h3>{t.publishedContent}</h3>
          </div>
          <div className={`panel-body ${styles.body}`}>
            <Field>
              <FieldLabel htmlFor={`${id}-cms`}>CMS</FieldLabel>
              <select
                className="input"
                id={`${id}-cms`}
                value={cmsId}
                onChange={(event) => setCmsId(event.target.value)}
              >
                <option value="">{labels.choose}</option>
                {cmsId && !cmsSites.some((item) => item.id === cmsId) && (
                  <option value={cmsId}>{cmsId}</option>
                )}
                {cmsSites.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            {sites.error && readableModule("cms") && (
              <SeoRequestError error={sites.error} retry={sites.refresh} />
            )}
          </div>
        </section>
      )}
      <section className="panel" aria-label={t.thresholds}>
        <div className="panel-head">
          <h3>{t.thresholds}</h3>
        </div>
        <div className={`panel-body ${styles.fields}`}>
          {thresholds.map(
            ({ key, min, max, initial, percentage, step, ...label }) => {
              const current = settings.thresholds?.[key];
              return (
                <Field key={key}>
                  <FieldLabel htmlFor={`${id}-${key}`}>
                    {label[locale]}
                  </FieldLabel>
                  <Input
                    id={`${id}-${key}`}
                    name={key}
                    type="number"
                    min={min}
                    max={max}
                    step={step}
                    placeholder={String(initial)}
                    defaultValue={
                      current == null
                        ? undefined
                        : percentage
                          ? Number((current * 100).toFixed(4))
                          : current
                    }
                  />
                </Field>
              );
            },
          )}
        </div>
      </section>
      <div className={styles.actions}>
        <Button type="submit" disabled={mutation.pending}>
          {t.save}
        </Button>
      </div>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      {mutation.success && <Alert kind="success">{t.changesSaved}</Alert>}
    </form>
  );
}

function WebsiteSettings({ selection }: { selection: SelectedWebsite }) {
  const { project, locale } = useWorkspace();
  const path = intelligencePath(project.id, selection.website.id, "/settings");
  const result = useResource<SeoSettings>(path);
  return (
    <>
      {result.loading && <Loading label={seoText(locale).loading} />}
      {result.errorPath === path && result.error && (
        <SeoRequestError error={result.error} retry={result.refresh} />
      )}
      {result.path === path && result.data && (
        <SettingsForm
          selection={selection}
          settings={result.data}
          path={path}
        />
      )}
    </>
  );
}

export function SeoSettingsPage() {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  return (
    <SeoWorkspace
      title={t.settings}
      description={t.settingsDescription}
      settings
      requireProperty={false}
    >
      {(selection) => <WebsiteSettings selection={selection} />}
    </SeoWorkspace>
  );
}
