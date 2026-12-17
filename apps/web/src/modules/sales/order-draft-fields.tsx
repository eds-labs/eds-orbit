"use client";

import type { SalesPositionTermsValue } from "./sales-position-values";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { Locale } from "@/lib/i18n";
import type { SalesArticleCreation } from "@/platform/shell/types";
import {
  hasSalesUnitChoices,
  SalesPositionUnitPicker,
  SalesQuantityBasis,
} from "./sales-position-unit";
import { Button, Input } from "@/components/ui/primitives";
import type { SalesOrderDraftInput } from "../../../../../packages/schemas/src/sales-order-draft";
import { catalogChoices, getChoice, type Choice } from "./offer-draft";
import type { Localize } from "./offer-suggestions";
import {
  LegacySalesPositionArticlePicker,
  SalesArticleCreateAction,
  type SalesPositionRowControls,
  SalesPositionEditor,
  SalesPositionPriceSource,
  SalesPositionStockLocation,
  SalesPositionTerms,
  type SalesLineCatalogResource,
  SalesPositionText,
} from "./sales-position-editor";
import {
  SalesArticlePicker,
  SalesBundleLocationPicker,
  SalesStockPositionPicker,
  useSalesArticleReference,
} from "./sales-article-picker";
import styles from "./order-draft.module.css";
import positionStyles from "./sales-position-editor.module.css";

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
  compact = false,
}: {
  address: DraftAddressFields;
  invalidId?: string;
  onChange: (address: DraftAddressFields) => void;
  disabled: boolean;
  L: Localize;
  compact?: boolean;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const title = L("Rechnungsanschrift", "Billing address");
  useLayoutEffect(() => {
    if (
      invalidId?.startsWith("sales-order-draft-address-") &&
      disclosure.current
    )
      disclosure.current.open = true;
  }, [invalidId]);

  const fields = (
    <fieldset
      className={styles.fields}
      disabled={disabled}
      aria-label={compact ? title : undefined}
    >
      {!compact && <legend>{title}</legend>}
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
  if (!compact) return fields;

  const street = [address.street, address.houseNumber]
    .filter(Boolean)
    .join(" ");
  const city = [address.postalCode, address.city].filter(Boolean).join(" ");
  const addressSummary = [street, city, address.countryCode]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" · ");
  return (
    <details ref={disclosure} className={styles.addressDisclosure}>
      <summary>
        <span>{title}</span>
        <span>
          {addressSummary || L("Anschrift eingeben", "Enter address")}
        </span>
      </summary>
      {fields}
    </details>
  );
}

export function OrderDraftLines({
  lines,
  base,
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
  base: string;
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
      catalog={directSale ? catalog : undefined}
      totals={totals}
      lineAmounts={
        quote?.lines.map(({ net }) => `${net} ${quote.currency}`) ?? []
      }
      invalidId={invalidId}
      renderRow={(line, index, controls) => (
        <OrderDraftLine
          {...{
            line,
            index,
            controls,
            base,
            choices,
            locations,
            directSale,
            decimals,
            quote,
            locale,
            invalidId,
            disabled,
            L,
            replace,
          }}
          catalog={catalog}
        />
      )}
    />
  );
}

