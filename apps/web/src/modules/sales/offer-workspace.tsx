"use client";

import { Plus, Search, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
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
import { Toolbar } from "@/platform/ui/layout-patterns";
import { SalesQuickWorkspace } from "./quick-workspace";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  salesOfferSorts,
  salesOfferStatuses,
  type SalesOfferList,
  type SalesOfferListItem,
  type SalesOfferSort,
  type SalesOfferStatus,
} from "../../../../../packages/schemas/src/sales-offer-list";
import {
  salesOfferListColumns,
  salesOfferListTable,
} from "../../../../../packages/studio/src/sales-offer-list";
import { salesOfferQuickStudioView } from "../../../../../packages/studio/src/sales-offer-editor";
import {
  studioTableFilterValues,
  type StudioTableFilterState,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { offerQuickHref, offerRecordHref, resumeOffers } from "./offer-links";
import { OfferDocument, OfferStatus } from "./offer-record";
import { SalesWorkTabs } from "./work-tabs";
import styles from "./order-workspace.module.css";

type Status = "all" | SalesOfferStatus;
type Column = (typeof salesOfferListColumns)[number];
type Sort = { id: SalesOfferSort; direction: "asc" | "desc" };
type Query = { q: string; status: Status; page: number; pageSize: number };
type Visit = {
  layoutKey: string;
  query: Query;
  sort: Sort;
  id: string | null;
  focusReference: boolean;
  scroll: { windowTop: number; masterTop: number };
};

const visits = new Map<string, Visit>();
const statuses = ["all", ...salesOfferStatuses] as const;
const columns = new Set<string>(salesOfferListColumns);
const sorts = new Set<string>(salesOfferSorts);
const sizes = [10, 25, 50, 100];
const copy = {
  all: ["Alle Angebote", "All offers"],
  draft: ["Entwürfe", "Drafts"],
  released: ["Freigegeben", "Released"],
  accepted: ["Angenommen", "Accepted"],
  rejected: ["Abgelehnt", "Rejected"],
  expired: ["Abgelaufen", "Expired"],
  superseded: ["Ersetzt", "Superseded"],
} as const;
const isColumn = (id: string): id is Column => columns.has(id);
const isSort = (id: string): id is SalesOfferSort => sorts.has(id);
const validStatus = (value: unknown) =>
  statuses.find((status) => status === value) ?? "all";

function initialQuery(layout: StudioTableLayout): Query {
  const values = studioTableFilterValues(layout);
  return {
    q: typeof values.q === "string" ? values.q.trim() : "",
    status: validStatus(values.status),
    page: 1,
    pageSize: salesOfferListTable.pagination.pageSize,
  };
}

function initialSort(layout: StudioTableLayout): Sort {
  const first = layout.sorting[0];
  return first && isSort(first.id)
    ? { id: first.id, direction: first.direction }
    : { id: "updatedAt", direction: "desc" };
}

export function SalesOffersView() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const sales = modules.find(({ id }) => id === "sales");
  const studio = useStudioTable(
    project.id,
    salesOfferListTable.id,
    features?.studioSalesWorkspaces === true,
  );
  const title = locale === "de" ? "Angebote" : "Offers";
  const scope = [identity.user.id, project.workspaceId, project.id].join(":");
  const runtime =
    features?.studioSalesWorkspaces === true &&
    studio.definition &&
    studio.layout
      ? studio
      : undefined;
  const layout = runtime?.layout ?? salesOfferListTable.standardLayout;
  const layoutKey = runtime ? studio.resetQueryKey : "native";
  const [lastReady, setLastReady] = useState<{
    scope: string;
    layoutKey: string;
    layout: StudioTableLayout;
  }>();
  const readyScope = `${scope}:${sales?.access}`;
  if (
    studio.ready &&
    (lastReady?.scope !== readyScope ||
      lastReady?.layout !== layout ||
      lastReady?.layoutKey !== layoutKey)
  ) {
    setLastReady({ scope: readyScope, layout, layoutKey });
  }
  if (!sales || !moduleUsable(sales) || !accessReaches(sales.access, "editor"))
    return (
      <div className="support-page">
        <PageHead title={title} description="" />
        <Alert>
          {locale === "de"
            ? "Die Angebotsliste ist für dich nicht verfügbar."
            : "The offer list is unavailable to you."}
        </Alert>
      </div>
    );
  // Keep the selected business revision mounted during a profile round trip.
  // Until it resolves, no Studio preference writes use the outgoing profile.
  const layoutContext = studio.ready
    ? { layout, layoutKey }
    : lastReady?.scope === readyScope
      ? lastReady
      : null;
  if (!layoutContext)
    return (
      <Loading
        label={
          locale === "de" ? "Angebote werden geladen …" : "Loading offers…"
        }
      />
    );

  return (
    <OfferWorklist
      key={readyScope}
      scope={scope}
      layoutKey={layoutContext.layoutKey}
      studio={studio.ready ? runtime : undefined}
      layout={layoutContext.layout}
    />
  );
}

