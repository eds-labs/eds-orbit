"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Select,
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
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  logisticsReturnListSortKeys,
  logisticsReturnState,
  type LogisticsReturnList,
  type LogisticsReturnListItem,
  type LogisticsReturnListQuery,
} from "../../../../../packages/schemas/src/logistics-return";
import {
  logisticsReturnColumns,
  logisticsReturnListTable,
  logisticsReturnQuickStudioKey,
  type LogisticsReturnColumn,
} from "../../../../../packages/studio/src/logistics-returns";
import {
  studioTableFilterValues,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { financePath } from "./api";
import { ReturnRecord, returnStatus } from "./return-record";

type Sort = {
  id: LogisticsReturnListQuery["sortBy"];
  direction: "desc" | "asc";
};
const isColumn = (id: string): id is LogisticsReturnColumn =>
  logisticsReturnColumns.some((column) => column === id);
const isSort = (id: string): id is Sort["id"] =>
  logisticsReturnListSortKeys.some((sort) => sort === id);
const recordId = z.uuid().toLowerCase();

export function LogisticsReturnsWorkspace() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const module = modules.find(({ id }) => id === "logistics");
  const allowed = Boolean(
    module && moduleUsable(module) && accessReaches(module.access, "editor"),
  );
  const enabled = features?.studioReturns === true;
  const studio = useStudioTable(
    project.id,
    logisticsReturnListTable.id,
    allowed && enabled,
  );
  const scope = `${identity.user.id}:${project.workspaceId}:${project.id}:${module?.access ?? ""}`;
  if (!allowed) {
    return (
      <div className="support-page">
        <PageHead
          title={locale === "de" ? "Kundenretouren" : "Customer returns"}
          description=""
        />
        <Alert>
          {locale === "de"
            ? "Die Retourenliste ist für dich nicht verfügbar."
            : "The returns list is unavailable to you."}
        </Alert>
      </div>
    );
  }
  if (!studio.ready) return <Loading />;
  const runtime =
    enabled && studio.layout && studio.definition ? studio : undefined;
  return (
    <ReturnsQueue
      key={`${scope}:${runtime?.resetQueryKey ?? "standard"}`}
      scope={scope}
      studio={runtime}
      layout={runtime?.layout ?? logisticsReturnListTable.standardLayout}
    />
  );
}