function OrderDraftLine({
  line,
  index,
  controls: { details },
  base,
  choices,
  locations,
  catalog,
  directSale,
  decimals,
  quote,
  locale,
  invalidId,
  disabled,
  L,
  replace,
}: {
  line: DraftLineFields;
  index: number;
  controls: SalesPositionRowControls;
  base: string;
  choices: Choice[];
  locations: string[];
  catalog: SalesLineCatalogResource;
  directSale: boolean;
  decimals: number;
  quote?: SalesLineTotalsView | null;
  locale: Locale;
  invalidId?: string;
  disabled: boolean;
  L: Localize;
  replace: (id: string, patch: Partial<DraftLineFields>) => void;
}) {
  const articleInput = useRef<HTMLInputElement>(null);
  const [pickedArticle, setPickedArticle] = useState<Choice>();
  const reference = useSalesArticleReference(
    directSale ? null : base,
    line.source,
    L,
  );
  const fieldId = (key: PropertyKey) => draftLineInputId(index, key);
  const choice = directSale
    ? getChoice(line, choices)
    : (reference.choice ??
      (pickedArticle?.value === line.source ? pickedArticle : undefined));
  const selectArticle = (selected?: Choice) => {
    const source = selected?.value ?? "";
    if ((choice?.value ?? line.source) === source) return;
    if (!directSale) setPickedArticle(selected);
    const priorName = choice?.name ?? line.articleName;
    const hasCustomDescription =
      Boolean(line.description) &&
      (!choice ||
        (line.description !== choice.label && line.description !== priorName));
    const sameArticle = Boolean(
      selected && choice?.articleId === selected.articleId,
    );
    replace(line.id, {
      source,
      location:
        directSale && selected?.locations?.length === 1
          ? selected.locations[0]!
          : "",
      unit: sameArticle
        ? line.unit
        : (selected?.unit ?? (source ? "" : line.unit)),
      unitCode: sameArticle ? line.unitCode : undefined,
      description:
        sameArticle || hasCustomDescription
          ? line.description
          : ((directSale
              ? selected?.label
              : (selected?.name ?? selected?.label)) ?? ""),
      ...(sameArticle
        ? {}
        : {
            articleName: undefined,
            salesDescription: undefined,
            localizedTexts: undefined,
          }),
    });
  };
  const createArticle = (article: SalesArticleCreation) => {
    if (!directSale)
      setPickedArticle({
        value: `article:${article.articleId}`,
        articleId: article.articleId,
        label: `${article.sku} · ${article.name}`,
        name: article.name,
        unit: article.unit,
      });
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
    if (directSale) catalog.refresh();
  };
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
        {directSale ? (
          <LegacySalesPositionArticlePicker
            compact
            choices={choices}
            catalogReady={catalog.status === "ready"}
            value={choice?.value ?? line.source}
            currentLabel={line.articleName ?? line.description}
            locations={locations}
            onCreated={createArticle}
            disabled={disabled}
            L={L}
            onChange={(source) =>
              selectArticle(choices.find(({ value }) => value === source))
            }
          />
        ) : (
          <div className={positionStyles.picker}>
            <SalesArticlePicker
              base={base}
              choice={choice}
              currentLabel={
                line.source ? (line.articleName ?? line.description) : undefined
              }
              onSelect={selectArticle}
              disabled={disabled}
              inputRef={articleInput}
              L={L}
            />
          </div>
        )}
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
          {!directSale && (
            <>
              <div className="flex flex-wrap gap-2">
                <SalesArticleCreateAction
                  selectionRef={articleInput}
                  onCreated={createArticle}
                  disabled={disabled}
                  L={L}
                />
                {line.source && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => {
                      selectArticle();
                      document.getElementById(fieldId("description"))?.focus();
                    }}
                  >
                    {L("Freiposition verwenden", "Use a manual line")}
                  </Button>
                )}
              </div>
              {choice?.stockArticle && choice.articleId && (
                <SalesStockPositionPicker
                  key={choice.articleId}
                  {...{ base, choice, disabled, L }}
                  onSelect={selectArticle}
                />
              )}
            </>
          )}
          {!directSale && choice?.locations && (
            <SalesBundleLocationPicker
              key={choice.value}
              base={base}
              choice={choice}
              value={line.location}
              firstPageHasMore={reference.hasMore}
              label={L("Standort", "Location")}
              onChange={(location) => replace(line.id, { location })}
              id={fieldId("setLocation")}
              invalid={invalidId === fieldId("setLocation")}
              disabled={disabled}
              L={L}
            />
          )}
          {(directSale || !choice?.locations) &&
            ((choice?.locations?.length ?? 0) > 0 || line.location) && (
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
          <SalesPositionStockLocation location={choice?.stockLocation} L={L} />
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
}
