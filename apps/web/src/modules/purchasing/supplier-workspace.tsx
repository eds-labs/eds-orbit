"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { BusinessWorkspaceNavigation } from "@/platform/shell/business-workspace-navigation";
import { useShell } from "@/platform/shell/shell-context";
import { PartnerNumberingDialog } from "@/platform/ui/partner-numbering-dialog";
import { PageHead } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import { CURRENCIES } from "@/platform/ui/money";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  leadTimeDays,
  supplierLegalForm,
  supplierWebsite,
  type Supplier,
  type SupplierGroup,
} from "../../../../../packages/schemas/src/purchasing";
import { SupplierImportPreview } from "./supplier-import-preview";
import { SupplierSources } from "./supplier-sources";
import { SupplierPriceRevision } from "./supplier-price-revision";
import { SupplierPriceLists } from "./supplier-price-lists";
import { SupplierDropshipping } from "./supplier-dropshipping";
import { SupplierOrderConditions } from "./supplier-order-conditions";
import { SupplierDocumentDirectory } from "./supplier-document";
import { SupplierStock } from "./supplier-stock";
import {
  PurchasePaymentTermChoice,
  usePurchasePaymentTerms,
} from "./purchase-payment-term-choice";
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
type Draft = Pick<
  Supplier,
  | "id"
  | "version"
  | "active"
  | "groupId"
  | "ownCustomerNumber"
  | "defaultPurchaseCurrency"
  | "defaultPaymentTermId"
  | "defaultPaymentMethodId"
  | "legalForm"
  | "website"
> & { defaultLeadTimeDays: string | number | null };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function SupplierWorkspace() {
  const { project, identity } = useWorkspace();
  return <Workspace key={`${identity.user.id}:${project.id}`} />;
}

