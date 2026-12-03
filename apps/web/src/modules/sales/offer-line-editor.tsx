"use client";

import { useEffect, useRef } from "react";
import { Button, Input, Loading, Textarea } from "@/components/ui/primitives";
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
  getChoice,
  isBundle,
  MAX_SALES_QUANTITY,
  validTerms,
  type DraftLine,
  type EditorContext,
  type Text,
} from "./offer-draft";
import styles from "./offer-editor.module.css";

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
}: {
  line: DraftLine;
  text: DisplayText;
  ctx: EditorContext;
  onChange: (line: DraftLine) => void;
  proposed?: boolean;
}) {
  const { L, language, categories, choices } = ctx;
  const choice = getChoice(line, choices);
  const label =
    choice?.label ??
    line.suggestion?.label ??
    line.texts[language]?.articleName ??
    line.source;
  const unit = line.suggestion?.unit || choice?.unit;
  const locations = choice?.locations ?? (line.location ? [line.location] : []);
  const editText = (values: Text) =>
    onChange({
      ...line,
      texts: {
        ...line.texts,
        [language]: { ...line.texts[language], ...values },
      },
    });
  return (
    <>
      {proposed ? (
        <strong>{label}</strong>
      ) : (
        <label>
          {L("Artikel oder Leistung", "Item or service")}
          <select
            className="input"
            value={line.source}
            onChange={(event) =>
              onChange({
                ...line,
                ...(line.source ||
                !line.key.startsWith("line-") ||
                line.description
                  ? emptyTerms
                  : {}),
                source: event.currentTarget.value,
                location: "",
                texts: {},
                description: "",
                suggestion: undefined,
                operation: undefined,
              })
            }
          >
            <option value="">
              {L("Freie Leistungsposition", "Manual service line")}
            </option>
            {choices.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {line.source && !choice && (
              <option value={line.source}>{label}</option>
            )}
          </select>
        </label>
      )}
      {isBundle(line) &&
        (proposed ? (
          <p>
            {L("Lager für Handelsset", "Bundle location")} · {line.location}
          </p>
        ) : (
          <label>
            {L("Lager für Handelsset", "Bundle location")}
            <select
              className="input"
              required
              value={line.location}
              onChange={(event) =>
                onChange({
                  ...line,
                  location: event.currentTarget.value,
                  operation: undefined,
                })
              }
            >
              <option value="">{L("Lager wählen", "Choose a location")}</option>
              {locations.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))}
      {line.source && (
        <p>
          {L("Einheit", "Unit")} · {unit || "—"}
        </p>
      )}
      <div className={styles.fields}>
        <label>
          {L("Menge", "Quantity")}
          <Input
            type="number"
            min="1"
            max={MAX_SALES_QUANTITY}
            required={!proposed}
            value={line.quantity}
            onChange={(e) =>
              onChange({ ...line, quantity: e.currentTarget.value })
            }
          />
        </label>
        <label>
          {L("Nettopreis je Einheit", "Net unit price")}
          <Input
            inputMode="decimal"
            required={!proposed}
            value={line.unitNet}
            onChange={(e) =>
              onChange({ ...line, unitNet: e.currentTarget.value })
            }
          />
        </label>
        <label>
          {L("Steuersatz (%)", "Tax rate (%)")}
          <Input
            type="number"
            min="0"
            max="100"
            step="0.01"
            required={!proposed}
            value={line.tax}
            onChange={(e) => onChange({ ...line, tax: e.currentTarget.value })}
          />
        </label>
        <label>
          {L("Erlöskategorie", "Revenue category")}
          <select
            className="input"
            value={line.categoryId}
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
      {text.reference ? (
        text.articleName || line.texts[language]?.articleName !== undefined ? (
          <>
            <label>
              {L("Artikelbezeichnung im Beleg", "Item name on document")}
              <Input
                required={!proposed}
                maxLength={500}
                name={proposed ? undefined : `${line.key}-name`}
                value={text.articleName}
                onChange={(e) =>
                  editText({ articleName: e.currentTarget.value })
                }
              />
            </label>
            <label>
              {L("Leistung / Beschreibung", "Service / description")}
              <Textarea
                maxLength={contentLimits.salesDescription}
                name={proposed ? undefined : `${line.key}-description`}
                value={text.salesDescription ?? ""}
                onChange={(e) =>
                  editText({ salesDescription: e.currentTarget.value })
                }
              />
            </label>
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
        <label>
          {L("Leistung / Beschreibung", "Service / description")}
          <Input
            required={!proposed}
            maxLength={500}
            value={line.description}
            onChange={(e) =>
              onChange({ ...line, description: e.currentTarget.value })
            }
          />
        </label>
      )}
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
  const { L, choices, language } = ctx;
  const text = useLineText(candidate, ctx);
  const unit =
    candidate.suggestion?.unit || getChoice(candidate, choices)?.unit;
  const oldUnit = current.suggestion?.unit || getChoice(current, choices)?.unit;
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
              getChoice(current, choices)?.label ||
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
  ctx,
  ordinal,
  edit,
  remove,
  replacement,
  replacementOpen,
  maxLines,
  updateReplacement,
  add,
  added,
  propose,
}: {
  line: DraftLine;
  ctx: EditorContext;
  ordinal: number;
  edit: (line: DraftLine) => void;
  remove?: () => void;
  replacement?: DraftLine;
  replacementOpen: boolean;
  maxLines: boolean;
  updateReplacement: (line: DraftLine | null) => void;
  add: (selection: SuggestedSelection) => void;
  added: (selection: SuggestedSelection) => boolean;
  propose: (selection: SuggestedSelection) => void;
}) {
  const { L } = ctx;
  const text = useLineText(line, ctx);
  const section = useRef<HTMLFieldSetElement>(null);
  const wasReplacing = useRef(false);
  useEffect(() => {
    if (wasReplacing.current && !replacement)
      section.current?.querySelector("select")?.focus();
    wasReplacing.current = Boolean(replacement);
  }, [replacement]);
  return (
    <fieldset ref={section} className={styles.line}>
      <legend>
        {L("Position", "Line")} {ordinal}
      </legend>
      <LineFields
        line={line}
        text={text}
        ctx={ctx}
        onChange={(next) => {
          if (next.source !== line.source && replacement)
            updateReplacement(null);
          edit(next);
        }}
      />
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
            edit({ ...next, key: line.key });
            updateReplacement(null);
          }}
        />
      )}
      {remove && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={remove}
            aria-label={L(
              `Position ${ordinal} entfernen`,
              `Remove line ${ordinal}`,
            )}
          >
            {L("Position entfernen", "Remove line")}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
