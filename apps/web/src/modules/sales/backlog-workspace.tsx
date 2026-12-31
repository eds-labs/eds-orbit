"use client";

import { Toolbar } from "@/platform/ui/layout-patterns";

import { RefreshCw, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, onApiEvent, useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { studioVisibleColumns } from "@/platform/studio/table-columns";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
  type StudioTableModel,
} from "@/platform/studio/table-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import {
  ConfigurableTable,
  RecordWorkspace,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  salesBacklogAllocationReceiptView,
  salesBacklogAllocationView,
  salesBacklogCauses,
  salesBacklogGroupings,
  salesBacklogQuery,
  salesBacklogSorts,
  type SalesBacklogAllocation,
  type SalesBacklogBook,
  type SalesBacklogList,
  type SalesBacklogQuery,
  type SalesBacklogRow,
  type SalesBacklogSelection,
} from "../../../../../packages/schemas/src/sales-backlog";
import {
  salesBacklogColumns,
  salesBacklogStudioKey,
  salesBacklogTable,
  type SalesBacklogColumn,
  type SalesBacklogSort,
} from "../../../../../packages/studio/src/sales-backlog";
import {
  studioTableFilterValues,
  type StudioTableLayout,
  type StudioTableFilterState,
} from "../../../../../packages/studio/src/table";
import { financePath, orderProcurementHref, salesBacklogResume } from "./api";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import { SalesWorkTabs } from "./work-tabs";
import styles from "./order-workspace.module.css";

type Localize = (de: string, en: string) => string;
type Sort = { id: SalesBacklogSort; direction: "asc" | "desc" };
type Column = SalesBacklogColumn | "select";
type Query = Omit<SalesBacklogQuery, "sort" | "direction">;
type Cause = NonNullable<Query["cause"]>;
type Visit = {
  layoutKey: string;
  query: Query;
  sort: Sort;
  id: string;
  windowTop: number;
  masterTop: number;
};
const visits = new Map<string, Visit>();
const pageSizes = [10, 25, 50, 100];
const maxSelectedLines = 25;

const isSort = (id: string): id is SalesBacklogSort =>
  salesBacklogSorts.some((sort) => sort === id);
const isColumn = (id: string): id is SalesBacklogColumn =>
  salesBacklogColumns.some((column) => column === id);
const causeValue = (value: unknown) =>
  salesBacklogCauses.find((cause) => cause === value);
const groupValue = (value: unknown) =>
  salesBacklogGroupings.find((group) => group === value) ?? "order";

function standardQuery(layout: StudioTableLayout): Query {
  const values = studioTableFilterValues(layout);
  return salesBacklogQuery.parse({
    q: typeof values.q === "string" ? values.q : undefined,
    groupBy: groupValue(values.groupBy),
    cause: causeValue(values.cause),
    pageSize: salesBacklogTable.pagination.pageSize,
  });
}

function standardSort(layout: StudioTableLayout): Sort {
  const first = layout.sorting[0];
  return first && isSort(first.id)
    ? { id: first.id, direction: first.direction }
    : { id: "priority", direction: "asc" };
}

function causeLabel(cause: Cause, L: Localize) {
  switch (cause) {
    case "stock_shortage":
      return L("Bestand reicht nicht aus", "Insufficient stock");
    case "stock_available":
      return L("Bestand verfügbar", "Stock available");
    case "availability_unknown":
      return L("Verfügbarkeit unbekannt", "Availability unknown");
  }
}

function ownerLabel(row: SalesBacklogRow, L: Localize) {
  return row.owner === "warehouse"
    ? L("Lager", "Warehouse")
    : L("Vertrieb", "Sales");
}

function actionLabel(row: SalesBacklogRow, L: Localize) {
  if (row.cause === "stock_shortage")
    return L("Beschaffung prüfen", "Review purchasing");
  return row.action === "allocate"
    ? L("Bestand zuteilen", "Allocate stock")
    : L("Bedarf prüfen", "Review demand");
}

