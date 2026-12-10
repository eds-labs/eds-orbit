"use client";

import type { ReactNode } from "react";
import { Alert, Badge, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { CURRENCIES } from "@/platform/ui/money";
import type {
  Supplier,
  SupplierGroup,
} from "../../../../../packages/schemas/src/purchasing";
import type { SupplierStudioFieldKey } from "../../../../../packages/studio/src/purchasing-supplier";
import {
  PurchasePaymentTermChoice,
  usePurchasePaymentTerms,
} from "./purchase-payment-term-choice";
import { label, purchasingError } from "./requests";
import type { SupplierProfileValues } from "./supplier-profile-draft";
import styles from "./supplier-workspace.module.css";

type Controls = {
  record: Supplier;
  values: SupplierProfileValues;
  edit: (changes: Partial<SupplierProfileValues>) => void;
  base: string;
  locale: Locale;
  visible: boolean;
  canWrite: boolean;
  saving: boolean;
  groups: readonly SupplierGroup[];
  groupError: unknown;
  groupPager: ReactNode;
};

function SupplierPaymentDefault({
  record,
  values,
  edit,
  base,
  locale,
  visible,
  canWrite,
  saving,
  title,
  kind,
}: Controls & { title: string; kind: "term" | "method" }) {
  const key =
    kind === "term" ? "defaultPaymentTermId" : "defaultPaymentMethodId";
  const value = values[key];
  const options = usePurchasePaymentTerms({
    base,
    supplierId: record.id,
    currentId: value,
    enabled: visible && canWrite,
    kind,
  });
  return (
    <PurchasePaymentTermChoice
      kind={kind}
      label={title}
      locale={locale}
      value={value}
      options={options}
      disabled={saving}
      change={canWrite ? (id) => edit({ [key]: id ?? null }) : undefined}
    />
  );
}

/** Both location modes pass their current Purchasing draft through these native controls. */
export function SupplierProfileControl({
  field,
  title,
  help,
  ...props
}: Controls & {
  field: SupplierStudioFieldKey;
  title?: string;
  help?: string;
}) {
  const {
    record,
    values,
    edit,
    locale,
    canWrite,
    saving,
    groups,
    groupError,
    groupPager,
  } = props;
  const L = label(locale);
  const placeholder = L("Nicht festgelegt", "Not set");
  const fieldLabel = (label: string, value: ReactNode) => (
    <div className={styles.field}>
      <span className="field-label">{title ?? label}</span>
      <span className="wrap-anywhere">{value ?? "—"}</span>
      {help && <small className="field-hint">{help}</small>}
    </div>
  );
  const fieldInput = (label: string, control: ReactNode) => (
    <label className={styles.field}>
      <span className="field-label">{title ?? label}</span>
      {control}
      {help && <small className="field-hint">{help}</small>}
    </label>
  );
  switch (field) {
    case "name":
      return fieldLabel(L("Geschäftspartner", "Business partner"), record.name);
    case "blocked":
      return fieldLabel(
        L("Partnersperre", "Partner block"),
        <Badge tone={record.blocked ? "warning" : "neutral"}>
          {record.blocked
            ? L("Gesperrt", "Blocked")
            : L("Nicht gesperrt", "Not blocked")}
        </Badge>,
      );
    case "number":
      return fieldLabel(
        L("Lieferantennummer", "Supplier number"),
        record.formattedNumber ?? record.number,
      );
    case "sequenceNumber":
      return record.formattedNumber
        ? fieldLabel(L("Laufende Nummer", "Sequence number"), record.number)
        : null;
    case "legacyNumber":
      return record.legacyNumber
        ? fieldLabel(L("Altnummer", "Legacy number"), record.legacyNumber)
        : null;
    case "ownCustomerNumber":
    case "legalForm":
    case "website": {
      const fieldLabels = {
        ownCustomerNumber: L(
          "Eigene Kundennummer beim Lieferanten",
          "Your customer number with the supplier",
        ),
        legalForm: L("Rechtsform des Lieferanten", "Supplier legal form"),
        website: L("Website des Lieferanten", "Supplier website"),
      };
      return fieldInput(
        fieldLabels[field],
        <Input
          type={field === "website" ? "url" : "text"}
          readOnly={!canWrite}
          disabled={saving}
          value={values[field] ?? ""}
          maxLength={field === "website" ? 2048 : 80}
          onChange={(event) => edit({ [field]: event.currentTarget.value })}
        />,
      );
    }
    case "defaultPurchaseCurrency":
      return fieldInput(
        L("Standard-Einkaufswährung", "Default purchase currency"),
        <select
          className="input"
          disabled={!canWrite || saving}
          value={values.defaultPurchaseCurrency ?? ""}
          onChange={(event) =>
            edit({ defaultPurchaseCurrency: event.currentTarget.value || null })
          }
        >
          <option value="">{placeholder}</option>
          {CURRENCIES.map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
        </select>,
      );
    case "defaultPaymentTermId":
    case "defaultPaymentMethodId": {
      const kind = field === "defaultPaymentTermId" ? "term" : "method";
      return (
        <div className={styles.stack}>
          <SupplierPaymentDefault
            {...props}
            kind={kind}
            title={
              title ??
              (kind === "term"
                ? L("Standard-Zahlungsziel", "Default payment term")
                : L("Standard-Zahlungsart", "Default payment method"))
            }
          />
          {help && <small className="field-hint">{help}</small>}
        </div>
      );
    }
    case "defaultLeadTimeDays":
      return fieldInput(
        L(
          "Standardlieferzeit (Kalendertage)",
          "Standard lead time (calendar days)",
        ),
        <Input
          inputMode="numeric"
          readOnly={!canWrite}
          disabled={saving}
          value={values.defaultLeadTimeDays ?? ""}
          placeholder={placeholder}
          maxLength={10}
          onChange={(event) =>
            edit({ defaultLeadTimeDays: event.currentTarget.value })
          }
        />,
      );
    case "active":
      return fieldInput(
        L("Status", "Status"),
        <select
          className="input"
          disabled={!canWrite || saving}
          value={values.active ? "active" : "archived"}
          onChange={(event) =>
            edit({ active: event.currentTarget.value === "active" })
          }
        >
          <option value="active">{L("Aktiv", "Active")}</option>
          <option value="archived">{L("Archiviert", "Archived")}</option>
        </select>,
      );
    case "groupId":
      return (
        <div className={styles.stack}>
          {fieldInput(
            L("Lieferantengruppe", "Supplier group"),
            <select
              className="input"
              value={values.groupId ?? ""}
              disabled={!canWrite || saving}
              onChange={(event) =>
                edit({ groupId: event.currentTarget.value || null })
              }
            >
              <option value="">{L("Keine Gruppe", "No group")}</option>
              {values.groupId &&
                !groups.some((group) => group.id === values.groupId) && (
                  <option value={values.groupId}>
                    {values.groupId === record.groupId
                      ? record.groupName
                      : L("Ausgewählte Gruppe", "Selected group")}
                  </option>
                )}
              {groups.map((group) => (
                <option
                  key={group.id}
                  value={group.id}
                  disabled={!group.active && values.groupId !== group.id}
                >
                  {group.name}
                  {!group.active && ` · ${L("archiviert", "archived")}`}
                </option>
              ))}
            </select>,
          )}
          {Boolean(groupError) && (
            <Alert kind="error">{purchasingError(groupError, locale)}</Alert>
          )}
          {groupPager}
        </div>
      );
  }
}
