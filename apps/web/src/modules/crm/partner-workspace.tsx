"use client";

import { ErpPageStar } from "@/platform/erp/workspace";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, patch, post, put, useResource } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import { PartnerQuickStudio, usePartnerQuickLayout } from "./partner-quick-studio";
import { quickPartnerStudioViewKey } from "../../../../../packages/studio/src/crm-quick.ts";
import { StudioProfilePicker, StudioProfileSource, useProfiledStudioPath } from "@/platform/studio/profile-runtime";
import { studioPersonalViewHref } from "@/platform/studio/paths";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";
import { studioDetailPath } from "@/platform/studio/api";
import {
  StudioTableCell,
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table.ts";
import { partnerListTable } from "../../../../../packages/studio/src/table-references.ts";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { partnerTableDefaults, type PartnerStatus, type PartnerView } from "./partner-table-layout";
import { studioViewHref } from "@/platform/studio/paths";
import {
  findStudioField,
  visibleStudioNode,
} from "@/platform/studio/layout-navigation";
import {
  studioNodeReachable,
  useStudioNavigation,
} from "@/platform/studio/layout-runtime";
import {
  localizePartnerContactStandard,
  partnerContactFieldId,
  partnerContactStudioView,
  type PartnerContactFieldId,
} from "../../../../../packages/studio/src/crm.ts";
import {
  studioFieldVisible,
  validateStudioLayout,
  type StudioField,
} from "../../../../../packages/studio/src/layout.ts";
import { accessReaches } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { useFinanceAccess } from "./access";
import { PartnerProfiles } from "./partner-profiles";
import { PartnerChangeHistory } from "./partner-change-history";
import { PartnerNotes } from "./partner-notes";
import { PartnerCalendarHistory } from "./partner-calendar-history";
import { PartnerContractHistory } from "./partner-contract-history";
import { PartnerFinanceHistory } from "./partner-finance-history";
import { PartnerLogisticsHistory } from "./partner-logistics-history";
import { PartnerPurchasingHistory } from "./partner-purchasing-history";
import { PartnerSalesHistory } from "./partner-sales-history";
import { PartnerSupportHistory } from "./partner-support-history";
import { PartnerTaxIdentifiers } from "./partner-tax-identifiers";
import { PartnerWorkHistory } from "./partner-work-history";
import {
  childLabel,
  newPartnerDraft,
  partnerChange,
  partnerContactConditions,
  partnerContactDraftIssues,
  PartnerEditor,
  type Draft,
  type Partner,
  type PartnerRow,
  type Section,
} from "./partner-editor";
import styles from "./partner-workspace.module.css";

const columns = ["name", "kind", "roles", "blockedAt", "updatedAt"] as const;
type Column = (typeof columns)[number];
type PartnerSection =
  | Section
  | "sales"
  | "finance"
  | "tax"
  | "logistics"
  | "contracts"
  | "support"
  | "changes"
  | "purchasing"
  | "tasks"
  | "calendar"
  | "conversation"
  | "customer_internal"
  | "supplier_internal";
function isPartnerColumn(id: string): id is Column {
  return columns.some((column) => column === id);
}
const defaults: TableView<Column> = {
  columns: columns.map((id) => ({
    id,
    visible: true,
    width: id === "name" ? 260 : 135,
  })),
  sort: { id: "name", direction: "asc" },
};

function usePartnerPreferences(path: string, enabled: boolean) {
  const resource = useResource<{ preference: TableView<Column> | null }>(enabled ? path : null);
  const [optimistic, setOptimistic] = useState<TableView<Column> | null>(null);
  const [failure, setFailure] = useState(false);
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
              ({ id }) => !saved.columns.some((c) => c.id === id),
            ),
          ],
          sort: columns.includes(saved.sort.id) ? saved.sort : defaults.sort,
        }
      : defaults);

  function update(next: TableView<Column>) {
    setOptimistic(next);
    setFailure(false);
    const revision = ++serial.current;
    queue.current = queue.current.then(async () => {
      if (revision !== serial.current) return;
      try {
        await put(path, { preference: next });
      } catch {
        if (revision === serial.current) setFailure(true);
      }
    });
  }
  return {
    view,
    update,
    failure,
    readFailure: resource.error,
    ready: Boolean(resource.data || resource.error),
    refresh: resource.refresh,
  };
}

type Choice<Id extends string> = { id: Id; label: string };
type ChoiceGroup<Id extends string> = {
  label?: string;
  choices: readonly Choice<Id>[];
};

function PartnerOptions<Id extends string>({
  groups,
}: {
  groups: readonly ChoiceGroup<Id>[];
}) {
  return groups.map(({ label, choices }) => {
    const options = choices.map(({ id, label }) => (
      <option key={id} value={id}>
        {label}
      </option>
    ));
    return label ? (
      <optgroup key={label} label={label}>
        {options}
      </optgroup>
    ) : (
      options
    );
  });
}

