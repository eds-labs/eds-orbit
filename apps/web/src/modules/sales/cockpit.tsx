"use client";

import {
  BadgePercent,
  ClipboardList,
  FileText,
  PackageCheck,
  ReceiptText,
  RefreshCw,
  Search,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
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
import { onApiEvent, useResource } from "@/lib/api";
import { cn } from "@/lib/utils";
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
import { Toolbar } from "@/platform/ui/layout-patterns";
import { ResourceError } from "@/platform/ui/collection";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import {
  ConfigurableTable,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import {
  salesCockpitKinds,
  salesCockpitSorts,
  salesCockpitTeams,
  type SalesCockpit as CockpitResult,
  type SalesCockpitQuery,
  type SalesCockpitTask,
} from "../../../../../packages/schemas/src/sales-cockpit";
import type { SalesBacklogSelection } from "../../../../../packages/schemas/src/sales-backlog";
import {
  salesCockpitColumns,
  salesCockpitTable,
  type SalesCockpitColumn,
} from "../../../../../packages/studio/src/sales-cockpit";
import {
  studioTableFilterValues,
  type StudioTableLayout,
  type StudioTableFilterState,
} from "../../../../../packages/studio/src/table";
import { financePath, orderProcurementHref } from "./api";
import { SalesBacklogAllocationDialog } from "./backlog-workspace";
import { newInvoiceDraftHref } from "./invoice-record";
import { offerRecordHref } from "./offer-links";
import { displaySalesQuantity } from "./sales-position-values";
import styles from "./cockpit.module.css";
import tableStyles from "./order-workspace.module.css";

type Query = Omit<SalesCockpitQuery, "sort" | "direction">;
type Sort = { id: SalesCockpitQuery["sort"]; direction: "asc" | "desc" };
type Column = SalesCockpitColumn;
type Localize = (de: string, en: string) => string;

type Visit = {
  layoutKey: string;
  query: Query;
  sort: Sort;
  taskId: string;
  top: number;
};

const visits = new Map<string, Visit>();
const pageSizes = [10, 25, 50, 100];
const taskIcons = {
  offer_follow_up: FileText,
  order_clarification: ClipboardList,
  discount_approval: BadgePercent,
  delivery_available: PackageCheck,
  billing_open: ReceiptText,
};
const kindValue = (value: unknown) =>
  salesCockpitKinds.find((kind) => kind === value);
const teamValue = (value: unknown) =>
  salesCockpitTeams.find((team) => team === value);
const isSort = (value: unknown): value is Sort["id"] =>
  salesCockpitSorts.some((sort) => sort === value);
const isColumn = (value: string): value is Column =>
  salesCockpitColumns.some((column) => column === value);

function standardQuery(layout: StudioTableLayout): Query {
  const values = studioTableFilterValues(layout);
  return {
    q: typeof values.q === "string" ? values.q.trim().slice(0, 160) : undefined,
    kind: kindValue(values.kind),
    team: teamValue(values.team),
    page: 1,
    pageSize: salesCockpitTable.pagination.pageSize,
  };
}

function standardSort(layout: StudioTableLayout): Sort {
  const first = layout.sorting[0];
  return first && isSort(first.id)
    ? { id: first.id, direction: first.direction }
    : { id: "priority", direction: "asc" };
}

function kindLabel(kind: SalesCockpitTask["kind"], L: Localize) {
  switch (kind) {
    case "offer_follow_up":
      return L("Angebote nachfassen", "Offers to follow up");
    case "order_clarification":
      return L("Aufträge klären", "Orders to clarify");
    case "delivery_available":
      return L("Bestand verfügbar", "Stock available");
    case "billing_open":
      return L("Abrechnung offen", "Billing open");
    case "discount_approval":
      return L("Rabattfreigaben", "Discount approvals");
  }
}

function teamLabel(team: SalesCockpitTask["owner"]["team"], L: Localize) {
  switch (team) {
    case "sales":
      return L("Vertrieb", "Sales");
    case "warehouse":
      return L("Lager", "Warehouse");
    case "finance":
      return L("Buchhaltung", "Finance");
  }
}

function priorityLabel(priority: SalesCockpitTask["priority"], L: Localize) {
  switch (priority) {
    case "urgent":
      return L("Dringend", "Urgent");
    case "high":
      return L("Hoch", "High");
    case "normal":
      return L("Normal", "Normal");
  }
}

function causeLabel(cause: string, L: Localize) {
  switch (cause) {
    case "offer_waiting":
      return L(
        "Freigegebenes Angebot wartet auf Antwort",
        "Released offer awaits a response",
      );
    case "draft_needs_release":
      return L(
        "Auftragsentwurf wartet auf Freigabe",
        "Order draft awaits release",
      );
    case "discount_approval_pending":
      return L(
        "Kaufmännische Rabattfreigabe steht aus",
        "Commercial discount approval pending",
      );
    case "stock_shortage":
      return L(
        "Bestand reicht für den offenen Bedarf nicht aus",
        "Stock is insufficient for the outstanding demand",
      );
    case "stock_available":
      return L(
        "Bestand kann dem Rückstand zugeteilt werden",
        "Stock can be allocated to the outstanding demand",
      );
    case "delivery_unbilled":
      return L(
        "Gebuchte Lieferung kann fakturiert werden",
        "Booked delivery can be invoiced",
      );
    case "receivable_open":
      return L("Rechnungsbetrag offen", "Invoice balance remains open");
    case "receivable_partially_paid":
      return L(
        "Teilzahlung erfasst, Restbetrag offen",
        "Part payment recorded, balance remains open",
      );
    default:
      return L("Vorgang prüfen", "Review the record");
  }
}

function actionLabel(kind: SalesCockpitTask["action"]["kind"], L: Localize) {
  switch (kind) {
    case "offer":
      return L("Angebot prüfen", "Review offer");
    case "order":
      return L("Auftrag öffnen", "Open order");
    case "allocate":
      return L("Zuteilung prüfen", "Preview allocation");
    case "finance_invoice":
      return L("Rechnung öffnen", "Open invoice");
    case "invoice_draft":
      return L("Rechnungsentwurf öffnen", "Open invoice draft");
  }
}

export function SalesCockpit() {
  const { identity, project, locale } = useWorkspace();
  const { modules, features } = useShell();
  const sales = modules.find(({ id }) => id === "sales");
  const inventory = modules.find(({ id }) => id === "inventory");
  const finance = modules.find(({ id }) => id === "finance");
  const allowed = Boolean(
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor"),
  );
  const canAllocate = Boolean(
    inventory &&
    moduleUsable(inventory) &&
    accessReaches(inventory.access, "editor"),
  );
  const enabled = features?.studioSalesWorkspaces === true;
  const studio = useStudioTable(
    project.id,
    salesCockpitTable.id,
    allowed && enabled,
  );
  const runtime =
    enabled && studio.layout && studio.definition ? studio : undefined;
  const layout = runtime?.layout ?? salesCockpitTable.standardLayout;
  const layoutKey = runtime ? runtime.resetQueryKey : "native";
  const scope = [
    identity.user.id,
    project.workspaceId,
    project.id,
    sales?.access,
    inventory?.access,
    inventory?.enabled,
    finance?.access,
    finance?.enabled,
  ].join(":");
  const [lastReady, setLastReady] = useState<{
    scope: string;
    layout: StudioTableLayout;
    layoutKey: string;
  }>();
  if (
    studio.ready &&
    allowed &&
    (lastReady?.scope !== scope ||
      lastReady.layout !== layout ||
      lastReady.layoutKey !== layoutKey)
  ) {
    setLastReady({ scope, layout, layoutKey });
  }
  if (!allowed) return null;
  const context = studio.ready
    ? { layout, layoutKey }
    : lastReady?.scope === scope
      ? lastReady
      : null;
  if (!context)
    return (
      <Loading
        label={
          locale === "de"
            ? "Verkaufscockpit wird geladen …"
            : "Loading sales cockpit…"
        }
      />
    );

  return (
    <CockpitWorklist
      key={scope}
      scope={scope}
      {...context}
      studio={studio.ready ? runtime : undefined}
      canAllocate={canAllocate}
    />
  );
}

function CockpitWorklist({
  scope,
  layout,
  layoutKey,
  studio,
  canAllocate,
}: {
  scope: string;
  layout: StudioTableLayout;
  layoutKey: string;
  studio?: StudioTableModel;
  canAllocate: boolean;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const [restored] = useState(() => {
    const saved = visits.get(scope);
    return saved?.layoutKey === layoutKey ? saved : undefined;
  });
  const [query, setQuery] = useState(
    () => restored?.query ?? standardQuery(layout),
  );
  const [searchText, setSearchText] = useState(query.q ?? "");
  const [localSort, setLocalSort] = useState(
    () => restored?.sort ?? standardSort(layout),
  );
  const [presentationKey, setPresentationKey] = useState(layoutKey);
  const [allocation, setAllocation] = useState<{
    selection: SalesBacklogSelection;
    taskId: string;
  } | null>(null);
  const region = useRef<HTMLElement>(null);
  const returning = useRef(Boolean(restored));
  const canSort = studio?.profile?.policy.tableSorting !== false;
  const canPersistSort = Boolean(studio?.canSavePreferences);
  const canFilter = studio?.profile?.policy.tableFilters !== false;
  const sortable = canSort
    ? salesCockpitSorts.filter(
        (id) =>
          layout.columns.find((column) => column.id === id)?.sortable !== false,
      )
    : [];
  const sort =
    canPersistSort || !sortable.includes(localSort.id)
      ? standardSort(layout)
      : localSort;
  const [previousSort, setPreviousSort] = useState(sort);

  if (presentationKey !== layoutKey) {
    const defaults = standardQuery(layout);
    setPresentationKey(layoutKey);
    setQuery(defaults);
    setSearchText(defaults.q ?? "");
    setLocalSort(standardSort(layout));
  }
  if (
    sort.id !== previousSort.id ||
    sort.direction !== previousSort.direction
  ) {
    setPreviousSort(sort);
    setQuery((current) => ({ ...current, page: 1 }));
  }

  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const title = L("Verkaufscockpit", "Sales cockpit");
  const tableLabel = L("Vertriebsaufgaben", "Sales tasks");
  const base = `${financePath(project.id)}/sales`;
  const allocationBase = `${base}/backlog`;
  const search = new URLSearchParams({
    sort: sort.id,
    direction: sort.direction,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.q) search.set("q", query.q);
  if (query.kind) search.set("kind", query.kind);
  if (query.team) search.set("team", query.team);
  const path = `${base}/cockpit?${search}`;
  const resource = useResource<CockpitResult>(path);
  const result =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const lastPage = result
    ? Math.max(1, Math.ceil(result.total / result.pageSize))
    : 1;
  const outOfRange = Boolean(result && query.page > lastPage);
  const loading = !error && (!result || outOfRange);
  const [lastFacetKinds, setLastFacetKinds] = useState<{
    counts: CockpitResult["counts"];
    kinds: readonly SalesCockpitTask["kind"][];
  }>();
  if (result && result.counts !== lastFacetKinds?.counts) {
    setLastFacetKinds({
      counts: result.counts,
      kinds: salesCockpitKinds.filter(
        (kind) => result.counts[kind] !== undefined,
      ),
    });
  }
  // Keep the focused filter attached during its request. Counts only come
  // from the response for the current authorized query.
  const facetKinds = error ? [] : (lastFacetKinds?.kinds ?? []);

  useEffect(() => {
    function refreshVisible() {
      if (document.visibilityState === "visible") resource.refresh();
    }
    const projectPath = `/projects/${encodeURIComponent(project.id)}`;
    const unsubscribe = onApiEvent((event) => {
      if (event.type !== "write" || !event.path.startsWith(`${projectPath}/`))
        return;
      const endpoint = event.path.slice(projectPath.length);
      if (
        endpoint.startsWith("/studio/") ||
        endpoint.endsWith("/preview") ||
        event.path === `${allocationBase}/allocation/book`
      )
        return;
      resource.refresh();
    });
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [allocationBase, project.id, resource.refresh]);

  useEffect(() => {
    if (outOfRange) setQuery((current) => ({ ...current, page: lastPage }));
  }, [lastPage, outOfRange]);

  useEffect(() => {
    if (!returning.current || !restored || loading) return;
    const frame = requestAnimationFrame(() => {
      returning.current = false;
      visits.delete(scope);
      window.scrollTo(0, restored.top);
      const opener = region.current?.querySelector<HTMLButtonElement>(
        `button[data-record-row-id="${CSS.escape(restored.taskId)}"]`,
      );
      (opener ?? region.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, restored, scope]);

  function changeQuery(changes: Partial<Query>) {
    setQuery((current) => ({ ...current, page: 1, ...changes }));
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canFilter) changeQuery({ q: searchText.trim() || undefined });
  }

  function changeSort(next: TableView<Column>) {
    if (!isSort(next.sort.id) || !sortable.includes(next.sort.id)) return;
    const requested: Sort = {
      id: next.sort.id,
      direction: next.sort.direction,
    };
    if (canPersistSort)
      void studio?.setSort([requested]).catch(() => undefined);
    else setLocalSort(requested);
  }

  function remember(row: SalesCockpitTask) {
    if (!visits.has(scope) && visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(scope, {
      layoutKey,
      query,
      sort,
      taskId: row.id,
      top: window.scrollY,
    });
  }

  function recordHref(row: SalesCockpitTask) {
    const { kind, id } = row.action;
    if (kind === "finance_invoice")
      return `${hrefOf("finance.invoices")}?${new URLSearchParams({ invoice: id })}`;
    const salesHref = hrefOf("sales-record");
    if (kind === "offer") return offerRecordHref(salesHref, { id });
    if (kind === "invoice_draft") return newInvoiceDraftHref(salesHref, id);
    if (row.action.kind === "order" && row.action.lineId)
      return orderProcurementHref(salesHref, id, row.action.lineId);
    const params = new URLSearchParams({ kind: "order", id });
    if (row.cause === "draft_needs_release") params.set("mode", "draft");
    if (row.cause === "discount_approval_pending")
      params.set("studioSection", "processStatus");
    return `${salesHref}?${params}`;
  }

  function selectRecord(row: SalesCockpitTask) {
    requestRecordNavigation(() => {
      remember(row);
      router.push(recordHref(row));
    }, "workspace-exit");
  }

  function actionCell(row: SalesCockpitTask) {
    const action = row.action;
    const { kind, id } = action;
    if (kind === "allocate" && canAllocate) {
      return (
        <Button
          size="sm"
          variant="outline"
          type="button"
          className={styles.rowAction}
          onClick={(event) => {
            event.stopPropagation();
            setAllocation({
              selection: { lines: [{ orderId: id, lineId: action.lineId }] },
              taskId: row.id,
            });
          }}
        >
          {actionLabel(kind, L)}
        </Button>
      );
    }
    return (
      <Button asChild size="sm" variant="outline" className={styles.rowAction}>
        <AppLink
          href={recordHref(row)}
          prefetch={false}
          onClick={(event) => event.stopPropagation()}
          onNavigate={() => remember(row)}
        >
          {row.action.kind === "order" && row.action.lineId
            ? L("Fehlbestand prüfen", "Review shortage")
            : actionLabel(kind === "allocate" ? "order" : kind, L)}
        </AppLink>
      </Button>
    );
  }

  const visible = studioVisibleColumns(layout);
  const byId = new Map(visible.map((column) => [column.id, column]));
  const labels = new Map(
    salesCockpitTable.columns.map(({ id, label }) => [id, label[locale]]),
  );
  const view: TableView<Column> = {
    columns: visible.flatMap(({ id, width }) =>
      isColumn(id) ? [{ id, width, visible: true }] : [],
    ),
    sort,
  };
  const workingLayout = studio
    ? {
        ...layout,
        sorting: canSort ? [sort] : layout.sorting,
        filters: layout.filters.map((filter): StudioTableFilterState => {
          if (!canFilter) return filter;
          const { id } = filter;
          if (id !== "q" && id !== "kind" && id !== "team") return filter;
          const value = query[id];
          return {
            ...filter,
            value: value
              ? { operator: id === "q" ? "contains" : "equals", value }
              : undefined,
          };
        }),
      }
    : undefined;
  const number = new Intl.NumberFormat(locale);
  const counts = result?.counts;
  const columns = salesCockpitColumns.map(
    (id): TableColumn<SalesCockpitTask, Column> => {
      const label = labels.get(id) ?? id;
      return {
        id,
        label,
        primary: id === "reference",
        render(row) {
          const { owner, priority, quantity } = row;
          let value: ReactNode;
          switch (id) {
            case "reference":
              return (
                <span className="block min-w-0">
                  <strong className="[overflow-wrap:anywhere]">
                    {row.reference}
                  </strong>
                  {(row.customerName ?? row.subject) && (
                    <span className={styles.recordSubject}>
                      {row.customerName ?? row.subject}
                    </span>
                  )}
                </span>
              );
            case "kind":
              value = kindLabel(row.kind, L);
              break;
            case "cause":
              value = (
                <>
                  <span>{causeLabel(row.cause, L)}</span>
                  {((row.customerName && row.subject) || quantity) && (
                    <span className={styles.rowDetail}>
                      {[
                        row.customerName && row.subject,
                        quantity &&
                          [
                            displaySalesQuantity(quantity.value, locale),
                            quantity.unit,
                          ]
                            .filter(Boolean)
                            .join(" "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </>
              );
              break;
            case "owner":
              value = (
                <>
                  {owner.person ?? teamLabel(owner.team, L)}
                  <span className={styles.rowDetail}>
                    {owner.person
                      ? teamLabel(owner.team, L)
                      : L("Nicht zugewiesen", "Unassigned")}
                  </span>
                </>
              );
              break;
            case "due":
              value = row.dueOn ? (
                <time dateTime={row.dueOn}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(`${row.dueOn}T00:00:00Z`))}
                </time>
              ) : (
                L("Kein Termin", "No due date")
              );
              break;
            case "priority":
              value = (
                <Badge
                  tone={
                    priority === "urgent"
                      ? "danger"
                      : priority === "high"
                        ? "warning"
                        : "neutral"
                  }
                >
                  {priorityLabel(priority, L)}
                </Badge>
              );
              break;
            case "action":
              return actionCell(row);
          }
          return value;
        },
      };
    },
  );

  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label={title}
      data-testid="sales-cockpit"
      className={styles.cockpit}
    >
      {facetKinds.length > 0 && (
        <div
          className={styles.metrics}
          role="group"
          aria-label={L("Aufgaben nach Typ", "Tasks by type")}
          aria-busy={loading || undefined}
        >
          {facetKinds.map((kind) => {
            const count = counts?.[kind];
            const Icon = taskIcons[kind];
            return (
              <Button
                key={kind}
                type="button"
                variant="ghost"
                className={styles.metric}
                data-testid={`sales-cockpit-count-${kind}`}
                aria-pressed={query.kind === kind}
                disabled={!canFilter}
                onClick={() =>
                  changeQuery({ kind: query.kind === kind ? undefined : kind })
                }
              >
                <span className={styles.metricFigure}>
                  <Icon size={16} aria-hidden="true" />
                  <span className={styles.metricValue}>
                    {count === undefined ? "—" : number.format(count)}
                  </span>
                </span>
                <span className={styles.metricLabel}>{kindLabel(kind, L)}</span>
              </Button>
            );
          })}
        </div>
      )}
      <div className={cn("panel", styles.worklist)}>
        <header className={styles.worklistHeader}>
          <div className={styles.worklistTitle}>
            <h2 className={styles.heading}>{L("Aufgaben", "Tasks")}</h2>
            <span className={styles.taskCount} role="status">
              {result &&
                !loading &&
                (result.total === 1
                  ? L("1 offene Aufgabe", "1 open task")
                  : `${number.format(result.total)} ${L("offene Aufgaben", "open tasks")}`)}
            </span>
          </div>
          <Button
            size="sm"
            type="button"
            variant="outline"
            className={styles.refresh}
            aria-label={L("Aufgaben aktualisieren", "Refresh tasks")}
            title={L("Aufgaben aktualisieren", "Refresh tasks")}
            onClick={resource.refresh}
            disabled={loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{L("Aktualisieren", "Refresh tasks")}</span>
          </Button>
        </header>
        <Toolbar
          label={L("Aufgabenfilter", "Task filters")}
          className={styles.filters}
          filters={
            <>
              <StudioNativeFilters
                filters={layout.filters}
                locale={locale}
                groupClassName={styles.filters}
              >
                <form
                  key="q"
                  role="search"
                  onSubmit={submitSearch}
                  className={styles.search}
                >
                  <label className="field">
                    <span className="field-label">
                      {L("Aufgaben suchen", "Search tasks")}
                    </span>
                    <Input
                      type="search"
                      value={searchText}
                      maxLength={160}
                      disabled={!canFilter}
                      onChange={(event) => setSearchText(event.currentTarget.value)}
                    />
                  </label>
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={!canFilter}
                  >
                    <Search size={16} aria-hidden="true" />
                    {L("Suchen", "Search")}
                  </Button>
                </form>
                <label key="kind" className="field">
                  <span className="field-label">
                    {L("Aufgabentyp", "Task type")}
                  </span>
                  <Select
                    density="compact"
                    value={query.kind ?? ""}
                    disabled={!canFilter}
                    onChange={(event) =>
                      changeQuery({ kind: kindValue(event.currentTarget.value) })
                    }
                  >
                    <option value="">
                      {L("Alle Aufgabentypen", "All task types")}
                    </option>
                    {salesCockpitKinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {kindLabel(kind, L)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label key="team" className="field">
                  <span className="field-label">
                    {L("Zuständiges Team", "Responsible team")}
                  </span>
                  <Select
                    density="compact"
                    value={query.team ?? ""}
                    disabled={!canFilter}
                    onChange={(event) =>
                      changeQuery({ team: teamValue(event.currentTarget.value) })
                    }
                  >
                    <option value="">{L("Alle Teams", "All teams")}</option>
                    {salesCockpitTeams.map((team) => (
                      <option key={team} value={team}>
                        {teamLabel(team, L)}
                      </option>
                    ))}
                  </Select>
                </label>
              </StudioNativeFilters>
              {studio && (
                <details className={styles.layoutSettings}>
                  <summary>{L("Tabellenansicht", "Table settings")}</summary>
                  <div className={styles.layoutTools}>
                    <StudioTableTools
                      model={studio}
                      locale={locale}
                      returnTo={hrefOf("sales")}
                      workingLayout={workingLayout}
                      compact
                    />
                    <StudioProfilePicker projectId={project.id} locale={locale} />
                  </div>
                </details>
              )}
            </>
          }
        />
        {error ? (
          <ResourceError error={error} retry={resource.refresh} />
        ) : (
          <>
            <div className={tableStyles.table}>
              <ConfigurableTable
                density="compact"
                label={tableLabel}
                rows={loading ? [] : (result?.items ?? [])}
                columns={columns}
                view={view}
                defaults={view}
                rowId={({ id }) => id}
                rowLabel={(row) =>
                  `${L("Vorgang öffnen", "Open record")} ${row.reference} · ${kindLabel(row.kind, L)}`
                }
                selectedId={null}
                onSelect={selectRecord}
                onViewChange={changeSort}
                locale={locale}
                loading={loading}
                presentation={{
                  id: studio ? salesCockpitTable.id : undefined,
                  className: cn(studioTableClassName(layout), styles.table),
                  stackOnMobile: true,
                  sortColumns: sortable,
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
                empty={
                  loading ? (
                    <Loading
                      label={L("Aufgaben werden geladen …", "Loading tasks…")}
                    />
                  ) : (
                    <Empty
                      title={L("Keine Aufgaben gefunden", "No tasks found")}
                    />
                  )
                }
              />
            </div>
            {result && !loading && (
              <div className={tableStyles.pager}>
                <label className={tableStyles.pageSize}>
                  {L("Zeilen pro Seite", "Rows per page")}
                  <Select
                    density="compact"
                    value={query.pageSize}
                    onChange={(event) =>
                      changeQuery({
                        pageSize: Number(event.currentTarget.value),
                      })
                    }
                  >
                    {pageSizes.map((size) => (
                      <option key={size}>{size}</option>
                    ))}
                  </Select>
                </label>
                {lastPage > 1 && (
                  <nav
                    aria-label={L("Aufgabenseiten", "Task pages")}
                    className={tableStyles.pageButtons}
                  >
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      disabled={result.page === 1}
                      onClick={() => changeQuery({ page: result.page - 1 })}
                    >
                      {L("Vorherige Seite", "Previous page")}
                    </Button>
                    <span>
                      {result.page} / {lastPage}
                    </span>
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      disabled={result.page >= lastPage}
                      onClick={() => changeQuery({ page: result.page + 1 })}
                    >
                      {L("Nächste Seite", "Next page")}
                    </Button>
                  </nav>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {allocation && canAllocate && (
        <SalesBacklogAllocationDialog
          base={allocationBase}
          selection={allocation.selection}
          locale={locale}
          onClose={() => {
            const id = allocation.taskId;
            setAllocation(null);
            requestAnimationFrame(() => {
              const opener = region.current?.querySelector<HTMLButtonElement>(
                `button[data-record-row-id="${CSS.escape(id)}"]`,
              );
              (opener ?? region.current)?.focus({ preventScroll: true });
            });
          }}
          onRefresh={resource.refresh}
          onBooked={resource.refresh}
        />
      )}
    </section>
  );
}
