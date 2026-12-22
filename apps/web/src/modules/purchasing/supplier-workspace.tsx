"use client";

import { ErpPageStar } from "@/platform/erp/workspace";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { patch, put } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { PartnerNumberingDialog } from "@/platform/ui/partner-numbering-dialog";
import { PageHead } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import workspaceStyles from "@/platform/ui/master-detail-workspace.module.css";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import {
  studioNodeReachable,
  StudioLayoutRuntime,
  useStudioNavigation,
} from "@/platform/studio/layout-runtime";
import { findStudioField } from "@/platform/studio/layout-navigation";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { supplierColumn } from "../../../../../packages/schemas/src/purchasing";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import {
  supplierDetailStudioView,
  supplierListTable,
  supplierQuickStudioView,
  supplierStandardLayout,
  supplierStudioComponentIds,
  type SupplierStudioFieldKey,
} from "../../../../../packages/studio/src/purchasing-supplier";
import { SupplierProfileControl } from "./supplier-profile-controls";
import {
  supplierDraftPatch,
  type SupplierProfileDraft,
  type SupplierProfileValues,
} from "./supplier-profile-draft";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type {
  Supplier,
  SupplierGroup,
} from "../../../../../packages/schemas/src/purchasing";
import { SupplierImportPreview } from "./supplier-import-preview";
import { SupplierSources } from "./supplier-sources";
import { SupplierPriceRevision } from "./supplier-price-revision";
import { SupplierPriceLists } from "./supplier-price-lists";
import { SupplierDropshipping } from "./supplier-dropshipping";
import { SupplierOrderConditions } from "./supplier-order-conditions";
import { SupplierDocumentDirectory } from "./supplier-document";
import { SupplierStock } from "./supplier-stock";
import { SupplierFeeds } from "./supplier-feeds";
import {
  RegisterSupplierDialog,
  SupplierGroupDialog,
} from "./supplier-dialogs";
import {
  defaultView,
  label,
  purchasingError,
  useScopedResource,
  type Column,
  type Page,
} from "./requests";
import styles from "./supplier-workspace.module.css";

type Section =
  | "general"
  | "group"
  | "sources"
  | "dropshipping"
  | "order-conditions"
  | "document-options"
  | "stock"
  | "import"
  | "price-lists";
const nativeGeneralFields: readonly SupplierStudioFieldKey[] = [
  "number",
  "sequenceNumber",
  "legacyNumber",
  "ownCustomerNumber",
  "legalForm",
  "website",
  "defaultPurchaseCurrency",
  "defaultPaymentTermId",
  "defaultPaymentMethodId",
  "defaultLeadTimeDays",
  "active",
];
const quickSupplierLayout = (locale: "de" | "en") =>
  supplierStandardLayout(locale, "quick");
const detailSupplierLayout = (locale: "de" | "en") =>
  supplierStandardLayout(locale, "detail");
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function SupplierWorkspace() {
  const { project, identity } = useWorkspace();
  return <Workspace key={`${identity.user.id}:${project.id}`} />;
}

