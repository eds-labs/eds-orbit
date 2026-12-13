"use client";

import { useId, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { useAssistantPanel } from "@/platform/assistant/assistant-context";
import {
  openAssistantPrompt,
  submitAssistantPrompt,
} from "@/platform/shell/home";
import { AppLink } from "@/platform/ui/app-link";
import { keywordIntelligencePath, type KeywordCluster } from "./keyword-api";
import {
  dateLabel,
  keywordIntentLabel,
  KeywordIntelWorkspace,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  useKeywordMutation,
} from "./keyword-ui";
import {
  competitivePath,
  competitiveQuery,
  type ClusterSuggestion,
  type ContentCoverage,
  type InventoryDetail,
  type InventoryItem,
  type InventoryPage,
  type PageOf,
  type PageRecommendation,
} from "./competitive-api";
import { competitiveText, competitiveViews } from "./competitive-labels";
import {
  CompetitiveNotice,
  CompetitiveTable,
  CompetitiveValues,
  ExternalUrl,
  preciseDate,
} from "./competitive-ui";
import { RankPlot } from "./competitive-tracking";
import type { SelectedWebsite } from "./workspace";
import seo from "./seo.module.css";
import styles from "./competitive.module.css";

const evidenceSource = {
  manual: ["Manuell", "Manual"],
  audit: ["Audit", "Audit"],
  sitemap: ["Sitemap", "Sitemap"],
  search_console: ["Google Search Console", "Google Search Console"],
  cms: ["Orbit CMS", "Orbit CMS"],
  keyword_mapping: ["Keyword-Zuordnung", "Keyword mapping"],
  rank_tracking: ["Rank-Tracking", "Rank tracking"],
  registered_website: ["Website-Eintrag", "Website record"],
};

function sourceLabel(locale: "de" | "en", source: string) {
  return (
    evidenceSource[source as keyof typeof evidenceSource]?.[
      locale === "de" ? 0 : 1
    ] ?? source.replace(/_/g, " ")
  );
}

export function SeoCompetitiveInventoryPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.inventory[locale]}
      description={t("inventoryDescription")}
    >
      {(selection) => <InventoryWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function InventoryWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const requested = useSearchParams()?.get("url") ?? null;
  const t = competitiveText(locale);
  const base = competitivePath(project.id, website.id);
  const id = useId();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(requested);
  const [adding, setAdding] = useState(false);
  const limit = 20;
  const path = competitiveQuery(`${base}/inventory`, { query, limit, offset });
  const result = useResource<InventoryPage>(path);
  const data = result.path === path ? result.data : null;
  return (
    <>
      <div className={seo.actions}>
        {canManage && (
          <Button onClick={() => setAdding(true)}>{t("addUrl")}</Button>
        )}
        <Button type="button" variant="outline" onClick={result.refresh}>
          {t("refreshed")}
        </Button>
        <AppLink
          className="text-link"
          href={competitiveQuery(hrefOf("seo-audits"), { website: website.id })}
        >
          {t("technicalAudits")}
        </AppLink>
      </div>
      <form
        className={seo.actions}
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setQuery(search.trim());
        }}
      >
        <Field>
          <FieldLabel htmlFor={`${id}-query`}>{t("searchUrls")}</FieldLabel>
          <Input
            id={`${id}-query`}
            type="search"
            value={search}
            maxLength={160}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </Field>
        <Button type="submit" variant="outline">
          {t("searchUrls")}
        </Button>
      </form>
      <KeywordResourceState state={result} path={path} />
      {data?.coverage?.partial && <Alert>{t("incompleteCoverage")}</Alert>}
      {data && !data.items.length && <Empty title={t("noData")} />}
      {!!data?.items.length && (
        <section className={`card ${styles.panel}`}>
          <ul className={seo.list}>
            {data.items.map((row) => (
              <li className={seo.row} key={row.url}>
                <div className={styles.stack}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelected(row.url)}
                  >
                    {row.title ?? row.url}
                  </Button>
                  {row.title && <span className={styles.muted}>{row.url}</span>}
                  <ul className={styles.features}>
                    {row.sources.map(({ source }) => (
                      <li key={source}>
                        <Badge>{sourceLabel(locale, source)}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
                <span>
                  {row.httpStatus ?? "—"} · {row.language ?? "—"} ·{" "}
                  {dateLabel(locale, row.observedAt)}
                </span>
              </li>
            ))}
          </ul>
          <KeywordPager
            offset={offset}
            limit={limit}
            total={data.total}
            onOffset={setOffset}
          />
        </section>
      )}
      {adding && (
        <ManualPageEditor
          base={base}
          url={website.url}
          onClose={() => setAdding(false)}
          onSaved={(url) => {
            setAdding(false);
            result.refresh();
            setSelected(url);
          }}
        />
      )}
      {selected && (
        <PageDetail
          key={selected}
          websiteId={website.id}
          base={base}
          url={selected}
          canManage={canManage}
          onClose={() => setSelected(null)}
          onRemove={() => {
            setSelected(null);
            result.refresh();
          }}
        />
      )}
    </>
  );
}

