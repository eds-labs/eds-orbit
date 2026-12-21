"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Loading } from "@/components/ui/primitives";
import { ResourceError } from "@/platform/ui/collection";
import { useResource } from "@/lib/api";
import { contentLimits } from "../../../../../packages/schemas/src/inventory-content";
import {
  OfferSuggestions,
  offerReference,
  offerReferenceQuery,
  type SuggestedSelection,
} from "./offer-suggestions";
import {
  emptyTerms,
  type Choice,
  validTerms,
  type DraftLine,
  type EditorContext,
  type Text,
} from "./offer-draft";
import {
  focusSalesPositionQuantity,
  SalesArticleCreateAction,
  SalesPositionPriceSource,
  SalesPositionStockLocation,
  SalesPositionTerms,
  SalesPositionText,
  type SalesPositionRowControls,
} from "./sales-position-editor";
import {
  hasSalesUnitChoices,
  SalesPositionUnitPicker,
  SalesQuantityBasis,
  type SalesQuantitySnapshot,
} from "./sales-position-unit";
import {
  positionPriceStatus,
  type SalesPositionTermsValue,
  type SalesPositionPriceStatus,
} from "./sales-position-values";
import {
  SalesArticlePicker,
  SalesBundleLocationPicker,
  SalesStockPositionPicker,
  useSalesArticleReference,
} from "./sales-article-picker";
import styles from "./offer-editor.module.css";
import positionStyles from "./sales-position-editor.module.css";

function useLineText(line: DraftLine, { base, language }: EditorContext) {
  const reference = offerReference(line.source);
  const path = reference
    ? `${base}/offer-text?${offerReferenceQuery(reference, language)}`
    : null;
  const resource = useResource<{
    articleName: string;
    description: string | null;
  }>(path);
  const resolved = resource.path === path ? resource.data : null;
  const edits = line.texts[language];
  return {
    reference,
    articleName: edits?.articleName ?? resolved?.articleName ?? "",
    salesDescription:
      edits?.salesDescription === undefined
        ? (resolved?.description ?? null)
        : edits.salesDescription,
    error: resource.errorPath === path ? resource.error : null,
    refresh: resource.refresh,
  };
}

type DisplayText = ReturnType<typeof useLineText>;

