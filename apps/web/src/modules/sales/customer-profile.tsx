"use client";

import { useMemo, type ReactNode } from "react";
import { Button, Input, Loading, Textarea } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { TerritoryChoice } from "./customer-territories";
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

export type Customer = {
  id: string;
  partnerId: string;
  name: string;
  number: number;
  formattedNumber?: string | null;
  legacyNumber?: string | null;
  active: boolean;
  blocked: boolean;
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
export type Group = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
  version: number;
};
export type Draft = Record<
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

const inputs = [
  ["customerSince", "Kunde seit", "Customer since", "date", undefined],
  ["legalForm", "Rechtsform", "Legal form", "text", 80],
  ["industry", "Branche", "Industry", "text", 100],
  ["website", "Website", "Website", "url", 400],
  [
    "registryNumber",
    "Handelsregisternummer",
    "Registration number",
    "text",
    100,
  ],
  ["registryAuthority", "Registerbehörde", "Register authority", "text", 160],
] as const;
export const selectClass =
  "min-h-11 rounded border border-border bg-background px-2";
const unavailableEmployee = "__unavailable__";

export type CustomerSection = "general" | "sales" | "terms";
export type CustomerDraft = Draft & { record: Customer };
type Label = (german: string, english: string) => string;

export function newCustomerDraft(record: Customer): CustomerDraft {
  return {
    record,
    version: record.version,
    active: record.active,
    groupId: record.groupId ?? "",
    territoryId: record.territoryId ?? "",
    customerSince: record.customerSince?.slice(0, 10) ?? "",
    legalForm: record.legalForm ?? "",
    registryNumber: record.registryNumber ?? "",
    registryCountry: record.registryCountry ?? "",
    registryAuthority: record.registryAuthority ?? "",
    industry: record.industry ?? "",
    website: record.website ?? "",
    defaultCurrency: record.defaultCurrency ?? "",
    defaultBusinessType: record.defaultBusinessType ?? "",
    defaultPaymentMethodId: record.defaultPaymentMethodId ?? "",
    defaultPaymentTermId: record.defaultPaymentTermId ?? "",
  };
}

export function customerChanges(draft: CustomerDraft) {
  const initial = newCustomerDraft(draft.record);
  const fields = [
    ...inputs.map(([key]) => key),
    "groupId",
    "territoryId",
    "registryCountry",
    "defaultCurrency",
    "defaultBusinessType",
    "defaultPaymentMethodId",
    "defaultPaymentTermId",
  ] as const;
  return {
    ...Object.fromEntries(
      fields.flatMap((key) => {
        const value = draft[key].trim();
        return draft[key] === initial[key] || value === initial[key]
          ? []
          : [[key, value || null]];
      }),
    ),
    ...(draft.active !== initial.active ? { active: draft.active } : {}),
    ...(draft.assignedEmployeeUserId !== undefined
      ? { assignedEmployeeUserId: draft.assignedEmployeeUserId }
      : {}),
    ...Object.fromEntries(
      Object.entries(draft.delivery ?? {}).map(([key, value]) => [
        key,
        value?.trim() || null,
      ]),
    ),
  };
}

export function customerStatus(active: boolean, L: Label) {
  return active
    ? L("Kunde aktiv", "Customer active")
    : L("Kunde archiviert", "Customer archived");
}

