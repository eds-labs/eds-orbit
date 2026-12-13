"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Button, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { collectionPath, patch, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { AdvancedPromptChoice, useSeoEntitlements } from "./advanced-ui";
import { keywordIntelligencePath, type KeywordList } from "./keyword-api";
import {
  dateLabel,
  KeywordIntelWorkspace,
  KeywordResourceState,
  numberLabel,
} from "./keyword-ui";
import {
  advancedMetrics,
  conversionMetrics,
  measureKinds,
  measureStatuses,
  metrics,
  professionalMetrics,
  seoAnalyticsPath,
  strategyPath,
  type ConversionMapping,
  type Measure,
  type MeasureTask,
  type StrategyMetric,
} from "./strategy-api";
import { localDateTime } from "./strategy-content-data";
import { strategyText, strategyViews } from "./strategy-labels";
import {
  formValue,
  StrategyDefinitionList,
  StrategyEditor,
  StrategyFormActions,
  StrategyInput,
  StrategySelect,
  StrategyTextarea,
  useStrategyMutation,
} from "./strategy-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";

const labels = {
  add: ["New measure", "Neue Maßnahme"],
  record: ["Record measure", "Maßnahme erfassen"],
  content_new: ["New content", "Neue Inhalte"],
  content_refresh: ["Content refresh", "Content-Aktualisierung"],
  technical: ["Technical improvement", "Technische Verbesserung"],
  metadata: ["Metadata", "Metadaten"],
  internal_links: ["Internal links", "Interne Verlinkung"],
  other: ["Other", "Sonstiges"],
  proposed: ["Proposed", "Vorgeschlagen"],
  planned: ["Planned", "Geplant"],
  in_progress: ["In progress", "In Umsetzung"],
  implemented: ["Implemented", "Umgesetzt"],
  evaluated: ["Evaluated", "Ausgewertet"],
  expected: ["Expected effect", "Erwartete Wirkung"],
  wholeWebsite: ["Website-wide measurement", "Messung auf Website-Ebene"],
  restrictedEvidence: [
    "Current source access is required",
    "Aktueller Zugriff auf die Datenquelle erforderlich",
  ],
  recommendation: ["SEO recommendation", "SEO-Empfehlung"],
  kind: ["Optimization type", "Art der Optimierung"],
  history: ["History", "Verlauf"],
  emptyHistory: ["No events recorded.", "Keine Ereignisse erfasst."],
  details: ["Open measure", "Maßnahme öffnen"],
  task: ["Project task", "Projektaufgabe"],
  taskProposal: [
    "Propose task for approval",
    "Aufgabe zur Freigabe vorschlagen",
  ],
  approvals: ["Open approvals", "Freigaben öffnen"],
  pending: [
    "Task proposal submitted for approval.",
    "Aufgabenvorschlag zur Freigabe eingereicht.",
  ],
  workUnavailable: [
    "Project tasks require access to the project management module.",
    "Projektaufgaben setzen Zugriff auf das Projektmanagement voraus.",
  ],
  assess: ["Assess optimization", "Optimierung auswerten"],
  compare: ["Compare", "Vergleichen"],
  beforeStart: [
    "Comparison period start",
    "Vergleichszeitraum vor Umsetzung (Beginn)",
  ],
  beforeEnd: [
    "Comparison period end",
    "Vergleichszeitraum vor Umsetzung (Ende)",
  ],
  afterStart: ["Observation period start", "Zeitraum nach Umsetzung (Beginn)"],
  afterEnd: ["Observation period end", "Zeitraum nach Umsetzung (Ende)"],
  before: ["Baseline observation", "Messung vor der Umsetzung"],
  after: ["Follow-up observation", "Messung nach der Umsetzung"],
  change: ["Observed change", "Beobachtete Veränderung"],
  measurementContext: [
    "Compare non-overlapping periods of equal length around the implementation date. Other changes may also affect the result.",
    "Vergleiche gleich lange, getrennte Zeiträume vor und nach der Umsetzung. Auch andere Veränderungen können das Ergebnis beeinflussen.",
  ],
  mapping: ["Conversion mapping", "Conversion-Zuordnung"],
  created: ["Measure recorded", "Maßnahme erfasst"],
  status_changed: ["Status changed", "Status geändert"],
  responsible_changed: ["Responsible member changed", "Verantwortung geändert"],
  includedPeriods: [
    "Use equal periods before and after the date of implementation.",
    "Verwende gleich lange Zeiträume vor und nach dem Umsetzungsdatum.",
  ],
  task_linked: ["Task linked", "Aufgabe verknüpft"],
  task_proposed: ["Task proposed", "Aufgabe vorgeschlagen"],
  assessment: ["Assessment recorded", "Auswertung erfasst"],
} as const;

