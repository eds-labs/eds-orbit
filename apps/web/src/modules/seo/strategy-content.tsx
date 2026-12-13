"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Button, Modal, Tabs } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  dateLabel,
  KeywordIntelWorkspace,
  KeywordResourceState,
  keywordIntentLabel,
} from "./keyword-ui";
import { advancedViews } from "./advanced-labels";
import { siteStrategyPath } from "./strategy-api";
import {
  briefStatuses,
  contentText,
  type Brief,
  type BriefDocument,
  type BriefRevision,
  type CmsTargets,
  type ContentOpportunity,
} from "./strategy-content-data";
import { BriefEditor, BriefPlanEditor } from "./strategy-content-editor";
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
import styles from "./seo.module.css";

type ContentTab = "opportunities" | "pipeline";
type PageOf<T> = {
  items: T[];
  total: number;
  partial?: boolean;
  coverage?: { partial: boolean };
};
const pageSize = 20;

export function SeoContentStrategyPage() {
  const { locale } = useWorkspace();
  return (
    <KeywordIntelWorkspace
      title={strategyViews.content[locale]}
      description={strategyText(locale)("contentDescription")}
    >
      {(selection) => <ContentWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

export function SeoContentBriefingsPage() {
  const { locale } = useWorkspace();
  return (
    <KeywordIntelWorkspace
      title={advancedViews.briefs[locale]}
      description={strategyText(locale)("contentDescription")}
    >
      {(selection) => <ContentWorkspace {...selection} initialTab="pipeline" />}
    </KeywordIntelWorkspace>
  );
}

function ContentWorkspace({
  website,
  canManage,
  initialTab = "opportunities",
}: SelectedWebsite & { initialTab?: ContentTab }) {
  const { project, locale } = useWorkspace();
  const t = strategyText(locale);
  const c = contentText(locale);
  const linkedBrief = useSearchParams()?.get("brief") ?? null;
  const [tab, setTab] = useState<ContentTab>(
    linkedBrief ? "pipeline" : initialTab,
  );
  const [filters, setFilters] = useState({ query: "", status: "", locale: "" });
  const [offset, setOffset] = useState(0);
  const [creation, setCreation] = useState<{
    opportunity?: ContentOpportunity;
  } | null>(null);
  const [briefId, setBriefId] = useState<string | null>(linkedBrief);
  const base = siteStrategyPath(project.id, website.id, "/content");
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(pageSize),
  });
  if (filters.query) params.set("query", filters.query);
  if (tab === "pipeline" && filters.status)
    params.set("status", filters.status);
  if (tab === "pipeline" && filters.locale)
    params.set("locale", filters.locale);
  const opportunitiesPath =
    tab === "opportunities" ? `${base}/opportunities?${params}` : null;
  const briefsPath = tab === "pipeline" ? `${base}/briefs?${params}` : null;
  const opportunities =
    useResource<PageOf<ContentOpportunity>>(opportunitiesPath);
  const briefs = useResource<PageOf<Brief>>(briefsPath);
  const shownOpportunities =
    opportunities.path === opportunitiesPath && !opportunities.error
      ? opportunities.data
      : null;
  const shownBriefs =
    briefs.path === briefsPath && !briefs.error ? briefs.data : null;
  const displayed = shownOpportunities ?? shownBriefs;
  function refresh() {
    opportunities.refresh();
    briefs.refresh();
  }
  function briefSaved(brief: Brief) {
    setCreation(null);
    setBriefId(brief.id);
    refresh();
  }

  return (
    <>
      {canManage && (
        <div className={styles.actions}>
          <Button onClick={() => setCreation({})}>{c("newBrief")}</Button>
        </div>
      )}
      <Tabs
        label={strategyViews.content[locale]}
        tabs={[
          { key: "opportunities", label: c("opportunities") },
          { key: "pipeline", label: c("pipeline") },
        ]}
        value={tab}
        onChange={(value) => {
          setTab(value as ContentTab);
          setOffset(0);
          setFilters({ query: "", status: "", locale: "" });
        }}
      />
      <form
        className={`card ${styles.form}`}
        key={tab}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setFilters({
            query: formValue(data, "query"),
            status: formValue(data, "status"),
            locale: formValue(data, "locale"),
          });
          setOffset(0);
        }}
      >
        <div className={styles.fields}>
          <StrategyInput
            type="search"
            name="query"
            label={c("search")}
            maxLength={160}
          />
          {tab === "pipeline" && (
            <>
              <StrategySelect label={t("status")} name="status">
                <option value="">{c("all")}</option>
                {briefStatuses.map((status) => (
                  <option key={status} value={status}>
                    {c(status)}
                  </option>
                ))}
              </StrategySelect>
              <StrategyInput
                name="locale"
                label={c("locale")}
                pattern="[a-z]{2}(-[A-Z]{2})?"
                placeholder="de-DE"
              />
            </>
          )}
        </div>
        <div>
          <Button type="submit" variant="outline">
            {c("filter")}
          </Button>
        </div>
      </form>
      <KeywordResourceState state={opportunities} path={opportunitiesPath} />
      <KeywordResourceState state={briefs} path={briefsPath} />
      {displayed && (
        <section className={`card ${styles.form}`} aria-label={c(tab)}>
          {(displayed.coverage?.partial || displayed.partial) && (
            <Alert>{t("limited")}</Alert>
          )}
          {!displayed.items.length && <p>{t("noRecords")}</p>}
          {shownOpportunities && (
            <ul className={styles.list}>
              {shownOpportunities.items.map((item) => (
                <li className={styles.record} key={item.id}>
                  <div className={styles.row}>
                    <div className={styles.record}>
                      <h2>{item.topic}</h2>
                      <p>
                        {c(item.reason)} · {c(item.kind)} · {item.locale}
                      </p>
                    </div>
                    <div className={styles.actions}>
                      <Badge>{c(item.priority)}</Badge>
                      {item.duplicateBriefId ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setBriefId(item.duplicateBriefId)}
                        >
                          {c("open")}
                        </Button>
                      ) : (
                        canManage && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCreation({ opportunity: item })}
                          >
                            {c("create")}
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                  <StrategyDefinitionList
                    entries={[
                      [c("primaryKeyword"), item.primaryKeyword],
                      [c("intent"), keywordIntentLabel(locale, item.intent)],
                      [c("targetUrl"), item.targetUrl],
                      [
                        c("sources"),
                        item.sources.map(({ label }) => label).join(", ") ||
                          "—",
                      ],
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          {shownBriefs && (
            <ul className={styles.list}>
              {shownBriefs.items.map((brief) => (
                <li className={styles.row} key={brief.id}>
                  <div className={styles.record}>
                    <h2>{brief.document.topic}</h2>
                    <p>
                      {brief.document.locale} · {c("version")}{" "}
                      {brief.currentVersion}
                      {brief.plannedAt &&
                        ` · ${dateLabel(locale, brief.plannedAt)}`}
                    </p>
                  </div>
                  <div className={styles.actions}>
                    <Badge>{c(brief.planStatus)}</Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setBriefId(brief.id)}
                    >
                      {c("open")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {(offset > 0 || offset + pageSize < displayed.total) && (
            <div className={styles.actions}>
              <Button
                variant="outline"
                size="sm"
                disabled={offset === 0}
                onClick={() =>
                  setOffset((value) => Math.max(0, value - pageSize))
                }
              >
                {c("previous")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={offset + pageSize >= displayed.total}
                onClick={() => setOffset((value) => value + pageSize)}
              >
                {c("next")}
              </Button>
            </div>
          )}
        </section>
      )}
      {creation && canManage && (
        <BriefEditor
          base={`${base}/briefs`}
          websiteId={website.id}
          opportunity={creation.opportunity}
          onClose={() => setCreation(null)}
          onSaved={briefSaved}
        />
      )}
      {briefId && (
        <BriefDetail
          base={base}
          websiteId={website.id}
          briefId={briefId}
          canManage={canManage}
          onClose={() => setBriefId(null)}
          refreshList={refresh}
        />
      )}
    </>
  );
}

function BriefDetail({
  base,
  websiteId,
  briefId,
  canManage,
  onClose,
  refreshList,
}: {
  base: string;
  websiteId: string;
  briefId: string;
  canManage: boolean;
  onClose: () => void;
  refreshList: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { modules, hrefOf } = useShell();
  const t = strategyText(locale);
  const c = contentText(locale);
  const [editing, setEditing] = useState<"revision" | "plan" | "cms" | null>(
    null,
  );
  const [historical, setHistorical] = useState<number | null>(null);
  const [approved, setApproved] = useState(false);
  const path = `${base}/briefs/${encodeURIComponent(briefId)}`;
  const result = useResource<{ brief: Brief; revisions: BriefRevision[] }>(
    path,
  );
  const data = result.path === path && !result.error ? result.data : null;
  const revision = data?.revisions.find(
    ({ version }) => version === historical,
  );
  const document = revision?.document ?? data?.brief.document;
  const landingUrl =
    revision && revision.version !== data?.brief.currentVersion
      ? revision.document.targetUrl
      : (data?.brief.publishedUrl ?? document?.targetUrl);
  const canHandoff =
    canManage &&
    project.role === "owner" &&
    modules.some(
      ({ id, enabled, access }) => id === "cms" && enabled && access !== "none",
    );
  const refresh = () => {
    setEditing(null);
    setHistorical(null);
    result.refresh();
    refreshList();
  };
  return (
    <>
      <Modal
        title={data?.brief.document.topic ?? c("open")}
        onClose={onClose}
        wide
      >
        <div className={styles.body}>
          <KeywordResourceState state={result} path={path} />
          {data && document && (
            <>
              <div className={styles.actions}>
                <Badge>{c(data.brief.planStatus)}</Badge>
                {data.brief.plannedAt && (
                  <span>
                    {c("plannedAt")} · {dateLabel(locale, data.brief.plannedAt)}
                  </span>
                )}
              </div>
              <StrategySelect
                label={c("history")}
                value={historical ?? data.brief.currentVersion}
                onChange={(event) =>
                  setHistorical(Number(event.currentTarget.value))
                }
              >
                {data.revisions.map(({ version, createdAt }) => (
                  <option value={version} key={version}>
                    {c("version")} {version} · {dateLabel(locale, createdAt)}
                  </option>
                ))}
              </StrategySelect>
              <BriefContents document={document} />
              {landingUrl && (
                <div>
                  <Button asChild size="sm" variant="outline">
                    <AppLink
                      href={`${hrefOf("seo-analytics")}?${new URLSearchParams({ website: websiteId, page: landingUrl })}`}
                    >
                      {t("landingPerformance")}
                    </AppLink>
                  </Button>
                </div>
              )}
              {canManage && (
                <div className={styles.actions}>
                  {data.brief.planStatus !== "archived" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing("revision")}
                    >
                      {c("revision")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing("plan")}
                  >
                    {c("plan")}
                  </Button>
                  {canHandoff && data.brief.planStatus !== "archived" && (
                    <Button size="sm" onClick={() => setEditing("cms")}>
                      {c("handoff")}
                    </Button>
                  )}
                </div>
              )}
              {approved && (
                <Alert kind="success">
                  <p>{c("handoffSent")}</p>
                  <AppLink href={hrefOf("decisions")}>{c("approval")}</AppLink>
                </Alert>
              )}
            </>
          )}
        </div>
      </Modal>
      {data && editing === "revision" && (
        <BriefEditor
          base={`${base}/briefs`}
          websiteId={websiteId}
          brief={data.brief}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {data && editing === "plan" && (
        <BriefPlanEditor
          path={`${path}/plan`}
          brief={data.brief}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {data && editing === "cms" && canHandoff && (
        <HandoffEditor
          path={`${path}/cms`}
          targetsPath={`${base}/cms/targets`}
          brief={data.brief}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setApproved(true);
          }}
        />
      )}
    </>
  );
}

function BriefContents({ document }: { document: BriefDocument }) {
  const { locale } = useWorkspace();
  const c = contentText(locale);
  return (
    <>
      <StrategyDefinitionList
        entries={[
          [c("kind"), c(document.kind)],
          [c("locale"), document.locale],
          [c("objective"), document.objective],
          [c("audience"), document.audience],
          [c("intent"), document.intent],
          [c("primaryKeyword"), document.primaryKeyword],
          [c("targetUrl"), document.targetUrl],
          [c("seoTitle"), document.seoTitle],
          [c("metaDescription"), document.metaDescription],
          [c("conversionGoal"), document.conversionGoal],
        ]}
      />
      <div className={styles.chartGrid}>
        {(
          [
            "secondaryKeywords",
            "competitorInsights",
            "outline",
            "headings",
            "questions",
            "successCriteria",
          ] as const
        )
          .filter((key) => document[key].length)
          .map((key) => (
            <section key={key}>
              <h3>{c(key)}</h3>
              <ul>
                {document[key].map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </section>
          ))}
        {document.sources.length > 0 && (
          <section>
            <h3>{c("sources")}</h3>
            <ul>
              {document.sources.map(({ label, url, reference }, index) => (
                <li key={index}>
                  {[label, url, reference].filter(Boolean).join(" · ")}
                </li>
              ))}
            </ul>
          </section>
        )}
        {document.internalLinks.length > 0 && (
          <section>
            <h3>{c("internalLinks")}</h3>
            <ul>
              {document.internalLinks.map(({ label, url }, index) => (
                <li key={index}>
                  {label} · {url}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function HandoffEditor({
  path,
  targetsPath,
  brief,
  onSaved,
  onClose,
}: {
  path: string;
  targetsPath: string;
  brief: Brief;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const c = contentText(locale);
  const [dirty, setDirty] = useState(false);
  const [siteId, setSite] = useState("");
  const refresh = brief.document.kind === "refresh";
  const [mode, setMode] = useState<"draft" | "revision" | "metadata">(
    refresh ? "revision" : "draft",
  );
  const changes = useStrategyMutation(onSaved);
  const result = useResource<CmsTargets>(targetsPath);
  const targets =
    result.path === targetsPath && !result.error ? result.data : null;
  const sites =
    targets?.sites.filter((site) =>
      site.locales.includes(brief.document.locale),
    ) ?? [];
  const site = sites.find(({ id }) => id === siteId) ?? sites[0];
  const agents =
    targets?.agents.filter(
      (agent) =>
        agent.siteId === site?.id &&
        agent.locales.includes(brief.document.locale),
    ) ?? [];
  const candidates =
    site?.entries.filter(({ locale }) => locale === brief.document.locale) ??
    [];
  const translations =
    site?.entries.filter(({ locale }) => locale !== brief.document.locale) ??
    [];
  const targetUrl = brief.document.targetUrl;
  const entries = targetUrl
    ? candidates.filter(({ liveUrl }) => liveUrl === targetUrl)
    : candidates;
  const disabled =
    (mode !== "draft" && !entries.length) ||
    (mode !== "metadata" && !agents.length);

  return (
    <StrategyEditor
      title={c("handoff")}
      description={`${c("version")} ${brief.currentVersion} · ${c("handoffHelp")}`}
      dirty={dirty}
      pending={changes.pending}
      onClose={onClose}
    >
      {(close) => (
        <div className={styles.form}>
          <KeywordResourceState state={result} path={targetsPath} />
          {targets && (!targets.available || !site) && (
            <Alert>{c("handoffUnavailable")}</Alert>
          )}
          {site && (
            <form
              className={styles.form}
              onChange={() => setDirty(true)}
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const scheduledAt = formValue(data, "scheduledAt");
                const translationOf = formValue(data, "translationOf");
                void changes.run(() =>
                  post(path, {
                    version: brief.currentVersion,
                    siteId: site.id,
                    mode,
                    ...(mode === "draft"
                      ? translationOf
                        ? { translationOf }
                        : {}
                      : { entryId: formValue(data, "entryId") }),
                    ...(mode === "metadata"
                      ? {}
                      : { agentId: formValue(data, "agentId") }),
                    ...(scheduledAt
                      ? { scheduledAt: new Date(scheduledAt).toISOString() }
                      : {}),
                  }),
                );
              }}
            >
              <StrategySelect
                label={c("site")}
                value={site.id}
                onChange={(event) => setSite(event.currentTarget.value)}
              >
                {sites.map(({ id, name, baseUrl }) => (
                  <option key={id} value={id}>
                    {name || baseUrl}
                  </option>
                ))}
              </StrategySelect>
              <StrategySelect
                label={c("mode")}
                value={mode}
                onChange={(event) =>
                  setMode(event.currentTarget.value as typeof mode)
                }
              >
                {!refresh && <option value="draft">{c("draft")}</option>}
                <option value="revision">{c("reviseDraft")}</option>
                <option value="metadata">{c("metadata")}</option>
              </StrategySelect>
              {mode !== "draft" && (
                <StrategySelect
                  key={`${site.id}:entry`}
                  label={c("entry")}
                  name="entryId"
                  required
                >
                  <option value="">{t("choose")}</option>
                  {entries.map(({ id, title, liveUrl }) => (
                    <option key={id} value={id}>
                      {title || liveUrl || id}
                    </option>
                  ))}
                </StrategySelect>
              )}
              {mode === "draft" && translations.length > 0 && (
                <StrategySelect
                  key={`${site.id}:translation`}
                  label={c("translationOf")}
                  name="translationOf"
                >
                  <option value="">{t("leaveBlank")}</option>
                  {translations.map(({ id, title, liveUrl, locale }) => (
                    <option key={id} value={id}>
                      {title || liveUrl || id} · {locale}
                    </option>
                  ))}
                </StrategySelect>
              )}
              {mode !== "metadata" && (
                <StrategySelect
                  key={`${site.id}:agent`}
                  label={c("agent")}
                  name="agentId"
                  required
                >
                  <option value="">{t("choose")}</option>
                  {agents.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </StrategySelect>
              )}
              <StrategyInput
                label={c("scheduledAt")}
                name="scheduledAt"
                type="datetime-local"
              />
              {disabled ? (
                <Alert>{c("noTarget")}</Alert>
              ) : (
                <StrategyFormActions
                  label={c("request")}
                  pending={changes.pending}
                  error={changes.error}
                  onCancel={close}
                />
              )}
            </form>
          )}
        </div>
      )}
    </StrategyEditor>
  );
}
