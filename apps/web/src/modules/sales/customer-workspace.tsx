"use client";

import { OrderReviewHold } from "./order-review-hold";
import { customerGroupsRequested } from "@/platform/erp/navigation";
import { ErpPageStar } from "@/platform/erp/workspace";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  commercePartnerText,
  useCommercePartnerRead,
} from "@/platform/commerce/partner-source";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
  Checkbox,
  Select,
} from "@/components/ui/primitives";
import { ApiError, patch, post, put, useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { PageHead } from "@/platform/ui/collection";
import { AppLink } from "@/platform/ui/app-link";
import {
  appendCustomerSalesContext,
  salesHistoryResume,
} from "@/platform/ui/partner-sales-navigation";
import { SalesCustomerMetrics } from "./customer-sales-metrics";
import { PartnerNumberingDialog } from "@/platform/ui/partner-numbering-dialog";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import { ErpStudioLayoutTools } from "@/platform/studio/erp-layout";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import {
  customerListColumns,
  customerListTable,
  customerQuickStudioViewKey,
} from "../../../../../packages/studio/src/sales-customer";
import {
  customerStudioErrorField,
  useCustomerStudio,
  type CustomerStudioIssue,
} from "./customer-studio";
import { useFinanceAccess } from "./access";
import { CustomerCreateDialog } from "./customer-create-dialog";
import { CustomerPricing } from "./customer-pricing";
import {
  CustomerProfile,
  customerChanges,
  customerStatus,
  newCustomerDraft,
  type Customer,
  type CustomerDraft,
  type CustomerSection,
  type CustomerProfileLookup,
  type Group,
} from "./customer-profile";
import { TerritoriesDialog } from "./customer-territories";
import type { SalesDeliveryDefaults } from "../../../../../packages/schemas/src/sales-delivery-details";
import type { CustomerEmployeeOptions } from "../../../../../packages/schemas/src/sales-customer-assignee";
import type { CustomerConditionOptions } from "../../../../../packages/schemas/src/sales-customer-conditions";

type Page<T> = { items: T[]; total: number; pageSize: number };
const columns = customerListColumns;
type Column = (typeof columns)[number];
const defaults: TableView<Column> = {
  columns: columns.map((id) => ({
    id,
    visible: id !== "territoryName",
    width: id === "name" ? 255 : 140,
  })),
  sort: { id: "name", direction: "asc" },
};

function useCustomerPreferences(path: string | null) {
  const resource = useResource<{ preference: TableView<Column> | null }>(path);
  const [optimistic, setOptimistic] = useState<TableView<Column> | null>(null);
  const [saveError, setSaveError] = useState(false);
  const queue = useRef(Promise.resolve());
  const serial = useRef(0);
  const saved = resource.data?.preference;
  const view =
    optimistic ??
    (saved
      ? {
          columns: [
            ...saved.columns.filter(({ id }) => columns.includes(id)),
            ...defaults.columns.filter(
              ({ id }) => !saved.columns.some((column) => column.id === id),
            ),
          ],
          sort: columns.includes(saved.sort.id) ? saved.sort : defaults.sort,
        }
      : defaults);

  function update(next: TableView<Column>) {
    if (!path) return;
    setOptimistic(next);
    setSaveError(false);
    const revision = ++serial.current;
    queue.current = queue.current.then(async () => {
      if (revision !== serial.current) return;
      try {
        await put(path, { preference: next });
      } catch {
        if (revision === serial.current) setSaveError(true);
      }
    });
  }
  return { view, update, saveError, resource };
}

function customerUrl(
  parameter: "customer" | "addCustomer",
  value: string | null,
) {
  const url = new URL(window.location.href);
  url.searchParams.delete("customer");
  url.searchParams.delete("addCustomer");
  url.searchParams.delete("quickCustomer");
  url.searchParams.delete("studioSection");
  url.searchParams.delete("studioTab");
  url.searchParams.delete(salesHistoryResume);
  if (value) url.searchParams.set(parameter, value);
  window.history.replaceState(null, "", url);
}

export function CustomerWorkspace() {
  const { project, identity } = useWorkspace();
  return <ScopedCustomers key={`${identity.user.id}:${project.id}`} />;
}

type CustomerRecordSection = CustomerSection | "contacts" | "documents" | "commerce";
type CustomerListScroll = { x: number; y: number; paneTop: number };

function customerListScroll(pane: HTMLDivElement | null): CustomerListScroll {
  return {
    x: window.scrollX,
    y: window.scrollY,
    paneTop: pane?.scrollTop ?? 0,
  };
}

// Native document drilldowns can remount the customer workspace. Keep only the
// last list visit in this tab, and restore it only for the same selected customer.
let customerListVisit:
  | {
      scope: string;
      group: string;
      active: string;
      search: string;
      query: string;
      page: number;
      layoutDefaultsKey: string;
      scroll: CustomerListScroll;
    }
  | undefined;

function ScopedCustomers() {
  const { project, locale, identity } = useWorkspace();
  const {
    modules,
    hrefOf,
    features,
    partnerOverview: PartnerOverview,
    partnerHistories,
  } = useShell();
  const SalesHistory = partnerHistories?.sales;
  const CommerceHistory = partnerHistories?.commerce;
  const commerceRead = useCommercePartnerRead();
  const { owner, write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/sales`;
  const params = useSearchParams();
  const router = useRouter();
  const returningSales = params?.get(salesHistoryResume) === "1";
  const requestedCustomer = params?.get("customer");
  const requestedPartner = params?.get("addCustomer");
  const full = Boolean(requestedCustomer);
  const groupManagement = customerGroupsRequested(params);
  const fullId = z.uuid().safeParse(requestedCustomer).data ?? null;
  const addPartner = z.uuid().safeParse(requestedPartner).data ?? null;
  const crm = modules.find((module) => module.id === "crm");
  const canOpenPartner =
    Boolean(crm?.access) &&
    moduleUsable(crm) &&
    accessReaches(crm?.access, "editor");
  const title = L("Kunden", "Customers");
  const studioEnabled = features?.studioCustomers === true;
  const [visitedList, setVisitedList] = useState(!full);
  if (!full && !visitedList) setVisitedList(true);
  const studioTable = useStudioTable(
    project.id,
    customerListTable.id,
    !groupManagement && studioEnabled && (!full || visitedList),
  );
  const tableLayout =
    studioTable.layout && studioTable.definition
      ? studioTable.layout
      : undefined;
  const preferences = useCustomerPreferences(
    !groupManagement && studioTable.ready && !tableLayout && (!full || visitedList)
      ? base + "/customers/list-preference"
      : null,
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    () => z.uuid().safeParse(params?.get("quickCustomer")).data ?? null,
  );
  const activeId = full ? fullId : selectedId;
  const listScope =
    !full && selectedId
      ? `${identity.user.id}:${project.workspaceId}:${project.id}:${selectedId}`
      : undefined;
  const [listReturn] = useState(() =>
    returningSales && listScope && customerListVisit?.scope === listScope
      ? customerListVisit
      : undefined,
  );
  const [snapshot, setSnapshot] = useState<Customer | null>(null);
  const [draft, setDraft] = useState<CustomerDraft | null>(null);
  const [section, setSection] = useState<CustomerRecordSection>(() =>
    returningSales ? "documents" : "general",
  );
  const [group, setGroup] = useState(listReturn?.group ?? "");
  const [active, setActive] = useState(listReturn?.active ?? "");
  const [search, setSearch] = useState(listReturn?.search ?? "");
  const [query, setQuery] = useState(listReturn?.query ?? "");
  const [page, setPage] = useState(listReturn?.page ?? 1);
  const [pageGroups, setPageGroups] = useState(1);
  const [creating, setCreating] = useState(false);
  const [numbering, setNumbering] = useState(false);
  const [territories, setTerritories] = useState(false);
  const [groupEditor, setGroupEditor] = useState<Group | "new" | null>(null);
  const [error, setError] = useState("");
  const [studioIssue, setStudioIssue] = useState<CustomerStudioIssue | null>(
    null,
  );
  const [lastQueryKey, setLastQueryKey] = useState(
    listReturn?.layoutDefaultsKey ?? "",
  );
  const [lookups, setLookups] = useState<{
    id: string;
    fields: readonly CustomerProfileLookup[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const masterRegion = useRef<HTMLDivElement>(null);
  const listRestore = useRef<{
    scroll?: CustomerListScroll;
    focusRow: boolean;
  } | null>(listReturn ? { scroll: listReturn.scroll, focusRow: false } : null);
  const needsErrorFocus = useRef<false | true | string>(false);
  const recordContent = useRef<HTMLDivElement>(null);
  const errorFocus = useRef<HTMLDivElement>(null);

  const isColumn = (id: string): id is Column =>
    columns.some((column) => column === id);
  const sortColumns = (studioTable.definition?.sorts ?? [])
    .map(({ id }) => id)
    .filter(
      (id): id is Column =>
        isColumn(id) &&
        tableLayout?.columns.find((column) => column.id === id)?.sortable !==
          false,
    );
  const canCustomizeSort =
    studioTable.canSavePreferences &&
    studioTable.profile?.policy.tableSorting !== false;
  const studioSort = tableLayout?.sorting[0];
  const sort = tableLayout
    ? studioSort &&
      isColumn(studioSort.id) &&
      sortColumns.includes(studioSort.id)
      ? { id: studioSort.id, direction: studioSort.direction }
      : defaults.sort
    : preferences.view.sort;
  const tableView: TableView<Column> = {
    columns: tableLayout
      ? studioTable.columns.filter(
          (column): column is typeof column & { id: Column } =>
            isColumn(column.id),
        )
      : preferences.view.columns,
    sort,
  };
  const registryColumns = new Map(
    studioTable.columns.map((column) => [column.id, column]),
  );
  const defaultsPending = Boolean(
    tableLayout && lastQueryKey !== studioTable.resetQueryKey,
  );
  useEffect(() => {
    if (!studioTable.ready || !tableLayout || !defaultsPending) return;
    const values = studioTableFilterValues(tableLayout);
    const q = typeof values.q === "string" ? values.q : "";
    setSearch(q);
    setQuery(q);
    setGroup(z.uuid().safeParse(values.groupId).data ?? "");
    setActive(
      values.active === "true" || values.active === "false"
        ? values.active
        : "",
    );
    setPage(1);
    setLastQueryKey(studioTable.resetQueryKey);
  }, [
    studioTable.ready,
    studioTable.resetQueryKey,
    tableLayout,
    defaultsPending,
  ]);

  const queryParams = new URLSearchParams({
    q: query,
    sort: sort.id,
    direction: sort.direction,
    page: String(page),
  });
  if (group) queryParams.set("groupId", group);
  if (active) queryParams.set("active", active);
  const listPath =
    groupManagement ||
    (studioEnabled &&
      ((full && !visitedList) || !studioTable.ready || defaultsPending))
      ? null
      : `${base}/customers?${queryParams}`;
  const customers = useResource<Page<Customer>>(listPath);
  const list = listPath && customers.path === listPath ? customers.data : null;
  const listError = customers.errorPath === listPath ? customers.error : null;
  const listLoading = !listError && (customers.loading || !list);
  const detailPath = activeId ? `${base}/customers/${activeId}` : null;
  const detail = useResource<Customer>(detailPath);
  const currentDetail = detail.path === detailPath ? detail.data : null;
  const detailError =
    detailPath && detail.errorPath === detailPath ? detail.error : null;
  const activeDraft = draft?.record.id === activeId ? draft : null;
  const currentSnapshot = snapshot?.id === activeId ? snapshot : null;
  const selected = detailError
    ? null
    : (activeDraft?.record ??
      (currentSnapshot &&
      (!currentDetail || currentSnapshot.version > currentDetail.version)
        ? currentSnapshot
        : currentDetail));
  const studio = useCustomerStudio({
    selected,
    full,
    enabled: studioEnabled,
    write,
    owner,
    editing: Boolean(activeDraft),
    issue: studioIssue,
    returningSales,
  });
  const selectedRecordId = selected?.id;
  const loadLookup = useCallback(
    (lookup: CustomerProfileLookup) => {
      if (!selectedRecordId) return;
      setLookups((current) => {
        const fields = current?.id === selectedRecordId ? current.fields : [];
        return fields.includes(lookup)
          ? current
          : { id: selectedRecordId, fields: [...fields, lookup] };
      });
    },
    [selectedRecordId],
  );
  const needs = (
    lookup: CustomerProfileLookup,
    nativeSection: CustomerSection,
  ) =>
    studio.layout
      ? lookups?.id === selectedRecordId && lookups?.fields.includes(lookup)
      : section === nativeSection;
  const deliveryPath =
    selected && needs("delivery", "terms")
      ? `${base}/customers/${selected.id}/delivery-defaults`
      : null;
  const delivery = useResource<SalesDeliveryDefaults>(deliveryPath);
  const deliveryError =
    deliveryPath && delivery.errorPath === deliveryPath ? delivery.error : null;
  const currentDelivery =
    delivery.path === deliveryPath && !deliveryError ? delivery.data : null;
  const groups = useResource<Page<Group>>(
    base + "/customer-groups?pageSize=100&page=" + pageGroups,
  );
  const groupItems = groups.data?.items ?? [];
  const conditionOptions = useResource<CustomerConditionOptions>(
    activeDraft && write && needs("currency", "terms")
      ? base + "/customer-condition-options"
      : null,
  );
  const employeeOptions = useResource<CustomerEmployeeOptions>(
    owner && activeDraft && needs("assignee", "sales")
      ? base + "/customer-assignees"
      : null,
  );
  const showCreate = write && (creating || Boolean(addPartner));
  const chosenGroup = groupItems.find((item) => item.id === group);
  const tabs: { id: CustomerRecordSection; label: string }[] = [
    { id: "general", label: L("Allgemein", "General") },
    { id: "sales", label: L("Vertrieb", "Sales") },
    { id: "terms", label: L("Konditionen", "Terms") },
  ];
  if (canOpenPartner && PartnerOverview)
    tabs.push({ id: "contacts", label: L("Ansprechpartner", "Contacts") });
  if (SalesHistory)
    tabs.push({ id: "documents", label: L("Belege", "Documents") });
  if (CommerceHistory && commerceRead)
    tabs.push({ id: "commerce", label: commercePartnerText[locale].title });

  useEffect(() => {
    if (full) heading.current?.focus();
  }, [full, fullId]);

  useEffect(() => {
    if (full || listLoading) return;
    const pane = masterRegion.current;
    const restore = listRestore.current;
    const frame = requestAnimationFrame(() => {
      if (listRestore.current !== restore) return;
      listRestore.current = null;
      if (restore?.scroll) {
        const { x, y, paneTop } = restore.scroll;
        window.scrollTo(x, y);
        pane?.scrollTo(0, paneTop);
      }
      if (restore?.focusRow) {
        const opener = selectedId
          ? tableRegion.current?.querySelector<HTMLButtonElement>(
              `[data-record-row-id="${CSS.escape(selectedId)}"]`,
            )
          : null;
        if (opener) opener.focus({ preventScroll: Boolean(restore.scroll) });
        else heading.current?.focus();
      }
      rememberList();
    });

    function rememberList() {
      if (!listScope || listRestore.current) return;
      customerListVisit = {
        scope: listScope,
        group,
        active,
        search,
        query,
        page,
        layoutDefaultsKey: lastQueryKey,
        scroll: customerListScroll(pane),
      };
    }

    window.addEventListener("scroll", rememberList, { passive: true });
    pane?.addEventListener("scroll", rememberList, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", rememberList);
      pane?.removeEventListener("scroll", rememberList);
    };
  }, [
    full,
    listLoading,
    selectedId,
    listScope,
    group,
    active,
    search,
    query,
    page,
    lastQueryKey,
  ]);

  useEffect(() => {
    const target = needsErrorFocus.current;
    if (!error || !target) return;
    needsErrorFocus.current = false;
    const field =
      typeof target === "string"
        ? recordContent.current?.querySelector<HTMLElement>(
            `[name="${target}"]`,
          )
        : null;
    (field ?? errorFocus.current)?.focus();
  }, [error, section]);

  function clearFeedback() {
    setError("");
    setStudioIssue(null);
    setSuccess(false);
  }

  function focusProfileIssue(control: string, targetSection: CustomerSection) {
    const fieldId = studio.layout && customerStudioErrorField(control);
    if (fieldId) {
      needsErrorFocus.current = false;
      setStudioIssue((prior) => ({
        fieldId,
        attempt: (prior?.attempt ?? 0) + 1,
      }));
    } else {
      needsErrorFocus.current = control;
      setSection(targetSection);
    }
  }

  async function mutate<T>(
    task: () => Promise<T>,
    handle: (row: T) => void,
    profile = false,
  ) {
    if (lock.current) return false;
    lock.current = true;
    setSaving(true);
    clearFeedback();
    try {
      handle(await task());
      setSuccess(true);
      return true;
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : "";
      const denied = reason instanceof ApiError && reason.status === 403;
      const payment = [
        "PAYMENT_CONDITION_UNAVAILABLE",
        "PAYMENT_CONDITION_KIND_MISMATCH",
        "FINANCE_DISABLED",
        "MODULE_ENTITLEMENT_REQUIRED",
      ].includes(code);
      const employeeUnavailable = code === "CUSTOMER_EMPLOYEE_NOT_AVAILABLE";
      const territoryUnavailable = code === "SALES_TERRITORY_UNAVAILABLE";
      const groupUnavailable = code === "CUSTOMER_GROUP_NOT_AVAILABLE";
      if (profile) {
        needsErrorFocus.current = true;
        if (employeeUnavailable || territoryUnavailable) {
          focusProfileIssue(
            employeeUnavailable ? "assignedEmployeeUserId" : "territoryId",
            "sales",
          );
        } else if (groupUnavailable) {
          focusProfileIssue("groupId", "general");
        } else if (payment && !denied) {
          focusProfileIssue(
            activeDraft &&
              activeDraft.defaultPaymentMethodId !==
                (activeDraft.record.defaultPaymentMethodId ?? "")
              ? "payment-method"
              : "payment-term",
            "terms",
          );
        }
      }
      if (employeeUnavailable) employeeOptions.refresh();
      const reasonText: Record<string, string> = {
        VERSION_CONFLICT: L(
          "Der Eintrag wurde inzwischen geändert. Dein Entwurf bleibt erhalten.",
          "The record has changed. Your draft is still open.",
        ),
        CUSTOMER_EMPLOYEE_NOT_AVAILABLE: L(
          "Die ausgewählte Person ist nicht mehr für den Vertrieb verfügbar.",
          "The selected person is no longer available for Sales.",
        ),
        SALES_TERRITORY_UNAVAILABLE: L(
          "Das ausgewählte Vertriebsgebiet ist nicht mehr verfügbar.",
          "The selected sales territory is unavailable.",
        ),
        CUSTOMER_GROUP_NOT_AVAILABLE: L(
          "Die ausgewählte Kundengruppe ist nicht mehr verfügbar.",
          "The selected customer group is unavailable.",
        ),
      };
      setError(
        denied
          ? L(
              "Deine Berechtigung hat sich geändert. Dein Entwurf bleibt erhalten.",
              "Your permissions changed. Your draft is still open.",
            )
          : payment
            ? L(
                "Die gewählte Zahlungskondition ist in Finance nicht verfügbar.",
                "The selected payment condition is unavailable in Finance.",
              )
            : (reasonText[code] ??
              L(
                "Speichern fehlgeschlagen. Prüfe die Eingaben.",
                "Could not save. Check the fields.",
              )),
      );
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  function discard() {
    setDraft(null);
    clearFeedback();
    detail.refresh();
    delivery.refresh();
  }

  function save() {
    if (!activeDraft || !detailPath) return Promise.resolve(false);
    if (
      !write ||
      (!owner && activeDraft.assignedEmployeeUserId !== undefined)
    ) {
      needsErrorFocus.current = true;
      setError(
        L(
          "Deine Berechtigung hat sich geändert. Dein Entwurf bleibt erhalten.",
          "Your permissions changed. Your draft is still open.",
        ),
      );
      return Promise.resolve(false);
    }
    const website = activeDraft.website.trim();
    if (website && (!URL.canParse(website) || !/^https?:\/\//i.test(website))) {
      focusProfileIssue("website", "general");
      setError(
        L(
          "Gib für die Website eine HTTP- oder HTTPS-Adresse an.",
          "Enter an HTTP or HTTPS address for the website.",
        ),
      );
      return Promise.resolve(false);
    }
    const changes = customerChanges(activeDraft);
    if (!Object.keys(changes).length) {
      discard();
      return Promise.resolve(true);
    }
    return mutate(
      () =>
        patch<Customer>(detailPath, {
          version: activeDraft.version,
          ...changes,
        }),
      (row) => {
        setSnapshot(row);
        setDraft(null);
        customers.refresh();
        detail.refresh();
        delivery.refresh();
      },
      true,
    );
  }
  const transition = useRecordTransition({
    dirty: Boolean(draft),
    saving,
    save,
    discard,
    locale,
  });

  function selectCustomer(row: Customer) {
    if (row.id === selectedId) return;
    transition.run(() => {
      if (returningSales) customerUrl("customer", null);
      setSelectedId(row.id);
      setSnapshot(null);
      setSection("general");
      clearFeedback();
    });
  }

  function openCustomer(id: string, created?: Customer) {
    setCreating(false);
    setSelectedId(id);
    setSnapshot(created ?? null);
    setSection("general");
    clearFeedback();
    if (created) customers.refresh();
    customerUrl("customer", id);
  }

  function closeCreate() {
    setCreating(false);
    if (addPartner) customerUrl("addCustomer", null);
  }

  function openCreate() {
    transition.run(() => {
      clearFeedback();
      setCreating(true);
    });
  }

  function changeList(task: () => void) {
    if (studioEnabled) transition.run(task);
    else task();
  }

  function resetFilters() {
    changeList(() => {
      setGroup("");
      setActive("");
      setSearch("");
      setQuery("");
      setPage(1);
    });
  }

  function configure(task: () => void) {
    transition.run(() => {
      clearFeedback();
      task();
    });
  }

  function submitGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupEditor) return;
    const data = new FormData(event.currentTarget);
    const values = {
      name: data.get("name"),
      description: String(data.get("description") ?? "").trim() || null,
    };
    const task =
      groupEditor === "new"
        ? () =>
            post<Group>(base + "/customer-groups", {
              ...values,
              code: data.get("code"),
            })
        : () =>
            patch<Group>(base + "/customer-groups/" + groupEditor.id, {
              ...values,
              version: groupEditor.version,
              active: data.has("active"),
            });
    void mutate(task, () => {
      setGroupEditor(null);
      groups.refresh();
      customers.refresh();
      detail.refresh();
    });
  }

  const nativeColumns: TableColumn<Customer, Column>[] = [
    {
      id: "number",
      label: L("Kundennummer", "Customer number"),
      render: (row) => row.formattedNumber ?? row.number,
    },
    {
      id: "name",
      label: L("Name", "Name"),
      primary: true,
      render: (row) => row.name,
    },
    {
      id: "groupName",
      label: L("Gruppe", "Group"),
      render: (row) => row.groupName ?? "—",
    },
    {
      id: "active",
      label: L("Kundenstatus", "Customer status"),
      render: (row) => customerStatus(row.active, L),
    },
    {
      id: "territoryName",
      label: L("Vertriebsgebiet", "Sales territory"),
      render: (row) => row.territoryName ?? "—",
    },
  ];
  const tableColumns = tableLayout
    ? nativeColumns.map((column) => ({
        ...column,
        label: registryColumns.get(column.id)?.label ?? column.label,
      }))
    : nativeColumns;
  const partnerLink = selected && canOpenPartner && (
    <AppLink
      className="text-link"
      href={`${hrefOf("crm-partners")}?${new URLSearchParams({ partner: selected.partnerId })}`}
    >
      {L("Geschäftspartner öffnen", "Open business partner")}
    </AppLink>
  );
  const customerSales = selected && SalesHistory && (
    <div className="work-stack min-w-0">
      <SalesCustomerMetrics partnerId={selected.partnerId} />
      <SalesHistory
        partnerId={selected.partnerId}
        collapsible={false}
        returnContext={{
          surface: "customer",
          id: selected.id,
          mode: full ? "detail" : "quick",
        }}
      />
    </div>
  );
  const readonly = detailError?.status === 403;
  const missing = detailError?.status === 404 || (full && !fullId);
  const detailContent =
    selected && studio.loading && !studio.layout ? (
      <Loading />
    ) : selected ? (
      <div ref={recordContent} className="space-y-[var(--ods-space-16)]">
        {section === "general" && <OrderReviewHold kind="customer" id={selected.id} />}
        {!studio.layout && section === "general" && PartnerOverview && (
          <PartnerOverview partnerId={selected.partnerId} />
        )}
        {!studio.layout &&
        section === "contacts" &&
        canOpenPartner &&
        PartnerOverview ? (
          <PartnerOverview
            partnerId={selected.partnerId}
            sections={["contacts"]}
          />
        ) : !studio.layout && section === "documents" && SalesHistory ? (
          customerSales
        ) : !studio.layout && section === "commerce" && CommerceHistory ? (
          <CommerceHistory partnerId={selected.partnerId} />
        ) : (
          <CustomerProfile
            base={base}
            projectId={project.id}
            selected={selected}
            section={
              section === "documents" || section === "contacts" || section === "commerce"
                ? "general"
                : section
            }
            renderLayout={studio.render}
            onLookup={studio.layout ? loadLookup : undefined}
            groups={groupItems}
            draft={activeDraft}
            setDraft={setDraft}
            locale={locale}
            owner={owner}
            write={write}
            saving={saving}
            currencies={conditionOptions.data?.currencies}
            employeeOptions={employeeOptions.data}
            employeeLoading={employeeOptions.loading}
            employeeError={Boolean(employeeOptions.error)}
            delivery={{
              current: currentDelivery,
              loading: Boolean(
                deliveryPath && !currentDelivery && !deliveryError,
              ),
              message: deliveryError && (
                <Alert kind="error">
                  <p>
                    {L(
                      "Liefervorgaben sind nicht verfügbar.",
                      "Delivery defaults are unavailable.",
                    )}
                  </p>
                  {deliveryError.status !== 403 && (
                    <Button
                      variant="outline"
                      type="button"
                      onClick={delivery.refresh}
                    >
                      {L("Erneut versuchen", "Try again")}
                    </Button>
                  )}
                </Alert>
              ),
            }}
            onEdit={() => {
              clearFeedback();
              setDraft(newCustomerDraft(selected));
            }}
            onSave={() => void save()}
            onCancel={discard}
          />
        )}
        {owner &&
          (studio.layout || (section !== "documents" && section !== "contacts")) && (
            <CustomerPricing
              key={selected.id}
              customer={selected}
              base={base}
              write={write}
              L={L}
            />
          )}
        {activeDraft && !write && (
          <Alert kind="error">
            <p>
              {L(
                "Deine Berechtigung hat sich geändert. Dein Entwurf bleibt erhalten.",
                "Your permissions changed. Your draft is still open.",
              )}
            </p>
            <Button type="button" variant="outline" onClick={discard}>
              {L("Entwurf verwerfen", "Discard draft")}
            </Button>
          </Alert>
        )}
      </div>
    ) : readonly || missing ? (
      <Alert>
        {readonly
          ? L(
              "Du hast keinen Zugriff auf dieses Kundenprofil.",
              "You do not have access to this customer profile.",
            )
          : L(
              "Dieses Kundenprofil ist nicht verfügbar.",
              "This customer profile is unavailable.",
            )}
      </Alert>
    ) : detailError ? (
      <Alert kind="error">
        <p>
          {L(
            "Kundenprofil konnte nicht geladen werden.",
            "Could not load the customer profile.",
          )}
        </p>
        <Button variant="outline" type="button" onClick={detail.refresh}>
          {L("Erneut versuchen", "Try again")}
        </Button>
      </Alert>
    ) : (
      <Loading />
    );

  const changeSection = (next: CustomerRecordSection) => setSection(next);
  const sectionName = L("Kundenabschnitte", "Customer sections");
  const hasFilters = Boolean(group || active || query);
  const feedback = (
    <>
      {error && (
        <div tabIndex={-1} ref={errorFocus}>
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {studio.repair && (
        <Alert>
          {L(
            "Der Standardbereich ist geöffnet. Prüfe dort die markierte Eingabe.",
            "The standard section is open. Check the highlighted field there.",
          )}
        </Alert>
      )}
      {success && <Alert kind="success">{L("Gespeichert", "Saved")}</Alert>}
    </>
  );
  const createLabel = L("Kunde anlegen", "Create customer");
  const offerLink = write && selected?.active && !selected.blocked && (
    <Button asChild size="sm">
      <AppLink
        href={`${hrefOf("sales")}?${new URLSearchParams({ customer: selected.id })}`}
      >
        {L("Angebot erstellen", "Create offer")}
      </AppLink>
    </Button>
  );
  const newOrderAction = write && selected?.active && !selected.blocked && (
    <Button
      type="button"
      size="sm"
      onClick={() =>
        transition.run(() => {
          const query = new URLSearchParams({
            kind: "order",
            mode: "create",
            work: crypto.randomUUID(),
            customer: selected.id,
          });
          appendCustomerSalesContext(query, {
            surface: "customer",
            id: selected.id,
            mode: full ? "detail" : "quick",
          });
          router.push(`${hrefOf("sales-record")}?${query}`);
        })
      }
    >
      {L("Neuer Auftrag", "New order")}
    </Button>
  );
  const customerHref = hrefOf("sales-customers");
  const layoutReturnHref = activeId
    ? `${customerHref}?${new URLSearchParams({ [full ? "customer" : "quickCustomer"]: activeId })}`
    : customerHref;
  const studioTools = studio.layout && (
    <ErpStudioLayoutTools
      projectId={project.id}
      viewKey={studio.viewKey}
      locale={locale}
      returnTo={layoutReturnHref}
      active={studio.active}
    />
  );
  const profilePicker = studioEnabled && features?.studioProfiles && (
    <StudioProfilePicker projectId={project.id} locale={locale} />
  );
  const statusText = selected && (
    <span>
      {customerStatus(selected.active, L)}
      {selected.blocked &&
        ` · ${L("Geschäftspartner gesperrt", "Business partner blocked")}`}
    </span>
  );

  const groupFilter = (
    <div className="grid min-w-0 gap-ods-8" key="groupId">
      <label className="grid min-w-0 gap-ods-4">
        {L("Gruppe", "Group")}
        <Select
          density="compact"
          value={group}
          onChange={(event) => {
            const value = event.currentTarget.value;
            changeList(() => {
              setGroup(value);
              setPage(1);
            });
          }}
        >
          <option value="">
            {L("Alle Kundengruppen", "All customer groups")}
          </option>
          {group && !chosenGroup && (
            <option value={group}>
              {L("Ausgewählte Kundengruppe", "Selected customer group")}
            </option>
          )}
          {groupItems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>
      </label>
      {(groups.data?.total ?? 0) > 100 && (
        <div className="flex flex-wrap gap-ods-8">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pageGroups <= 1}
            onClick={() =>
              changeList(() => {
                setGroup("");
                setPage(1);
                setPageGroups(pageGroups - 1);
              })
            }
          >
            {L("Vorige Gruppen", "Previous groups")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pageGroups * 100 >= (groups.data?.total ?? 0)}
            onClick={() =>
              changeList(() => {
                setGroup("");
                setPage(1);
                setPageGroups(pageGroups + 1);
              })
            }
          >
            {L("Weitere Gruppen", "More groups")}
          </Button>
        </div>
      )}
    </div>
  );
  const groupActions = write && (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => configure(() => setGroupEditor("new"))}
      >
        {L("Gruppe anlegen", "Create group")}
      </Button>
      {chosenGroup && (
        <Button
          type="button"
          variant="outline"
          onClick={() => configure(() => setGroupEditor(chosenGroup))}
        >
          {L("Gruppe bearbeiten", "Edit group")}
        </Button>
      )}
    </>
  );
  const groupError = groups.error && (
    <Alert kind="error">
      <p>
        {L(
          "Kundengruppen konnten nicht geladen werden.",
          "Could not load customer groups.",
        )}
      </p>
      <Button variant="outline" type="button" onClick={groups.refresh}>
        {L("Erneut versuchen", "Try again")}
      </Button>
    </Alert>
  );
  const activeFilter = (
    <label className="grid min-w-0 gap-ods-4" key="active">
      {L("Kundenstatus", "Customer status")}
      <Select
        density="compact"
        value={active}
        onChange={(event) => {
          const value = event.currentTarget.value;
          changeList(() => {
            setActive(value);
            setPage(1);
          });
        }}
      >
        <option value="">{L("Alle", "All")}</option>
        <option value="true">{customerStatus(true, L)}</option>
        <option value="false">{customerStatus(false, L)}</option>
      </Select>
    </label>
  );
  const searchFilter = (
    <form
      key="q"
      role="search"
      className="flex min-w-0 flex-wrap items-end gap-ods-8"
      onSubmit={(event) => {
        event.preventDefault();
        changeList(() => {
          setQuery(search.trim());
          setPage(1);
        });
      }}
    >
      <label className="grid min-w-0 flex-1 gap-ods-4">
        {L("Name oder Kundennummer", "Name or customer number")}
        <Input
          type="search"
          density="compact"
          maxLength={160}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </label>
      <Button type="submit" variant="outline" size="sm">
        {L("Suchen", "Search")}
      </Button>
    </form>
  );
  const listBody = (
    <>
      {listError ? (
        <Alert kind="error">
          <p>
            {listError.status === 403
              ? L(
                  "Du hast keinen Zugriff auf die Kundenliste.",
                  "You do not have access to the customer list.",
                )
              : L(
                  "Kundenliste konnte nicht geladen werden.",
                  "Could not load the customer list.",
                )}
          </p>
          {listError.status !== 403 && (
            <Button type="button" variant="outline" onClick={customers.refresh}>
              {L("Kundenliste erneut laden", "Reload customers")}
            </Button>
          )}
        </Alert>
      ) : (
        <div ref={tableRegion} className="min-w-0">
          <ConfigurableTable
            density="compact"
            label={title}
            rows={list?.items ?? []}
            columns={tableColumns}
            view={tableView}
            defaults={defaults}
            presentation={
              tableLayout
                ? {
                    id: customerListTable.id,
                    className: studioTableClassName(tableLayout),
                    sortColumns: canCustomizeSort ? sortColumns : [],
                    columnStyle: (id) =>
                      studioColumnStyle(studioTable.columns, id),
                    pin: (id) => registryColumns.get(id)?.pin,
                    format: (id) => registryColumns.get(id)?.format,
                    align: (id) => {
                      const align = registryColumns.get(id)?.align;
                      return align === "right"
                        ? "end"
                        : align === "left"
                          ? "start"
                          : align;
                    },
                  }
                : undefined
            }
            onViewChange={(next) =>
              changeList(() => {
                const changed =
                  next.sort.id !== sort.id ||
                  next.sort.direction !== sort.direction;
                if (tableLayout) {
                  if (
                    changed &&
                    canCustomizeSort &&
                    sortColumns.includes(next.sort.id)
                  ) {
                    void studioTable.setSort([next.sort]).then(
                      () => setPage(1),
                      () => undefined,
                    );
                  }
                } else {
                  if (changed) setPage(1);
                  preferences.update(next);
                }
              })
            }
            rowId={(row) => row.id}
            rowLabel={(row) => row.name}
            selectedId={selectedId}
            onSelect={selectCustomer}
            loading={listLoading}
            locale={locale}
            scrollKey={
              listPath
                ? `${identity.user.id}:${project.workspaceId}:${listPath}`
                : undefined
            }
            empty={
              listLoading ? (
                <Loading />
              ) : hasFilters ? (
                <Empty
                  title={L(
                    "Keine Treffer für diese Suche",
                    "No results match this search",
                  )}
                >
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetFilters}
                  >
                    {L("Filter zurücksetzen", "Reset filters")}
                  </Button>
                </Empty>
              ) : list?.total ? (
                <Empty
                  title={L(
                    "Auf dieser Seite sind keine Kunden verfügbar",
                    "No customers are available on this page",
                  )}
                >
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => changeList(() => setPage(1))}
                  >
                    {L("Erste Seite öffnen", "Open first page")}
                  </Button>
                </Empty>
              ) : (
                <Empty
                  title={L("Noch keine Kunden angelegt", "No customers yet")}
                >
                  {write && (
                    <Button type="button" onClick={openCreate}>
                      {L("Ersten Kunden anlegen", "Create the first customer")}
                    </Button>
                  )}
                </Empty>
              )
            }
          />
        </div>
      )}
      {list && list.total > list.pageSize && (
        <div className="flex flex-wrap items-center gap-ods-8">
          <Button
            type="button"
            variant="outline"
            disabled={page === 1}
            onClick={() => changeList(() => setPage(page - 1))}
          >
            {L("Zurück", "Previous")}
          </Button>
          <span>
            {L("Seite", "Page")} {page} /{" "}
            {Math.ceil(list.total / list.pageSize)}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={page * list.pageSize >= list.total}
            onClick={() => changeList(() => setPage(page + 1))}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
    </>
  );
  const quickTitle = (
    <div className="flex min-w-0 flex-wrap items-center gap-ods-8">
      <strong className="wrap-anywhere">
        {selected?.name ?? L("Kundenprofil", "Customer profile")}
      </strong>
      {selected && (
        <span className="muted">
          {selected.formattedNumber ?? selected.number}
        </span>
      )}
      {statusText}
      <Button
        type="button"
        variant="outline"
        disabled={!selected}
        onClick={() => {
          if (!activeId) return;
          listRestore.current = {
            scroll: customerListScroll(masterRegion.current),
            focusRow: true,
          };
          customerUrl("customer", activeId);
        }}
      >
        {L("Vollansicht", "Full record")}
      </Button>
      {partnerLink}
      {offerLink}
      {newOrderAction}
      {studioTools}
    </div>
  );
  const noSelection = list?.items.length ? (
    <Empty title={L("Kein Kunde ausgewählt", "No customer selected")} />
  ) : null;
  const selectedOutsidePage = selectedId &&
    list &&
    !list.items.some((row) => row.id === selectedId) && (
      <p className="muted" role="status">
        {L(
          "Der ausgewählte Kunde liegt außerhalb der aktuellen Listenansicht.",
          "The selected customer is outside the current list view.",
        )}
      </p>
    );
  const listWorkspace = (
    <MasterDetailWorkspace
      scope={{
        userId: identity.user.id,
        workspaceId: project.workspaceId,
        projectId: project.id,
        viewKey: customerQuickStudioViewKey,
      }}
      locale={locale}
      master={
        <>
          {listBody}
          {selectedOutsidePage}
        </>
      }
      masterLabel={L("Kundenliste", "Customer list")}
      masterRef={masterRegion}
      detail={
        activeId ? (
          <div className="space-y-[var(--ods-space-12)] p-[var(--ods-space-12)]">
            {studioEnabled && !groupEditor && feedback}
            {studio.layout ||
            (studioEnabled && (!selected || studio.loading)) ? (
              detailContent
            ) : (
              <RecordTabs
                tabs={tabs}
                active={section}
                onChange={changeSection}
                label={sectionName}
              >
                {detailContent}
              </RecordTabs>
            )}
          </div>
        ) : (
          noSelection
        )
      }
      detailLabel={L("Kunden-Schnellbearbeitung", "Customer quick edit")}
      detailActive={Boolean(activeId)}
      detailTitle={activeId ? quickTitle : undefined}
      detailAttention={studioIssue ?? (error || null)}
      resizeOnMobile
    />
  );

  return (
    <RecordWorkspace
      navigation={
        groupManagement ? null : full ? (
          <aside className="space-y-[var(--ods-space-12)]" aria-label={sectionName}>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                listRestore.current ??= { focusRow: true };
                setSelectedId(fullId);
                customerUrl("customer", null);
              }}
            >
              {L("Zurück zur Liste", "Back to list")}
            </Button>
            {studio.layout
              ? studio.rail
              : selected &&
                !studio.loading && (
                  <>
                    <div className="grid gap-ods-4 max-[760px]:hidden">
                      {tabs.map((tab) => (
                        <Button
                          key={tab.id}
                          type="button"
                          variant={tab.id === section ? "outline" : "ghost"}
                          className="justify-start"
                          aria-pressed={tab.id === section}
                          onClick={() => changeSection(tab.id)}
                        >
                          {tab.label}
                        </Button>
                      ))}
                    </div>
                    <label className="hidden gap-ods-4 max-[760px]:grid">
                      {sectionName}
                      <Select
                        density="compact"
                        value={section}
                        onChange={(event) => {
                          const next = tabs.find(
                            (tab) => tab.id === event.currentTarget.value,
                          );
                          if (next) changeSection(next.id);
                        }}
                      >
                        {tabs.map((tab) => (
                          <option key={tab.id} value={tab.id}>
                            {tab.label}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </>
                )}
          </aside>
        ) : tableLayout ? null : (
          <>
            <aside
              className="mt-[var(--ods-space-12)] grid gap-ods-12"
              aria-label={L("Kundenfilter", "Customer filters")}
            >
              {groupFilter}
              {activeFilter}
            </aside>
          </>
        )
      }
    >
      {groupManagement ? (
        <>
          <PageHead
            title={L("Kundengruppen", "Customer groups")}
            description=""
          >
            <ErpPageStar />
          </PageHead>
          <section className="panel grid gap-ods-12 p-[var(--ods-space-16)]">
            {groups.loading
              ? <Loading label={L("Kundengruppen werden geladen …", "Loading customer groups…")} />
              : groupFilter}
            <div className="flex flex-wrap gap-ods-8">{groupActions}</div>
            {groupError}
            {!groupEditor && feedback}
          </section>
        </>
      ) : full ? (
        <>
          <PageHead
            title={selected?.name ?? L("Kundenprofil", "Customer profile")}
            headingProps={{ className: "wrap-anywhere", tabIndex: -1, ref: heading }}
            description={selected && (
              <>
                {L("Kundennummer", "Customer number")}{" "}
                {selected.formattedNumber ?? selected.number} · {statusText}
              </>
            )}
            actions={
              <>
                {profilePicker}
                {partnerLink}
                {offerLink}
                {newOrderAction}
                {studioTools}
              </>
            }
          />
          {selected && !studio.layout && !studio.loading && (
            <h2>{tabs.find((tab) => tab.id === section)?.label}</h2>
          )}
          {feedback}
          {detailContent}
        </>
      ) : (
        <>
          <PageHead
            title={title}
            headingProps={{ tabIndex: -1, ref: heading }}
            actions={
              <>
                <ErpPageStar />
                {profilePicker}
                {write &&
                  (listLoading ||
                    Boolean(list?.total) ||
                    hasFilters ||
                    Boolean(listError && listError.status !== 403)) && (
                    <Button type="button" onClick={openCreate}>
                      {createLabel}
                    </Button>
                  )}
                {write && (
                  <details>
                    <summary className="flex min-h-[var(--ods-mobile-touch-target)] cursor-pointer items-center text-ods-label [font-weight:var(--ods-weight-medium)]">
                      {L("Kundeneinstellungen", "Customer settings")}
                    </summary>
                    <div className="flex flex-wrap items-center gap-ods-8">
                      {owner && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => configure(() => setNumbering(true))}
                        >
                          {L("Kundennummernkreis", "Customer numbering")}
                        </Button>
                      )}
                      {owner && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => configure(() => setTerritories(true))}
                        >
                          {L(
                            "Vertriebsgebiete verwalten",
                            "Manage sales territories",
                          )}
                        </Button>
                      )}
                      {groupActions}
                    </div>
                  </details>
                )}
              </>
            }
          />
          {groupError}
          <Toolbar
            label={L("Kundenfilter", "Customer filters")}
            filters={
              tableLayout ? (
                <div className="grid min-w-0 flex-1 items-end gap-ods-12 orbit-sales-review-fields-wide:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <StudioNativeFilters
                    filters={tableLayout.filters}
                    locale={locale}
                    groupClassName="grid gap-ods-12 orbit-sales-review-fields-wide:grid-cols-3"
                  >
                    {searchFilter}
                    {groupFilter}
                    {activeFilter}
                  </StudioNativeFilters>
                </div>
              ) : searchFilter
            }
          />
          {tableLayout && (
            <StudioTableTools
              model={studioTable}
              locale={locale}
              returnTo={customerHref}
              guardViewChange={transition.run}
              compact
            />
          )}
          {!tableLayout && preferences.saveError && (
            <Alert kind="error">
              <Button
                type="button"
                variant="outline"
                onClick={() => preferences.update(preferences.view)}
              >
                {L(
                  "Spaltenansicht erneut speichern",
                  "Retry saving the column view",
                )}
              </Button>
            </Alert>
          )}
          {!tableLayout && preferences.resource.error && (
            <Alert kind="error">
              <Button
                type="button"
                variant="outline"
                onClick={preferences.resource.refresh}
              >
                {L("Spaltenansicht erneut laden", "Reload the column view")}
              </Button>
            </Alert>
          )}
          {!studioEnabled && !groupEditor && feedback}
          {listWorkspace}
        </>
      )}
      {transition.dialog}
      {showCreate && (
        <CustomerCreateDialog
          key={addPartner ?? "new"}
          base={base}
          preselectedPartner={addPartner}
          onClose={closeCreate}
          onOpen={openCustomer}
          L={L}
        />
      )}
      {territories && owner && (
        <TerritoriesDialog
          path={base + "/customer-territories"}
          close={() => setTerritories(false)}
          changed={() => {
            customers.refresh();
            detail.refresh();
          }}
          L={L}
        />
      )}
      {numbering && owner && (
        <PartnerNumberingDialog
          path={base + "/customer-numbering"}
          title={L("Kundennummernkreis", "Customer numbering")}
          locale={locale}
          onClose={() => setNumbering(false)}
          onApplied={() => {
            customers.refresh();
            detail.refresh();
          }}
        />
      )}
      {groupEditor && (
        <Modal
          title={
            groupEditor === "new"
              ? L("Kundengruppe anlegen", "Create customer group")
              : L("Kundengruppe bearbeiten", "Edit customer group")
          }
          onClose={() => {
            if (!saving) setGroupEditor(null);
          }}
        >
          {feedback}
          <form className="grid gap-ods-12" onSubmit={submitGroup}>
            {groupEditor === "new" && (
              <label className="grid gap-ods-4">
                {L("Code", "Code")}
                <Input name="code" required maxLength={32} />
              </label>
            )}
            <label className="grid gap-ods-4">
              {L("Name", "Name")}
              <Input
                name="name"
                required
                maxLength={100}
                defaultValue={groupEditor === "new" ? "" : groupEditor.name}
              />
            </label>
            <label className="grid gap-ods-4">
              {L("Beschreibung", "Description")}
              <Input
                name="description"
                maxLength={300}
                defaultValue={
                  groupEditor === "new" ? "" : (groupEditor.description ?? "")
                }
              />
            </label>
            {groupEditor !== "new" && (
              <label className="flex items-center gap-ods-8">
                <input
                  name="active"
                  type="checkbox"
                  defaultChecked={groupEditor.active}
                />
                {L("Gruppe aktiv", "Group active")}
              </label>
            )}
            <Button type="submit" disabled={saving}>
              {L("Speichern", "Save")}
            </Button>
          </form>
        </Modal>
      )}
    </RecordWorkspace>
  );
}
