"use client";

import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/workspace-context";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { SalesArticleCreation } from "@/platform/shell/types";
import { Copy, Plus, Trash2 } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Badge, Button, Input, Textarea } from "@/components/ui/primitives";
import type { Localize } from "./offer-suggestions";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
  validPositionPrice,
  type SalesPositionTermsValue,
} from "./sales-position-values";
import styles from "./sales-position-editor.module.css";

const cellSelector = "[data-position-cell]:not(:disabled)";
const firstCell = (row: HTMLElement) =>
  row.querySelector<HTMLElement>("[data-position-primary]:not(:disabled)") ??
  row.querySelector<HTMLElement>(cellSelector);

export function SalesPositionEditor<Row>({
  rows,
  rowId,
  limit,
  onAdd,
  onDuplicate,
  onRemove,
  renderRow,
  L,
  disabled,
}: {
  rows: readonly Row[];
  rowId: (row: Row) => string;
  limit: number;
  onAdd: () => string;
  onDuplicate: (row: Row) => string;
  onRemove: (row: Row) => void;
  renderRow: (row: Row, index: number) => ReactNode;
  L: Localize;
  disabled?: boolean;
}) {
  const region = useRef<HTMLFieldSetElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const full = rows.length >= limit;
  const findRow = (id: string) =>
    region.current?.querySelector<HTMLElement>(
      `[data-position-row="${CSS.escape(id)}"]`,
    );

  function focusRow(id: string) {
    requestAnimationFrame(() => {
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
      search.focus();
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
    const cells = Array.from(row.querySelectorAll<HTMLElement>(cellSelector));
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
      className={styles.editor}
      data-testid="sales-position-editor"
    >
      <legend>{L("Positionen", "Line items")}</legend>
      <ol className={styles.rows}>
        {rows.map((row, index) => {
          const id = rowId(row);
          const ordinal = index + 1;
          return (
            <li className={styles.row} data-position-row={id} key={id}>
              <fieldset className={styles.line}>
                <legend>{L(`Position ${ordinal}`, `Line ${ordinal}`)}</legend>
                {renderRow(row, index)}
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
                      const adjacent = rows[index + 1] ?? rows[index - 1];
                      onRemove(row);
                      if (adjacent) focusRow(rowId(adjacent));
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {L("Entfernen", "Remove")}
                  </Button>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <div>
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
}) {
  const feedbackId = useId();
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
    <div className={styles.fields}>
      {fields.map(({ key, label, ...input }) => {
        if (key === "unit" && unitControl)
          return (
            <div key={key} className={styles.field}>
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
        return (
          <div className={styles.field} key={key}>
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
                aria-describedby={feedback ? messageId : undefined}
                onBlur={() => touch(key)}
                onInvalid={() => touch(key)}
                onChange={(event) =>
                  onChange({ [key]: event.currentTarget.value })
                }
              />
            </label>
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
  unit?: string;
  locations?: readonly string[];
  searchText?: string;
};

export function SalesPositionArticlePicker({
  choices,
  value,
  onChange,
  L,
  currentLabel,
  disabled,
  onCreated,
  locations,
}: {
  choices: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
  L: Localize;
  currentLabel?: string;
  disabled?: boolean;
  onCreated?: (article: SalesArticleCreation) => void;
  locations?: readonly string[];
}) {
  const { project, locale } = useWorkspace();
  const { modules, salesArticleCreation: ArticleCreate } = useShell();
  const inventory = modules.find(({ id }) => id === "inventory");
  const canCreate = Boolean(
    onCreated &&
    ArticleCreate &&
    inventory &&
    moduleUsable(inventory) &&
    accessReaches(inventory.access, "editor"),
  );
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const picker = useRef<HTMLSelectElement>(null);
  function closeCreation() {
    setCreating(false);
    requestAnimationFrame(() => picker.current?.focus());
  }
  const normalized = query.trim().toLocaleLowerCase();
  const filtered = choices.filter(({ label, searchText }) =>
    [label, searchText].some((text) =>
      text?.toLocaleLowerCase().includes(normalized),
    ),
  );
  const current = choices.find((choice) => choice.value === value);
  return (
    <div className={styles.fields}>
      {(choices.length > 0 || canCreate || onCreated) && (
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
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              if (normalized && filtered.length === 1) {
                onChange(filtered[0]!.value);
                setQuery("");
              }
              picker.current?.focus();
            }}
          />
          {normalized && !filtered.length && (
            <span className="field-hint" role="status">
              {L("Keine passenden Artikel.", "No matching items.")}
            </span>
          )}
        </label>
      )}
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
          {filtered.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {canCreate && (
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
        </div>
      )}
      {creating &&
        ArticleCreate &&
        createPortal(
          <div
            onSubmit={(event) => event.stopPropagation()}
            onChange={(event) => event.stopPropagation()}
          >
            <ArticleCreate
              projectId={project.id}
              locale={locale}
              locations={locations}
              onClose={closeCreation}
              onCreated={(article) => {
                onCreated?.(article);
                setQuery("");
                closeCreation();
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
