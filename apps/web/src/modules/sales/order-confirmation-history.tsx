"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
  type StudioTableModel,
} from "@/platform/studio/table-runtime";
import { studioVisibleColumns } from "@/platform/studio/table-columns";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import type { SalesOrderConfirmationList } from "../../../../../packages/schemas/src/sales-order-confirmation";
import {
  salesOrderConfirmationColumns,
  salesOrderConfirmationTable,
} from "../../../../../packages/studio/src/sales-order-confirmation";
import {
  studioTableFilterValues,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";

type Row = SalesOrderConfirmationList["items"][number];
type ColumnId = (typeof salesOrderConfirmationColumns)[number];
const isColumn = (id: string): id is ColumnId =>
  salesOrderConfirmationColumns.some((column) => column === id);
const standard = salesOrderConfirmationTable.standardLayout;

export function orderConfirmationHref(
  recordPath: string,
  id: string,
  ordersContext?: Pick<URLSearchParams, "get">,
) {
  const params = new URLSearchParams({ kind: "confirmation", id });
  if (ordersContext?.get(salesOrdersResume) === "1") {
    params.set(salesOrdersResume, "1");
    const visit = ordersContext.get(salesOrdersVisit);
    if (visit) params.set(salesOrdersVisit, visit);
  }
  return `${recordPath}?${params}`;
}

export function OrderConfirmationHistory({
  orderId,
  returnTo,
  currentRevision,
  confirmationHref,
}: {
  orderId: string;
  returnTo: string;
  currentRevision?: number;
  confirmationHref: (id: string) => string;
}) {
  const { project, locale } = useWorkspace();
  const { features } = useShell();
  const studio = useStudioTable(
    project.id,
    salesOrderConfirmationTable.id,
    features?.studioSalesWorkspaces === true,
  );
  if (!studio.ready)
    return (
      <Loading
        label={
          locale === "de"
            ? "Bestätigungen werden geladen …"
            : "Loading confirmations…"
        }
      />
    );
  return (
    <ConfirmationTable
      key={`${orderId}:${studio.resetQueryKey}`}
      orderId={orderId}
      returnTo={returnTo}
      currentRevision={currentRevision}
      confirmationHref={confirmationHref}
      model={studio.definition ? studio : undefined}
      layout={studio.layout ?? standard}
    />
  );
}

function ConfirmationTable({
  orderId,
  returnTo,
  currentRevision,
  confirmationHref,
  model,
  layout,
}: {
  orderId: string;
  returnTo: string;
  currentRevision?: number;
  confirmationHref: (id: string) => string;
  model?: StudioTableModel;
  layout: StudioTableLayout;
}) {
  const { project, locale } = useWorkspace();
  const router = useRouter();
  const de = locale === "de";
  const label = de ? "Auftragsbestätigungen" : "Order confirmations";
  const defaultQuery = studioTableFilterValues(layout).q;
  const [query, setQuery] = useState(
    typeof defaultQuery === "string" ? defaultQuery : "",
  );
  const [draftQuery, setDraftQuery] = useState(query);
  const [page, setPage] = useState(1);
  const [localSort, setLocalSort] = useState<
    TableView<ColumnId>["sort"] | null
  >(null);
  const registeredSort = layout.sorting[0];
  const canSort = model?.profile?.policy.tableSorting !== false;
  const canFilter = model?.profile?.policy.tableFilters !== false;
  const defaultSort = standard.sorting[0]!;
  const sort =
    localSort ??
    (registeredSort && isColumn(registeredSort.id)
      ? {
          id: registeredSort.id,
          direction: registeredSort.direction,
        }
      : { id: "orderRevision" as const, direction: defaultSort.direction });
  const params = new URLSearchParams({
    sort: sort.id,
    direction: sort.direction,
    page: String(page),
    pageSize: String(salesOrderConfirmationTable.pagination.pageSize),
  });
  if (query) params.set("q", query);
  const path = `${financePath(project.id)}/sales/orders/${orderId}/confirmations?${params}`;
  const result = useResource<SalesOrderConfirmationList>(path);
  const pageData = result.path === path && !result.loading ? result.data : null;
  const error = result.errorPath === path ? result.error : null;
  const visible = studioVisibleColumns(layout);
  const options = new Map(visible.map((column) => [column.id, column]));
  const view: TableView<ColumnId> = {
    columns: visible.flatMap((column) =>
      isColumn(column.id) ? [{ ...column, id: column.id }] : [],
    ),
    sort,
  };
  const workingLayout = {
    ...layout,
    sorting: [sort],
    filters: layout.filters.map((filter) =>
      filter.id === "q" && canFilter
        ? {
            ...filter,
            value: query
              ? { operator: "contains" as const, value: query }
              : undefined,
          }
        : filter,
    ),
  };
  const values = {
    number: (row: Row) => (
      <>
        {row.number}
        {currentRevision !== undefined && (
          <span className="block text-ods-metadata text-muted-foreground">
            {row.orderRevision === currentRevision
              ? de ? "Aktuelle Revision" : "Current revision"
              : de ? "Historische Revision" : "Historical revision"}
          </span>
        )}
      </>
    ),
    orderRevision: (row: Row) => row.orderRevision,
    issuedAt: (row: Row) => {
      const format = options.get("issuedAt")?.format;
      return new Intl.DateTimeFormat(locale, {
        dateStyle: format === "short" || format === "long" ? format : "medium",
        timeZone: project.timezone ?? "UTC",
      }).format(new Date(row.issuedAt));
    },
  };
  const columns: TableColumn<Row, ColumnId>[] =
    salesOrderConfirmationTable.columns.flatMap((column) =>
      isColumn(column.id)
        ? [
            {
              id: column.id,
              label: column.label[locale],
              render: values[column.id],
              primary: column.id === "number",
            },
          ]
        : [],
    );

  function search(event: FormEvent) {
    event.preventDefault();
    if (!canFilter) return;
    setQuery(draftQuery.trim());
    setPage(1);
  }

  return (
    <section
      className="work-stack min-w-0"
      aria-label={label}
      data-testid="sales-order-confirmations"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{label}</h3>
      <StudioNativeFilters
        filters={model ? layout.filters : undefined}
        locale={locale}
      >
        {canFilter && (
          <form
            onSubmit={search}
            role="search"
            key="q"
            className="flex flex-wrap items-end gap-ods-8"
          >
            <label>
              <span className="sr-only">
                {de ? "Bestätigungen suchen" : "Search confirmations"}
              </span>
              <Input
                type="search"
                maxLength={100}
                placeholder={de ? "Bestätigungsnummer" : "Confirmation number"}
                value={draftQuery}
                onChange={(event) => setDraftQuery(event.currentTarget.value)}
              />
            </label>
            <Button
              size="sm"
              type="submit"
              variant="outline"
              className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
            >
              <Search size={16} aria-hidden="true" />
              {de ? "Suchen" : "Search"}
            </Button>
          </form>
        )}
      </StudioNativeFilters>
      {model && (
        <StudioTableTools
          model={model}
          locale={locale}
          returnTo={returnTo}
          workingLayout={workingLayout}
        />
      )}
      {error ? (
        <Alert kind="error">
          <p>
            {de
              ? "Bestätigungen konnten nicht geladen werden."
              : "Could not load confirmations."}
          </p>
          <Button size="sm" variant="outline" onClick={result.refresh}>
            {de ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      ) : (
        <ConfigurableTable
          label={label}
          rows={pageData?.items ?? []}
          columns={columns}
          view={view}
          defaults={view}
          onViewChange={(next) => {
            if (!canSort) return;
            if (model?.canSavePreferences) {
              setLocalSort(null);
              void model.setSort([next.sort]).catch(() => undefined);
            } else setLocalSort(next.sort);
            setPage(1);
          }}
          rowId={(row) => row.id}
          rowLabel={(row) => row.number}
          selectedId={null}
          onSelect={(row) => router.push(confirmationHref(row.id))}
          loading={!pageData}
          empty={
            pageData ? (
              <Empty
                title={
                  de
                    ? "Keine Auftragsbestätigungen gefunden."
                    : "No order confirmations found."
                }
              />
            ) : (
              <Loading label={label} />
            )
          }
          locale={locale}
          presentation={{
            id: model ? salesOrderConfirmationTable.id : undefined,
            className: studioTableClassName(layout),
            sortColumns: canSort ? salesOrderConfirmationColumns : [],
            columnStyle: (id) => studioColumnStyle(visible, id),
            pin: (id) => options.get(id)?.pin,
            format: (id) => options.get(id)?.format,
            align: (id) => {
              const value = options.get(id)?.align;
              return value === "left"
                ? "start"
                : value === "right"
                  ? "end"
                  : value;
            },
          }}
        />
      )}
      {pageData && (pageData.total > pageData.pageSize || page > 1) && (
        <div className="flex flex-wrap items-center gap-ods-8">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {de ? "Zurück" : "Previous page"}
          </Button>
          <span>{de ? `Seite ${page}` : `Page ${page}`}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page * pageData.pageSize >= pageData.total}
            onClick={() => setPage(page + 1)}
          >
            {de ? "Weiter" : "Next page"}
          </Button>
        </div>
      )}
    </section>
  );
}
