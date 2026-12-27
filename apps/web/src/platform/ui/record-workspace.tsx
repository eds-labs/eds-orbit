"use client";

import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type DragEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripHorizontal,
  SlidersHorizontal,
} from "lucide-react";
import { Button, Input, Tabs } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n";
import styles from "./record-workspace.module.css";

/** A surrounding workspace can host a record's navigation in its own rail. */
export const RecordNavigationSlot = createContext<{
  host: HTMLElement | null;
  setCompactContext?: (compact: boolean) => void;
} | null>(null);

export function RecordWorkspace({
  navigation,
  children,
  className,
  collapseContextByDefault = false,
}: {
  navigation: ReactNode;
  children: ReactNode;
  className?: string;
  collapseContextByDefault?: boolean;
}) {
  const slot = useContext(RecordNavigationSlot);
  const setCompactContext = slot?.setCompactContext;
  useLayoutEffect(() => {
    if (!collapseContextByDefault || !setCompactContext) return;
    setCompactContext(true);
    return () => setCompactContext(false);
  }, [collapseContextByDefault, setCompactContext]);
  if (slot)
    return (
      <>
        {slot.host && navigation && createPortal(navigation, slot.host)}
        <div className={styles.content}>{children}</div>
      </>
    );
  return (
    <div className={cn(styles.workspace, className)}>
      <div className={styles.context}>{navigation}</div>
      <div className={styles.content}>{children}</div>
    </div>
  );
}

export type TableColumn<Row, Id extends string> = {
  id: Id;
  label: string;
  render: (row: Row) => ReactNode;
  align?: "end";
  primary?: boolean;
  renderPrimary?: (row: Row, value: ReactNode, select: ReactNode) => ReactNode;
};

export type TableView<Id extends string> = {
  columns: { id: Id; visible: boolean; width: number }[];
  sort: { id: Id; direction: "asc" | "desc" };
};

export type TablePresentation<Id extends string> = {
  id?: string;
  className?: string;
  stackOnMobile?: boolean;
  sortColumns: readonly Id[];
  /** Authoring surfaces can supply column controls without changing row behavior. */
  columnHeader?: (id: Id) => {
    props?: Pick<ComponentProps<"th">, "onDragOver" | "onDrop">;
    content: ReactNode;
  } | undefined;
  /** A local comparison can order the loaded page separately from the query. */
  pageSort?: TableView<Id>["sort"];
  columnStyle: (id: Id, header: boolean) => CSSProperties | undefined;
  pin: (id: Id) => "left" | "right" | undefined;
  format: (id: Id) => string | undefined;
  align: (id: Id) => "start" | "center" | "end" | undefined;
};

const scrollPositions = new Map<string, { left: number; top: number }>();
const minimumWidth = 80;
const maximumWidth = 600;