function LineFields({
  line,
  text,
  ctx,
  onChange,
  proposed,
  controls,
  extra,
  unitSnapshot,
  disabled,
  intakeChoice,
  priceStatus,
}: {
  line: DraftLine;
  text: DisplayText;
  ctx: EditorContext;
  onChange: (line: DraftLine) => void;
  proposed?: boolean;
  controls?: SalesPositionRowControls;
  extra?: ReactNode;
  unitSnapshot?: SalesQuantitySnapshot;
  disabled?: boolean;
  intakeChoice?: Choice;
  priceStatus?: SalesPositionPriceStatus | undefined;
}) {
  const { base, L, language, categories } = ctx;
  const articleInput = useRef<HTMLInputElement>(null);
  const [pickedArticle, setPickedArticle] = useState<Choice>();
  const { choice: resolved, hasMore: moreBundleLocations, stock } =
    useSalesArticleReference(
      ctx.articleSearch && !proposed ? base : null,
      line.source,
      L,
    );
  const choice =
    resolved ??
    (pickedArticle?.value === line.source ? pickedArticle : intakeChoice);
  const label =
    choice?.label ??
    line.suggestion?.label ??
    (text.articleName || line.description);
  const unit = line.unit || line.suggestion?.unit || choice?.unit;
  const baseUnitCode = choice?.baseUnitCode ?? unit;
  const selectUnit = hasSalesUnitChoices(
    choice?.units,
    baseUnitCode,
    line.unitCode,
  );
  const editText = (values: Text) =>
    onChange({
      ...line,
      texts: {
        ...line.texts,
        [language]: { ...line.texts[language], ...values },
      },
    });
  const terms = {
    value: {
      quantity: line.quantity,
      unitNet: line.unitNet,
      taxRate: line.tax,
      discount: line.discount,
      unit: line.source ? undefined : line.unit,
    },
    onChange: ({
      quantity,
      unitNet,
      taxRate,
      discount,
      unit,
    }: Partial<SalesPositionTermsValue>) =>
      onChange({
        ...line,
        ...(quantity !== undefined && { quantity }),
        ...(unitNet !== undefined && {
          unitNet,
          priceSource: "manual",
          selectedPrice: undefined,
          recordedPrice: undefined,
        }),
        ...(taxRate !== undefined && { tax: taxRate }),
        ...(discount !== undefined && { discount, discountChanged: true }),
        ...(unit !== undefined && { unit }),
      }),
    L,
    decimals: ctx.decimals,
    unitRequired: false,
    required: !proposed,
    priceStatus:
      priceStatus ??
      (controls && ctx.decimals !== undefined
        ? positionPriceStatus(
            line.unitNet,
            line.priceSource,
            Boolean(line.source),
            ctx.decimals,
          )
        : undefined),
  };
  const unitControl = !proposed && selectUnit && (
    <SalesPositionUnitPicker
      options={choice?.units}
      baseUnitCode={baseUnitCode}
      value={line.unitCode}
      onChange={(unitCode) =>
        onChange({ ...line, unitCode, unit: unitCode ?? line.unit })
      }
      locale={ctx.locale}
      disabled={disabled}
    />
  );

  const description = (
    <>
      {text.reference ? (
        text.articleName || line.texts[language]?.articleName !== undefined ? (
          <>
            <SalesPositionText
              field="articleName"
              L={L}
              required={!proposed}
              maxLength={500}
              name={proposed ? undefined : `${line.key}-name`}
              value={text.articleName}
              onChange={(articleName) => editText({ articleName })}
            />
            {!controls && (
              <SalesPositionText
                field="salesDescription"
                L={L}
                maxLength={contentLimits.salesDescription}
                name={proposed ? undefined : `${line.key}-description`}
                value={text.salesDescription ?? ""}
                onChange={(salesDescription) => editText({ salesDescription })}
              />
            )}
            {!proposed && (
              <input
                type="hidden"
                name={`${line.key}-null-description`}
                value={text.salesDescription === null ? "1" : "0"}
              />
            )}
          </>
        ) : text.error ? (
          <ResourceError error={text.error} retry={text.refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <SalesPositionText
          field="description"
          label={L("Leistung / Beschreibung", "Service / description")}
          L={L}
          required={!proposed}
          maxLength={500}
          value={line.description}
          onChange={(description) => onChange({ ...line, description })}
        />
      )}
    </>
  );
  const selectArticle = (selected?: Choice) => {
    const source = selected?.value ?? "";
    if ((choice?.value ?? line.source) === source) return;
    setPickedArticle(selected);
    if (selected && choice?.articleId === selected.articleId) {
      onChange({
        ...line,
        source,
        location: "",
        operation: undefined,
        suggestion: undefined,
      });
      return;
    }
    onChange({
      ...line,
      ...(line.source || !line.key.startsWith("line-") || line.description
        ? emptyTerms
        : {}),
      source,
      unit: selected?.unit ?? "",
      unitCode: undefined,
      location: "",
      texts: {},
      description: "",
      suggestion: selected?.unit
        ? { source, label: selected.label, unit: selected.unit, location: "" }
        : undefined,
      operation: undefined,
    });
  };
  const additional = (
    <>
      {!proposed && (
        <>
          <div className="flex flex-wrap gap-2">
            <SalesArticleCreateAction
              selectionRef={articleInput}
              disabled={disabled}
              L={L}
              onCreated={({ articleId, sku, name, unit }) => {
                const source = `article:${articleId}`;
                onChange({
                  ...line,
                  source,
                  unit,
                  unitCode: undefined,
                  location: "",
                  description: "",
                  texts: {
                    [language]: {
                      articleName: name,
                      ...(!line.source &&
                        line.description && {
                          salesDescription: line.description,
                        }),
                    },
                  },
                  suggestion: {
                    source,
                    label: `${sku} · ${name}`,
                    sku,
                    unit,
                    location: "",
                  },
                  operation: undefined,
                });
              }}
            />
            {line.source && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => selectArticle()}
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
      {proposed && line.location && (
        <p>
          {L("Lager für Handelsset", "Bundle location")} · {line.location}
        </p>
      )}
      {!proposed && choice?.locations && (
        <SalesBundleLocationPicker
          key={choice.value}
          base={base}
          choice={choice}
          value={line.location}
          firstPageHasMore={moreBundleLocations}
          label={L("Lager für Handelsset", "Bundle location")}
          onChange={(location) =>
            onChange({ ...line, location, operation: undefined })
          }
          disabled={disabled}
          L={L}
        />
      )}
      {!proposed && !choice?.locations && line.location && (
        <p>
          {L("Gespeicherter Standort", "Saved location")} · {line.location}
        </p>
      )}
      {controls && <SalesPositionTerms {...terms} part="tax" />}
      <SalesPositionStockLocation location={choice?.stockLocation} L={L} />
      <SalesQuantityBasis snapshot={unitSnapshot} locale={ctx.locale} />
      {!controls && (
        <SalesPositionPriceSource
          value={line.unitNet}
          source={line.priceSource}
          L={L}
        />
      )}
      <div className={styles.fields}>
        <label>
          {L("Erlöskategorie", "Revenue category")}
          <select
            className="input"
            value={line.categoryId}
            data-position-cell="category"
            onChange={(e) =>
              onChange({ ...line, categoryId: e.currentTarget.value })
            }
          >
            <option value="">{L("Ohne Auswahl", "No selection")}</option>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            {line.categoryId &&
              !categories.some(({ id }) => id === line.categoryId) && (
                <option value={line.categoryId}>
                  {L("Gespeicherte Erlöskategorie", "Saved revenue category")}
                </option>
              )}
          </select>
        </label>
      </div>
      {controls && text.reference && (
        <SalesPositionText
          field="salesDescription"
          L={L}
          maxLength={contentLimits.salesDescription}
          name={proposed ? undefined : `${line.key}-description`}
          value={text.salesDescription ?? ""}
          onChange={(salesDescription) => editText({ salesDescription })}
        />
      )}
      {extra}
    </>
  );
  const picker = proposed ? (
    <strong>{label}</strong>
  ) : (
    <div className={positionStyles.picker}>
      <SalesArticlePicker
        base={ctx.articleSearch ? base : null}
        choice={choice}
        numberOnly={Boolean(controls)}
        currentLabel={line.source ? (controls ? line.suggestion?.sku : label) : undefined}
        onSelect={(selected) => {
          selectArticle(selected);
          focusSalesPositionQuantity(articleInput.current, line.id);
        }}
        disabled={disabled}
        inputRef={articleInput}
        L={L}
      />
      {stock && (
        <span data-position-availability>
          {L("Verfügbar", "Available")}: {stock.quantity} {stock.unit}
        </span>
      )}
    </div>
  );
  if (!controls)
    return (
      <>
        {picker}
        {line.source && (!selectUnit || proposed) && (
          <p>
            {L("Einheit", "Unit")} · {line.unitCode || unit || "—"}
          </p>
        )}
        <SalesPositionTerms {...terms} unitControl={unitControl} />
        {description}
        {additional}
      </>
    );
  return (
    <>
      <div className="min-w-0" data-position-item>
        {picker}
        <div data-position-description>{description}</div>
      </div>
      <SalesPositionTerms
        {...terms}
        part="main"
        unitControl={
          unitControl ||
          (line.source ? (
            <span className="block min-w-0 break-words">
              {line.unitCode || unit || "—"}
            </span>
          ) : undefined)
        }
      />
      {controls.details(additional)}
    </>
  );
}

function Replacement({
  current,
  displayed,
  candidate,
  ctx,
  edit,
  confirm,
  cancel,
}: {
  current: DraftLine;
  displayed: DisplayText;
  candidate: DraftLine;
  ctx: EditorContext;
  edit: (line: DraftLine) => void;
  confirm: (line: DraftLine) => void;
  cancel: () => void;
}) {
  const { L, language } = ctx;
  const text = useLineText(candidate, ctx);
  const unit =
    candidate.unitCode || candidate.unit || candidate.suggestion?.unit;
  const oldUnit = current.unitCode || current.unit || current.suggestion?.unit;
  const comparison = useRef<HTMLElement>(null);
  useEffect(() => {
    comparison.current?.focus();
  }, []);
  return (
    <section
      ref={comparison}
      tabIndex={-1}
      className={styles.replacement}
      aria-label={L("Ersetzung prüfen", "Review replacement")}
    >
      <div>
        <h4>{L("Bisherige Position", "Current line")}</h4>
        <dl>
          <dt>{L("Artikel", "Item")}</dt>
          <dd>
            {displayed.articleName ||
              current.suggestion?.label ||
              current.description ||
              "—"}
          </dd>
          <dt>{L("Menge und Einheit", "Quantity and unit")}</dt>
          <dd>
            {current.quantity || "—"} {oldUnit}
          </dd>
          <dt>{L("Nettopreis je Einheit", "Net unit price")}</dt>
          <dd>
            {current.unitNet ? `${current.unitNet} ${ctx.currency}` : "—"}
          </dd>
          <dt>{L("Steuersatz", "Tax rate")}</dt>
          <dd>{current.tax ? `${current.tax} %` : "—"}</dd>
          <dt>{L("Beschreibung", "Description")}</dt>
          <dd>
            {displayed.salesDescription ||
              (!displayed.reference && current.description) ||
              "—"}
          </dd>
        </dl>
      </div>
      <div aria-label={L("Neue Position", "Replacement line")} role="group">
        <h4>{L("Neue Position", "Replacement line")}</h4>
        <LineFields
          line={candidate}
          text={text}
          ctx={ctx}
          onChange={edit}
          proposed
        />
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={
              !unit ||
              !text.articleName.trim() ||
              !validTerms(candidate, ctx.decimals)
            }
            onClick={() =>
              confirm({
                ...candidate,
                texts: {
                  ...candidate.texts,
                  [language]: {
                    articleName: text.articleName,
                    salesDescription: text.salesDescription,
                  },
                },
              })
            }
          >
            {L("Position ersetzen", "Replace line")}
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function OfferPosition({
  line,
  controls,
  unitSnapshot,
  disabled,
  intakeChoice,
  ctx,
  edit,
  replacement,
  replacementOpen,
  maxLines,
  updateReplacement,
  add,
  added,
  propose,
  pricingControl,
  priceStatus,
}: {
  line: DraftLine;
  controls: SalesPositionRowControls;
  ctx: EditorContext;
  edit: (line: DraftLine) => void;
  unitSnapshot?: SalesQuantitySnapshot;
  disabled?: boolean;
  intakeChoice?: Choice;
  replacement?: DraftLine;
  replacementOpen: boolean;
  maxLines: boolean;
  updateReplacement: (line: DraftLine | null) => void;
  add: (selection: SuggestedSelection) => void;
  added: (selection: SuggestedSelection) => boolean;
  propose: (selection: SuggestedSelection) => void;
  pricingControl?: ReactNode;
  priceStatus?: SalesPositionPriceStatus | undefined;
}) {
  const { L } = ctx;
  const text = useLineText(line, ctx);
  const section = useRef<HTMLDivElement>(null);
  const wasReplacing = useRef(false);
  useEffect(() => {
    if (wasReplacing.current && !replacement)
      section.current?.querySelector("select")?.focus();
    wasReplacing.current = Boolean(replacement);
  }, [replacement]);
  return (
    <div ref={section} className={styles.lineBody} data-position-body>
      <LineFields
        line={line}
        controls={controls}
        priceStatus={priceStatus}
        text={text}
        unitSnapshot={unitSnapshot}
        disabled={disabled}
        intakeChoice={intakeChoice}
        ctx={ctx}
        onChange={(next) => {
          if (next.source !== line.source && replacement)
            updateReplacement(null);
          edit(next);
        }}
        extra={
          <>
            {pricingControl}
            {text.reference && (
              <OfferSuggestions
                key={`${line.source}:${ctx.language}`}
                base={ctx.base}
                language={ctx.language}
                reference={text.reference}
                disabled={replacementOpen}
                addDisabled={maxLines}
                {...{ added, add, replace: propose, L }}
              />
            )}
            {replacement && (
              <Replacement
                current={line}
                displayed={text}
                candidate={replacement}
                ctx={ctx}
                edit={updateReplacement}
                cancel={() => updateReplacement(null)}
                confirm={(next) => {
                  edit({ ...next, key: line.key, id: line.id });
                  updateReplacement(null);
                }}
              />
            )}
          </>
        }
      />
    </div>
  );
}
