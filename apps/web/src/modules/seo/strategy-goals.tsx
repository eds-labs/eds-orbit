"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { collectionPath, patch, post, useResource } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import { AdvancedPromptChoice, useSeoEntitlements } from "./advanced-ui";
import { seoPath, type SeoOverview, type SeoWebsite } from "./api";
import {
  keywordIntelligencePath,
  type KeywordCluster,
  type KeywordList,
} from "./keyword-api";
import { dateLabel, KeywordResourceState, numberLabel } from "./keyword-ui";
import {
  advancedMetrics,
  conversionMetrics,
  metrics,
  professionalMetrics,
  scopes,
  seoAnalyticsPath,
  strategyPath,
  type ConversionMapping,
  type StrategyGoal,
  type StrategyMetric,
  type StrategyScope,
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
import styles from "./seo.module.css";

type Member = { user: { id: string; name: string | null } };
type GoalSeed = { goal?: StrategyGoal };

export function SeoGoalsPage() {
  const { project, locale, identity } = useWorkspace();
  const t = strategyText(locale);
  const links = useSearchParams();
  const [selectedWebsite, setSelectedWebsite] = useState(
    links?.get("website") ?? "",
  );
  const [measuring, setMeasuring] = useState("");
  const [editing, setEditing] = useState<GoalSeed | null>(null);
  const overviewPath = seoPath(project.id);
  const overview = useResource<SeoOverview>(overviewPath);
  const seo = overview.path === overviewPath ? overview.data : null;
  const websites = seo?.websites ?? [];
  const websiteId = websites.some(({ id }) => id === selectedWebsite)
    ? selectedWebsite
    : "";
  const base = strategyPath(project.id, "/goals");
  const path = websiteId
    ? `${base}?${new URLSearchParams({ websiteId })}`
    : base;
  const goals = useResource<{ items: StrategyGoal[] }>(path);
  const measuredPath = measuring
    ? `${base}/${encodeURIComponent(measuring)}`
    : null;
  const measurement = useResource<{ goal: StrategyGoal }>(measuredPath);
  const latest =
    measurement.path === measuredPath && !measurement.error
      ? measurement.data?.goal
      : null;
  const rows = goals.path === path && !goals.error ? goals.data?.items : null;
  const membersPath = seo?.canManage
    ? collectionPath(project.id, "members")
    : null;
  const membersResource = useResource<{ items: Member[] }>(membersPath);
  const members =
    membersResource.path === membersPath
      ? (membersResource.data?.items ?? [])
      : [];
  return (
    <div className={styles.page}>
      <PageHead
        title={strategyViews.goals[locale]}
        description={t("goalDescription")}
      >
        {seo?.canManage && (
          <Button onClick={() => setEditing({})}>{t("addGoal")}</Button>
        )}
      </PageHead>
      <KeywordResourceState state={overview} path={overviewPath} />
      {seo && !seo.canManage && <Alert>{t("readonly")}</Alert>}
      <div className={styles.fields}>
        <StrategySelect
          label={t("website")}
          value={websiteId}
          onChange={(event) => {
            setSelectedWebsite(event.currentTarget.value);
            setMeasuring("");
          }}
        >
          <option value="">
            {locale === "de" ? "Alle Geltungsbereiche" : "All scopes"}
          </option>
          {websites.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </StrategySelect>
      </div>
      <KeywordResourceState state={goals} path={path} />
      {rows && (
        <section
          className={`card ${styles.form}`}
          aria-label={strategyViews.goals[locale]}
        >
          {rows.length ? (
            <ul className={styles.list}>
              {rows.map((row) => {
                const goal = latest?.id === row.id ? latest : row;
                return (
                  <li key={goal.id} className={styles.record}>
                    <div className={styles.row}>
                      <h2>{goal.title}</h2>
                      <div className={styles.actions}>
                        <Badge>{t(goal.status)}</Badge>
                        {goal.quality === "limited" && (
                          <Badge>{t("limited")}</Badge>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            measuring === goal.id && measurement.loading
                          }
                          onClick={() =>
                            measuring === goal.id
                              ? measurement.refresh()
                              : setMeasuring(goal.id)
                          }
                        >
                          {t("measureGoal")}
                        </Button>
                        {seo?.canManage && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditing({ goal })}
                          >
                            {t("edit")}
                          </Button>
                        )}
                      </div>
                    </div>
                    <StrategyDefinitionList
                      entries={[
                        [t("metric"), t(goal.metric)],
                        [
                          t("scopeKind"),
                          [
                            t(goal.scopeKind),
                            websites.find(({ id }) => id === goal.websiteId)
                              ?.name,
                            goal.marketKey,
                            goal.landingUrl,
                          ]
                            .filter(Boolean)
                            .join(" · "),
                        ],
                        [t("startDate"), dateLabel(locale, goal.startDate)],
                        [t("endDate"), dateLabel(locale, goal.endDate)],
                        [
                          t("owner"),
                          members.find(
                            ({ user }) => user.id === goal.ownerUserId,
                          )?.user.name ??
                            (identity.user.id === goal.ownerUserId
                              ? t("me")
                              : goal.ownerUserId),
                        ],
                        [t("baseline"), numberLabel(locale, goal.baseline)],
                        [t("target"), numberLabel(locale, goal.target)],
                        [t("current"), numberLabel(locale, goal.currentValue)],
                        [
                          t("progress"),
                          goal.progress == null
                            ? "—"
                            : `${numberLabel(locale, goal.progress)} %`,
                        ],
                        ...(goal.evidence?.asOf
                          ? [
                              [
                                t("latestMeasurement"),
                                dateLabel(locale, goal.evidence.asOf),
                              ] as [string, string],
                            ]
                          : []),
                      ]}
                    />
                    {measuring === goal.id && (
                      <KeywordResourceState
                        state={measurement}
                        path={measuredPath}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>{t("noRecords")}</p>
          )}
        </section>
      )}
      {editing && seo?.canManage && (
        <GoalEditor
          key={editing.goal?.id ?? "new"}
          goal={editing.goal}
          base={base}
          websites={websites}
          members={members}
          initialWebsite={websiteId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            goals.refresh();
            if (measuring) measurement.refresh();
          }}
        />
      )}
    </div>
  );
}

function GoalEditor({
  goal,
  base,
  websites,
  members,
  initialWebsite,
  onClose,
  onSaved,
}: {
  goal?: StrategyGoal;
  base: string;
  websites: SeoWebsite[];
  members: Member[];
  initialWebsite: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { project, locale, identity } = useWorkspace();
  const t = strategyText(locale);
  const [scope, setScope] = useState<StrategyScope>(
    goal?.scopeKind ?? (initialWebsite ? "website" : "project"),
  );
  const [websiteId, setWebsite] = useState(goal?.websiteId ?? initialWebsite);
  const [metric, setMetric] = useState<StrategyMetric>(
    goal?.metric ?? "organic_clicks",
  );
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const change = useStrategyMutation(onSaved);
  const site = scope === "project" ? "" : websiteId;
  const keywordsPath =
    !goal && site && scope === "keyword"
      ? keywordIntelligencePath(
          project.id,
          site,
          "/keywords?status=active&limit=100",
        )
      : null;
  const clustersPath =
    !goal && site && scope === "cluster"
      ? keywordIntelligencePath(project.id, site, "/clusters")
      : null;
  const { license } = useSeoEntitlements();
  const selectedAdvanced = advancedMetrics.some((option) => option === metric);
  const conversion = conversionMetrics.find((item) => item === metric);
  const needsMapping = Boolean(conversion || metric === "conversion_rate");
  const filteredMetrics = metrics.filter(
    (value) =>
      (license?.professional ||
        !professionalMetrics.some((option) => option === value)) &&
      (!advancedMetrics.some((option) => option === value) ||
        (license?.advanced && scope === "website")) &&
      (scope === "website" ||
        (value !== "conversion_rate" &&
          !conversionMetrics.some((item) => item === value))) &&
      (scope !== "market" ||
        !["organic_clicks", "organic_impressions"].includes(value)),
  );
  const mappingsPath =
    !goal && site && needsMapping
      ? seoAnalyticsPath(project.id, site, "/goals")
      : null;
  const keywords = useResource<KeywordList>(keywordsPath);
  const clusters = useResource<{ items: KeywordCluster[] }>(clustersPath);
  const mappings = useResource<{ mappings: ConversionMapping[] }>(mappingsPath);
  const owner = goal?.ownerUserId ?? identity.user.id;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const startDate =
      goal?.startDate.slice(0, 10) ?? formValue(data, "startDate");
    const endDate = formValue(data, "endDate");
    if (startDate > endDate) {
      setValidation(t("dateInvalid"));
      return;
    }
    const common = {
      title: formValue(data, "title"),
      target: Number(formValue(data, "target")),
      ownerUserId: formValue(data, "ownerUserId"),
      endDate,
    };
    setValidation(null);
    await change.run(() =>
      goal
        ? patch(`${base}/${encodeURIComponent(goal.id)}`, {
            ...common,
            status: formValue(data, "status"),
          })
        : post(base, {
            ...common,
            scopeKind: scope,
            metric,
            startDate,
            baseline: Number(formValue(data, "baseline")),
            ...(site ? { websiteId: site } : {}),
            ...(scope === "keyword"
              ? { keywordId: formValue(data, "keywordId") }
              : {}),
            ...(scope === "cluster"
              ? { clusterId: formValue(data, "clusterId") }
              : {}),
            ...(scope === "market"
              ? { marketKey: formValue(data, "marketKey").toLowerCase() }
              : {}),
            ...(scope === "landing_page"
              ? { landingUrl: formValue(data, "landingUrl") }
              : {}),
            ...(formValue(data, "conversionMappingId")
              ? { conversionMappingId: formValue(data, "conversionMappingId") }
              : {}),
            ...(formValue(data, "geoPromptId")
              ? { geoPromptId: formValue(data, "geoPromptId") }
              : {}),
          }),
    );
  }

  return (
    <StrategyEditor
      title={goal ? goal.title : t("addGoal")}
      dirty={dirty}
      pending={change.pending}
      onClose={onClose}
    >
      {(close) => (
        <form
          className={styles.form}
          onSubmit={(event) => void submit(event)}
          onChange={() => setDirty(true)}
        >
          <StrategyInput
            label={t("title")}
            name="title"
            defaultValue={goal?.title}
            maxLength={200}
            required
          />
          <div className={styles.fields}>
            {!goal && (
              <>
                <StrategySelect
                  label={t("scopeKind")}
                  value={scope}
                  onChange={(event) => {
                    const next = event.currentTarget.value as StrategyScope;
                    setScope(next);
                    if (
                      next === "market" &&
                      (needsMapping ||
                        ["organic_clicks", "organic_impressions"].includes(
                          metric,
                        ))
                    )
                      setMetric("visibility");
                    else if (
                      next !== "website" &&
                      (needsMapping || selectedAdvanced)
                    )
                      setMetric("organic_clicks");
                  }}
                >
                  {scopes
                    .filter(
                      (value) => value !== "market" || license?.professional,
                    )
                    .map((value) => (
                      <option key={value} value={value}>
                        {t(value)}
                      </option>
                    ))}
                </StrategySelect>
                {scope !== "project" && (
                  <StrategySelect
                    label={t("website")}
                    name="websiteId"
                    required
                    value={websiteId}
                    onChange={(event) => setWebsite(event.currentTarget.value)}
                  >
                    <option value="">{t("choose")}</option>
                    {websites.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </StrategySelect>
                )}
                {scope === "market" && (
                  <StrategyInput
                    label={t("market")}
                    name="marketKey"
                    placeholder="de:de"
                    pattern="[A-Za-z]{2}:[A-Za-z]{2,3}(?:-[A-Za-z]{2})?"
                    required
                  />
                )}
                {scope === "keyword" && (
                  <StrategySelect
                    key={site}
                    label={t("keyword")}
                    name="keywordId"
                    required
                  >
                    <option value="">{t("choose")}</option>
                    {(keywords.path === keywordsPath
                      ? keywords.data?.items
                      : []
                    )?.map(({ id, keyword, country, language }) => (
                      <option key={id} value={id}>
                        {keyword} · {country}/{language}
                      </option>
                    ))}
                  </StrategySelect>
                )}
                {scope === "cluster" && (
                  <StrategySelect
                    key={site}
                    label={t("cluster")}
                    name="clusterId"
                    required
                  >
                    <option value="">{t("choose")}</option>
                    {(clusters.path === clustersPath
                      ? clusters.data?.items
                      : []
                    )?.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </StrategySelect>
                )}
                {scope === "landing_page" && (
                  <StrategyInput
                    label={t("landing_page")}
                    name="landingUrl"
                    type="url"
                    required
                  />
                )}
                <StrategySelect
                  label={t("metric")}
                  value={metric}
                  onChange={(event) =>
                    setMetric(event.currentTarget.value as StrategyMetric)
                  }
                >
                  {filteredMetrics.map((value) => (
                    <option key={value} value={value}>
                      {t(value)}
                    </option>
                  ))}
                </StrategySelect>
                {site && metric === "ai_citation_share" && (
                  <AdvancedPromptChoice key={site} websiteId={site} />
                )}
                {mappingsPath && (
                  <StrategySelect
                    key={`${site}:${metric}`}
                    label={t("mapping")}
                    name="conversionMappingId"
                    required={Boolean(conversion)}
                  >
                    <option value="">{t("choose")}</option>
                    {(mappings.path === mappingsPath
                      ? mappings.data?.mappings
                      : []
                    )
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
                <StrategyInput
                  label={t("baseline")}
                  name="baseline"
                  type="number"
                  step="any"
                  min={0}
                  required
                />
                <StrategyInput
                  label={t("startDate")}
                  name="startDate"
                  type="date"
                  required
                />
              </>
            )}
            <StrategyInput
              label={t("target")}
              name="target"
              type="number"
              step="any"
              min={0}
              defaultValue={goal?.target}
              required
            />
            <StrategyInput
              label={t("endDate")}
              name="endDate"
              type="date"
              defaultValue={goal?.endDate.slice(0, 10)}
              required
            />
            <StrategySelect
              label={t("owner")}
              name="ownerUserId"
              defaultValue={owner}
              required
            >
              <option value={identity.user.id}>{t("me")}</option>
              {owner !== identity.user.id &&
                !members.some(({ user }) => user.id === owner) && (
                  <option value={owner}>{owner}</option>
                )}
              {members
                .filter(({ user }) => user.id !== identity.user.id)
                .map(({ user }) => (
                  <option key={user.id} value={user.id}>
                    {user.name ?? user.id}
                  </option>
                ))}
            </StrategySelect>
            {goal && (
              <StrategySelect
                label={t("status")}
                name="status"
                defaultValue={goal.status}
              >
                <option value="active">{t("active")}</option>
                <option value="archived">{t("archived")}</option>
              </StrategySelect>
            )}
          </div>
          <KeywordResourceState state={keywords} path={keywordsPath} />
          <KeywordResourceState state={clusters} path={clustersPath} />
          <KeywordResourceState state={mappings} path={mappingsPath} />
          <StrategyFormActions
            pending={change.pending}
            error={validation ?? change.error}
            onCancel={close}
          />
        </form>
      )}
    </StrategyEditor>
  );
}
