"use client";

import { ErpPageStar } from "@/platform/erp/workspace";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { api, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import type { output } from "zod";
import type { orderDraft } from "../../../../../packages/schemas/src/purchasing-order-drafts";
import type {
  PurchaseOrder,
  PurchaseOrderPage,
} from "../../../../../packages/schemas/src/purchasing-orders";
import {
  IssuedOrder,
  PurchaseOrderOperations,
} from "./purchase-order-operations";
import {
  orderDate,
  orderStatusLabel,
  OrderStatus,
  PurchaseOrderLines,
  PurchaseOrderOverview,
} from "./purchase-order-record";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

type OrderRow = PurchaseOrderPage["items"][number];
type Column =
  | "number"
  | "supplierName"
  | "status"
  | "issuedAt"
  | "promisedDeliveryOn"
  | "currency";
type Status = PurchaseOrder["status"];
type Section = "overview" | "lines" | "operations";
type Outstanding = "" | "yes" | "no";
type Filters = Record<
  "supplierQuery" | "articleQuery" | "issuedFrom" | "issuedTo",
  string
> & { status: "" | Status };

const defaultView: TableView<Column> = {
  columns: [
    { id: "number", visible: true, width: 120 },
    { id: "supplierName", visible: true, width: 225 },
    { id: "status", visible: true, width: 165 },
    { id: "issuedAt", visible: true, width: 135 },
    { id: "promisedDeliveryOn", visible: true, width: 150 },
    { id: "currency", visible: false, width: 100 },
  ],
  sort: { id: "number", direction: "desc" },
};
const initialFilters: Omit<Filters, "status"> = {
  supplierQuery: "",
  articleQuery: "",
  issuedFrom: "",
  issuedTo: "",
};
const statuses: Status[] = ["open", "partial", "completed", "cancelled"];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function scopedId(value: string | null) {
  return value && uuid.test(value) ? value.toLowerCase() : null;
}

function completeView(saved: TableView<Column> | null | undefined) {
  if (!saved) return defaultView;
  const allowed = new Set(defaultView.columns.map(({ id }) => id));
  const configured = saved.columns.filter(({ id }) => allowed.has(id));
  const present = new Set(configured.map(({ id }) => id));
  return {
    columns: [
      ...configured,
      ...defaultView.columns.filter(({ id }) => !present.has(id)),
    ],
    sort: allowed.has(saved.sort.id) ? saved.sort : defaultView.sort,
  };
}

function ContextChoices<Id extends string>({
  title,
  choices,
  value,
  onChange,
  disabled,
}: {
  title: string;
  choices: ReadonlyArray<{ id: Id; label: string }>;
  value: Id;
  onChange: (value: Id) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <div className={styles.contextLinks}>
        {choices.map((choice) => (
          <Button
            key={choice.id}
            type="button"
            variant={choice.id === value ? "outline" : "ghost"}
            aria-pressed={choice.id === value}
            disabled={disabled}
            onClick={() => onChange(choice.id)}
          >
            {choice.label}
          </Button>
        ))}
      </div>
      <label className={styles.contextSelect}>
        <span className="field-label">{title}</span>
        <select
          className="input"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const choice = choices.find(
              ({ id }) => id === event.currentTarget.value,
            );
            if (choice) onChange(choice.id);
          }}
        >
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function OrderFilters({
  filters,
  locale,
  onApply,
}: {
  filters: Filters;
  locale: Locale;
  onApply: (value: Filters) => void;
}) {
  const L = label(locale);
  const [dateError, setDateError] = useState(false);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: keyof Filters) => String(data.get(name) ?? "").trim();
    const issuedFrom = value("issuedFrom");
    const issuedTo = value("issuedTo");
    const invalid = !!issuedFrom && !!issuedTo && issuedFrom > issuedTo;
    setDateError(invalid);
    if (invalid) {
      event.currentTarget
        .querySelector<HTMLInputElement>("[name=issuedTo]")
        ?.focus();
      return;
    }
    const status = statuses.find((item) => item === value("status")) ?? "";
    onApply({
      supplierQuery: value("supplierQuery"),
      articleQuery: value("articleQuery"),
      issuedFrom,
      issuedTo,
      status,
    });
  }

  return (
    <form
      className={styles.stack}
      onSubmit={apply}
      aria-label={L("Bestellungen filtern", "Filter purchase orders")}
    >
      <div className={styles.search}>
        <label className={styles.field}>
          <span className="field-label">{L("Lieferant", "Supplier")}</span>
          <Input
            name="supplierQuery"
            maxLength={160}
            defaultValue={filters.supplierQuery}
          />
        </label>
        <label className={styles.field}>
          <span className="field-label">
            {L("Artikelname oder SKU", "Article name or SKU")}
          </span>
          <Input
            name="articleQuery"
            maxLength={160}
            defaultValue={filters.articleQuery}
          />
        </label>
        <label className={styles.field}>
          <span className="field-label">{L("Status", "Status")}</span>
          <select className="input" name="status" defaultValue={filters.status}>
            <option value="">{L("Alle Status", "All statuses")}</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {orderStatusLabel(status, locale)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className="field-label">
            {L("Bestellt ab (UTC)", "Ordered from (UTC)")}
          </span>
          <Input
            type="date"
            name="issuedFrom"
            defaultValue={filters.issuedFrom}
            onChange={() => setDateError(false)}
          />
        </label>
        <label className={styles.field}>
          <span className="field-label">
            {L("Bestellt bis (UTC)", "Ordered through (UTC)")}
          </span>
          <Input
            type="date"
            name="issuedTo"
            defaultValue={filters.issuedTo}
            onChange={() => setDateError(false)}
            aria-invalid={dateError || undefined}
            aria-describedby={
              dateError ? "purchase-order-date-error" : undefined
            }
          />
        </label>
        <Button type="submit" variant="outline">
          {L("Filter anwenden", "Apply filters")}
        </Button>
      </div>
      {dateError && (
        <div id="purchase-order-date-error">
          <Alert kind="error">
            {L(
              "Das Enddatum muss am oder nach dem Startdatum liegen.",
              "The end date must be on or after the start date.",
            )}
          </Alert>
        </div>
      )}
    </form>
  );
}