function Workspace() {
  const { project, locale, canEdit, isOwner, revision } = useWorkspace();
  const visible = useDocumentVisible();
  const { modules: shellModules, partnerOverview: PartnerOverview } =
    useShell();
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
  const [draft, setDraft] = useState<Draft | null>(null);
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
  const preference = useScopedResource<{
    preference: TableView<Column> | null;
  }>(preferencePath);
  const view = localView ?? preference.data?.preference ?? defaultView;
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
    preference.data || preference.error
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
  const values = draft?.id === activeId ? draft : record;
  const dirty = draft !== null && draft.id === activeId;
  const paymentChoicesEnabled =
    visible && section === "general" && Boolean(values) && canWrite;
  const paymentTerms = usePurchasePaymentTerms({
    base,
    supplierId: activeId ?? "",
    currentId: values?.defaultPaymentTermId,
    enabled: paymentChoicesEnabled,
  });
  const paymentMethods = usePurchasePaymentTerms({
    base,
    supplierId: activeId ?? "",
    currentId: values?.defaultPaymentMethodId,
    enabled: paymentChoicesEnabled,
    kind: "method",
  });

  function edit(changes: Partial<Draft>) {
    if (!values) return;
    const {
      id,
      version,
      active,
      groupId,
      ownCustomerNumber,
      defaultPurchaseCurrency,
      defaultPaymentTermId,
      defaultPaymentMethodId,
      legalForm,
      website,
      defaultLeadTimeDays,
    } = values;
    setDraft({
      id,
      version,
      active,
      groupId,
      ownCustomerNumber,
      defaultPurchaseCurrency,
      defaultPaymentTermId,
      defaultPaymentMethodId,
      legalForm,
      website,
      defaultLeadTimeDays,
      ...changes,
    });
    setSaved(false);
  }

  function discard() {
    setDraft(null);
    setError(null);
    setSaved(false);
    if (detail.error) detail.refresh();
  }

  async function save() {
    if (
      saveLock.current ||
      !draft ||
      draft.id !== activeId ||
      !canWrite ||
      !record
    )
      return false;
    const legalForm = draft.legalForm?.trim() || null;
    const website = draft.website?.trim() || null;
    const rawLeadTime = String(draft.defaultLeadTimeDays ?? "").trim();
    const defaultLeadTimeDays = rawLeadTime === "" ? null : Number(rawLeadTime);
    const invalidLeadTime =
      defaultLeadTimeDays !== null &&
      (!/^\d+$/.test(rawLeadTime) ||
        !leadTimeDays.safeParse(defaultLeadTimeDays).success);
    const invalidLegalForm =
      legalForm !== null && !supplierLegalForm.safeParse(legalForm).success;
    const invalidWebsite =
      website !== null && !supplierWebsite.safeParse(website).success;
    if (invalidLegalForm || invalidWebsite || invalidLeadTime) {
      selectSection("general");
      setError(
        invalidLegalForm
          ? L(
              "Gib eine Rechtsform mit höchstens 80 Zeichen ein.",
              "Enter a legal form with at most 80 characters.",
            )
          : invalidWebsite
            ? L(
                "Gib eine HTTP- oder HTTPS-Adresse ohne Zugangsdaten ein.",
                "Enter an HTTP or HTTPS address without credentials.",
              )
            : L(
                "Gib eine ganze Anzahl Kalendertage zwischen 0 und 2147483647 ein.",
                "Enter a whole number of calendar days between 0 and 2147483647.",
              ),
      );
      requestAnimationFrame(() => errorSummary.current?.focus());
      return false;
    }
    saveLock.current = true;
    setSaving(true);
    setError(null);
    try {
      await patch(`${base}/suppliers/${draft.id}`, {
        version: draft.version,
        active: draft.active,
        groupId: draft.groupId,
        ownCustomerNumber: draft.ownCustomerNumber?.trim() || null,
        ...(legalForm !== record.legalForm ? { legalForm } : {}),
        ...(website !== record.website ? { website } : {}),
        ...(draft.defaultPurchaseCurrency !== record.defaultPurchaseCurrency
          ? { defaultPurchaseCurrency: draft.defaultPurchaseCurrency }
          : {}),
        ...(draft.defaultPaymentTermId !== record.defaultPaymentTermId
          ? { defaultPaymentTermId: draft.defaultPaymentTermId }
          : {}),
        ...(draft.defaultPaymentMethodId !== record.defaultPaymentMethodId
          ? { defaultPaymentMethodId: draft.defaultPaymentMethodId }
          : {}),
        ...(defaultLeadTimeDays !== record.defaultLeadTimeDays
          ? { defaultLeadTimeDays }
          : {}),
      });
      setDraft(null);
      setSaved(true);
      detail.refresh();
      list.refresh();
      return true;
    } catch (reason) {
      setError(purchasingError(reason, locale));
      requestAnimationFrame(() => errorSummary.current?.focus());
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
    const url = new URL(window.location.href);
    url.searchParams.delete("section");
    url.searchParams.delete("source");
    url.searchParams.delete("price");
    url.searchParams.delete("addSupplier");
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
      setSection("general");
      setSelected(id);
    });
  }

  function changeView(next: TableView<Column>) {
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

  const editor = detail.error ? (
    <Alert kind="error">{purchasingError(detail.error, locale)}</Alert>
  ) : !record || !values ? (
    <Loading label={L("Lädt …", "Loading…")} />
  ) : section === "import" && canWrite ? (
    <SupplierImportPreview
      key={record.id}
      base={base}
      supplier={record}
      canWrite={canWrite}
    />
  ) : section === "document-options" && canReadDocumentOptions ? (
    <SupplierDocumentDirectory
      key={record.id}
      path={visible ? `${base}/suppliers/${record.id}/document-options` : null}
      locale={locale}
    />
  ) : section === "stock" && canReadPurchasingDetails ? (
    <SupplierStock
      key={record.id}
      base={base}
      supplier={record}
      canWrite={canWrite}
    />
  ) : priceRevision ? (
    visible && (
      <SupplierPriceRevision
        key={`${record.id}:${priceRevision.source}:${priceRevision.price}:${revision}`}
        base={base}
        supplierId={record.id}
        sourceId={priceRevision.source}
        priceId={priceRevision.price}
        allowed={
          canReadPurchasingDetails &&
          Boolean(inventory && moduleUsable(inventory))
        }
        onClose={() => selectSection("sources")}
      />
    )
  ) : section === "order-conditions" && canManageOrderConditions ? (
    <SupplierOrderConditions
      key={record.id}
      base={base}
      supplierId={record.id}
      active={record.active}
      visible={visible}
      onSaved={() => {
        detail.refresh();
        list.refresh();
      }}
    />
  ) : section === "dropshipping" ? (
    <SupplierDropshipping
      key={record.id}
      base={base}
      supplierId={record.id}
      active={record.active}
      canManage={purchasingAccess.owner}
      visible={visible}
      onSaved={() => {
        detail.refresh();
        list.refresh();
      }}
    />
  ) : section === "price-lists" && priceListsAllowed ? (
    <SupplierPriceLists
      key={record.id}
      base={base}
      supplierId={record.id}
      canPublish={canWrite && record.active}
      visible={visible}
    />
  ) : section === "sources" ? (
    <SupplierSources
      key={record.id}
      base={base}
      supplier={record}
      canWrite={canWrite}
    />
  ) : (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {section === "general" ? (
        <div className={styles.formGrid}>
          <div className={styles.field}>
            <span className="field-label">
              {L("Lieferantennummer", "Supplier number")}
            </span>
            <span>{record.formattedNumber ?? record.number}</span>
          </div>
          {record.formattedNumber && (
            <div className={styles.field}>
              <span className="field-label">
                {L("Laufende Nummer", "Sequence number")}
              </span>
              <span>{record.number}</span>
            </div>
          )}
          {record.legacyNumber && (
            <div className={styles.field}>
              <span className="field-label">
                {L("Altnummer", "Legacy number")}
              </span>
              <span className="wrap-anywhere">{record.legacyNumber}</span>
            </div>
          )}
          <label className={styles.field}>
            <span className="field-label">
              {L(
                "Eigene Kundennummer beim Lieferanten",
                "Your customer number with the supplier",
              )}
            </span>
            <Input
              readOnly={!canWrite}
              disabled={isSaving}
              value={values.ownCustomerNumber ?? ""}
              maxLength={80}
              onChange={(event) =>
                edit({ ownCustomerNumber: event.target.value })
              }
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Rechtsform des Lieferanten", "Supplier legal form")}
            </span>
            <Input
              readOnly={!canWrite}
              disabled={isSaving}
              value={values.legalForm ?? ""}
              maxLength={80}
              onChange={(event) => edit({ legalForm: event.target.value })}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Website des Lieferanten", "Supplier website")}
            </span>
            <Input
              type="url"
              readOnly={!canWrite}
              disabled={isSaving}
              value={values.website ?? ""}
              maxLength={2048}
              onChange={(event) => edit({ website: event.target.value })}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Standard-Einkaufswährung", "Default purchase currency")}
            </span>
            <select
              className="input"
              disabled={!canWrite || isSaving}
              value={values.defaultPurchaseCurrency ?? ""}
              onChange={(event) =>
                edit({
                  defaultPurchaseCurrency: event.currentTarget.value || null,
                })
              }
            >
              <option value="">{L("Nicht festgelegt", "Not set")}</option>
              {CURRENCIES.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </label>
          <PurchasePaymentTermChoice
            label={L("Standard-Zahlungsziel", "Default payment term")}
            locale={locale}
            value={values.defaultPaymentTermId}
            options={paymentTerms}
            disabled={isSaving}
            change={
              canWrite
                ? (id) => edit({ defaultPaymentTermId: id ?? null })
                : undefined
            }
          />
          <PurchasePaymentTermChoice
            kind="method"
            label={L("Standard-Zahlungsart", "Default payment method")}
            locale={locale}
            value={values.defaultPaymentMethodId}
            options={paymentMethods}
            disabled={isSaving}
            change={
              canWrite
                ? (id) => edit({ defaultPaymentMethodId: id ?? null })
                : undefined
            }
          />
          <label className={styles.field}>
            <span className="field-label">
              {L(
                "Standardlieferzeit (Kalendertage)",
                "Standard lead time (calendar days)",
              )}
            </span>
            <Input
              inputMode="numeric"
              readOnly={!canWrite}
              disabled={isSaving}
              value={values.defaultLeadTimeDays ?? ""}
              placeholder={L("Nicht festgelegt", "Not set")}
              maxLength={10}
              onChange={(event) =>
                edit({ defaultLeadTimeDays: event.target.value })
              }
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">{L("Status", "Status")}</span>
            <select
              className="input"
              disabled={!canWrite || isSaving}
              value={values.active ? "active" : "archived"}
              onChange={(event) =>
                edit({ active: event.target.value === "active" })
              }
            >
              <option value="active">{L("Aktiv", "Active")}</option>
              <option value="archived">{L("Archiviert", "Archived")}</option>
            </select>
          </label>
        </div>
      ) : (
        <div className={styles.stack}>
          <label className={styles.field}>
            <span className="field-label">
              {L("Lieferantengruppe", "Supplier group")}
            </span>
            <select
              className="input"
              value={values.groupId ?? ""}
              disabled={!canWrite || isSaving}
              onChange={(event) =>
                edit({ groupId: event.target.value || null })
              }
            >
              <option value="">{L("Keine Gruppe", "No group")}</option>
              {values.groupId && !groupNames.has(values.groupId) && (
                <option value={values.groupId}>
                  {values.groupId === record.groupId
                    ? record.groupName
                    : L("Ausgewählte Gruppe", "Selected group")}
                </option>
              )}
              {groupItems.map((group) => (
                <option
                  key={group.id}
                  value={group.id}
                  disabled={!group.active && values.groupId !== group.id}
                >
                  {group.name}
                  {!group.active && ` · ${L("archiviert", "archived")}`}
                </option>
              ))}
            </select>
          </label>
          {groups.error && (
            <Alert kind="error">{purchasingError(groups.error, locale)}</Alert>
          )}
          {(groupPage > 1 || (groups.data?.total ?? 0) > 40) && groupButtons}
        </div>
      )}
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
          <Button type="submit" disabled={!dirty || isSaving}>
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

  const partnerOverview = section === "general" &&
    record &&
    PartnerOverview && <PartnerOverview partnerId={record.partnerId} />;

  return (
    <RecordWorkspace
      navigation={
        full ? (
          <nav
            className={styles.context}
            aria-label={L("Detailabschnitte", "Detail sections")}
          >
            <Button
              variant="outline"
              type="button"
              onClick={() => switchMode(null)}
            >
              {L("Zur Lieferantenliste", "Back to suppliers")}
            </Button>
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
              <span className="field-label">{L("Abschnitt", "Section")}</span>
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
        ) : (
          <div className={styles.stack}>
            <BusinessWorkspaceNavigation activeKey="purchasing-suppliers" />
            {groupContext}
          </div>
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
            {partnerOverview}
            {editor}
          </>
        ) : (
          <>
            <div ref={listHeading} tabIndex={-1}>
              <PageHead title={L("Lieferanten", "Suppliers")} description="">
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
              <label className={styles.field}>
                <span className="field-label">
                  {L("Lieferanten suchen", "Find suppliers")}
                </span>
                <Input
                  value={search}
                  maxLength={120}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <Button type="submit" variant="outline">
                {L("Suchen", "Search")}
              </Button>
              <label className={styles.field}>
                <span className="field-label">{L("Status", "Status")}</span>
                <select
                  className="input"
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">{L("Alle", "All")}</option>
                  <option value="active">{L("Aktiv", "Active")}</option>
                  <option value="archived">
                    {L("Archiviert", "Archived")}
                  </option>
                </select>
              </label>
            </form>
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
                <Button variant="outline" onClick={list.refresh}>
                  {L("Erneut versuchen", "Try again")}
                </Button>
              </Alert>
            )}
            <div ref={tableRegion}>
              <ConfigurableTable
                label={L("Lieferanten", "Suppliers")}
                rows={list.data?.items ?? []}
                columns={columns}
                defaults={defaultView}
                view={view}
                onViewChange={changeView}
                rowId={(row) => row.id}
                selectedId={activeId}
                onSelect={(row) => selectRecord(row.id)}
                loading={preference.loading || list.loading}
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
                      title={L(
                        "Noch keine Lieferanten angelegt",
                        "No suppliers yet",
                      )}
                    >
                      {canWrite && (
                        <Button
                          type="button"
                          onClick={() =>
                            transition.run(() => setCreateOpen(true))
                          }
                        >
                          {L(
                            "Ersten Lieferanten anlegen",
                            "Create first supplier",
                          )}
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
                disabled={
                  !list.data || list.data.total <= page * list.data.pageSize
                }
                onClick={() => setPage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
            {!activeId && Boolean(list.data?.items.length) && (
              <Empty title={L("Lieferanten auswählen", "Select a supplier")} />
            )}
            {activeId && (
              <ResizableRecordPane
                title={record?.name ?? L("Lieferant", "Supplier")}
                label={L("Höhe der Schnellansicht", "Quick view height")}
              >
                {record &&
                  !list.loading &&
                  list.data &&
                  !list.data.items.some((item) => item.id === activeId) && (
                    <Alert>
                      {L(
                        "Die Auswahl liegt außerhalb der aktuellen Listenseite.",
                        "The selection is outside the current list page.",
                      )}
                    </Alert>
                  )}
                {record && (
                  <div className={styles.actions}>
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
                  {partnerOverview}
                  {editor}
                </RecordTabs>
              </ResizableRecordPane>
            )}
          </>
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