function OfferWorklist({
  scope,
  layoutKey,
  studio,
  layout,
}: {
  scope: string;
  layoutKey: string;
  studio?: StudioTableModel;
  layout: StudioTableLayout;
}) {
  const { identity, locale, project, revision } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const params = useSearchParams();
  const { write } = useFinanceAccess();
  const start =
    params.get(resumeOffers) === "1" ? visits.get(scope) : undefined;
  const restored = start?.layoutKey === layoutKey ? start : undefined;
  const quickOffer = z.uuid().safeParse(params.get("quickOffer")).data;
  const firstEditing =
    params.get("offerMode") === "edit" && Boolean(quickOffer);
  const [query, setQuery] = useState<Query>(
    () => restored?.query ?? initialQuery(layout),
  );
  const [searchText, setSearchText] = useState(query.q);
  const [selectedId, setSelectedId] = useState<string | null>(
    quickOffer ?? restored?.id ?? null,
  );
  const [editId, setEditId] = useState<string | null>(
    firstEditing && quickOffer ? quickOffer : null,
  );
  const [presentationKey, setPresentationKey] = useState(layoutKey);
  const [localSort, setLocalSort] = useState<Sort>(
    () => restored?.sort ?? initialSort(layout),
  );
  const [missing, setMissing] = useState(false);
  if (presentationKey !== layoutKey) {
    const defaults = initialQuery(layout);
    setPresentationKey(layoutKey);
    setQuery(defaults);
    setSearchText(defaults.q);
    setLocalSort(initialSort(layout));
  }
  const restorable = useRef(restored);
  const returning = useRef(Boolean(restored || quickOffer));
  const masterRef = useRef<HTMLDivElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const newButton = useRef<HTMLAnchorElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const previousQuick = useRef(quickOffer);
  const previousEdit = useRef(firstEditing);
  const layoutSort = initialSort(layout);
  const canSort = studio?.profile?.policy.tableSorting !== false;
  const canPersistSort = Boolean(studio?.canSavePreferences);
  const sort = !canSort || canPersistSort ? layoutSort : localSort;
  const [previousSort, setPreviousSort] = useState(sort);
  if (
    sort.id !== previousSort.id ||
    sort.direction !== previousSort.direction
  ) {
    setPreviousSort(sort);
    setQuery((current) => ({ ...current, page: 1 }));
  }
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Angebote", "Offers");
  const offersHref = hrefOf("sales-offers");
  const listApi = `${financePath(project.id)}/sales/offers`;
  const search = new URLSearchParams({
    sort: sort.id,
    direction: sort.direction,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.q) search.set("q", query.q);
  if (query.status !== "all") search.set("status", query.status);
  const path = `${listApi}?${search}`;
  const resource = useResource<SalesOfferList>(path);
  const list =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const lastPage = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;
  const outOfRange = Boolean(list && query.page > lastPage);
  const loading = !error && (!list || outOfRange);
  const rows = !loading ? (list?.items ?? []) : [];
  const references = new Map<string, number>();
  for (const { reference } of rows)
    references.set(reference, (references.get(reference) ?? 0) + 1);
  function offerLabel(row: SalesOfferListItem) {
    return (references.get(row.reference) ?? 0) > 1
      ? L(`${row.reference}, Fassung ${row.revision}`, `${row.reference}, revision ${row.revision}`)
      : row.reference;
  }
  const active = rows.find(({ id }) => id === selectedId);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    resource.refresh();
  }, [revision, resource.refresh]);

  useEffect(() => {
    if (
      previousQuick.current === quickOffer &&
      previousEdit.current === firstEditing
    )
      return;
    previousQuick.current = quickOffer;
    previousEdit.current = firstEditing;
    if (quickOffer) {
      setSelectedId(quickOffer);
      setEditId(firstEditing ? quickOffer : null);
    }
  }, [quickOffer, firstEditing]);

  useEffect(() => {
    if (outOfRange) setQuery((current) => ({ ...current, page: lastPage }));
  }, [lastPage, outOfRange]);

  useEffect(() => {
    if (!returning.current || (!list && !error) || outOfRange || editId) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      visits.delete(scope);
      const url = new URL(window.location.href);
      url.searchParams.delete(resumeOffers);
      url.searchParams.delete("quickOffer");
      url.searchParams.delete("offerMode");
      window.history.replaceState(null, "", url);
      const scroll = restorable.current?.scroll;
      if (scroll) {
        window.scrollTo(0, scroll.windowTop);
        masterRef.current?.scrollTo(0, scroll.masterTop);
      }
      const row = selectedId
        ? tableRegion.current?.querySelector<HTMLButtonElement>(
            `button[data-record-row-id="${CSS.escape(selectedId)}"]`,
          )
        : null;
      const reference =
        selectedId === restorable.current?.id &&
        restorable.current?.focusReference &&
        row?.parentElement?.querySelector<HTMLAnchorElement>("[data-offer-reference-link]");
      if (reference) reference.focus({ preventScroll: true });
      else if (row) row.focus({ preventScroll: true });
      else if (!selectedId) newButton.current?.focus({ preventScroll: true });
      else {
        setMissing(true);
        tableRegion.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [scope, list, error, outOfRange, editId, selectedId]);

  function select(id: string) {
    if (id === selectedId && !editId) return;
    requestRecordNavigation(() => {
      setSelectedId(id);
      setEditId(null);
      setMissing(false);
    }, "in-place");
  }

  function applyQuery(changes: Partial<Query>) {
    setQuery((current) => ({ ...current, page: 1, ...changes }));
    if (changes.q !== undefined) setSearchText(changes.q);
    setSelectedId(null);
    setEditId(null);
    setMissing(false);
  }

  function changeQuery(changes: Partial<Query>) {
    requestRecordNavigation(() => applyQuery(changes), "in-place");
  }

  function clearFilters() {
    requestRecordNavigation(() => {
      applyQuery({ q: "", status: "all" });
      const search = searchInput.current;
      if (search?.getClientRects().length) search.focus();
      else tableRegion.current?.focus();
    }, "in-place");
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
    requestRecordNavigation(() => {
      if (canPersistSort)
        void studio?.setSort([requested]).catch(() => undefined);
      else setLocalSort(requested);
    }, "in-place");
  }

  function rememberOpen(id = selectedId, focusReference = false) {
    if (!visits.has(scope) && visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(scope, {
      layoutKey,
      query,
      sort,
      id,
      focusReference,
      scroll: {
        windowTop: window.scrollY,
        masterTop: masterRef.current?.scrollTop ?? 0,
      },
    });
    const url = new URL(window.location.href);
    url.searchParams.set(resumeOffers, "1");
    window.history.replaceState(null, "", url);
  }

  function fullOfferHref(id: string) {
    return offerRecordHref(hrefOf("sales-record"), { id, mode: "open", resume: true });
  }

  function openFullOffer(id: string, focusReference = false) {
    requestRecordNavigation(() => {
      rememberOpen(id, focusReference);
      router.push(fullOfferHref(id));
    });
  }

  const metadata = (studio?.definition ?? salesOfferListTable).columns;
  const visible = studioVisibleColumns(layout);
  const byId = new Map(visible.map((column) => [column.id, column]));
  const view: TableView<Column> = {
    columns: visible.flatMap((column) =>
      isColumn(column.id) ? [{ ...column, id: column.id }] : [],
    ),
    sort,
  };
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
          if (filter.id === "status")
            return {
              ...filter,
              value:
                query.status === "all"
                  ? undefined
                  : { operator: "equals", value: query.status },
            };
          return filter;
        }),
      }
    : undefined;
  const cellColumns: TableColumn<SalesOfferListItem, Column>[] =
    metadata.flatMap(({ id, label }) => {
      if (!isColumn(id)) return [];
      return [
        {
          id,
          label: label[locale],
          primary: id === "reference",
          ...(id === "reference" && {
            renderPrimary: (row: SalesOfferListItem, value: ReactNode, select: ReactNode) => (
              <div className={styles.orderNumberActions}>
                <AppLink
                  href={fullOfferHref(row.id)}
                  prefetch={false}
                  className={styles.orderNumberLink}
                  data-offer-reference-link=""
                  aria-label={offerLabel(row)}
                  onClick={(event) => event.stopPropagation()}
                  onNavigate={(event) => {
                    event.preventDefault();
                    openFullOffer(row.id, true);
                  }}
                >
                  {value}
                </AppLink>
                {select}
              </div>
            ),
          }),
          render: (row: SalesOfferListItem) => {
            if (id === "status")
              return <OfferStatus state={row.status} locale={locale} />;
            const value = row[id];
            if ((id === "validThrough" || id === "updatedAt") && value) {
              const format = byId.get(id)?.format;
              return (
                <time dateTime={String(value)}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle:
                      format === "long" || format === "short"
                        ? format
                        : "medium",
                    timeZone: id === "validThrough" ? "UTC" : project.timezone,
                  }).format(new Date(value))}
                </time>
              );
            }
            return value ?? "—";
          },
        },
      ];
    });

  const number = new Intl.NumberFormat(locale);
  const t = locale === "de" ? 0 : 1;
  const counts = !loading && !error ? list?.counts : null;
  const statusFacet = (
    <div key="status" className={styles.facets}>
      <div
        className={styles.desktopFacets}
        role="group"
        aria-label={L("Angebotsstatus", "Offer status")}
      >
        <span className={styles.facetHeading} aria-hidden="true">
          {L("Angebotsstatus", "Offer status")}
        </span>
        {statuses.map((status) => (
          <Button
            key={status}
            type="button"
            variant={status === query.status ? "outline" : "ghost"}
            aria-pressed={status === query.status}
            onClick={() => {
              if (status !== query.status) changeQuery({ status });
            }}
          >
            {copy[status][t]}{" "}
            {counts && <span>{number.format(counts[status])}</span>}
          </Button>
        ))}
      </div>
      <label className={styles.mobileFacets}>
        {L("Angebotsstatus", "Offer status")}
        <Select
          density="compact"
          value={query.status}
          onChange={(event) =>
            changeQuery({ status: validStatus(event.currentTarget.value) })
          }
        >
          {statuses.map((status) => (
            <option key={status} value={status}>
              {copy[status][t]}
              {counts ? ` (${number.format(counts[status])})` : ""}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
  const table = (
    <>
      <div
        ref={tableRegion}
        data-testid="sales-offers-table"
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
            columns={cellColumns}
            view={view}
            defaults={view}
            presentation={{
              stackOnMobile: true,
              id: studio ? salesOfferListTable.id : undefined,
              className: studioTableClassName(layout),
              sortColumns: canSort
                ? (studio?.definition ?? salesOfferListTable).sorts
                    .map(({ id }) => id)
                    .filter(isColumn)
                : [],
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
            rowLabel={offerLabel}
            selectedId={active?.id ?? null}
            onSelect={(row) => select(row.id)}
            onOpenRow={(row) => openFullOffer(row.id)}
            loading={loading}
            locale={locale}
            scrollKey={`${scope}:${path}`}
            empty={
              loading ? (
                <Loading
                  label={L("Angebote werden geladen …", "Loading offers…")}
                />
              ) : (
                <Empty
                  title={L("Keine Angebote gefunden", "No offers found")}
                />
              )
            }
          />
        )}
      </div>
      {!loading && list && (
        <div className={styles.pager}>
          <span role="status">
            {list.total > 0
              ? L(
                  `${number.format((list.page - 1) * list.pageSize + 1)}–${number.format((list.page - 1) * list.pageSize + rows.length)} von ${number.format(list.total)} Angeboten`,
                  `${number.format((list.page - 1) * list.pageSize + 1)}–${number.format((list.page - 1) * list.pageSize + rows.length)} of ${number.format(list.total)} offers`,
                )
              : L("0 Angebote", "0 offers")}
          </span>
          <label className={styles.pageSize}>
            {L("Zeilen pro Seite", "Rows per page")}
            <Select
              density="compact"
              value={list.pageSize}
              onChange={(event) =>
                changeQuery({ pageSize: Number(event.currentTarget.value) })
              }
            >
              {sizes.map((size) => (
                <option key={size}>{size}</option>
              ))}
            </Select>
          </label>
          {lastPage > 1 && (
            <nav
              className={styles.pageButtons}
              aria-label={L("Angebotsseiten", "Offer pages")}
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
    <div className="support-page min-w-0">
      <PageHead title={title} description="">
        {write && (
          <Button asChild size="sm" className="orbit-touch-target:min-h-[var(--ods-mobile-touch-target)]">
            <AppLink
              ref={newButton}
              href={offerRecordHref(hrefOf("sales-record"), {
                mode: "create",
                resume: true,
              })}
              onNavigate={(event) => {
                event.preventDefault();
                requestRecordNavigation(() => {
                  rememberOpen();
                  router.push(
                    offerRecordHref(hrefOf("sales-record"), {
                      mode: "create",
                      workId: crypto.randomUUID(),
                      resume: true,
                    }),
                  );
                });
              }}
            >
              <Plus size={16} aria-hidden="true" />
              {L("Neues Angebot", "New offer")}
            </AppLink>
          </Button>
        )}
      </PageHead>
      <SalesWorkTabs
        activeKey={editId ? `offer:edit:${editId}` : undefined}
        showNewOrder={false}
        fallbackHref={
          selectedId ? offerQuickHref(offersHref, selectedId) : offersHref
        }
        onCloseActive={() => setEditId(null)}
      />
      <Toolbar
        className={styles.toolbar}
        label={L("Angebotsfilter", "Offer filters")}
        filters={
          <>
            <StudioNativeFilters
              filters={studio ? layout.filters : undefined}
              locale={locale}
              groupClassName={styles.additionalFilters}
            >
              <form key="q" onSubmit={submitSearch} role="search" className={styles.search}>
                <label>
                  <span className="sr-only">
                    {L("Angebote suchen", "Search offers")}
                  </span>
                  <Input
                    ref={searchInput}
                    density="compact"
                    type="search"
                    maxLength={160}
                    value={searchText}
                    placeholder={L("Angebot oder Kunde", "Offer or customer")}
                    onChange={(event) => setSearchText(event.currentTarget.value)}
                  />
                </label>
                <Button type="submit" variant="outline" size="icon">
                  <Search size={16} aria-hidden="true" />
                  <span className="sr-only">{L("Suchen", "Search")}</span>
                </Button>
              </form>
              {statusFacet}
            </StudioNativeFilters>
            {(query.q || query.status !== "all") && (
              <div className={styles.filterState}>
                <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                  <X size={14} aria-hidden="true" />
                  {L("Filter zurücksetzen", "Clear filters")}
                </Button>
                <span>
                  {[query.q, query.status !== "all" && copy[query.status][t]]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
            )}
          </>
        }
        actions={studio && (
          <>
            <StudioTableTools
              compact
              model={studio}
              locale={locale}
              returnTo={offersHref}
              workingLayout={workingLayout}
              guardViewChange={(next) => requestRecordNavigation(next, "in-place")}
            />
            <StudioProfilePicker projectId={project.id} locale={locale} />
          </>
        )}
      />
      {missing && (
        <Alert>
          {L(
            "Das gewählte Angebot ist auf dieser Seite nicht sichtbar.",
            "The selected offer is outside this page.",
          )}
        </Alert>
      )}
      <SalesQuickWorkspace
        kind="offer"
        selection={active}
        scope={{
          userId: identity.user.id,
          workspaceId: project.workspaceId,
          projectId: project.id,
          viewKey: salesOfferQuickStudioView.key,
        }}
        locale={locale}
        master={table}
        masterRef={masterRef}
        masterLabel={L("Angebotsliste", "Offer list")}
        detailActive={Boolean(selectedId)}
        detail={
          selectedId && (
            <OfferDocument
              key={selectedId}
              id={selectedId}
              workId={selectedId}
              presentation="quick"
              editing={editId === selectedId}
              resume
              changed={resource.refresh}
              beforeOpenFull={() => rememberOpen()}
              onEdit={() => setEditId(selectedId)}
              onHistorical={select}
              onCancel={() => setEditId(null)}
              onSaved={(id, close) => {
                setSelectedId(id);
                setEditId(close ? null : id);
                resource.refresh();
              }}
            />
          )
        }
      />
    </div>
  );
}
