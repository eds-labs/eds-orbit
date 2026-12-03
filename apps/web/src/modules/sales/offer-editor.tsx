"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Input, Loading, Textarea } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
import { ResourceError } from "@/platform/ui/collection";
import { languageName } from "@/platform/project-settings/catalog";
import { parseAmount } from "../../../../../packages/money/src/index";
import { contentLimits } from "../../../../../packages/schemas/src/inventory-content";
import {
  OfferSuggestions,
  offerReference,
  offerReferenceQuery,
  type Localize,
  type SuggestedSelection,
} from "./offer-suggestions";
import styles from "./offer-editor.module.css";

export type LineText = {
  description: string;
  articleName?: string | null;
  salesDescription?: string | null;
};

type StoredLine = LineText & {
  quantity: number;
  itemId?: string | null;
  articleId?: string | null;
  setLocation?: string;
  unitNet: string;
  taxBasisPoints: number;
  categoryId?: string | null;
};

export type Offer = {
  id: string;
  companyId: string;
  externalKey: string;
  revision: number;
  acceptedAt: string | null;
  snapshot: {
    recipient: { name: string; address: string; country: string };
    currency: string;
    businessType: string;
    contentLanguage?: string;
    lines: StoredLine[];
  };
};

export type OfferContext = {
  companies: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; kind: string }>;
  settings: { currencies: string[]; currencyDecimals: Record<string, number> };
};

export type OfferCatalog = {
  items: Array<{
    id: string;
    sku: string;
    variant: string;
    location: string;
    unit?: string;
  }>;
  nonstockArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    unit?: string;
  }>;
  setArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    locations: string[];
    unit?: string;
  }>;
  contentLanguages: { defaultLanguage: string; languages: string[] };
};

type Text = { articleName?: string; salesDescription?: string | null };
type DraftLine = {
  key: string;
  source: string;
  location: string;
  quantity: string;
  unitNet: string;
  tax: string;
  categoryId: string;
  description: string;
  texts: Record<string, Text>;
  suggestion?: SuggestedSelection;
  operation?: string;
};
type Choice = {
  value: string;
  label: string;
  unit?: string;
  locations?: string[];
};
type EditorContext = {
  base: string;
  language: string;
  L: Localize;
  choices: Choice[];
  categories: OfferContext["categories"];
  currency: string;
  decimals: number | undefined;
};

const MAX_SALES_QUANTITY = 1_000_000;
const MAX_OFFER_LINES = 100;
const emptyTerms = { quantity: "", unitNet: "", tax: "", categoryId: "" };
const manual = (key: string): DraftLine => ({
  key,
  source: "",
  location: "",
  description: "",
  texts: {},
  ...emptyTerms,
});

function restoreLine(
  line: StoredLine,
  index: number,
  language: string,
): DraftLine {
  const source = line.itemId
    ? `stock:${line.itemId}`
    : line.articleId
      ? `${line.setLocation ? "bundle" : "article"}:${line.articleId}`
      : "";
  return {
    key: `line-${index}`,
    source,
    location: line.setLocation ?? "",
    quantity: String(line.quantity),
    unitNet: line.unitNet,
    tax: String(line.taxBasisPoints / 100),
    categoryId: line.categoryId ?? "",
    description: line.description,
    texts:
      source && line.articleName
        ? {
            [language]: {
              articleName: line.articleName,
              salesDescription: line.salesDescription ?? null,
            },
          }
        : {},
  };
}

function catalogChoices(catalog: OfferCatalog, L: Localize): Choice[] {
  return [
    ...catalog.items.map((row) => ({
      value: `stock:${row.id}`,
      label: `${row.sku} · ${row.variant} · ${row.location}`,
      unit: row.unit,
    })),
    ...(catalog.setArticles ?? []).map((row) => ({
      value: `bundle:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("Handelsset", "Bundle")})`,
      unit: row.unit,
      locations: row.locations,
    })),
    ...(catalog.nonstockArticles ?? []).map((row) => ({
      value: `article:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("ohne Bestand", "nonstock")})`,
      unit: row.unit,
    })),
  ];
}

function getChoice(line: DraftLine, choices: Choice[]) {
  return choices.find(({ value }) => value === line.source);
}

function isBundle(line: DraftLine) {
  return line.source.startsWith("bundle:");
}

