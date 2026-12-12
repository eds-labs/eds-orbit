"use client";

import { Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { ErpPageStar } from "@/platform/erp/workspace";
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
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import {
  ConfigurableTable,
  RecordWorkspace,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  salesDeliveryKinds,
  salesDeliverySorts,
  type SalesDeliveryList,
  type SalesDeliveryListItem,
  type SalesDeliverySort,
} from "../../../../../packages/schemas/src/sales-delivery-list";
import {
  salesDeliveryColumns,
  salesDeliveryListTable,
  salesDeliveryQuickStudioKey,
  type SalesDeliveryColumn,
} from "../../../../../packages/studio/src/sales-deliveries";
import {
  studioTableFilterValues,
  type StudioTableFilterState,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { financePath } from "./api";
import {
  DeliveryRecord,
  deliveryKindLabel,
  resumeDeliveries,
} from "./delivery-record";
import { SalesWorkTabs } from "./work-tabs";
import styles from "./order-workspace.module.css";

type Column = SalesDeliveryColumn;
type Sort = { id: SalesDeliverySort; direction: "asc" | "desc" };
type Kind = (typeof kinds)[number];
type Query = { q: string; kind: Kind; page: number; pageSize: number };
type Visit = {
  layoutKey: string;
  query: Query;
  sort: Sort;
  id: string | null;
  windowTop: number;
  masterTop: number;
};

const visits = new Map<string, Visit>();
const kinds = ["all", ...salesDeliveryKinds] as const;
const isColumn = (id: string): id is Column =>
  salesDeliveryColumns.some((column) => column === id);
const isSort = (id: string): id is SalesDeliverySort =>
  salesDeliverySorts.some((sort) => sort === id);
const validKind = (value: unknown) =>
  kinds.find((kind) => kind === value) ?? "all";

function initialQuery(layout: StudioTableLayout): Query {
  const values = studioTableFilterValues(layout);
  return {
    q: typeof values.q === "string" ? values.q.trim() : "",
    kind: validKind(values.kind),
    page: 1,
    pageSize: salesDeliveryListTable.pagination.pageSize,
  };
}

function initialSort(layout: StudioTableLayout): Sort {
  const first = layout.sorting[0];
  return first && isSort(first.id)
    ? { id: first.id, direction: first.direction }
    : { id: "deliveredOn", direction: "desc" };
}

export function SalesDeliveriesView() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const sales = modules.find(({ id }) => id === "sales");
  const allowed = Boolean(
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor"),
  );
  const studioEnabled = features?.studioSalesWorkspaces === true;
  const studio = useStudioTable(
    project.id,
    salesDeliveryListTable.id,
    allowed && studioEnabled,
  );
  const scope = [
    identity.user.id,
    project.workspaceId,
    project.id,
    sales?.access,
  ].join(":");
  const runtime =
    studioEnabled && studio.definition && studio.layout ? studio : undefined;
  const layout = runtime?.layout ?? salesDeliveryListTable.standardLayout;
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
          title={locale === "de" ? "Lieferscheine" : "Delivery notes"}
          description=""
        />
        <Alert>
          {locale === "de"
            ? "Die Lieferscheinliste ist für dich nicht verfügbar."
            : "The delivery notes list is unavailable to you."}
        </Alert>
      </div>
    );
  }
  const context = studio.ready
    ? { layout, layoutKey }
    : lastReady?.scope === scope
      ? lastReady
      : null;
  if (!context) {
    return (
      <Loading
        label={
          locale === "de"
            ? "Lieferscheine werden geladen …"
            : "Loading delivery notes…"
        }
      />
    );
  }
  return (
    <DeliveryWorklist
      key={scope}
      scope={scope}
      {...context}
      studio={studio.ready ? runtime : undefined}
    />
  );
}