function ManualPageEditor({
  base,
  url,
  onClose,
  onSaved,
}: {
  base: string;
  url: string;
  onClose: () => void;
  onSaved: (url: string) => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const [draft, setDraft] = useState({ url, language: "", pageType: "" });
  const saving = useKeywordMutation();
  return (
    <Modal
      title={t("addUrl")}
      onClose={() => {
        if (!saving.pending) onClose();
      }}
    >
      <form
        className={styles.stack}
        onSubmit={async (event) => {
          event.preventDefault();
          const response = await saving.run(() =>
            put<{ url: string }>(`${base}/inventory/manual`, {
              url: draft.url.trim(),
              language: draft.language.trim().toLowerCase() || null,
              pageType: draft.pageType.trim() || null,
            }),
          );
          if (response) onSaved(response.value.url);
        }}
      >
        <Field>
          <FieldLabel htmlFor={`${id}-url`}>{t("url")}</FieldLabel>
          <Input
            id={`${id}-url`}
            type="url"
            required
            maxLength={2048}
            value={draft.url}
            disabled={saving.pending}
            onChange={(event) =>
              setDraft({ ...draft, url: event.currentTarget.value })
            }
          />
        </Field>
        <div className={seo.fields}>
          <Field>
            <FieldLabel htmlFor={`${id}-language`}>{t("language")}</FieldLabel>
            <Input
              id={`${id}-language`}
              maxLength={30}
              value={draft.language}
              disabled={saving.pending}
              onChange={(event) =>
                setDraft({ ...draft, language: event.currentTarget.value })
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-type`}>{t("pageType")}</FieldLabel>
            <Input
              id={`${id}-type`}
              maxLength={60}
              value={draft.pageType}
              disabled={saving.pending}
              onChange={(event) =>
                setDraft({ ...draft, pageType: event.currentTarget.value })
              }
            />
          </Field>
        </div>
        <CompetitiveNotice error={saving.error} />
        <div className={seo.actions}>
          <Button type="submit" disabled={saving.pending}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PageDetail({
  base,
  url,
  websiteId,
  canManage,
  onClose,
  onRemove,
}: {
  base: string;
  url: string;
  websiteId: string;
  canManage: boolean;
  onClose: () => void;
  onRemove: () => void;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = competitiveText(locale);
  const path = competitiveQuery(`${base}/inventory/detail`, { url });
  const resource = useResource<InventoryDetail>(path);
  const result = resource.path === path ? resource.data : null;
  const [askRemove, setAskRemove] = useState(false);
  const remove = useKeywordMutation();
  const item = result?.item;
  const history = result?.history?.items ?? [];
  return (
    <Modal
      title={item?.title ?? url}
      onClose={() => {
        if (!remove.pending) onClose();
      }}
      wide
    >
      <div className={styles.stack}>
        <KeywordResourceState state={resource} path={path} />
        {item && (
          <>
            <CompetitiveValues
              values={[
                [t("url"), <ExternalUrl value={item.url} />],
                [t("pageType"), item.pageType],
                [t("httpStatus"), item.httpStatus],
                [t("indexing"), item.indexStatus],
                [t("canonicalUrl"), <ExternalUrl value={item.canonicalUrl} />],
                [t("redirectUrl"), <ExternalUrl value={item.redirectUrl} />],
                [t("language"), item.language],
                [t("observedAt"), preciseDate(locale, item.observedAt)],
                [t("metaDescription"), item.description],
              ]}
            />
            <Sources item={item} />
            {item.searchConsole && (
              <section className={styles.stack}>
                <h3>Google Search Console</h3>
                <CompetitiveValues
                  values={[
                    [
                      locale === "de" ? "Impressionen" : "Impressions",
                      numberLabel(locale, item.searchConsole.impressions),
                    ],
                    [
                      locale === "de" ? "Klicks" : "Clicks",
                      numberLabel(locale, item.searchConsole.clicks),
                    ],
                    [
                      locale === "de"
                        ? "Durchschnittliche Position"
                        : "Average position",
                      numberLabel(locale, item.searchConsole.averagePosition),
                    ],
                    [
                      t("observedAt"),
                      preciseDate(locale, item.searchConsole.observedAt),
                    ],
                    ...(item.searchConsole.period
                      ? [
                          [
                            locale === "de"
                              ? "Berichtszeitraum"
                              : "Reporting period",
                            `${dateLabel(locale, item.searchConsole.period.startDate)} – ${dateLabel(locale, item.searchConsole.period.endDate)}`,
                          ] as [string, string],
                        ]
                      : []),
                  ]}
                />
              </section>
            )}
            <section className={styles.stack}>
              <div className={styles.row}>
                <h3>{t("mapping")}</h3>
                {!!canManage && (
                  <AppLink
                    className="text-link"
                    href={competitiveQuery(hrefOf("seo-keyword-management"), {
                      website: websiteId,
                    })}
                  >
                    {t("chooseMapping")}
                  </AppLink>
                )}
              </div>
              {item.keywords.length ? (
                <ul className={seo.list}>
                  {item.keywords.map((keyword) => (
                    <li className={seo.row} key={keyword.id}>
                      <AppLink
                        className="text-link"
                        href={competitiveQuery(
                          hrefOf("seo-keyword-management"),
                          { website: websiteId, keyword: keyword.id },
                        )}
                      >
                        {keyword.keyword}
                      </AppLink>
                      <span>
                        {keyword.country} · {keyword.language} ·{" "}
                        {t(keyword.role)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.muted}>{t("noMapping")}</p>
              )}
            </section>
            {!!history.length && (
              <section className={styles.stack}>
                <h3>{t("rankHistory")}</h3>
                <RankPlot observations={history} />
                <CompetitiveTable
                  title={t("rankHistory")}
                  headers={[
                    t("searchKeyword"),
                    t("time"),
                    t("position"),
                    t("market"),
                  ]}
                >
                  {history.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">{row.keyword}</th>
                      <td>{preciseDate(locale, row.observedAt)}</td>
                      <td>
                        {row.position ??
                          t(
                            row.verifiedDepth
                              ? "notFoundInDepth"
                              : "unconfirmedRank",
                          )}
                      </td>
                      <td>
                        {row.context.country} · {row.context.language} ·{" "}
                        {t(row.context.device)}
                      </td>
                    </tr>
                  ))}
                </CompetitiveTable>
              </section>
            )}
            <DetailList
              title={t("headings")}
              rows={item.headings.map(({ level, text }, index) => (
                <li key={index}>
                  <strong>H{level}</strong> {text}
                </li>
              ))}
            />
            <DetailList
              title={t("hreflang")}
              rows={item.hreflang.map(({ language, url }) => (
                <li key={language + url}>
                  <strong>{language}</strong> <ExternalUrl value={url} />
                </li>
              ))}
            />
            <DetailList
              title={t("internalLinks")}
              rows={item.internalLinks.map((url) => (
                <li key={url}>
                  <ExternalUrl value={url} />
                </li>
              ))}
            />
            {canManage &&
              item.sources.some(({ source }) => source === "manual") && (
                <div className={seo.actions}>
                  <Button
                    variant={askRemove ? "destructive" : "outline"}
                    type="button"
                    disabled={remove.pending}
                    onClick={async () => {
                      if (!askRemove) {
                        setAskRemove(true);
                        return;
                      }
                      const confirmed = await remove.run(() =>
                        put(`${base}/inventory/manual`, {
                          url: item.url,
                          present: false,
                        }),
                      );
                      if (confirmed) onRemove();
                    }}
                  >
                    {t("removeManual")}
                  </Button>
                  {askRemove && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={remove.pending}
                      onClick={() => setAskRemove(false)}
                    >
                      {t("cancel")}
                    </Button>
                  )}
                </div>
              )}
            <CompetitiveNotice error={remove.error} />
          </>
        )}
      </div>
    </Modal>
  );
}

function Sources({ item }: { item: InventoryItem }) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <section className={styles.stack}>
      <h3>{t("observedSources")}</h3>
      <ul className={styles.features}>
        {item.sources.map((row) => (
          <li key={row.source}>
            <Badge>
              {sourceLabel(locale, row.source)} ·{" "}
              {dateLabel(locale, row.observedAt)}
            </Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DetailList({ title, rows }: { title: string; rows: ReactNode[] }) {
  if (!rows.length) return null;
  return (
    <details className={seo.notes}>
      <summary>{title}</summary>
      <ul className={styles.evidence}>{rows}</ul>
    </details>
  );
}

export function SeoCompetitiveClustersPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.clusters[locale]}
      description={t("clustersDescription")}
    >
      {(selection) => <ClustersWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function ClustersWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const assistantPanel = useAssistantPanel();
  const t = competitiveText(locale);
  const base = competitivePath(project.id, website.id);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ClusterSuggestion | null>(null);
  const limit = 10;
  const path = competitiveQuery(`${base}/clusters/suggestions`, {
    offset,
    limit,
  });
  const clustersPath = keywordIntelligencePath(
    project.id,
    website.id,
    "/clusters",
  );
  const resources = useResource<
    PageOf<ClusterSuggestion> & { coverage?: ContentCoverage }
  >(path);
  const clusters = useResource<{ items: KeywordCluster[] }>(clustersPath);
  const data = resources.path === path ? resources.data : null;
  const groups =
    clusters.path === clustersPath ? (clusters.data?.items ?? []) : [];
  const library = competitiveQuery(hrefOf("seo-keyword-management"), {
    website: website.id,
  });
  const assistant = hrefOf("chat");
  function askAssistant() {
    const draft =
      locale === "de"
        ? `Prüfe die gespeicherten Keywords der Website ${website.name} (Website-ID ${website.id}). Schlage semantisch verwandte Themencluster je Zielmarkt vor und nenne die verwendeten Belege. Nutze seo_propose_topic_group nur für passende Vorschläge zur Freigabe. Bestehende manuelle Zuordnungen bleiben bestehen.`
        : `Review the saved keywords for ${website.name} (website ID ${website.id}). Suggest semantically related topic clusters within each market and cite the evidence used. Use seo_propose_topic_group for applicable proposals for approval. Preserve existing manual assignments.`;
    openAssistantPrompt(draft, assistantPanel, (text) =>
      submitAssistantPrompt(project.id, text, assistant, (href) =>
        router.push(href),
      ),
    );
  }
  return (
    <>
      <section className={`card ${styles.panel}`}>
        <div className={styles.row}>
          <h2>{t("existingClusters")}</h2>
          <AppLink className="text-link" href={library}>
            {t("manualClusters")}
          </AppLink>
        </div>
        <KeywordResourceState state={clusters} path={clustersPath} />
        {clusters.data && !groups.length && <Empty title={t("noClusters")} />}
        {!!groups.length && <ClusterTree rows={groups} href={library} />}
      </section>
      <section className={`card ${styles.panel}`}>
        <div className={styles.row}>
          <h2>{t("suggestions")}</h2>
          <div className={seo.actions}>
            <Button size="sm" variant="outline" onClick={resources.refresh}>
              {t("refreshed")}
            </Button>
            {canManage && assistant && assistant !== "#" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={askAssistant}
              >
                {locale === "de"
                  ? "Cluster-Vorschläge mit Orbit-Assistent vorbereiten"
                  : "Draft cluster suggestions with Orbit Assistant"}
              </Button>
            )}
          </div>
        </div>
        <KeywordResourceState state={resources} path={path} />
        {data?.coverage?.partial && <Alert>{t("incompleteCoverage")}</Alert>}
        {data && !data.items.length && <Empty title={t("noSuggestions")} />}
        {!!data?.items.length && (
          <ul className={seo.list}>
            {data.items.map((row) => (
              <li className={seo.record} key={row.id}>
                <div className={styles.row}>
                  <div className={styles.stack}>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => setSelected(row)}
                    >
                      {row.keywords[0]?.keyword ?? t("suggestions")}
                    </Button>
                    <span className={styles.muted}>
                      {row.keywords.map(({ keyword }) => keyword).join(" · ")}
                    </span>
                  </div>
                  <div className={seo.actions}>
                    {row.missingLandingPage && (
                      <Badge tone="warning">{t("considerGap")}</Badge>
                    )}
                    {row.topicOverlap && (
                      <Badge tone="warning">
                        {locale === "de"
                          ? "Themenüberschneidung"
                          : "Topic overlap"}
                      </Badge>
                    )}
                    <Badge>
                      {t("clusterPotential")}{" "}
                      {numberLabel(locale, row.potential.averageScore)}
                    </Badge>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {data && (
          <KeywordPager
            limit={limit}
            offset={offset}
            total={data.total}
            onOffset={setOffset}
          />
        )}
      </section>
      {selected && (
        <SuggestionDetail
          key={selected.id}
          suggestion={selected}
          groups={groups}
          base={base}
          library={library}
          canManage={canManage}
          onClose={() => setSelected(null)}
          onSaved={() => {
            resources.refresh();
            setSelected(null);
          }}
        />
      )}
    </>
  );
}

function ClusterTree({ rows, href }: { rows: KeywordCluster[]; href: string }) {
  const byParent = new Map<string | null, KeywordCluster[]>();
  const known = new Set(rows.map(({ id }) => id));
  for (const row of rows) {
    const parent =
      row.parentId && known.has(row.parentId) ? row.parentId : null;
    const siblings = byParent.get(parent) ?? [];
    siblings.push(row);
    byParent.set(parent, siblings);
  }
  function branch(items: KeywordCluster[], ancestors: Set<string>): ReactNode {
    return (
      <ul className={styles.tree}>
        {items
          .filter(({ id }) => !ancestors.has(id))
          .map((row) => (
            <li key={row.id}>
              <AppLink
                className="text-link"
                href={`${href}&cluster=${encodeURIComponent(row.id)}`}
              >
                {row.name}
              </AppLink>
              {byParent.has(row.id) &&
                branch(byParent.get(row.id)!, new Set([...ancestors, row.id]))}
            </li>
          ))}
      </ul>
    );
  }
  return branch(byParent.get(null) ?? [], new Set());
}

const signalLabel = {
  shared_terms: ["Gemeinsame Begriffe", "Shared terms"],
  search_intent: ["Gleiche Suchintention", "Shared search intent"],
  landing_page: ["Gemeinsame Landingpage", "Shared landing page"],
  serp_overlap: [
    "Überschneidung organischer Treffer",
    "Overlapping organic results",
  ],
} as const;

function SuggestionDetail({
  suggestion,
  base,
  library,
  groups,
  canManage,
  onClose,
  onSaved,
}: {
  suggestion: ClusterSuggestion;
  base: string;
  library: string;
  groups: KeywordCluster[];
  canManage: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const [clusterId, setClusterId] = useState(
    suggestion.suggestedClusterId ?? "",
  );
  const [keywordIds, setKeywordIds] = useState<string[]>(
    suggestion.keywordIds.slice(0, 20),
  );
  const apply = useKeywordMutation();
  const editable =
    canManage && !!suggestion.keywordIds.length && !!groups.length;
  return (
    <Modal
      title={t("suggestions")}
      onClose={() => {
        if (!apply.pending) onClose();
      }}
      wide
    >
      <form
        className={styles.stack}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!editable || !clusterId || !keywordIds.length) return;
          const response = await apply.run(() =>
            post(`${base}/clusters/suggestions/apply`, {
              suggestionId: suggestion.id,
              clusterId,
              keywordIds,
            }),
          );
          if (response) onSaved();
        }}
      >
        <CompetitiveValues
          values={[
            [
              t("clusterPotential"),
              numberLabel(locale, suggestion.potential.averageScore),
            ],
            [
              locale === "de" ? "Ähnlichkeit" : "Similarity",
              numberLabel(
                locale,
                suggestion.score == null ? null : suggestion.score * 100,
              ),
            ],
            [
              t("source"),
              locale === "de"
                ? "Lokale Keyword-, Mapping- und SERP-Signale"
                : "Stored keyword, mapping and SERP signals",
            ],
          ]}
        />
        <ul className={styles.evidence}>
          {suggestion.signals.map((row) => (
            <li key={row.kind}>
              {signalLabel[row.kind as keyof typeof signalLabel]?.[
                locale === "de" ? 0 : 1
              ] ?? row.kind}{" "}
              · {numberLabel(locale, row.score)}
              {Array.isArray(row.details) && row.details.length > 0
                ? ` · ${row.details.map(String).join(", ")}`
                : ""}
            </li>
          ))}
        </ul>
        {suggestion.mappedUrls.length > 0 && (
          <DetailList
            title={t("mapping")}
            rows={suggestion.mappedUrls.map((url) => (
              <li key={url}>{url && <ExternalUrl value={url} />}</li>
            ))}
          />
        )}
        <fieldset
          className={styles.checks}
          disabled={!editable || apply.pending}
        >
          <legend>{t("searchKeyword")}</legend>
          {suggestion.keywords.map((row) => (
            <label key={row.id}>
              <input
                type="checkbox"
                checked={keywordIds.includes(row.id) || Boolean(row.clusterId)}
                disabled={
                  !suggestion.keywordIds.includes(row.id) ||
                  (!keywordIds.includes(row.id) && keywordIds.length >= 20)
                }
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setKeywordIds((current) =>
                    checked
                      ? [...current, row.id]
                      : current.filter((value) => value !== row.id),
                  );
                }}
              />
              {row.keyword} · {row.country} · {row.language} ·{" "}
              {keywordIntentLabel(locale, row.intent)}
            </label>
          ))}
        </fieldset>
        {editable && (
          <Field>
            <FieldLabel htmlFor={`${id}-cluster`}>
              {t("destinationCluster")}
            </FieldLabel>
            <select
              id={`${id}-cluster`}
              className="input"
              value={clusterId}
              disabled={apply.pending}
              required
              onChange={(event) => setClusterId(event.currentTarget.value)}
            >
              <option value="">{t("selectCluster")}</option>
              {groups.map((row) => (
                <option value={row.id} key={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {editable && <p className={styles.muted}>{t("saveGuard")}</p>}
        <CompetitiveNotice error={apply.error} />
        <div className={seo.actions}>
          {editable && (
            <Button
              type="submit"
              disabled={!clusterId || !keywordIds.length || apply.pending}
            >
              {t("applySuggestion")}
            </Button>
          )}
          <AppLink className="text-link" href={library}>
            {t("manualClusters")}
          </AppLink>
          <Button
            type="button"
            variant="outline"
            disabled={apply.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function SeoCompetitiveRecommendationsPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.recommendations[locale]}
      description={t("recommendationsDescription")}
    >
      {(selection) => <RecommendationsWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function RecommendationsWorkspace({ website }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = competitiveText(locale);
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const path = competitiveQuery(
    competitivePath(project.id, website.id, "/recommendations"),
    { limit, offset },
  );
  const state = useResource<
    PageOf<PageRecommendation> & { coverage?: ContentCoverage }
  >(path);
  const data = state.path === path ? state.data : null;
  return (
    <>
      <div className={seo.actions}>
        <AppLink
          className="text-link"
          href={competitiveQuery(hrefOf("seo-audits"), { website: website.id })}
        >
          {t("technicalAudits")}
        </AppLink>
        <Button size="sm" variant="outline" onClick={state.refresh}>
          {t("refreshed")}
        </Button>
      </div>
      <KeywordResourceState state={state} path={path} />
      {data?.coverage?.partial && <Alert>{t("incompleteCoverage")}</Alert>}
      {data && !data.items.length && <Empty title={t("noFindings")} />}
      {!!data?.items.length && (
        <section className={`card ${styles.panel}`}>
          <ul className={seo.list}>
            {data.items.map((row, index) => {
              const priority =
                row.priority === "high" ||
                row.priority === "medium" ||
                row.priority === "low"
                  ? t(row.priority)
                  : row.priority;
              return (
                <li className={seo.record} key={row.id ?? row.key ?? index}>
                  <div className={styles.row}>
                    <h3>{row.message}</h3>
                    <Badge
                      tone={
                        row.priority === "high"
                          ? "danger"
                          : row.priority === "medium"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {priority}
                    </Badge>
                  </div>
                  <CompetitiveValues
                    values={[
                      [t("source"), sourceLabel(locale, row.source)],
                      [t("type"), row.category.replace(/_/g, " ")],
                      [t("observedAt"), dateLabel(locale, row.observedAt)],
                    ]}
                  />
                  {row.url && (
                    <AppLink
                      className="text-link"
                      href={competitiveQuery(hrefOf("seo-landing-pages"), {
                        website: website.id,
                        url: row.url,
                      })}
                    >
                      {row.url}
                    </AppLink>
                  )}
                  <DetailList
                    title={t("evidence")}
                    rows={Object.entries(row.evidence ?? {}).map(
                      ([key, value]) => (
                        <li key={key}>
                          <strong>
                            {Array.isArray(row.evidence)
                              ? null
                              : key.replace(/_/g, " ")}
                          </strong>{" "}
                          {typeof value === "object" && value !== null
                            ? JSON.stringify(value)
                            : String(value ?? "—")}
                        </li>
                      ),
                    )}
                  />
                </li>
              );
            })}
          </ul>
          <KeywordPager
            limit={limit}
            offset={offset}
            total={data.total}
            onOffset={setOffset}
          />
        </section>
      )}
    </>
  );
}