function validTerms(line: DraftLine, decimals: number | undefined) {
  const quantity = Number(line.quantity);
  const tax = Number(line.tax);
  if (
    decimals === undefined ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    quantity > MAX_SALES_QUANTITY ||
    !line.tax ||
    !Number.isFinite(tax) ||
    tax < 0 ||
    tax > 100 ||
    Math.abs(Math.round(tax * 100) - tax * 100) > 1e-8
  )
    return false;
  try {
    return parseAmount(line.unitNet, decimals) > 0n;
  } catch {
    return false;
  }
}

function snapshotLine(
  form: FormData,
  line: DraftLine,
  { L, decimals }: EditorContext,
) {
  const reference = offerReference(line.source);
  const articleName = t(form, `${line.key}-name`);
  if (reference && !articleName.trim()) {
    throw new Error(
      L("Lade zuerst die Artikeltexte.", "Load the item texts first."),
    );
  }
  if (isBundle(line) && !line.location) {
    throw new Error(
      L(
        "Wähle einen Lagerort für das Handelsset.",
        "Choose a stock location for the bundle.",
      ),
    );
  }
  if (!reference && !line.description.trim()) {
    throw new Error(
      L("Gib eine Leistungsbeschreibung ein.", "Enter a service description."),
    );
  }
  if (!validTerms(line, decimals)) {
    throw new Error(
      L(
        "Gib für jede Position Menge, Nettopreis und Steuersatz ein.",
        "Enter the quantity, net price and tax rate for each line.",
      ),
    );
  }
  return {
    ...(reference ?? {}),
    ...(isBundle(line) ? { setLocation: line.location } : {}),
    quantity: Number(line.quantity),
    unitNet: line.unitNet.trim(),
    taxBasisPoints: Math.round(Number(line.tax) * 100),
    categoryId: line.categoryId || null,
    ...(reference
      ? {
          articleName,
          salesDescription:
            t(form, `${line.key}-null-description`) === "1"
              ? null
              : t(form, `${line.key}-description`),
        }
      : { description: line.description }),
  };
}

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
                onChange({ ...line, location: event.currentTarget.value })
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
  return (
    <section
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

function OfferPosition({
  line,
  ctx,
  ordinal,
  edit,
  remove,
  replacement,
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
  updateReplacement: (line: DraftLine | null) => void;
  add: (selection: SuggestedSelection) => void;
  added: (selection: SuggestedSelection) => boolean;
  propose: (selection: SuggestedSelection) => void;
}) {
  const { L } = ctx;
  const text = useLineText(line, ctx);
  return (
    <fieldset className={styles.line}>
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
          disabled={Boolean(replacement)}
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

function operationKey(lineKey: string, selection: SuggestedSelection) {
  return JSON.stringify([lineKey, selection.source, selection.location]);
}

export function OfferEditor({
  base,
  sales,
  context,
  offer,
  save,
}: {
  base: string;
  sales: OfferCatalog;
  context: OfferContext | null;
  offer?: Offer;
  save: (body: unknown) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const defaultLanguage =
    offer?.snapshot.contentLanguage ??
    sales.contentLanguages?.defaultLanguage ??
    "";
  const [language, setLanguage] = useState(defaultLanguage);
  const [lines, setLines] = useState<DraftLine[]>(() =>
    offer
      ? offer.snapshot.lines.map((line, index) =>
          restoreLine(line, index, defaultLanguage),
        )
      : [{ ...manual("line-0"), quantity: "1", unitNet: "100.00" }],
  );
  const [replacement, setReplacement] = useState<{
    lineKey: string;
    line: DraftLine;
  } | null>(null);
  const start = offer?.snapshot;
  const [currency, setCurrency] = useState(start?.currency ?? "EUR");
  const ctx = {
    base,
    language,
    currency,
    decimals: context?.settings.currencyDecimals[currency],
    L,
    choices: catalogChoices(sales, L),
    categories:
      context?.categories.filter(({ kind }) => kind === "income") ?? [],
  };
  const currencies = Array.from(
    new Set([...(context?.settings.currencies ?? ["EUR", "USD"]), currency]),
  );
  const companies = context?.companies ?? [];
  const select = (selection: SuggestedSelection, key: string) => ({
    ...manual(key),
    source: selection.source,
    location: selection.location,
    suggestion: selection,
  });
  return (
    <ActionForm
      title={
        offer ? L("Angebotsentwurf bearbeiten", "Edit offer draft") : "offer"
      }
      submit={
        offer
          ? L("Neue Angebotsfassung speichern", "Save new offer revision")
          : L("Angebot speichern", "Save offer")
      }
      fields={[
        {
          name: "companyId",
          label: L("CRM-Kunde", "CRM customer"),
          value: offer?.companyId,
          options: companies.map(({ id, name }) => ({
            value: id,
            label: name,
          })),
        },
        {
          name: "name",
          label: L("Empfängername", "Recipient name"),
          value: start?.recipient.name,
        },
        {
          name: "address",
          label: L("Rechnungsanschrift", "Billing address"),
          value: start?.recipient.address,
        },
        {
          name: "country",
          label: L("Ländercode", "Country code"),
          value: start?.recipient.country,
        },
        {
          name: "businessType",
          label: L("Geschäftstyp", "Business type"),
          value: start?.businessType,
          options: ["B2B", "B2C"].map((value) => ({ value, label: value })),
        },
      ]}
      onSubmit={(form, requestKey) => {
        if (replacement)
          throw new Error(
            L(
              "Bestätige oder verwirf zuerst die Ersetzung.",
              "Confirm or cancel the replacement first.",
            ),
          );
        return save({
          companyId: t(form, "companyId"),
          externalKey: offer?.externalKey ?? requestKey,
          revision: offer ? offer.revision + 1 : 1,
          snapshot: {
            businessType: t(form, "businessType"),
            currency,
            ...(language ? { contentLanguage: language } : {}),
            recipient: {
              name: t(form, "name"),
              address: t(form, "address"),
              country: t(form, "country").toUpperCase(),
            },
            lines: lines.map((line) => snapshotLine(form, line, ctx)),
          },
        });
      }}
    >
      <label>
        {L("Währung", "Currency")}
        <select
          className="input"
          value={currency}
          onChange={(event) => setCurrency(event.currentTarget.value)}
        >
          {currencies.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      {sales.contentLanguages && (
        <label>
          {L("Belegsprache", "Document language")}
          <select
            className="input"
            value={language}
            onChange={(event) => setLanguage(event.currentTarget.value)}
          >
            {sales.contentLanguages.languages.map((value) => (
              <option key={value} value={value}>
                {languageName(value, locale)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={styles.lines}>
        {lines.map((line, index) => (
          <OfferPosition
            key={line.key}
            line={line}
            ctx={ctx}
            ordinal={index + 1}
            edit={(next) =>
              setLines((current) =>
                current.map((row) => (row.key === line.key ? next : row)),
              )
            }
            remove={
              lines.length > 1
                ? () => {
                    if (replacement?.lineKey === line.key) setReplacement(null);
                    setLines((current) =>
                      current.filter((row) => row.key !== line.key),
                    );
                  }
                : undefined
            }
            replacement={
              replacement?.lineKey === line.key ? replacement.line : undefined
            }
            updateReplacement={(value) =>
              setReplacement(value ? { lineKey: line.key, line: value } : null)
            }
            added={(selection) =>
              lines.some(
                (row) => row.operation === operationKey(line.key, selection),
              )
            }
            add={(selection) => {
              const operation = operationKey(line.key, selection);
              const next = {
                ...select(selection, crypto.randomUUID()),
                operation,
              };
              setLines((current) =>
                current.length >= MAX_OFFER_LINES ||
                current.some((row) => row.operation === operation)
                  ? current
                  : [...current, next],
              );
            }}
            propose={(selection) =>
              setReplacement({
                lineKey: line.key,
                line: select(selection, `replacement-${line.key}`),
              })
            }
          />
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={lines.length >= MAX_OFFER_LINES}
            onClick={() => {
              const next = manual(crypto.randomUUID());
              setLines((current) =>
                current.length < MAX_OFFER_LINES ? [...current, next] : current,
              );
            }}
          >
            {L("Weitere Position", "Add another line")}
          </Button>
        </div>
      </div>
    </ActionForm>
  );
}

export function OfferRevisionPanel(props: Parameters<typeof OfferEditor>[0]) {
  const { locale } = useWorkspace();
  const [opened, setOpened] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {locale === "de" ? "Angebotsentwurf bearbeiten" : "Edit offer draft"}
      </summary>
      {opened && <OfferEditor {...props} />}
    </details>
  );
}