function PartnerNavigation<Id extends string>({
  label,
  groups,
  value,
  onChange,
}: {
  label: string;
  groups: readonly ChoiceGroup<Id>[];
  value: Id;
  onChange: (value: Id) => void;
}) {
  return (
    <nav aria-label={label}>
      <div className={styles.contextButtons}>
        {groups.map((group) => (
          <div className={styles.contextGroup} key={group.label ?? label}>
            {group.label && <span className="field-label">{group.label}</span>}
            <ul aria-label={group.label}>
              {group.choices.map((choice) => (
                <li key={choice.id}>
                  <Button
                    type="button"
                    className="w-full justify-start whitespace-normal text-start"
                    variant={choice.id === value ? "outline" : "ghost"}
                    aria-pressed={choice.id === value}
                    onClick={() => onChange(choice.id)}
                  >
                    {choice.label}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <label className={styles.contextSelect}>
        <span className="field-label">{label}</span>
        <select
          className="input"
          value={value}
          onChange={(event) => {
            const choice = groups
              .flatMap((group) => group.choices)
              .find(({ id }) => id === event.currentTarget.value);
            if (choice) onChange(choice.id);
          }}
        >
          <PartnerOptions groups={groups} />
        </select>
      </label>
    </nav>
  );
}

function contactWorkspaceHref(
  projectId: string,
  partnerId: string,
  contactId?: string,
  entryId?: string | null,
  tabId?: string | null,
) {
  const params = new URLSearchParams({
    partner: partnerId,
    section: "contacts",
  });
  if (contactId) params.set("contact", contactId);
  if (entryId) params.set("studioSection", entryId);
  if (tabId) params.set("studioTab", tabId);
  return `/p/${encodeURIComponent(projectId)}/crm/partners?${params}`;
}

const canReadContactStudioField = (field: StudioField) =>
  field.readPermission === "crm.read";

export function PartnerWorkspace() {
  const { project } = useWorkspace();
  const params = useSearchParams();
  const parameter = z.uuid().safeParse(params?.get("partner"));
  const section = params?.get("section");
  const initialSection: Section =
    section === "addresses" || section === "contacts" ? section : "identity";
  const partnerId = parameter.success ? parameter.data : null;
  const contact = z.uuid().safeParse(params?.get("contact"));
  const contactId =
    initialSection === "contacts" && contact.success ? contact.data : null;
  return (
    <ScopedWorkspace
      key={`${project.id}:${partnerId ?? ""}:${initialSection}:${contactId ?? ""}`}
      initialPartnerId={partnerId}
      initialSection={initialSection}
      initialContactId={contactId}
    />
  );
}

function ScopedWorkspace({
  initialPartnerId,
  initialSection,
  initialContactId,
}: {
  initialPartnerId: string | null;
  initialSection: Section;
  initialContactId: string | null;
}) {
  const { project, locale, identity } = useWorkspace();
  const { modules, features } = useShell();
  const quickEnabled = features?.studioQuickEdit === true;
  const { owner, write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/crm/partners`;
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<PartnerView>("all");
  const [status, setStatus] = useState<PartnerStatus>("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialPartnerId);
  const [full, setFull] = useState(initialPartnerId !== null);
  const quickLayout = usePartnerQuickLayout(project.id, quickEnabled && Boolean(selected) && !full);
  const studioEnabled = features?.studioTables === true;
  const studio = useStudioTable(project.id, partnerListTable.id, studioEnabled);
  const studioLayout = studioEnabled && studio.definition ? studio.layout : undefined;
  const preferences = usePartnerPreferences(base + "/list-preference", studio.ready && !studioLayout);
  const [appliedTableDefaults, setAppliedTableDefaults] = useState("");
  const tableDefaults = useMemo(
    () => studioLayout ? partnerTableDefaults(studioTableFilterValues(studioLayout)) : null,
    [studioLayout],
  );
  const tableDefaultsPending = Boolean(studioLayout && appliedTableDefaults !== studio.resetQueryKey);
  useEffect(() => {
    if (!studio.ready || !tableDefaultsPending || !tableDefaults) return;
    setInput(tableDefaults.q);
    setQ(tableDefaults.q);
    setView(tableDefaults.view);
    setStatus(tableDefaults.status);
    setPage(1);
    setAppliedTableDefaults(studio.resetQueryKey);
  }, [studio.ready, studio.resetQueryKey, tableDefaults, tableDefaultsPending]);

  const studioColumnsById = useMemo(
    () => new Map(studio.columns.map((column) => [column.id, column])),
    [studio.columns],
  );
  const studioSortableIds = (studio.definition?.sorts ?? [])
    .map(({ id }) => id)
    .filter((id): id is Column => isPartnerColumn(id) &&
      studioLayout?.columns.find((column) => column.id === id)?.sortable !== false);
  const studioSort = studioLayout?.sorting[0];
  const effectiveSort =
    studioLayout
      ? studioSort && isPartnerColumn(studioSort.id) && studioSortableIds.includes(studioSort.id)
        ? { id: studioSort.id, direction: studioSort.direction }
        : defaults.sort
      : preferences.view.sort;
  const effectiveView: TableView<Column> = {
    columns: studioLayout ? studio.columns.filter((column): column is typeof column & { id: Column } =>
      isPartnerColumn(column.id)) : preferences.view.columns,
    sort: effectiveSort,
  };
  const [requestedSection, setSection] = useState<PartnerSection | "more" | "studio-summary">(
    initialSection,
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [studioValidationRequested, setStudioValidationRequested] =
    useState(false);
  const [studioErrorFieldId, setStudioErrorFieldId] =
    useState<PartnerContactFieldId>();
  const [studioRepairLayout, setStudioRepairLayout] = useState(false);
  const linkedContactOpened = useRef(false);
  const [snapshot, setSnapshot] = useState<Partner | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<{
    id: string;
    section: "addresses" | "contacts";
    version: number;
  } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const locked = useRef(false);

  const filters = new URLSearchParams({
    q,
    page: String(page),
    sort: effectiveSort.id,
    direction: effectiveSort.direction,
  });
  if (view === "blocked") filters.set("status", "blocked");
  else {
    if (view !== "all") filters.set("role", view);
    if (studioLayout && status) filters.set("status", status);
  }
  const listPath = !studio.ready || tableDefaultsPending || (!studioLayout && !preferences.ready)
    ? null
    : base + "?" + filters;
  const list = useResource<{
    items: PartnerRow[];
    total: number;
    pageSize: number;
  }>(listPath);
  const detailPath = selected ? base + "/" + selected : null;
  const detail = useResource<Partner>(detailPath);
  const partner = detail.error
    ? null
    : snapshot?.id === selected
      ? snapshot
      : detail.path === detailPath
        ? detail.data
        : null;

  useEffect(() => {
    if (full) heading.current?.focus();
  }, [full]);

  function reportFailure(reason: unknown) {
    const code = reason instanceof ApiError ? reason.code : "";
    setError(
      code === "VERSION_CONFLICT"
        ? L(
            "Der Eintrag wurde inzwischen geändert. Dein Entwurf ist erhalten. Lade den Eintrag neu, um den Konflikt abzugleichen.",
            "This record changed. Your draft is still open. Reload the record to reconcile the conflict.",
          )
        : code === "PARTNER_NAME_CONFLICT"
          ? L(
              "Ein ähnlich benannter Partner existiert bereits.",
              "A similarly named partner already exists.",
            )
          : L(
              "Speichern fehlgeschlagen. Prüfe die Eingaben und versuche es erneut.",
              "Could not save. Check the fields and try again.",
            ),
    );
  }

  async function mutate<T>(task: () => Promise<T>, done: (value: T) => void) {
    if (locked.current) return false;
    locked.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      done(await task());
      setMessage(L("Gespeichert", "Saved"));
      list.refresh();
      return true;
    } catch (reason) {
      reportFailure(reason);
      return false;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  function resetStudioValidation() {
    setStudioValidationRequested(false);
    setStudioErrorFieldId(undefined);
    setStudioRepairLayout(false);
  }

  function discard() {
    setDraft(null);
    setError("");
    resetStudioValidation();
  }
  function save() {
    if (!draft || !partner || !detailPath) return Promise.resolve(false);
    if (studioDraft) {
      const issues = partnerContactDraftIssues(draft, locale);
      if (issues.length) {
        setError("");
        setStudioValidationRequested(true);
        focusStudioIssue(partnerContactFieldId(issues[0].key));
        return Promise.resolve(false);
      }
    }
    const change = partnerChange(draft, partner, studioDraft);
    if (
      change.operation === "update_identity" &&
      !("name" in change || "kind" in change || "blocked" in change)
    ) {
      discard();
      return Promise.resolve(true);
    }
    return mutate(
      () => patch<Partner>(detailPath, change),
      (next) => {
        setSnapshot(next);
        setDraft(null);
        resetStudioValidation();
      },
    );
  }
  const transition = useRecordTransition({
    dirty: Boolean(draft),
    saving,
    save,
    discard,
    locale,
  });

  function changeListContext(action: () => void) {
    if (quickEnabled) transition.run(action);
    else action();
  }

  function selectRecord(id: string) {
    if (id === selected) return;
    transition.run(() => {
      setSelected(id);
      setSnapshot(null);
      setError("");
      setMessage("");
      setSection(quickEnabled ? "studio-summary" : "identity");
    });
  }

  const core: Choice<Section>[] = [
    { id: "identity", label: L("Allgemein", "General") },
    { id: "addresses", label: L("Adressen", "Addresses") },
    { id: "contacts", label: L("Ansprechpartner", "Contacts") },
  ];
  function canOpenHistory(
    section: PartnerSection,
    moduleId: string,
    minAccess?: "editor",
  ) {
    // Keep an already open history on screen so its source can report lost access.
    const source = modules.find((module) => module.id === moduleId);
    return (
      requestedSection === section ||
      Boolean(source?.enabled && accessReaches(source.access, minAccess))
    );
  }
  const customerNotes = write && partner?.roles.includes("customer");
  const supplierNotes = write && partner?.roles.includes("supplier");
  const areaChoices: {
    label: string;
    choices: ReadonlyArray<
      Choice<PartnerSection> & { visible: boolean | undefined }
    >;
  }[] = [
    {
      label: L("Verkauf", "Sales"),
      choices: [
        {
          id: "sales",
          label: L("Vertriebshistorie", "Sales history"),
          visible: canOpenHistory("sales", "sales", "editor"),
        },
        {
          id: "customer_internal",
          label: L("Interne Kundenhinweise", "Internal customer notes"),
          visible: customerNotes,
        },
      ],
    },
    {
      label: L("Einkauf", "Purchasing"),
      choices: [
        {
          id: "purchasing",
          label: L("Einkaufshistorie", "Purchasing history"),
          visible: canOpenHistory("purchasing", "purchasing", "editor"),
        },
        {
          id: "supplier_internal",
          label: L("Interne Lieferantennotizen", "Internal supplier notes"),
          visible: supplierNotes,
        },
      ],
    },
    {
      label: L("Aktivitäten", "Activities"),
      choices: [
        {
          id: "conversation",
          label: L("Gesprächsnotizen", "Conversation notes"),
          visible: customerNotes,
        },
        {
          id: "support",
          label: L("Supporttickets", "Support tickets"),
          visible: canOpenHistory("support", "support"),
        },
        {
          id: "tasks",
          label: L("Aufgaben", "Tasks"),
          visible: canOpenHistory("tasks", "work"),
        },
        {
          id: "calendar",
          label: L("Termine", "Appointments"),
          visible: canOpenHistory("calendar", "collaboration"),
        },
      ],
    },
    {
      label: L("Belege & Dokumente", "Documents & records"),
      choices: [
        {
          id: "finance",
          label: L("Finanzhistorie", "Finance history"),
          visible: canOpenHistory("finance", "finance", "editor"),
        },
        {
          id: "logistics",
          label: L("Logistikhistorie", "Logistics history"),
          visible: canOpenHistory("logistics", "logistics", "editor"),
        },
        {
          id: "contracts",
          label: L("Vertragshistorie", "Contract history"),
          visible: canOpenHistory("contracts", "contracts", "editor"),
        },
      ],
    },
    {
      label: L("Verwaltung", "Administration"),
      choices: [
        {
          id: "tax",
          label: L("Steuerkennzeichen", "Tax identifiers"),
          visible: owner,
        },
        {
          id: "changes",
          label: L("Änderungshistorie", "Change history"),
          visible: owner,
        },
      ],
    },
  ];
  const otherGroups = areaChoices
    .map(({ label, choices }) => ({
      label,
      choices: choices.filter(({ visible }) => visible),
    }))
    .filter(({ choices }) => choices.length);
  const groups = [
    { label: L("Stammdaten", "Master data"), choices: core },
    ...otherGroups,
  ];
  const moreChoices = otherGroups.flatMap(({ choices }) => choices);
  const activeSection = [...core, ...moreChoices].find(
    ({ id }) => id === requestedSection,
  );
  const showMore =
    !full && requestedSection === "more" && otherGroups.length > 0;
  const showQuickStudio = quickEnabled && !full && requestedSection === "studio-summary";
  const section = showMore || showQuickStudio ? null : (activeSection?.id ?? "identity");
  const contactStudioPath = useProfiledStudioPath(project.id,
    features?.studioPartner &&
    full &&
    write &&
    partner &&
    section === "contacts"
      ? studioDetailPath(project.id, partnerContactStudioView.key) + "/active"
      : null);
  const contactStudio = useResource<{
    layout: unknown;
    source: "standard" | "published";
    canEdit: boolean;
    canEditPersonal?: boolean;
    personalHasSaved?: boolean;
    profile?: StudioProfileResolution;
  }>(contactStudioPath);
  const resolvedContactLayout = useMemo(() => {
    if (
      !contactStudioPath ||
      contactStudio.path !== contactStudioPath ||
      contactStudio.error ||
      !contactStudio.data
    )
      return null;
    const validated = validateStudioLayout(
      partnerContactStudioView,
      contactStudio.data.layout,
    );
    if (!validated.ok) return null;
    return contactStudio.data.source === "standard"
      ? localizePartnerContactStandard(validated.layout, locale)
      : validated.layout;
  }, [
    contactStudioPath,
    contactStudio.path,
    contactStudio.data,
    contactStudio.error,
    locale,
  ]);
  const studioDraft = Boolean(
    draft?.section === "contacts" && resolvedContactLayout,
  );
  const contactLayout = useMemo(
    () =>
      studioRepairLayout
        ? localizePartnerContactStandard(
            partnerContactStudioView.standardLayout,
            locale,
          )
        : resolvedContactLayout,
    [studioRepairLayout, locale, resolvedContactLayout],
  );
  const contactDraft = draft?.section === "contacts" ? draft : null;
  const draftKind = contactDraft?.fields.kind;
  const draftChannel = contactDraft?.fields.preferredChannel;
  const conditionValues = useMemo(
    () => partnerContactConditions(draftKind, draftChannel),
    [draftKind, draftChannel],
  );
  const contactMode = contactDraft?.recordId ? "edit" : "create";
  const canOpenStudioNode = useCallback(
    (node: Parameters<typeof studioNodeReachable>[0]) =>
      studioNodeReachable(node, {
        view: partnerContactStudioView,
        mode: contactMode,
        conditionValues,
        canRead: canReadContactStudioField,
      }),
    [conditionValues, contactMode],
  );
  const studioIssues =
    studioDraft && studioValidationRequested && draft
      ? partnerContactDraftIssues(draft, locale)
      : [];
  const activeStudioErrorFieldId = studioIssues.some(
    (issue) => partnerContactFieldId(issue.key) === studioErrorFieldId,
  )
    ? studioErrorFieldId
    : undefined;
  const studioNavigation = useStudioNavigation({
    layout: studioDraft ? contactLayout : null,
    locale,
    conditionValues,
    conditionSources: partnerContactStudioView.conditionSources,
    errorFieldId: activeStudioErrorFieldId,
    canOpen: canOpenStudioNode,
  });

  useEffect(() => {
    if (
      !features?.studioPartner ||
      !initialContactId ||
      !partner ||
      !write ||
      linkedContactOpened.current
    )
      return;
    linkedContactOpened.current = true;
    const contact = partner.contacts.find(({ id }) => id === initialContactId);
    if (contact) setDraft(newPartnerDraft(partner, "contacts", contact));
  }, [features?.studioPartner, initialContactId, partner, write]);

  function focusStudioIssue(fieldId: PartnerContactFieldId) {
    const path = contactLayout
      ? findStudioField(contactLayout.nodes, fieldId)
      : null;
    const leaf = path?.at(-1);
    const field = partnerContactStudioView.fields.find(
      ({ id }) => id === fieldId,
    );
    if (
      !path ||
      leaf?.kind !== "field" ||
      !field ||
      !studioFieldVisible(field, leaf, contactMode) ||
      !path.every((node) =>
        visibleStudioNode(
          node,
          conditionValues,
          partnerContactStudioView.conditionSources,
        ),
      )
    ) {
      setStudioRepairLayout(true);
    } else {
      studioNavigation.activateError(fieldId);
    }
    setStudioErrorFieldId(fieldId);
    // The shared renderer focuses after moving between panels. This also handles
    // choosing an already active issue while focus is on the summary button.
    requestAnimationFrame(() => {
      const form = document.querySelector("[data-crm-studio-editor]");
      const target = Array.from(
        form?.querySelectorAll<HTMLElement>("[data-studio-field]") ?? [],
      ).find((element) => element.dataset.studioField === fieldId);
      target?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    });
  }

  const quickTabs: Choice<Section | "more" | "studio-summary">[] = quickEnabled
    ? [{ id: "studio-summary", label: L("Studio-Übersicht", "Studio overview") }, ...core]
    : [...core];
  if (otherGroups.length)
    quickTabs.push({ id: "more", label: L("Weitere", "More") });
  const activeQuickTab = showQuickStudio ? "studio-summary" : core.find(({ id }) => id === section)?.id ?? "more";
  const contexts: { id: PartnerView; label: string }[] = [
    { id: "all", label: L("Alle Partner", "All partners") },
    { id: "customer", label: L("CRM-Etikett Kunde", "CRM label: customer") },
    {
      id: "supplier",
      label: L("CRM-Etikett Lieferant", "CRM label: supplier"),
    },
    {
      id: "multiple",
      label: L("Mehrere CRM-Etiketten", "Multiple CRM labels"),
    },
    { id: "blocked", label: L("Gesperrte Partner", "Blocked partners") },
  ];
  const listTitle = L("Geschäftspartner", "Business partners");
  const roleLabel = (role: string) =>
    role === "customer" ? L("Kunde", "Customer") : L("Lieferant", "Supplier");
  const kindLabel = (kind: PartnerRow["kind"]) =>
    kind === "business"
      ? L("Unternehmen", "Business")
      : kind === "person"
        ? L("Privatperson", "Individual")
        : "—";
  const statusLabel = (blocked: unknown) =>
    blocked ? L("Gesperrt", "Blocked") : L("Freigegeben", "Unblocked");
  const nativeColumns: TableColumn<PartnerRow, Column>[] = [
    {
      id: "name",
      label: L("Name", "Name"),
      primary: true,
      render: (row) => row.name,
    },
    {
      id: "kind",
      label: L("Typ", "Type"),
      render: (row) => kindLabel(row.kind),
    },
    {
      id: "roles",
      label: L("CRM-Etiketten", "CRM labels"),
      render: (row) => row.roles.map(roleLabel).join(", ") || "—",
    },
    {
      id: "blockedAt",
      label: L("Partnersperre", "Partner block"),
      render: (row) => statusLabel(row.blockedAt),
    },
    {
      id: "updatedAt",
      label: L("Geändert", "Updated"),
      render: (row) => new Date(row.updatedAt).toLocaleDateString(locale),
    },
  ];

  const tableColumns = studioLayout
    ? nativeColumns.map((column) => {
        const config = studioColumnsById.get(column.id);
        const metadata = studio.definition?.columns.find(({ id }) => id === column.id);
        return {
          ...column,
          label: config?.label ?? column.label,
          render: column.id === "updatedAt" && metadata
            ? (row: PartnerRow) => <StudioTableCell column={metadata} config={config} value={row.updatedAt} locale={locale} />
            : column.render,
        };
      })
    : nativeColumns;

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void mutate(
      () =>
        post<Partner>(base, {
          name: data.get("name"),
          kind: data.get("kind"),
          confirmDistinct: data.has("confirmDistinct"),
        }),
      (next) => {
        setCreating(false);
        setSelected(next.id);
        setSnapshot(next);
        setSection("identity");
      },
    );
  }

  const feedback = (
    <>
      {error && <Alert kind="error">{error}</Alert>}
      {message && <Alert kind="success">{message}</Alert>}
    </>
  );
  const editLabel = L("Bearbeiten", "Edit");
  const body =
    partner && section ? (
      <div className="min-w-0 space-y-4">
        {!creating && !removing && feedback}
        {section === "sales" ? (
          <PartnerSalesHistory partnerId={partner.id} collapsible={false} />
        ) : section === "finance" ? (
          <PartnerFinanceHistory partnerId={partner.id} />
        ) : section === "tax" ? (
          owner ? (
            <PartnerTaxIdentifiers
              key={partner.id}
              path={base + "/" + partner.id + "/tax-identifiers"}
              locale={locale}
              blocked={Boolean(partner.blockedAt)}
            />
          ) : null
        ) : section === "logistics" ? (
          <PartnerLogisticsHistory partnerId={partner.id} />
        ) : section === "contracts" ? (
          <PartnerContractHistory partnerId={partner.id} />
        ) : section === "support" ? (
          <PartnerSupportHistory partnerId={partner.id} />
        ) : section === "tasks" ? (
          <PartnerWorkHistory partnerId={partner.id} />
        ) : section === "calendar" ? (
          <PartnerCalendarHistory partnerId={partner.id} />
        ) : section === "purchasing" ? (
          <PartnerPurchasingHistory partnerId={partner.id} />
        ) : section === "conversation" ||
          section === "customer_internal" ||
          section === "supplier_internal" ? (
          <PartnerNotes
            key={`${partner.id}:${section}`}
            partnerId={partner.id}
            kind={section}
            blocked={Boolean(partner.blockedAt)}
          />
        ) : section === "changes" ? (
          owner ? (
            <PartnerChangeHistory partnerId={partner.id} />
          ) : null
        ) : draft?.section === section && write ? (
          <PartnerEditor
            draft={draft}
            locale={locale}
            saving={saving}
            onChange={setDraft}
            onSubmit={() => void save()}
            onCancel={discard}
            studio={
              studioDraft && contactLayout
                ? {
                    layout: contactLayout,
                    navigation: studioNavigation,
                    issues: studioIssues,
                    conditionValues,
                    errorFieldId: activeStudioErrorFieldId,
                    repairLayout: studioRepairLayout,
                    onFocusIssue: focusStudioIssue,
                  }
                : undefined
            }
          />
        ) : section === "identity" ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt>{L("Typ", "Type")}</dt>
                <dd>{kindLabel(partner.kind)}</dd>
              </div>
              <div>
                <dt>{L("CRM-Etiketten", "CRM labels")}</dt>
                <dd>{partner.roles.map(roleLabel).join(", ") || "—"}</dd>
              </div>
              <div>
                <dt>{L("Partnersperre", "Partner block")}</dt>
                <dd>{statusLabel(partner.blockedAt)}</dd>
              </div>
            </dl>
            <PartnerProfiles partnerId={partner.id} />
            {write && (
              <Button
                type="button"
                onClick={() =>
                  transition.run(() =>
                    setDraft(newPartnerDraft(partner, section)),
                  )
                }
              >
                {editLabel}
              </Button>
            )}
          </>
        ) : (
          <>
            {write && (
              <Button
                type="button"
                onClick={() =>
                  transition.run(() =>
                    setDraft(newPartnerDraft(partner, section)),
                  )
                }
              >
                {L("Hinzufügen", "Add")}
              </Button>
            )}
            {partner[section].length === 0 && (
              <p>{L("Keine CRM-Einträge vorhanden.", "No CRM records yet.")}</p>
            )}
            <ul className="space-y-2">
              {partner[section].map((child) => (
                <li
                  key={child.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3"
                >
                  <span className="break-all">
                    {childLabel(locale, section, child)}
                    {child.isDefault || child.preferred
                      ? L(" (Standard)", " (Default)")
                      : ""}
                  </span>
                  {write && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={
                          editLabel + " " + childLabel(locale, section, child)
                        }
                        onClick={() =>
                          transition.run(() =>
                            setDraft(newPartnerDraft(partner, section, child)),
                          )
                        }
                      >
                        {editLabel}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={
                          L("Entfernen", "Remove") +
                          " " +
                          childLabel(locale, section, child)
                        }
                        onClick={() =>
                          transition.run(() =>
                            setRemoving({
                              id: child.id,
                              section,
                              version: partner.version,
                            }),
                          )
                        }
                      >
                        {L("Entfernen", "Remove")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    ) : partner ? null : detail.error ? (
      <Alert kind="error">
        {L(
          "Partnerdaten konnten nicht geladen werden.",
          "Could not load partner details.",
        )}
      </Alert>
    ) : selected ? (
      <Loading />
    ) : (
      <Empty title={L("Partner auswählen", "Select a partner")} />
    );

  const quickContents = <RecordTabs
    tabs={quickTabs}
    active={activeQuickTab}
    onChange={(next) => {
      if (next !== activeQuickTab) {
        if (quickEnabled) transition.run(() => setSection(next));
        else setSection(next);
      }
    }}
    label={L("Partnerabschnitte", "Partner sections")}
  >
    {activeQuickTab === "more" && partner && (
      <label className={styles.moreSections}>
        <span className="field-label">{L("Weitere Partnerabschnitte", "More partner sections")}</span>
        <select className="input" value={section ?? ""} onChange={(event) => {
          const choice = moreChoices.find(({ id }) => id === event.currentTarget.value);
          if (quickEnabled) transition.run(() => setSection(choice?.id ?? "more"));
          else setSection(choice?.id ?? "more");
        }}>
          <option value="">{L("Abschnitt auswählen", "Choose a section")}</option>
          <PartnerOptions groups={otherGroups} />
        </select>
      </label>
    )}
    {partner && showQuickStudio ? <PartnerQuickStudio partner={partner} projectId={project.id} locale={locale} resource={quickLayout} /> : body}
  </RecordTabs>;
  const quickTitle = <div className="flex flex-wrap items-center gap-2">
    <strong>{partner?.name ?? L("Partner", "Partner")}</strong>
    <Button ref={openButton} type="button" variant="outline" disabled={!partner} onClick={() => {
      if (showQuickStudio) setSection("identity");
      setFull(true);
    }}>{L("Vollansicht", "Full record")}</Button>
  </div>;

  const renderWorkspace = (master: ReactNode) => quickEnabled ? <MasterDetailWorkspace
    scope={{ workspaceId: project.workspaceId, projectId: project.id, userId: identity.user.id, viewKey: quickPartnerStudioViewKey }}
    locale={locale}
    master={master}
    detail={selected ? quickContents : <Empty title={L("Partner auswählen", "Select a partner")} />}
    detailLabel={L("Partner-Schnelldetails", "Partner quick details")}
    detailTitle={selected ? quickTitle : undefined}
    detailActive={Boolean(selected)}
  /> : <>
    {master}
    {selected && <ResizableRecordPane title={quickTitle} label={L("Höhe der Detailansicht", "Resize record details")}>{quickContents}</ResizableRecordPane>}
  </>;

  return (
    <RecordWorkspace
      navigation={
        full ? (
          (studioDraft && studioNavigation.rail) || (
            <PartnerNavigation
              label={L("Partnerabschnitte", "Partner sections")}
              groups={groups}
              value={section ?? "identity"}
              onChange={(next) => {
                if (studioDraft && next !== section)
                  transition.run(() => setSection(next));
                else setSection(next);
              }}
            />
          )
        ) : (
          <div className="space-y-4">
            <PartnerNavigation
              label={L("Partneransichten", "Partner views")}
              groups={[{ choices: contexts }]}
              value={view}
              onChange={(next) => changeListContext(() => {
                setView(next);
                setStatus("");
                setPage(1);
              })}
            />
          </div>
        )
      }
    >
      {full ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const back = () => {
                  setFull(false);
                  requestAnimationFrame(() => openButton.current?.focus());
                };
                if (studioDraft) transition.run(back);
                else back();
              }}
            >
              {L("Zurück zur Liste", "Back to list")}
            </Button>
            {features?.studioProfiles && <StudioProfilePicker projectId={project.id} locale={locale} />}
            {partner && contactStudio.path === contactStudioPath && <StudioProfileSource profile={contactStudio.data?.profile}
              locale={locale} personalHref={contactStudio.data?.canEditPersonal || contactStudio.data?.personalHasSaved
                ? studioPersonalViewHref(project.id, partnerContactStudioView.key, contactWorkspaceHref(project.id, partner.id))
                : undefined} />}
            {!draft &&
              partner &&
              resolvedContactLayout &&
              contactStudio.data?.canEdit && (
                <Button asChild variant="outline">
                  <Link
                    href={studioViewHref(
                      project.id,
                      partnerContactStudioView.key,
                      contactWorkspaceHref(project.id, partner.id),
                    )}
                    prefetch={false}
                  >
                    {L("Layout bearbeiten", "Edit layout")}
                  </Link>
                </Button>
              )}
            {studioDraft && partner && draft?.recordId && (
              <Button asChild variant="outline">
                <Link
                  href={contactWorkspaceHref(
                    project.id,
                    partner.id,
                    draft.recordId,
                    studioNavigation.selectionId,
                    studioNavigation.tabFromLink,
                  )}
                  prefetch={false}
                >
                  {L(
                    "Direktlink zu diesem Kontaktbereich",
                    "Direct link to this contact section",
                  )}
                </Link>
              </Button>
            )}
          </div>
          <h1 ref={heading} tabIndex={-1} className={styles.recordTitle}>
            {partner?.name ?? listTitle}
          </h1>
          <h2>{activeSection?.label ?? core[0].label}</h2>
          {body}
        </>
      ) : renderWorkspace(
        <>
          <PageHead
            title={listTitle}
            description={L(
              "Gemeinsame Partneridentitäten und CRM-Stammdaten",
              "Shared partner identities and CRM master data",
            )}
          >
            <ErpPageStar />
            {features?.studioProfiles && <StudioProfilePicker projectId={project.id} locale={locale} />}
            {write && (
              <Button
                type="button"
                onClick={() =>
                  transition.run(() => {
                    setError("");
                    setCreating(true);
                  })
                }
              >
                {L("Partner anlegen", "Create partner")}
              </Button>
            )}
          </PageHead>
          <StudioNativeFilters filters={studioLayout?.filters} locale={locale}>
          <form key="q"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (input !== q || page !== 1) changeListContext(() => {
                setQ(input);
                setPage(1);
              });
            }}
          >
            <label className="grid flex-1 gap-1">
              {L("Partnersuche", "Search partners")}
              <Input
                type="search"
                value={input}
                maxLength={160}
                onChange={(event) => setInput(event.target.value)}
              />
            </label>
            <Button type="submit" variant="outline">
              {L("Suchen", "Search")}
            </Button>
          </form>
          {studioLayout && (
              <label key="status" className="grid gap-1">
                {L("Partnerstatus", "Partner status")}
                <select
                  className="input"
                  value={view === "blocked" ? "blocked" : status}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    changeListContext(() => {
                      if (view === "blocked") setView("all");
                      setStatus(value === "active" || value === "blocked" ? value : "");
                      setPage(1);
                    });
                  }}
                >
                  <option value="">{L("Alle", "All")}</option>
                  <option value="active">{L("Freigegeben", "Unblocked")}</option>
                  <option value="blocked">{L("Gesperrt", "Blocked")}</option>
                </select>
              </label>
          )}
          </StudioNativeFilters>
          {studioLayout && <StudioTableTools model={studio} locale={locale} returnTo={`/p/${project.id}/crm/partners`} guardViewChange={quickEnabled ? transition.run : undefined} />}
          {!studioLayout && preferences.failure && (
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
          {!studioLayout && preferences.readFailure && (
            <Alert kind="error">
              <Button
                type="button"
                variant="outline"
                onClick={preferences.refresh}
              >
                {L("Spaltenansicht erneut laden", "Reload the column view")}
              </Button>
            </Alert>
          )}
          {list.error ? (
            <Alert kind="error">
              <Button type="button" variant="outline" onClick={list.refresh}>
                {L("Partnerliste erneut laden", "Reload partners")}
              </Button>
            </Alert>
          ) : (
            <ConfigurableTable<PartnerRow, Column>
              label={listTitle}
              rows={list.path === listPath ? (list.data?.items ?? []) : []}
              columns={tableColumns}
              view={effectiveView}
              defaults={defaults}
              presentation={studioLayout ? {
              id: partnerListTable.id,
                className: studioTableClassName(studioLayout),
                sortColumns: studioSortableIds,
                columnStyle: (id) => studioColumnStyle(studio.columns, id),
                pin: (id) => studioColumnsById.get(id)?.pin,
                format: (id) => studioColumnsById.get(id)?.format,
                align: (id) => {
                  const align = studioColumnsById.get(id)?.align;
                  return align === "right" ? "end" : align === "left" ? "start" : align;
                },
              } : undefined}
              onViewChange={(next) => {
                const sortChanged = next.sort.id !== effectiveSort.id
                  || next.sort.direction !== effectiveSort.direction;
                const change = () => {
                  if (sortChanged) setPage(1);
                  if (studioLayout) {
                    if (studioSortableIds.includes(next.sort.id))
                      void studio.setSort([next.sort]).catch(() => undefined);
                  } else preferences.update(next);
                };
                if (sortChanged) changeListContext(change);
                else change();
              }}
              rowId={(row) => row.id}
              selectedId={selected}
              onSelect={(row) => selectRecord(row.id)}
              loading={list.loading || !listPath}
              locale={locale}
              scrollKey={listPath ?? undefined}
              empty={
                <Empty
                  title={L("Keine passenden Partner", "No matching partners")}
                />
              }
            />
          )}
          {list.data && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => changeListContext(() => setPage(page - 1))}
              >
                {L("Zurück", "Previous")}
              </Button>
              <span>
                {L("Seite", "Page")} {page} /{" "}
                {Math.max(
                  page,
                  Math.ceil(list.data.total / list.data.pageSize),
                )}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={page * list.data.pageSize >= list.data.total}
                onClick={() => changeListContext(() => setPage(page + 1))}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
          )}
        </>
      )}
      {transition.dialog}
      {creating && (
        <Modal
          title={L("Partner anlegen", "Create partner")}
          onClose={() => {
            if (!saving) {
              setCreating(false);
              setError("");
            }
          }}
        >
          {feedback}
          <form className="space-y-3" onSubmit={create}>
            <label className="grid gap-1">
              {L("Name", "Name")}
              <Input name="name" required maxLength={160} />
            </label>
            <label className="grid gap-1">
              {L("Typ", "Type")}
              <select
                name="kind"
                className="min-h-11 rounded border border-border bg-background px-2"
              >
                <option value="business">{kindLabel("business")}</option>
                <option value="person">{kindLabel("person")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="confirmDistinct" />
              {L(
                "Eigenständiger Partner trotz Namensgleichheit",
                "Separate partner despite matching name",
              )}
            </label>
            <Button type="submit" disabled={saving}>
              {L("Anlegen", "Create")}
            </Button>
          </form>
        </Modal>
      )}
      {removing && detailPath && (
        <Modal
          title={L("Eintrag entfernen?", "Remove record?")}
          onClose={() => {
            if (!saving) {
              setRemoving(null);
              setError("");
            }
          }}
        >
          {feedback}
          <Button
            type="button"
            variant="destructive"
            disabled={saving}
            onClick={() =>
              void mutate(
                () =>
                  patch<Partner>(detailPath, {
                    version: removing.version,
                    id: removing.id,
                    operation:
                      removing.section === "addresses"
                        ? "remove_address"
                        : "remove_contact",
                  }),
                (next) => {
                  setSnapshot(next);
                  setRemoving(null);
                },
              )
            }
          >
            {L("Entfernen", "Remove")}
          </Button>
        </Modal>
      )}
    </RecordWorkspace>
  );
}