export function CustomerProfile({
  base,
  projectId,
  section,
  selected,
  groups,
  draft,
  setDraft,
  delivery,
  currencies,
  employeeOptions,
  employeeLoading,
  employeeError,
  locale,
  write,
  owner,
  saving,
  onSave,
  onEdit,
  onCancel,
}: {
  base: string;
  projectId: string;
  section: CustomerSection;
  selected: Customer;
  groups: Group[];
  draft: CustomerDraft | null;
  setDraft: (draft: CustomerDraft) => void;
  delivery: {
    current: SalesDeliveryDefaults | null;
    loading: boolean;
    message: ReactNode;
  };
  currencies?: string[];
  employeeOptions: CustomerEmployeeOptions | null;
  employeeLoading: boolean;
  employeeError: boolean;
  locale: Locale;
  write: boolean;
  owner: boolean;
  saving: boolean;
  onSave: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const L: Label = (de, en) => (locale === "de" ? de : en);
  const currentDeliveryDefaults = delivery.current;
  const employeeName = (employee: CustomerEmployee) =>
    employee && "name" in employee
      ? employee.name
      : employee
        ? L("Nicht mehr verfügbar", "No longer available")
        : "—";
  const currentEmployee = selected.assignedEmployee;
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
  const employees = employeeOptions?.items ?? [];
  const employeeOptionMissing =
    employeeSelection !== "" &&
    !employees.some((employee) => employee.userId === employeeSelection);

  if (draft && write) {
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <fieldset
          disabled={saving}
          className="grid min-w-0 gap-3 md:grid-cols-2"
        >
          {section === "general" && (
            <>
              {inputs.map(([key, de, en, type, limit]) => (
                <label key={key} className="grid gap-1">
                  {L(de, en)}
                  <Input
                    type={type}
                    name={key}
                    maxLength={limit}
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
                  name="registryCountry"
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
                  name="groupId"
                  value={draft.groupId}
                  onChange={(event) =>
                    setDraft({ ...draft, groupId: event.target.value })
                  }
                >
                  <option value="">{L("Keine", "None")}</option>
                  {selected.groupId &&
                    !groups.some(
                      (item) => item.id === selected.groupId && item.active,
                    ) && (
                      <option value={selected.groupId}>
                        {selected.groupName}
                      </option>
                    )}
                  {groups
                    .filter((item) => item.active)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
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
            </>
          )}
          {section === "sales" && (
            <>
              <TerritoryChoice
                path={base + "/customer-territories"}
                value={draft.territoryId}
                currentName={selected.territoryName}
                currentArchived={selected.territoryActive === false}
                onChange={(territoryId) => setDraft({ ...draft, territoryId })}
                L={L}
              />
              {owner && (
                <label className="grid gap-1">
                  {L("Vertriebsmitarbeiter", "Sales employee")}
                  <select
                    className={selectClass}
                    value={employeeSelection}
                    name="assignedEmployeeUserId"
                    disabled={employeeLoading}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        assignedEmployeeUserId:
                          event.currentTarget.value || null,
                      })
                    }
                  >
                    <option value="">
                      {L("Keine Zuordnung", "Unassigned")}
                    </option>
                    {employeeOptionMissing && (
                      <option value={employeeSelection} disabled>
                        {employeeLoading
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
                  {employeeError && (
                    <span>
                      {L(
                        "Mitarbeiterliste konnte nicht geladen werden.",
                        "Could not load eligible employees.",
                      )}
                    </span>
                  )}
                </label>
              )}
            </>
          )}
          {section === "terms" && (
            <>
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
                      ...(currencies ?? []),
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
                projectId={projectId}
                kind="method"
                label={L("Standardzahlungsart", "Default payment method")}
                value={draft.defaultPaymentMethodId}
                change={(id) =>
                  setDraft({ ...draft, defaultPaymentMethodId: id })
                }
                L={L}
              />
              <PaymentConditionChoice
                projectId={projectId}
                kind="term"
                label={L("Standardzahlungsbedingung", "Default payment term")}
                value={draft.defaultPaymentTermId}
                change={(id) =>
                  setDraft({ ...draft, defaultPaymentTermId: id })
                }
                L={L}
              />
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
            </>
          )}
        </fieldset>
        {section === "terms" &&
          (delivery.loading ? <Loading /> : delivery.message)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving}>
            {L("Speichern", "Save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onCancel}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="space-y-3">
      {section === "terms" &&
        (delivery.loading ? (
          <Loading />
        ) : (
          (delivery.message ?? (
            <DeliveryDetailsReadout details={currentDeliveryDefaults} L={L} />
          ))
        ))}
      <dl className="grid gap-3 sm:grid-cols-2">
        {section === "general" && (
          <>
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
          </>
        )}
        {section === "sales" && (
          <>
            <div>
              <dt>{L("Vertriebsgebiet", "Sales territory")}</dt>
              <dd>
                {selected.territoryName ?? "—"}
                {selected.territoryActive === false &&
                  L(" (archiviert)", " (archived)")}
              </dd>
            </div>
            <div>
              <dt>{L("Vertriebsmitarbeiter", "Sales employee")}</dt>
              <dd>{employeeName(selected.assignedEmployee)}</dd>
            </div>
          </>
        )}
        {section === "terms" && (
          <>
            <div>
              <dt>{L("Standard-Geschäftstyp", "Default business type")}</dt>
              <dd>{selected.defaultBusinessType ?? "—"}</dd>
            </div>
            <div>
              <dt>{L("Standardwährung", "Default currency")}</dt>
              <dd>{selected.defaultCurrency ?? "—"}</dd>
            </div>
            <PaymentConditionChoice
              projectId={projectId}
              kind="method"
              label={L("Standardzahlungsart", "Default payment method")}
              value={selected.defaultPaymentMethodId ?? ""}
              L={L}
            />
            <PaymentConditionChoice
              projectId={projectId}
              kind="term"
              label={L("Standardzahlungsbedingung", "Default payment term")}
              value={selected.defaultPaymentTermId ?? ""}
              L={L}
            />
          </>
        )}
      </dl>
      {write && (
        <Button type="button" onClick={onEdit}>
          {L("Bearbeiten", "Edit")}
        </Button>
      )}
    </div>
  );
}
