"use client";

import { useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { patch, post, useResource } from "@/lib/api";
import { keywordIntelligencePath, type KeywordCluster } from "./keyword-api";
import { KeywordResourceState } from "./keyword-ui";
import {
  briefKinds,
  briefStatuses,
  contentText,
  localDateTime,
  type Brief,
  type BriefDocument,
  type ContentOpportunity,
} from "./strategy-content-data";
import { strategyText } from "./strategy-labels";
import {
  formValue,
  StrategyEditor,
  StrategyFormActions,
  StrategyInput,
  StrategySelect,
  StrategyTextarea,
  useStrategyMutation,
} from "./strategy-ui";
import styles from "./seo.module.css";

const briefLists = [
  "secondaryKeywords",
  "competitorInsights",
  "outline",
  "headings",
  "questions",
  "successCriteria",
] as const;

export function BriefEditor({
  base,
  websiteId,
  brief,
  opportunity,
  template,
  onClose,
  onSaved,
}: {
  base: string;
  websiteId: string;
  brief?: Brief;
  opportunity?: ContentOpportunity;
  template?: BriefDocument;
  onClose: () => void;
  onSaved: (brief: Brief) => void;
}) {
  const { project, locale } = useWorkspace();
  const t = strategyText(locale);
  const c = contentText(locale);
  const [kind, setKind] = useState<BriefDocument["kind"]>(
    brief?.document.kind ?? template?.kind ?? opportunity?.kind ?? "blog",
  );
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState("");
  const change = useStrategyMutation();
  const initial = brief?.document ?? template;
  const seed = initial ?? opportunity;
  const path = keywordIntelligencePath(project.id, websiteId, "/clusters");
  const clusters = useResource<{ items: KeywordCluster[] }>(path);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => formValue(data, name);
    const lines = (name: string) =>
      value(name)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    const parts = (name: string) =>
      lines(name).map((line) => line.split("|").map((part) => part.trim()));
    const sources = parts("sources");
    const links = parts("internalLinks");
    if (
      sources.some(([label, , , ...extra]) => !label || extra.length) ||
      links.some(([label, url, ...extra]) => !label || !url || extra.length)
    ) {
      setValidation(c("invalidSources"));
      return;
    }
    const document: BriefDocument = {
      kind,
      topic: value("topic"),
      objective: value("objective"),
      locale: value("locale"),
      audience: value("audience"),
      intent: value("intent"),
      primaryKeyword: value("primaryKeyword"),
      secondaryKeywords: lines("secondaryKeywords"),
      sources: sources.map(([label, url, reference]) => ({
        label: label!,
        ...(url ? { url } : {}),
        ...(reference ? { reference } : {}),
      })),
      competitorInsights: lines("competitorInsights"),
      outline: lines("outline"),
      headings: lines("headings"),
      seoTitle: value("seoTitle"),
      metaDescription: value("metaDescription"),
      internalLinks: links.map(([label, url]) => ({
        label: label!,
        url: url!,
      })),
      questions: lines("questions"),
      conversionGoal: value("conversionGoal"),
      successCriteria: lines("successCriteria"),
      ...(value("clusterId") ? { clusterId: value("clusterId") } : {}),
      ...(value("targetUrl") ? { targetUrl: value("targetUrl") } : {}),
    };
    setValidation("");
    const saved = await change.run(() =>
      brief
        ? post<Brief>(`${base}/${encodeURIComponent(brief.id)}/revisions`, {
            expectedVersion: brief.currentVersion,
            document,
          })
        : post<Brief>(base, { document }),
    );
    if (saved) onSaved(saved);
  }

  return (
    <StrategyEditor
      title={c(brief ? "revision" : "newBrief")}
      description={c("fieldsHint")}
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
            label={c("topic")}
            name="topic"
            defaultValue={seed?.topic}
            required
            maxLength={200}
          />
          <div className={styles.fields}>
            <StrategySelect
              label={c("kind")}
              value={kind}
              onChange={(event) =>
                setKind(event.currentTarget.value as BriefDocument["kind"])
              }
            >
              {briefKinds.map((value) => (
                <option key={value} value={value}>
                  {c(value)}
                </option>
              ))}
            </StrategySelect>
            <StrategyInput
              label={c("locale")}
              name="locale"
              defaultValue={seed?.locale ?? locale}
              pattern="[a-z]{2}(-[A-Z]{2})?"
              placeholder="de-DE"
              required
            />
            <StrategyInput
              label={c("targetUrl")}
              name="targetUrl"
              defaultValue={seed?.targetUrl ?? ""}
              type="url"
              required={kind === "refresh"}
            />
            <StrategySelect
              label={t("cluster")}
              name="clusterId"
              defaultValue={seed?.clusterId ?? ""}
            >
              <option value="">{t("leaveBlank")}</option>
              {seed?.clusterId &&
                !clusters.data?.items.some(
                  ({ id }) => id === seed.clusterId,
                ) && <option value={seed.clusterId}>{seed.clusterId}</option>}
              {(clusters.path === path ? clusters.data?.items : [])?.map(
                ({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ),
              )}
            </StrategySelect>
            <StrategyInput
              label={c("primaryKeyword")}
              name="primaryKeyword"
              defaultValue={seed?.primaryKeyword ?? ""}
              maxLength={200}
              required
            />
            <StrategyInput
              label={c("intent")}
              name="intent"
              defaultValue={seed?.intent ?? ""}
              maxLength={120}
              required
            />
          </div>
          <KeywordResourceState state={clusters} path={path} />
          <StrategyTextarea
            label={c("objective")}
            name="objective"
            defaultValue={initial?.objective}
            maxLength={600}
            required
          />
          <StrategyTextarea
            label={c("audience")}
            name="audience"
            defaultValue={initial?.audience}
            maxLength={500}
            required
          />
          <StrategyInput
            label={c("seoTitle")}
            name="seoTitle"
            defaultValue={initial?.seoTitle ?? seed?.topic.slice(0, 70)}
            maxLength={70}
            required
          />
          <StrategyTextarea
            label={c("metaDescription")}
            name="metaDescription"
            defaultValue={initial?.metaDescription}
            maxLength={170}
            required
          />
          <div className={styles.fields}>
            {briefLists.map((field) => (
              <StrategyTextarea
                key={field}
                label={c(field)}
                name={field}
                defaultValue={(
                  initial?.[field] ??
                  (seed && field in seed
                    ? (seed[field as keyof typeof seed] as string[])
                    : [])
                ).join("\n")}
              />
            ))}
            <StrategyTextarea
              label={c("sources")}
              name="sources"
              placeholder={c("sourcesHint")}
              defaultValue={seed?.sources
                .map(({ label, url = "", reference = "" }) =>
                  [label, url, reference].join(" | ").trimEnd(),
                )
                .join("\n")}
            />
            <StrategyTextarea
              label={c("internalLinks")}
              name="internalLinks"
              placeholder={c("linksHint")}
              defaultValue={seed?.internalLinks
                .map(({ label, url }) => `${label} | ${url}`)
                .join("\n")}
            />
          </div>
          <StrategyTextarea
            label={c("conversionGoal")}
            name="conversionGoal"
            defaultValue={initial?.conversionGoal}
            maxLength={500}
            required
          />
          <StrategyFormActions
            label={c(brief ? "revision" : "create")}
            pending={change.pending}
            error={validation || change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}

export function BriefPlanEditor({
  path,
  brief,
  onClose,
  onSaved,
}: {
  path: string;
  brief: Brief;
  onClose: () => void;
  onSaved: (brief: Brief) => void;
}) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const c = contentText(locale);
  const [dirty, setDirty] = useState(false);
  const change = useStrategyMutation();
  return (
    <StrategyEditor
      title={c("plan")}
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
            const plannedAt = formValue(data, "plannedAt");
            void change
              .run(() =>
                patch<Brief>(path, {
                  planStatus: formValue(data, "planStatus"),
                  plannedAt: plannedAt
                    ? new Date(plannedAt).toISOString()
                    : null,
                }),
              )
              .then((saved) => {
                if (saved) onSaved(saved);
              });
          }}
        >
          <StrategySelect
            label={t("status")}
            name="planStatus"
            defaultValue={brief.planStatus}
          >
            {briefStatuses.map((status) => (
              <option key={status} value={status}>
                {c(status)}
              </option>
            ))}
          </StrategySelect>
          <StrategyInput
            label={c("plannedAt")}
            name="plannedAt"
            type="datetime-local"
            defaultValue={localDateTime(brief.plannedAt)}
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
