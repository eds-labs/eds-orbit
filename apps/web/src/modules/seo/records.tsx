"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { FileText, ListChecks, ScanSearch } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Status,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  intelligencePath,
  type SeoAudit,
  type SeoContent,
  type SeoContentPerformance,
  type SeoFinding,
  type SeoList,
  type SeoRecommendation,
  type SeoRun,
  type SeoSavedReport,
  type SeoStatus,
} from "./api";
import { seoIntelligenceText, seoValue, seoViews } from "./workspace-labels";
import { seoError, seoText } from "./labels";
import {
  MatomoMetrics,
  PerformanceTable,
  ReportAvailability,
  ReportFreshness,
  SearchReport,
  SeoDetailsGrid,
  SeoMetricStrip,
  seoWhen,
} from "./search-reports";
import {
  SeoPager,
  SeoRequestError,
  SeoWorkspace,
  useSeoPagination,
  useSeoReport,
  type SelectedWebsite,
} from "./workspace";
import { strategyText } from "./strategy-labels";
import styles from "./seo.module.css";

type QueuedAction = "sync" | "audit" | "recommendations" | "report";
type SeoAction =
  | { action: QueuedAction; historyDays?: number; idempotencyKey: string }
  | { action: "cancel"; id: string }
  | { action: "task_propose"; id: string; auditRunId?: string }
  | { action: "recommendation_update"; id: string; status: string };
const recommendationStatuses = [
  "open",
  "accepted",
  "in_progress",
  "resolved",
  "dismissed",
];
const recommendationPriorities = ["critical", "high", "medium", "low"];
const recommendationCategories = [
  "performance",
  "indexing",
  "sitemap",
  "content",
];
const auditSeverities = ["error", "warning", "info"];
const runningStatuses = ["queued", "running", "retry_scheduled"];
const activeRun = (run?: SeoRun | null) =>
  Boolean(run && runningStatuses.includes(run.status));

function useSeoAction(websiteId: string, refresh?: () => void) {
  const { project, locale } = useWorkspace();
  const t = seoText(locale);
  const mutation = useMutation(refresh);
  const send = (payload: SeoAction) =>
    mutation.run(async () => {
      try {
        return await post(
          intelligencePath(project.id, websiteId, "/actions"),
          payload,
        );
      } catch (error) {
        throw new Error(seoError(error, t));
      }
    });
  return { ...mutation, send };
}

function useSeoStatus(websiteId: string) {
  const { project } = useWorkspace();
  const path = intelligencePath(project.id, websiteId, "/status");
  const result = useResource<SeoStatus>(path);
  const data = result.path === path ? result.data : null;
  const refresh = result.refresh;
  const live = activeRun(data?.latestSync) || activeRun(data?.latestAudit);
  useEffect(() => {
    if (!live) return;
    const timer = window.setTimeout(refresh, 4_000);
    return () => window.clearTimeout(timer);
  }, [data, refresh, live]);
  return { ...result, data };
}

function ActionState({
  state,
  label,
}: {
  state: ReturnType<typeof useSeoAction>;
  label: string;
}) {
  if (state.error) return <Alert kind="error">{state.error}</Alert>;
  if (state.success) return <Alert kind="success">{label}</Alert>;
  return null;
}

function QueueButton({
  action,
  websiteId,
  label,
  refresh,
  disabled = false,
}: {
  action: Exclude<QueuedAction, "sync" | "audit">;
  websiteId: string;
  label: string;
  refresh: () => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const mutation = useSeoAction(websiteId, refresh);
  const requestId = useRef<string>(null);
  return (
    <div className={styles.body}>
      <div>
        <Button
          type="button"
          disabled={mutation.pending || disabled}
          onClick={async () => {
            requestId.current ??= crypto.randomUUID();
            const result = await mutation.send({
              action,
              idempotencyKey: requestId.current,
            });
            if (result !== undefined) requestId.current = null;
          }}
        >
          {label}
        </Button>
      </div>
      <ActionState state={mutation} label={t.actionQueued} />
    </div>
  );
}

function RunSummary({ run }: { run: SeoRun }) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const progress = run.progress;
  const checked = progress?.checkedUrls ?? run.checkedUrls;
  const completed = progress?.completedWindows ?? run.processedDays;
  const total = progress?.totalWindows ?? run.totalDays;
  return (
    <div className={styles.body}>
      <div className={styles.actions}>
        <Status value={run.status} label={seoValue(locale, run.status)} />
        <span className="field-hint">
          {seoWhen(
            run.finishedAt ?? run.startedAt ?? run.createdAt,
            locale,
            true,
          )}
        </span>
      </div>
      {completed != null && total != null && total > 0 && (
        <label className={styles.progress}>
          {t.progress} · {completed} / {total}
          <progress max={total} value={completed} />
        </label>
      )}
      {checked != null && (
        <p>
          {t.checkedUrls} · {checked}
        </p>
      )}
      {(run.error || run.errorCode) && (
        <p className="field-hint">{run.error ?? run.errorCode}</p>
      )}
    </div>
  );
}