export function PurchaseOrderWorkspace() {
  const { identity, project, locale } = useWorkspace();
  const purchasing = useModuleAccess("purchasing");
  const params = useSearchParams();
  const draftId = scopedId(params?.get("draft") ?? null);
  const receipts = params.get("view") === "receipts";
  const inventory = useModuleAccess("inventory");

  if (purchasing.write && draftId)
    return (
      <LinkedPurchaseOrderDraft
        key={`${identity.user.id}:${project.id}:${draftId}`}
        draftId={draftId}
      />
    );

  return purchasing.write && (!receipts || inventory.write) ? (
    <Workspace
      key={`${identity.user.id}:${project.id}:${receipts}`}
      owner={purchasing.owner}
      receipts={receipts}
    />
  ) : (
    <div className={styles.stack}>
      <PageHead
        title={receipts ? label(locale)("Wareneingang", "Goods receipts") : label(locale)("Bestellungen", "Purchase orders")}
        description=""
      >
        <Button asChild variant="outline">
          <Link
            href={`/p/${encodeURIComponent(project.id)}/purchasing/direct-fulfillment`}
          >
            {label(locale)("Dropshipping-Bestellungen", "Dropshipping orders")}
          </Link>
        </Button>
      </PageHead>
      <Alert>
        {label(locale)(
          "Du hast keinen Zugriff auf die Bestellungen dieses Projekts.",
          "You do not have access to purchase orders in this project.",
        )}
      </Alert>
    </div>
  );
}

function LinkedPurchaseOrderDraft({ draftId }: { draftId: string }) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const base = `/projects/${project.id}/purchasing`;
  const orders = `/p/${project.id}/purchasing/orders`;
  const resource = useScopedResource<output<typeof orderDraft>>(
    `${base}/order-drafts/${draftId}`,
  );
  const [pending, setPending] = useState(false);
  const draft = resource.data;
  return (
    <div className="support-page">
      <div className={styles.stack}>
        <PageHead
          title={L("Bestellentwurf", "Purchase order draft")}
          description={draft?.supplierName ?? ""}
        >
          <Button asChild size="sm" variant="outline" aria-disabled={pending}>
            <Link
              href={orders}
              onClick={(event) => {
                if (pending) event.preventDefault();
              }}
            >
              {L("Zurück zu Bestellungen", "Back to purchase orders")}
            </Link>
          </Button>
        </PageHead>
        {resource.loading && <Loading label={L("Lädt …", "Loading…")} />}
        {resource.error && (
          <Alert kind="error">{purchasingError(resource.error, locale)}</Alert>
        )}
        {draft && !resource.error && (
          <>
            <div className="table-wrap">
              <table className="table-plain-head">
                <caption className="sr-only">
                  {L("Entwurfspositionen", "Draft items")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{L("Artikel", "Article")}</th>
                    <th scope="col">{L("Menge", "Quantity")}</th>
                    <th scope="col">
                      {L("Nettostückpreis", "Net unit price")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draft.lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.articleName}</td>
                      <td>
                        {line.quantity} {line.price.unitCode}
                      </td>
                      <td>
                        {line.price.net} {line.price.currency}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PurchaseOrderOperations draftId={draftId} planningWarehouseId={draft.planningWarehouseId} onPending={setPending} />
          </>
        )}
      </div>
    </div>
  );
}

