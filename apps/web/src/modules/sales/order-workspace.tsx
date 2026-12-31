"use client";

import { ChevronLeft, ChevronRight, Plus, Search, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
  type StudioTableModel,
} from "@/platform/studio/table-runtime";
import { studioVisibleColumns } from "@/platform/studio/table-columns";
import { AppLink } from "@/platform/ui/app-link";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import { PageHead } from "@/platform/ui/collection";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useModuleAccess } from "@/platform/ui/module-access";
import { SalesQuickWorkspace } from "./quick-workspace";
import { SALES_DELIVERY_BATCH_LIMIT } from "../../../../../packages/schemas/src/sales-delivery-batch";
import { salesOrderQuickStudioView } from "../../../../../packages/studio/src/sales-order-record";
import { OrderIndicator, OrderNet, Fulfillment } from "./order-indicators";
import { OrderRecordContent } from "./order-record";
import { orderListReference } from "./order-reference";
import {
  DeliveryAssistantAction,
  DeliveryBookingResult,
  type DeliveryReceipt,
} from "./delivery-assistant";
import { DeliveryBatchAction } from "./delivery-batch";
import { OrderBatchActions } from "./order-batch-actions";
import { WorkflowStartAction } from "./erp-workflows/start";
import { ConsolidatedDeliveryAction } from "./consolidated-delivery";
import { salesOrderDraftParams } from "../../../../../packages/schemas/src/sales-order-draft";
import { OrderDraftRoute } from "./order-draft";
import { SalesOrderReviewQueue } from "./order-review-queue";
import { orderReviewId } from "../../../../../packages/schemas/src/sales-order-review";
import { SalesWorkTabs, useWorkDraft } from "./work-tabs";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  salesOrderSorts,
  salesOrderStatuses,
  salesOrderWorkGroups,
  type SalesOrderList,
  type SalesOrderListItem,
  type SalesOrderSort,
  type SalesOrderStatus,
  type SalesOrderWorkGroup,
} from "../../../../../packages/schemas/src/sales-order-list";
import {
  salesOrderListColumns,
  salesOrderListTable,
} from "../../../../../packages/studio/src/sales-order-list";
import {
  studioTableFilterValues,
  type StudioTableFilterState,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { useFinanceAccess } from "./access";
import {
  financePath,
  orderDraftHref,
  salesOrdersResume,
  salesOrdersVisit,
} from "./api";
import styles from "./order-workspace.module.css";

type OrderColumn = (typeof salesOrderListColumns)[number];
type Column = OrderColumn | "selection";
type Status = SalesOrderStatus | "all";
type WorkGroup = SalesOrderWorkGroup | "all";
type OrderSort = { id: SalesOrderSort; direction: "asc" | "desc" };

type ListContext = {
  q: string;
  status: Status;
  workGroup: WorkGroup;
  page: number;
  pageSize: number;
};

type OrderVisit = {
  key: string;
  scope: string;
  layoutKey: string;
  context: ListContext;
  sort: OrderSort;
  orderId?: string;
  scroll: { x: number; y: number; masterTop: number };
  focusNumber?: boolean;
};

const visits = new Map<string, OrderVisit>();
const defaultLayout = salesOrderListTable.standardLayout;
const orderColumns = new Set<string>(salesOrderListColumns);
const sorts = new Set<string>(salesOrderSorts);
const statuses = ["all", ...salesOrderStatuses] as const;
const workGroups = ["all", ...salesOrderWorkGroups] as const;
const pageSizes = [10, salesOrderListTable.pagination.pageSize, 50, 100];
const selectableColumn = { id: "selection", width: 62, visible: true } as const;
const emptySelection: readonly string[] = [];
const selectionLimitId = "sales-order-selection-limit";

const isSort = (value: string): value is SalesOrderSort => sorts.has(value);
const isOrderColumn = (value: string): value is OrderColumn =>
  orderColumns.has(value);
const toStatus = (value: unknown): Status =>
  statuses.find((status) => status === value) ?? "all";
const toWorkGroup = (value: unknown): WorkGroup =>
  workGroups.find((group) => group === value) ?? "all";

const workGroupNames = {
  all: { de: "Alle Auftragsgruppen", en: "All work groups" },
  clarification: { de: "Klärung nötig", en: "Needs clarification" },
  missing_stock: { de: "Ware fehlt", en: "Missing stock" },
  deliverable: { de: "Lieferfähig", en: "Deliverable" },
  awaiting_delivery: { de: "Lieferung ausstehend", en: "Awaiting delivery" },
  partially_delivered: { de: "Teilgeliefert", en: "Partially delivered" },
  awaiting_invoice: { de: "Rechnung ausstehend", en: "Awaiting invoice" },
} satisfies Record<WorkGroup, { de: string; en: string }>;

const groupHints = {
  clarification: {
    de: "Entwürfe und offene Aufträge mit fehlender Freigabe, Fehlbestand, Prüfbedarf oder überfälligem Termin.",
    en: "Drafts and open orders with a missing release, stock shortage, required review or overdue date.",
  },
  missing_stock: {
    de: "Der freie Bestand reicht für mindestens eine offene Position dieses Auftrags nicht aus.",
    en: "Free stock cannot cover at least one outstanding item on this order.",
  },
  deliverable: {
    de: "Reservierungen und freier Bestand decken den offenen Warenbedarf dieses Auftrags ohne bekannten Prüfvorbehalt. Die Versandfreigabe wird separat geprüft.",
    en: "Reservations and free stock cover each order’s remaining goods with no known review holds. Dispatch requires a separate check.",
  },
  partially_delivered: {
    de: "Mindestens ein Lieferschein liegt vor und es steht noch Ware aus.",
    en: "At least one delivery is recorded and goods are still outstanding.",
  },
};

const statusNames = {
  all: { de: "Alle Aufträge", en: "All orders" },
  draft: { de: "Entwurf", en: "Draft" },
  open: { de: "Offen", en: "Open" },
  closed: { de: "Geschlossen", en: "Closed" },
  offer_accepted: { de: "Angebot angenommen", en: "Offer accepted" },
  released: { de: "Freigegeben", en: "Released" },
  not_released: { de: "Nicht freigegeben", en: "Not released" },
  unavailable: { de: "Nicht verfügbar", en: "Unavailable" },
  not_delivered: { de: "Nicht geliefert", en: "Not delivered" },
  partially_delivered: { de: "Teilgeliefert", en: "Partially delivered" },
  delivered: { de: "Geliefert", en: "Delivered" },
  not_issued: { de: "Nicht ausgestellt", en: "Not issued" },
  partially_issued: { de: "Teilweise ausgestellt", en: "Partially issued" },
  issued: { de: "Ausgestellt", en: "Issued" },
  not_invoiced: { de: "Ohne Rechnung", en: "No invoice" },
  not_posted: { de: "Übergabe offen", en: "Handoff pending" },
  not_required: { de: "Kein Zahlbetrag", en: "No payment due" },
  partially_paid: { de: "Teilweise ausgeglichen", en: "Partly settled" },
  settled: { de: "Ausgeglichen", en: "Settled" },
} satisfies Record<
  | SalesOrderListItem[
      "releaseStatus" | "deliveryStatus" | "invoiceStatus" | "paymentStatus"]
  | Status,
  { de: string; en: string }
>;

type OrderStage = Exclude<keyof typeof statusNames, "all">;

function stageTone(value: OrderStage) {
  switch (value) {
    case "delivered":
    case "settled":
      return "success";
    case "partially_delivered":
    case "partially_issued":
    case "partially_paid":
    case "not_posted":
      return "warning";
    case "offer_accepted":
    case "released":
    case "issued":
      return "blue";
    default:
      return "neutral";
  }
}

function configuredSort(layout: StudioTableLayout): OrderSort {
  const preferred = layout.sorting[0] ?? defaultLayout.sorting[0]!;
  return {
    id: isSort(preferred.id) ? preferred.id : "createdAt",
    direction: preferred.direction,
  };
}

function contextFromLayout(layout: StudioTableLayout): ListContext {
  const filters = studioTableFilterValues(layout);
  return {
    q: typeof filters.q === "string" ? filters.q.trim() : "",
    status: toStatus(filters.orderStatus),
    workGroup: toWorkGroup(filters.workGroup),
    page: 1,
    pageSize: salesOrderListTable.pagination.pageSize,
  };
}

function layoutWithWorkingFilters(
  layout: StudioTableLayout,
  definition: NonNullable<StudioTableModel["definition"]>,
  context: ListContext,
): StudioTableLayout["filters"] {
  const query = context.q.trim();
  const values = new Map<string, StudioTableFilterState["value"]>([
    ["q", query ? { operator: "contains", value: query } : undefined],
    [
      "orderStatus",
      context.status === "all"
        ? undefined
        : { operator: "equals", value: context.status },
    ],
    [
      "workGroup",
      context.workGroup === "all"
        ? undefined
        : { operator: "equals", value: context.workGroup },
    ],
  ]);
  const filters = layout.filters.map((filter) =>
    values.has(filter.id)
      ? { ...filter, value: values.get(filter.id) }
      : filter,
  );
  // A publication can predate an eligible filter. Add it only when the user
  // explicitly saves a value for it.
  for (const { id, standardVisible } of definition.filters) {
    const value = values.get(id);
    if (value && !filters.some((filter) => filter.id === id))
      filters.push({ id, visible: standardVisible, value });
  }
  return filters;
}

function OrderFacet<Id extends string>({
  label,
  mobileLabel = label,
  heading = label,
  moreLabel,
  value,
  items,
  onChange,
}: {
  label: string;
  mobileLabel?: string;
  heading?: string;
  moreLabel?: string;
  value: Id;
  items: ReadonlyArray<{
    id: Id;
    label: string;
    count?: string;
    mobileText?: string;
    secondary?: boolean;
    disabled?: boolean;
  }>;
  onChange: (value: Id) => void;
}) {
  const secondary = items.filter((item) => item.secondary);
  function select(id: string) {
    const item = items.find((item) => item.id === id);
    if (item && !item.disabled) onChange(item.id);
  }

  return (
    <div className={styles.facets}>
      <div className={styles.desktopFacets} role="group" aria-label={label}>
        <span className={styles.facetHeading} aria-hidden="true">{heading}</span>
        {items
          .filter((item) => !item.secondary)
          .map(({ id, label, count, disabled }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={value === id ? "outline" : "ghost"}
              disabled={disabled}
              aria-pressed={value === id}
              onClick={() => onChange(id)}
            >
              {label}
              {count !== undefined && (
                <>
                  {" "}
                  <span>{count}</span>
                </>
              )}
            </Button>
          ))}
        {moreLabel && secondary.length > 0 && (
          <Select
            density="compact"
            className={styles.moreFacets}
            aria-label={moreLabel}
            value={secondary.some(({ id }) => id === value) ? value : ""}
            onChange={(event) => select(event.currentTarget.value)}
          >
            <option value="" disabled>
              {moreLabel}
            </option>
            {secondary.map(({ id, label, count, disabled }) => (
              <option key={id} value={id} disabled={disabled}>
                {label}
                {count === undefined ? "" : ` (${count})`}
              </option>
            ))}
          </Select>
        )}
      </div>
      <label className={styles.mobileFacets}>
        {mobileLabel}
        <Select
          density="compact"
          value={value}
          onChange={(event) => select(event.currentTarget.value)}
        >
          {items.map(({ id, label, mobileText, count, disabled }) => (
            <option key={id} value={id} disabled={disabled}>
              {mobileText ?? label}
              {count === undefined ? "" : ` (${count})`}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}

function OrderPage({
  children,
  create,
}: {
  children: React.ReactNode;
  create?: () => string;
}) {
  const { locale } = useWorkspace();
  const { hrefOf, features } = useShell();
  const router = useRouter();
  const view = useSearchParams().get("view");
  const pickLists = view === "pick-lists";
  const review = view === "review";
  const title = pickLists
    ? locale === "de" ? "Picklisten" : "Pick lists"
    : review ? locale === "de" ? "Zur Prüfung" : "Needs review"
    : locale === "de" ? "Aufträge" : "Orders";
  return (
    <div className={styles.workspace}>
      <PageHead title={title} description="">
        <ErpPageStar />
        {features?.salesOrderReview === true && !pickLists && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={review ? hrefOf("sales-orders") : `${hrefOf("sales-orders")}?view=review`}
              prefetch={false}
            >
              {review
                ? locale === "de" ? "Alle Aufträge" : "All orders"
                : locale === "de" ? "Zur Prüfung" : "Needs review"}
            </AppLink>
          </Button>
        )}
        {create && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={orderDraftHref(
                hrefOf("sales-record"),
                "create",
                undefined,
                true,
                undefined,
                true,
              )}
              onNavigate={(event) => {
                event.preventDefault();
                const visit = create();
                router.push(
                  orderDraftHref(
                    hrefOf("sales-record"),
                    "create",
                    undefined,
                    true,
                    crypto.randomUUID(),
                    true,
                    visit,
                  ),
                );
              }}
              prefetch={false}
              data-new-direct-sale=""
            >
              {locale === "de" ? "Neuer Direktverkauf" : "New direct sale"}
            </AppLink>
          </Button>
        )}
        {create && (
          <Button asChild size="sm">
            <AppLink
              href={orderDraftHref(hrefOf("sales-record"), "create")}
              onNavigate={(event) => {
                event.preventDefault();
                const visit = create();
                router.push(
                  orderDraftHref(
                    hrefOf("sales-record"),
                    "create",
                    undefined,
                    true,
                    crypto.randomUUID(),
                    false,
                    visit,
                  ),
                );
              }}
              prefetch={false}
              className={styles.newOrder}
              data-new-order=""
            >
              <Plus aria-hidden="true" size={16} />
              {locale === "de" ? "Neuer Auftrag" : "New order"}
            </AppLink>
          </Button>
        )}
      </PageHead>
      {children}
    </div>
  );
}

export function SalesOrdersView() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const sales = modules.find(({ id }) => id === "sales");
  const params = useSearchParams();
  const view = params.get("view");
  const pickLists = view === "pick-lists";
  const review = view === "review";
  const inventory = useModuleAccess("inventory");
  if (
    !sales ||
    !moduleUsable(sales) ||
    !accessReaches(sales.access, "editor") ||
    (pickLists && !inventory.write) ||
    (review && features?.salesOrderReview !== true)
  ) {
    return (
      <OrderPage>
        <Alert>
          {locale === "de"
            ? "Die Auftragsliste ist für dich nicht verfügbar."
            : "The order list is unavailable to you."}
        </Alert>
      </OrderPage>
    );
  }
  const scope = [project.workspaceId, project.id, identity.user.id].join(":");
  if (review) {
    return (
      <OrderPage>
        <SalesOrderReviewQueue key={scope} selected={orderReviewId.safeParse(params.get("review")).data} />
      </OrderPage>
    );
  }
  const projectionScope = modules
    .filter(({ id }) => id === "inventory" || id === "logistics")
    .map((m) => [m.id, moduleUsable(m), m.access].join(":"))
    .join("|");
  const finance = modules.find(({ id }) => id === "finance");
  const financeRead = Boolean(
    finance && moduleUsable(finance) && accessReaches(finance.access, "editor"),
  );
  return (
    <ScopedOrders
      key={`${scope}:${sales.access}:${financeRead}:${projectionScope}:${pickLists}`}
      scope={scope}
      financeRead={financeRead}
    />
  );
}

function ScopedOrders({
  scope,
  financeRead,
}: {
  scope: string;
  financeRead: boolean;
}) {
  const { project, locale } = useWorkspace();
  const { features } = useShell();
  const studioEnabled = features?.studioSalesWorkspaces === true;
  const model = useStudioTable(
    project.id,
    salesOrderListTable.id,
    studioEnabled,
  );
  const studioLayout =
    studioEnabled && model.definition ? model.layout : undefined;
  const layoutKey = studioLayout ? model.resetQueryKey : "native";
  if (!model.ready) {
    return (
      <OrderPage>
        <Loading
          label={
            locale === "de" ? "Aufträge werden geladen …" : "Loading orders…"
          }
        />
      </OrderPage>
    );
  }
  return (
    <OrderWorklist
      key={layoutKey}
      scope={scope}
      financeRead={financeRead}
      layoutKey={layoutKey}
      studio={studioLayout ? model : undefined}
      layout={studioLayout ?? defaultLayout}
    />
  );
}

function OrderWorklist({
  scope,
  financeRead,
  layoutKey,
  studio,
  layout,
}: {
  scope: string;
  financeRead: boolean;
  layoutKey: string;
  studio?: StudioTableModel;
  layout: StudioTableLayout;
}) {
  const { identity, locale, project, revision, refresh } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const { write } = useFinanceAccess();
  const params = useSearchParams();
  const pickLists = params.get("view") === "pick-lists";
  const [deliveryReceipt, setDeliveryReceipt] = useState<DeliveryReceipt>();
  const [quickEditId, setQuickEditId] = useState<string | null>(() => {
    const id = salesOrderDraftParams.safeParse({
      id: params.get("quickDraft")?.toLowerCase(),
    });
    return id.success ? id.data.id : null;
  });
  const [visit] = useState(() => {
    if (params.get(salesOrdersResume) !== "1") return;
    const key = params.get(salesOrdersVisit);
    const origin = key
      ? visits.get(key)
      : [...visits.values()].findLast((candidate) => candidate.scope === scope);
    if (origin?.scope === scope) return origin;
  });
  const restored = visit?.layoutKey === layoutKey ? visit : undefined;
  const [context, setContext] = useState<ListContext>(
    () => restored?.context ?? {
      ...contextFromLayout(layout),
      ...(pickLists && { status: "open", workGroup: "awaiting_delivery" }),
    },
  );
  const [draftQuery, setDraftQuery] = useState(context.q);
  // Sort belongs to the central layout when it can be saved there. The native
  // fallback keeps the current sort only in this navigation context.
  const [localSort, setLocalSort] = useState(restored?.sort);
  const canSort = studio?.profile?.policy.tableSorting !== false;
  const sort =
    (canSort && !studio?.canSavePreferences && localSort) ||
    configuredSort(layout);
  const [selectedId, setSelectedId] = useState<string | null>(
    quickEditId ?? restored?.orderId ?? null,
  );
  const [marked, setMarked] = useWorkDraft(
    `order-list:${scope}`,
    "selection",
    emptySelection,
  );
  const [missing, setMissing] = useState(false);
  const tableRegion = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const masterRef = useRef<HTMLDivElement>(null);
  const returning = useRef(Boolean(visit));
  const quickCloseFocus = useRef<Pick<OrderVisit, "orderId" | "scroll"> | null>(
    null,
  );
  const [previousSort, setPreviousSort] = useState(sort);
  if (
    sort.id !== previousSort.id ||
    sort.direction !== previousSort.direction
  ) {
    setPreviousSort(sort);
    setContext((previous) => ({ ...previous, page: 1 }));
    if (!quickEditId) setSelectedId(null);
    setMissing(false);
  }

  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Aufträge", "Orders");
  const orderHref = hrefOf("sales-orders") + (pickLists ? "?view=pick-lists&erpView=pick-lists" : "");
  const pathname = `${financePath(project.id)}/sales/orders`;
  const search = new URLSearchParams({
    sort: sort.id,
    direction: sort.direction,
    page: String(context.page),
    pageSize: String(context.pageSize),
  });
  if (context.q) search.set("q", context.q);
  if (context.status !== "all") search.set("orderStatus", context.status);
  if (context.workGroup !== "all") search.set("workGroup", context.workGroup);
  const path = `${pathname}?${search}`;
  // A workspace refresh can represent changed permissions. Do not retain any
  // rows from the preceding scope or access state while rechecking the list.
  const resource = useResource<SalesOrderList>(path);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    resource.refresh();
  }, [revision, resource.refresh]);
  const list =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const unavailableGroup = Boolean(
    list &&
    context.workGroup !== "all" &&
    list.groupCounts[context.workGroup] === null,
  );
  const hint =
    context.workGroup !== "all" && context.workGroup in groupHints
      ? groupHints[context.workGroup as keyof typeof groupHints][locale]
      : undefined;
  const lastPage = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;
  const pageOutOfRange = Boolean(list && context.page > lastPage);
  const pending = !error && (!list || pageOutOfRange);

  useEffect(() => {
    if (!pageOutOfRange) return;
    setContext((previous) => ({ ...previous, page: lastPage }));
    setSelectedId(null);
  }, [pageOutOfRange, lastPage]);

  useEffect(() => {
    if (!returning.current || (!list && !error) || pageOutOfRange) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      const url = new URL(window.location.href);
      if (visit && !url.searchParams.has(salesOrdersVisit))
        visits.delete(visit.key);
      url.searchParams.delete(salesOrdersResume);
      url.searchParams.delete(salesOrdersVisit);
      window.history.replaceState(null, "", url);
      if (restored) {
        window.scrollTo(restored.scroll.x, restored.scroll.y);
        masterRef.current?.scrollTo(0, restored.scroll.masterTop);
      }
      const button = restored?.orderId
        ? tableRegion.current?.querySelector<HTMLButtonElement>(
            `button[data-record-row-id="${CSS.escape(restored.orderId)}"]`,
          )
        : null;
      if (button) {
        const opener = restored?.focusNumber
          ? button
              .closest("tr")
              ?.querySelector<HTMLAnchorElement>("[data-order-number-link]")
          : null;
        (opener ?? button).focus({ preventScroll: true });
      } else if (restored && !restored.orderId) {
        document
          .querySelector<HTMLElement>("[data-new-order]")
          ?.focus({ preventScroll: true });
      } else {
        setMissing(true);
        tableRegion.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [list, error, pageOutOfRange, restored, visit]);

  useEffect(() => {
    if (!quickCloseFocus.current || (!list && !error) || pageOutOfRange) return;
    const frame = requestAnimationFrame(() => {
      const target = quickCloseFocus.current;
      if (!target) return;
      quickCloseFocus.current = null;
      window.scrollTo(target.scroll.x, target.scroll.y);
      masterRef.current?.scrollTo(0, target.scroll.masterTop);
      const button =
        target.orderId &&
        tableRegion.current?.querySelector<HTMLButtonElement>(
          `button[data-record-row-id="${CSS.escape(target.orderId)}"]`,
        );
      (button || tableRegion.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [list, error, pageOutOfRange]);

  const items = !pending && list ? list.items : [];
  const active = items.find(({ id }) => id === selectedId);
  // Marking is independent of the record shown in the quick pane.
  const canPrepareDelivery = (row: SalesOrderListItem) =>
    write &&
    !row.serviceOnly &&
    !row.immediateSale &&
    row.orderStatus === "open" &&
    row.deliveryStatus !== "delivered";
  const deliveryExcludedIds = new Set(
    items.filter((row) => !canPrepareDelivery(row)).map(({ id }) => id),
  );
  const batchMarked = marked;
  const selectedOrders = batchMarked.map((id) => {
    const row = items.find((item) => item.id === id);
    return { id, label: row && orderListReference(row) };
  });
  const deliveryMarked = marked.filter((id) => !deliveryExcludedIds.has(id));
  const deliveryTarget =
    batchMarked.length === 0
      ? active
      : batchMarked.length === 1
        ? items.find((row) => row.id === batchMarked[0])
        : undefined;
  const atSelectionLimit = batchMarked.length >= SALES_DELIVERY_BATCH_LIMIT;
  const noSelectableRows = !write;
  // Completed deliveries can still need reconciliation from batch history.
  const showBatchHistory =
    write &&
    (batchMarked.length > 0 ||
      !items.length ||
      items.some((row) => !row.serviceOnly && !row.immediateSale));
  const visibleMarkedCount = items.filter(({ id }) =>
    batchMarked.includes(id),
  ).length;
  const outsideViewCount =
    pending || error ? 0 : batchMarked.length - visibleMarkedCount;

  function applyQuery(changes: Partial<ListContext>) {
    setContext((previous) => ({ ...previous, page: 1, ...changes }));
    if (changes.q !== undefined) setDraftQuery(changes.q);
    setSelectedId(null);
    setQuickEditId(null);
    setMissing(false);
  }

  function changeQuery(changes: Partial<ListContext>) {
    requestRecordNavigation(() => applyQuery(changes), "in-place");
  }

  function clearFilters() {
    requestRecordNavigation(() => {
      applyQuery({ q: "", status: "all", workGroup: "all" });
      const search = searchInput.current;
      if (search?.getClientRects().length) search.focus();
      else tableRegion.current?.focus();
    }, "in-place");
  }

  function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = draftQuery.trim();
    if (q !== context.q) changeQuery({ q });
  }

  function changeStatus(value: Status) {
    if (value !== context.status) changeQuery({ status: value });
  }

  function changeSort(next: TableView<Column>) {
    const { id, direction } = next.sort;
    if (
      !canSort ||
      !isSort(id) ||
      (id === sort.id && direction === sort.direction)
    )
      return;
    requestRecordNavigation(() => {
      if (studio?.canSavePreferences)
        void studio.setSort([{ id, direction }]).catch(() => undefined);
      else setLocalSort({ id, direction });
    }, "in-place");
  }

  const canResetPersonalTable = Boolean(
    studio?.canSavePreferences &&
    studio.standardLayout &&
    !studio.preferences.activeId &&
    studio.preferences.quick,
  );

  function resetPersonalTable() {
    if (!studio?.standardLayout || !canResetPersonalTable) return;
    const standard = studio.standardLayout;
    const policy = studio.profile?.policy;
    // Under a restricted policy the store merges the permitted dimensions
    // and retains any older personal settings currently locked by the profile.
    const restricted = Boolean(
      policy &&
      (!policy.tableColumns ||
        !policy.tableOrder ||
        !policy.tableWidths ||
        !policy.tablePinning ||
        !policy.tableFilters ||
        !policy.tableSorting ||
        policy.lockedNodeIds.length),
    );
    requestRecordNavigation(() => {
      void studio
        .savePreferences({
          ...studio.preferences,
          quick: restricted ? standard : null,
        })
        .then(
          () => applyQuery(contextFromLayout(standard)),
          () => undefined,
        );
    }, "in-place");
  }

  function rememberOpen(orderId?: string, focusNumber = false) {
    const key = crypto.randomUUID();
    if (visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(key, {
      key,
      scope,
      layoutKey,
      context,
      sort,
      orderId,
      focusNumber,
      scroll: {
        x: window.scrollX,
        y: window.scrollY,
        masterTop: masterRef.current?.scrollTop ?? 0,
      },
    });
    const url = new URL(window.location.href);
    url.searchParams.set(salesOrdersResume, "1");
    url.searchParams.set(salesOrdersVisit, key);
    window.history.replaceState(null, "", url);
    return key;
  }

  function fullOrderHref(id: string, visitKey?: string) {
    return `${hrefOf("sales-record")}?${new URLSearchParams({
      kind: "order",
      id,
      ...(pickLists && { view: "pick-lists", erpView: "pick-lists" }),
      [salesOrdersResume]: "1",
      ...(visitKey && { [salesOrdersVisit]: visitKey }),
    })}`;
  }

  function openFullOrder(id: string, focusNumber = false) {
    router.push(fullOrderHref(id, rememberOpen(id, focusNumber)));
  }

  function closeQuick(id?: string) {
    const rowId = id ?? quickEditId;
    quickCloseFocus.current = {
      orderId: rowId ?? undefined,
      scroll: {
        x: window.scrollX,
        y: window.scrollY,
        masterTop: masterRef.current?.scrollTop ?? 0,
      },
    };
    setQuickEditId(null);
    setSelectedId(rowId);
    const url = new URL(window.location.href);
    url.searchParams.delete("quickDraft");
    url.searchParams.delete(salesOrdersResume);
    url.searchParams.delete(salesOrdersVisit);
    window.history.replaceState(null, "", url);
    resource.refresh();
  }

  const number = new Intl.NumberFormat(locale);
  const counts = pending || error ? undefined : list?.counts;
  const groupCounts = pending || error ? undefined : list?.groupCounts;
  const facet = (
    <OrderFacet
      key="orderStatus"
      label={L("Auftragsstatus", "Order status")}
      value={context.status}
      items={statuses.map((status) => ({
        id: status,
        label: statusNames[status][locale],
        count:
          typeof counts?.[status] === "number"
            ? number.format(counts[status])
            : undefined,
      }))}
      onChange={changeStatus}
    />
  );
  const groupFacet = (
    <OrderFacet
      key="workGroup"
      label={L("Auftragsgruppen", "Order work groups")}
      mobileLabel={L("Auftragsgruppe", "Order work group")}
      heading={L("Auftragsgruppe", "Work group")}
      moreLabel={L("Weitere Gruppen", "More work groups")}
      value={context.workGroup}
      items={workGroups.map((group) => {
        const count = group === "all" ? undefined : groupCounts?.[group];
        return {
          id: group,
          label: workGroupNames[group][locale],
          mobileText:
            group === "all" ? L("Alle Gruppen", "All groups") : undefined,
          disabled: count === null,
          secondary:
            group !== "all" && group !== "deliverable" && group !== "missing_stock",
          count:
            count === null
              ? L("N/V", "N/A")
              : count === undefined
                ? undefined
                : number.format(count),
        };
      })}
      onChange={(workGroup) => {
        if (workGroup !== context.workGroup) changeQuery({ workGroup });
      }}
    />
  );

  const definition = studio?.definition ?? salesOrderListTable;
  const workingLayout = studio
    ? {
        ...layout,
        sorting: canSort ? [sort] : layout.sorting,
        filters:
          studio.profile?.policy.tableFilters === false
            ? layout.filters
            : layoutWithWorkingFilters(layout, definition, context),
      }
    : undefined;
  const metadata = definition.columns.filter(
    ({ id }) => id !== "paymentStatus" || financeRead,
  );
  const allowedColumnIds = new Set(metadata.map(({ id }) => id));
  const visibleColumns = studioVisibleColumns(layout).filter(({ id }) =>
    allowedColumnIds.has(id),
  );
  const optionsById = new Map(
    visibleColumns.map((column) => [column.id, column]),
  );
  const sortColumns = canSort
    ? definition.sorts.map(({ id }) => id).filter(isSort)
    : [];
  const settings = visibleColumns.flatMap((column) =>
    isOrderColumn(column.id) ? [{ ...column, id: column.id }] : [],
  );
  const view: TableView<Column> = {
    columns: noSelectableRows ? settings : [selectableColumn, ...settings],
    sort,
  };

  function cell(row: SalesOrderListItem, id: OrderColumn) {
    switch (id) {
      case "orderNumber":
      case "customerName": {
        const text =
          id === "orderNumber"
            ? orderListReference(row)
            : (row.customerName ?? "—");
        if (optionsById.get(id)?.format === "wrap") return text;
        return (
          <span className={styles.truncate} title={text}>
            {text}
          </span>
        );
      }
      case "orderValue":
        return <OrderNet value={row.orderValue} locale={locale} />;
      case "fulfillment":
        return <Fulfillment value={row.fulfillment} locale={locale} />;
      case "availability": {
        const lifecycle = row.reservationLifecycle;
        return (
          <span className="grid gap-ods-4">
            <OrderIndicator value={row.availability} locale={locale} />
            {lifecycle?.protected && <small>{L("Reservierung geschützt", "Reservation protected")}</small>}
            {lifecycle?.expired && <small>{L("Reservierung abgelaufen", "Reservation expired")}</small>}
            {lifecycle?.nextExpiry && <small><time dateTime={lifecycle.nextExpiry}>
              {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: project.timezone }).format(new Date(lifecycle.nextExpiry))}
            </time></small>}
          </span>
        );
      }
      case "source":
      case "clarification":
      case "shippingStatus":
        return <OrderIndicator value={row[id]} locale={locale} />;
      case "deliveryDate":
      case "createdAt": {
        const date = row[id];
        if (!date)
          return (
            <span className={styles.secondary}>
              {L("Ohne Termin", "No date")}
            </span>
          );
        const format = optionsById.get(id)?.format;
        const dateStyle = format === "long" ? format : "short";
        return (
          <time dateTime={date}>
            {new Intl.DateTimeFormat(locale, {
              dateStyle,
              timeZone: id === "deliveryDate" ? "UTC" : project.timezone,
            }).format(new Date(date))}
          </time>
        );
      }
      default: {
        const status = row[id];
        return (
          <Badge tone={stageTone(status)}>{statusNames[status][locale]}</Badge>
        );
      }
    }
  }

  const columns: TableColumn<SalesOrderListItem, Column>[] = [
    {
      id: "selection",
      label: L("Auswahl", "Select"),
      render: (row) =>
        !write ? null : (
          <label
            className={styles.rowCheck}
            onClick={(event) => event.stopPropagation()}
          >
            <input
              type="checkbox"
              aria-label={L(
                `Auftrag ${orderListReference(row)} auswählen`,
                `Select order ${orderListReference(row)}`,
              )}
              checked={batchMarked.includes(row.id)}
              disabled={atSelectionLimit && !batchMarked.includes(row.id)}
              aria-describedby={atSelectionLimit ? selectionLimitId : undefined}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setMarked((previous) => {
                  const eligible = previous;
                  if (!checked) return eligible.filter((id) => id !== row.id);
                  if (
                    eligible.length >= SALES_DELIVERY_BATCH_LIMIT ||
                    eligible.includes(row.id)
                  )
                    return eligible;
                  return [...eligible, row.id];
                });
              }}
            />
          </label>
        ),
    },
    ...metadata.flatMap(({ id, label }) =>
      isOrderColumn(id)
        ? [
            {
              id,
              label: label[locale],
              primary: id === "orderNumber",
              render: (row: SalesOrderListItem) => cell(row, id),
              ...(id === "orderNumber" && {
                renderPrimary: (
                  row: SalesOrderListItem,
                  value: React.ReactNode,
                  select: React.ReactNode,
                ) => (
                  <div className={styles.orderNumberActions}>
                    <AppLink
                      href={fullOrderHref(row.id)}
                      prefetch={false}
                      data-order-number-link=""
                      className={styles.orderNumberLink}
                      aria-label={orderListReference(row)}
                      onClick={(event) => event.stopPropagation()}
                      onNavigate={(event) => {
                        event.preventDefault();
                        openFullOrder(row.id, true);
                      }}
                    >
                      {value}
                    </AppLink>
                    {select}
                  </div>
                ),
              }),
            },
          ]
        : [],
    ),
  ];

  const openFull = active && !quickEditId && (
    <Button asChild size="sm" variant="outline">
      <AppLink
        href={fullOrderHref(active.id)}
        className={styles.openOrder}
        prefetch={false}
        onNavigate={(event) => {
          event.preventDefault();
          openFullOrder(active.id);
        }}
      >
        {L("Auftrag öffnen", "Open order")}
      </AppLink>
    </Button>
  );

  const tableAndPager = (
    <>
      <div
        ref={tableRegion}
        data-testid="sales-orders-table"
        tabIndex={-1}
        role="group"
        aria-label={title}
        className={styles.table}
      >
        {error ? (
          <Alert kind="error">
            {[401, 403, 404].includes(error.status) ? (
              L(
                "Die Auftragsliste ist für dich nicht verfügbar.",
                "The order list is unavailable to you.",
              )
            ) : (
              <>
                <p>
                  {L(
                    "Aufträge konnten nicht geladen werden.",
                    "Could not load orders.",
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={resource.refresh}
                >
                  {L("Erneut versuchen", "Try again")}
                </Button>
              </>
            )}
          </Alert>
        ) : unavailableGroup ? (
          <Alert>
            {L(
              "Bestandsdaten sind für diese Auftragsgruppe nicht verfügbar.",
              "Inventory data is unavailable for this work group.",
            )}
          </Alert>
        ) : (
          <ConfigurableTable
            label={title}
            density="compact"
            rows={items}
            columns={columns}
            view={view}
            defaults={view}
            presentation={{
              stackOnMobile: true,
              id: studio ? salesOrderListTable.id : undefined,
              className: studioTableClassName(layout),
              sortColumns,
              columnStyle: (id) => studioColumnStyle(visibleColumns, id),
              pin: (id) => optionsById.get(id)?.pin,
              format: (id) => optionsById.get(id)?.format,
              align: (id) => {
                const value = optionsById.get(id)?.align;
                return value === "left"
                  ? "start"
                  : value === "right"
                    ? "end"
                    : value;
              },
            }}
            onViewChange={changeSort}
            rowId={(row) => row.id}
            rowLabel={orderListReference}
            selectedId={active?.id ?? null}
            onSelect={(row) => {
              if (row.id === selectedId) return;
              requestRecordNavigation(() => {
                setSelectedId(row.id);
                setQuickEditId(null);
              }, "in-place");
            }}
            onOpenRow={(row, element) => {
              const link = element.querySelector<HTMLAnchorElement>(
                "[data-order-number-link]",
              );
              if (link) {
                link.click();
              } else {
                requestRecordNavigation(() => openFullOrder(row.id));
              }
            }}
            loading={pending}
            locale={locale}
            scrollKey={`${scope}:${path}`}
            empty={
              pending ? (
                <Loading
                  label={L("Aufträge werden geladen …", "Loading orders…")}
                />
              ) : (
                <Empty
                  title={L("Keine Aufträge gefunden", "No orders found")}
                />
              )
            }
          />
        )}
      </div>
      {!pending && list && !unavailableGroup && (
        <div className={styles.pager}>
          <span role="status">
            {list.total > 0
              ? L(
                  `${number.format((list.page - 1) * list.pageSize + 1)}–${number.format((list.page - 1) * list.pageSize + items.length)} von ${number.format(list.total)} Aufträgen`,
                  `${number.format((list.page - 1) * list.pageSize + 1)}–${number.format((list.page - 1) * list.pageSize + items.length)} of ${number.format(list.total)} orders`,
                )
              : L("0 Aufträge", "0 orders")}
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
              {pageSizes.map((size) => (
                <option key={size}>{size}</option>
              ))}
            </Select>
          </label>
          {lastPage > 1 && (
            <nav
              className={styles.pageButtons}
              aria-label={L("Auftragsseiten", "Order pages")}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={list.page === 1}
                onClick={() => changeQuery({ page: list.page - 1 })}
              >
                <ChevronLeft size={16} aria-hidden="true" />
                <span className="sr-only">
                  {L("Vorherige Seite", "Previous page")}
                </span>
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
                <ChevronRight size={16} aria-hidden="true" />
                <span className="sr-only">
                  {L("Nächste Seite", "Next page")}
                </span>
              </Button>
            </nav>
          )}
        </div>
      )}
    </>
  );

  return (
    <OrderPage create={write && !pickLists ? () => rememberOpen(active?.id) : undefined}>
      <SalesWorkTabs
        activeKey={quickEditId ? `order:${quickEditId}` : undefined}
        showNewOrder={false}
        onCloseActive={() => setQuickEditId(null)}
      />
      <section aria-label={L("Auftragsfilter", "Order filters")}>
        <Toolbar
          className={styles.orderToolbar}
          filters={
            <>
              <StudioNativeFilters
                filters={studio ? layout.filters : undefined}
                locale={locale}
                groupClassName={styles.additionalFilters}
              >
                <form
                  key="q"
                  onSubmit={runSearch}
                  role="search"
                  className={styles.search}
                >
                  <label>
                    <span className="sr-only">
                      {L("Aufträge suchen", "Search orders")}
                    </span>
                    <Input
                      ref={searchInput}
                      density="compact"
                      type="search"
                      maxLength={160}
                      value={draftQuery}
                      placeholder={L(
                        "Auftrag, Kunde, Position",
                        "Order, customer, item",
                      )}
                      onChange={(event) => setDraftQuery(event.currentTarget.value)}
                    />
                  </label>
                  <Button type="submit" variant="outline" size="icon">
                    <Search size={16} aria-hidden="true" />
                    <span className="sr-only">{L("Suchen", "Search")}</span>
                  </Button>
                </form>
                {groupFacet}
                {facet}
              </StudioNativeFilters>
              {(context.q ||
                context.workGroup !== "all" ||
                context.status !== "all") && (
                <div className={styles.filterState}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={clearFilters}
                  >
                    <X size={14} aria-hidden="true" />
                    {L("Filter zurücksetzen", "Clear filters")}
                  </Button>
                  <span>
                    {[
                      context.q,
                      context.workGroup !== "all" &&
                        workGroupNames[context.workGroup][locale],
                      context.status !== "all" && statusNames[context.status][locale],
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {hint && !unavailableGroup && <span>{hint}</span>}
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
                returnTo={orderHref}
                workingLayout={workingLayout}
                guardViewChange={(next) => requestRecordNavigation(next, "in-place")}
              />
              {canResetPersonalTable && (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={studio.pending}
                  onClick={resetPersonalTable}
                >
                  {L(
                    "Persönliche Tabelle zurücksetzen",
                    "Reset personal table",
                  )}
                </Button>
              )}
              <StudioProfilePicker projectId={project.id} locale={locale} />
            </>
          )}
        />
      </section>
      {missing && (
        <Alert>
          {L(
            "Der geöffnete Auftrag ist auf dieser Seite nicht mehr verfügbar.",
            "The open order is no longer available on this page.",
          )}
        </Alert>
      )}
      <div className={styles.selection} data-testid="sales-order-selection">
        {batchMarked.length > 0 && (
          <>
            <span role="status">
              <span>
                {L(
                  `${number.format(batchMarked.length)} ausgewählt`,
                  `${number.format(batchMarked.length)} selected`,
                )}
              </span>
              {outsideViewCount > 0 && (
                <>
                  {" · "}
                  <span>
                    {L(
                      `${number.format(outsideViewCount)} außerhalb dieser Ansicht`,
                      `${number.format(outsideViewCount)} outside this view`,
                    )}
                  </span>
                </>
              )}
            </span>
            {atSelectionLimit && (
              <span id={selectionLimitId}>
                {L(
                  `Maximal ${SALES_DELIVERY_BATCH_LIMIT} Aufträge pro Stapel.`,
                  `Up to ${SALES_DELIVERY_BATCH_LIMIT} orders per batch.`,
                )}
              </span>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setMarked(emptySelection)}
            >
              {L("Auswahl aufheben", "Clear selection")}
            </Button>
          </>
        )}
        {deliveryTarget &&
          !deliveryTarget.serviceOnly &&
          !deliveryTarget.immediateSale && (
            <DeliveryAssistantAction
              key={deliveryTarget.id}
              orderId={deliveryTarget.id}
              eligible={canPrepareDelivery(deliveryTarget)}
              canWrite={write}
              table
              onBooked={setDeliveryReceipt}
              onChange={resource.refresh}
            />
          )}
        <OrderBatchActions
          canWrite={write}
          allowRelease
          orders={selectedOrders}
          onChange={resource.refresh}
        />
        <WorkflowStartAction canWrite={write} orders={selectedOrders} />
        {showBatchHistory && (
          <>
            <DeliveryBatchAction
              orderIds={deliveryMarked}
              onChange={resource.refresh}
            />
            <ConsolidatedDeliveryAction
              orderIds={deliveryMarked}
              onChange={refresh}
            />
          </>
        )}
      </div>
      {write && deliveryReceipt && <DeliveryBookingResult receipt={deliveryReceipt} />}
      <SalesQuickWorkspace
        kind="order"
        selection={
          active && {
            reference: orderListReference(active),
            customerName: active.customerName,
          }
        }
        scope={{
          userId: identity.user.id,
          workspaceId: project.workspaceId,
          projectId: project.id,
          viewKey: salesOrderQuickStudioView.key,
        }}
        locale={locale}
        master={tableAndPager}
        masterRef={masterRef}
        masterLabel={L("Auftragsliste", "Order list")}
        fallbackAction={openFull}
        detail={
          quickEditId && write ? (
            <OrderDraftRoute
              key={quickEditId}
              id={quickEditId}
              directSale={
                items.find((row) => row.id === quickEditId)?.immediateSale ===
                true
              }
              canWrite
              resume
              quick
              onClose={closeQuick}
            />
          ) : active ? (
            <OrderRecordContent
              key={active.id}
              id={active.id}
              mode="quick"
              pickLists={pickLists}
              returnTo={orderHref}
              onUpdated={resource.refresh}
              beforeOpenConfirmation={() => rememberOpen(active.id)}
              onEditQuick={
                write && !pickLists
                  ? () => {
                      rememberOpen(active.id);
                      setQuickEditId(active.id);
                    }
                  : undefined
              }
              openFull={openFull}
            />
          ) : null
        }
        detailActive={Boolean(active || (quickEditId && write))}
      />
    </OrderPage>
  );
}