const copy = (locale: "de" | "en") => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

export function SeoMeasuresPage() {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  return (
    <KeywordIntelWorkspace
      title={strategyViews.measures[locale]}
      description={t("measuresDescription")}
    >
      {(selection) => <MeasureWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function MeasureWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const links = useSearchParams();
  const t = strategyText(locale);
  const c = copy(locale);
  const recommendationId =
    links?.get("website") === website.id ? links.get("recommendation") : null;
  const [creating, setCreating] = useState(Boolean(recommendationId));
  const [selected, setSelected] = useState(
    links?.get("website") === website.id ? links.get("measure") : null,
  );
  const base = strategyPath(project.id, "/measures");
  const path = `${base}?${new URLSearchParams({ websiteId: website.id })}`;
  const result = useResource<{ items: Measure[] }>(path);
  const items =
    result.path === path && !result.error ? result.data?.items : null;
  return (
    <>
      {canManage ? (
        <div className={styles.actions}>
          <Button onClick={() => setCreating(true)}>{c("add")}</Button>
        </div>
      ) : (
        <Alert>{t("readonly")}</Alert>
      )}
      <KeywordResourceState state={result} path={path} />
      {items && (
        <section
          className={`card ${styles.form}`}
          aria-label={strategyViews.measures[locale]}
        >
          {items.length ? (
            <ul className={styles.list}>
              {items.map((measure) => (
                <li className={styles.row} key={measure.id}>
                  <div className={styles.record}>
                    <strong>{measure.title}</strong>
                    <span className="muted">
                      {[c(measure.kind), measure.landingUrl]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    <Badge>{c(measure.status)}</Badge>
                    <Button
                      onClick={() => setSelected(measure.id)}
                      size="sm"
                      variant="outline"
                    >
                      {c("details")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("noRecords")}</p>
          )}
        </section>
      )}
      {canManage && creating && (
        <MeasureCreator
          base={base}
          websiteId={website.id}
          recommendationId={recommendationId}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setSelected(id);
            result.refresh();
          }}
        />
      )}
      {selected && (
        <MeasureDetail
          base={`${base}/${encodeURIComponent(selected)}`}
          canManage={canManage}
          onClose={() => setSelected(null)}
          refreshList={result.refresh}
        />
      )}
    </>
  );
}

function MeasureCreator({
  base,
  websiteId,
  recommendationId,
  onSaved,
  onClose,
}: {
  base: string;
  websiteId: string;
  recommendationId: string | null;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const { project, locale, identity } = useWorkspace();
  const { hrefOf } = useShell();
  const t = strategyText(locale);
  const c = copy(locale);
  const [dirty, setDirty] = useState(false);
  const change = useStrategyMutation();
  const path = keywordIntelligencePath(
    project.id,
    websiteId,
    "/keywords?status=active&limit=100",
  );
  const keywords = useResource<KeywordList>(path);
  const membersPath =
    project.role === "owner" ? collectionPath(project.id, "members") : null;
  const members = useResource<{
    items: { user: { id: string; name: string | null } }[];
  }>(membersPath);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const optional = [
      "description",
      "landingUrl",
      "keywordId",
      "expectedEffect",
      "ownerUserId",
    ]
      .map((key) => [key, formValue(data, key)] as const)
      .filter(([, value]) => value);
    const saved = await change.run(() =>
      post<{ measure: Measure }>(base, {
        websiteId,
        title: formValue(data, "title"),
        kind: formValue(data, "kind"),
        ...(recommendationId ? { recommendationId } : {}),
        ...Object.fromEntries(optional),
      }),
    );
    if (saved) onSaved(saved.measure.id);
  }

  return (
    <StrategyEditor
      title={c("add")}
      dirty={dirty}
      pending={change.pending}
      onClose={onClose}
    >
      {(close) => (
        <form
          className={styles.form}
          onChange={() => setDirty(true)}
          onSubmit={(event) => void submit(event)}
        >
          <StrategyInput
            label={t("title")}
            name="title"
            maxLength={200}
            required
          />
          <div className={styles.fields}>
            <StrategySelect label={c("kind")} name="kind">
              {measureKinds.map((value) => (
                <option key={value} value={value}>
                  {c(value)}
                </option>
              ))}
            </StrategySelect>
            <StrategyInput
              label={t("landing_page")}
              name="landingUrl"
              type="url"
            />
            <StrategySelect label={t("keyword")} name="keywordId">
              <option value="">{t("leaveBlank")}</option>
              {(keywords.path === path ? keywords.data?.items : [])?.map(
                ({ keyword, country, language, id }) => (
                  <option key={id} value={id}>
                    {keyword} · {country}/{language}
                  </option>
                ),
              )}
            </StrategySelect>
            <StrategySelect
              label={t("owner")}
              name="ownerUserId"
              defaultValue={identity.user.id}
            >
              <option value={identity.user.id}>{t("me")}</option>
              {(members.path === membersPath ? members.data?.items : [])
                ?.filter(({ user }) => user.id !== identity.user.id)
                .map(({ user }) => (
                  <option key={user.id} value={user.id}>
                    {user.name ?? user.id}
                  </option>
                ))}
            </StrategySelect>
          </div>
          <KeywordResourceState state={keywords} path={path} />
          {recommendationId && (
            <AppLink
              href={`${hrefOf("seo-recommendations")}?${new URLSearchParams({ website: websiteId, recommendation: recommendationId })}`}
            >
              {c("recommendation")}
            </AppLink>
          )}
          <StrategyTextarea
            label={t("description")}
            name="description"
            maxLength={2000}
          />
          <StrategyTextarea
            label={c("expected")}
            name="expectedEffect"
            maxLength={1000}
          />
          <StrategyFormActions
            label={c("record")}
            pending={change.pending}
            error={change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}

const progression: Record<Measure["status"], Measure["status"][]> = {
  proposed: ["planned"],
  planned: ["in_progress", "implemented"],
  in_progress: ["implemented"],
  implemented: [],
  evaluated: [],
};

function MeasureDetail({
  base,
  canManage,
  onClose,
  refreshList,
}: {
  base: string;
  canManage: boolean;
  onClose: () => void;
  refreshList: () => void;
}) {
  const { locale } = useWorkspace();
  const { hrefOf, modules } = useShell();
  const t = strategyText(locale);
  const c = copy(locale);
  const result = useResource<{ measure: Measure }>(base);
  const [proposal, setProposal] = useState<MeasureTask | null>(null);
  const [assessment, setAssessment] = useState(false);
  const [nextStatus, setNextStatus] = useState("");
  const [value, setValue] = useState<Measure>();
  const change = useStrategyMutation(refreshList);
  const measure =
    value ??
    (result.path === base && !result.error ? result.data?.measure : null);
  const work = modules.find((module) => module.id === "work");
  const canTask =
    work?.enabled && ["owner", "editor"].includes(work.access ?? "");
  return (
    <>
      <Modal title={measure?.title ?? c("details")} onClose={onClose} wide>
        <div className={styles.body}>
          <KeywordResourceState state={result} path={base} />
          {measure && (
            <>
              <StrategyDefinitionList
                entries={[
                  [c("kind"), c(measure.kind)],
                  [t("status"), c(measure.status)],
                  [t("description"), measure.description],
                  [c("expected"), measure.expectedEffect],
                  [t("landing_page"), measure.landingUrl],
                  [c("implemented"), dateLabel(locale, measure.implementedAt)],
                  [t("owner"), measure.ownerUserId],
                  [
                    c("recommendation"),
                    measure.recommendationId && (
                      <AppLink
                        href={`${hrefOf("seo-recommendations")}?${new URLSearchParams({ website: measure.websiteId, recommendation: measure.recommendationId })}`}
                      >
                        {c("recommendation")}
                      </AppLink>
                    ),
                  ],
                ]}
              />
              {canManage && progression[measure.status].length > 0 && (
                <form
                  className={styles.actions}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    const status = formValue(data, "status");
                    const implementedAt = formValue(data, "implementedAt");
                    void change
                      .run(() =>
                        patch<{ measure: Measure }>(base, {
                          status,
                          ...(implementedAt
                            ? {
                                implementedAt: new Date(
                                  implementedAt,
                                ).toISOString(),
                              }
                            : {}),
                        }),
                      )
                      .then((updated) => {
                        if (updated) {
                          setNextStatus("");
                          setValue(updated.measure);
                        }
                      });
                  }}
                >
                  <StrategySelect
                    label={t("status")}
                    name="status"
                    value={nextStatus}
                    required
                    onChange={(event) =>
                      setNextStatus(event.currentTarget.value)
                    }
                  >
                    <option value="">{t("choose")}</option>
                    {progression[measure.status].map((status) => (
                      <option key={status} value={status}>
                        {c(status)}
                      </option>
                    ))}
                  </StrategySelect>
                  {nextStatus === "implemented" && (
                    <StrategyInput
                      type="datetime-local"
                      name="implementedAt"
                      label={c("implemented")}
                      max={localDateTime(new Date().toISOString())}
                    />
                  )}
                  <Button type="submit" disabled={change.pending}>
                    {t("save")}
                  </Button>
                </form>
              )}
              {canManage && !canTask && !measure.taskId && (
                <p className="muted">{c("workUnavailable")}</p>
              )}
              <div className={styles.actions}>
                {canTask && (measure.taskId || proposal?.taskId) ? (
                  <Button asChild variant="outline">
                    <AppLink
                      href={`${hrefOf("work-tasks")}?task=${encodeURIComponent(measure.taskId ?? proposal?.taskId ?? "")}`}
                    >
                      {c("task")}
                    </AppLink>
                  </Button>
                ) : (
                  canManage &&
                  canTask &&
                  !proposal && (
                    <Button
                      variant="outline"
                      disabled={change.pending}
                      onClick={() => {
                        void change
                          .run(() =>
                            post<MeasureTask>(`${base}/task-proposal`, {}),
                          )
                          .then((result) => {
                            if (result) setProposal(result);
                          });
                      }}
                    >
                      {c("taskProposal")}
                    </Button>
                  )
                )}
                {canManage && measure.implementedAt && (
                  <Button variant="outline" onClick={() => setAssessment(true)}>
                    {c("assess")}
                  </Button>
                )}
              </div>
              {proposal?.status === "pending" && (
                <Alert kind="success">
                  <p>{c("pending")}</p>
                  <AppLink href={hrefOf("decisions")}>{c("approvals")}</AppLink>
                </Alert>
              )}
              {change.error && <Alert kind="error">{change.error}</Alert>}
              <section className={styles.body}>
                <h3>{c("history")}</h3>
                {measure.events?.length ? (
                  <ol className={styles.list}>
                    {measure.events.map((event) => (
                      <li className={styles.record} key={event.id}>
                        <div className={styles.actions}>
                          <strong>
                            {event.kind in labels
                              ? c(event.kind as keyof typeof labels)
                              : event.kind}
                          </strong>
                          <time dateTime={event.createdAt}>
                            {dateLabel(locale, event.createdAt)}
                          </time>
                        </div>
                        <MeasureEvidence evidence={event.evidence} />
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>{c("emptyHistory")}</p>
                )}
              </section>
            </>
          )}
        </div>
      </Modal>
      {assessment && measure && (
        <AssessmentEditor
          base={base}
          websiteId={measure.websiteId}
          onClose={() => setAssessment(false)}
          onSaved={(updated) => {
            setValue(updated);
            setAssessment(false);
            refreshList();
          }}
        />
      )}
    </>
  );
}

function MeasureEvidence({ evidence }: { evidence: unknown }) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const c = copy(locale);
  if (!evidence || typeof evidence !== "object") return null;
  const record = evidence as Record<string, unknown>;
  const observed = (field: unknown) =>
    typeof field === "number"
      ? field
      : field &&
          typeof field === "object" &&
          "value" in field &&
          typeof field.value === "number"
        ? field.value
        : null;
  const before = observed(record.before ?? record.beforeValue);
  const after = observed(record.after ?? record.afterValue);
  const delta = observed(record.delta ?? record.change);
  return (
    <>
      {(before != null || after != null || delta != null) && (
        <StrategyDefinitionList
          entries={[
            [c("before"), numberLabel(locale, before)],
            [c("after"), numberLabel(locale, after)],
            [c("change"), numberLabel(locale, delta)],
          ]}
        />
      )}
      {record.measurementScope === "website" && (
        <Badge>{c("wholeWebsite")}</Badge>
      )}
      {record.restricted === true ? (
        <Badge>{c("restrictedEvidence")}</Badge>
      ) : (
        record.comparable === false && <Badge>{t("limited")}</Badge>
      )}
      {typeof record.to === "string" &&
        measureStatuses.some((status) => status === record.to) && (
          <Badge>{c(record.to as Measure["status"])}</Badge>
        )}
    </>
  );
}

function AssessmentEditor({
  base,
  websiteId,
  onClose,
  onSaved,
}: {
  base: string;
  websiteId: string;
  onClose: () => void;
  onSaved: (measure: Measure) => void;
}) {
  const { project, locale } = useWorkspace();
  const t = strategyText(locale);
  const c = copy(locale);
  const [metric, setMetric] = useState<StrategyMetric>("organic_clicks");
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const change = useStrategyMutation();
  const { license } = useSeoEntitlements();
  const conversion = conversionMetrics.find((item) => item === metric);
  const mappingPath =
    conversion || metric === "conversion_rate"
      ? seoAnalyticsPath(project.id, websiteId, "/goals")
      : null;
  const mappings = useResource<{ mappings: ConversionMapping[] }>(mappingPath);

  return (
    <StrategyEditor
      title={c("assess")}
      description={c("measurementContext")}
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
            const beforeStart = formValue(data, "beforeStart");
            const beforeEnd = formValue(data, "beforeEnd");
            const afterStart = formValue(data, "afterStart");
            const afterEnd = formValue(data, "afterEnd");
            const mapping = formValue(data, "conversionMappingId");
            const geoPromptId = formValue(data, "geoPromptId");
            if (
              beforeStart > beforeEnd ||
              beforeEnd >= afterStart ||
              afterStart > afterEnd
            ) {
              setValidation(t("dateInvalid"));
              return;
            }
            if (
              Date.parse(beforeEnd) - Date.parse(beforeStart) !==
              Date.parse(afterEnd) - Date.parse(afterStart)
            ) {
              setValidation(c("includedPeriods"));
              return;
            }
            setValidation(null);
            void change
              .run(() =>
                post<{ measure: Measure }>(`${base}/assessments`, {
                  metric,
                  beforeStart,
                  beforeEnd,
                  afterStart,
                  afterEnd,
                  ...(mapping ? { conversionMappingId: mapping } : {}),
                  ...(geoPromptId ? { geoPromptId } : {}),
                }),
              )
              .then((result) => {
                if (result) onSaved(result.measure);
              });
          }}
        >
          <div className={styles.fields}>
            <StrategySelect
              label={t("metric")}
              value={metric}
              onChange={(event) =>
                setMetric(event.currentTarget.value as StrategyMetric)
              }
            >
              {metrics
                .filter(
                  (value) =>
                    (license?.professional ||
                      !professionalMetrics.some((item) => item === value)) &&
                    (license?.advanced ||
                      !advancedMetrics.some((item) => item === value)),
                )
                .map((value) => (
                  <option key={value} value={value}>
                    {t(value)}
                  </option>
                ))}
            </StrategySelect>
            {metric === "ai_citation_share" && (
              <AdvancedPromptChoice websiteId={websiteId} />
            )}
            {mappingPath && (
              <StrategySelect
                key={metric}
                label={c("mapping")}
                name="conversionMappingId"
                required={Boolean(conversion)}
              >
                <option value="">{t("choose")}</option>
                {(mappings.path === mappingPath ? mappings.data?.mappings : [])
                  ?.filter(
                    (item) => !conversion || item.category === conversion,
                  )
                  .map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
              </StrategySelect>
            )}
            {(
              ["beforeStart", "beforeEnd", "afterStart", "afterEnd"] as const
            ).map((field) => (
              <StrategyInput
                key={field}
                label={c(field)}
                name={field}
                type="date"
                required
              />
            ))}
          </div>
          <KeywordResourceState state={mappings} path={mappingPath} />
          <StrategyFormActions
            label={c("compare")}
            pending={change.pending}
            error={validation ?? change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}