export function ConfigurableTable<Row, Id extends string>({
  label,
  rows,
  columns,
  view,
  defaults,
  onViewChange,
  rowId,
  rowLabel,
  selectedId,
  onSelect,
  onOpenRow,
  rowDrag,
  rowGroup,
  loading,
  empty,
  locale,
  scrollKey,
  presentation,
  density = "default",
  renderSettings,
}: {
  label: string;
  rows: Row[];
  columns: TableColumn<Row, Id>[];
  view: TableView<Id>;
  defaults: TableView<Id>;
  onViewChange?: (next: TableView<Id>) => void;
  rowId: (row: Row) => string;
  rowLabel?: (row: Row) => string;
  selectedId: string | null;
  onSelect?: (row: Row) => void;
  onOpenRow?: (row: Row, trigger: HTMLTableRowElement) => void;
  rowDrag?: {
    start: (row: Row, event: DragEvent<HTMLTableRowElement>) => void;
    end: () => void;
  };
  rowGroup?: (row: Row) => { key: string; label: string };
  loading?: boolean;
  empty?: ReactNode;
  locale: Locale;
  scrollKey?: string;
  presentation?: TablePresentation<Id>;
  density?: "default" | "compact";
  /** Place the table's controls in the workspace toolbar with other list options. */
  renderSettings?: (controls: ReactNode) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const restored = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (
      !scrollKey ||
      !box.current ||
      !rows.length ||
      restored.current === scrollKey
    )
      return;
    const saved = scrollPositions.get(scrollKey);
    if (saved) box.current.scrollTo(saved.left, saved.top);
    restored.current = scrollKey;
  }, [rows.length, scrollKey]);

  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const byId = new Map(columns.map((column) => [column.id, column]));
  const configured = view.columns.filter((column) => byId.has(column.id));
  const visible = configured.filter((column) => column.visible);
  const opener = visible.find(({ id }) => byId.get(id)?.primary) ?? visible[0];
  const columnWidth = visible.reduce((width, column) => width + column.width, 0);
  const sortableColumns = !onViewChange
    ? []
    : presentation
      ? columns.filter(({ id }) => presentation.sortColumns.includes(id))
      : columns;
  const stacked = !presentation || presentation.stackOnMobile;

  function sort(id: Id, direction: "asc" | "desc") {
    onViewChange?.({ ...view, sort: { id, direction } });
  }
  function updateColumn(
    id: Id,
    change: Partial<
      Pick<TableView<Id>["columns"][number], "visible" | "width">
    >,
  ) {
    onViewChange?.({
      ...view,
      columns: configured.map((column) =>
        column.id === id ? { ...column, ...change } : column,
      ),
    });
  }
  function moveColumn(index: number, offset: number) {
    const next = [...configured];
    const target = index + offset;
    [next[index], next[target]] = [next[target], next[index]];
    onViewChange?.({ ...view, columns: next });
  }

  const groups: { key: string; label?: string; rows: Row[] }[] = [];
  if (rowGroup) {
    for (const row of rows) {
      const group = rowGroup(row);
      const current = groups.at(-1);
      if (current?.key === group.key) current.rows.push(row);
      else groups.push({ ...group, rows: [row] });
    }
  } else groups.push({ key: "", rows });

  const settings = onViewChange && (!presentation || sortableColumns.length > 0) && (
    <div className={cn(styles.columnControls, renderSettings && styles.toolbarColumnControls)}>
      <div className={styles.sortControls}>
        <label>
          {L("Sortieren nach", "Sort by")}
          <select
            className="input"
            value={view.sort.id}
            onChange={(event) =>
              sort(event.currentTarget.value as Id, view.sort.direction)
            }
          >
            {sortableColumns.map(({ id, label: title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {L("Sortierreihenfolge", "Sort direction")}
          <select
            className="input"
            value={view.sort.direction}
            onChange={(event) =>
              sort(
                view.sort.id,
                event.currentTarget.value === "desc" ? "desc" : "asc",
              )
            }
          >
            <option value="asc">{L("Aufsteigend", "Ascending")}</option>
            <option value="desc">{L("Absteigend", "Descending")}</option>
          </select>
        </label>
      </div>
      {!presentation && <>
      <ul className={styles.columnList}>
        {configured.map(({ id, width, visible: shown }, index) => {
          const title = byId.get(id)!.label;
          return (
            <li key={id}>
              <label className={styles.visibility}>
                <input
                  type="checkbox"
                  checked={shown}
                  disabled={shown && visible.length === 1}
                  onChange={(event) =>
                    updateColumn(id, {
                      visible: event.currentTarget.checked,
                    })
                  }
                />
                {title}
              </label>
              <ColumnWidth
                width={width}
                label={L(
                  `Mindestbreite in Pixeln: ${title}`,
                  `Minimum width in pixels: ${title}`,
                )}
                onChange={(value) => updateColumn(id, { width: value })}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={index === 0}
                aria-label={L(
                  `${title} nach oben verschieben`,
                  `Move ${title} up`,
                )}
                onClick={() => moveColumn(index, -1)}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={index === configured.length - 1}
                aria-label={L(
                  `${title} nach unten verschieben`,
                  `Move ${title} down`,
                )}
                onClick={() => moveColumn(index, 1)}
              >
                <ArrowDown aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onViewChange(defaults)}
      >
        {L(
          "Standardeinstellungen wiederherstellen",
          "Restore default columns",
        )}
      </Button>
      </>}
    </div>
  );

  return (
    <>
      {renderSettings?.(settings)}
      <div className={styles.tableSurface}>
        {!renderSettings && settings && (
          <details className={styles.columnSettings}>
            <summary>
              <SlidersHorizontal aria-hidden="true" size={16} />
              {presentation
                ? L("Sortierung", "Sorting")
                : L("Spalten und Sortierung", "Columns and sorting")}
            </summary>
            {settings}
          </details>
        )}
      <div
        ref={box}
        className={`table-wrap ${styles.tableScroll}`}
        role="region"
        aria-label={label}
        aria-busy={loading || undefined}
        tabIndex={0}
        onScroll={(event) => {
          if (!scrollKey || restored.current !== scrollKey || !rows.length)
            return;
          const { scrollLeft: left, scrollTop: top } = event.currentTarget;
          if (!scrollPositions.has(scrollKey) && scrollPositions.size >= 24)
            scrollPositions.delete(scrollPositions.keys().next().value!);
          scrollPositions.set(scrollKey, { left, top });
        }}
      >
        <table
          className={cn(
            "table-plain-head",
            styles.table,
            presentation?.className,
            density === "compact" && styles.compactTable,
            stacked && "stacked-table",
            stacked && styles.stackedTable,
          )}
          aria-label={label}
          data-studio-table={presentation?.id}
          data-row-selectable={Boolean(onSelect || onOpenRow) || undefined}
          role="table"
          style={{
            minWidth: columnWidth,
            ...(presentation ? { width: columnWidth } : {}),
          }}
        >
          <colgroup>
            {visible.map(({ id, width }) => (
              <col key={id} style={{ width }} />
            ))}
          </colgroup>
          <thead role="rowgroup">
            <tr role="row">
              {visible.map(({ id }) => {
                const column = byId.get(id)!;
                const current = view.sort.id === id;
                const descending = view.sort.direction === "desc";
                const Direction = descending ? ArrowDown : ArrowUp;
                const sortable = sortableColumns.includes(column);
                const displayedSort = presentation?.pageSort;
                const isSorted = displayedSort ? displayedSort.id === id : current && sortable;
                const displayDescending = displayedSort ? displayedSort.direction === "desc" : descending;
                const header = presentation?.columnHeader?.(id);
                return (
                  <th
                    {...header?.props}
                    key={id}
                    scope="col"
                    role="columnheader"
                    data-align={presentation?.align(id) ?? column.align}
                    data-studio-pin={presentation?.pin(id)}
                    style={presentation?.columnStyle(id, true)}
                    aria-sort={
                      isSorted
                        ? displayDescending
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                  >
                    {header ? header.content : sortable ? <button
                      className={styles.sortButton}
                      type="button"
                      onClick={() =>
                        sort(id, current && !descending ? "desc" : "asc")
                      }
                    >
                      <span>{column.label}</span>
                      {current && <Direction size={14} aria-hidden="true" />}
                    </button> : column.label}
                    {stacked && <span className={styles.mobileHeader}>{column.label}</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody
              key={rowGroup && group.rows[0] ? rowId(group.rows[0]) : group.key}
              role="rowgroup"
            >
              {group.label && (
                <tr className={styles.groupHeading} role="row">
                  <th scope="rowgroup" colSpan={Math.max(1, visible.length)}>
                    {group.label}
                  </th>
                </tr>
              )}
              {group.rows.map((row) => {
                const id = rowId(row);
                const active = selectedId === id;
                return (
                  <tr
                    key={id}
                    role="row"
                    data-active={active || undefined}
                    draggable={rowDrag ? true : undefined}
                    onDragStart={
                      rowDrag && ((event) => rowDrag.start(row, event))
                    }
                    onDragEnd={rowDrag?.end}
                    onClick={onSelect && (() => onSelect(row))}
                    onDoubleClick={onOpenRow && ((event) => {
                      if (
                        event.target instanceof Element &&
                        event.target.closest("a, button, input, select, textarea, label")
                      ) return;
                      onOpenRow(row, event.currentTarget);
                    })}
                  >
                    {visible.map((setting) => {
                      const column = byId.get(setting.id)!;
                      const primary = setting.id === opener?.id;
                      const value = column.render(row);
                      const format = presentation?.format(setting.id);
                      const visibleValue = format === "truncate" && typeof value === "string"
                        ? <span className={styles.truncatedValue} title={value}>{value}</span>
                        : value;
                      const select = primary && onSelect ? (
                        <button
                          type="button"
                          className="row-button"
                          data-record-row-id={id}
                          aria-label={rowLabel?.(row)}
                          aria-current={active || undefined}
                          title={column.renderPrimary ? L("Schnellansicht", "Quick view") : undefined}
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelect(row);
                          }}
                        >
                          {column.renderPrimary ? (
                            <ChevronDown size={16} aria-hidden="true" />
                          ) : visibleValue}
                        </button>
                      ) : null;
                      return (
                        <td
                          key={setting.id}
                          role="cell"
                          data-align={presentation?.align(setting.id) ?? column.align}
                          data-studio-pin={presentation?.pin(setting.id)}
                          data-studio-format={format}
                          style={presentation?.columnStyle(setting.id, false)}
                          data-primary={primary || undefined}
                        >
                          {stacked && !primary && (
                            <span
                              className={styles.mobileLabel}
                              aria-hidden="true"
                            >
                              {column.label}
                            </span>
                          )}
                          {select
                            ? column.renderPrimary?.(row, visibleValue, select) ?? select
                            : visibleValue}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {!rows.length && empty}
      </div>
      </div>
    </>
  );
}

function ColumnWidth({
  width,
  label,
  onChange,
}: {
  width: number;
  label: string;
  onChange: (width: number) => void;
}) {
  // A text edit commits on blur; native arrow and pointer adjustments use the same path.
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <Input
      aria-label={label}
      type="number"
      min={minimumWidth}
      max={maximumWidth}
      step={1}
      value={edit ?? width}
      onChange={(event) => setEdit(event.currentTarget.value)}
      onBlur={() => {
        if (edit?.trim()) {
          const value = Number(edit);
          if (Number.isFinite(value))
            onChange(
              Math.min(maximumWidth, Math.max(minimumWidth, Math.round(value))),
            );
        }
        setEdit(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

const minimumPaneHeight = 170;
const maximumPaneHeight = 780;

export function RecordPaneDivider({
  label,
  controls,
  height,
  minimum,
  maximum,
  onChange,
  onPreview,
  expandOnUp = false,
}: {
  label: string;
  controls: string;
  height: number;
  minimum: number;
  maximum: number;
  onChange: (height: number) => void;
  onPreview?: (height: number | null) => void;
  expandOnUp?: boolean;
}) {
  const drag = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    height: number;
  } | null>(null);
  const direction = expandOnUp ? -1 : 1;
  const clamp = (value: number) => Math.min(maximum, Math.max(minimum, value));
  useLayoutEffect(() => () => onPreview?.(null), [onPreview]);

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!onPreview) return;
    onPreview(null);
    const next = cancelled ? active.startHeight : active.height;
    event.currentTarget.setAttribute("aria-valuenow", String(next));
    if (next !== active.startHeight) onChange(next);
  }

  return (
    <div
      className={styles.divider}
      role="separator"
      aria-controls={controls}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuenow={height}
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        drag.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          startHeight: height,
          height,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus();
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        const next = clamp(active.startHeight + direction * (event.clientY - active.startY));
        if (next === active.height) return;
        active.height = next;
        if (onPreview) {
          onPreview(next);
          event.currentTarget.setAttribute("aria-valuenow", String(next));
        } else {
          onChange(next);
        }
      }}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event)}
      onKeyDown={(event) => {
        let next: number;
        switch (event.key) {
          case "ArrowUp":
            next = height - direction * 24;
            break;
          case "ArrowDown":
            next = height + direction * 24;
            break;
          case "Home":
            next = minimum;
            break;
          case "End":
            next = maximum;
            break;
          default:
            return;
        }
        event.preventDefault();
        if (!drag.current) onChange(clamp(next));
      }}
    >
      <GripHorizontal size={17} aria-hidden="true" />
    </div>
  );
}

export function ResizableRecordPane({
  title,
  label,
  children,
}: {
  title: ReactNode;
  label: string;
  children: ReactNode;
}) {
  const [height, setHeight] = useState(330);
  const bodyId = useId();
  return (
    <section
      className={styles.recordPane}
      aria-label={typeof title === "string" ? title : undefined}
    >
      <RecordPaneDivider
        label={label}
        controls={bodyId}
        height={height}
        minimum={minimumPaneHeight}
        maximum={maximumPaneHeight}
        onChange={setHeight}
      />
      <div className={styles.recordIdentity}>{title}</div>
      <div
        className={styles.recordBody}
        id={bodyId}
        style={{ blockSize: height }}
      >
        {children}
      </div>
    </section>
  );
}

export function RecordTabs<Id extends string>({
  tabs,
  active,
  onChange,
  label,
  children,
}: {
  tabs: ReadonlyArray<{ id: Id; label: string; icon?: ReactNode }>;
  active: Id;
  onChange: (id: Id) => void;
  label: string;
  children: ReactNode;
}) {
  const prefix = useId();
  return (
    <>
      <div className={styles.tabBar}>
        <Tabs
          idPrefix={prefix}
          label={label}
          tabs={tabs.map(({ id, label, icon }) => ({ key: id, label, icon }))}
          value={active}
          onChange={(key) => {
            const tab = tabs.find(({ id }) => id === key);
            if (tab) onChange(tab.id);
          }}
        />
      </div>
      <div
        id={`${prefix}-panel`}
        aria-labelledby={`${prefix}-${active}`}
        role="tabpanel"
        tabIndex={0}
        className={styles.tabPanel}
      >
        {children}
      </div>
    </>
  );
}
