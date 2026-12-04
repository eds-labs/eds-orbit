"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, patch, post, useResource } from "@/lib/api";
import { PartnerNumberingDialog } from "@/platform/ui/partner-numbering-dialog";
import { PageHead } from "@/platform/ui/collection";
import {
  RecordWorkspace,
  ResizableRecordPane,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { useFinanceAccess } from "./access";
import { TerritoriesDialog, TerritoryChoice } from "./customer-territories";
import { DeliveryDetailsReadout, deliveryFields } from "./delivery-details";
import {
  SALES_DELIVERY_TEXT_LIMIT,
  type SalesDeliveryDefaults,
  type SalesDeliveryDetails,
} from "../../../../../packages/schemas/src/sales-delivery-details";
import { PaymentConditionChoice } from "./payment-condition-choice";
import { erpCountryCodes } from "../../../../../packages/module-contracts/src/countries";
import type {
  CustomerEmployee,
  CustomerEmployeeOptions,
} from "../../../../../packages/schemas/src/sales-customer-assignee";
import type { CustomerConditionOptions } from "../../../../../packages/schemas/src/sales-customer-conditions";

type Customer = {
  id: string;
  partnerId: string;
  name: string;
  number: number;
  formattedNumber?: string | null;
  legacyNumber?: string | null;
  active: boolean;
  version: number;
  customerSince: string | null;
  legalForm: string | null;
  industry: string | null;
  website: string | null;
  registryNumber: string | null;
  registryCountry: string | null;
  registryAuthority: string | null;
  groupId: string | null;
  groupName: string | null;
  territoryId: string | null;
  territoryName: string | null;
  territoryActive: boolean | null;
  defaultCurrency: string | null;
  defaultBusinessType: "B2B" | "B2C" | null;
  assignedEmployee: CustomerEmployee;
  defaultPaymentMethodId: string | null;
  defaultPaymentTermId: string | null;
};
type Group = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
  version: number;
};
type PartnerRef = { id: string; name: string };
type Draft = Record<
  | "customerSince"
  | "legalForm"
  | "industry"
  | "website"
  | "registryNumber"
  | "registryCountry"
  | "registryAuthority"
  | "groupId"
  | "territoryId"
  | "defaultCurrency"
  | "defaultBusinessType"
  | "defaultPaymentMethodId"
  | "defaultPaymentTermId",
  string
> & {
  active: boolean;
  version: number;
  assignedEmployeeUserId?: string | null;
  delivery?: Partial<SalesDeliveryDetails>;
};
type Page<T> = { items: T[]; total: number; pageSize: number };

const inputs = [
  ["customerSince", "Kunde seit", "Customer since", "date"],
  ["legalForm", "Rechtsform", "Legal form", "text"],
  ["industry", "Branche", "Industry", "text"],
  ["website", "Website", "Website", "url"],
  ["registryNumber", "Handelsregisternummer", "Registration number", "text"],
  ["registryAuthority", "Registerbehörde", "Register authority", "text"],
] as const;
const selectClass = "min-h-11 rounded border border-border bg-background px-2";
const unavailableEmployee = "__unavailable__";

export function CustomerWorkspace() {
  const { project } = useWorkspace();
  return <ScopedCustomers key={project.id} />;
}

