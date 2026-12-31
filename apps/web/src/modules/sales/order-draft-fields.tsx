"use client";

import {
  positionPriceStatus,
  type SalesPositionTermsValue,
} from "./sales-position-values";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { Locale } from "@/lib/i18n";
import type { SalesArticleCreation } from "@/platform/shell/types";
import {
  hasSalesUnitChoices,
  SalesPositionUnitPicker,
  SalesQuantityBasis,
} from "./sales-position-unit";
import { Button, Input, Select } from "@/components/ui/primitives";
import type { SalesOrderDraftView } from "../../../../../packages/schemas/src/sales-order-draft";
import { catalogChoices, getChoice, type Choice } from "./offer-draft";
import type { Localize } from "./offer-suggestions";
import {
  LegacySalesPositionArticlePicker,
  focusSalesPositionQuantity,
  SalesArticleCreateAction,
  type SalesPositionRowControls,
  SalesPositionEditor,
  SalesPositionStockLocation,
  SalesPositionTerms,
  type SalesLineCatalogResource,
  SalesPositionText,
} from "./sales-position-editor";
import { useSalesDraftIntake } from "./sales-draft-interactions";
import {
  SalesArticlePicker,
  SalesBundleLocationPicker,
  SalesStockPositionPicker,
  useSalesArticleReference,
} from "./sales-article-picker";
import { draftAddressFields, type DraftAddressFields } from "./order-draft-customer";
import { OrderDraftPriceControl, orderPriceSourceLabel } from "./order-draft-price-control";
import {
  applyOrderPrice,
  automaticOrderPrice,
  needsOrderPrice,
  orderDraftPriceKey,
  type DraftOrderPrice,
  type DraftPriceSelection,
  type useOrderDraftPrices,
} from "./order-draft-price";
import styles from "./order-draft.module.css";
import positionStyles from "./sales-position-editor.module.css";

export function draftAddressInputId(field: PropertyKey, purpose: "billing" | "shipping" = "billing") {
  return purpose === "shipping"
    ? `sales-order-draft-shipping-${String(field)}`
    : `sales-order-draft-address-${String(field)}`;
}