export function OverviewOperations({
  website,
  canManage,
  provider,
}: SelectedWebsite) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = seoIntelligenceText(locale);
  const id = useId();
  const status = useSeoStatus(website.id);
  const action = useSeoAction(website.id, status.refresh);
  const [requested, setRequested] = useState<"sync" | "cancel">("sync");
  const requestId = useRef<{ days: FormDataEntryValue | null; key: string }>(
    null,
  );
  const recommendations = useSeoReport("recommendations", {
    websiteId: website.id,
    provider,
    limit: 3,
    recommendationStatus: "open",
  });
  const latestSync = status.data?.latestSync;
  const latestAudit = status.data?.latestAudit;
  return (
    <div className={styles.chartGrid}>
      <section className="panel" aria-label={t.sync}>
        <div className="panel-head">
          <h2>{t.sync}</h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          {status.loading && !status.data && (
            <Loading label={seoText(locale).loading} />
          )}
          {status.error && (
            <SeoRequestError error={status.error} retry={status.refresh} />
          )}
          {status.data && (
            <>
              {latestSync ? <RunSummary run={latestSync} /> : <p>{t.noRuns}</p>}
              {canManage &&
                (latestSync && activeRun(latestSync) ? (
                  <div>
                    <Button
                      variant="outline"
                      disabled={action.pending}
                      onClick={() => {
                        setRequested("cancel");
                        void action.send({
                          action: "cancel",
                          id: latestSync.id,
                        });
                      }}
                    >
                      {t.cancelJob}
                    </Button>
                  </div>
                ) : (
                  <form
                    className={styles.form}
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const value = new FormData(event.currentTarget).get(
                        "days",
                      );
                      setRequested("sync");
                      if (
                        !requestId.current ||
                        requestId.current.days !== value
                      ) {
                        requestId.current = {
                          days: value,
                          key: crypto.randomUUID(),
                        };
                      }
                      const result = await action.send({
                        action: "sync",
                        ...(value ? { historyDays: Number(value) } : {}),
                        idempotencyKey: requestId.current.key,
                      });
                      if (result !== undefined) requestId.current = null;
                    }}
                  >
                    <Field>
                      <FieldLabel htmlFor={id}>{t.syncHistory}</FieldLabel>
                      <Input
                        id={id}
                        name="days"
                        type="number"
                        min={7}
                        max={status.data.settings.retentionDays}
                        step={1}
                      />
                    </Field>
                    <div>
                      <Button type="submit" disabled={action.pending}>
                        {t.syncStart}
                      </Button>
                    </div>
                  </form>
                ))}
              <ActionState
                state={action}
                label={requested === "sync" ? t.actionQueued : t.changesSaved}
              />
            </>
          )}
        </div>
      </section>
      <section className="panel" aria-label={t.lastAudit}>
        <div className="panel-head">
          <h2>{t.lastAudit}</h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          {status.loading && !status.data && (
            <Loading label={seoText(locale).loading} />
          )}
          {status.data &&
            (latestAudit ? (
              <RunSummary run={latestAudit} />
            ) : (
              <p>{t.noAudit}</p>
            ))}
          <AppLink href={hrefOf("seo-audits")} className="text-link">
            {seoViews.audit[locale]}
          </AppLink>
        </div>
      </section>
      <section className="panel" aria-label={seoViews.recommendations[locale]}>
        <div className="panel-head">
          <h2>{seoViews.recommendations[locale]}</h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          {recommendations.loading && (
            <Loading label={seoText(locale).loading} />
          )}
          {recommendations.error && (
            <SeoRequestError
              error={recommendations.error}
              retry={recommendations.refresh}
            />
          )}
          {recommendations.data && (
            <>
              <ReportAvailability report={recommendations.data} />
              {!recommendations.data.error &&
                (recommendations.data.data.records?.length ? (
                  <ul className={styles.list}>
                    {(
                      recommendations.data.data.records as SeoRecommendation[]
                    ).map((record) => (
                      <li key={record.id} className={styles.row}>
                        <span>
                          {record.message ?? seoValue(locale, record.category)}
                        </span>
                        <Badge>{seoValue(locale, record.priority)}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t.noRecommendations}</p>
                ))}
            </>
          )}
          <AppLink href={hrefOf("seo-recommendations")} className="text-link">
            {seoViews.recommendations[locale]}
          </AppLink>
        </div>
      </section>
    </div>
  );
}