function quantityText(
  value: SalesQuantity | null,
  unit: string | null,
  locale: "de" | "en",
) {
  return value === null
    ? "—"
    : [displaySalesQuantity(value, locale), unit].filter(Boolean).join(" ");
}

export function SalesBacklogView() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const sale = modules.find(({ id }) => id === "sales");
  const inventory = modules.find(({ id }) => id === "inventory");
  const allowed = Boolean(
    sale && moduleUsable(sale) && accessReaches(sale.access, "editor"),
  );
  const canWrite = Boolean(
    sale &&
    inventory &&
    moduleUsable(sale) &&
    accessReaches(sale.access, "editor") &&
    moduleUsable(inventory) &&
    accessReaches(inventory.access, "editor"),
  );
  const enabled = features?.studioSalesWorkspaces === true;
  const studio = useStudioTable(
    project.id,
    salesBacklogTable.id,
    allowed && enabled,
  );
  const scope = [
    identity.user.id,
    project.workspaceId,
    project.id,
    sale?.access,
    inventory?.access,
    Boolean(inventory && moduleUsable(inventory)),
  ].join(":");
  const runtime =
    enabled && studio.definition && studio.layout ? studio : undefined;
  const layout = runtime?.layout ?? salesBacklogTable.standardLayout;
  const layoutKey = runtime ? studio.resetQueryKey : "native";
  const [lastReady, setLastReady] = useState<{
    scope: string;
    layout: StudioTableLayout;
    layoutKey: string;
  }>();
  if (
    studio.ready &&
    (lastReady?.scope !== scope ||
      lastReady.layout !== layout ||
      lastReady.layoutKey !== layoutKey)
  ) {
    setLastReady({ scope, layout, layoutKey });
  }
  if (!allowed) {
    return (
      <div className="support-page">
        <PageHead
          title={locale === "de" ? "Rückstände" : "Backlog"}
          description=""
        />
        <Alert>
          {locale === "de"
            ? "Die Rückstände sind für dich nicht verfügbar."
            : "The backlog is unavailable to you."}
        </Alert>
      </div>
    );
  }
  const context = studio.ready
    ? { layout, layoutKey }
    : lastReady?.scope === scope
      ? lastReady
      : null;
  if (!context)
    return (
      <Loading
        label={
          locale === "de" ? "Rückstände werden geladen …" : "Loading backlog…"
        }
      />
    );
  return (
    <BacklogWorklist
      key={scope}
      scope={scope}
      {...context}
      studio={studio.ready ? runtime : undefined}
      canWrite={canWrite}
    />
  );
}