function DeliveryWorklist({
  scope,
  layout,
  layoutKey,
  studio,
}: {
  scope: string;
  layout: StudioTableLayout;
  layoutKey: string;
  studio?: StudioTableModel;
}) {
  const { identity, locale, project, revision } = useWorkspace();
  const { hrefOf } = useShell();
  const params = useSearchParams();
  const remembered =
    params.get(resumeDeliveries) === "1" ? visits.get(scope) : undefined;
  const [restored] = useState(
    remembered?.layoutKey === layoutKey ? remembered : undefined,
  );
  const [query, setQuery] = useState(
    () => restored?.query ?? initialQuery(layout),
  );
  const [searchText, setSearchText] = useState(query.q);
  const [selectedId, setSelectedId] = useState(restored?.id ?? null);
  const [presentationKey, setPresentationKey] = useState(layoutKey);
  const [localSort, setLocalSort] = useState(
    () => restored?.sort ?? initialSort(layout),
  );
  const masterRef = useRef<HTMLDivElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const returning = useRef(Boolean(restored));
  const [missing, setMissing] = useState(false);
  if (presentationKey !== layoutKey) {
    const defaults = initialQuery(layout);
    setPresentationKey(layoutKey);
    setQuery(defaults);
    setSearchText(defaults.q);
    setLocalSort(initialSort(layout));
  }
  const canSort = studio?.profile?.policy.tableSorting !== false;
  const canPersistSort = Boolean(studio?.canSavePreferences);
  const sort = !canSort || canPersistSort ? initialSort(layout) : localSort;
  const [previousSort, setPreviousSort] = useState(sort);
  if (
    previousSort.id !== sort.id ||
    previousSort.direction !== sort.direction
  ) {
    setPreviousSort(sort);
    setQuery((current) => ({ ...current, page: 1 }));
  }

  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Lieferscheine", "Delivery notes");
  const kindLabel = (kind: Kind) =>
    kind === "all"
      ? L("Alle Belegtypen", "All delivery types")
      : deliveryKindLabel(kind, locale);
  const kindFilterLabel = L("Belegtypen", "Delivery types");
  const returnTo = hrefOf("sales-deliveries");
  const search = new URLSearchParams({
    sort: sort.id,
    direction: sort.direction,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.q) search.set("q", query.q);
  if (query.kind !== "all") search.set("kind", query.kind);
  const path = `${financePath(project.id)}/sales/deliveries?${search}`;
  const resource = useResource<SalesDeliveryList>(path);
  const list =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const lastPage = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;
  const outOfRange = Boolean(list && query.page > lastPage);
  const loading = !error && (!list || outOfRange);
  const rows = loading ? [] : (list?.items ?? []);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    resource.refresh();
  }, [revision, resource.refresh]);
  useEffect(() => {
    if (outOfRange) setQuery((current) => ({ ...current, page: lastPage }));
  }, [lastPage, outOfRange]);
  useEffect(() => {
    if (!returning.current || (!list && !error) || outOfRange) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      visits.delete(scope);
      const url = new URL(window.location.href);
      url.searchParams.delete(resumeDeliveries);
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
      if (row) row.focus({ preventScroll: true });
      else {
        if (selectedId) setMissing(true);
        tableRegion.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [error, list, outOfRange, restored, scope, selectedId]);

  function changeQuery(changes: Partial<Query>) {
    setQuery((current) => ({ ...current, page: 1, ...changes }));
    setSelectedId(null);
    setMissing(false);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = searchText.trim();
    if (q !== query.q) changeQuery({ q });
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

  function rememberOpen() {
    if (!visits.has(scope) && visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(scope, {
      layoutKey,
      query,
      sort,
      id: selectedId,
      windowTop: window.scrollY,
      masterTop: masterRef.current?.scrollTop ?? 0,
    });
    const url = new URL(window.location.href);
    url.searchParams.set(resumeDeliveries, "1");
    window.history.replaceState(null, "", url);
  }

  const visible = studioVisibleColumns(layout);
  const byId = new Map(visible.map((column) => [column.id, column]));
  const view: TableView<Column> = {
    columns: visible.flatMap((column) =>
      isColumn(column.id) ? [{ ...column, id: column.id }] : [],
    ),
    sort,
  };
  const cellColumns: TableColumn<SalesDeliveryListItem, Column>[] =
    salesDeliveryListTable.columns.flatMap(({ id, label }) => {
      if (!isColumn(id)) return [];
      return [
        {
          id,
          label: label[locale],
          primary: id === "reference",
          render: (row: SalesDeliveryListItem) => {
            if (id === "kind") return deliveryKindLabel(row.kind, locale);
            if (
              row.sources &&
              (id === "orderReference" || id === "orderRevision")
            ) {
              const anchor = row.sources.find(
                ({ orderId }) => orderId === row.orderId,
              );
              const sources = anchor
                ? [
                    anchor,
                    ...row.sources.filter(
                      ({ orderId }) => orderId !== row.orderId,
                    ),
                  ]
                : row.sources;
              return sources.map((source) => (
                <span
                  key={source.orderId}
                  className="block [overflow-wrap:anywhere]"
                >
                  {source.orderReference}
                  {id === "orderRevision" &&
                    ` · ${source.orderRevision ?? "—"}`}
                </span>
              ));
            }
            if (id !== "deliveredOn") return row[id] ?? "—";
            const format = byId.get(id)?.format;
            const date = new Intl.DateTimeFormat(locale, {
              dateStyle:
                format === "long" || format === "short" ? format : "medium",
              timeZone: "UTC",
            });
            return (
              <time dateTime={row.deliveredOn}>
                {date.format(new Date(row.deliveredOn))}
              </time>
            );
          },
        },
      ];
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
          if (filter.id === "kind")
            return {
              ...filter,
              value:
                query.kind !== "all"
                  ? { operator: "equals", value: query.kind }
                  : undefined,
            };
          return filter;
        }),
      }
    : undefined;

  const table = (
    <>
      <div
        ref={tableRegion}
        data-testid="sales-deliveries-table"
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
            rows={rows}
            columns={cellColumns}
            view={view}
            defaults={view}
            presentation={{
              id: studio ? salesDeliveryListTable.id : undefined,
              className: studioTableClassName(layout),
              sortColumns: canSort ? salesDeliverySorts : [],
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
            rowId={(row) => row.id}
            rowLabel={(row) => row.reference}
            selectedId={selectedId}
            onSelect={(row) => {
              setSelectedId(row.id);
              setMissing(false);
            }}
            loading={loading}
            locale={locale}
            scrollKey={`${scope}:${path}`}
            empty={
              loading ? (
                <Loading
                  label={L(
                    "Lieferscheine werden geladen …",
                    "Loading delivery notes…",
                  )}
                />
              ) : (
                <Empty
                  title={L(
                    "Keine Lieferscheine gefunden",
                    "No delivery notes found",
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
            {new Intl.NumberFormat(locale).format(list.total)} {title}
          </span>
          <label className={styles.pageSize}>
            {L("Zeilen pro Seite", "Rows per page")}
            <select
              className="input"
              value={query.pageSize}
              onChange={(event) =>
                changeQuery({ pageSize: Number(event.currentTarget.value) })
              }
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size}>{size}</option>
              ))}
            </select>
          </label>
          {lastPage > 1 && (
            <nav
              className={styles.pageButtons}
              aria-label={L("Lieferscheinseiten", "Delivery note pages")}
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
                disabled={list.page === lastPage}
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
          <div key="kind" className={styles.facets}>
            <nav className={styles.desktopFacets} aria-label={kindFilterLabel}>
              <h2>{kindFilterLabel}</h2>
              {kinds.map((kind) => (
                <Button
                  key={kind}
                  type="button"
                  variant={kind === query.kind ? "outline" : "ghost"}
                  aria-pressed={kind === query.kind}
                  onClick={() => {
                    if (kind !== query.kind) changeQuery({ kind });
                  }}
                >
                  {kindLabel(kind)}
                </Button>
              ))}
            </nav>
            <label className={styles.mobileFacets}>
              {kindFilterLabel}
              <select
                className="input"
                value={query.kind}
                onChange={(event) =>
                  changeQuery({ kind: validKind(event.currentTarget.value) })
                }
              >
                {kinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {kindLabel(kind)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </StudioNativeFilters>
      }
    >
      <div className="support-page min-w-0">
        <PageHead title={title} description="">
          <ErpPageStar />
        </PageHead>
        <SalesWorkTabs showNewOrder={false} fallbackHref={returnTo} />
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
                {L("Lieferscheine suchen", "Search delivery notes")}
              </span>
              <Input
                type="search"
                maxLength={100}
                value={searchText}
                placeholder={L(
                  "Lieferschein oder Auftrag",
                  "Delivery note or order",
                )}
                onChange={(event) => setSearchText(event.currentTarget.value)}
              />
            </label>
            <Button type="submit" variant="outline">
              <Search size={16} aria-hidden="true" /> {L("Suchen", "Search")}
            </Button>
          </form>
        </StudioNativeFilters>
        {studio && (
          <div className={styles.actions}>
            <StudioTableTools
              model={studio}
              locale={locale}
              returnTo={returnTo}
              workingLayout={workingLayout}
            />
            <StudioProfilePicker projectId={project.id} locale={locale} />
          </div>
        )}
        {missing && (
          <Alert>
            {L(
              "Der gewählte Lieferschein ist auf dieser Seite nicht sichtbar.",
              "The selected delivery note is outside this page.",
            )}
          </Alert>
        )}
        <MasterDetailWorkspace
          scope={{
            userId: identity.user.id,
            workspaceId: project.workspaceId,
            projectId: project.id,
            viewKey: salesDeliveryQuickStudioKey,
          }}
          locale={locale}
          master={table}
          masterRef={masterRef}
          masterLabel={L("Lieferscheinliste", "Delivery notes list")}
          detailLabel={L(
            "Lieferschein-Schnellansicht",
            "Delivery note quick view",
          )}
          detailActive={Boolean(selectedId)}
          detail={
            selectedId && (
              <DeliveryRecord
                key={selectedId}
                id={selectedId}
                quick
                allowed
                returnTo={returnTo}
                beforeOpenFull={rememberOpen}
              />
            )
          }
        />
      </div>
    </RecordWorkspace>
  );
}