function Workspace({ owner, receipts }: { owner: boolean; receipts: boolean }) {
  const { project, identity, locale } = useWorkspace();
  const inventory = useModuleAccess("inventory");
  const L = label(locale);
  const title = receipts ? L("Wareneingang", "Goods receipts") : L("Bestellungen", "Purchase orders");
  const params = useSearchParams();
  const supplierId = scopedId(params?.get("supplierId") ?? null);
  const articleId = scopedId(params?.get("articleId") ?? null);
  const fullOrder = scopedId(params?.get("order") ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const activeId = fullOrder ?? selected;
  const status =
    statuses.find((value) => value === params?.get("status")) ?? "";
  const [filterInputs, setFilterInputs] = useState(initialFilters);
  const filters: Filters = { ...filterInputs, status };
  const [outstanding, setOutstanding] = useState<Outstanding>(receipts ? "yes" : "");
  const [page, setPage] = useState(1);
  const [section, setSection] = useState<Section>(receipts && fullOrder ? "operations" : "overview");
  const activeSection =
    !fullOrder && section === "operations" ? "overview" : section;
  const [operationsOpened, setOperationsOpened] = useState(Boolean(receipts && fullOrder));
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState<PurchaseOrder | null>(null);
  const [viewOverride, setViewOverride] = useState<TableView<Column> | null>(
    null,
  );
  const [preferenceError, setPreferenceError] = useState(false);
  const preferenceQueue = useRef(Promise.resolve());
  const listHeading = useRef<HTMLDivElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const base = `/projects/${encodeURIComponent(project.id)}/purchasing`;
  const preferencePath = `${base}/order-list-preference`;
  const preference = useScopedResource<{
    preference: TableView<Column> | null;
  }>(preferencePath);
  const view = viewOverride ?? completeView(preference.data?.preference);
  const listQuery = new URLSearchParams({
    page: String(page),
    pageSize: "10",
    sort: view.sort.id,
    direction: view.sort.direction,
  });
  for (const [key, value] of Object.entries(filters))
    if (value) listQuery.set(key, value);
  if (outstanding) listQuery.set("hasOutstanding", outstanding);
  if (supplierId) listQuery.set("supplierId", supplierId);
  if (articleId) listQuery.set("articleId", articleId);
  const list = useScopedResource<PurchaseOrderPage>(
    preference.data || preference.error ? `${base}/orders?${listQuery}` : null,
  );
  const orderPath = activeId
    ? `${base}/orders/${encodeURIComponent(activeId)}`
    : null;
  const detail = useScopedResource<PurchaseOrder>(orderPath);
  const order = detail.error
    ? null
    : updated?.id === activeId
      ? updated
      : detail.data;
  const pageCount = list.data
    ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize))
    : null;
  const sections: ReadonlyArray<{ id: Section; label: string }> = [
    { id: "overview", label: L("Übersicht", "Overview") },
    { id: "lines", label: L("Positionen", "Items") },
    { id: "operations", label: L("Buchungen", "Transactions") },
  ];
  const contexts: ReadonlyArray<{ id: Outstanding; label: string }> = [
    { id: "", label: L("Alle Bestellungen", "All purchase orders") },
    { id: "yes", label: L("Mit offener Restmenge", "Outstanding quantities") },
    {
      id: "no",
      label: L("Ohne offene Restmenge", "No outstanding quantities"),
    },
  ];

  useEffect(() => {
    if (fullOrder && order?.id) detailTitle.current?.focus();
  }, [fullOrder, order?.id]);

  useEffect(() => {
    if (!restoreFocus.current || fullOrder || list.loading || !list.data)
      return;
    restoreFocus.current = false;
    const row = selected
      ? tableRegion.current?.querySelector<HTMLButtonElement>(
          `[data-record-row-id="${CSS.escape(selected)}"]`,
        )
      : null;
    (row ?? listHeading.current)?.focus();
  }, [fullOrder, list.loading, list.data, selected]);

  useEffect(() => {
    if (pageCount !== null && page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  function changeView(next: TableView<Column>) {
    setViewOverride(next);
    setPage(1);
    preferenceQueue.current = preferenceQueue.current.then(async () => {
      try {
        await put(preferencePath, { preference: next });
        setPreferenceError(false);
      } catch {
        setPreferenceError(true);
      }
    });
  }

  function changeSection(next: Section) {
    if (next === "operations") setOperationsOpened(true);
    setSection(next);
  }

  function changeMode(id: string | null) {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set("order", id);
      if (receipts) setSection("operations");
    } else {
      url.searchParams.delete("order");
      setSelected(activeId);
      restoreFocus.current = true;
      if (section === "operations") setSection("overview");
    }
    setOperationsOpened(Boolean(receipts && id));
    window.history.pushState(null, "", url);
  }

  function clearLinkFilter(key: "supplierId" | "articleId") {
    const url = new URL(window.location.href);
    url.searchParams.delete(key);
    setPage(1);
    setSelected(null);
    window.history.pushState(null, "", url);
  }

  function refreshAfterBooking() {
    list.refresh();
    if (!orderPath) return;
    void api<PurchaseOrder>(orderPath).then(setUpdated, () => {
      setUpdated(null);
      detail.refresh();
    });
  }

  const columns: TableColumn<OrderRow, Column>[] = [
    {
      id: "number",
      label: L("Bestellnummer", "Order number"),
      primary: true,
      render: ({ number }) => number,
    },
    {
      id: "supplierName",
      label: L("Lieferant", "Supplier"),
      render: ({ supplierName }) => supplierName,
    },
    {
      id: "status",
      label: L("Status", "Status"),
      render: ({ status }) => <OrderStatus status={status} locale={locale} />,
    },
    {
      id: "issuedAt",
      label: L("Bestellt (UTC)", "Ordered (UTC)"),
      render: ({ issuedAt }) => orderDate(issuedAt, locale),
    },
    {
      id: "promisedDeliveryOn",
      label: L("Lieferzusage", "Promised delivery"),
      render: ({ promisedDeliveryOn }) => orderDate(promisedDeliveryOn, locale),
    },
    {
      id: "currency",
      label: L("Währung", "Currency"),
      render: ({ currency }) => currency,
    },
  ];
  const orderName = order
    ? `${L("Bestellung", "Order")} ${order.number}`
    : L("Bestellung", "Purchase order");
  const recordContent = detail.error ? (
    <Alert kind="error">
      {purchasingError(detail.error, locale)}{" "}
      <Button type="button" variant="outline" onClick={detail.refresh}>
        {L("Erneut versuchen", "Try again")}
      </Button>
    </Alert>
  ) : order ? (
    <>
      {activeSection === "overview" && <PurchaseOrderOverview order={order} />}
      {activeSection === "lines" && <PurchaseOrderLines order={order} />}
    </>
  ) : (
    <Loading label={L("Bestellung lädt …", "Loading purchase order…")} />
  );

  return (
    <RecordWorkspace
      navigation={
        <nav
          className={styles.context}
          aria-label={
            fullOrder
              ? L("Bestellabschnitte", "Order sections")
              : L("Bestellansichten", "Order views")
          }
        >
          {fullOrder ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => changeMode(null)}
              >
                {receipts ? L("Zurück zum Wareneingang", "Back to goods receipts") : L("Zur Bestellliste", "Back to purchase orders")}
              </Button>
              <ContextChoices
                title={L("Bestellabschnitt", "Order section")}
                choices={sections}
                value={activeSection}
                onChange={changeSection}
                disabled={busy}
              />
            </>
          ) : (
            <ContextChoices
              title={L("Bestellansicht", "Order view")}
              choices={contexts}
              value={outstanding}
              onChange={(next) => {
                setOutstanding(next);
                setPage(1);
                setSelected(null);
              }}
            />
          )}
        </nav>
      }
    >
      <div className={styles.stack}>
        {fullOrder ? (
          <>
            <h1 className={styles.fullHeading} ref={detailTitle} tabIndex={-1}>
              {orderName}
            </h1>
            {recordContent}
            {order && orderPath && operationsOpened && (
              <div hidden={activeSection !== "operations"}>
                <IssuedOrder
                  key={order.id}
                  initialOrder={order}
                  path={orderPath}
                  canReceive={inventory.write}
                  canCancel={owner}
                  canReturn={owner && inventory.write}
                  onPending={setBusy}
                  onChanged={refreshAfterBooking}
                />
              </div>
            )}
          </>
        ) : (
          <>
            <div ref={listHeading} tabIndex={-1}>
              <PageHead title={title} description="">
                <ErpPageStar />
                <Button asChild variant="outline">
                  <Link
                    href={`/p/${encodeURIComponent(project.id)}/purchasing`}
                  >
                    {L("Lieferanten", "Suppliers")}
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link
                    href={`/p/${encodeURIComponent(project.id)}/purchasing/direct-fulfillment`}
                  >
                    {L("Dropshipping-Bestellungen", "Dropshipping orders")}
                  </Link>
                </Button>
              </PageHead>
            </div>
            {(supplierId || articleId) && (
              <div className={styles.actions}>
                {supplierId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => clearLinkFilter("supplierId")}
                  >
                    {L(
                      "Lieferantenfilter entfernen",
                      "Remove linked supplier filter",
                    )}
                  </Button>
                )}
                {articleId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => clearLinkFilter("articleId")}
                  >
                    {L(
                      "Artikelfilter entfernen",
                      "Remove linked article filter",
                    )}
                  </Button>
                )}
              </div>
            )}
            <OrderFilters
              key={status}
              locale={locale}
              filters={filters}
              onApply={({ status, ...next }) => {
                const url = new URL(window.location.href);
                if (status) url.searchParams.set("status", status);
                else url.searchParams.delete("status");
                window.history.replaceState(null, "", url);
                setFilterInputs(next);
                setPage(1);
                setSelected(null);
              }}
            />
            {preferenceError && (
              <Alert kind="error">
                {L(
                  "Die Listenansicht konnte nicht gespeichert werden.",
                  "The list view could not be saved.",
                )}
              </Alert>
            )}
            {preference.error && (
              <Alert kind="error">
                {L(
                  "Die gespeicherte Listenansicht ist nicht verfügbar.",
                  "The saved list view is unavailable.",
                )}
              </Alert>
            )}
            {list.error && (
              <Alert kind="error">
                {purchasingError(list.error, locale)}{" "}
                <Button type="button" variant="outline" onClick={list.refresh}>
                  {L("Erneut versuchen", "Try again")}
                </Button>
              </Alert>
            )}
            <div ref={tableRegion}>
              <ConfigurableTable
                label={title}
                rows={list.data?.items ?? []}
                columns={columns}
                view={view}
                defaults={defaultView}
                onViewChange={changeView}
                rowId={(row) => row.id}
                rowLabel={(row) => `${L("Bestellung", "Order")} ${row.number}`}
                selectedId={selected}
                onSelect={(row) => {
                  setSelected(row.id);
                  setSection("overview");
                }}
                loading={preference.loading || list.loading}
                locale={locale}
                scrollKey={`${identity.user.id}:${project.id}:purchase-orders`}
                empty={
                  list.error ? null : (
                    <Empty
                      title={L("Keine Bestellungen", "No purchase orders")}
                    />
                  )
                }
              />
            </div>
            {pageCount != null && pageCount > 1 && (
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {L("Zurück", "Previous")}
                </Button>
                <span aria-live="polite">
                  {page} / {pageCount}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page >= pageCount}
                  onClick={() => setPage(page + 1)}
                >
                  {L("Weiter", "Next")}
                </Button>
              </div>
            )}
            {selected && (
              <ResizableRecordPane
                title={orderName}
                label={L("Höhe der Schnellansicht", "Quick view height")}
              >
                {order && (
                  <div className={styles.actions}>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => changeMode(selected)}
                    >
                      {receipts ? L("Wareneingang öffnen", "Open goods receipt") : L("Vollansicht öffnen", "Open full view")}
                    </Button>
                  </div>
                )}
                {order &&
                  list.data &&
                  !list.data.items.some((row) => row.id === selected) && (
                    <Alert>
                      {L(
                        "Die Auswahl liegt außerhalb der aktuellen Listenseite.",
                        "The selection is outside the current list page.",
                      )}
                    </Alert>
                  )}
                <RecordTabs
                  tabs={sections.slice(0, 2)}
                  active={activeSection}
                  onChange={changeSection}
                  label={L("Bestelldetails", "Order details")}
                >
                  {recordContent}
                </RecordTabs>
              </ResizableRecordPane>
            )}
          </>
        )}
      </div>
    </RecordWorkspace>
  );
}
