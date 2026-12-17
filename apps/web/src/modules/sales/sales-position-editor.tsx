"use client";

import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/workspace-context";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { SalesArticleCreation } from "@/platform/shell/types";
import { Copy, Ellipsis, Plus, Search, Trash2 } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { SalesLineCatalogView } from "../../../../../packages/schemas/src/sales-line";
import type { Localize } from "./offer-suggestions";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
  validPositionPrice,
  type SalesPositionPriceStatus,
  type SalesPositionTermsValue,
} from "./sales-position-values";
import styles from "./sales-position-editor.module.css";

const cellSelector = "[data-position-cell]:not(:disabled)";
const firstCell = (row: HTMLElement) =>
  row.querySelector<HTMLElement>("[data-position-primary]:not(:disabled)") ??
  row.querySelector<HTMLElement>(cellSelector);

export type SalesPositionRowControls = {
  details: (content: ReactNode) => ReactNode;
};

function showDetails(control: HTMLElement) {
  const panel = control.closest<HTMLDetailsElement>(
    "details[data-position-details]",
  );
  if (!panel || panel.open) return false;
  panel.open = true;
  return true;
}

export function useSalesLineCatalog(base: string | null) {
  const path = base ? `${base}/line-catalog` : null;
  const resource = useResource<SalesLineCatalogView>(path);
  const catalog =
    path && resource.path === path && !resource.loading ? resource.data : null;
  const error = path && resource.errorPath === path ? resource.error : null;
  const status =
    catalog?.availability ??
    (!path
      ? "inactive"
      : error
        ? [401, 403].includes(error.status)
          ? "forbidden"
          : "error"
        : "loading");
  return { catalog, status, refresh: resource.refresh };
}

export type SalesLineCatalogResource = ReturnType<typeof useSalesLineCatalog>;

function CatalogStatus({
  resource: { status, refresh },
  L,
}: {
  resource: SalesLineCatalogResource;
  L: Localize;
}) {
  if (status === "loading")
    return (
      <Loading
        label={L("Artikelkatalog wird geladen …", "Loading item catalog…")}
      />
    );
  if (status === "error")
    return (
      <Alert kind="error">
        {L(
          "Der Artikelkatalog konnte nicht geladen werden.",
          "Could not load the item catalog.",
        )}{" "}
        <Button type="button" size="sm" variant="outline" onClick={refresh}>
          {L("Erneut versuchen", "Retry")}
        </Button>
      </Alert>
    );
  if (status === "forbidden" || status === "unavailable")
    return (
      <Alert kind="warning">
        {status === "forbidden"
          ? L(
              "Du hast keine Berechtigung für den Artikelkatalog.",
              "You do not have permission to access the item catalog.",
            )
          : L(
              "Der Artikelkatalog ist in diesem Projekt nicht verfügbar.",
              "The item catalog is unavailable in this project.",
            )}
      </Alert>
    );
  return null;
}