type InputLine = SalesOrderDraftView["lines"][number];
const orderLineLimit = 100;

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
  taxEvidence?: InputLine["taxEvidence"];
  discount: string;
  priceSource?: "manual";
  appliedPrice?: DraftOrderPrice;
  selectedPrice?: DraftPriceSelection;
  priceKey?: string;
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
    taxEvidence: line.taxEvidence,
    discount:
      line.discountBasisPoints === undefined
        ? ""
        : String(line.discountBasisPoints / 100),
    priceSource: line.priceSource,
    appliedPrice: line.appliedPrice,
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
  purpose = "billing",
}: {
  address: DraftAddressFields;
  invalidId?: string;
  onChange: (address: DraftAddressFields) => void;
  disabled: boolean;
  L: Localize;
  compact?: boolean;
  purpose?: "billing" | "shipping";
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const title = purpose === "shipping"
    ? L("Abweichende Lieferanschrift", "Separate delivery address")
    : L("Rechnungsanschrift", "Billing address");
  useLayoutEffect(() => {
    if (
      invalidId?.startsWith(draftAddressInputId("", purpose)) &&
      disclosure.current
    )
      disclosure.current.open = true;
  }, [invalidId, purpose]);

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
            id={draftAddressInputId(key, purpose)}
            value={address[key]}
            required={required}
            maxLength={key === "countryCode" ? 2 : undefined}
            autoComplete={autoComplete === "off" ? "off" : `${purpose} ${autoComplete}`}
            autoCapitalize={key === "countryCode" ? "characters" : undefined}
            aria-invalid={invalidId === draftAddressInputId(key, purpose) || undefined}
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

function isEmptyDraftLine(line: DraftLineFields) {
  return (
    !line.source &&
    !line.location &&
    !line.description &&
    line.quantity === "1" &&
    !line.unit &&
    !line.unitCode &&
    !line.unitNet &&
    line.taxRate === "0" &&
    !line.discount
  );
}

type SavedOrderDraftRow = {
  id: string;
  amount?: string;
  render: (controls: SalesPositionRowControls, index: number) => ReactNode;
};

export function OrderDraftLines({
  lines,
  base,
  pricingHeader,
  prices,
  canOverride,
  catalog,
  decimals,
  quote,
  totals,
  locale,
  onChange,
  directSale,
  revision,
  invalidId,
  disabled,
  L,
}: {
  lines: DraftLineFields[];
  base: string;
  pricingHeader: Parameters<typeof orderDraftPriceKey>[0];
  prices: ReturnType<typeof useOrderDraftPrices>;
  canOverride: boolean;
  catalog: SalesLineCatalogResource;
  decimals?: number;
  quote?: SalesLineTotalsView | null;
  totals: ReactNode;
  locale: Locale;
  onChange: (lines: DraftLineFields[]) => void;
  directSale: boolean;
  revision?: {
    savedRows: readonly SavedOrderDraftRow[];
    priceReviewEnabled: boolean;
  };
  invalidId?: string;
  disabled: boolean;
  L: Localize;
}) {
  const savedRows = revision?.savedRows ?? [];
  const newLine = () =>
    revision
      ? { ...draftLineFields(), unit: "piece", taxRate: "" }
      : draftLineFields();
  const intake = useSalesDraftIntake({
    base: directSale ? null : base,
    rows: lines,
    limit: orderLineLimit - savedRows.length,
    initialPlaceholder:
      !revision && lines.length === 1 && Boolean(lines[0] && isEmptyDraftLine(lines[0])),
    disabled,
    createLine: (choice) => ({
      ...newLine(),
      source: choice.value,
      description: choice.name ?? choice.label,
      unit: choice.unit ?? (revision ? choice.baseUnitCode ?? "piece" : ""),
      ...(revision && { unitCode: choice.baseUnitCode }),
      articleName: choice.name,
    }),
    changeLines: onChange,
    quote,
    L,
  });
  const choices = catalogChoices(catalog.catalog, L, directSale);
  const locations = [
    ...new Set(catalog.catalog?.items.map(({ location }) => location)),
  ];
  const replace = (id: string, patch: Partial<DraftLineFields>) =>
    onChange(
      lines.map((line) => {
        if (line.id !== id) return line;
        const next = { ...line, ...patch };
        if (
          revision &&
          line.selectedPrice &&
          !("selectedPrice" in patch) &&
          orderDraftPriceKey(pricingHeader, line) !==
            orderDraftPriceKey(pricingHeader, next)
        )
          return {
            ...next,
            unitNet: automaticOrderPrice(line) ? "" : next.unitNet,
            selectedPrice: undefined,
            priceKey: undefined,
          };
        return next;
      }),
    );
  return (
    <SalesPositionEditor<DraftLineFields | SavedOrderDraftRow>
      rows={[...savedRows, ...lines]}
      rowId={(line) => line.id}
      limit={orderLineLimit}
      fastEntry={
        directSale
          ? undefined
          : {
              ...intake.fastEntry,
              secondaryAmount: (line, index) =>
                "render" in line
                  ? null
                  : intake.fastEntry.secondaryAmount(line, index - savedRows.length),
            }
      }
      hasRowActions={(line) => !("render" in line)}
      allowRemoveLast={Boolean(revision)}
      onAdd={() => {
        const line = newLine();
        onChange([...lines, line]);
        return line.id;
      }}
      onDuplicate={(line) => {
        if ("render" in line) return line.id;
        const id = crypto.randomUUID();
        const index = lines.findIndex((entry) => entry.id === line.id) + 1;
        onChange([
          ...lines.slice(0, index),
          {
            ...line,
            id,
            selectedPrice: undefined,
            priceKey: undefined,
            appliedPrice: automaticOrderPrice(line) ? line.appliedPrice : undefined,
            ...(automaticOrderPrice(line) && { unitNet: "" }),
          },
          ...lines.slice(index),
        ]);
        return id;
      }}
      onRemove={(line) => {
        if (!("render" in line))
          onChange(lines.filter((entry) => entry.id !== line.id));
      }}
      disabled={disabled}
      L={L}
      catalog={directSale ? catalog : undefined}
      totals={totals}
      lineAmounts={[
        ...savedRows.map(({ amount }) => amount),
        ...(quote?.lines.map(({ net }) => `${net} ${quote.currency}`) ?? []),
      ]}
      invalidId={invalidId}
      renderRow={(line, index, controls) => {
        if ("render" in line) return line.render(controls, index);
        return (
          <OrderDraftLine
            {...{
              line,
              index,
              controls,
              base,
              pricingHeader,
              prices,
              canOverride,
              choices,
              locations,
              directSale,
              decimals,
              locale,
              invalidId,
              disabled,
              L,
              replace,
            }}
            unitSnapshot={quote?.lines[index - savedRows.length]?.unitSnapshot}
            revision={revision}
            catalog={catalog}
            intakeChoice={intake.picked.get(line.source)}
          />
        );
      }}
    />
  );
}

function OrderDraftLine({
  line,
  index,
  revision,
  controls: { details },
  base,
  pricingHeader,
  prices,
  canOverride,
  choices,
  locations,
  catalog,
  intakeChoice,
  directSale,
  decimals,
  unitSnapshot,
  locale,
  invalidId,
  disabled,
  L,
  replace,
}: {
  line: DraftLineFields;
  index: number;
  revision?: { priceReviewEnabled: boolean };
  controls: SalesPositionRowControls;
  base: string;
  pricingHeader: Parameters<typeof orderDraftPriceKey>[0];
  prices: ReturnType<typeof useOrderDraftPrices>;
  canOverride: boolean;
  choices: Choice[];
  locations: string[];
  catalog: SalesLineCatalogResource;
  intakeChoice?: Choice;
  directSale: boolean;
  decimals?: number;
  unitSnapshot?: SalesLineTotalsView["lines"][number]["unitSnapshot"];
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
      (pickedArticle?.value === line.source ? pickedArticle : intakeChoice));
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
      ...((revision || (!source && automaticOrderPrice(line))) && {
        unitNet: "",
        appliedPrice: undefined,
        selectedPrice: undefined,
        priceKey: undefined,
        ...(revision && { priceSource: undefined }),
      }),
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
        sku: article.sku,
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
    ...(revision && {
      readOnlyFields: ["discount"] as const,
      maxLengths: { quantity: 14, unit: 160, unitNet: 21, taxRate: 6 },
      taxEditable: true,
    }),
    L,
    onChange: (change: Partial<SalesPositionTermsValue>) =>
      replace(line.id, {
        ...change,
        ...((change.unitNet !== undefined || change.discount !== undefined) && {
          priceSource: "manual" as const,
          selectedPrice: undefined,
          priceKey: undefined,
        }),
      }),
  };
  const pricingKey = orderDraftPriceKey(pricingHeader, line);
  const pricingResult = prices.result(line);
  const currentPrice = automaticOrderPrice(line) && line.priceKey === pricingKey
    ? line.selectedPrice?.quote ?? line.appliedPrice
    : undefined;
  const priceStatus = currentPrice?.source === "price_book"
    ? "automatic"
    : needsOrderPrice(pricingHeader, line) && !pricingResult && prices.pending
      ? "checking"
      : automaticOrderPrice(line) && line.priceKey !== pricingKey
        ? "review"
        : decimals === undefined ? undefined : positionPriceStatus(line.unitNet, line.priceSource, Boolean(line.source), decimals);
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
              numberOnly
              onSelect={(selected) => {
                selectArticle(selected);
                focusSalesPositionQuantity(articleInput.current, line.id);
              }}
              disabled={disabled}
              inputRef={articleInput}
              L={L}
            />
            {reference.stock && (
              <span data-position-availability>
                {L("Verfügbar", "Available")}: {reference.stock.quantity}{" "}
                {reference.stock.unit}
              </span>
            )}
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
        priceStatus={priceStatus}
        priceSourceLabel={currentPrice && orderPriceSourceLabel(currentPrice, L)}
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
              <div className="flex flex-wrap gap-ods-8">
                {!revision && (
                  <SalesArticleCreateAction
                    selectionRef={articleInput}
                    onCreated={createArticle}
                    disabled={disabled}
                    L={L}
                  />
                )}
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
                <Select
                  density="compact"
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
                </Select>
              </label>
            )}
          {line.source && !revision && (
            <div className="grid gap-ods-12 orbit-shell-desktop:grid-cols-2">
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
          {line.source && (!revision || revision.priceReviewEnabled) && (
            <OrderDraftPriceControl
              base={base}
              header={pricingHeader}
              line={line}
              disabled={disabled}
              canOverride={canOverride}
              automaticResult={pricingResult}
              apply={(selection) => replace(line.id, applyOrderPrice(line, selection))}
              L={L}
            />
          )}
          <SalesPositionStockLocation location={choice?.stockLocation} L={L} />
          <SalesQuantityBasis
            snapshot={unitSnapshot}
            locale={locale}
          />
        </>,
      )}
    </>
  );
}