function ScopedCustomers() {
  const { project, locale } = useWorkspace();
  const { owner, write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/sales`;
  const [selected, setSelected] = useState<Customer | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [full, setFull] = useState(false);
  const [group, setGroup] = useState("");
  const [active, setActive] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageGroups, setPageGroups] = useState(1);
  const [sort, setSort] = useState("name");
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const [creating, setCreating] = useState(false);
  const [numbering, setNumbering] = useState(false);
  const [territories, setTerritories] = useState(false);
  const [groupEditor, setGroupEditor] = useState<Group | "new" | null>(null);
  const [partnerQuery, setPartnerQuery] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const queryParams = new URLSearchParams({
    q: query,
    sort,
    direction,
    page: String(page),
  });
  if (group) queryParams.set("groupId", group);
  if (active) queryParams.set("active", active);
  const customers = useResource<Page<Customer>>(
    base + "/customers?" + queryParams,
  );
  const deliveryDefaultsPath = selected
    ? `${base}/customers/${selected.id}/delivery-defaults`
    : null;
  const deliveryDefaults =
    useResource<SalesDeliveryDefaults>(deliveryDefaultsPath);
  const currentDeliveryDefaults =
    deliveryDefaults.path === deliveryDefaultsPath && !deliveryDefaults.error
      ? deliveryDefaults.data
      : null;
  const groups = useResource<Page<Group>>(
    base + "/customer-groups?pageSize=100&page=" + pageGroups,
  );
  const conditionOptions = useResource<CustomerConditionOptions>(
    draft && write ? base + "/customer-condition-options" : null,
  );
  const employeeOptions = useResource<CustomerEmployeeOptions>(
    owner && draft ? base + "/customer-assignees" : null,
  );
  const partners = useResource<{ items: PartnerRef[] }>(
    creating && mode === "existing" && partnerQuery
      ? base + "/customer-partners?" + new URLSearchParams({ q: partnerQuery })
      : null,
  );

  async function mutate<T>(task: () => Promise<T>, handle: (row: T) => void) {
    if (saving) return false;
    setSaving(true);
    setError("");
    setSuccess(false);
    try {
      handle(await task());
      setSuccess(true);
      return true;
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : "";
      if (code === "CUSTOMER_EMPLOYEE_NOT_AVAILABLE") employeeOptions.refresh();
      setError(
        code === "VERSION_CONFLICT"
          ? L(
              "Der Eintrag wurde geändert. Der Entwurf bleibt erhalten.",
              "The record changed. Your draft is still open.",
            )
          : code === "CUSTOMER_EMPLOYEE_NOT_AVAILABLE"
            ? L(
                "Die ausgewählte Person ist nicht mehr für den Vertrieb verfügbar.",
                "The selected person is no longer available for Sales.",
              )
            : code === "PARTNER_NAME_CONFLICT"
              ? L(
                  "Ein ähnlich benannter Partner existiert bereits.",
                  "A similarly named partner already exists.",
                )
              : code === "PAYMENT_CONDITION_UNAVAILABLE" ||
                  code === "PAYMENT_CONDITION_KIND_MISMATCH" ||
                  code === "FINANCE_DISABLED" ||
                  code === "MODULE_ENTITLEMENT_REQUIRED"
                ? L(
                    "Die gewählte Zahlungskondition ist in Finance nicht verfügbar.",
                    "The selected payment condition is unavailable in Finance.",
                  )
                : L(
                    "Speichern fehlgeschlagen. Prüfe die Eingaben.",
                    "Could not save. Check the fields.",
                  ),
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  function save() {
    if (!selected || !draft) return Promise.resolve(false);
    return mutate(
      () =>
        patch<Customer>(`${base}/customers/${selected.id}`, {
          version: draft.version,
          active: draft.active,
          groupId: draft.groupId || null,
          territoryId: draft.territoryId || null,
          registryCountry: draft.registryCountry || null,
          defaultCurrency: draft.defaultCurrency || null,
          defaultBusinessType: draft.defaultBusinessType || null,
          ...(owner && draft.assignedEmployeeUserId !== undefined
            ? { assignedEmployeeUserId: draft.assignedEmployeeUserId }
            : {}),
          ...Object.fromEntries(
            Object.entries(draft.delivery ?? {}).map(([key, value]) => [
              key,
              value?.trim() || null,
            ]),
          ),
          defaultPaymentMethodId: draft.defaultPaymentMethodId || null,
          defaultPaymentTermId: draft.defaultPaymentTermId || null,
          ...Object.fromEntries(
            inputs.map(([key]) => [key, draft[key].trim() || null]),
          ),
        }),
      (row) => {
        setSelected(row);
        setDraft(null);
        customers.refresh();
        deliveryDefaults.refresh();
      },
    );
  }
  function discard() {
    setDraft(null);
    setError("");
  }
  const transition = useRecordTransition({
    dirty: Boolean(draft),
    saving,
    save,
    discard,
    locale,
  });

  function selectCustomer(row: Customer) {
    transition.run(() => {
      setSelected(row);
      setError("");
      setSuccess(false);
    });
  }

  function startEdit() {
    if (!selected) return;
    setDraft({
      version: selected.version,
      active: selected.active,
      groupId: selected.groupId ?? "",
      territoryId: selected.territoryId ?? "",
      customerSince: selected.customerSince?.slice(0, 10) ?? "",
      legalForm: selected.legalForm ?? "",
      registryNumber: selected.registryNumber ?? "",
      registryCountry: selected.registryCountry ?? "",
      registryAuthority: selected.registryAuthority ?? "",
      industry: selected.industry ?? "",
      website: selected.website ?? "",
      defaultCurrency: selected.defaultCurrency ?? "",
      defaultBusinessType: selected.defaultBusinessType ?? "",
      defaultPaymentMethodId: selected.defaultPaymentMethodId ?? "",
      defaultPaymentTermId: selected.defaultPaymentTermId ?? "",
    });
  }

  function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload =
      mode === "existing"
        ? { partnerId }
        : {
            partnerName: data.get("partnerName"),
            confirmDistinct: data.has("confirmDistinct"),
          };
    void mutate(
      () => post<Customer>(base + "/customers", payload),
      (row) => {
        setSelected(row);
        setCreating(false);
        customers.refresh();
      },
    );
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
    });
  }

  const feedback = (
    <>
      {error && <Alert kind="error">{error}</Alert>}
      {success && <Alert kind="success">{L("Gespeichert", "Saved")}</Alert>}
    </>
  );
  const employeeName = (employee: CustomerEmployee) =>
    employee && "name" in employee
      ? employee.name
      : employee
        ? L("Nicht mehr verfügbar", "No longer available")
        : "—";
  const currentEmployee = selected?.assignedEmployee;
  const currentEmployeeValue = !currentEmployee
    ? ""
    : "userId" in currentEmployee
      ? currentEmployee.userId
      : unavailableEmployee;
  const employeeSelection =
    draft?.assignedEmployeeUserId === undefined
      ? currentEmployeeValue
      : (draft.assignedEmployeeUserId ?? "");
  const registryCountries = useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: "region" });
    return new Map(
      erpCountryCodes
        .map((code) => [code, `${names.of(code) ?? code} (${code})`] as const)
        .sort(([, a], [, b]) => a.localeCompare(b, locale)),
    );
  }, [locale]);
  const employees = employeeOptions.data?.items ?? [];
  const employeeOptionMissing =
    employeeSelection !== "" &&
    !employees.some((employee) => employee.userId === employeeSelection);

  const details = selected && (
    <div className="space-y-3">
      {!creating && !groupEditor && feedback}
      {draft && write ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={saving} className="grid gap-3 md:grid-cols-2">
            {inputs.map(([key, de, en, type]) => (
              <label key={key} className="grid gap-1">
                {L(de, en)}
                <Input
                  type={type}
                  maxLength={key === "registryAuthority" ? 160 : undefined}
                  value={draft[key]}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
              </label>
            ))}
            <label className="grid min-w-0 gap-1">
              {L("Registerland", "Register country")}
              <select
                className={`${selectClass} w-full min-w-0`}
                value={draft.registryCountry}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    registryCountry: event.currentTarget.value,
                  })
                }
              >
                <option value="">
                  {L("Nicht angegeben", "Not specified")}
                </option>
                {[...registryCountries].map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              {L("Gruppe", "Group")}
              <select
                className={selectClass}
                value={draft.groupId}
                onChange={(event) =>
                  setDraft({ ...draft, groupId: event.target.value })
                }
              >
                <option value="">{L("Keine", "None")}</option>
                {selected.groupId &&
                  !groups.data?.items.some(
                    (item) => item.id === selected.groupId && item.active,
                  ) && (
                    <option value={selected.groupId}>
                      {selected.groupName}
                    </option>
                  )}
                {groups.data?.items
                  .filter((item) => item.active)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
            <TerritoryChoice
              path={base + "/customer-territories"}
              value={draft.territoryId}
              currentName={selected.territoryName}
              currentArchived={selected.territoryActive === false}
              onChange={(territoryId) => setDraft({ ...draft, territoryId })}
              L={L}
            />
            <label className="grid gap-1">
              {L("Standard-Geschäftstyp", "Default business type")}
              <select
                className={selectClass}
                value={draft.defaultBusinessType}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    defaultBusinessType: event.target.value,
                  })
                }
              >
                <option value="">{L("Keine Vorgabe", "No default")}</option>
                <option value="B2B">B2B</option>
                <option value="B2C">B2C</option>
              </select>
            </label>
            {owner && (
              <label className="grid gap-1">
                {L("Vertriebsmitarbeiter", "Sales employee")}
                <select
                  className={selectClass}
                  value={employeeSelection}
                  disabled={employeeOptions.loading}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      assignedEmployeeUserId: event.currentTarget.value || null,
                    })
                  }
                >
                  <option value="">{L("Keine Zuordnung", "Unassigned")}</option>
                  {employeeOptionMissing && (
                    <option value={employeeSelection} disabled>
                      {employeeOptions.loading
                        ? employeeName(currentEmployee ?? null)
                        : L("Nicht mehr verfügbar", "No longer available")}
                    </option>
                  )}
                  {employees.map(({ userId, name }) => (
                    <option key={userId} value={userId}>
                      {name}
                    </option>
                  ))}
                </select>
                {employeeOptions.error && (
                  <span>
                    {L(
                      "Mitarbeiterliste konnte nicht geladen werden.",
                      "Could not load eligible employees.",
                    )}
                  </span>
                )}
              </label>
            )}
            <label className="grid gap-1">
              {L("Standardwährung", "Default currency")}
              <select
                className={selectClass}
                value={draft.defaultCurrency}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    defaultCurrency: event.currentTarget.value,
                  })
                }
              >
                <option value="">{L("Keine", "None")}</option>
                {[
                  ...new Set([
                    ...(conditionOptions.data?.currencies ?? []),
                    ...(draft.defaultCurrency ? [draft.defaultCurrency] : []),
                  ]),
                ].map((item) => (
                  <option value={item} key={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <PaymentConditionChoice
              projectId={project.id}
              kind="method"
              label={L("Standardzahlungsart", "Default payment method")}
              value={draft.defaultPaymentMethodId}
              change={(id) =>
                setDraft({ ...draft, defaultPaymentMethodId: id })
              }
              L={L}
            />
            <PaymentConditionChoice
              projectId={project.id}
              kind="term"
              label={L("Standardzahlungsbedingung", "Default payment term")}
              value={draft.defaultPaymentTermId}
              change={(id) => setDraft({ ...draft, defaultPaymentTermId: id })}
              L={L}
            />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(event) =>
                  setDraft({ ...draft, active: event.target.checked })
                }
              />
              {L("Kundenprofil aktiv", "Customer profile active")}
            </label>
            {currentDeliveryDefaults &&
              deliveryFields.map(([key, de, en]) => (
                <label key={key} className="grid min-w-0 gap-1">
                  {L(de, en)}
                  <Textarea
                    rows={3}
                    maxLength={SALES_DELIVERY_TEXT_LIMIT}
                    value={
                      draft.delivery?.[key] === undefined
                        ? (currentDeliveryDefaults[key] ?? "")
                        : (draft.delivery[key] ?? "")
                    }
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        delivery: {
                          ...draft.delivery,
                          [key]: event.currentTarget.value || null,
                        },
                      })
                    }
                  />
                </label>
              ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving}>
              {L("Speichern", "Save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={discard}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <DeliveryDetailsReadout details={currentDeliveryDefaults} L={L} />
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt>{L("Kundennummer", "Customer number")}</dt>
              <dd>{selected.formattedNumber ?? selected.number}</dd>
            </div>
            {selected.formattedNumber && (
              <div>
                <dt>{L("Laufende Nummer", "Sequence number")}</dt>
                <dd>{selected.number}</dd>
              </div>
            )}
            {selected.legacyNumber && (
              <div>
                <dt>{L("Altnummer", "Legacy number")}</dt>
                <dd className="wrap-anywhere">{selected.legacyNumber}</dd>
              </div>
            )}
            <div>
              <dt>{L("Gruppe", "Group")}</dt>
              <dd>{selected.groupName ?? "—"}</dd>
            </div>
            <div>
              <dt>{L("Vertriebsgebiet", "Sales territory")}</dt>
              <dd>
                {selected.territoryName ?? "—"}
                {selected.territoryActive === false &&
                  L(" (archiviert)", " (archived)")}
              </dd>
            </div>
            <div>
              <dt>{L("Status", "Status")}</dt>
              <dd>
                {selected.active
                  ? L("Aktiv", "Active")
                  : L("Archiviert", "Archived")}
              </dd>
            </div>
            <div>
              <dt>{L("Vertriebsmitarbeiter", "Sales employee")}</dt>
              <dd>{employeeName(selected.assignedEmployee)}</dd>
            </div>
            <div>
              <dt>{L("Standard-Geschäftstyp", "Default business type")}</dt>
              <dd>{selected.defaultBusinessType ?? "—"}</dd>
            </div>
            <div>
              <dt>{L("Standardwährung", "Default currency")}</dt>
              <dd>{selected.defaultCurrency ?? "—"}</dd>
            </div>
            <PaymentConditionChoice
              projectId={project.id}
              kind="method"
              label={L("Standardzahlungsart", "Default payment method")}
              value={selected.defaultPaymentMethodId ?? ""}
              L={L}
            />
            <PaymentConditionChoice
              projectId={project.id}
              kind="term"
              label={L("Standardzahlungsbedingung", "Default payment term")}
              value={selected.defaultPaymentTermId ?? ""}
              L={L}
            />
            {inputs.map(([key, de, en]) => (
              <div key={key}>
                <dt>{L(de, en)}</dt>
                <dd className="break-all">
                  {key === "customerSince"
                    ? (selected[key]?.slice(0, 10) ?? "—")
                    : (selected[key] ?? "—")}
                </dd>
              </div>
            ))}
            <div>
              <dt>{L("Registerland", "Register country")}</dt>
              <dd>
                {selected.registryCountry
                  ? (registryCountries.get(selected.registryCountry) ??
                    selected.registryCountry)
                  : "—"}
              </dd>
            </div>
          </dl>
          {write && (
            <Button type="button" onClick={startEdit}>
              {L("Bearbeiten", "Edit")}
            </Button>
          )}
        </>
      )}
    </div>
  );

  return (
    <RecordWorkspace
      navigation={
        <aside
          className="grid gap-3"
          aria-label={L("Kundenfilter", "Customer filters")}
        >
          {full ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setFull(false)}
            >
              {L("Zurück zur Liste", "Back to list")}
            </Button>
          ) : (
            <>
              <label className="grid gap-1">
                {L("Gruppe", "Group")}
                <select
                  value={group}
                  className={selectClass}
                  onChange={(event) => {
                    setGroup(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">
                    {L("Alle Kundengruppen", "All customer groups")}
                  </option>
                  {groups.data?.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                {L("Status", "Status")}
                <select
                  value={active}
                  className={selectClass}
                  onChange={(event) => {
                    setActive(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">{L("Alle", "All")}</option>
                  <option value="true">{L("Aktiv", "Active")}</option>
                  <option value="false">{L("Archiviert", "Archived")}</option>
                </select>
              </label>
              {owner && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => transition.run(() => setNumbering(true))}
                >
                  {L("Kundennummernkreis", "Customer numbering")}
                </Button>
              )}
              {owner && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => transition.run(() => setTerritories(true))}
                >
                  {L("Vertriebsgebiete verwalten", "Manage sales territories")}
                </Button>
              )}
              {write && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    transition.run(() => {
                      setError("");
                      setSuccess(false);
                      setGroupEditor("new");
                    })
                  }
                >
                  {L("Gruppe anlegen", "Create group")}
                </Button>
              )}
              {write &&
                groups.data?.items.find((item) => item.id === group) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      transition.run(() => {
                        setError("");
                        setSuccess(false);
                        setGroupEditor(
                          groups.data?.items.find(
                            (item) => item.id === group,
                          ) ?? null,
                        );
                      })
                    }
                  >
                    {L("Gruppe bearbeiten", "Edit group")}
                  </Button>
                )}
              {(groups.data?.total ?? 0) > 100 && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pageGroups <= 1}
                    onClick={() => {
                      setGroup("");
                      setPage(1);
                      setPageGroups(pageGroups - 1);
                    }}
                  >
                    {L("Vorige Gruppen", "Previous groups")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pageGroups * 100 >= (groups.data?.total ?? 0)}
                    onClick={() => {
                      setGroup("");
                      setPage(1);
                      setPageGroups(pageGroups + 1);
                    }}
                  >
                    {L("Weitere Gruppen", "More groups")}
                  </Button>
                </div>
              )}
            </>
          )}
        </aside>
      }
    >
      {full && selected ? (
        <>
          <PageHead
            title={selected.name}
            description={L("Kundenprofil", "Customer profile")}
          />
          {details}
        </>
      ) : (
        <>
          <PageHead
            title={L("Kunden", "Customers")}
            description={L(
              "Kundenprofile im Vertrieb",
              "Customer profiles in Sales",
            )}
          >
            {write && (
              <Button
                type="button"
                onClick={() =>
                  transition.run(() => {
                    setCreating(true);
                    setPartnerId("");
                    setPartnerQuery("");
                    setError("");
                    setSuccess(false);
                  })
                }
              >
                {L("Kunde anlegen", "Create customer")}
              </Button>
            )}
          </PageHead>
          {groups.error && (
            <Alert kind="error">
              {L(
                "Gruppen konnten nicht geladen werden.",
                "Could not load groups.",
              )}
            </Alert>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setQuery(
                String(new FormData(event.currentTarget).get("q") ?? ""),
              );
              setPage(1);
            }}
          >
            <label className="grid flex-1 gap-1">
              {L("Name oder Kundennummer", "Name or customer number")}
              <Input
                name="q"
                maxLength={160}
                type="search"
                defaultValue={query}
              />
            </label>
            <Button type="submit" variant="outline">
              {L("Suchen", "Search")}
            </Button>
          </form>
          <div className="hidden min-w-0 flex-wrap items-end gap-2 max-[760px]:flex">
            <label className="grid min-w-0 flex-1 gap-1">
              {L("Sortieren nach", "Sort by")}
              <select
                className={selectClass}
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value);
                  setPage(1);
                }}
              >
                <option value="name">{L("Name", "Name")}</option>
                <option value="number">
                  {L("Kundennummer", "Customer number")}
                </option>
                <option value="active">{L("Status", "Status")}</option>
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDirection(direction === "asc" ? "desc" : "asc");
                setPage(1);
              }}
            >
              {direction === "asc"
                ? L("Aufsteigend", "Ascending")
                : L("Absteigend", "Descending")}
            </Button>
          </div>
          {customers.loading ? (
            <Loading />
          ) : customers.error ? (
            <Alert kind="error">
              <Button
                type="button"
                variant="outline"
                onClick={customers.refresh}
              >
                {L("Kundenliste erneut laden", "Reload customers")}
              </Button>
            </Alert>
          ) : customers.data?.items.length ? (
            <div
              className="table-wrap min-w-0"
              tabIndex={0}
              role="region"
              aria-label={L("Kundenliste", "Customer list")}
            >
              <table
                className="table-plain-head stacked-table w-full"
                role="table"
              >
                <thead role="rowgroup">
                  <tr role="row">
                    {(
                      [
                        ["name", "Name", "Name"],
                        ["number", "Kundennr.", "Customer no."],
                        ["active", "Status", "Status"],
                      ] as const
                    ).map(([field, de, en]) => (
                      <th
                        key={field}
                        scope="col"
                        role="columnheader"
                        aria-sort={
                          sort === field
                            ? direction === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setDirection(
                              sort === field && direction === "asc"
                                ? "desc"
                                : "asc",
                            );
                            setSort(field);
                            setPage(1);
                          }}
                        >
                          {L(de, en)}
                        </Button>
                      </th>
                    ))}
                    <th scope="col" role="columnheader">
                      {L("Vertriebsmitarbeiter", "Sales employee")}
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {customers.data.items.map((row) => (
                    <tr key={row.id} role="row">
                      <td role="cell">
                        <Button
                          type="button"
                          variant="ghost"
                          className="row-button whitespace-normal wrap-anywhere"
                          onClick={() => selectCustomer(row)}
                        >
                          {row.name}
                        </Button>
                      </td>
                      <td role="cell" className="stacked-table-date">
                        <span
                          className="hidden max-[760px]:inline"
                          aria-hidden="true"
                        >
                          {L("Kundennr.", "Customer no.")}{" "}
                        </span>
                        {row.formattedNumber ?? row.number}
                      </td>
                      <td role="cell" className="stacked-table-status">
                        {row.active
                          ? L("Aktiv", "Active")
                          : L("Archiviert", "Archived")}
                      </td>
                      <td role="cell" className="wrap-anywhere">
                        <span
                          className="hidden max-[760px]:inline"
                          aria-hidden="true"
                        >
                          {L("Vertriebsmitarbeiter", "Sales employee")}{" "}
                        </span>
                        {employeeName(row.assignedEmployee)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={L("Keine Kunden gefunden", "No customers found")} />
          )}
          {customers.data && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  page * customers.data.pageSize >= customers.data.total
                }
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
                  <strong>{selected.name}</strong>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setFull(true)}
                  >
                    {L("Vollansicht", "Full record")}
                  </Button>
                </div>
              }
              label={L("Höhe der Detailansicht", "Resize record details")}
            >
              {details}
            </ResizableRecordPane>
          )}
        </>
      )}
      {transition.dialog}
      {territories && owner && (
        <TerritoriesDialog
          path={base + "/customer-territories"}
          close={() => setTerritories(false)}
          changed={customers.refresh}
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
            setSelected(null);
          }}
        />
      )}
      {creating && (
        <Modal
          title={L("Kundenprofil anlegen", "Create customer profile")}
          onClose={() => {
            if (!saving) setCreating(false);
          }}
        >
          {feedback}
          <label className="grid gap-1">
            {L("Partner auswählen", "Choose partner")}
            <select
              className={selectClass}
              value={mode}
              onChange={(event) => {
                setMode(event.target.value === "new" ? "new" : "existing");
                setPartnerId("");
              }}
            >
              <option value="existing">
                {L("Bestehenden Partner verwenden", "Use existing partner")}
              </option>
              <option value="new">
                {L("Neuen Partner anlegen", "Create a partner")}
              </option>
            </select>
          </label>
          {mode === "existing" && (
            <form
              className="my-3 flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setPartnerId("");
                setPartnerQuery(
                  String(
                    new FormData(event.currentTarget).get("q") ?? "",
                  ).trim(),
                );
              }}
            >
              <label className="grid flex-1 gap-1">
                {L("Partnersuche", "Search partners")}
                <Input name="q" type="search" maxLength={160} required />
              </label>
              <Button type="submit" variant="outline">
                {L("Suchen", "Search")}
              </Button>
            </form>
          )}
          <form className="grid gap-3" onSubmit={createCustomer}>
            {mode === "existing" ? (
              <label className="grid gap-1">
                {L("Partner", "Partner")}
                <select
                  className={selectClass}
                  required
                  value={partnerId}
                  onChange={(event) => setPartnerId(event.target.value)}
                >
                  <option value="">{L("Auswählen", "Choose")}</option>
                  {partners.data?.items.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label className="grid gap-1">
                  {L("Name", "Name")}
                  <Input name="partnerName" maxLength={160} required />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="confirmDistinct" />
                  {L(
                    "Eigenständiger Partner trotz Namensgleichheit",
                    "Separate partner despite matching name",
                  )}
                </label>
              </>
            )}
            {partners.error && mode === "existing" && (
              <Alert kind="error">
                {L("Partnersuche fehlgeschlagen.", "Partner search failed.")}
              </Alert>
            )}
            <Button type="submit" disabled={saving}>
              {L("Anlegen", "Create")}
            </Button>
          </form>
        </Modal>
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
          <form className="grid gap-3" onSubmit={submitGroup}>
            {groupEditor === "new" && (
              <label className="grid gap-1">
                {L("Code", "Code")}
                <Input name="code" required maxLength={32} />
              </label>
            )}
            <label className="grid gap-1">
              {L("Name", "Name")}
              <Input
                name="name"
                required
                maxLength={100}
                defaultValue={groupEditor === "new" ? "" : groupEditor.name}
              />
            </label>
            <label className="grid gap-1">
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
              <label className="flex items-center gap-2">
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