function BacklogWorklist({
  scope,
  layout,
  layoutKey,
  studio,
  canWrite,
}: {
  scope: string;
  layout: StudioTableLayout;
  layoutKey: string;
  studio?: StudioTableModel;
  canWrite: boolean;
}) {
  const { identity, locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const params = useSearchParams();
  const [restored] = useState(() => {
    if (params.get(salesBacklogResume) !== "1") return undefined;
    const saved = visits.get(scope);
    return saved?.layoutKey === layoutKey ? saved : undefined;
  });
  const [query, setQuery] = useState(
    () => restored?.query ?? standardQuery(layout),
  );
  const [searchText, setSearchText] = useState(query.q ?? "");
  const [selectedId, setSelectedId] = useState(restored?.id ?? null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<SalesBacklogSelection | null>(null);
  const [presentationKey, setPresentationKey] = useState(layoutKey);
  const [localSort, setLocalSort] = useState(
    () => restored?.sort ?? standardSort(layout),
  );
  const canSort = studio?.profile?.policy.tableSorting !== false;
  const canPersistSort = Boolean(studio?.canSavePreferences);
  const sort = !canSort || canPersistSort ? standardSort(layout) : localSort;
  const [previousSort, setPreviousSort] = useState(sort);
  const masterRef = useRef<HTMLDivElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const returning = useRef(Boolean(restored));
  if (presentationKey !== layoutKey) {
    const defaults = standardQuery(layout);
    setPresentationKey(layoutKey);
    setQuery(defaults);
    setSearchText(defaults.q ?? "");
    setLocalSort(standardSort(layout));
    setChecked(new Set());
  }
  if (
    sort.id !== previousSort.id ||
    sort.direction !== previousSort.direction
  ) {
    setPreviousSort(sort);
    setQuery((current) => ({ ...current, page: 1 }));
    setChecked(new Set());
  }

  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const title = L("Rückstände", "Backlog");
  const causeFilterLabel = L("Klärgründe", "Reasons");
  const base = `${financePath(project.id)}/sales/backlog`;
  const returnTo = hrefOf("sales-backlog");
  const search = new URLSearchParams({
    groupBy: query.groupBy,
    sort: sort.id,
    direction: sort.direction,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.q) search.set("q", query.q);
  if (query.cause) search.set("cause", query.cause);
  const path = `${base}?${search}`;
  const resource = useResource<SalesBacklogList>(path);
  const list =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const lastPage = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;
  const outOfRange = Boolean(list && query.page > lastPage);
  const loading = !error && (!list || outOfRange);
  const rows = loading ? [] : (list?.items ?? []);
  const selected = rows.find(({ lineId }) => lineId === selectedId);
  const candidate = (row: SalesBacklogRow) =>
    row.action === "allocate" &&
    row.available !== null &&
    hasSalesQuantity(row.available);
  const chosen = rows.filter(
    (row) => checked.has(row.lineId) && candidate(row),
  );

  useEffect(
    () =>
      onApiEvent((event) => {
        if (event.type !== "write") return;
        if (
          event.path.startsWith(`/projects/${project.id}/inventory/`) ||
          event.path.startsWith(`${financePath(project.id)}/sales/items/`)
        )
          resource.refresh();
      }),
    [project.id, resource.refresh],
  );

  useEffect(() => {
    if (outOfRange) {
      setQuery((current) => ({ ...current, page: lastPage }));
      setChecked(new Set());
    }
  }, [lastPage, outOfRange]);

  useEffect(() => {
    if (!returning.current || (!list && !error) || outOfRange) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      visits.delete(scope);
      const url = new URL(window.location.href);
      url.searchParams.delete(salesBacklogResume);
      window.history.replaceState(null, "", url);
      if (restored) {
        window.scrollTo(0, restored.windowTop);
        masterRef.current?.scrollTo(0, restored.masterTop);
      }
      const row = selectedId
        ? tableRegion.current?.querySelector<HTMLButtonElement>(
            `button[data-record-row-id="${CSS.escape(selectedId)}"]`,
          )
        : null;
      (row ?? tableRegion.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [error, list, outOfRange, restored, scope, selectedId]);

  function changeQuery(changes: Partial<Query>) {
    setQuery((current) => ({ ...current, page: 1, ...changes }));
    setChecked(new Set());
    setSelectedId(null);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = searchText.trim();
    if (q !== (query.q ?? "")) changeQuery({ q });
  }

  function changeSort(next: TableView<Column>) {
    if (!canSort || !isSort(next.sort.id)) return;
    const requested: Sort = {
      id: next.sort.id,
      direction: next.sort.direction,
    };
    if (canPersistSort)
      void studio?.setSort([requested]).catch(() => undefined);
    else setLocalSort(requested);
  }

  function rememberOpen(row: SalesBacklogRow) {
    if (!visits.has(scope) && visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(scope, {
      layoutKey,
      query,
      sort,
      id: row.lineId,
      windowTop: window.scrollY,
      masterTop: masterRef.current?.scrollTop ?? 0,
    });
    const url = new URL(window.location.href);
    url.searchParams.set(salesBacklogResume, "1");
    window.history.replaceState(null, "", url);
  }

  function orderLink(row: SalesBacklogRow) {
    const query = new URLSearchParams({
      kind: "order",
      id: row.orderId,
      [salesBacklogResume]: "1",
    });
    return `${hrefOf("sales-record")}?${query}`;
  }

  function procurementLink(row: SalesBacklogRow) {
    return orderProcurementHref(
      hrefOf("sales-record"),
      row.orderId,
      row.lineId,
      true,
    );
  }

  const visible = studioVisibleColumns(layout);
  const byId = new Map(visible.map((column) => [column.id, column]));
  const view: TableView<Column> = {
    columns: visible.flatMap((column) =>
      isColumn(column.id) ? [{ ...column, id: column.id }] : [],
    ),
    sort,
  };
  if (canWrite)
    view.columns.unshift({ id: "select", visible: true, width: 82 });

  function formatDate(id: Column, day: string | null) {
    if (day === null)
      return (
        <span aria-label={L("Kein zugesagter Termin", "No promised date")}>
          —
        </span>
      );
    const format = byId.get(id)?.format;
    return (
      <time dateTime={day}>
        {new Intl.DateTimeFormat(locale, {
          dateStyle:
            format === "long" || format === "short" ? format : "medium",
          timeZone: "UTC",
        }).format(new Date(day))}
      </time>
    );
  }

  const columns: TableColumn<SalesBacklogRow, Column>[] =
    salesBacklogTable.columns.flatMap(({ id, label }) => {
      if (!isColumn(id)) return [];
      return [
        {
          id,
          label: label[locale],
          primary: id === "article",
          render: (row: SalesBacklogRow) => {
            switch (id) {
              case "order":
                return (
                  <AppLink
                    href={orderLink(row)}
                    onClick={(event) => event.stopPropagation()}
                    onNavigate={() => rememberOpen(row)}
                    aria-label={L(
                      `Auftrag ${row.orderReference} öffnen`,
                      `Open order ${row.orderReference}`,
                    )}
                    className="text-link [overflow-wrap:anywhere]"
                  >
                    {row.orderReference}
                  </AppLink>
                );
              case "article":
                return row.article;
              case "priority":
                return formatDate(id, row.orderedOn);
              case "promisedOn":
                return formatDate(id, row.promisedOn);
              case "cause":
                return causeLabel(row.cause, L);
              case "owner":
                return ownerLabel(row, L);
              case "action":
                return row.cause === "stock_shortage" ? (
                  <AppLink
                    href={procurementLink(row)}
                    prefetch={false}
                    onClick={(event) => event.stopPropagation()}
                    onNavigate={() => rememberOpen(row)}
                    aria-label={L(
                      `Beschaffung prüfen für ${row.orderReference} · ${row.article}`,
                      `Review purchasing for ${row.orderReference} · ${row.article}`,
                    )}
                    className="text-link"
                  >
                    {actionLabel(row, L)}
                  </AppLink>
                ) : (
                  actionLabel(row, L)
                );
              default:
                return quantityText(row[id], row.unit, locale);
            }
          },
        },
      ];
    });
  if (canWrite)
    columns.unshift({
      id: "select",
      label: L("Auswahl", "Select"),
      render: (row) => (
        <label
          className={styles.rowCheck}
          onClick={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            aria-label={L(
              `Für Zuteilung auswählen ${row.orderReference} ${row.article}`,
              `Select for allocation ${row.orderReference} ${row.article}`,
            )}
            checked={checked.has(row.lineId) && candidate(row)}
            disabled={
              !candidate(row) ||
              (!checked.has(row.lineId) && chosen.length >= maxSelectedLines)
            }
            onChange={(event) => {
              const value = event.currentTarget.checked;
              setChecked((previous) => {
                const next = new Set(previous);
                if (value) next.add(row.lineId);
                else next.delete(row.lineId);
                return next;
              });
            }}
          />
        </label>
      ),
    });

  const workingLayout = studio
    ? {
        ...layout,
        sorting: canSort ? [sort] : layout.sorting,
        filters: layout.filters.map((filter): StudioTableFilterState => {
          if (studio.profile?.policy.tableFilters === false) return filter;
          if (filter.id === "q")
            return {
              ...filter,
              value: query.q
                ? { operator: "contains", value: query.q }
                : undefined,
            };
          if (filter.id === "cause")
            return {
              ...filter,
              value: query.cause
                ? { operator: "equals", value: query.cause }
                : undefined,
            };
          if (filter.id === "groupBy")
            return {
              ...filter,
              value: { operator: "equals", value: query.groupBy },
            };
          return filter;
        }),
      }
    : undefined;

  const table = (
    <>
      <div
        ref={tableRegion}
        data-testid="sales-backlog-table"
        tabIndex={-1}
        role="group"
        aria-label={title}
        className={styles.table}
      >
        {error ? (
          <ResourceError error={error} retry={resource.refresh} />
        ) : (
          <ConfigurableTable
            label={title}
            density="compact"
            rows={rows}
            columns={columns}
            view={view}
            defaults={view}
            presentation={{
              id: studio ? salesBacklogTable.id : undefined,
              className: studioTableClassName(layout),
              sortColumns: canSort ? salesBacklogSorts : [],
              columnStyle: (id) => studioColumnStyle(visible, id),
              pin: (id) => byId.get(id)?.pin,
              format: (id) => byId.get(id)?.format,
              align: (id) => {
                const value = byId.get(id)?.align;
                return value === "left"
                  ? "start"
                  : value === "right"
                    ? "end"
                    : value;
              },
            }}
            onViewChange={changeSort}
            rowId={({ lineId }) => lineId}
            rowLabel={(row) => `${row.orderReference} · ${row.article}`}
            rowGroup={(row) => ({
              key: row.groupKey,
              label:
                query.groupBy === "article" ? row.article : row.orderReference,
            })}
            selectedId={selectedId}
            onSelect={(row) => setSelectedId(row.lineId)}
            loading={loading}
            locale={locale}
            scrollKey={`${scope}:${path}`}
            empty={
              loading ? (
                <Loading
                  label={L("Rückstände werden geladen …", "Loading backlog…")}
                />
              ) : (
                <Empty
                  title={L(
                    "Keine Rückstände gefunden",
                    "No backlog items found",
                  )}
                />
              )
            }
          />
        )}
      </div>
      {!loading && list && (
        <div className={styles.pager}>
          <span role="status">
            {new Intl.NumberFormat(locale).format(list.total)}{" "}
            {L("offene Positionen", "open positions")}
          </span>
          <label className={styles.pageSize}>
            {L("Zeilen pro Seite", "Rows per page")}
            <Select
              density="compact"
              value={query.pageSize}
              onChange={(event) =>
                changeQuery({ pageSize: Number(event.currentTarget.value) })
              }
            >
              {pageSizes.map((size) => (
                <option key={size}>{size}</option>
              ))}
            </Select>
          </label>
          {lastPage > 1 && (
            <nav
              className={styles.pageButtons}
              aria-label={L("Rückstandsseiten", "Backlog pages")}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={list.page === 1}
                onClick={() => changeQuery({ page: list.page - 1 })}
              >
                {L("Vorherige Seite", "Previous page")}
              </Button>
              <span>
                {L(
                  `Seite ${list.page} von ${lastPage}`,
                  `Page ${list.page} of ${lastPage}`,
                )}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={list.page >= lastPage}
                onClick={() => changeQuery({ page: list.page + 1 })}
              >
                {L("Nächste Seite", "Next page")}
              </Button>
            </nav>
          )}
        </div>
      )}
    </>
  );

  return (
    <RecordWorkspace
      navigation={
        <StudioNativeFilters
          filters={studio ? layout.filters : undefined}
          locale={locale}
        >
          <div key="cause" className={styles.facets}>
            <nav className={styles.desktopFacets} aria-label={causeFilterLabel}>
              <h2>{causeFilterLabel}</h2>
              <Button
                type="button"
                variant={query.cause ? "ghost" : "outline"}
                aria-pressed={!query.cause}
                onClick={() => changeQuery({ cause: undefined })}
              >
                {L("Alle Klärgründe", "All reasons")}
              </Button>
              {salesBacklogCauses.map((cause) => (
                <Button
                  key={cause}
                  type="button"
                  variant={cause === query.cause ? "outline" : "ghost"}
                  aria-pressed={cause === query.cause}
                  onClick={() => changeQuery({ cause })}
                >
                  {causeLabel(cause, L)}
                </Button>
              ))}
            </nav>
            <label className={styles.mobileFacets}>
              {causeFilterLabel}
              <Select
                density="compact"
                value={query.cause ?? ""}
                onChange={(event) =>
                  changeQuery({ cause: causeValue(event.currentTarget.value) })
                }
              >
                <option value="">{L("Alle Klärgründe", "All reasons")}</option>
                {salesBacklogCauses.map((cause) => (
                  <option key={cause} value={cause}>
                    {causeLabel(cause, L)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
        </StudioNativeFilters>
      }
    >
      <div className="support-page min-w-0">
        <PageHead title={title} description="" />
        <SalesWorkTabs showNewOrder={false} fallbackHref={returnTo} />
        <Toolbar
          label={L("Rückstandsfilter", "Backlog filters")}
          className={styles.orderToolbar}
          filters={
            <StudioNativeFilters
              filters={studio ? layout.filters : undefined}
              locale={locale}
            >
              <form
                key="q"
                onSubmit={submitSearch}
                role="search"
                className={styles.search}
              >
                <label>
                  <span className="sr-only">
                    {L("Rückstände suchen", "Search backlog")}
                  </span>
                  <Input
                    density="compact"
                    type="search"
                    maxLength={160}
                    value={searchText}
                    placeholder={L("Auftrag oder Artikel", "Order or item")}
                    onChange={(event) => setSearchText(event.currentTarget.value)}
                  />
                </label>
                <Button type="submit" variant="outline" size="sm">
                  <Search size={16} aria-hidden="true" /> {L("Suchen", "Search")}
                </Button>
              </form>
              <div key="groupBy" className={styles.actions}>
                <label className={styles.pageSize}>
                  {L("Rückstände gruppieren nach", "Group backlog by")}
                  <Select
                    density="compact"
                    value={query.groupBy}
                    onChange={(event) =>
                      changeQuery({
                        groupBy: groupValue(event.currentTarget.value),
                      })
                    }
                  >
                    <option value="order">{L("Auftrag", "Order")}</option>
                    <option value="article">{L("Artikel", "Article")}</option>
                  </Select>
                </label>
              </div>
            </StudioNativeFilters>
          }
          actions={
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resource.refresh}
                disabled={loading}
              >
                <RefreshCw size={16} aria-hidden="true" />{" "}
                {L("Rückstände aktualisieren", "Refresh backlog")}
              </Button>
              {canWrite && (
                <Button
                  type="button"
                  size="sm"
                  disabled={!chosen.length}
                  onClick={() =>
                    setDraft({
                      lines: chosen.map(({ orderId, lineId }) => ({
                        orderId,
                        lineId,
                      })),
                    })
                  }
                >
                  {L("Zuteilung prüfen", "Preview allocation")}
                </Button>
              )}
              {chosen.length > 0 && (
                <span role="status">
                  {L(`${chosen.length} ausgewählt`, `${chosen.length} selected`)}
                </span>
              )}
              {studio && (
                <>
                  <StudioTableTools
                    compact
                    model={studio}
                    locale={locale}
                    returnTo={returnTo}
                    workingLayout={workingLayout}
                  />
                  <StudioProfilePicker projectId={project.id} locale={locale} />
                </>
              )}
            </>
          }
        />
        {canWrite && (
          <p className="muted text-ods-label">
            {L(
              "Zuteilungspriorität: ältester Auftrag zuerst.",
              "Allocation priority: oldest order first.",
            )}
          </p>
        )}
        <MasterDetailWorkspace
          scope={{
            userId: identity.user.id,
            workspaceId: project.workspaceId,
            projectId: project.id,
            viewKey: salesBacklogStudioKey,
          }}
          locale={locale}
          master={table}
          masterRef={masterRef}
          masterLabel={title}
          detailLabel={L("Rückstandsposition", "Backlog position")}
          detailActive={Boolean(selected)}
          detail={
            selected && (
              <div className="work-stack p-ods-16">
                <h2>{selected.article}</h2>
                <p>
                  {L("Klärgrund", "Reason")}: {causeLabel(selected.cause, L)}
                </p>
                <p>
                  {L("Zuständigkeit", "Owner")}: {ownerLabel(selected, L)}
                </p>
                <p>
                  {L("Nächste Aktion", "Next action")}:{" "}
                  {actionLabel(selected, L)}
                </p>
                <div className={styles.actions}>
                  <Button asChild variant="outline" size="sm">
                    <AppLink
                      href={orderLink(selected)}
                      onNavigate={() => rememberOpen(selected)}
                    >
                      {L(
                        `Auftrag ${selected.orderReference} öffnen`,
                        `Open order ${selected.orderReference}`,
                      )}
                    </AppLink>
                  </Button>
                  {selected.cause === "stock_shortage" && (
                    <Button asChild variant="outline" size="sm">
                      <AppLink
                        href={procurementLink(selected)}
                        prefetch={false}
                        onNavigate={() => rememberOpen(selected)}
                      >
                        {actionLabel(selected, L)}
                      </AppLink>
                    </Button>
                  )}
                </div>
              </div>
            )
          }
        />
        {draft && canWrite && (
          <SalesBacklogAllocationDialog
            base={base}
            selection={draft}
            locale={locale}
            onClose={() => setDraft(null)}
            onRefresh={resource.refresh}
            onBooked={() => {
              setChecked(new Set());
              resource.refresh();
            }}
          />
        )}
      </div>
    </RecordWorkspace>
  );
}

export function SalesBacklogAllocationDialog({
  base,
  selection,
  locale,
  onClose,
  onRefresh,
  onBooked,
}: {
  base: string;
  selection: SalesBacklogSelection;
  locale: "de" | "en";
  onClose: () => void;
  onRefresh: () => void;
  onBooked: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<SalesBacklogAllocation | null>(null);
  const [request, setRequest] = useState<SalesBacklogBook | null>(null);
  const [state, setState] = useState<
    "loading" | "preview" | "booking" | "unknown" | "stale" | "error" | "booked"
  >("loading");
  const immediateBooking = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    async function readPreview() {
      try {
        const payload = await api<unknown>(`${base}/allocation/preview`, {
          method: "POST",
          body: JSON.stringify(selection),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
        });
        if (controller.signal.aborted) return;
        setPreview(salesBacklogAllocationView.parse(payload));
        setState("preview");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    }
    void readPreview();
    return () => controller.abort();
  }, [base, revision, selection]);

  function recalculate() {
    setPreview(null);
    setRequest(null);
    setState("loading");
    onRefresh();
    setRevision((value) => value + 1);
  }

  async function book() {
    if (!preview || immediateBooking.current) return;
    const body = request ?? {
      ...selection,
      approvalHash: preview.approvalHash,
      externalKey: crypto.randomUUID(),
    };
    immediateBooking.current = true;
    setRequest(body);
    setState("booking");
    try {
      const payload = await api<unknown>(`${base}/allocation/book`, {
        method: "POST",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      const receipt = salesBacklogAllocationReceiptView.parse(payload);
      if (
        receipt.externalKey !== body.externalKey ||
        receipt.approvalHash !== body.approvalHash
      )
        throw new Error("Unexpected allocation receipt");
      setPreview(receipt);
      setState("booked");
      onBooked();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setState("stale");
        onRefresh();
      } else if (error instanceof ApiError && error.status < 500)
        setState("error");
      else setState("unknown");
    } finally {
      immediateBooking.current = false;
    }
  }

  const canConfirm =
    state === "preview" &&
    Boolean(preview?.items.some(({ allocate }) => hasSalesQuantity(allocate)));
  return (
    <Modal
      title={L("Bestandszuteilung", "Inventory allocation")}
      wide
      onClose={() => {
        if (!immediateBooking.current && state !== "unknown") onClose();
      }}
    >
      <div className="work-stack min-w-0">
        {state === "loading" && (
          <Loading
            label={L("Zuteilung wird berechnet …", "Calculating allocation…")}
          />
        )}
        {state === "stale" && (
          <Alert kind="warning">
            {L(
              "Der Bestand oder Bedarf hat sich geändert. Prüfe die Zuteilung erneut.",
              "Stock or demand changed. Review the allocation again.",
            )}
          </Alert>
        )}
        {state === "unknown" && (
          <Alert kind="warning">
            {L(
              "Der Buchungsstatus ist ungeklärt. Wiederhole dieselbe Anfrage, um die Buchung zu prüfen.",
              "The booking status is unknown. Retry the same request to check the booking.",
            )}
          </Alert>
        )}
        {state === "error" && (
          <Alert kind="error">
            {L(
              "Die Zuteilung konnte nicht verarbeitet werden. Prüfe die Auswahl erneut.",
              "The allocation could not be processed. Review the selection again.",
            )}
          </Alert>
        )}
        {state === "booked" && (
          <Alert kind="success">
            {L("Bestand wurde zugeteilt.", "Stock allocated.")}
          </Alert>
        )}
        {preview && (
          <>
            {state === "preview" && (
              <p className="muted text-ods-label">
                {L(
                  "Vorschau nach Auftragsalter. Die Bestätigung reserviert die angezeigten Mengen.",
                  "Preview in order of age. Confirmation reserves the quantities shown.",
                )}
              </p>
            )}
            <div
              className="table-wrap"
              role="region"
              aria-label={L("Zuteilungspositionen", "Allocation positions")}
              tabIndex={0}
            >
              <table className="table-plain-head">
                <thead>
                  <tr>
                    <th scope="col">{L("Auftrag", "Order")}</th>
                    <th scope="col">
                      {L("Artikel / Position", "Item / position")}
                    </th>
                    <th scope="col">{L("Zuteilung", "Allocation")}</th>
                    <th scope="col">
                      {L(
                        "Nach Zuteilung reserviert",
                        "Reserved after allocation",
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.items.map((row) => (
                    <tr key={row.lineId}>
                      <td>
                        <span className="[overflow-wrap:anywhere]">
                          {row.orderReference}
                        </span>
                      </td>
                      <td>
                        <span className="[overflow-wrap:anywhere]">
                          {row.article}
                        </span>
                      </td>
                      <td>{quantityText(row.allocate, row.unit, locale)}</td>
                      <td>{quantityText(row.target, row.unit, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className={styles.actions}>
          {(state === "preview" || state === "booking") && (
            <Button
              type="button"
              disabled={!canConfirm}
              onClick={() => void book()}
            >
              {state === "booking"
                ? L("Zuteilung wird gebucht …", "Booking allocation…")
                : L("Zuteilung bestätigen", "Confirm allocation")}
            </Button>
          )}
          {(state === "stale" || state === "error") && (
            <Button type="button" onClick={recalculate}>
              {L("Zuteilung erneut prüfen", "Recalculate allocation")}
            </Button>
          )}
          {state === "unknown" && (
            <Button type="button" onClick={() => void book()}>
              {L("Dieselbe Anfrage wiederholen", "Retry same booking")}
            </Button>
          )}
          {(state === "booked" ||
            state === "stale" ||
            state === "error" ||
            state === "preview") && (
            <Button type="button" variant="outline" onClick={onClose}>
              {state === "booked"
                ? L("Schließen", "Close")
                : L("Abbrechen", "Cancel")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
