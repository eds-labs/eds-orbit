"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { useFinanceAccess } from "./access";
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
type ScopeFilter = "all" | "customer" | "supplier" | "multiple" | "blocked";
const defaults: TableView<Column> = {
  columns: columns.map((id) => ({
    id,
    visible: true,
    width: id === "name" ? 260 : 135,
  })),
  sort: { id: "name", direction: "asc" },
};

function usePartnerPreferences(path: string) {
  const resource = useResource<{ preference: TableView<Column> | null }>(path);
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
    refresh: resource.refresh,
  };
}

function PartnerNavigation<Id extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: ReadonlyArray<{ id: Id; label: string }>;
  value: Id;
  onChange: (value: Id) => void;
}) {
  return (
    <nav aria-label={label}>
      <div className={`${styles.contextButtons} space-y-2`}>
        {choices.map((choice) => (
          <Button
            key={choice.id}
            type="button"
            className="w-full justify-start"
            variant={choice.id === value ? "outline" : "ghost"}
            aria-pressed={choice.id === value}
            onClick={() => onChange(choice.id)}
          >
            {choice.label}
          </Button>
        ))}
      </div>
      <label className={styles.contextSelect}>
        <span className="field-label">{label}</span>
        <select
          className="input"
          value={value}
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
    </nav>
  );
}

export function PartnerWorkspace() {
  const { project } = useWorkspace();
  const parameter = z.uuid().safeParse(useSearchParams()?.get("partner"));
  const partnerId = parameter.success ? parameter.data : null;
  return (
    <ScopedWorkspace
      key={`${project.id}:${partnerId ?? ""}`}
      initialPartnerId={partnerId}
    />
  );
}

