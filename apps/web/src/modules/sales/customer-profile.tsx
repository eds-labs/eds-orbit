"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { Button, Input, Loading, Textarea, Checkbox, Select } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { StudioControlText } from "@/platform/studio/layout-runtime";
import type { CustomerStudioField } from "../../../../../packages/studio/src/sales-customer";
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
  delivery?: Partial<Pick<SalesDeliveryDetails, "deliveryTerms" | "dispatchInstructions">>;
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

type Lookup = "delivery" | "currency" | "assignee";
export type CustomerProfileLookup = Lookup;
export type RenderCustomerField = (
  field: CustomerStudioField,
  text?: StudioControlText,
  editable?: boolean,
) => ReactNode;

type CustomerProfileProps = {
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
  renderLayout?: (render: RenderCustomerField) => ReactNode;
  onLookup?: (lookup: Lookup) => void;
};

const nativeFields: Record<CustomerSection, readonly CustomerStudioField[]> = {
  general: [
    "customerSince",
    "legalForm",
    "industry",
    "website",
    "registryNumber",
    "registryAuthority",
    "registryCountry",
    "groupId",
    "active",
  ],
  sales: ["territoryId", "assignedEmployeeUserId"],
  terms: [
    "defaultBusinessType",
    "defaultCurrency",
    "defaultPaymentMethodId",
    "defaultPaymentTermId",
  ],
};

function LookupOnMount({
  lookup,
  load,
  children,
}: {
  lookup: Lookup;
  load?: (lookup: Lookup) => void;
  children: ReactNode;
}) {
  useEffect(() => load?.(lookup), [lookup, load]);
  return children;
}