function Workspace() {
  const { project, identity, locale, canEdit, isOwner, revision } =
    useWorkspace();
  const visible = useDocumentVisible();
  const {
    modules: shellModules,
    partnerOverview: PartnerOverview,
    partnerHistories,
    features,
  } = useShell();
  const PartnerPurchasingHistory = partnerHistories?.purchasing;
  const studioEnabled = features?.studioSuppliers === true;
  const module = shellModules.find(({ id }) => id === "purchasing");
  const inventory = shellModules.find(({ id }) => id === "inventory");
  const access = module?.access;
  const purchasingAccess = useModuleAccess("purchasing");
  const canReadPurchasingDetails = purchasingAccess.write;
  const canWrite =
    module?.enabled !== false &&
    (access ? ["owner", "editor"].includes(access) : canEdit);
  const canManageGroups =
    module?.enabled !== false && (access ? access === "owner" : isOwner);
  const L = label(locale);
  const base = `/projects/${project.id}/purchasing`;
  const ordersHref = `/p/${encodeURIComponent(project.id)}/purchasing/orders`;
  const searchParams = useSearchParams();
  const supplierPartner = searchParams?.get("addSupplier");
  const initialPartnerId =
    supplierPartner && uuid.test(supplierPartner) ? supplierPartner : undefined;
  const requested = searchParams?.get("supplier");
  const requestedSource = searchParams?.get("source");
  const requestedPrice = searchParams?.get("price");
  const full = !!requested && uuid.test(requested);
  const priceRevision =
    full &&
    requestedSource &&
    requestedPrice &&
    uuid.test(requestedSource) &&
    uuid.test(requestedPrice)
      ? { source: requestedSource, price: requestedPrice }
      : null;
  const [selected, setSelected] = useState<string | null>(null);
  const activeId = full ? requested : selected;
  const [selectedSection, setSection] = useState<Section>("general");
  const linkedSources = full && searchParams?.get("section") === "sources";
  const priceListsAllowed =
    canReadPurchasingDetails && Boolean(inventory && moduleUsable(inventory));
  const canManageOrderConditions = purchasingAccess.owner;
  const crmAccess = useModuleAccess("crm");
  const inventoryAvailable = Boolean(inventory && moduleUsable(inventory));
  const [nativeLayout, setNativeLayout] = useState(false);
  const [feedRevision, setFeedRevision] = useState(0);
  const [errorField, setErrorField] = useState<SupplierStudioFieldKey>();
  const studioView = full ? supplierDetailStudioView : supplierQuickStudioView;
  const studioForm = useErpStudioLayout(
    project.id,
    studioEnabled && Boolean(activeId),
    studioView,
    locale,
    full ? detailSupplierLayout : quickSupplierLayout,
  );
  const activeStudioLayout =
    nativeLayout || linkedSources || priceRevision ? null : studioForm.layout;
  const canReadDocumentOptions = canReadPurchasingDetails && crmAccess.write;
  const section =
    priceRevision || linkedSources
      ? "sources"
      : (selectedSection === "price-lists" && !priceListsAllowed) ||
          (selectedSection === "order-conditions" &&
            !canManageOrderConditions) ||
          (selectedSection === "document-options" && !canReadDocumentOptions)
        ? "general"
        : selectedSection;
  const sections: { id: Section; label: string }[] = [
    { id: "general", label: L("Allgemein", "General") },
    { id: "group", label: L("Gruppe", "Group") },
    ...(canManageOrderConditions
      ? [
          {
            id: "order-conditions" as const,
            label: L("Bestellkonditionen", "Order conditions"),
          },
        ]
      : []),
    ...(canReadDocumentOptions
      ? [
          {
            id: "document-options" as const,
            label: L(
              "Bestellkontakte und Adressen",
              "Order contacts and addresses",
            ),
          },
        ]
      : []),
    { id: "sources", label: L("Bezugsquellen", "Sources") },
    { id: "dropshipping", label: L("Direktversand", "Dropshipping") },
    ...(priceListsAllowed
      ? [{ id: "price-lists" as const, label: L("Preislisten", "Price lists") }]
      : []),
    ...(canReadPurchasingDetails
      ? [{ id: "stock" as const, label: L("Fremdbestände", "Supplier stock") }]
      : []),
    ...(canWrite ? [{ id: "import" as const, label: "Import" }] : []),
  ];
  const [draft, setDraft] = useState<SupplierProfileDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const saveLock = useRef(false);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const listHeading = useRef<HTMLDivElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const [createOpen, setCreateOpen] = useState(Boolean(initialPartnerId));
  const [numbering, setNumbering] = useState(false);
  const [groupEditor, setGroupEditor] = useState<{
    group: SupplierGroup | null;
  } | null>(null);
  const [groupId, setGroupId] = useState("");
  const [groupPage, setGroupPage] = useState(1);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [localView, setLocalView] = useState<TableView<Column> | null>(null);
  const [preferenceError, setPreferenceError] = useState(false);
  const preferenceQueue = useRef(Promise.resolve());
  const preferencePath = `${base}/supplier-list-preference`;
  const [visitedList, setVisitedList] = useState(!full);
  if (!full && !visitedList) setVisitedList(true);
  const loadList = !studioEnabled || !full || visitedList;
  const studioTable = useStudioTable(
    project.id,
    supplierListTable.id,
    studioEnabled && loadList,
  );
  const studioTableLayout = studioTable.definition
    ? studioTable.layout
    : undefined;
  const preference = useScopedResource<{
    preference: TableView<Column> | null;
  }>(
    loadList && studioTable.ready && !studioTableLayout ? preferencePath : null,
  );
  const nativeView = localView ?? preference.data?.preference ?? defaultView;
  const studioSort = studioTableLayout?.sorting[0];
  const recognizedSort = supplierColumn.safeParse(studioSort?.id);
  const sortableColumns = supplierColumn.options.filter(
    (id) =>
      studioTable.definition?.sorts.some((sort) => sort.id === id) &&
      studioTableLayout?.columns.some(
        (column) => column.id === id && column.sortable !== false,
      ),
  );
  const canCustomizeSorting =
    studioTable.canSavePreferences &&
    studioTable.profile?.policy.tableSorting !== false;
  const view: TableView<Column> = studioTableLayout
    ? {
        columns: studioTable.columns.flatMap((column) => {
          const parsed = supplierColumn.safeParse(column.id);
          return parsed.success
            ? [{ id: parsed.data, visible: true, width: column.width }]
            : [];
        }),
        sort:
          recognizedSort.success &&
          studioSort &&
          sortableColumns.includes(recognizedSort.data)
            ? { id: recognizedSort.data, direction: studioSort.direction }
            : defaultView.sort,
      }
    : nativeView;

  const [appliedTableDefaults, setAppliedTableDefaults] = useState("");
  const tableDefaultsPending = Boolean(
    studioTableLayout && appliedTableDefaults !== studioTable.resetQueryKey,
  );
  const initializingStudioList =
    studioEnabled && (!studioTable.ready || tableDefaultsPending);
  useEffect(() => {
    if (!studioTable.ready || !studioTableLayout || !tableDefaultsPending)
      return;
    const defaults = studioTableFilterValues(studioTableLayout);
    const query = typeof defaults.q === "string" ? defaults.q : "";
    const state =
      defaults.state === "active" || defaults.state === "archived"
        ? defaults.state
        : "";
    setSearch(query);
    setQ(query);
    setStatus(state);
    setGroupId("");
    setPage(1);
    setAppliedTableDefaults(studioTable.resetQueryKey);
  }, [
    studioTableLayout,
    studioTable.ready,
    studioTable.resetQueryKey,
    tableDefaultsPending,
  ]);

  const listPath = new URLSearchParams({
    q,
    page: String(page),
    sort: view.sort.id,
    direction: view.sort.direction,
  });
  if (groupId) listPath.set("groupId", groupId);
  if (status) listPath.set("state", status);

  const groups = useScopedResource<Page<SupplierGroup>>(
    `${base}/supplier-groups?page=${groupPage}&pageSize=40`,
  );
  const list = useScopedResource<Page<Supplier>>(
    loadList &&
      studioTable.ready &&
      !tableDefaultsPending &&
      (studioTableLayout || preference.data || preference.error)
      ? `${base}/suppliers?${listPath}`
      : null,
  );
  const detail = useScopedResource<Supplier>(
    activeId ? `${base}/suppliers/${activeId}` : null,
  );
  const record = detail.data;
  const supplierOrders = canReadPurchasingDetails && record && (
    <Button asChild size="sm" variant="outline">
      <Link
        href={`${ordersHref}?${new URLSearchParams({ supplierId: record.id })}`}
      >
        {L("Bestellungen dieses Lieferanten", "Supplier purchase orders")}
      </Link>
    </Button>
  );
  const currentDraft = draft?.basis.id === activeId ? draft : null;
  const values = currentDraft
    ? { ...currentDraft.basis, ...currentDraft.changes }
    : record;
  const dirty = currentDraft !== null;
  function edit(changes: Partial<SupplierProfileValues>) {
    if (!record || !canWrite || isSaving) return;
    setDraft(
      currentDraft
        ? { ...currentDraft, changes: { ...currentDraft.changes, ...changes } }
        : { basis: record, changes },
    );
    setSaved(false);
  }

  function discard() {
    setDraft(null);
    setError(null);
    setErrorField(undefined);
    setSaved(false);
    if (detail.error) detail.refresh();
  }

  function focusError() {
    requestAnimationFrame(() => errorSummary.current?.focus());
  }

  async function save() {
    if (saveLock.current || !currentDraft || !canWrite || !record) return false;
    const result = supplierDraftPatch(currentDraft);
    if ("issue" in result) {
      const path =
        activeStudioLayout &&
        findStudioField(
          activeStudioLayout.nodes,
          `purchasing.supplier.${result.issue}`,
        );
      const reachable = path?.every((node) =>
        studioNodeReachable(node, studioAccess),
      );
      if (!reachable) {
        setNativeLayout(true);
        selectSection("general");
      }
      setErrorField(result.issue);
      const messages = {
        legalForm: L(
          "Gib eine Rechtsform mit höchstens 80 Zeichen ein.",
          "Enter a legal form with at most 80 characters.",
        ),
        website: L(
          "Gib eine HTTP- oder HTTPS-Adresse ohne Zugangsdaten ein.",
          "Enter an HTTP or HTTPS address without credentials.",
        ),
        defaultLeadTimeDays: L(
          "Gib eine ganze Anzahl Kalendertage zwischen 0 und 2147483647 ein.",
          "Enter a whole number of calendar days between 0 and 2147483647.",
        ),
      };
      setError(messages[result.issue]);
      if (!reachable) focusError();
      return false;
    }
    if (!result.patch) {
      discard();
      return true;
    }
    saveLock.current = true;
    setSaving(true);
    setError(null);
    setErrorField(undefined);
    try {
      await patch(`${base}/suppliers/${currentDraft.basis.id}`, result.patch);
      setDraft(null);
      setSaved(true);
      detail.refresh();
      list.refresh();
      return true;
    } catch (reason) {
      setError(purchasingError(reason, locale));
      focusError();
      return false;
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  const transition = useRecordTransition({
    dirty,
    saving: isSaving,
    save,
    discard,
    locale,
  });

  const crm = shellModules.find(({ id }) => id === "crm");
  const partnerHref =
    record && crm && moduleUsable(crm) && accessReaches(crm.access, "editor")
      ? `/p/${encodeURIComponent(project.id)}/crm/partners?partner=${record.partnerId}`
      : undefined;
  const sharedPartner = partnerHref && (
    <Button asChild size="sm" variant="outline">
      <Link href={partnerHref}>
        {L("Geschäftspartner öffnen", "Open business partner")}
      </Link>
    </Button>
  );

  useEffect(() => {
    if (!full || !record) return;
    detailTitle.current?.focus();
  }, [full, record?.id]);

  useEffect(() => {
    if (full || !returnFocus.current || list.loading || !list.data || !activeId)
      return;
    returnFocus.current = false;
    const row = tableRegion.current?.querySelector<HTMLButtonElement>(
      `[data-record-row-id="${CSS.escape(activeId)}"]`,
    );
    (row ?? listHeading.current)?.focus();
  }, [full, list.loading, list.data, activeId]);

  function closeRegistration() {
    setCreateOpen(false);
    if (!initialPartnerId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("addSupplier");
    window.history.replaceState(null, "", url);
  }

  function switchMode(next: string | null) {
    setNativeLayout(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("section");
    url.searchParams.delete("source");
    url.searchParams.delete("price");
    url.searchParams.delete("addSupplier");
    url.searchParams.delete("studioSection");
    url.searchParams.delete("studioTab");
    if (next) url.searchParams.set("supplier", next);
    else {
      url.searchParams.delete("supplier");
      returnFocus.current = true;
      setSelected(activeId);
    }
    window.history.pushState(null, "", url);
  }

  function selectSection(next: Section) {
    setSection(next);
    if (!priceRevision && !linkedSources) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("section");
    url.searchParams.delete("source");
    url.searchParams.delete("price");
    window.history.replaceState(null, "", url);
  }

  function selectRecord(id: string) {
    if (activeId === id) return;
    transition.run(() => {
      discard();
      setErrorField(undefined);
      setNativeLayout(false);
      setSection("general");
      setSelected(id);
    });
  }

  function changeView(next: TableView<Column>) {
    if (studioTableLayout) {
      if (canCustomizeSorting && sortableColumns.includes(next.sort.id)) {
        transition.run(() => {
          setPage(1);
          void studioTable.setSort([next.sort]).catch(() => undefined);
        });
      }
      return;
    }
    setLocalView(next);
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

  const groupItems = groups.data?.items ?? [];
  const groupNames = new Map(groupItems.map((group) => [group.id, group.name]));
  const persistentGroupName =
    !groupNames.has(groupId) && groupId
      ? groupId === record?.groupId
        ? record.groupName
        : L("Ausgewählte Gruppe", "Selected group")
      : null;
  const groupButtons = (
    <div className={styles.actions}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={L("Vorherige Gruppenseite", "Previous group page")}
        disabled={groupPage === 1}
        onClick={() => setGroupPage(groupPage - 1)}
      >
        ‹
      </Button>
      <span>{groupPage}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={L("Nächste Gruppenseite", "Next group page")}
        disabled={
          !groups.data ||
          groups.data.total <= groups.data.page * groups.data.pageSize
        }
        onClick={() => setGroupPage(groupPage + 1)}
      >
        ›
      </Button>
    </div>
  );

  const columns: TableColumn<Supplier, Column>[] = [
    {
      id: "name",
      label: L("Name", "Name"),
      primary: true,
      render: (row) => row.name,
    },
    {
      id: "number",
      label: L("Lieferantennr.", "Supplier no."),
      render: (row) => row.formattedNumber ?? row.number,
    },
    {
      id: "groupName",
      label: L("Gruppe", "Group"),
      render: (row) => row.groupName ?? "—",
    },
    {
      id: "active",
      label: L("Status", "Status"),
      render: ({ active }) => (
        <Badge tone={active ? "success" : "neutral"}>
          {active ? L("Aktiv", "Active") : L("Archiviert", "Archived")}
        </Badge>
      ),
    },
    {
      id: "ownCustomerNumber",
      label: L("Eigene Kundennr.", "Your customer no."),
      render: (row) => row.ownCustomerNumber ?? "—",
    },
  ];

  const groupContext = (
    <nav
      className={styles.context}
      aria-label={L("Lieferantengruppen", "Supplier groups")}
    >
      <div className={styles.contextLinks}>
        <Button
          type="button"
          variant={groupId ? "ghost" : "outline"}
          aria-pressed={!groupId}
          disabled={initializingStudioList}
          onClick={() => {
            setGroupId("");
            setPage(1);
          }}
        >
          {L("Alle Lieferanten", "All suppliers")}
        </Button>
        {groupItems.map((group) => (
          <Button
            type="button"
            key={group.id}
            variant={groupId === group.id ? "outline" : "ghost"}
            aria-pressed={groupId === group.id}
            disabled={initializingStudioList}
            onClick={() => {
              setGroupId(group.id);
              setPage(1);
            }}
          >
            {group.name}
            {!group.active && ` · ${L("archiviert", "archived")}`}
          </Button>
        ))}
      </div>
      <label className={styles.contextSelect}>
        <span className="field-label">
          {L("Lieferantengruppe", "Supplier group")}
        </span>
        <select
          className="input"
          value={groupId}
          disabled={initializingStudioList}
          onChange={(event) => {
            setGroupId(event.target.value);
            setPage(1);
          }}
        >
          <option value="">{L("Alle Lieferanten", "All suppliers")}</option>
          {persistentGroupName && (
            <option value={groupId}>{persistentGroupName}</option>
          )}
          {groupItems.map((group) => (
            <option value={group.id} key={group.id}>
              {group.name}
            </option>
          ))}
        </select>
      </label>
      {groups.error && (
        <Alert kind="error">{purchasingError(groups.error, locale)}</Alert>
      )}
      {(groupPage > 1 || (groups.data?.total ?? 0) > 40) && groupButtons}
      {canManageGroups && (
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => transition.run(() => setNumbering(true))}
          >
            {L("Lieferantennummernkreis", "Supplier numbering")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setGroupEditor({ group: null })}
          >
            {L("Gruppe anlegen", "Create group")}
          </Button>
          {groupItems
            .filter((group) => group.id === groupId)
            .map((group) => (
              <Button
                type="button"
                variant="outline"
                key={group.id}
                onClick={() => setGroupEditor({ group })}
              >
                {L("Gruppe bearbeiten", "Edit group")}
              </Button>
            ))}
        </>
      )}
    </nav>
  );

  const partnerOverview = record && PartnerOverview && (
    <PartnerOverview partnerId={record.partnerId} />
  );

  function canReadComponent(component: { id: string }) {
    switch (component.id) {
      case supplierStudioComponentIds.overview:
        return Boolean(PartnerOverview);
      case supplierStudioComponentIds.documents:
        return canReadDocumentOptions;
      case supplierStudioComponentIds.sources:
        return inventoryAvailable;
      case supplierStudioComponentIds.conditions:
        return canManageOrderConditions;
      case supplierStudioComponentIds.priceLists:
        return priceListsAllowed;
      case supplierStudioComponentIds.stock:
      case supplierStudioComponentIds.feeds:
        return canReadPurchasingDetails;
      case supplierStudioComponentIds.history:
        return Boolean(PartnerPurchasingHistory && canReadPurchasingDetails);
      case supplierStudioComponentIds.import:
        return canWrite;
      case supplierStudioComponentIds.dropshipping:
        return true;
      default:
        return false;
    }
  }

  const studioConditionValues = {
    "supplier.active": values?.active,
    "supplier.partnerBlocked": record?.blocked ?? false,
  };
  const studioAccess = {
    view: studioView,
    conditionValues: studioConditionValues,
    mode: canWrite ? ("edit" as const) : ("view" as const),
    canRead: () => true,
    canReadComponent,
    hasComponentLicense: (key: string) => {
      if (key === "module:crm") return Boolean(crm && moduleUsable(crm));
      if (key === "module:inventory") return inventoryAvailable;
      return false;
    },
  };
  const studioNavigation = useStudioNavigation({
    layout: activeStudioLayout,
    locale,
    viewKey: studioView.key,
    conditionValues: studioConditionValues,
    conditionSources: studioView.conditionSources,
    errorFieldId: errorField ? `purchasing.supplier.${errorField}` : undefined,
    canOpen: (node) => studioNodeReachable(node, studioAccess),
    syncUrl: full,
  });

  function refreshSupplier() {
    detail.refresh();
    list.refresh();
  }

  function renderPanel(id: string, configurable: boolean) {
    if (!record) return null;
    switch (id) {
      case supplierStudioComponentIds.overview:
        return partnerOverview;
      case supplierStudioComponentIds.documents:
        return (
          <SupplierDocumentDirectory
            key={record.id}
            path={
              visible ? `${base}/suppliers/${record.id}/document-options` : null
            }
            locale={locale}
          />
        );
      case supplierStudioComponentIds.sources:
        return (
          <SupplierSources
            key={record.id}
            base={base}
            supplier={record}
            canWrite={canWrite && (!configurable || full)}
            canReadPrices={canReadPurchasingDetails || (!access && canWrite)}
            studioEnabled={configurable}
          />
        );
      case supplierStudioComponentIds.conditions:
        return (
          <SupplierOrderConditions
            key={record.id}
            base={base}
            supplierId={record.id}
            active={record.active}
            visible={visible}
            onSaved={refreshSupplier}
          />
        );
      case supplierStudioComponentIds.dropshipping:
        return (
          <SupplierDropshipping
            key={record.id}
            base={base}
            supplierId={record.id}
            active={record.active}
            visible={visible}
            canManage={purchasingAccess.owner}
            onSaved={refreshSupplier}
          />
        );
      case supplierStudioComponentIds.priceLists:
        return (
          <SupplierPriceLists
            key={record.id}
            base={base}
            supplierId={record.id}
            visible={visible}
            canPublish={canWrite && record.active}
            studioEnabled={configurable}
          />
        );
      case supplierStudioComponentIds.stock:
        return (
          <SupplierStock
            key={record.id}
            base={base}
            supplier={record}
            canWrite={canWrite}
            studioEnabled={configurable}
            feedRevision={feedRevision}
          />
        );
      case supplierStudioComponentIds.feeds:
        return (
          <SupplierFeeds
            key={record.id}
            supplierPath={`${base}/suppliers/${record.id}`}
            supplierActive={record.active}
            onStockFetched={() => setFeedRevision((current) => current + 1)}
            showUnavailable
          />
        );
      case supplierStudioComponentIds.import:
        return (
          <SupplierImportPreview
            key={record.id}
            base={base}
            supplier={record}
            canWrite={canWrite}
          />
        );
      case supplierStudioComponentIds.history:
        return (
          PartnerPurchasingHistory && <PartnerPurchasingHistory
            key={record.id}
            partnerId={record.partnerId}
          />
        );
      default:
        return null;
    }
  }

  function renderField(
    field: SupplierStudioFieldKey,
    editable: boolean,
    title?: string,
    help?: string,
  ) {
    if (!record || !values) return null;
    return (
      <SupplierProfileControl
        key={field}
        field={field}
        title={title}
        help={help}
        record={record}
        values={values}
        edit={edit}
        base={base}
        locale={locale}
        visible={visible}
        canWrite={editable}
        saving={isSaving}
        groups={groupItems}
        groupError={groups.error}
        groupPager={
          groupPage > 1 || (groups.data?.total ?? 0) > 40 ? groupButtons : null
        }
      />
    );
  }

  const profileActions = (
    <>
      {error && (
        <div ref={errorSummary} tabIndex={-1}>
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {saved && (
        <Alert kind="success">
          {L("Lieferant gespeichert.", "Supplier saved.")}
        </Alert>
      )}
      {canWrite && (
        <div className={styles.actions}>
          <Button
            type={activeStudioLayout ? "button" : "submit"}
            disabled={!dirty || isSaving}
            onClick={activeStudioLayout ? () => void save() : undefined}
          >
            {L("Speichern", "Save")}
          </Button>
          {dirty && (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                discard();
                detail.refresh();
              }}
            >
              {L("Entwurf verwerfen", "Discard draft")}
            </Button>
          )}
        </div>
      )}
    </>
  );

  const nativePanel = {
    import: supplierStudioComponentIds.import,
    "document-options": supplierStudioComponentIds.documents,
    stock: supplierStudioComponentIds.stock,
    "order-conditions": supplierStudioComponentIds.conditions,
    dropshipping: supplierStudioComponentIds.dropshipping,
    "price-lists": supplierStudioComponentIds.priceLists,
    sources: supplierStudioComponentIds.sources,
    general: null,
    group: null,
  }[section];

  const editor = detail.error ? (
    <Alert kind="error">{purchasingError(detail.error, locale)}</Alert>
  ) : !record ||
    !values ||
    (studioEnabled &&
      studioForm.loading &&
      !nativeLayout &&
      !linkedSources &&
      !priceRevision) ? (
    <Loading label={L("Lädt …", "Loading…")} />
  ) : priceRevision ? (
    visible && (
      <SupplierPriceRevision
        key={`${record.id}:${priceRevision.source}:${priceRevision.price}:${revision}`}
        base={base}
        supplierId={record.id}
        sourceId={priceRevision.source}
        priceId={priceRevision.price}
        allowed={priceListsAllowed}
        onClose={() => {
          setNativeLayout(true);
          selectSection("sources");
        }}
      />
    )
  ) : activeStudioLayout ? (
    <>
      {profileActions}
      <StudioLayoutRuntime
        key={`${record.id}:${studioView.key}`}
        layout={activeStudioLayout}
        {...studioAccess}
        locale={locale}
        navigation={studioNavigation}
        retainPanels={full}
        errorFieldId={
          errorField ? `purchasing.supplier.${errorField}` : undefined
        }
        canWrite={() => canWrite}
        renderField={(node, field, editable) =>
          renderField(
            field.binding.slice("profile.".length) as SupplierStudioFieldKey,
            editable,
            node.label,
            node.helpText,
          )
        }
        renderComponent={(_node, component) => renderPanel(component.id, true)}
      />
    </>
  ) : nativePanel ? (
    renderPanel(nativePanel, false)
  ) : (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {section === "general" && partnerOverview}
      <div className={section === "general" ? styles.formGrid : styles.stack}>
        {(section === "general"
          ? nativeGeneralFields
          : (["groupId"] as const)
        ).map((field) => renderField(field, canWrite))}
      </div>
      {profileActions}
    </form>
  );

  function resetSupplierFilters() {
    setSearch("");
    setQ("");
    setStatus("");
    setGroupId("");
    setPage(1);
  }

  function searchSuppliers(event: FormEvent) {
    event.preventDefault();
    setQ(search.trim());
    setPage(1);
  }

  const supplierRoute = `/p/${encodeURIComponent(project.id)}/purchasing`;
  const returnTo =
    full && activeId
      ? `${supplierRoute}?supplier=${encodeURIComponent(activeId)}`
      : supplierRoute;
  const studioTools = studioEnabled &&
    studioForm.layout &&
    !priceRevision &&
    !linkedSources && (
      <>
        <ErpStudioLayoutTools
          projectId={project.id}
          viewKey={studioView.key}
          locale={locale}
          returnTo={returnTo}
          active={studioForm.active}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setNativeLayout(!nativeLayout);
            setErrorField(undefined);
          }}
        >
          {nativeLayout
            ? L("Studio-Layout", "Studio layout")
            : L("Standardeditor", "Standard editor")}
        </Button>
        <StudioProfilePicker projectId={project.id} locale={locale} />
      </>
    );

  const studioColumnSettings = new Map(
    studioTable.columns.map((column) => [column.id, column]),
  );
  const master = (
    <>
      <div ref={listHeading} tabIndex={-1}>
        <PageHead title={L("Lieferanten", "Suppliers")} description="">
          <ErpPageStar />
          {canReadPurchasingDetails && (
            <Button asChild variant="outline">
              <Link href={ordersHref}>
                {L("Bestellungen", "Purchase orders")}
              </Link>
            </Button>
          )}
          {canWrite && (
            <Button
              type="button"
              onClick={() => transition.run(() => setCreateOpen(true))}
            >
              {L("Lieferant anlegen", "Create supplier")}
            </Button>
          )}
        </PageHead>
      </div>
      <form className={styles.search} onSubmit={searchSuppliers}>
        <StudioNativeFilters
          filters={studioTableLayout?.filters}
          locale={locale}
        >
          <div key="q" className={styles.actions}>
            <label className={styles.field}>
              <span className="field-label">
                {L("Lieferanten suchen", "Find suppliers")}
              </span>
              <Input
                value={search}
                disabled={initializingStudioList}
                maxLength={120}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              disabled={initializingStudioList}
            >
              {L("Suchen", "Search")}
            </Button>
          </div>
          <label key="state" className={styles.field}>
            <span className="field-label">{L("Status", "Status")}</span>
            <select
              className="input"
              value={status}
              disabled={initializingStudioList}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{L("Alle", "All")}</option>
              <option value="active">{L("Aktiv", "Active")}</option>
              <option value="archived">{L("Archiviert", "Archived")}</option>
            </select>
          </label>
        </StudioNativeFilters>
      </form>
      {studioTableLayout && (
        <div className={styles.actions}>
          <StudioTableTools
            model={studioTable}
            locale={locale}
            returnTo={supplierRoute}
            guardViewChange={transition.run}
          />
          <StudioProfilePicker projectId={project.id} locale={locale} />
        </div>
      )}
      {!studioTableLayout && preferenceError && (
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
          <Button variant="outline" onClick={list.refresh}>
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      )}
      <div ref={tableRegion}>
        <ConfigurableTable
          label={L("Lieferanten", "Suppliers")}
          rows={list.data?.items ?? []}
          columns={
            studioTableLayout
              ? columns.map((column) => ({
                  ...column,
                  label:
                    studioColumnSettings.get(column.id)?.label ?? column.label,
                }))
              : columns
          }
          presentation={
            studioTableLayout
              ? {
                  id: supplierListTable.id,
                  className: studioTableClassName(studioTableLayout),
                  sortColumns: canCustomizeSorting ? sortableColumns : [],
                  columnStyle: (id) =>
                    studioColumnStyle(studioTable.columns, id),
                  pin: (id) => studioColumnSettings.get(id)?.pin,
                  format: (id) => studioColumnSettings.get(id)?.format,
                  align: (id) => {
                    const value = studioColumnSettings.get(id)?.align;
                    return value === "right"
                      ? "end"
                      : value === "left"
                        ? "start"
                        : value;
                  },
                }
              : undefined
          }
          defaults={defaultView}
          view={view}
          onViewChange={changeView}
          rowId={(row) => row.id}
          selectedId={activeId}
          onSelect={(row) => selectRecord(row.id)}
          loading={
            !studioTable.ready ||
            tableDefaultsPending ||
            preference.loading ||
            list.loading
          }
          locale={locale}
          scrollKey={`${project.id}:suppliers`}
          empty={
            list.error ? null : q || groupId || status ? (
              <Empty
                title={L(
                  "Keine Treffer für diese Filter",
                  "No matches for these filters",
                )}
              >
                <Button
                  type="button"
                  variant="outline"
                  onClick={resetSupplierFilters}
                >
                  {L("Filter zurücksetzen", "Reset filters")}
                </Button>
              </Empty>
            ) : (
              <Empty
                title={L("Noch keine Lieferanten angelegt", "No suppliers yet")}
              >
                {canWrite && (
                  <Button
                    type="button"
                    onClick={() => transition.run(() => setCreateOpen(true))}
                  >
                    {L("Ersten Lieferanten anlegen", "Create first supplier")}
                  </Button>
                )}
              </Empty>
            )
          }
        />
      </div>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          {L("Zurück", "Previous")}
        </Button>
        <span>
          {page}
          {list.data
            ? ` / ${Math.max(1, Math.ceil(list.data.total / list.data.pageSize))}`
            : ""}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={!list.data || list.data.total <= page * list.data.pageSize}
          onClick={() => setPage(page + 1)}
        >
          {L("Weiter", "Next")}
        </Button>
      </div>
    </>
  );

  const selectionOutsidePage = record &&
    !list.loading &&
    list.data &&
    !list.data.items.some((item) => item.id === activeId) && (
      <Alert>
        {L(
          "Die Auswahl liegt außerhalb der aktuellen Listenseite.",
          "The selection is outside the current list page.",
        )}
      </Alert>
    );

  function renderListWorkspace(master: ReactNode) {
    if (!studioEnabled)
      return (
        <>
          {master}
          {!activeId && Boolean(list.data?.items.length) && (
            <Empty title={L("Lieferanten auswählen", "Select a supplier")} />
          )}
          {activeId && (
            <ResizableRecordPane
              title={record?.name ?? L("Lieferant", "Supplier")}
              label={L("Höhe der Schnellansicht", "Quick view height")}
            >
              {selectionOutsidePage}
              {record && (
                <div className={`${styles.actions} ${workspaceStyles.detailActions}`}>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => switchMode(activeId)}
                  >
                    {L("Vollansicht öffnen", "Open full view")}
                  </Button>
                  {sharedPartner}
                  {supplierOrders}
                </div>
              )}
              <RecordTabs
                tabs={sections}
                active={section}
                onChange={setSection}
                label={L("Lieferantendetails", "Supplier details")}
              >
                {editor}
              </RecordTabs>
            </ResizableRecordPane>
          )}
        </>
      );
    return (
      <MasterDetailWorkspace
        scope={{
          workspaceId: project.workspaceId,
          projectId: project.id,
          userId: identity.user.id,
          viewKey: supplierQuickStudioView.key,
        }}
        locale={locale}
        master={master}
        detailLabel={L("Lieferanten-Schnellbearbeitung", "Supplier quick edit")}
        detailActive={Boolean(activeId)}
        detailAttention={error}
        detailTitle={record ? <strong>{record.name}</strong> : undefined}
        detail={
          activeId ? (
            <>
              {selectionOutsidePage}
              {record && (
                <div className={`${styles.actions} ${workspaceStyles.detailActions}`}>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => switchMode(activeId)}
                  >
                    {L("Vollansicht öffnen", "Open full view")}
                  </Button>
                  {sharedPartner}
                  {supplierOrders}
                  {studioTools}
                </div>
              )}
              {activeStudioLayout || studioForm.loading ? (
                editor
              ) : (
                <RecordTabs
                  tabs={sections}
                  active={section}
                  onChange={setSection}
                  label={L("Lieferantendetails", "Supplier details")}
                >
                  {editor}
                </RecordTabs>
              )}
            </>
          ) : (
            <Empty title={L("Lieferanten auswählen", "Select a supplier")} />
          )
        }
      />
    );
  }

  return (
    <RecordWorkspace
      navigation={
        full ? (
          <div className={styles.context}>
            <Button
              variant="outline"
              type="button"
              onClick={() => switchMode(null)}
            >
              {L("Zur Lieferantenliste", "Back to suppliers")}
            </Button>
            {activeStudioLayout ? (
              studioNavigation.rail
            ) : (
              <nav aria-label={L("Detailabschnitte", "Detail sections")}>
                <div className={styles.contextLinks}>
                  {sections.map((entry) => (
                    <Button
                      key={entry.id}
                      type="button"
                      variant={entry.id === section ? "outline" : "ghost"}
                      aria-current={entry.id === section ? "page" : undefined}
                      onClick={() => selectSection(entry.id)}
                    >
                      {entry.label}
                    </Button>
                  ))}
                </div>
                <label className={styles.contextSelect}>
                  <span className="field-label">
                    {L("Abschnitt", "Section")}
                  </span>
                  <select
                    className="input"
                    value={section}
                    onChange={(event) =>
                      selectSection(event.target.value as Section)
                    }
                  >
                    {sections.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
              </nav>
            )}
          </div>
        ) : (
          <div className={styles.stack}>{groupContext}</div>
        )
      }
    >
      <div className={styles.stack}>
        {full ? (
          <>
            <h1 className={styles.fullHeading} ref={detailTitle} tabIndex={-1}>
              {record?.name ?? L("Lieferant", "Supplier")}
            </h1>
            {record && (
              <div className={styles.actions}>
                <Badge>
                  {record.active
                    ? L("Lieferant aktiv", "Supplier active")
                    : L("Lieferant archiviert", "Supplier archived")}
                </Badge>
                {record.blocked && (
                  <Badge>
                    {L("Geschäftspartner gesperrt", "Business partner blocked")}
                  </Badge>
                )}
                {sharedPartner}
                {supplierOrders}
              </div>
            )}
            {record && studioTools && (
              <div className={styles.actions}>{studioTools}</div>
            )}
            {editor}
          </>
        ) : (
          renderListWorkspace(master)
        )}
        {transition.dialog}
        {numbering && canManageGroups && (
          <PartnerNumberingDialog
            path={base + "/supplier-numbering"}
            title={L("Lieferantennummernkreis", "Supplier numbering")}
            locale={locale}
            onClose={() => setNumbering(false)}
            onApplied={() => {
              detail.refresh();
              list.refresh();
            }}
          />
        )}
        {createOpen && canWrite && (
          <RegisterSupplierDialog
            base={base}
            locale={locale}
            initialPartnerId={initialPartnerId}
            onClose={closeRegistration}
            onOpen={(id) => {
              closeRegistration();
              setSelected(id);
              setSection("general");
              switchMode(id);
            }}
            onCreated={(created) => {
              discard();
              closeRegistration();
              setSelected(created.id);
              setSection("general");
              resetSupplierFilters();
              list.refresh();
              switchMode(created.id);
            }}
          />
        )}
        {groupEditor && (
          <SupplierGroupDialog
            base={base}
            locale={locale}
            group={groupEditor.group}
            onClose={() => setGroupEditor(null)}
            onSaved={() => {
              groups.refresh();
              list.refresh();
              detail.refresh();
              setGroupEditor(null);
            }}
          />
        )}
      </div>
    </RecordWorkspace>
  );
}
