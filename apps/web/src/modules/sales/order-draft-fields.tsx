"use client";

import type { SalesPositionTermsValue } from "./sales-position-values";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line";
import type { ReactNode } from "react";

import type { Locale } from "@/lib/i18n";
import {
  hasSalesUnitChoices,
  SalesPositionUnitPicker,
  SalesQuantityBasis,
} from "./sales-position-unit";
import { Input } from "@/components/ui/primitives";
import type { SalesOrderDraftInput } from "../../../../../packages/schemas/src/sales-order-draft";
import { catalogChoices, getChoice } from "./offer-draft";
import type { Localize } from "./offer-suggestions";
import {
  SalesPositionArticlePicker,
  SalesPositionEditor,
  SalesPositionPriceSource,
  SalesPositionStockLocation,
  SalesPositionTerms,
  type SalesLineCatalogResource,
  SalesPositionText,
} from "./sales-position-editor";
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
  source: string;
  location: string;
  description: string;
  quantity: string;
  unit: string;
  unitCode?: string;
  unitNet: string;
  taxRate: string;
  discount: string;
  priceSource?: "manual";
  articleName?: string | null;
  salesDescription?: string | null;
  localizedTexts?: InputLine["localizedTexts"];
};

export const draftLineInputId = (index: number, field: PropertyKey) =>
  `sales-order-draft-line-${index}-${String(field)}`;