function ScopedWorkspace({
  initialPartnerId,
}: {
  initialPartnerId: string | null;
}) {
  const { project, locale } = useWorkspace();
  const { owner, write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/crm/partners`;
  const preferences = usePartnerPreferences(base + "/list-preference");
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<ScopeFilter>("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialPartnerId);
  const [full, setFull] = useState(initialPartnerId !== null);
  const [requestedSection, setSection] = useState<PartnerSection>("identity");
  const [draft, setDraft] = useState<Draft | null>(null);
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
    sort: preferences.view.sort.id,
    direction: preferences.view.sort.direction,
  });
  if (view === "blocked") filters.set("status", "blocked");
  else if (view !== "all") filters.set("role", view);
  const listPath = base + "?" + filters;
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

  function discard() {
    setDraft(null);
    setError("");
  }
  function save() {
    if (!draft || !partner || !detailPath) return Promise.resolve(false);
    const change = partnerChange(draft, partner);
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

  function selectRecord(id: string) {
    if (id === selected) return;
    transition.run(() => {
      setSelected(id);
      setSnapshot(null);
      setError("");
      setMessage("");
      setSection("identity");
    });
  }

  const tabs: { id: PartnerSection; label: string }[] = [
    { id: "identity", label: L("Allgemein", "General") },
    { id: "addresses", label: L("Adressen", "Addresses") },
    { id: "contacts", label: L("Ansprechpartner", "Contacts") },
    ...(write && partner?.roles.includes("customer")
      ? [
          {
            id: "conversation" as const,
            label: L("Gesprächsnotizen", "Conversation notes"),
          },
          {
            id: "customer_internal" as const,
            label: L("Interne Kundenhinweise", "Internal customer notes"),
          },
        ]
      : []),
    ...(write && partner?.roles.includes("supplier")
      ? [
          {
            id: "supplier_internal" as const,
            label: L("Interne Lieferantennotizen", "Internal supplier notes"),
          },
        ]
      : []),
    { id: "sales", label: L("Vertriebshistorie", "Sales history") },
    { id: "finance", label: L("Finanzhistorie", "Finance history") },
    ...(owner
      ? [
          {
            id: "tax" as const,
            label: L("Steuerkennzeichen", "Tax identifiers"),
          },
        ]
      : []),
    { id: "logistics", label: L("Logistikhistorie", "Logistics history") },
    { id: "contracts", label: L("Vertragshistorie", "Contract history") },
    { id: "support", label: L("Supporttickets", "Support tickets") },
    { id: "tasks", label: L("Aufgaben", "Tasks") },
    { id: "calendar", label: L("Termine", "Appointments") },
    { id: "purchasing", label: L("Einkaufshistorie", "Purchasing history") },
    ...(owner
      ? [
          {
            id: "changes" as const,
            label: L("Änderungshistorie", "Change history"),
          },
        ]
      : []),
  ];
  const activeTab = tabs.find(({ id }) => id === requestedSection) ?? tabs[0]!;
  const section = activeTab.id;
  const contexts: { id: ScopeFilter; label: string }[] = [
    { id: "all", label: L("Alle Partner", "All partners") },
    { id: "customer", label: L("CRM-Kunden", "CRM customers") },
    { id: "supplier", label: L("CRM-Lieferanten", "CRM suppliers") },
    { id: "multiple", label: L("Mehrere CRM-Rollen", "Multiple CRM roles") },
    { id: "blocked", label: L("Gesperrt in CRM", "Blocked in CRM") },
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
    blocked ? L("Gesperrt", "Blocked") : L("Aktiv", "Active");
  const tableColumns: TableColumn<PartnerRow, Column>[] = [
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
      label: L("CRM-Rollen", "CRM roles"),
      render: (row) => row.roles.map(roleLabel).join(", ") || "—",
    },
    {
      id: "blockedAt",
      label: L("CRM-Status", "CRM status"),
      render: (row) => statusLabel(row.blockedAt),
    },
    {
      id: "updatedAt",
      label: L("Geändert", "Updated"),
      render: (row) => new Date(row.updatedAt).toLocaleDateString(locale),
    },
  ];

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
  const body = partner ? (
    <div className="space-y-4">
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
        />
      ) : section === "identity" ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt>{L("Typ", "Type")}</dt>
              <dd>{kindLabel(partner.kind)}</dd>
            </div>
            <div>
              <dt>{L("CRM-Rollen", "CRM roles")}</dt>
              <dd>{partner.roles.map(roleLabel).join(", ") || "—"}</dd>
            </div>
            <div>
              <dt>{L("CRM-Status", "CRM status")}</dt>
              <dd>{statusLabel(partner.blockedAt)}</dd>
            </div>
          </dl>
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
  ) : detail.error ? (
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

  return (
    <RecordWorkspace
      navigation={
        full ? (
          <PartnerNavigation
            label={L("Partnerabschnitte", "Partner sections")}
            choices={tabs}
            value={section}
            onChange={setSection}
          />
        ) : (
          <PartnerNavigation
            label={L("Partneransichten", "Partner views")}
            choices={contexts}
            value={view}
            onChange={(next) => {
              setView(next);
              setPage(1);
            }}
          />
        )
      }
    >
      {full ? (
        <>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFull(false);
                requestAnimationFrame(() => openButton.current?.focus());
              }}
            >
              {L("Zurück zur Liste", "Back to list")}
            </Button>
          </div>
          <h1 ref={heading} tabIndex={-1}>
            {partner?.name ?? listTitle}
          </h1>
          <h2>{activeTab.label}</h2>
          {body}
        </>
      ) : (
        <>
          <PageHead
            title={listTitle}
            description={L(
              "Gemeinsame Partneridentitäten und CRM-Stammdaten",
              "Shared partner identities and CRM master data",
            )}
          >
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
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setQ(input);
              setPage(1);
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
          {preferences.failure && (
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
          {preferences.readFailure && (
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
            <ConfigurableTable
              label={listTitle}
              rows={list.path === listPath ? (list.data?.items ?? []) : []}
              columns={tableColumns}
              view={preferences.view}
              defaults={defaults}
              onViewChange={(next) => {
                if (
                  next.sort.id !== preferences.view.sort.id ||
                  next.sort.direction !== preferences.view.sort.direction
                )
                  setPage(1);
                preferences.update(next);
              }}
              rowId={(row) => row.id}
              selectedId={selected}
              onSelect={(row) => selectRecord(row.id)}
              loading={list.loading}
              locale={locale}
              scrollKey={listPath}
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
                onClick={() => setPage(page - 1)}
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
                onClick={() => setPage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
          )}
          {selected && (
            <ResizableRecordPane
              title={
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{partner?.name ?? L("Partner", "Partner")}</strong>
                  <Button
                    ref={openButton}
                    type="button"
                    variant="outline"
                    disabled={!partner}
                    onClick={() => setFull(true)}
                  >
                    {L("Vollansicht", "Full record")}
                  </Button>
                </div>
              }
              label={L("Höhe der Detailansicht", "Resize record details")}
            >
              <RecordTabs
                tabs={tabs}
                active={section}
                onChange={setSection}
                label={L("Partnerabschnitte", "Partner sections")}
              >
                {body}
              </RecordTabs>
            </ResizableRecordPane>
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