function RegistryCountry({
  locale,
  current,
  label,
  edit,
}: {
  locale: Locale;
  current: string;
  label: string;
  edit?: (value: string) => void;
}) {
  const options = useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: "region" });
    return new Map(
      erpCountryCodes
        .map((code) => [code, `${names.of(code) ?? code} (${code})`] as const)
        .sort(([, a], [, b]) => a.localeCompare(b, locale)),
    );
  }, [locale]);
  if (!edit)
    return (
      <div>
        <dt>{label}</dt>
        <dd>{current ? (options.get(current) ?? current) : "—"}</dd>
      </div>
    );
  return (
    <label className="grid min-w-0 gap-ods-4">
      {label}
      <Select
        density="compact"
        className="w-full min-w-0"
        name="registryCountry"
        value={current}
        onChange={(event) => edit(event.currentTarget.value)}
      >
        <option value="">
          {locale === "de" ? "Nicht angegeben" : "Not specified"}
        </option>
        {[...options].map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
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
  renderLayout,
  onLookup,
}: CustomerProfileProps) {
  const L: Label = (de, en) => (locale === "de" ? de : en);
  const none = L("Keine", "None");
  const isEditing = draft !== null && write;
  const unavailable = L("Nicht mehr verfügbar", "No longer available");

  function renderControl(
    key: CustomerStudioField,
    label: string | undefined,
    edit: CustomerDraft | null,
  ) {
    const value = (de: string, en: string, content: ReactNode) => (
      <div>
        <dt>{label ?? L(de, en)}</dt>
        <dd className="wrap-anywhere">{content ?? "—"}</dd>
      </div>
    );
    const input = inputs.find(([id]) => id === key);
    if (input) {
      const [id, de, en, type, limit] = input;
      return edit ? (
        <label className="grid gap-ods-4">
          {label ?? L(de, en)}
          <Input
            type={type}
            name={id}
            maxLength={limit}
            value={edit[id]}
            onChange={(event) =>
              setDraft({ ...edit, [id]: event.target.value })
            }
          />
        </label>
      ) : (
        value(
          de,
          en,
          type === "date" ? selected[id]?.slice(0, 10) : selected[id],
        )
      );
    }

    switch (key) {
      case "number":
        return value(
          "Kundennummer",
          "Customer number",
          selected.formattedNumber ?? selected.number,
        );
      case "sequenceNumber":
        return value("Laufende Nummer", "Sequence number", selected.number);
      case "legacyNumber":
        return value("Altnummer", "Legacy number", selected.legacyNumber);
      case "name":
        return value("Name", "Name", selected.name);
      case "blocked":
        return value(
          "Partnersperre",
          "Partner block",
          selected.blocked
            ? L("Geschäftspartner gesperrt", "Business partner blocked")
            : L("Freigegeben", "Unblocked"),
        );
      case "active":
        return edit ? (
          <label className="flex items-center gap-ods-8">
            <Checkbox
              density="compact"
              name="active"
              checked={edit.active}
              onChange={(event) =>
                setDraft({ ...edit, active: event.currentTarget.checked })
              }
            />
            {label ?? L("Kundenprofil aktiv", "Customer profile active")}
          </label>
        ) : (
          value(
            "Kundenstatus",
            "Customer status",
            customerStatus(selected.active, L),
          )
        );
      case "registryCountry":
        return (
          <RegistryCountry
            locale={locale}
            current={edit?.registryCountry ?? selected.registryCountry ?? ""}
            label={label ?? L("Registerland", "Register country")}
            edit={
              edit
                ? (registryCountry) => setDraft({ ...edit, registryCountry })
                : undefined
            }
          />
        );
      case "groupId":
        return edit ? (
          <label className="grid gap-ods-4">
            {label ?? L("Gruppe", "Group")}
            <Select
              density="compact"
              name="groupId"
              value={edit.groupId}
              onChange={(event) =>
                setDraft({ ...edit, groupId: event.currentTarget.value })
              }
            >
              <option value="">{none}</option>
              {selected.groupId &&
                !groups.some(
                  (item) => item.id === selected.groupId && item.active,
                ) && (
                  <option value={selected.groupId}>{selected.groupName}</option>
                )}
              {groups
                .filter((item) => item.active)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </Select>
          </label>
        ) : (
          value("Gruppe", "Group", selected.groupName)
        );
      case "territoryId":
        return edit ? (
          <TerritoryChoice
            path={base + "/customer-territories"}
            value={edit.territoryId}
            currentName={selected.territoryName}
            currentArchived={selected.territoryActive === false}
            onChange={(territoryId) => setDraft({ ...edit, territoryId })}
            L={L}
            label={label}
          />
        ) : (
          value(
            "Vertriebsgebiet",
            "Sales territory",
            <>
              {selected.territoryName ?? "—"}
              {selected.territoryActive === false &&
                L(" (archiviert)", " (archived)")}
            </>,
          )
        );
      case "assignedEmployeeUserId": {
        const employee = selected.assignedEmployee;
        const currentName = !employee
          ? "—"
          : "name" in employee
            ? employee.name
            : unavailable;
        if (!edit || !owner)
          return value("Vertriebsmitarbeiter", "Sales employee", currentName);
        const currentSelection = !employee
          ? ""
          : "userId" in employee
            ? employee.userId
            : unavailableEmployee;
        const employeeSelection =
          edit.assignedEmployeeUserId === undefined
            ? currentSelection
            : (edit.assignedEmployeeUserId ?? "");
        const employees = employeeOptions?.items ?? [];
        return (
          <LookupOnMount lookup="assignee" load={onLookup}>
            <label className="grid gap-ods-4">
              {label ?? L("Vertriebsmitarbeiter", "Sales employee")}
              <Select
                density="compact"
                name="assignedEmployeeUserId"
                value={employeeSelection}
                disabled={employeeLoading}
                onChange={(event) =>
                  setDraft({
                    ...edit,
                    assignedEmployeeUserId: event.currentTarget.value || null,
                  })
                }
              >
                <option value="">{L("Keine Zuordnung", "Unassigned")}</option>
                {employeeSelection &&
                  !employees.some(
                    ({ userId }) => userId === employeeSelection,
                  ) && (
                    <option value={employeeSelection} disabled>
                      {employeeLoading ? currentName : unavailable}
                    </option>
                  )}
                {employees.map(({ userId, name }) => (
                  <option key={userId} value={userId}>
                    {name}
                  </option>
                ))}
              </Select>
              {employeeError && (
                <span>
                  {L(
                    "Mitarbeiterliste konnte nicht geladen werden.",
                    "Could not load eligible employees.",
                  )}
                </span>
              )}
            </label>
          </LookupOnMount>
        );
      }
      case "defaultBusinessType":
        return edit ? (
          <label className="grid gap-ods-4">
            {label ?? L("Standard-Geschäftstyp", "Default business type")}
            <Select
              density="compact"
              name={key}
              value={edit.defaultBusinessType}
              onChange={(event) =>
                setDraft({
                  ...edit,
                  defaultBusinessType: event.currentTarget.value,
                })
              }
            >
              <option value="">{L("Keine Vorgabe", "No default")}</option>
              <option value="B2B">B2B</option>
              <option value="B2C">B2C</option>
            </Select>
          </label>
        ) : (
          value(
            "Standard-Geschäftstyp",
            "Default business type",
            selected.defaultBusinessType,
          )
        );
      case "defaultCurrency":
        return edit ? (
          <LookupOnMount lookup="currency" load={onLookup}>
            <label className="grid gap-ods-4">
              {label ?? L("Standardwährung", "Default currency")}
              <Select
                density="compact"
                name={key}
                value={edit.defaultCurrency}
                onChange={(event) =>
                  setDraft({
                    ...edit,
                    defaultCurrency: event.currentTarget.value,
                  })
                }
              >
                <option value="">{none}</option>
                {[
                  ...new Set([
                    ...(currencies ?? []),
                    ...(edit.defaultCurrency ? [edit.defaultCurrency] : []),
                  ]),
                ].map((item) => (
                  <option value={item} key={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </label>
          </LookupOnMount>
        ) : (
          value("Standardwährung", "Default currency", selected.defaultCurrency)
        );
      case "defaultPaymentMethodId":
      case "defaultPaymentTermId": {
        const method = key === "defaultPaymentMethodId";
        return (
          <PaymentConditionChoice
            projectId={projectId}
            kind={method ? "method" : "term"}
            label={
              label ??
              (method
                ? L("Standardzahlungsart", "Default payment method")
                : L("Standardzahlungsbedingung", "Default payment term"))
            }
            value={edit?.[key] ?? selected[key] ?? ""}
            change={edit ? (id) => setDraft({ ...edit, [key]: id }) : undefined}
            L={L}
          />
        );
      }
      case "deliveryTerms":
      case "dispatchInstructions": {
        const [, de, en] = deliveryFields.find(([field]) => key === field)!;
        const known =
          edit?.delivery?.[key] !== undefined
            ? edit.delivery[key]
            : delivery.current?.[key];
        return (
          <LookupOnMount lookup="delivery" load={onLookup}>
            {delivery.current ? (
              edit ? (
                <label className="grid min-w-0 gap-ods-4">
                  {label ?? L(de, en)}
                  <Textarea
                    rows={3}
                    name={key}
                    maxLength={SALES_DELIVERY_TEXT_LIMIT}
                    value={known ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...edit,
                        delivery: {
                          ...edit.delivery,
                          [key]: event.currentTarget.value || null,
                        },
                      })
                    }
                  />
                </label>
              ) : (
                value(
                  de,
                  en,
                  <span className="whitespace-pre-wrap">{known ?? "—"}</span>,
                )
              )
            ) : renderLayout ? (
              (delivery.message ?? <Loading />)
            ) : null}
          </LookupOnMount>
        );
      }
      default:
        return null;
    }
  }

  const render: RenderCustomerField = (field, text, editable = true) => {
    const editingField = isEditing && editable ? draft : null;
    const control = renderControl(field, text?.label, editingField);
    if (!renderLayout || !control) return control;
    return (
      <div className="min-w-0">
        {editingField ? (
          <fieldset className="min-w-0" disabled={saving}>
            {control}
          </fieldset>
        ) : (
          <dl>{control}</dl>
        )}
        {text?.helpText && <p className="field-hint">{text.helpText}</p>}
      </div>
    );
  };

  const actions = isEditing ? (
    <div className="flex flex-wrap gap-ods-8">
      <Button
        type={renderLayout ? "button" : "submit"}
        disabled={saving}
        onClick={renderLayout ? onSave : undefined}
      >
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
  ) : (
    write && (
      <Button type="button" onClick={onEdit}>
        {L("Bearbeiten", "Edit")}
      </Button>
    )
  );

  if (renderLayout)
    return (
      <div className="space-y-[var(--ods-space-16)]">
        {actions}
        {renderLayout(render)}
      </div>
    );

  const controls = nativeFields[section]
    .filter((key) =>
      isEditing ? key !== "assignedEmployeeUserId" || owner : key !== "active",
    )
    .map((key) => (
      <div key={key} className="min-w-0">
        {render(key)}
      </div>
    ));
  if (isEditing)
    return (
      <form
        className="space-y-[var(--ods-space-16)]"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <fieldset
          disabled={saving}
          className="grid min-w-0 gap-ods-12 md:grid-cols-2"
        >
          {controls}
          {section === "terms" &&
            delivery.current &&
            deliveryFields.map(([key]) => <div key={key}>{render(key)}</div>)}
        </fieldset>
        {section === "terms" &&
          (delivery.loading ? <Loading /> : delivery.message)}
        {actions}
      </form>
    );

  return (
    <div className="space-y-[var(--ods-space-12)]">
      {section === "terms" &&
        (delivery.loading ? (
          <Loading />
        ) : (
          (delivery.message ?? (
            <DeliveryDetailsReadout details={delivery.current} L={L} />
          ))
        ))}
      <dl className="grid gap-ods-12 sm:grid-cols-2">
        {section === "general" &&
          selected.formattedNumber &&
          render("sequenceNumber")}
        {section === "general" &&
          selected.legacyNumber &&
          render("legacyNumber")}
        {controls}
      </dl>
      {actions}
    </div>
  );
}
