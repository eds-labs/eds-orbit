"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Star } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useSearchParams } from "next/navigation";
import { api, patch, put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import {
  studioColumnStyle,
  studioTableClassName,
} from "@/platform/studio/table-columns";
import { AppLink } from "@/platform/ui/app-link";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  keywordFields,
  keywordIntelligencePath,
  keywordStages,
  type Keyword,
  type KeywordCluster,
  type KeywordDetail,
  type KeywordField,
  type KeywordList,
} from "./keyword-api";
import {
  BulkDialog,
  ClusterDialog,
  downloadKeywordCsv,
  ImportDialog,
} from "./keyword-dialogs";
import {
  clusterOptions,
  keywordChange,
  keywordDraft,
  KeywordCreateDialog,
  KeywordStrategyFields,
} from "./keyword-editor";
import { keywordText, keywordViews } from "./keyword-labels";
import {
  dateLabel,
  KeywordFeedback,
  keywordIntentLabel,
  KeywordIntelWorkspace,
  KeywordMonthlyHistory,
  KeywordPager,
  KeywordResourceState,
  MeasurementSummary,
  numberLabel,
  OpportunitySummary,
  providerLabel,
  SearchConsoleVisibilitySummary,
  useKeywordMutation,
} from "./keyword-ui";
import type { SelectedWebsite } from "./workspace";
import { advancedText, advancedViews } from "./advanced-labels";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

const pageSize = 30;
const studioTableId = "seo.keyword.list";
const defaultView: TableView<KeywordField> = {
  columns: keywordFields.map((id) => ({
    id,
    width: id === "keyword" ? 240 : 145,
    visible: [
      "keyword",
      "country",
      "language",
      "stage",
      "searchVolume",
      "opportunity",
    ].includes(id),
  })),
  sort: { id: "keyword", direction: "asc" },
};

function isKeywordField(value: string): value is KeywordField {
  return keywordFields.some((field) => field === value);
}

export function SeoKeywordManagementPage() {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <KeywordIntelWorkspace
      title={keywordViews.management[locale]}
      description={t("managementDescription")}
    >
      {(selection) => <KeywordManagement {...selection} />}
    </KeywordIntelWorkspace>
  );
}

export function SeoKeywordFavoritesPage() {
  const { locale } = useWorkspace();
  return (
    <KeywordIntelWorkspace
      title={advancedViews.favorites[locale]}
      description={advancedText(locale)("favoritesDescription")}
    >
      {(selection) => <KeywordManagement {...selection} favoritesOnly />}
    </KeywordIntelWorkspace>
  );
}