function ReturnsQueue({
  scope,
  studio,
  layout,
}: {
  scope: string;
  studio?: StudioTableModel;
  layout: StudioTableLayout;
}) {
  const { identity, project, locale } = useWorkspace();
  const pathname = usePathname();
  const params = useSearchParams();
  const quickId = recordId.safeParse(params?.get("quickReturn")).data ?? null;
  const full = params?.has("return") ?? false;
  const fullId = recordId.safeParse(params?.get("return")).data ?? null;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Kundenretouren", "Customer returns");

  const initial = studioTableFilterValues(layout);
  const [query, setQuery] = useState(
    typeof initial.q === "string" ? initial.q.trim() : "",
  );
  const [search, setSearch] = useState(query);
  const [state, setState] = useState(
    logisticsReturnState.safeParse(initial.state).data,
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(
    logisticsReturnListTable.pagination.pageSize,
  );
  const [localSort, setLocalSort] = useState<Sort | null>(null);
  const focusRow = useRef<string | null>(null);
  const top = useRef(0);
  const tableRegion = useRef<HTMLDivElement>(null);
  const canSort = !studio?.profile || studio.profile.policy.tableSorting;
  const canFilter = !studio?.profile || studio.profile.policy.tableFilters;
  const sorting = layout.sorting[0];
  const sort: Sort =
    localSort ??
    (sorting && isSort(sorting.id)
      ? { id: sorting.id, direction: sorting.direction }
      : { id: "createdAt", direction: "desc" });

  const listPath = `${financePath(project.id)}/returns?${new URLSearchParams({
    ...(query && { q: query }),
    ...(state && { state }),
    sortBy: sort.id,
    sortDirection: sort.direction,
    page: String(page),
    pageSize: String(pageSize),
  })}`;
  const resource = useResource<LogisticsReturnList>(listPath);
  const list =
    resource.path === listPath && !resource.loading ? resource.data : null;
  const error = resource.errorPath === listPath ? resource.error : null;
  const pages = Math.max(1, Math.ceil((list?.total ?? 0) / pageSize));
  const controlsReturnTo = pathname + (params?.size ? `?${params}` : "");

  useEffect(() => {
    if (list && page > pages) setPage(pages);
  }, [list, page, pages]);

  useEffect(() => {
    if (full || !list || focusRow.current === null) return;
    const frame = requestAnimationFrame(() => {
      const row = tableRegion.current?.querySelector<HTMLButtonElement>(
        `button[data-record-row-id="${CSS.escape(focusRow.current ?? "")}"]`,
      );
      focusRow.current = null;
      window.scrollTo(0, top.current);
      (row ?? tableRegion.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [full, list, quickId]);

  function select(
    changes: { return?: string | null; quickReturn?: string | null },
    push = false,
  ) {
    requestRecordNavigation(() => {
      const next = new URLSearchParams(window.location.search);
      next.set("view", "returns");
      next.delete("studioSection");
      next.delete("studioTab");
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const href = `${pathname}?${next}`;
      if (push) window.history.pushState(null, "", href);
      else window.history.replaceState(null, "", href);
    }, "in-place");
  }

  function showFull(id: string) {
    top.current = window.scrollY;
    select({ return: id }, true);
  }

  function closeRecord(id?: string) {
    if (id) focusRow.current = id;
    if (!full) top.current = window.scrollY;
    select(
      full
        ? { return: null, quickReturn: quickId ?? id ?? null }
        : { quickReturn: null },
    );
  }

  function refresh() {
    resource.refresh();
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canFilter) return;
    setQuery(search.trim());
    setPage(1);
  }

  function changeSort(next: TableView<LogisticsReturnColumn>) {
    if (!canSort || !isSort(next.sort.id)) return;
    const value = { id: next.sort.id, direction: next.sort.direction };
    if (studio?.canSavePreferences)
      void studio.setSort([value]).catch(() => undefined);
    else setLocalSort(value);
    setPage(1);
  }
  const visible = studioVisibleColumns(layout);
  const byId = new Map(visible.map((column) => [column.id, column]));
  const view: TableView<LogisticsReturnColumn> = {
    columns: visible.flatMap((column) =>
      isColumn(column.id) ? [{ ...column, id: column.id }] : [],
    ),
    sort,
  };
  const workingLayout: StudioTableLayout = {
    ...layout,
    sorting: [sort],
    filters: layout.filters.map((filter) => ({
      ...filter,
      value:
        filter.id === "q"
          ? query
            ? { operator: "contains", value: query }
            : undefined
          : filter.id === "state" && state
            ? { operator: "equals", value: state }
            : undefined,
    })),
  };
  const columns: TableColumn<LogisticsReturnListItem, LogisticsReturnColumn>[] =
    logisticsReturnListTable.columns.flatMap(({ id, label }) => {
      if (!isColumn(id)) return [];
      return [
        {
          id,
          label: label[locale],
          primary: id === "reference",
          render: (row: LogisticsReturnListItem) => {
            if (id === "state")
              return <Badge>{returnStatus(row.state, locale)}</Badge>;
            if (id !== "createdAt") return row[id];
            const format = byId.get(id)?.format;
            return (
              <time dateTime={row.createdAt}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle:
                    format === "short" || format === "long" ? format : "medium",
                  timeZone: project.timezone,
                }).format(new Date(row.createdAt))}
              </time>
            );
          },
        },
      ];
    });
  const resultPage = list?.page ?? page;
  const queue = (
    <div className="work-stack min-w-0" data-testid="logistics-returns-list">
      <div className="flex flex-wrap items-end gap-[var(--ods-space-12)]">
        <StudioNativeFilters
          filters={studio ? layout.filters : undefined}
          locale={locale}
        >
          <form
            key="q"
            onSubmit={submitSearch}
            role="search"
            className="flex min-w-0 flex-wrap items-end gap-[var(--ods-space-8)]"
          >
            <label className="grid gap-[var(--ods-space-4)]">
              {L("Retoure oder Originalsendung", "Return or original shipment")}
              <Input
                type="search"
                maxLength={100}
                value={search}
                disabled={!canFilter}
                onChange={(event) => setSearch(event.currentTarget.value)}
              />
            </label>
            <Button type="submit" variant="outline" disabled={!canFilter}>
              {L("Suchen", "Search")}
            </Button>
          </form>
          <label key="state" className="grid gap-[var(--ods-space-4)]">
            {L("Retourenstatus", "Return status")}
            <Select
              value={state ?? ""}
              disabled={!canFilter}
              onChange={(event) => {
                setState(
                  logisticsReturnState.safeParse(event.currentTarget.value)
                    .data,
                );
                setPage(1);
              }}
            >
              <option value="">{L("Alle", "All")}</option>
              {logisticsReturnState.options.map((status) => (
                <option key={status} value={status}>
                  {returnStatus(status, locale)}
                </option>
              ))}
            </Select>
          </label>
        </StudioNativeFilters>
      </div>
      <div ref={tableRegion} tabIndex={-1} className="min-w-0">
        {error ? (
          <ResourceError error={error} retry={refresh} />
        ) : (
          <ConfigurableTable
            label={title}
            rows={list?.items ?? []}
            columns={columns}
            view={view}
            defaults={view}
            presentation={{
              id: studio ? logisticsReturnListTable.id : undefined,
              className: studioTableClassName(layout),
              sortColumns: canSort ? logisticsReturnListSortKeys : [],
              columnStyle: (id) => studioColumnStyle(visible, id),
              pin: (id) => byId.get(id)?.pin,
              format: (id) => byId.get(id)?.format,
              align: (id) => {
                const align = byId.get(id)?.align;
                return align === "left"
                  ? "start"
                  : align === "right"
                    ? "end"
                    : align;
              },
            }}
            onViewChange={changeSort}
            rowId={(row) => row.id}
            rowLabel={(row) => row.reference}
            selectedId={quickId}
            onSelect={(row) => {
              if (row.id !== quickId) select({ quickReturn: row.id });
            }}
            loading={!list}
            empty={
              list ? (
                <Empty
                  title={L(
                    "Keine Kundenretouren gefunden",
                    "No customer returns found",
                  )}
                />
              ) : (
                <Loading />
              )
            }
            locale={locale}
            scrollKey={`${scope}:${listPath}`}
          />
        )}
      </div>
      {list && (
        <div className="flex flex-wrap items-center gap-[var(--ods-space-12)]">
          <span role="status">
            {new Intl.NumberFormat(locale).format(list.total)} {title}
          </span>
          <label className="flex items-center gap-[var(--ods-space-8)]">
            {L("Zeilen pro Seite", "Rows per page")}
            <Select
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.currentTarget.value));
                setPage(1);
              }}
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size}>{size}</option>
              ))}
            </Select>
          </label>
          {pages > 1 && (
            <nav
              className="flex flex-wrap items-center gap-[var(--ods-space-8)]"
              aria-label={L("Retourenseiten", "Return pages")}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resultPage <= 1}
                onClick={() => setPage(resultPage - 1)}
              >
                {L("Vorherige Seite", "Previous page")}
              </Button>
              <span>
                {L(
                  `Seite ${resultPage} von ${pages}`,
                  `Page ${resultPage} of ${pages}`,
                )}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resultPage >= pages}
                onClick={() => setPage(resultPage + 1)}
              >
                {L("Nächste Seite", "Next page")}
              </Button>
            </nav>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="support-page min-w-0">
      <PageHead title={full ? L("Retoure", "Return") : title} description="">
        <ErpPageStar />
      </PageHead>
      {studio && !full && (
        <div className="flex flex-wrap gap-[var(--ods-space-8)]">
          <StudioTableTools
            model={studio}
            locale={locale}
            returnTo={controlsReturnTo}
            workingLayout={workingLayout}
          />
          <StudioProfilePicker projectId={project.id} locale={locale} />
        </div>
      )}
      {full ? (
        fullId ? (
          <ReturnRecord
            key={fullId}
            id={fullId}
            quick={false}
            returnTo={controlsReturnTo}
            openFull={() => {}}
            close={() => closeRecord(fullId)}
            onChanged={refresh}
          />
        ) : (
          <div className="work-stack">
            <Alert>
              {L(
                "Diese Retoure ist für dich nicht verfügbar.",
                "This return is unavailable to you.",
              )}
            </Alert>
            <Button
              type="button"
              variant="outline"
              onClick={() => closeRecord()}
            >
              {L("Zurück zu Retouren", "Back to returns")}
            </Button>
          </div>
        )
      ) : (
        <MasterDetailWorkspace
          scope={{
            userId: identity.user.id,
            workspaceId: project.workspaceId,
            projectId: project.id,
            viewKey: logisticsReturnQuickStudioKey,
          }}
          locale={locale}
          master={queue}
          masterLabel={L("Retourenliste", "Returns list")}
          detailActive={Boolean(quickId)}
          detailLabel={L("Retouren-Schnellansicht", "Return quick view")}
          detail={
            quickId && (
              <ReturnRecord
                key={quickId}
                id={quickId}
                quick
                returnTo={controlsReturnTo}
                openFull={() => showFull(quickId)}
                close={() => closeRecord(quickId)}
                onChanged={refresh}
              />
            )
          }
        />
      )}
    </div>
  );
}