function SelectFilter({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        className="input"
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t.filterAll}</option>
        {options.map((value) => (
          <option key={value} value={value}>
            {seoValue(locale, value)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function Evidence({ evidence }: { evidence?: Record<string, unknown> }) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  if (!evidence || !Object.keys(evidence).length) return null;
  return (
    <details className={styles.notes}>
      <summary>{t.evidence}</summary>
      <pre className={styles.evidence}>{JSON.stringify(evidence, null, 2)}</pre>
    </details>
  );
}

function RecommendationDetail({
  record,
  websiteId,
  canManage,
  onClose,
  refresh,
}: {
  record: SeoRecommendation;
  websiteId: string;
  canManage: boolean;
  onClose: () => void;
  refresh: () => void;
}) {
  const { locale } = useWorkspace();
  const { modules, hrefOf } = useShell();
  const t = seoIntelligenceText(locale);
  const work = modules.find((module) => module.id === "work");
  const cms = modules.find((module) => module.id === "cms");
  const canPropose =
    work?.enabled && ["editor", "owner"].includes(work.access ?? "");
  const entryId =
    record.cmsEntryId ??
    (typeof record.evidence?.entryId === "string"
      ? record.evidence.entryId
      : null);
  const state = useSeoAction(websiteId, refresh);
  const [successLabel, setSuccessLabel] = useState(t.changesSaved);
  const [status, setStatus] = useState(record.status);
  const changeStatus = async (next: string) => {
    setSuccessLabel(t.changesSaved);
    if (
      (await state.send({
        action: "recommendation_update",
        id: record.id,
        status: next,
      })) !== undefined
    ) {
      setStatus(next);
    }
  };
  return (
    <Modal title={t.details} onClose={onClose} wide>
      <div className={styles.body}>
        {record.message && <p>{record.message}</p>}
        <SeoDetailsGrid
          entries={[
            { label: t.url, value: record.url },
            { label: t.status, value: seoValue(locale, status) },
            { label: t.category, value: seoValue(locale, record.category) },
            { label: t.priority, value: seoValue(locale, record.priority) },
            { label: t.source, value: record.source },
            {
              label: t.confidence,
              value:
                typeof record.confidence === "string"
                  ? seoValue(locale, record.confidence)
                  : record.confidence,
            },
            { label: t.ruleVersion, value: record.ruleVersion },
            {
              label: t.period,
              value:
                record.startDate && record.endDate
                  ? `${seoWhen(record.startDate, locale)} – ${seoWhen(record.endDate, locale)}`
                  : null,
            },
            {
              label: t.foundAt,
              value: seoWhen(record.detectedAt, locale, true),
            },
            {
              label: t.lastFoundAt,
              value: seoWhen(record.lastDetectedAt, locale, true),
            },
          ]}
        />
        <Evidence evidence={record.evidence} />
        {cms?.enabled && cms.access !== "none" && entryId && (
          <AppLink
            className="text-link"
            href={`${hrefOf("cms.entries")}?entry=${encodeURIComponent(entryId)}`}
          >
            {t.openContent}
          </AppLink>
        )}
        {work?.enabled && work.access !== "none" && record.taskId && (
          <AppLink
            className="text-link"
            href={`${hrefOf("work-tasks")}?task=${encodeURIComponent(record.taskId)}`}
          >
            {t.openTask}
          </AppLink>
        )}
        {canManage && (
          <div className={styles.actions}>
            {status === "accepted" && <Button asChild variant="outline">
              <AppLink href={`${hrefOf("seo-measures")}?${new URLSearchParams({ website: websiteId, recommendation: record.id })}`}>
                {strategyText(locale)("recordMeasure")}
              </AppLink>
            </Button>}
            {status !== "accepted" && (
              <Button
                disabled={state.pending}
                onClick={() => void changeStatus("accepted")}
              >
                {t.accept}
              </Button>
            )}
            {status !== "dismissed" && (
              <Button
                variant="outline"
                disabled={state.pending}
                onClick={() => void changeStatus("dismissed")}
              >
                {t.dismiss}
              </Button>
            )}
            {canPropose && !record.taskId && (
              <Button
                variant="outline"
                disabled={state.pending}
                onClick={() => {
                  setSuccessLabel(t.actionProposed);
                  void state.send({ action: "task_propose", id: record.id });
                }}
              >
                {t.proposeTask}
              </Button>
            )}
          </div>
        )}
        <ActionState state={state} label={successLabel} />
      </div>
    </Modal>
  );
}

function RecommendationList({ website, provider, canManage }: SelectedWebsite) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const linkedRecommendation = useSearchParams()?.get("recommendation");
  const [filters, setFilters] = useState({
    status: "",
    priority: "",
    category: "",
  });
  const [selected, setSelected] = useState<SeoRecommendation | null>(null);
  const [openLinked, setOpenLinked] = useState(Boolean(linkedRecommendation));
  const pagination = useSeoPagination();
  const report = useSeoReport("recommendations", {
    websiteId: website.id,
    provider,
    limit: 20,
    ...(filters.status ? { recommendationStatus: filters.status } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(pagination.cursor ? { cursor: pagination.cursor } : {}),
  });
  const rows = (report.data?.data.records ?? []) as SeoRecommendation[];
  const recommendation = selected ?? (openLinked ? rows.find(({ id }) => id === linkedRecommendation) : null);
  return (
    <section className="panel" aria-label={seoViews.recommendations[locale]}>
      <div className={`panel-body ${styles.body}`}>
        <div className={styles.fields}>
          {(
            [
              ["status", recommendationStatuses],
              ["priority", recommendationPriorities],
              ["category", recommendationCategories],
            ] as const
          ).map(([key, options]) => (
            <SelectFilter
              key={key}
              label={t[key]}
              options={options}
              value={filters[key]}
              onChange={(value) => {
                pagination.reset();
                setFilters({ ...filters, [key]: value });
              }}
            />
          ))}
        </div>
        <div className={styles.actions}>
          {canManage && (
            <QueueButton
              action="recommendations"
              websiteId={website.id}
              label={t.analyze}
              refresh={report.refresh}
            />
          )}
          <Button
            variant="outline"
            onClick={report.refresh}
            disabled={report.loading}
          >
            {t.refresh}
          </Button>
        </div>
        {report.loading && <Loading label={seoText(locale).loading} />}
        {report.error && (
          <SeoRequestError error={report.error} retry={report.refresh} />
        )}
        {report.data && <ReportAvailability report={report.data} />}
        {report.data &&
          !report.data.error &&
          (rows.length ? (
            <ul className={styles.list}>
              {rows.map((row) => (
                <li key={row.id} className={styles.row}>
                  <div className={styles.record}>
                    <button
                      className="row-button"
                      onClick={() => setSelected(row)}
                    >
                      {row.message ?? seoValue(locale, row.category)}
                    </button>
                    {row.url && <span className="field-hint">{row.url}</span>}
                  </div>
                  <div className={styles.actions}>
                    <Badge>{seoValue(locale, row.priority)}</Badge>
                    <Status
                      value={row.status}
                      label={seoValue(locale, row.status)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon={ListChecks} title={t.noRecommendations} />
          ))}
        <SeoPager
          pagination={pagination}
          next={report.data?.pagination.nextCursor}
        />
        {recommendation && (
          <RecommendationDetail
            record={recommendation}
            websiteId={website.id}
            canManage={canManage}
            onClose={() => { setSelected(null); setOpenLinked(false); }}
            refresh={report.refresh}
          />
        )}
      </div>
    </section>
  );
}

export function SeoRecommendationsPage() {
  const { locale } = useWorkspace();
  const websiteId = useSearchParams()?.get("website") ?? undefined;
  return (
    <SeoWorkspace
      title={seoViews.recommendations[locale]}
      description={seoIntelligenceText(locale).recommendationsDescription}
      initialWebsiteId={websiteId}
    >
      {(selection) => <RecommendationList {...selection} />}
    </SeoWorkspace>
  );
}

function FindingTaskButton({
  websiteId,
  auditRunId,
  id,
}: {
  websiteId: string;
  auditRunId: string;
  id: string;
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const { modules } = useShell();
  const mutation = useSeoAction(websiteId);
  const work = modules.find((module) => module.id === "work");
  if (!work?.enabled || !["owner", "editor"].includes(work.access ?? ""))
    return null;
  return (
    <div className={styles.body}>
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={mutation.pending || mutation.success}
          onClick={() =>
            void mutation.send({ action: "task_propose", id, auditRunId })
          }
        >
          {t.proposeTask}
        </Button>
      </div>
      <ActionState state={mutation} label={t.actionProposed} />
    </div>
  );
}

function Findings({
  findings,
  taskSource,
}: {
  findings: SeoFinding[];
  taskSource?: { websiteId: string; auditRunId: string };
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  if (!findings.length) return <Empty icon={ScanSearch} title={t.noFindings} />;
  return (
    <ul className={styles.list}>
      {findings.map((finding, index) => (
        <li
          key={finding.id ?? `${finding.code}:${finding.url}:${index}`}
          className={styles.record}
        >
          <div className={styles.actions}>
            <strong>{finding.message ?? finding.code}</strong>
            <Badge
              tone={
                finding.severity === "error"
                  ? "danger"
                  : finding.severity === "warning"
                    ? "warning"
                    : "neutral"
              }
            >
              {seoValue(locale, finding.severity)}
            </Badge>
          </div>
          {finding.url && <p>{finding.url}</p>}
          {finding.source && (
            <p className="field-hint">
              {t.source} · {finding.source}
            </p>
          )}
          <Evidence evidence={finding.evidence} />
          {taskSource && finding.id && (
            <FindingTaskButton id={finding.id} {...taskSource} />
          )}
        </li>
      ))}
    </ul>
  );
}

function AuditDetail({
  websiteId,
  id,
  canManage,
  onClose,
}: {
  websiteId: string;
  id: string;
  canManage: boolean;
  onClose: () => void;
}) {
  const { project, locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const pagination = useSeoPagination();
  const offset = pagination.cursor ?? "0";
  const path = intelligencePath(
    project.id,
    websiteId,
    `/audits/${encodeURIComponent(id)}?offset=${offset}`,
  );
  const detail = useResource<SeoAudit>(path);
  const audit = detail.path === path ? detail.data : null;
  const coverage = audit?.result?.coverage ?? audit?.coverage;
  const findings = audit?.result?.findings ?? audit?.findings ?? [];
  return (
    <Modal title={t.showRun} onClose={onClose} wide>
      <div className={styles.body}>
        {detail.loading && <Loading label={seoText(locale).loading} />}
        {detail.error && (
          <SeoRequestError error={detail.error} retry={detail.refresh} />
        )}
        {audit && (
          <>
            <RunSummary
              run={{
                ...audit,
                checkedUrls: audit.result?.checkedUrls ?? audit.checkedUrls,
              }}
            />
            {!!coverage?.length && (
              <details className={styles.notes}>
                <summary>{t.coverage}</summary>
                <ul>
                  {coverage.map((value) => (
                    <li key={value}>{value}</li>
                  ))}
                </ul>
              </details>
            )}
            <Findings
              findings={findings}
              taskSource={canManage ? { websiteId, auditRunId: id } : undefined}
            />
            <SeoPager
              pagination={pagination}
              next={audit.nextOffset?.toString()}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function AuditList({ website, provider, canManage }: SelectedWebsite) {
  const { locale, project } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const status = useSeoStatus(website.id);
  const pagination = useSeoPagination();
  const [severity, setSeverity] = useState("");
  const [selected, setSelected] = useState("");
  const [confirm, setConfirm] = useState(false);
  const cursor = pagination.cursor
    ? `?cursor=${encodeURIComponent(pagination.cursor)}`
    : "";
  const path = intelligencePath(project.id, website.id, `/audits${cursor}`);
  const history = useResource<SeoList<SeoAudit>>(path);
  const findingsPage = useSeoPagination();
  const report = useSeoReport("audit", {
    websiteId: website.id,
    provider,
    limit: 20,
    ...(severity ? { severity } : {}),
    ...(findingsPage.cursor ? { cursor: findingsPage.cursor } : {}),
  });
  const state = useSeoAction(website.id, () => {
    status.refresh();
    history.refresh();
    report.refresh();
  });
  const requestId = useRef<string>(null);
  const audit = status.data?.latestAudit;
  const finishedAudit = audit?.finishedAt;
  const refreshHistory = history.refresh;
  const refreshFindings = report.refresh;
  const lastCompletedStamp = useRef<string | null | undefined>(undefined);
  const statusLoaded = Boolean(status.data);
  useEffect(() => {
    if (!statusLoaded) return;
    if (
      finishedAudit &&
      lastCompletedStamp.current !== undefined &&
      finishedAudit !== lastCompletedStamp.current
    ) {
      refreshHistory();
      refreshFindings();
    }
    lastCompletedStamp.current = finishedAudit ?? null;
  }, [finishedAudit, statusLoaded, refreshHistory, refreshFindings]);
  const rows = history.path === path ? history.data?.items : null;
  return (
    <>
      <section className="panel" aria-label={t.lastAudit}>
        <div className="panel-head">
          <h2>{t.lastAudit}</h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          {status.loading && !status.data && (
            <Loading label={seoText(locale).loading} />
          )}
          {status.error && (
            <SeoRequestError error={status.error} retry={status.refresh} />
          )}
          {audit && <RunSummary run={audit} />}
          {canManage && status.data && (
            <div>
              <Button
                disabled={
                  !status.data.settings.crawlEnabled || activeRun(audit)
                }
                onClick={() => setConfirm(true)}
              >
                {t.auditStart}
              </Button>
              {!status.data.settings.crawlEnabled && (
                <p className="field-hint">{t.crawlingOff}</p>
              )}
            </div>
          )}
          <ActionState state={state} label={t.actionQueued} />
          <SelectFilter
            label={t.severity}
            options={auditSeverities}
            value={severity}
            onChange={(value) => {
              findingsPage.reset();
              setSeverity(value);
            }}
          />
          {report.loading && <Loading label={seoText(locale).loading} />}
          {report.error && (
            <SeoRequestError error={report.error} retry={report.refresh} />
          )}
          {report.data && <ReportAvailability report={report.data} />}
          {report.data?.data.lastAnalysisAt && (
            <p className="field-hint">
              {t.lastCompletedAudit} ·{" "}
              {seoWhen(report.data.data.lastAnalysisAt, locale, true)}
            </p>
          )}
          {report.data && !report.data.error && (
            <Findings
              findings={(report.data.data.records ?? []) as SeoFinding[]}
            />
          )}
          <SeoPager
            pagination={findingsPage}
            next={report.data?.pagination.nextCursor}
          />
        </div>
      </section>
      <section className="panel" aria-label={t.auditHistory}>
        <div className="panel-head">
          <h2>{t.auditHistory}</h2>
        </div>
        <div className={`panel-body ${styles.body}`}>
          {history.loading && <Loading label={seoText(locale).loading} />}
          {history.error && (
            <SeoRequestError error={history.error} retry={history.refresh} />
          )}
          {rows &&
            (rows.length ? (
              <ul className={styles.list}>
                {rows.map((item) => (
                  <li key={item.id} className={styles.row}>
                    <RunSummary run={item} />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSelected(item.id)}
                    >
                      {t.showRun}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon={ScanSearch} title={t.noAudit} />
            ))}
          <SeoPager
            pagination={pagination}
            next={history.path === path ? history.data?.nextCursor : null}
          />
        </div>
      </section>
      {confirm && (
        <Modal
          title={t.auditStart}
          description={t.auditApproval}
          onClose={() => {
            if (!state.pending) setConfirm(false);
          }}
        >
          <div className={styles.body}>
            <ActionState state={state} label={t.actionQueued} />
            <div className={styles.actions}>
              <Button
                disabled={state.pending}
                onClick={async () => {
                  requestId.current ??= crypto.randomUUID();
                  if (
                    (await state.send({
                      action: "audit",
                      idempotencyKey: requestId.current,
                    })) !== undefined
                  ) {
                    requestId.current = null;
                    setConfirm(false);
                  }
                }}
              >
                {t.auditStart}
              </Button>
              <Button
                variant="outline"
                disabled={state.pending}
                onClick={() => setConfirm(false)}
              >
                {seoText(locale).cancel}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {selected && (
        <AuditDetail
          id={selected}
          websiteId={website.id}
          canManage={canManage}
          onClose={() => setSelected("")}
        />
      )}
    </>
  );
}

export function SeoAuditsPage() {
  const { locale } = useWorkspace();
  const websiteId = useSearchParams()?.get("website") ?? undefined;
  return (
    <SeoWorkspace
      title={seoViews.audit[locale]}
      description={seoIntelligenceText(locale).auditDescription}
      manage
      initialWebsiteId={websiteId}
    >
      {(selection) => <AuditList {...selection} />}
    </SeoWorkspace>
  );
}

function ReportDetail({
  websiteId,
  id,
  onClose,
}: {
  websiteId: string;
  id: string;
  onClose: () => void;
}) {
  const { project, locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const path = intelligencePath(
    project.id,
    websiteId,
    `/reports/${encodeURIComponent(id)}`,
  );
  const resource = useResource<SeoSavedReport>(path);
  const item = resource.path === path ? resource.data : null;
  const data = item?.status === "succeeded" ? item.result : null;
  return (
    <Modal title={t.reportDetails} onClose={onClose} wide>
      <div className={styles.body}>
        {resource.loading && <Loading label={seoText(locale).loading} />}
        {resource.error && (
          <SeoRequestError error={resource.error} retry={resource.refresh} />
        )}
        {item && (
          <>
            <SeoDetailsGrid
              entries={[
                {
                  label: t.reportType,
                  value: reportType(item.options?.cadence, t),
                },
                {
                  label: t.period,
                  value: data?.period
                    ? `${seoWhen(data.period.startDate, locale)} – ${seoWhen(data.period.endDate, locale)}`
                    : null,
                },
                {
                  label: t.comparison,
                  value: data?.comparisonPeriod
                    ? `${seoWhen(data.comparisonPeriod.startDate, locale)} – ${seoWhen(data.comparisonPeriod.endDate, locale)}`
                    : null,
                },
                {
                  label: t.lastAudit,
                  value: seoWhen(data?.recentAudit?.finishedAt, locale, true),
                },
                { label: t.inspectedUrls, value: data?.inspectionCount },
              ]}
            />
            <RunSummary run={item} />
            {data && (
              <>
                <ReportAvailability report={data} />
                <SeoMetricStrip
                  metrics={data.metrics}
                  comparison={data.comparisonMetrics}
                />
                {!!data.topPages?.length && (
                  <>
                    <h3>{t.topPages}</h3>
                    <PerformanceTable
                      rows={data.topPages}
                      dimension="page"
                      showChanges
                    />
                  </>
                )}
                {!!data.topKeywords?.length && (
                  <>
                    <h3>{t.topKeywords}</h3>
                    <PerformanceTable
                      rows={data.topKeywords}
                      dimension="query"
                      showChanges
                    />
                  </>
                )}
                {!!data.recommendations?.length && (
                  <ul className={styles.list}>
                    {data.recommendations.map((record) => (
                      <li key={record.id} className={styles.row}>
                        <span>{record.message}</span>
                        <Badge>{seoValue(locale, record.priority)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
                {data.matomo && <MatomoMetrics data={data.matomo} />}
                <ReportFreshness report={data} />
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function reportType(
  type: string | undefined,
  t: ReturnType<typeof seoIntelligenceText>,
) {
  return type === "weekly" || type === "monthly" || type === "manual"
    ? t[type]
    : (type ?? t.unknown);
}

function SavedReports({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  const [selected, setSelected] = useState("");
  const pagination = useSeoPagination();
  const query = pagination.cursor
    ? `?cursor=${encodeURIComponent(pagination.cursor)}`
    : "";
  const path = intelligencePath(project.id, website.id, `/reports${query}`);
  const resource = useResource<SeoList<SeoSavedReport>>(path);
  const data = resource.path === path ? resource.data : null;
  return (
    <section className="panel" aria-label={seoViews.reports[locale]}>
      <div className={`panel-body ${styles.body}`}>
        <div className={styles.actions}>
          {canManage && (
            <QueueButton
              action="report"
              websiteId={website.id}
              label={t.generateReport}
              refresh={resource.refresh}
            />
          )}
          <Button
            variant="outline"
            disabled={resource.loading}
            onClick={resource.refresh}
          >
            {t.refresh}
          </Button>
        </div>
        {resource.loading && <Loading label={seoText(locale).loading} />}
        {resource.error && (
          <SeoRequestError error={resource.error} retry={resource.refresh} />
        )}
        {data &&
          (data.items.length ? (
            <ul className={styles.list}>
              {data.items.map((item) => (
                <li key={item.id} className={styles.row}>
                  <div className={styles.record}>
                    <strong>{reportType(item.options?.cadence, t)}</strong>
                    <span className="field-hint">
                      {seoWhen(item.createdAt, locale, true)}
                    </span>
                    <Status
                      value={item.status}
                      label={seoValue(locale, item.status)}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelected(item.id)}
                  >
                    {t.reportDetails}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={t.noReports} icon={FileText} />
          ))}
        <SeoPager pagination={pagination} next={data?.nextCursor} />
        {selected && (
          <ReportDetail
            id={selected}
            websiteId={website.id}
            onClose={() => setSelected("")}
          />
        )}
      </div>
    </section>
  );
}

export function SeoSavedReportsPage() {
  const { locale } = useWorkspace();
  return (
    <SeoWorkspace
      title={seoViews.reports[locale]}
      description={seoIntelligenceText(locale).reportsDescription}
    >
      {(selection) => <SavedReports {...selection} />}
    </SeoWorkspace>
  );
}

function ContentDetail({
  websiteId,
  entry,
  onClose,
}: {
  websiteId: string;
  entry: SeoContent;
  onClose: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = seoIntelligenceText(locale);
  const [includeKeywords, setIncludeKeywords] = useState(false);
  const path = intelligencePath(
    project.id,
    websiteId,
    `/content/${encodeURIComponent(entry.entryId)}?includeKeywords=${includeKeywords}`,
  );
  const resource = useResource<SeoContentPerformance>(path);
  const data = resource.path === path ? resource.data : null;
  const published = data?.entry ?? entry;
  const chart = data?.performance;
  const comparison = chart?.comparisonPeriod;
  return (
    <Modal title={entry.title} onClose={onClose} wide>
      <div className={styles.body}>
        <SeoDetailsGrid
          entries={[
            { label: t.url, value: published.url },
            {
              label: t.publishedAt,
              value: seoWhen(published.lastPublishedAt, locale, true),
            },
            { label: t.revision, value: published.revision },
            { label: t.metaTitle, value: published.metaTitle },
            { label: t.metaDescription, value: published.metaDescription },
          ]}
        />
        <div className={styles.actions}>
          <AppLink
            className="text-link"
            href={`${hrefOf("cms.entries")}?entry=${encodeURIComponent(entry.entryId)}`}
          >
            {t.openContent}
          </AppLink>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={includeKeywords}
              onChange={(event) => setIncludeKeywords(event.target.checked)}
            />
            {t.showKeywords}
          </label>
        </div>
        {resource.loading && <Loading label={seoText(locale).loading} />}
        {resource.errorPath === path && resource.error && (
          <SeoRequestError error={resource.error} retry={resource.refresh} />
        )}
        {chart && data && (
          <>
            <h3>{t.contentPerformance}</h3>
            <p className="field-hint">{t.observation}</p>
            <SeoDetailsGrid
              entries={[
                {
                  label: t.period,
                  value: `${seoWhen(chart.period.startDate, locale)} – ${seoWhen(chart.period.endDate, locale)}`,
                },
                {
                  label:
                    data.comparison === "publication_windows_observational"
                      ? t.beforeAfter
                      : t.comparison,
                  value: comparison
                    ? `${seoWhen(comparison.startDate, locale)} – ${seoWhen(comparison.endDate, locale)}`
                    : null,
                },
                {
                  label: t.indexingState,
                  value:
                    data.indexing.data.inspection?.indexingState ??
                    data.indexing.error?.code,
                },
              ]}
            />
            <ReportAvailability report={chart} />
            <SeoMetricStrip
              metrics={chart.metrics}
              comparison={chart.comparisonMetrics}
            />
            {!!chart.rows.length && chart.dimension && (
              <PerformanceTable rows={chart.rows} dimension={chart.dimension} />
            )}
            {includeKeywords && data.keywords && (
              <>
                <h3>{t.topKeywords}</h3>
                <ReportAvailability report={data.keywords} />
                <PerformanceTable rows={data.keywords.rows} dimension="query" />
              </>
            )}
            {includeKeywords && !data.keywords && (
              <Alert>{t.keywordHelp}</Alert>
            )}
            <ReportFreshness
              report={{
                ...chart,
                warnings: [...chart.warnings, ...data.warnings],
              }}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function PublishedContent({ website }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { modules } = useShell();
  const t = seoIntelligenceText(locale);
  const cms = modules.find((module) => module.id === "cms");
  const [selected, setSelected] = useState<SeoContent | null>(null);
  const pagination = useSeoPagination();
  const query = pagination.cursor
    ? `?cursor=${encodeURIComponent(pagination.cursor)}`
    : "";
  const path =
    cms?.enabled && cms.access !== "none"
      ? intelligencePath(project.id, website.id, `/content${query}`)
      : null;
  const resource = useResource<SeoList<SeoContent>>(path);
  const data = resource.path === path ? resource.data : null;
  if (!path) return null;
  return (
    <section className="panel" aria-label={t.publishedContent}>
      <div className="panel-head">
        <h2>{t.publishedContent}</h2>
      </div>
      <div className={`panel-body ${styles.body}`}>
        {resource.loading && <Loading label={seoText(locale).loading} />}
        {resource.errorPath === path && resource.error && (
          <SeoRequestError error={resource.error} retry={resource.refresh} />
        )}
        {data &&
          (data.items.length ? (
            <ul className={styles.list}>
              {data.items.map((item) => (
                <li key={item.entryId} className={styles.record}>
                  <button
                    className="row-button"
                    onClick={() => setSelected(item)}
                  >
                    {item.title}
                  </button>
                  <span className="field-hint">
                    {item.url} · {seoWhen(item.lastPublishedAt, locale)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={t.noContent} icon={FileText} />
          ))}
        <SeoPager pagination={pagination} next={data?.nextCursor} />
        {selected && (
          <ContentDetail
            websiteId={website.id}
            entry={selected}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </section>
  );
}

export function SeoPagesPage() {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  return (
    <SeoWorkspace
      title={seoViews.pages[locale]}
      description={t.searchDescription}
    >
      {(selection) => (
        <>
          <SearchReport kind="pages" {...selection} />
          <PublishedContent {...selection} />
        </>
      )}
    </SeoWorkspace>
  );
}