function KeywordManagement({
  website,
  canManage,
  favoritesOnly = false,
}: SelectedWebsite & { favoritesOnly?: boolean }) {
  const { project, identity, locale } = useWorkspace();
  const { features, hrefOf } = useShell();
  const t = keywordText(locale);
  const links = useSearchParams();
  const linkedCluster = links?.get("cluster") ?? "";
  const linkedKeyword = links?.get("keyword") ?? null;
  const base = keywordIntelligencePath(project.id, website.id);
  const keywords = `${base}/keywords`;
  const clustersPath = `${base}/clusters`;
  const favoritesPath = `${base}/favorites`;
  const id = useId();
  const studio = useStudioTable(
    project.id,
    studioTableId,
    features?.studioTables === true,
  );
  const layout = studio.definition && studio.layout ? studio.layout : undefined;
  const [nativeView, setNativeView] = useState(defaultView);
  const [listContext, setListContext] = useState({
    offset: 0,
    query: "",
    stage: "",
    status: "",
    group: favoritesOnly ? "favorites" : linkedCluster,
    studioKey: "",
  });
  const filterDefault = (name: string) =>
    layout?.filters.find((filter) => filter.id === name)?.value?.value;
  const context =
    listContext.studioKey === studio.resetQueryKey
      ? listContext
      : {
          query:
            typeof filterDefault("query") === "string"
              ? String(filterDefault("query"))
              : "",
          stage:
            typeof filterDefault("stage") === "string"
              ? String(filterDefault("stage"))
              : "",
          status:
            typeof filterDefault("status") === "string"
              ? String(filterDefault("status"))
              : "",
          group:
            filterDefault("favorite") === true
              ? "favorites"
              : listContext.group,
          offset: 0,
          studioKey: studio.resetQueryKey,
        };
  const effectiveSort = layout?.sorting[0];
  const view: TableView<KeywordField> = layout
    ? {
        columns: studio.columns.filter(
          (column): column is typeof column & { id: KeywordField } =>
            isKeywordField(column.id),
        ),
        sort:
          effectiveSort && isKeywordField(effectiveSort.id)
            ? { id: effectiveSort.id, direction: effectiveSort.direction }
            : defaultView.sort,
      }
    : nativeView;
  const filter = new URLSearchParams({
    sort: view.sort.id,
    direction: view.sort.direction,
  });
  if (context.query.trim()) filter.set("query", context.query.trim());
  if (context.stage) filter.set("stage", context.stage);
  if (context.status) filter.set("status", context.status);
  if (favoritesOnly || context.group === "favorites")
    filter.set("favorite", "true");
  else if (context.group) filter.set("clusterId", context.group);
  const pageQuery = new URLSearchParams(filter);
  pageQuery.set("limit", String(pageSize));
  pageQuery.set("offset", String(context.offset));
  const listPath = studio.ready ? `${keywords}?${pageQuery}` : null;
  const list = useResource<KeywordList>(listPath);
  const clusterData = useResource<{ items: KeywordCluster[] }>(clustersPath);
  const favorites = useResource<{ ids: string[] }>(favoritesPath);
  const rows =
    listPath && list.path === listPath ? (list.data?.items ?? []) : [];
  const total =
    listPath && list.path === listPath ? (list.data?.total ?? 0) : 0;
  const clusters =
    clusterData.path === clustersPath ? (clusterData.data?.items ?? []) : [];
  const favoriteIds =
    favorites.path === favoritesPath ? (favorites.data?.ids ?? []) : [];
  const [selected, setSelected] = useState<string | null>(linkedKeyword);
  const [edit, setEdit] = useState<ReturnType<typeof keywordDraft> | null>(
    null,
  );
  const [full, setFull] = useState(false);
  const [tab, setTab] = useState<"details" | "measurements">("details");
  const [dialog, setDialog] = useState<"create" | "import" | "bulk" | null>(
    null,
  );
  const [clusterEditor, setClusterEditor] = useState<{
    cluster: KeywordCluster | null;
  } | null>(null);
  const [inlineInvalid, setInlineInvalid] = useState(false);
  const focusRow = useRef<string | null>(null);
  const fullHeading = useRef<HTMLHeadingElement>(null);
  const listElement = useRef<HTMLDivElement>(null);
  const detailPath = selected
    ? `${keywords}/${encodeURIComponent(selected)}`
    : null;
  const detail = useResource<KeywordDetail>(detailPath);
  const entry = detailPath && detail.path === detailPath ? detail.data : null;
  const openRow = entry ?? rows.find((row) => row.id === selected);
  const baseline = entry ? keywordDraft(entry, locale) : null;
  const draft = edit ?? baseline;
  const dirty = Boolean(
    baseline && edit && JSON.stringify(edit) !== JSON.stringify(baseline),
  );
  const save = useKeywordMutation();
  const favorite = useKeywordMutation();
  const csvExport = useKeywordMutation();
  const [exportTooLarge, setExportTooLarge] = useState(false);

  async function saveDetail() {
    if (!detailPath || !draft || !baseline || !canManage) return false;
    setInlineInvalid(false);
    let change: unknown;
    try {
      change = keywordChange(baseline, draft);
    } catch {
      setInlineInvalid(true);
      setTab("details");
      return false;
    }
    const response = await save.run(() => patch<Keyword>(detailPath, change));
    if (!response) {
      setTab("details");
      return false;
    }
    setEdit(null);
    detail.refresh();
    list.refresh();
    return true;
  }
  const transition = useRecordTransition({
    dirty,
    saving: save.pending,
    save: saveDetail,
    discard: () => {
      setEdit(null);
      setInlineInvalid(false);
    },
    locale,
  });

  function selectRecord(next: Keyword) {
    if (selected === next.id) return;
    transition.run(() => {
      focusRow.current = next.id;
      setEdit(null);
      setSelected(next.id);
      setTab("details");
      setInlineInvalid(false);
    });
  }

  function changeFilters(change: Partial<typeof listContext>) {
    setListContext({ ...context, offset: 0, ...change });
  }

  function leaveFull() {
    setFull(false);
    requestAnimationFrame(() => {
      const row = listElement.current?.querySelector<HTMLButtonElement>(
        `[data-record-row-id="${CSS.escape(focusRow.current ?? "")}"]`,
      );
      (row ?? listElement.current)?.focus({ preventScroll: true });
    });
  }

  function openFull() {
    setFull(true);
    requestAnimationFrame(() =>
      fullHeading.current?.focus({ preventScroll: true }),
    );
  }

  async function exportList() {
    setExportTooLarge(total > 5_000);
    if (total > 5_000) return;
    const response = await csvExport.run(async () => {
      const items: Keyword[] = [];
      const limit = 100;
      for (let offset = 0; offset < Math.max(1, total); offset += limit) {
        const query = new URLSearchParams(filter);
        query.set("limit", String(limit));
        query.set("offset", String(offset));
        const page = await api<KeywordList>(`${keywords}?${query}`);
        if (page.total > 5_000) throw new Error("Export limit exceeded");
        items.push(...page.items);
        if (offset + limit >= page.total) break;
      }
      return items;
    });
    if (response) downloadKeywordCsv(response.value, "seo-keywords.csv");
  }

  const options = clusterOptions(clusters);
  const currentCluster = clusters.find(({ id }) => id === context.group);
  const tabs = [
    { id: "details" as const, label: t("details") },
    { id: "measurements" as const, label: t("measurements") },
  ];
  const renderGroup = (group: string, label: string) => (
    <Button
      type="button"
      variant={context.group === group ? "outline" : "ghost"}
      onClick={() => changeFilters({ group })}
      aria-pressed={context.group === group}
    >
      {label}
    </Button>
  );
  function renderClusters(parentId: string | null, level = 0): ReactNode {
    const children = clusters.filter((item) => item.parentId === parentId);
    if (!children.length || level >= 16) return null;
    return (
      <ul className={intel.clusterTree}>
        {children.map((cluster) => (
          <li key={cluster.id}>
            {renderGroup(cluster.id, cluster.name)}
            {renderClusters(cluster.id, level + 1)}
          </li>
        ))}
      </ul>
    );
  }
  const chosen = (tabId: typeof tab) => setTab(tabId);
  const scope = {
    userId: identity.user.id,
    workspaceId: project.workspaceId,
    projectId: project.id,
    viewKey: studioTableId,
  };
  const contextLabel = full
    ? t("detail")
    : favoritesOnly
      ? t("favorites")
      : t("cluster");
  const contextNav = (
    <nav className={intel.context} aria-label={contextLabel}>
      {full ? (
        <>
          <Button type="button" variant="outline" onClick={leaveFull}>
            {t("backToList")}
          </Button>
          <div className={intel.contextDesktop}>
            {tabs.map(({ id, label }) => (
              <Button
                key={id}
                type="button"
                variant={id === tab ? "outline" : "ghost"}
                aria-pressed={tab === id}
                onClick={() => chosen(id)}
              >
                {label}
              </Button>
            ))}
          </div>
          <label className={intel.contextChoice}>
            <span className="field-label">{t("section")}</span>
            <select
              className="input"
              value={tab}
              onChange={(event) =>
                chosen(event.currentTarget.value as typeof tab)
              }
            >
              {tabs.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : favoritesOnly ? (
        <Button asChild variant="outline">
          <AppLink
            href={`${hrefOf("seo-keyword-management")}?${new URLSearchParams({ website: website.id })}`}
          >
            {t("allKeywords")}
          </AppLink>
        </Button>
      ) : (
        <>
          <div className={intel.contextDesktop}>
            <strong>{t("cluster")}</strong>
            <ul className={intel.clusterTree}>
              <li>{renderGroup("", t("allKeywords"))}</li>
              <li>{renderGroup("favorites", t("favorites"))}</li>
            </ul>
            {renderClusters(null)}
          </div>
          <label className={intel.contextChoice}>
            <span className="field-label">{t("cluster")}</span>
            <select
              className="input"
              value={context.group}
              onChange={(event) =>
                changeFilters({ group: event.currentTarget.value })
              }
            >
              <option value="">{t("allKeywords")}</option>
              <option value="favorites">{t("favorites")}</option>
              {options.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.label}
                </option>
              ))}
            </select>
          </label>
          {canManage && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setClusterEditor({ cluster: null })}
              >
                {t("addCluster")}
              </Button>
              {currentCluster && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setClusterEditor({ cluster: currentCluster })}
                >
                  {t("editCluster")}
                </Button>
              )}
            </>
          )}
          {clusterData.errorPath === clustersPath && (
            <KeywordResourceState state={clusterData} path={clustersPath} />
          )}
        </>
      )}
    </nav>
  );

  const label = (field: KeywordField) =>
    studio.columns.find(({ id }) => id === field)?.label ??
    studio.definition?.columns.find(({ id }) => id === field)?.label[locale] ??
    t(field);
  const keywordTable = (
    <div ref={listElement} tabIndex={-1} className={intel.list}>
      <div className={styles.fields}>
        <StudioNativeFilters
          filters={layout?.filters}
          locale={locale}
          groupClassName={styles.fields}
        >
          <Field key="query">
            <FieldLabel htmlFor={`${id}-query`}>{t("search")}</FieldLabel>
            <Input
              id={`${id}-query`}
              type="search"
              maxLength={160}
              value={context.query}
              onChange={(event) =>
                changeFilters({ query: event.currentTarget.value })
              }
            />
          </Field>
          <Field key="stage">
            <FieldLabel htmlFor={`${id}-stage`}>{t("stage")}</FieldLabel>
            <select
              className="input"
              id={`${id}-stage`}
              value={context.stage}
              onChange={(event) =>
                changeFilters({ stage: event.currentTarget.value })
              }
            >
              <option value="">{t("all")}</option>
              {keywordStages.map((stage) => (
                <option key={stage} value={stage}>
                  {t(stage)}
                </option>
              ))}
            </select>
          </Field>
          <Field key="status">
            <FieldLabel htmlFor={`${id}-state`}>{t("status")}</FieldLabel>
            <select
              id={`${id}-state`}
              className="input"
              value={context.status}
              onChange={(event) =>
                changeFilters({ status: event.currentTarget.value })
              }
            >
              <option value="">{t("all")}</option>
              <option value="active">{t("active")}</option>
              <option value="archived">{t("archived")}</option>
            </select>
          </Field>
        </StudioNativeFilters>
      </div>
      <div className={styles.actions}>
        {canManage && !favoritesOnly && (
          <>
            <Button
              type="button"
              onClick={() => transition.run(() => setDialog("create"))}
            >
              {t("add")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!rows.length}
              onClick={() => transition.run(() => setDialog("bulk"))}
            >
              {t("bulkEdit")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => transition.run(() => setDialog("import"))}
            >
              {t("importCsv")}
            </Button>
          </>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={!total || csvExport.pending}
          onClick={() => void exportList()}
        >
          {t("exportCsv")}
        </Button>
      </div>
      {exportTooLarge && <Alert kind="error">{t("csvTooLarge")}</Alert>}
      <KeywordFeedback error={csvExport.error} />
      {layout && (
        <StudioTableTools
          model={studio}
          returnTo={`${hrefOf(favoritesOnly ? "seo-favorites" : "seo-keyword-management")}?${new URLSearchParams({ website: website.id })}`}
          locale={locale}
          guardViewChange={transition.run}
        />
      )}
      <KeywordResourceState state={list} path={listPath} />
      <ConfigurableTable<Keyword, KeywordField>
        label={
          favoritesOnly
            ? advancedViews.favorites[locale]
            : keywordViews.management[locale]
        }
        rows={rows}
        columns={keywordFields.map((field) => ({
          id: field,
          label: label(field),
          primary: field === "keyword",
          render: (row) => {
            if (field === "keyword")
              return (
                <>
                  {row.keyword}
                  {favoriteIds.includes(row.id) && (
                    <Star
                      className={intel.inlineIcon}
                      size={14}
                      aria-hidden="true"
                      fill="currentColor"
                    />
                  )}
                </>
              );
            if (
              [
                "searchVolume",
                "cpcUsd",
                "adsCompetition",
                "organicDifficulty",
              ].includes(field)
            )
              return numberLabel(
                locale,
                row.latestMeasurement?.[
                  field as
                    | "searchVolume"
                    | "cpcUsd"
                    | "adsCompetition"
                    | "organicDifficulty"
                ],
              );
            if (field === "opportunity")
              return numberLabel(locale, row.opportunity?.score);
            if (field === "stage" || field === "status")
              return <Badge>{t(row[field])}</Badge>;
            if (field === "updatedAt") return dateLabel(locale, row.updatedAt);
            if (field === "intent")
              return keywordIntentLabel(locale, row.intent);
            const value = row[field as keyof Keyword];
            return typeof value === "number"
              ? numberLabel(locale, value)
              : typeof value === "string"
                ? value
                : "—";
          },
        }))}
        view={view}
        defaults={defaultView}
        presentation={
          layout
            ? {
                id: studioTableId,
                className: studioTableClassName(layout),
                sortColumns:
                  studio.definition?.sorts
                    .map(({ id }) => id)
                    .filter(isKeywordField) ?? [],
                columnStyle: (id) => studioColumnStyle(studio.columns, id),
                pin: (id) =>
                  studio.columns.find((column) => column.id === id)?.pin,
                format: (id) =>
                  studio.columns.find((column) => column.id === id)?.format,
                align: (id) => {
                  const align = studio.columns.find(
                    (column) => column.id === id,
                  )?.align;
                  return align === "left"
                    ? "start"
                    : align === "right"
                      ? "end"
                      : align;
                },
              }
            : undefined
        }
        onViewChange={(next) => {
          changeFilters({});
          if (layout) void studio.setSort([next.sort]).catch(() => undefined);
          else
            setNativeView({
              ...next,
              columns: next.columns.map((column) =>
                column.id === "keyword" ? { ...column, visible: true } : column,
              ),
            });
        }}
        rowId={(row) => row.id}
        rowLabel={(row) => `${row.keyword} · ${row.country} · ${row.language}`}
        selectedId={selected}
        onSelect={selectRecord}
        empty={
          listPath && list.path === listPath && !list.loading && !list.error ? (
            <Empty title={t("noKeywords")} />
          ) : null
        }
        loading={list.loading || !studio.ready}
        locale={locale}
        scrollKey={JSON.stringify([
          project.id,
          identity.user.id,
          website.id,
          filter.toString(),
          context.offset,
        ])}
      />
      <KeywordPager
        offset={context.offset}
        limit={pageSize}
        total={total}
        disabled={list.loading}
        onOffset={(offset) => setListContext({ ...context, offset })}
      />
    </div>
  );

  const pinned = Boolean(entry && favoriteIds.includes(entry.id));
  const recordActions = entry && (
    <div className={styles.actions}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t(pinned ? "removeFavorite" : "addFavorite")}
        aria-pressed={pinned}
        disabled={
          favorite.pending ||
          favorites.path !== favoritesPath ||
          !favorites.data
        }
        onClick={async () => {
          const response = await favorite.run(() =>
            put(`${favoritesPath}/${encodeURIComponent(entry.id)}`, {
              favorite: !pinned,
            }),
          );
          if (response) {
            favorites.refresh();
            if (context.group === "favorites") list.refresh();
          }
        }}
      >
        <Star aria-hidden="true" fill={pinned ? "currentColor" : "none"} />
      </Button>
      {!full && (
        <Button type="button" size="sm" variant="outline" onClick={openFull}>
          {t("openDetail")}
        </Button>
      )}
    </div>
  );

  const recordBody = (
    <>
      <KeywordResourceState state={detail} path={detailPath} />
      {entry && draft && (
        <div className={styles.form}>
          {tab === "details" ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void saveDetail();
              }}
            >
              <dl className={styles.details}>
                <div>
                  <dt>{t("country")}</dt>
                  <dd>{entry.country}</dd>
                </div>
                <div>
                  <dt>{t("language")}</dt>
                  <dd>{entry.language}</dd>
                </div>
                <div>
                  <dt>{t("updatedAt")}</dt>
                  <dd>{dateLabel(locale, entry.updatedAt)}</dd>
                </div>
              </dl>
              <KeywordStrategyFields
                draft={draft}
                clusters={clusters}
                onChange={setEdit}
                disabled={!canManage || save.pending}
              />
              {inlineInvalid && <Alert kind="error">{t("invalid")}</Alert>}
              <KeywordFeedback
                error={save.error}
                saved={save.succeeded && !dirty}
              />
              {canManage && (
                <div className={styles.actions}>
                  <Button type="submit" disabled={!dirty || save.pending}>
                    {t("save")}
                  </Button>
                  {dirty && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={save.pending}
                      onClick={() => {
                        setEdit(null);
                        setInlineInvalid(false);
                      }}
                    >
                      {t("reset")}
                    </Button>
                  )}
                </div>
              )}
            </form>
          ) : (
            <KeywordEvidence entry={entry} />
          )}
        </div>
      )}
    </>
  );

  const recordTitle = openRow?.keyword ?? t("quick");
  return (
    <>
      <RecordWorkspace navigation={contextNav}>
        {full ? (
          <div className={`card ${styles.form}`}>
            <header className={intel.detailHeader}>
              <h2 tabIndex={-1} ref={fullHeading}>
                {recordTitle}
              </h2>
              {recordActions}
            </header>
            <KeywordFeedback error={favorite.error} />
            {recordBody}
          </div>
        ) : (
          <MasterDetailWorkspace
            scope={scope}
            locale={locale}
            master={keywordTable}
            detailLabel={t("quick")}
            detailTitle={recordTitle}
            detailActive={Boolean(selected)}
            detailAttention={inlineInvalid ? "invalid" : null}
            detail={
              selected ? (
                <div className={styles.form}>
                  {recordActions}
                  <KeywordFeedback error={favorite.error} />
                  <RecordTabs
                    tabs={tabs}
                    active={tab}
                    onChange={setTab}
                    label={t("detail")}
                  >
                    {recordBody}
                  </RecordTabs>
                </div>
              ) : (
                <p>{t("selectRecord")}</p>
              )
            }
          />
        )}
      </RecordWorkspace>
      {transition.dialog}
      {dialog === "create" && (
        <KeywordCreateDialog
          path={keywords}
          clusters={clusters}
          clusterId={currentCluster?.id ?? ""}
          onClose={() => setDialog(null)}
          onSaved={(created) => {
            setDialog(null);
            selectRecord(created);
            list.refresh();
          }}
        />
      )}
      {dialog === "bulk" && (
        <BulkDialog
          path={keywords}
          rows={rows}
          clusters={clusters}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            detail.refresh();
            list.refresh();
          }}
        />
      )}
      {dialog === "import" && (
        <ImportDialog
          path={`${base}/import`}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            list.refresh();
          }}
        />
      )}
      {clusterEditor && (
        <ClusterDialog
          path={clustersPath}
          cluster={clusterEditor.cluster}
          clusters={clusters}
          parentId={currentCluster?.id ?? ""}
          onClose={() => setClusterEditor(null)}
          onSaved={() => {
            setClusterEditor(null);
            clusterData.refresh();
          }}
        />
      )}
    </>
  );
}

function KeywordEvidence({ entry }: { entry: KeywordDetail }) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <div className={styles.form}>
      <OpportunitySummary opportunity={entry.opportunity} />
      {entry.searchConsole && (
        <SearchConsoleVisibilitySummary visibility={entry.searchConsole} />
      )}
      {entry.latestMeasurement ? (
        <>
          <MeasurementSummary measurement={entry.latestMeasurement} />
          <KeywordMonthlyHistory
            monthly={entry.latestMeasurement.monthlySearchVolumes}
          />
        </>
      ) : (
        <p>{t("noMeasurements")}</p>
      )}
      {entry.measurements.length > 1 && (
        <details className={styles.notes}>
          <summary>{t("measurements")}</summary>
          {entry.measurements.map((measurement) => (
            <details
              className={styles.notes}
              key={`${measurement.provider}-${measurement.observedAt}`}
            >
              <summary>
                {providerLabel(measurement.provider)} ·{" "}
                {dateLabel(locale, measurement.observedAt)}
              </summary>
              <MeasurementSummary measurement={measurement} />
              <KeywordMonthlyHistory
                monthly={measurement.monthlySearchVolumes}
              />
            </details>
          ))}
        </details>
      )}
    </div>
  );
}
