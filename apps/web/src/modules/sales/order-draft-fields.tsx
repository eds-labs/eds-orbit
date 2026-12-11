"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button, Input } from "@/components/ui/primitives";
import type { SalesOrderDraftInput } from "../../../../../packages/schemas/src/sales-order-draft";
import type { Localize } from "./offer-suggestions";
import styles from "./order-draft.module.css";

export const draftAddressFields = [
  ["street", "Straße", "Street", "address-line1", true],
  ["houseNumber", "Hausnummer", "House number", "off", false],
  ["extra", "Adresszusatz", "Address line 2", "address-line2", false],
  ["postalCode", "Postleitzahl", "Postal code", "postal-code", true],
  ["city", "Ort", "City", "address-level2", true],
  ["region", "Region", "Region", "address-level1", false],
  ["countryCode", "Land (ISO-Code)", "Country code", "country", true],
] as const;

export const draftAddressInputId = (field: PropertyKey) =>
  `sales-order-draft-address-${String(field)}`;

type AddressKey = (typeof draftAddressFields)[number][0];
export type DraftAddressFields = Record<AddressKey, string>;
type InputLine = SalesOrderDraftInput["lines"][number];

export type DraftLineFields = {
  id: string;
  description: string;
  quantity: string;
  unit: string;
  unitNet: string;
  taxBasisPoints: string;
};

export const draftLineInputId = (index: number, field: PropertyKey) =>
  `sales-order-draft-line-${index}-${String(field)}`;

export function draftLineFields(line?: InputLine): DraftLineFields {
  return line
    ? {
        ...line,
        quantity: String(line.quantity),
        taxBasisPoints: String(line.taxBasisPoints / 100),
      }
    : {
        id: crypto.randomUUID(),
        description: "",
        quantity: "1",
        unit: "",
        unitNet: "",
        taxBasisPoints: "0",
      };
}

export function OrderDraftAddress({
  address,
  invalidId,
  onChange,
  disabled,
  L,
}: {
  address: DraftAddressFields;
  invalidId?: string;
  onChange: (address: DraftAddressFields) => void;
  disabled: boolean;
  L: Localize;
}) {
  return (
    <fieldset className={styles.fields} disabled={disabled}>
      <legend>{L("Rechnungsanschrift", "Billing address")}</legend>
      {draftAddressFields.map(([key, de, en, autoComplete, required]) => (
        <label key={key}>
          {L(de, en)}
          <Input
            id={draftAddressInputId(key)}
            value={address[key]}
            required={required}
            maxLength={key === "countryCode" ? 2 : undefined}
            autoComplete={autoComplete}
            autoCapitalize={key === "countryCode" ? "characters" : undefined}
            aria-invalid={invalidId === draftAddressInputId(key) || undefined}
            onChange={(event) =>
              onChange({
                ...address,
                [key]:
                  key === "countryCode"
                    ? event.currentTarget.value.toUpperCase()
                    : event.currentTarget.value,
              })
            }
          />
        </label>
      ))}
    </fieldset>
  );
}

const lineFields = [
  ["description", "Beschreibung", "Description", "text"],
  ["quantity", "Menge", "Quantity", "numeric"],
  ["unit", "Einheit", "Unit", "text"],
  ["unitNet", "Nettostückpreis", "Net unit price", "decimal"],
  ["taxBasisPoints", "Steuersatz (%)", "Tax rate (%)", "decimal"],
] as const;

export function OrderDraftLines({
  lines,
  onChange,
  invalidId,
  disabled,
  L,
}: {
  lines: DraftLineFields[];
  onChange: (lines: DraftLineFields[]) => void;
  invalidId?: string;
  disabled: boolean;
  L: Localize;
}) {
  return (
    <fieldset className={styles.positionEditor} disabled={disabled}>
      <legend className="sr-only">
        {L("Entwurfspositionen", "Draft line items")}
      </legend>
      <ol className={styles.positions}>
        {lines.map((line, index) => (
          <li key={line.id} className={styles.position}>
            <div className={styles.positionHeader}>
              <h3>{L(`Position ${index + 1}`, `Line ${index + 1}`)}</h3>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                disabled={lines.length === 1}
                aria-label={L(
                  `Position ${index + 1} entfernen`,
                  `Remove line ${index + 1}`,
                )}
                onClick={() => {
                  onChange(lines.filter(({ id }) => id !== line.id));
                  requestAnimationFrame(() =>
                    document
                      .getElementById(
                        draftLineInputId(
                          Math.min(index, lines.length - 2),
                          "description",
                        ),
                      )
                      ?.focus(),
                  );
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className={styles.fields}>
              {lineFields.map(([key, de, en, inputMode]) => (
                <label
                  key={key}
                  className={
                    key === "description" ? styles.description : undefined
                  }
                >
                  {L(de, en)}
                  <Input
                    id={draftLineInputId(index, key)}
                    inputMode={inputMode}
                    required
                    value={line[key]}
                    aria-invalid={
                      invalidId === draftLineInputId(index, key) || undefined
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      onChange(
                        lines.map((item) =>
                          item.id === line.id
                            ? { ...item, [key]: value }
                            : item,
                        ),
                      );
                    }}
                  />
                </label>
              ))}
            </div>
          </li>
        ))}
      </ol>
      <div>
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={lines.length >= 100}
          onClick={() => {
            onChange([...lines, draftLineFields()]);
            requestAnimationFrame(() =>
              document
                .getElementById(draftLineInputId(lines.length, "description"))
                ?.focus(),
            );
          }}
        >
          <Plus size={16} aria-hidden="true" />
          {L("Position hinzufügen", "Add line")}
        </Button>
      </div>
    </fieldset>
  );
}
