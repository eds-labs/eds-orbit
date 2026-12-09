"use client";

import { useEffect, useId, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  StudioTableDefinition,
  StudioTableFilter,
  StudioTableFilterOperator,
  StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import { moveStudioColumn, updateStudioColumn } from "./table-columns";
import styles from "./table.module.css";

type FilterState = StudioTableLayout["filters"][number];
type FilterDefault = NonNullable<FilterState["value"]>;
type Props = {
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
  locale: Locale;
  selectedId: string;
  tab: "column" | "filters" | "options";
  tabPanel?: boolean;
  onChange: (layout: StudioTableLayout) => void;
};

const formats: Record<string, [string, string]> = {
  default: ["Standard", "Default"],
  truncate: ["Abschneiden", "Truncate"],
  wrap: ["Umbruch", "Wrap"],
  short: ["Kurz", "Short"],
  long: ["Lang", "Long"],
  small: ["Klein", "Small"],
  medium: ["Mittel", "Medium"],
  number: ["Zahl", "Number"],
};
const operators: Record<StudioTableFilterOperator, [string, string]> = {
  equals: ["Ist gleich", "Equals"],
  contains: ["Enthält", "Contains"],
  in: ["Ist einer von", "Is one of"],
  between: ["Zwischen", "Between"],
};

function ColumnSettings({
  definition,
  layout,
  locale,
  selectedId,
  onChange,
}: Props) {
  const de = locale === "de";
  const id = useId();
  const metadata = definition.columns.find((entry) => entry.id === selectedId);
  if (!metadata)
    return <p>{de ? "Wähle eine Spalte aus." : "Select a column."}</p>;
  const column = layout.columns.find((entry) => entry.id === selectedId);
  const position = layout.columns.findIndex((entry) => entry.id === selectedId);
  const set = (changes: Parameters<typeof updateStudioColumn>[2]) =>
    onChange(updateStudioColumn(layout, selectedId, changes));
  const show = () => {
    if (column) set({ visible: true });
    else
      onChange({
        ...layout,
        columns: [
          ...layout.columns,
          { id: selectedId, visible: true, width: metadata.defaultWidth },
        ],
      });
  };
  return (
    <div className={styles.fields}>
      <strong>{metadata.label[locale]}</strong>
      <small className={styles.context}>{metadata.description[locale]}</small>
      <code>{selectedId}</code>
      <small>
        {metadata.permission ?? definition.permission}
        {metadata.license ? ` · ${metadata.license}` : ""}
      </small>
      {metadata.status === "deprecated" ? (
        <p>{de ? "Diese Spalte läuft aus." : "This column is deprecated."}</p>
      ) : !column ? (
        <Button type="button" variant="outline" onClick={show}>
          {de ? "Spalte hinzufügen" : "Add column"}
        </Button>
      ) : (
        <>
          <label>
            <input
              type="checkbox"
              checked={column.visible}
              disabled={metadata.protected}
              onChange={(event) => set({ visible: event.target.checked })}
            />{" "}
            {metadata.protected
              ? de
                ? "Sichtbar · geschützt"
                : "Visible · protected"
              : de
                ? "Spalte sichtbar"
                : "Column visible"}
          </label>
          <label htmlFor={`${id}-label`}>{de ? "Bezeichnung" : "Label"}</label>
          <input
            id={`${id}-label`}
            className="input"
            key={`${selectedId}-${column.label ?? ""}`}
            defaultValue={column.label ?? ""}
            placeholder={metadata.label[locale]}
            maxLength={100}
            onBlur={(event) => {
              const label = event.currentTarget.value.trim() || undefined;
              if (column.label !== label) set({ label });
            }}
          />
          <label htmlFor={`${id}-width`}>
            {de ? "Spaltenbreite" : "Column width"}
          </label>
          <input
            id={`${id}-width`}
            className="input"
            type="number"
            key={`${selectedId}-${column.width}`}
            defaultValue={column.width}
            min={metadata.minWidth}
            max={metadata.maxWidth}
            step={1}
            onBlur={(event) => {
              const width = event.currentTarget.valueAsNumber;
              if (Number.isFinite(width)) {
                const bounded = Math.min(
                  metadata.maxWidth,
                  Math.max(metadata.minWidth, Math.round(width)),
                );
                if (bounded !== column.width) set({ width: bounded });
              }
            }}
          />
          <label htmlFor={`${id}-align`}>
            {de ? "Ausrichtung" : "Alignment"}
          </label>
          <select
            className="input"
            id={`${id}-align`}
            value={column.align ?? ""}
            onChange={(event) =>
              set({
                align: (event.target.value || undefined) as typeof column.align,
              })
            }
          >
            <option value="">{de ? "Standard" : "Default"}</option>
            <option value="left">{de ? "Links" : "Left"}</option>
            <option value="center">{de ? "Mitte" : "Center"}</option>
            <option value="right">{de ? "Rechts" : "Right"}</option>
          </select>
          {metadata.formats.length > 1 && (
            <>
              <label htmlFor={`${id}-format`}>{de ? "Format" : "Format"}</label>
              <select
                className="input"
                id={`${id}-format`}
                value={column.format ?? "default"}
                onChange={(event) =>
                  set({ format: event.target.value as typeof column.format })
                }
              >
                {metadata.formats.map((format) => (
                  <option value={format} key={format}>
                    {formats[format]?.[de ? 0 : 1] ?? format}
                  </option>
                ))}
              </select>
            </>
          )}
          {metadata.fixable && definition.features.pinning && (
            <>
              <label htmlFor={`${id}-pin`}>
                {de ? "Fixierung" : "Pinning"}
              </label>
              <select
                id={`${id}-pin`}
                className="input"
                value={column.pin ?? ""}
                onChange={(event) =>
                  set({
                    pin: (event.target.value || undefined) as typeof column.pin,
                  })
                }
              >
                <option value="">{de ? "Keine" : "None"}</option>
                <option value="left">{de ? "Links" : "Left"}</option>
                <option value="right">{de ? "Rechts" : "Right"}</option>
              </select>
            </>
          )}
          {metadata.sortable && (
            <label>
              <input
                type="checkbox"
                checked={column.sortable !== false}
                disabled={layout.sorting.some(
                  ({ id: sortId }) => sortId === column.id,
                )}
                onChange={(event) => set({ sortable: event.target.checked })}
              />{" "}
              {de ? "Sortierbar" : "Sortable"}
            </label>
          )}
          {metadata.filterable && (
            <small className={styles.context}>
              {de
                ? "Fachliche Filter werden im Register Filter konfiguriert."
                : "Configure domain filters on the Filter tab."}
            </small>
          )}
          <div className={styles.tools}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={position < 1}
              onClick={() =>
                onChange(
                  moveStudioColumn(
                    layout,
                    selectedId,
                    layout.columns[position - 1]!.id,
                  ),
                )
              }
            >
              <ArrowUp aria-hidden="true" />
              {de ? "Nach oben" : "Move up"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={position >= layout.columns.length - 1}
              onClick={() =>
                onChange(
                  moveStudioColumn(
                    layout,
                    selectedId,
                    layout.columns[position + 1]!.id,
                  ),
                )
              }
            >
              <ArrowDown aria-hidden="true" />
              {de ? "Nach unten" : "Move down"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function FilterValue({
  filter,
  value,
  locale,
  onChange,
}: {
  filter: StudioTableFilter;
  value?: FilterDefault;
  locale: Locale;
  onChange: (value?: FilterDefault) => void;
}) {
  const de = locale === "de";
  const id = useId();
  const storedValue = value ? String(value.value) : "";
  const [picked, setPicked] = useState(value?.operator ?? filter.operators[0]);
  const operator = value?.operator ?? picked;
  const [draft, setDraft] = useState(storedValue);
  useEffect(() => setDraft(storedValue), [storedValue]);
  const structured = operator === "between" || operator === "in";
  const reference = ["reference", "references", "category"].includes(
    filter.dataType,
  );
  const label = filter.label[locale];
  if (!operator || filter.nativeOnly)
    return (
      <small className={styles.context}>
        {de
          ? "Werte werden in der Fachansicht gewählt."
          : "Choose values in the owning view."}
      </small>
    );
  function updateText(next: string) {
    setDraft(next);
    if (!next.trim()) {
      onChange(undefined);
      return;
    }
    let input: string | number | Array<string | number> = next.trim();
    if (structured) {
      const entries = next
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      if (!entries.length || (operator === "between" && entries.length !== 2))
        return;
      input = filter.dataType === "number" ? entries.map(Number) : entries;
      if (
        input.some(
          (entry) => typeof entry === "number" && !Number.isFinite(entry),
        )
      )
        return;
    } else if (filter.dataType === "number") {
      input = Number(next);
      if (!Number.isFinite(input)) return;
    }
    onChange({ operator, value: input });
  }
  return (
    <div className={styles.ruleValue}>
      {filter.operators.length > 1 && (
        <label htmlFor={`${id}-operator`}>
          {de ? "Operator" : "Operator"}
          <select
            className="input"
            id={`${id}-operator`}
            value={operator}
            onChange={(event) => {
              setPicked(event.target.value as StudioTableFilterOperator);
              setDraft("");
              onChange(undefined);
            }}
          >
            {filter.operators.map((candidate) => (
              <option key={candidate} value={candidate}>
                {operators[candidate][de ? 0 : 1]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label htmlFor={`${id}-value`}>
        {de ? "Standardwert" : "Default value"}
        {filter.dataType === "boolean" || (filter.values && !structured) ? (
          <select
            id={`${id}-value`}
            className="input"
            aria-label={`${label} · ${de ? "Standardwert" : "Default value"}`}
            value={value === undefined ? "" : String(value.value)}
            onChange={(event) => {
              const selected = event.target.value;
              onChange(
                selected === ""
                  ? undefined
                  : {
                      operator,
                      value:
                        filter.dataType === "boolean"
                          ? selected === "true"
                          : selected,
                    },
              );
            }}
          >
            <option value="">{de ? "Nicht gesetzt" : "Unset"}</option>
            {filter.dataType === "boolean" ? (
              <>
                <option value="true">{de ? "Ja" : "Yes"}</option>
                <option value="false">{de ? "Nein" : "No"}</option>
              </>
            ) : (
              filter.values?.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))
            )}
          </select>
        ) : (
          <input
            id={`${id}-value`}
            className="input"
            aria-label={`${label} · ${de ? "Standardwert" : "Default value"}`}
            type={
              structured
                ? "text"
                : filter.dataType === "date"
                  ? "date"
                  : filter.dataType === "number"
                    ? "number"
                    : "text"
            }
            value={draft}
            maxLength={structured ? 1500 : (filter.maxLength ?? 500)}
            placeholder={
              reference
                ? structured
                  ? "UUID, UUID"
                  : "UUID"
                : structured
                  ? de
                    ? "Durch Komma trennen"
                    : "Separate with commas"
                  : undefined
            }
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={(event) => updateText(event.currentTarget.value)}
          />
        )}
      </label>
    </div>
  );
}

function QuerySettings({ definition, layout, locale, onChange }: Props) {
  const de = locale === "de";
  const metadata = new Map(
    definition.filters.map((filter) => [filter.id, filter]),
  );
  const registeredIds = new Set(layout.filters.map(({ id }) => id));
  const shown: FilterState[] = [
    ...layout.filters,
    ...definition.filters
      .filter(({ id }) => !registeredIds.has(id))
      .map(({ id }) => ({ id, visible: false })),
  ];
  const sortOptions = definition.sorts.filter(
    ({ id }) =>
      layout.columns.find((column) => column.id === id)?.sortable !== false,
  );
  function changeFilter(filterId: string, changes: Partial<FilterState>) {
    onChange({
      ...layout,
      filters: shown.map((filter) =>
        filter.id === filterId ? { ...filter, ...changes } : filter,
      ),
    });
  }
  function move(index: number, step: number) {
    const moved = [...shown];
    const [item] = moved.splice(index, 1);
    moved.splice(index + step, 0, item!);
    onChange({ ...layout, filters: moved });
  }
  return (
    <div className={styles.fields}>
      {sortOptions.length > 0 && (
        <fieldset className={styles.fields}>
          <legend>{de ? "Standardsortierung" : "Default sort"}</legend>
          {layout.sorting.map((sort, index) => {
            const options = sortOptions.find(({ id }) => id === sort.id);
            return (
              <div className={styles.ruleValue} key={sort.id}>
                <label>
                  {de ? "Sortierschlüssel" : "Sort key"}
                  <select
                    aria-label={de ? "Sortierschlüssel" : "Sort key"}
                    className="input"
                    value={sort.id}
                    onChange={(event) => {
                      const item = sortOptions.find(
                        ({ id }) => id === event.target.value,
                      );
                      if (item)
                        onChange({
                          ...layout,
                          sorting: layout.sorting.map((entry, pos) =>
                            pos === index
                              ? { id: item.id, direction: item.directions[0]! }
                              : entry,
                          ),
                        });
                    }}
                  >
                    {sortOptions
                      .filter(
                        ({ id }) =>
                          id === sort.id ||
                          !layout.sorting.some((item) => item.id === id),
                      )
                      .map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label[locale]}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {de ? "Richtung" : "Direction"}
                  <select
                    aria-label={de ? "Richtung" : "Direction"}
                    className="input"
                    value={sort.direction}
                    onChange={(event) =>
                      onChange({
                        ...layout,
                        sorting: layout.sorting.map((entry, pos) =>
                          pos === index
                            ? {
                                ...entry,
                                direction:
                                  event.target.value === "desc"
                                    ? "desc"
                                    : "asc",
                              }
                            : entry,
                        ),
                      })
                    }
                  >
                    {(options?.directions ?? [sort.direction]).map(
                      (direction) => (
                        <option value={direction} key={direction}>
                          {direction === "asc"
                            ? de
                              ? "Aufsteigend"
                              : "Ascending"
                            : de
                              ? "Absteigend"
                              : "Descending"}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                {definition.features.multipleSort && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={index === 0}
                      onClick={() => {
                        const sorting = [...layout.sorting];
                        [sorting[index - 1], sorting[index]] = [
                          sorting[index]!,
                          sorting[index - 1]!,
                        ];
                        onChange({ ...layout, sorting });
                      }}
                    >
                      {de ? "Früher sortieren" : "Move sort up"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        onChange({
                          ...layout,
                          sorting: layout.sorting.filter(
                            (item) => item.id !== sort.id,
                          ),
                        })
                      }
                    >
                      {de ? "Sortierung entfernen" : "Remove sort"}
                    </Button>
                  </>
                )}
              </div>
            );
          })}
          {(!layout.sorting.length || definition.features.multipleSort) &&
            sortOptions.some(
              (sort) => !layout.sorting.some(({ id }) => id === sort.id),
            ) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const option = sortOptions.find(
                    (sort) => !layout.sorting.some(({ id }) => id === sort.id),
                  );
                  if (option)
                    onChange({
                      ...layout,
                      sorting: [
                        ...layout.sorting,
                        { id: option.id, direction: option.directions[0]! },
                      ],
                    });
                }}
              >
                {de ? "Sortierung hinzufügen" : "Add sort"}
              </Button>
            )}
          {layout.sorting.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                onChange({
                  ...layout,
                  sorting: definition.standardLayout.sorting,
                })
              }
            >
              {de ? "Sortierung zurücksetzen" : "Reset sort"}
            </Button>
          )}
        </fieldset>
      )}
      <h3>{de ? "Standardfilter" : "Default filters"}</h3>
      {!shown.length ? (
        <p>
          {de ? "Keine konfigurierbaren Filter." : "No configurable filters."}
        </p>
      ) : (
        <ol className={styles.ruleList}>
          {shown.map((filter, index) => {
            const item = metadata.get(filter.id);
            if (!item) return null;
            const label = item.label[locale];
            return (
              <li key={item.id}>
                <div className={styles.ruleMeta}>
                  <label>
                    <input
                      type="checkbox"
                      checked={filter.visible}
                      disabled={item.protected}
                      onChange={(event) =>
                        changeFilter(item.id, { visible: event.target.checked })
                      }
                    />{" "}
                    {label}
                  </label>
                  <span className={styles.moveButtons}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={index === 0}
                      aria-label={`${label} · ${de ? "Nach oben" : "Move up"}`}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={index === shown.length - 1}
                      aria-label={`${label} · ${de ? "Nach unten" : "Move down"}`}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  </span>
                </div>
                <FilterValue
                  filter={item}
                  value={filter.value}
                  locale={locale}
                  onChange={(value) => changeFilter(item.id, { value })}
                />
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function AppearanceSettings({ layout, definition, locale, onChange }: Props) {
  const de = locale === "de";
  const change = (options: Partial<StudioTableLayout["options"]>) =>
    onChange({ ...layout, options: { ...layout.options, ...options } });
  const densities = {
    compact: de ? "Kompakt" : "Compact",
    normal: "Normal",
    comfortable: de ? "Komfortabel" : "Comfortable",
  };
  const options = [
    {
      id: "striped",
      label: de
        ? "Wechselnde Zeilenhintergründe"
        : "Alternating row backgrounds",
    },
    { id: "gridLines", label: de ? "Horizontale Linien" : "Horizontal lines" },
    { id: "stickyHeader", label: de ? "Kopfzeile fixieren" : "Sticky header" },
  ] as const;
  return (
    <div className={styles.fields}>
      <label>
        {de ? "Tabellendichte" : "Table density"}
        <select
          className="input"
          value={layout.options.density}
          onChange={(event) =>
            change({
              density: event.target
                .value as StudioTableLayout["options"]["density"],
            })
          }
        >
          {definition.features.densities.map((density) => (
            <option key={density} value={density}>
              {densities[density]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {de ? "Zeilenhöhe" : "Row height"}
        <select
          className="input"
          value={layout.options.rowHeight ?? "normal"}
          onChange={(event) =>
            change({
              rowHeight: event.target
                .value as StudioTableLayout["options"]["rowHeight"],
            })
          }
        >
          <option value="short">{de ? "Niedrig" : "Short"}</option>
          <option value="normal">Normal</option>
          <option value="tall">{de ? "Hoch" : "Tall"}</option>
        </select>
      </label>
      {options.map(({ id, label }) => (
        <label key={id}>
          <input
            type="checkbox"
            checked={layout.options[id]}
            onChange={(event) => change({ [id]: event.target.checked })}
          />{" "}
          {label}
        </label>
      ))}
    </div>
  );
}

export function StudioTableSettings(props: Props) {
  return (
    <div
      id={
        props.tabPanel === false ? undefined : "studio-table-properties-panel"
      }
      role={props.tabPanel === false ? undefined : "tabpanel"}
      aria-labelledby={
        props.tabPanel === false
          ? undefined
          : `studio-table-properties-${props.tab}`
      }
    >
      {props.tab === "column" ? (
        <ColumnSettings {...props} />
      ) : props.tab === "filters" ? (
        <QuerySettings {...props} />
      ) : (
        <AppearanceSettings {...props} />
      )}
    </div>
  );
}
