"use client";

import { DeliveryBatchAction } from "./delivery-batch";
import { OrderBatchActions } from "./order-batch-actions";
import { useFinanceAccess } from "./access";
import { usePathname, useSearchParams } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { z } from "zod";
import { DateField } from "@/components/ui/date-field";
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
import { onApiEvent, post, useResource } from "@/lib/api";
import { ErpPageStar } from "@/platform/erp/workspace";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { DispatchWorkspaceProps } from "@/platform/shell/types";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { studioVisibleColumns } from "@/platform/studio/table-columns";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  studioColumnStyle,
  studioTableClassName,
  StudioTableTools,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import type { SalesShippingMethodOptionsView } from "../../../../../packages/schemas/src/sales-delivery-details";
import type {
  SalesDispatchEligibility,
  SalesDispatchPage,
  SalesDispatchRow,
} from "../../../../../packages/schemas/src/sales-dispatch-workspace";
import {
  dispatchColumns,
  dispatchFilterStatuses,
  dispatchListTable,
  dispatchQuickStudioKey,
  type DispatchColumn,
  type DispatchFilterStatus,
} from "../../../../../packages/studio/src/logistics-dispatch";
import {
  studioTableFilterValues,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { financePath } from "./api";
import { WorkflowStartAction } from "./erp-workflows/start";
import {
  dispatchDate,
  DispatchQuickRecord,
  DispatchReasons,
  DispatchStatus,
  shipmentProgress,
} from "./dispatch-quick";

const uuid = z.uuid().toLowerCase();
const isoDate = z.iso.date();
const statusFilter = z.enum(dispatchFilterStatuses);
const selectionLimit = 25;

const filterLabels = {
  open: ["Offene Arbeit", "Open work"],
  ready: ["Versandbereit", "Ready to ship"],
  partial: ["Teilweise lieferbar", "Partially fulfillable"],
  blocked: ["Blockiert", "Blocked"],
  processing: ["In Bearbeitung", "In progress"],
  shipped: ["Versendet", "Shipped"],
} satisfies Record<DispatchFilterStatus, [string, string]>;

const eligibilityLabels = {
  book: ["Lieferung vorbereiten", "Prepare delivery"],
  "continue-pick": ["Kommissionierung fortsetzen", "Continue picking"],
  shipment: ["Lieferschein und Sendungen", "Delivery note and shipments"],
  blocked: ["Blockiert", "Blocked"],
  unavailable: ["Nicht verfügbar", "Unavailable"],
} satisfies Record<
  SalesDispatchEligibility["items"][number]["action"],
  [string, string]
>;

export function DispatchWorkspace({ prepareShipment }: DispatchWorkspaceProps) {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const allowed =
    features?.dispatchWorkspace === true &&
    ["logistics", "sales"].every((id) =>
      modules.some(
        (module) =>
          module.id === id &&
          moduleUsable(module) &&
          accessReaches(module.access, "editor"),
      ),
    );
  if (!allowed)
    return (
      <div className="support-page">
        <PageHead title={dispatchListTable.label[locale]} description="" />
        <Alert>
          {locale === "de"
            ? "Die Versandabwicklung ist für dich nicht verfügbar."
            : "The dispatch workspace is unavailable to you."}
        </Alert>
      </div>
    );
  return (
    <DispatchQueue
      key={`${identity.user.id}:${project.workspaceId}:${project.id}`}
      prepareShipment={prepareShipment}
    />
  );
}

function DispatchQueue({ prepareShipment }: DispatchWorkspaceProps) {
  const { write } = useFinanceAccess();
  const { identity, project, locale } = useWorkspace();
  const currentPath = usePathname();
  const params = useSearchParams();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = dispatchListTable.label[locale];
  const base = `${financePath(project.id)}/sales`;
  const studio = useStudioTable(project.id, dispatchListTable.id, true);
  const layout = studio.layout ?? dispatchListTable.standardLayout;
  const initial = studioTableFilterValues(layout);
  const useDefaultFilters = !params.has("dispatchFilters");
  const filterValue = (id: string) =>
    params.get(id) ?? (useDefaultFilters ? initial[id] : undefined);
  const queryValue = filterValue("q");
  const q =
    typeof queryValue === "string" ? queryValue.trim().slice(0, 100) : "";
  const status = statusFilter.safeParse(filterValue("status")).data ?? "open";
  const from = isoDate.safeParse(filterValue("from")).data;
  const to = isoDate.safeParse(filterValue("to")).data;
  const shippingMethodId = uuid.safeParse(filterValue("shippingMethodId")).data;
  const quickId = uuid.safeParse(params.get("dispatchOrder")).data ?? null;
  const cursors = params.getAll("dispatchCursor").slice(-50);
  const cursor = cursors.at(-1);
  const returnTo = `${currentPath}?${params}`;
  const [search, setSearch] = useState<{ query: string; input: string }>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] =
    useState<SalesDispatchEligibility | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [revision, setRevision] = useState(0);
  const focusRow = useRef<string | null>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const visible = studioVisibleColumns(layout);
  const definitions = new Map(visible.map((column) => [column.id, column]));
  const isColumn = (id: string): id is DispatchColumn =>
    dispatchColumns.some((column) => column === id);
  const defaultTable: TableView<DispatchColumn> = {
    columns: layout.columns.flatMap(({ id, visible: shown, width }) =>
      isColumn(id) ? [{ id, visible: shown, width }] : [],
    ),
    sort: { id: "deliveryDate", direction: "asc" },
  };
  const currentFilters: Record<string, string | undefined> = {
    q,
    status,
    from,
    to,
    shippingMethodId,
  };
  const workingLayout: StudioTableLayout = {
    ...layout,
    filters: layout.filters.map((filter) => {
      const value = currentFilters[filter.id];
      return {
        ...filter,
        value: value
          ? { operator: filter.id === "q" ? "contains" : "equals", value }
          : undefined,
      };
    }),
  };
  const canFilter = studio.profile?.policy.tableFilters !== false;
  const canSelect =
    (studio.definition?.rowSelection ?? dispatchListTable.rowSelection) ===
    "multiple";
  const listPath = studio.ready
    ? `${base}/dispatch-workspace?${new URLSearchParams({
        ...(q && { q }),
        status,
        ...(from && { from }),
        ...(to && { to }),
        ...(shippingMethodId && { shippingMethodId }),
        ...(cursor && { cursor }),
        pageSize: String(dispatchListTable.pagination.pageSize),
      })}`
    : null;
  const resource = useResource<SalesDispatchPage>(listPath);
  const methodsPath = base + "/shipping-method-options";
  const methods = useResource<SalesShippingMethodOptionsView>(methodsPath);
  const list =
    listPath && resource.path === listPath && !resource.loading
      ? resource.data
      : null;
  const error =
    listPath && resource.errorPath === listPath ? resource.error : null;

  useEffect(() => {
    const refresh = () => {
      resource.refresh();
      setRevision((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    const stop = onApiEvent((event) => {
      if (
        event.type === "write" &&
        event.path.startsWith(financePath(project.id)) &&
        !/\/(?:preview|eligibility|issue-preview)$/.test(event.path)
      )
        refresh();
    });
    return () => {
      window.removeEventListener("focus", refresh);
      stop();
    };
  }, [project.id, resource.refresh]);

  useEffect(() => {
    if (!list || !focusRow.current || quickId) return;
    const frame = requestAnimationFrame(() => {
      const row = tableRegion.current?.querySelector<HTMLButtonElement>(
        `button[data-record-row-id="${CSS.escape(focusRow.current ?? "")}"]`,
      );
      focusRow.current = null;
      (row ?? tableRegion.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [list, quickId]);

  function updateParams(update: (next: URLSearchParams) => void) {
    requestRecordNavigation(() => {
      const next = new URLSearchParams(window.location.search);
      update(next);
      window.history.replaceState(null, "", `${currentPath}?${next}`);
    }, "in-place");
  }

  function changeFilters(
    changes: Partial<
      Record<"q" | "status" | "from" | "to" | "shippingMethodId", string>
    >,
  ) {
    updateParams((next) => {
      if (!next.has("dispatchFilters")) {
        for (const [key, value] of Object.entries(currentFilters)) {
          if (value && !next.has(key)) next.set(key, value);
        }
      }
      next.set("dispatchFilters", "1");
      next.delete("dispatchCursor");
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const nextFrom = next.get("from");
      const nextTo = next.get("to");
      if (nextFrom && nextTo && nextFrom > nextTo) {
        if (changes.from) next.set("to", nextFrom);
        else next.set("from", nextTo);
      }
    });
  }

  function openOrder(orderId: string | null) {
    updateParams((next) => {
      if (orderId) next.set("dispatchOrder", orderId);
      else {
        focusRow.current = quickId;
        next.delete("dispatchOrder");
      }
    });
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    changeFilters({
      q: String(new FormData(event.currentTarget).get("q") ?? "").trim(),
    });
  }

  function toggle(orderId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(orderId)) next.delete(orderId);
      else if (next.size < selectionLimit) next.add(orderId);
      return next;
    });
    setCheckResult(null);
    setCheckError(false);
  }

  async function checkSelection() {
    if (!selected.size || checking) return;
    setChecking(true);
    setCheckError(false);
    setCheckResult(null);
    try {
      let orderIds = [...selected];
      const items: SalesDispatchEligibility["items"] = [];
      while (orderIds.length) {
        const batch = await post<SalesDispatchEligibility>(
          base + "/dispatch-workspace/eligibility",
          { orderIds },
        );
        items.push(...batch.items);
        const remaining = batch.remainingOrderIds ?? [];
        if (remaining.length >= orderIds.length)
          throw new Error("Dispatch eligibility did not advance");
        orderIds = remaining;
      }
      setCheckResult({ items });
    } catch {
      setCheckError(true);
    } finally {
      setChecking(false);
    }
  }

  function changed() {
    setCheckResult(null);
    resource.refresh();
    setRevision((value) => value + 1);
  }

  const cells: Record<DispatchColumn, (row: SalesDispatchRow) => ReactNode> = {
    orderReference: (row) => row.orderReference,
    customerName: (row) => row.customerName,
    status: (row) => (
      <div className="grid gap-ods-4">
        <div>
          <DispatchStatus row={row} locale={locale} />
        </div>
        <DispatchReasons reasons={row.reasons.slice(0, 1)} locale={locale} />
      </div>
    ),
    deliveryDate: (row) =>
      dispatchDate(
        row.deliveryDate,
        locale,
        definitions.get("deliveryDate")?.format,
      ),
    shippingMethod: (row) => row.shippingMethod?.name ?? "–",
    shipmentState: (row) => shipmentProgress(row.shipmentState, locale),
    deliveryCount: (row) => row.deliveryCount,
  };
  const columns = dispatchListTable.columns.flatMap<
    TableColumn<SalesDispatchRow, DispatchColumn>
  >(({ id, label }) =>
    isColumn(id)
      ? [
          {
            id,
            label: label[locale],
            render: cells[id],
            primary: id === "orderReference",
            ...(id === "orderReference" && {
              renderPrimary: (
                row: SalesDispatchRow,
                value: ReactNode,
                opener: ReactNode,
              ) => (
                <div className="flex items-center gap-ods-8">
                  {canSelect && (
                    <label
                      className="inline-flex min-h-[var(--ods-mobile-touch-target)] min-w-11 shrink-0 items-center justify-center orbit-shipment-parcel-wide:min-h-8 orbit-shipment-parcel-wide:min-w-8"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        className="size-5"
                        checked={selected.has(row.orderId)}
                        disabled={
                          checking ||
                          (selected.size >= selectionLimit &&
                            !selected.has(row.orderId))
                        }
                        aria-label={L(
                          `Auftrag ${row.orderReference} für Stapel auswählen`,
                          `Select order ${row.orderReference} for batch`,
                        )}
                        onChange={() => toggle(row.orderId)}
                      />
                    </label>
                  )}
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {value}
                  </span>
                  {opener}
                </div>
              ),
            }),
          },
        ]
      : [],
  );

  const methodOptions = new Map(
    list?.items.flatMap((row) =>
      row.shippingMethod
        ? [[row.shippingMethod.id, row.shippingMethod.name] as const]
        : [],
    ) ?? [],
  );
  for (const { id, name } of methods.data?.items ?? [])
    methodOptions.set(id, name);
  if (shippingMethodId && !methodOptions.has(shippingMethodId))
    methodOptions.set(
      shippingMethodId,
      L("Gespeicherte Versandart", "Saved shipping method"),
    );

  const queue = (
    <div className="work-stack min-w-0" data-testid="dispatch-list">
      <Toolbar
        label={L("Versandfilter", "Dispatch filters")}
        filters={
          <StudioNativeFilters
            filters={studio.definition ? layout.filters : undefined}
            locale={locale}
            groupClassName="flex flex-wrap items-end gap-ods-12"
          >
            <form
              key="q"
              onSubmit={submitSearch}
              role="search"
              className="flex min-w-0 flex-wrap items-end gap-ods-8"
            >
              <label className="grid gap-ods-4">
                {L("Auftrag oder Kunde", "Order or customer")}
                <Input
                  type="search"
                  density="compact"
                  name="q"
                  maxLength={100}
                  disabled={!canFilter}
                  value={search?.query === q ? search.input : q}
                  onChange={(event) =>
                    setSearch({ query: q, input: event.currentTarget.value })
                  }
                />
              </label>
              <Button type="submit" variant="outline" size="sm" disabled={!canFilter}>
                {L("Suchen", "Search")}
              </Button>
            </form>
            <label key="status" className="grid gap-ods-4">
              {L("Versandstatus", "Dispatch status")}
              <Select
                density="compact"
                value={status}
                disabled={!canFilter}
                onChange={(event) =>
                  changeFilters({ status: event.currentTarget.value })
                }
              >
                {dispatchFilterStatuses.map((id) => (
                  <option key={id} value={id}>
                    {L(...filterLabels[id])}
                  </option>
                ))}
              </Select>
            </label>
            <DateField
              key="from"
              label={L("Liefertermin ab", "Delivery date from")}
              locale={locale}
              density="compact"
              fieldClassName="min-w-0"
              disabled={!canFilter}
              value={from ?? ""}
              onChange={(event) => changeFilters({ from: event.currentTarget.value })}
            />
            <DateField
              key="to"
              label={L("Liefertermin bis", "Delivery date through")}
              locale={locale}
              density="compact"
              fieldClassName="min-w-0"
              disabled={!canFilter}
              value={to ?? ""}
              onChange={(event) => changeFilters({ to: event.currentTarget.value })}
            />
            <label key="shippingMethodId" className="grid gap-ods-4">
              {L("Versandart", "Shipping method")}
              <Select
                density="compact"
                disabled={!canFilter}
                value={shippingMethodId ?? ""}
                onChange={(event) =>
                  changeFilters({ shippingMethodId: event.currentTarget.value })
                }
              >
                <option value="">
                  {L("Alle Versandarten", "All shipping methods")}
                </option>
                {Array.from(methodOptions).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
          </StudioNativeFilters>
        }
      />
      {canSelect && selected.size > 0 && (
        <div className="work-stack">
          <div className="flex flex-wrap items-center gap-ods-8">
            <span role="status">
              {L(
                `${selected.size} von ${selectionLimit} ausgewählt`,
                `${selected.size} of ${selectionLimit} selected`,
              )}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={checking}
              onClick={() => void checkSelection()}
            >
              {checking
                ? L("Auswahl wird geprüft …", "Checking selection…")
                : L("Auswahl prüfen", "Check selection")}
            </Button>
            {write && (
              <>
                <DeliveryBatchAction orderIds={[...selected]} dispatch onChange={resource.refresh} />
                <OrderBatchActions
                  orders={[...selected].map((id) => ({
                    id,
                    label: list?.items.find((row) => row.orderId === id)?.orderReference,
                  }))}
                  canWrite={write}
                  onChange={resource.refresh}
                />
              </>
            )}
            <WorkflowStartAction
              canWrite={write}
              orders={[...selected].map((id) => ({
                id,
                label: list?.items.find((row) => row.orderId === id)
                  ?.orderReference,
              }))}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={checking}
              onClick={() => {
                setSelected(new Set());
                setCheckResult(null);
                setCheckError(false);
              }}
            >
              {L("Auswahl aufheben", "Clear selection")}
            </Button>
          </div>
          {checkError && (
            <Alert kind="error">
              {L(
                "Die Auswahl konnte nicht geprüft werden.",
                "The selection could not be checked.",
              )}
            </Alert>
          )}
          {checkResult && (
            <section
              className="panel work-stack"
              aria-label={L("Stapelprüfung", "Batch review")}
            >
              <h2>{L("Stapelprüfung", "Batch review")}</h2>
              <ul className="grid gap-ods-8">
                {checkResult.items.map((item) => (
                  <li
                    key={item.orderId}
                    className="flex flex-wrap items-start gap-ods-8"
                  >
                    <strong>
                      {item.reference ??
                        L("Auftrag nicht verfügbar", "Order unavailable")}
                    </strong>
                    <Badge>{L(...eligibilityLabels[item.action])}</Badge>
                    <DispatchReasons reasons={item.reasons} locale={locale} />
                    {item.action !== "unavailable" &&
                      item.action !== "blocked" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openOrder(item.orderId)}
                        >
                          {L("Einzelaktion öffnen", "Open individual action")}
                        </Button>
                      )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <div
        ref={tableRegion}
        tabIndex={-1}
        className="min-w-0"
        aria-label={title}
      >
        {error ? (
          <ResourceError error={error} retry={resource.refresh} />
        ) : (
          <ConfigurableTable
            density="compact"
            label={title}
            rows={list?.items ?? []}
            columns={columns}
            view={defaultTable}
            defaults={defaultTable}
            onViewChange={() => {}}
            rowId={(row) => row.orderId}
            rowLabel={(row) => row.orderReference}
            selectedId={quickId}
            onSelect={(row) => openOrder(row.orderId)}
            loading={!list}
            empty={
              list ? (
                <Empty
                  title={L(
                    "Auf dieser Seite gibt es keine passenden Aufträge",
                    "There are no matching orders on this page",
                  )}
                />
              ) : (
                <Loading />
              )
            }
            locale={locale}
            scrollKey={listPath ?? undefined}
            presentation={{
              id: studio.definition ? dispatchListTable.id : undefined,
              className: studioTableClassName(layout),
              stackOnMobile: true,
              sortColumns: [],
              columnStyle: (id) => studioColumnStyle(visible, id),
              pin: (id) => definitions.get(id)?.pin,
              format: (id) => definitions.get(id)?.format,
              align: (id) => {
                const align = definitions.get(id)?.align;
                return align === "left"
                  ? "start"
                  : align === "right"
                    ? "end"
                    : align;
              },
            }}
          />
        )}
      </div>
      {list && (cursor || list.nextCursor) && (
        <nav
          className="flex flex-wrap items-center gap-ods-8"
          aria-label={L("Versandseiten", "Dispatch pages")}
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!cursor}
            onClick={() =>
              updateParams((next) => {
                next.delete("dispatchCursor");
                for (const previous of cursors.slice(0, -1))
                  next.append("dispatchCursor", previous);
              })
            }
          >
            {L("Vorherige Seite", "Previous page")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!list.nextCursor}
            onClick={() => {
              const nextCursor = list.nextCursor;
              if (nextCursor)
                updateParams((next) => {
                  next.delete("dispatchCursor");
                  for (const previous of cursors.slice(-49))
                    next.append("dispatchCursor", previous);
                  next.append("dispatchCursor", nextCursor);
                });
            }}
          >
            {L("Nächste Seite", "Next page")}
          </Button>
        </nav>
      )}
    </div>
  );

  return (
    <div className="support-page min-w-0">
      <PageHead title={title} description="">
        <ErpPageStar />
      </PageHead>
      {studio.definition && (
        <div className="flex flex-wrap gap-ods-8">
          <StudioTableTools
            model={studio}
            locale={locale}
            returnTo={returnTo}
            workingLayout={workingLayout}
          />
          <StudioProfilePicker projectId={project.id} locale={locale} />
        </div>
      )}
      <MasterDetailWorkspace
        scope={{
          userId: identity.user.id,
          workspaceId: project.workspaceId,
          projectId: project.id,
          viewKey: dispatchQuickStudioKey,
        }}
        locale={locale}
        master={queue}
        masterLabel={title}
        detailActive={Boolean(quickId)}
        detailLabel={L("Versand-Schnellansicht", "Dispatch quick view")}
        detail={
          quickId && (
            <DispatchQuickRecord
              key={quickId}
              id={quickId}
              version={revision}
              returnTo={returnTo}
              close={() => openOrder(null)}
              onChanged={changed}
              prepareShipment={prepareShipment}
            />
          )
        }
      />
    </div>
  );
}