export function SalesPositionEditor<Row>({
  rows,
  rowId,
  limit,
  onAdd,
  onDuplicate,
  onRemove,
  renderRow,
  lineAmounts,
  totals,
  invalidId,
  catalog,
  L,
  disabled,
}: {
  rows: readonly Row[];
  rowId: (row: Row) => string;
  limit: number;
  onAdd: () => string;
  onDuplicate: (row: Row) => string;
  onRemove: (row: Row) => void;
  renderRow: (
    row: Row,
    index: number,
    controls: SalesPositionRowControls,
  ) => ReactNode;
  lineAmounts: readonly (string | undefined)[];
  totals: ReactNode;
  invalidId?: string;
  catalog?: SalesLineCatalogResource;
  L: Localize;
  disabled?: boolean;
}) {
  const region = useRef<HTMLFieldSetElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const firstInvalid = useRef<HTMLElement | null>(null);
  const full = rows.length >= limit;
  const findRow = (id: string) =>
    region.current?.querySelector<HTMLElement>(
      `[data-position-row="${CSS.escape(id)}"]`,
    );

  useLayoutEffect(() => {
    const invalid = invalidId
      ? region.current?.querySelector<HTMLElement>(`#${CSS.escape(invalidId)}`)
      : null;
    if (invalid) showDetails(invalid);
  }, [invalidId]);

  function focusRow(id: string) {
    const active = document.activeElement;
    requestAnimationFrame(() => {
      if (
        document.activeElement !== active &&
        document.activeElement !== document.body
      )
        return;
      const row = findRow(id);
      if (row) firstCell(row)?.focus();
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLFieldSetElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || disabled)
      return;
    if (!(event.target instanceof HTMLElement)) return;
    const row = event.target.closest<HTMLElement>("[data-position-row]");
    if (!row) return;
    if (event.key === "F2") {
      const search = row.querySelector<HTMLElement>(
        "[data-position-search]:not(:disabled)",
      );
      if (!search) return;
      event.preventDefault();
      showDetails(search);
      search.focus();
      if (search.getAttribute("role") === "combobox") search.click();
      return;
    }
    const index = rows.findIndex(
      (entry) => rowId(entry) === row.dataset.positionRow,
    );
    const cell = event.target.dataset.positionCell;
    if (
      event.altKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      const adjacent = rows[index + (event.key === "ArrowUp" ? -1 : 1)];
      if (!adjacent) return;
      const target = findRow(rowId(adjacent));
      if (!target) return;
      event.preventDefault();
      const sameCell = cell
        ? target.querySelector<HTMLElement>(
            `[data-position-cell="${CSS.escape(cell)}"]:not(:disabled)`,
          )
        : null;
      if (sameCell) showDetails(sameCell);
      (sameCell ?? firstCell(target))?.focus();
      return;
    }
    if (
      !cell ||
      event.key !== "Enter" ||
      event.altKey ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      !(event.target instanceof HTMLInputElement)
    )
      return;
    const cells = Array.from(
      row.querySelectorAll<HTMLElement>(cellSelector),
    ).filter(
      (control) =>
        !control.closest("details:not([open])") &&
        control.getClientRects().length > 0,
    );
    const following = cells[cells.indexOf(event.target) + 1];
    const nextRow = rows[index + 1];
    const target = nextRow && findRow(rowId(nextRow));
    event.preventDefault();
    (following ?? (target ? firstCell(target) : addButton.current))?.focus();
  }

  return (
    <fieldset
      ref={region}
      disabled={disabled}
      onKeyDown={onKeyDown}
      onInvalidCapture={(event) => {
        if (!(event.target instanceof HTMLElement)) return;
        const control = event.target;
        const opened = showDetails(control);
        if (firstInvalid.current) return;
        firstInvalid.current = control;
        requestAnimationFrame(() => {
          firstInvalid.current = null;
          // Some browsers do not move focus when invalidation opens a disclosure.
          if (
            opened &&
            control.isConnected &&
            document.activeElement !== control
          )
            control.focus();
        });
      }}
      className={styles.editor}
      data-testid="sales-position-editor"
    >
      <legend>{L("Positionen", "Line items")}</legend>
      {catalog && <CatalogStatus resource={catalog} L={L} />}
      <div className={styles.scroll}>
        <div className={styles.sticky}>
          <div className={styles.toolbar}>
            <Button
              ref={addButton}
              type="button"
              variant="outline"
              size="sm"
              disabled={full}
              onClick={() => focusRow(onAdd())}
            >
              <Plus size={16} aria-hidden="true" />
              {L("Position hinzufügen", "Add line")}
            </Button>
            {totals}
          </div>
          <div
            className={styles.columns}
            data-position-columns
            aria-hidden="true"
          >
            <span>{L("Pos.", "No.")}</span>
            <span>{L("Artikel", "Item")}</span>
            <span>{L("Bezeichnung", "Description")}</span>
            <span>{L("Menge", "Quantity")}</span>
            <span>{L("Einheit", "Unit")}</span>
            <span>{L("Einzelpreis netto", "Net unit price")}</span>
            <span>{L("Rabatt (%)", "Discount (%)")}</span>
            <span>{L("Summe netto", "Net amount")}</span>
          </div>
        </div>
        <ol className={styles.rows}>
          {rows.map((row, index) => {
            const id = rowId(row);
            const ordinal = index + 1;
            return (
              <li className={styles.row} data-position-row={id} key={id}>
                <fieldset className={styles.line}>
                  <legend>{L(`Position ${ordinal}`, `Line ${ordinal}`)}</legend>
                  <span className={styles.ordinal} aria-hidden="true">
                    {ordinal}
                  </span>
                  {renderRow(row, index, {
                    details: (content) => (
                      <details className={styles.details} data-position-details>
                        <summary
                          data-position-details-toggle
                          aria-label={L(
                            `Details zu Position ${ordinal}`,
                            `Line ${ordinal} details`,
                          )}
                        >
                          <Ellipsis size={16} aria-hidden="true" />
                          <span>{L("Details", "Details")}</span>
                        </summary>
                        <div className={styles.detailsBody}>
                          {content}
                          <div className={styles.rowActions}>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={full}
                              aria-label={L(
                                `Position ${ordinal} duplizieren`,
                                `Duplicate line ${ordinal}`,
                              )}
                              onClick={() => focusRow(onDuplicate(row))}
                            >
                              <Copy size={16} aria-hidden="true" />
                              {L("Duplizieren", "Duplicate")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={rows.length <= 1}
                              aria-label={L(
                                `Position ${ordinal} entfernen`,
                                `Remove line ${ordinal}`,
                              )}
                              onClick={() => {
                                const adjacent =
                                  rows[index + 1] ?? rows[index - 1];
                                onRemove(row);
                                if (adjacent) focusRow(rowId(adjacent));
                              }}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                              {L("Entfernen", "Remove")}
                            </Button>
                          </div>
                        </div>
                      </details>
                    ),
                  })}
                  <div className={styles.amount}>
                    <span>{L("Summe netto", "Net amount")}</span>
                    <strong data-position-net>
                      {lineAmounts[index] ?? "—"}
                    </strong>
                  </div>
                </fieldset>
              </li>
            );
          })}
        </ol>
      </div>
    </fieldset>
  );
}

type Term = keyof SalesPositionTermsValue;

export function SalesPositionTerms({
  value,
  onChange,
  fieldId,
  invalidId,
  L,
  disabled,
  unitReadOnly,
  unitControl,
  unitRequired = true,
  required = true,
  decimals,
  priceStatus,
  priceSourceLabel,
  part = "all",
}: {
  value: SalesPositionTermsValue;
  onChange: (changes: Partial<SalesPositionTermsValue>) => void;
  fieldId?: (field: Term) => string;
  invalidId?: string;
  L: Localize;
  disabled?: boolean;
  unitReadOnly?: boolean;
  unitControl?: ReactNode;
  unitRequired?: boolean;
  required?: boolean;
  decimals?: number;
  priceStatus?: SalesPositionPriceStatus;
  priceSourceLabel?: string;
  part?: "all" | "main" | "tax";
}) {
  const feedbackId = useId();
  const priceStatusLabel = priceSourceLabel ?? (priceStatus
    ? {
        missing: L("Preis manuell eingeben", "Enter price manually"),
        manual: L("Manueller Preis", "Manual price"),
        recorded: L("Gespeicherter Preis", "Recorded price"),
        automatic: L("Preis aus Preisliste", "Price book price"),
        checking: L("Preis wird ermittelt …", "Checking price…"),
        review: L("Preis erneut prüfen", "Review price again"),
      }[priceStatus]
    : undefined);
  const [touched, setTouched] = useState<Partial<Record<Term, boolean>>>({});
  const touch = (key: Term) =>
    setTouched((previous) =>
      previous[key] ? previous : { ...previous, [key]: true },
    );
  const fields: ReadonlyArray<{
    key: Term;
    label: string;
    inputMode: "numeric" | "decimal" | "text";
  }> = [
    {
      key: "quantity",
      label: L("Menge", "Quantity"),
      inputMode: "decimal",
    },
    { key: "unit", label: L("Einheit", "Unit"), inputMode: "text" },
    {
      key: "unitNet",
      label: L("Nettostückpreis", "Net unit price"),
      inputMode: "decimal",
    },
    {
      key: "discount",
      label: L("Rabatt (%)", "Discount (%)"),
      inputMode: "decimal",
    },
    {
      key: "taxRate",
      label: L("Steuersatz (%)", "Tax rate (%)"),
      inputMode: "decimal",
    },
  ];
  return (
    <div className={styles.fields} data-position-terms={part}>
      {fields
        .filter(
          ({ key }) =>
            part === "all" || (key === "taxRate") === (part === "tax"),
        )
        .map(({ key, label, ...input }) => {
          if (key === "unit" && unitControl)
            return (
              <div
                key={key}
                className={styles.field}
                data-position-column={key}
              >
                {unitControl}
              </div>
            );
          const text = value[key];
          if (text === undefined) return null;
          const id = fieldId?.(key);
          const invalid = Boolean(id && id === invalidId);
          const mandatory =
            required && key !== "discount" && (key !== "unit" || unitRequired);
          const feedback =
            invalid || touched[key]
              ? positionTermError(key, text, mandatory, decimals, L)
              : undefined;
          const messageId = `${feedbackId}-${key}`;
          const priceStatusId =
            key === "unitNet" && priceStatusLabel
              ? `${messageId}-source`
              : undefined;
          const description = [priceStatusId, feedback && messageId]
            .filter(Boolean)
            .join(" ");
          return (
            <div className={styles.field} key={key} data-position-column={key}>
              <label className={styles.field}>
                {label}
                <Input
                  {...input}
                  id={id}
                  data-position-cell={key}
                  value={text}
                  readOnly={key === "unit" && unitReadOnly}
                  disabled={disabled}
                  required={mandatory}
                  maxLength={
                    key === "unit" ? 32 : key === "unitNet" ? 80 : undefined
                  }
                  aria-invalid={invalid || Boolean(feedback) || undefined}
                  aria-describedby={description || undefined}
                  onBlur={() => touch(key)}
                  onInvalid={() => touch(key)}
                  onChange={(event) =>
                    onChange({ [key]: event.currentTarget.value })
                  }
                />
              </label>
              {priceStatusId && (
                <small
                  id={priceStatusId}
                  className={styles.priceHint}
                  data-price-source={priceStatus}
                >
                  {priceStatusLabel}
                </small>
              )}
              {feedback && (
                <span id={messageId} className={styles.feedback}>
                  {feedback}
                </span>
              )}
            </div>
          );
        })}
    </div>
  );
}

function positionTermError(
  key: Term,
  value: string,
  required: boolean,
  decimals: number | undefined,
  L: Localize,
) {
  if (!value.trim() && !required) return;
  switch (key) {
    case "quantity":
      if (parsePositionQuantity(value) === undefined) {
        return L(
          "Gib eine positive Menge bis 1.000.000 mit höchstens sechs Nachkommastellen ein.",
          "Enter a positive quantity up to 1,000,000 with at most six decimal places.",
        );
      }
      break;
    case "unit":
      if (!value.trim()) return L("Gib eine Einheit ein.", "Enter a unit.");
      break;
    case "unitNet":
      if (
        !value.trim() ||
        (decimals !== undefined && !validPositionPrice(value, decimals))
      ) {
        return L(
          "Gib einen positiven Nettopreis ein.",
          "Enter a positive net unit price.",
        );
      }
      break;
    case "taxRate":
    case "discount":
      if (!Number.isFinite(parsePositionBasisPoints(value))) {
        return L(
          "Gib 0 bis 100 % mit bis zu zwei Nachkommastellen ein.",
          "Enter 0 to 100% with up to two decimals.",
        );
      }
  }
}

type Choice = {
  value: string;
  label: string;
  stockLocation?: string;
  articleId?: string;
  unit?: string;
  locations?: readonly string[];
  searchText?: string;
};

export function LegacySalesPositionArticlePicker({
  choices,
  catalogReady,
  value,
  onChange,
  L,
  currentLabel,
  disabled,
  onCreated,
  locations,
  compact,
}: {
  choices: readonly Choice[];
  catalogReady: boolean;
  value: string;
  onChange: (value: string) => void;
  L: Localize;
  currentLabel?: string;
  disabled?: boolean;
  onCreated?: (article: SalesArticleCreation) => void;
  locations?: readonly string[];
  compact?: boolean;
}) {
  const [query, setQuery] = useState("");
  const picker = useRef<HTMLSelectElement>(null);
  const normalized = query.trim().toLocaleLowerCase();
  const filtered = choices.filter(({ label, searchText }) =>
    [label, searchText].some((text) =>
      text?.toLocaleLowerCase().includes(normalized),
    ),
  );
  const current = choices.find((choice) => choice.value === value);
  const articles = filtered.filter(({ stockLocation }) => !stockLocation);
  const positions = filtered.filter(({ stockLocation }) => stockLocation);
  const uniqueArticle = articles.length === 1 ? articles[0] : undefined;
  const keyboardMatch =
    filtered.length === 1
      ? filtered[0]
      : positions.length === 1 &&
          uniqueArticle?.articleId &&
          filtered.every(
            ({ articleId }) => articleId === uniqueArticle.articleId,
          )
        ? uniqueArticle
        : undefined;
  const feedbackId = useId();
  const noMatches = catalogReady && filtered.length === 0;
  const search = (
    <div className={styles.field}>
      <label className={styles.field}>
        {L("Artikel suchen", "Search items")}
        <Input
          type="search"
          maxLength={160}
          value={query}
          disabled={disabled}
          data-position-cell="article-search"
          data-position-search=""
          aria-keyshortcuts="F2"
          aria-describedby={noMatches ? feedbackId : undefined}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (catalogReady && normalized && keyboardMatch) {
              onChange(keyboardMatch.value);
              setQuery("");
            }
            picker.current?.focus();
          }}
        />
      </label>
      {noMatches && (
        <span id={feedbackId} className="field-hint" role="status">
          {normalized
            ? L("Keine passenden Artikel.", "No matching items.")
            : L(
                "Keine verkaufsfähigen Artikel verfügbar.",
                "No saleable items are available.",
              )}
        </span>
      )}
    </div>
  );
  const create = onCreated && (
    <SalesArticleCreateAction
      selectionRef={picker}
      disabled={disabled}
      locations={locations}
      onCreated={(article) => {
        onCreated(article);
        setQuery("");
      }}
      L={L}
    />
  );
  return (
    <div className={styles.picker}>
      <label className={styles.field}>
        {L("Artikel oder Leistung", "Item or service")}
        <select
          className="input"
          ref={picker}
          data-position-cell="article"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.currentTarget.value);
            setQuery("");
          }}
        >
          <option value="">
            {L("Freie Leistungsposition", "Manual service line")}
          </option>
          {value && !filtered.some((choice) => choice.value === value) && (
            <option value={value}>
              {current?.label ?? currentLabel ?? value}
            </option>
          )}
          {articles.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
          {positions.length > 0 && (
            <optgroup label={L("Lagerpositionen", "Stock positions")}>
              {positions.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {compact ? (
        <details className={styles.search} data-position-details>
          <summary aria-label={L("Artikelsuche (F2)", "Find item (F2)")}>
            <Search size={16} aria-hidden="true" />
            <span>{L("Artikelsuche (F2)", "Find item (F2)")}</span>
          </summary>
          <div className={styles.fields}>
            {search}
            {create}
          </div>
        </details>
      ) : (
        <>
          {search}
          {create}
        </>
      )}
    </div>
  );
}

export function SalesArticleCreateAction({
  onCreated,
  selectionRef,
  disabled,
  locations,
  L,
}: {
  onCreated: (article: SalesArticleCreation) => void;
  selectionRef: RefObject<HTMLElement | null>;
  disabled?: boolean;
  locations?: readonly string[];
  L: Localize;
}) {
  const { project, locale } = useWorkspace();
  const { modules, salesArticleCreation: ArticleCreate } = useShell();
  const inventory = modules.find(({ id }) => id === "inventory");
  const [creating, setCreating] = useState(false);
  if (
    !ArticleCreate ||
    !inventory ||
    !moduleUsable(inventory) ||
    !accessReaches(inventory.access, "editor")
  )
    return null;

  function close() {
    setCreating(false);
    requestAnimationFrame(() => selectionRef.current?.focus());
  }
  return (
    <div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => setCreating(true)}
        data-testid="sales-create-item"
      >
        {L("Artikel anlegen", "Create item")}
      </Button>
      {creating &&
        createPortal(
          <div
            onSubmit={(event) => event.stopPropagation()}
            onChange={(event) => event.stopPropagation()}
          >
            <ArticleCreate
              projectId={project.id}
              locale={locale}
              locations={locations}
              onClose={close}
              onCreated={(article) => {
                onCreated(article);
                close();
              }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}

export function SalesPositionText({
  field,
  value,
  onChange,
  L,
  label,
  id,
  name,
  invalid,
  disabled,
  required,
  maxLength,
}: {
  field: "description" | "articleName" | "salesDescription";
  value: string;
  onChange: (text: string) => void;
  L: Localize;
  label?: string;
  id?: string;
  name?: string;
  invalid?: boolean;
  disabled?: boolean;
  required?: boolean;
  maxLength?: number;
}) {
  const Control = field === "salesDescription" ? Textarea : Input;
  const labels = {
    articleName: L("Artikelbezeichnung im Beleg", "Item name on document"),
    salesDescription: L("Leistung / Beschreibung", "Service / description"),
    description: L("Beschreibung", "Description"),
  };
  return (
    <label className={styles.field}>
      {label ?? labels[field]}
      <Control
        id={id}
        name={name}
        value={value}
        disabled={disabled}
        required={required}
        maxLength={maxLength}
        data-position-cell={field}
        data-position-primary={field !== "salesDescription" ? "" : undefined}
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

export function SalesPositionStockLocation({
  location,
  L,
}: {
  location?: string;
  L: Localize;
}) {
  if (!location) return null;
  return (
    <dl className={styles.priceSource}>
      <dt>{L("Lagerstandort", "Stock location")}</dt>
      <dd>{location}</dd>
    </dl>
  );
}

export function SalesPositionPriceSource({
  source,
  value,
  L,
}: {
  source?: "manual";
  value: string;
  L: Localize;
}) {
  if (!value.trim()) return null;
  return (
    <div className={styles.priceSource}>
      {L("Preisquelle", "Price source")}
      <Badge>
        {source === "manual"
          ? L("Manuell", "Manual")
          : L("Gespeicherter Preis", "Recorded price")}
      </Badge>
    </div>
  );
}