export function draftLineFields(line?: InputLine): DraftLineFields {
  if (!line) {
    return {
      id: crypto.randomUUID(),
      source: "",
      location: "",
      description: "",
      quantity: "1",
      unit: "",
      unitNet: "",
      taxRate: "0",
      discount: "",
    };
  }
  return {
    id: line.id,
    source: line.itemId
      ? `stock:${line.itemId}`
      : line.articleId
        ? `${line.setLocation ? "bundle" : "article"}:${line.articleId}`
        : "",
    location: line.setLocation ?? "",
    description: line.description,
    quantity: String(line.quantity),
    unit: line.unit,
    unitCode: line.unitCode,
    unitNet: line.unitNet,
    taxRate: String(line.taxBasisPoints / 100),
    discount:
      line.discountBasisPoints === undefined
        ? ""
        : String(line.discountBasisPoints / 100),
    priceSource: line.priceSource,
    articleName: line.articleName,
    salesDescription: line.salesDescription,
    localizedTexts: line.localizedTexts,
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

export function OrderDraftLines({
  lines,
  catalog,
  decimals,
  quote,
  totals,
  locale,
  onChange,
  directSale,
  invalidId,
  disabled,
  L,
}: {
  lines: DraftLineFields[];
  catalog: SalesLineCatalogResource;
  decimals: number;
  quote?: SalesLineTotalsView | null;
  totals: ReactNode;
  locale: Locale;
  onChange: (lines: DraftLineFields[]) => void;
  directSale: boolean;
  invalidId?: string;
  disabled: boolean;
  L: Localize;
}) {
  const choices = catalogChoices(catalog.catalog, L, directSale);
  const locations = [
    ...new Set(catalog.catalog?.items.map(({ location }) => location)),
  ];
  const replace = (id: string, patch: Partial<DraftLineFields>) =>
    onChange(
      lines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );
  return (
    <SalesPositionEditor
      rows={lines}
      rowId={(line) => line.id}
      limit={100}
      onAdd={() => {
        const line = draftLineFields();
        onChange([...lines, line]);
        return line.id;
      }}
      onDuplicate={(line) => {
        const id = crypto.randomUUID();
        const index = lines.findIndex((entry) => entry.id === line.id) + 1;
        onChange([
          ...lines.slice(0, index),
          { ...line, id },
          ...lines.slice(index),
        ]);
        return id;
      }}
      onRemove={(line) =>
        onChange(lines.filter((entry) => entry.id !== line.id))
      }
      disabled={disabled}
      L={L}
      catalog={catalog}
      totals={totals}
      lineAmounts={
        quote?.lines.map(({ net }) => `${net} ${quote.currency}`) ?? []
      }
      invalidId={invalidId}
      renderRow={(line, index, { details }) => {
        const fieldId = (key: PropertyKey) => draftLineInputId(index, key);
        const choice = getChoice(line, choices);
        const baseUnitCode = choice?.baseUnitCode ?? line.unit;
        const selectUnit = hasSalesUnitChoices(
          choice?.units,
          baseUnitCode,
          line.unitCode,
        );
        const terms = {
          value: line,
          decimals,
          fieldId: (key: keyof SalesPositionTermsValue) =>
            fieldId(
              key === "taxRate"
                ? "taxBasisPoints"
                : key === "discount"
                  ? "discountBasisPoints"
                  : key,
            ),
          invalidId,
          disabled,
          unitReadOnly: Boolean(line.source && line.unit),
          L,
          onChange: (change: Partial<SalesPositionTermsValue>) =>
            replace(line.id, {
              ...change,
              ...(change.unitNet !== undefined && {
                priceSource: "manual" as const,
              }),
            }),
        };
        return (
          <>
            <div className="min-w-0" data-position-item>
              <SalesPositionArticlePicker
                compact
                choices={choices}
                catalogReady={catalog.status === "ready"}
                value={choice?.value ?? line.source}
                currentLabel={line.articleName ?? line.description}
                locations={locations}
                onCreated={(article) => {
                  replace(line.id, {
                    source:
                      directSale && article.itemId
                        ? `stock:${article.itemId}`
                        : `article:${article.articleId}`,
                    location: "",
                    unit: article.unit,
                    unitCode: undefined,
                    description: line.description || article.name,
                    articleName: article.name,
                    salesDescription: undefined,
                    localizedTexts: undefined,
                  });
                  catalog.refresh();
                }}
                disabled={disabled}
                L={L}
                onChange={(source) => {
                  if ((choice?.value ?? line.source) === source) return;
                  const selected = choices.find(
                    ({ value }) => value === source,
                  );
                  const priorLabel = choice?.label;
                  const hasCustomDescription =
                    Boolean(line.description) &&
                    (!choice || line.description !== priorLabel);
                  replace(line.id, {
                    source,
                    location:
                      directSale && selected?.locations?.length === 1
                        ? selected.locations[0]!
                        : "",
                    unit: selected?.unit ?? (source ? "" : line.unit),
                    unitCode: undefined,
                    description: hasCustomDescription
                      ? line.description
                      : (selected?.label ?? ""),
                    articleName: undefined,
                    salesDescription: undefined,
                    localizedTexts: undefined,
                  });
                }}
              />
              <div data-position-description>
                <SalesPositionText
                  field="description"
                  id={fieldId("description")}
                  value={line.description}
                  onChange={(description) => replace(line.id, { description })}
                  disabled={disabled}
                  required
                  maxLength={500}
                  invalid={invalidId === fieldId("description")}
                  L={L}
                />
              </div>
            </div>
            <SalesPositionTerms
              part="main"
              {...terms}
              unitControl={
                selectUnit && (
                  <SalesPositionUnitPicker
                    options={choice?.units}
                    baseUnitCode={baseUnitCode}
                    value={line.unitCode}
                    onChange={(unitCode) =>
                      replace(line.id, {
                        unitCode,
                        unit: unitCode ?? line.unit,
                      })
                    }
                    locale={locale}
                    disabled={disabled}
                    id={fieldId("unitCode")}
                    invalid={invalidId === fieldId("unitCode")}
                  />
                )
              }
            />
            {details(
              <>
                {((choice?.locations?.length ?? 0) > 0 || line.location) && (
                  <label>
                    {L("Standort", "Location")}
                    <select
                      className="input"
                      id={fieldId("setLocation")}
                      value={line.location}
                      required={directSale}
                      disabled={disabled}
                      aria-invalid={
                        invalidId === fieldId("setLocation") || undefined
                      }
                      onChange={(event) =>
                        replace(line.id, {
                          location: event.currentTarget.value,
                        })
                      }
                    >
                      <option value="">
                        {directSale
                          ? L("Standort auswählen", "Choose a location")
                          : L("Lager später zuordnen", "Assign location later")}
                      </option>
                      {[
                        ...new Set([
                          ...(choice?.locations ?? []),
                          ...(line.location ? [line.location] : []),
                        ]),
                      ].map((location) => (
                        <option key={location}>{location}</option>
                      ))}
                    </select>
                  </label>
                )}
                {line.source && (
                  <div className="grid gap-3 md:grid-cols-2">
                    <SalesPositionText
                      field="articleName"
                      id={fieldId("articleName")}
                      value={line.articleName ?? ""}
                      onChange={(articleName) =>
                        replace(line.id, { articleName: articleName || null })
                      }
                      disabled={disabled}
                      invalid={invalidId === fieldId("articleName")}
                      L={L}
                    />
                    <SalesPositionText
                      field="salesDescription"
                      id={fieldId("salesDescription")}
                      value={line.salesDescription ?? ""}
                      onChange={(salesDescription) =>
                        replace(line.id, {
                          salesDescription: salesDescription || null,
                        })
                      }
                      disabled={disabled}
                      invalid={invalidId === fieldId("salesDescription")}
                      L={L}
                    />
                  </div>
                )}
                <SalesPositionTerms {...terms} part="tax" />
                <SalesPositionStockLocation
                  location={choice?.stockLocation}
                  L={L}
                />
                <SalesQuantityBasis
                  snapshot={quote?.lines[index]?.unitSnapshot}
                  locale={locale}
                />
                <SalesPositionPriceSource
                  source={line.priceSource}
                  value={line.unitNet}
                  L={L}
                />
              </>,
            )}
          </>
        );
      }}
    />
  );
}
