"use client";

import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  StudioTableDefinition,
  StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import styles from "./table.module.css";

export type StudioColumnLayout = StudioTableLayout["columns"][number];

export function updateStudioColumn(
  layout: StudioTableLayout,
  id: string,
  changes: Partial<Omit<StudioColumnLayout, "id">>,
): StudioTableLayout {
  return {
    ...layout,
    columns: layout.columns.map((column) =>
      column.id === id ? { ...column, ...changes } : column,
    ),
  };
}

export function moveStudioColumn(
  layout: StudioTableLayout,
  id: string,
  targetId: string,
): StudioTableLayout {
  const index = layout.columns.findIndex((column) => column.id === id);
  const target = layout.columns.findIndex((column) => column.id === targetId);
  if (index < 0 || target < 0 || index === target) return layout;
  const columns = [...layout.columns];
  const [moved] = columns.splice(index, 1);
  columns.splice(target, 0, moved!);
  return { ...layout, columns };
}

export function studioVisibleColumns(
  layout: StudioTableLayout | undefined,
): StudioColumnLayout[] {
  const visible = layout?.columns.filter((column) => column.visible) ?? [];
  return [
    ...visible.filter(({ pin }) => pin === "left"),
    ...visible.filter(({ pin }) => !pin),
    ...visible.filter(({ pin }) => pin === "right"),
  ];
}

export function studioColumnStyle(
  columns: readonly StudioColumnLayout[],
  id: string,
): CSSProperties {
  const index = columns.findIndex((column) => column.id === id);
  const column = columns[index];
  if (!column) return {};
  const offset = (neighbors: readonly StudioColumnLayout[]) =>
    neighbors.reduce(
      (total, neighbor) =>
        total + (neighbor.pin === column.pin ? neighbor.width : 0),
      0,
    );
  return {
    width: column.width,
    minWidth: column.width,
    maxWidth: column.width,
    textAlign: column.align,
    ...(column.pin === "left"
      ? {
          position: "sticky",
          insetInlineStart: offset(columns.slice(0, index)),
          zIndex: 1,
        }
      : {}),
    ...(column.pin === "right"
      ? {
          position: "sticky",
          insetInlineEnd: offset(columns.slice(index + 1)),
          zIndex: 1,
        }
      : {}),
  };
}

export function studioTableClassName(
  layout?: StudioTableLayout,
): string | undefined {
  if (!layout) return undefined;
  const { density, striped, gridLines, stickyHeader, rowHeight } =
    layout.options;
  return [
    styles.table,
    styles[density],
    striped && styles.striped,
    gridLines && styles.gridLines,
    stickyHeader && styles.stickyHeader,
    rowHeight === "short" && styles.shortRow,
    rowHeight === "tall" && styles.tallRow,
  ]
    .filter(Boolean)
    .join(" ");
}

export function StudioColumnList({
  definition,
  layout,
  locale,
  onChange,
  policy,
}: {
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
  locale: Locale;
  policy?: Pick<
    import("../../../../../packages/studio/src/profile").EffectiveStudioProfilePolicy,
    | "tableColumns"
    | "tableOrder"
    | "tableWidths"
    | "tablePinning"
    | "lockedNodeIds"
  >;
  onChange: (layout: StudioTableLayout) => void;
}) {
  const moving = useRef<string | null>(null);
  const uid = useId();
  const de = locale === "de";
  const [announcement, setAnnouncement] = useState("");
  const locked = new Set(policy?.lockedNodeIds);
  const allowMove = (id: string, target: string | undefined) =>
    policy?.tableOrder !== false &&
    Boolean(target) &&
    !locked.has(id) &&
    !locked.has(target ?? "");
  const move = (columnId: string, targetId: string, label: string) => {
    if (!allowMove(columnId, targetId)) return;
    onChange(moveStudioColumn(layout, columnId, targetId));
    setAnnouncement(de ? `${label} verschoben.` : `${label} moved.`);
  };
  return (
    <>
      <ol className={styles.quickColumns}>
        {layout.columns.map((column, index) => {
          const metadata = definition.columns.find(
            ({ id }) => id === column.id,
          );
          if (!metadata) return null;
          const label = column.label || metadata.label[locale];
          const widthId = `${uid}-${index}-width`;
          const pinId = `${uid}-${index}-pin`;
          return (
            <li
              key={column.id}
              onDragOver={(event) => {
                if (moving.current && allowMove(moving.current, column.id))
                  event.preventDefault();
              }}
              onDrop={(event) => {
                if (!moving.current) return;
                event.preventDefault();
                const source = definition.columns.find(
                  ({ id }) => id === moving.current,
                );
                move(moving.current, column.id, source?.label[locale] ?? "");
                moving.current = null;
              }}
            >
              <span
                className={styles.drag}
                draggable={
                  policy?.tableOrder !== false && !locked.has(column.id)
                }
                onDragStart={(event) => {
                  moving.current = column.id;
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", column.id);
                }}
                onDragEnd={() => {
                  moving.current = null;
                }}
                aria-hidden="true"
              >
                <GripVertical size={17} />
              </span>
              <label className={styles.columnCheck}>
                <input
                  type="checkbox"
                  checked={column.visible}
                  disabled={
                    metadata.protected ||
                    locked.has(column.id) ||
                    policy?.tableColumns === false
                  }
                  onChange={(event) =>
                    onChange(
                      updateStudioColumn(layout, column.id, {
                        visible: event.target.checked,
                      }),
                    )
                  }
                />
                <span>
                  {label}
                  {metadata.protected && (
                    <small>{de ? "Geschützt" : "Protected"}</small>
                  )}
                </span>
              </label>
              <label htmlFor={widthId} className={styles.compactField}>
                {de ? "Breite" : "Width"}
                <input
                  key={column.width}
                  className="input"
                  id={widthId}
                  type="number"
                  min={metadata.minWidth}
                  max={metadata.maxWidth}
                  step={1}
                  disabled={
                    locked.has(column.id) || policy?.tableWidths === false
                  }
                  defaultValue={column.width}
                  aria-label={`${label} · ${de ? "Breite" : "Width"}`}
                  onBlur={(event) => {
                    if (!event.currentTarget.value) return;
                    const width = Math.min(
                      metadata.maxWidth,
                      Math.max(
                        metadata.minWidth,
                        Math.round(event.currentTarget.valueAsNumber),
                      ),
                    );
                    if (Number.isFinite(width) && width !== column.width)
                      onChange(
                        updateStudioColumn(layout, column.id, { width }),
                      );
                  }}
                />
              </label>
              {metadata.fixable && (
                <label htmlFor={pinId} className={styles.compactField}>
                  {de ? "Fixierung" : "Pinning"}
                  <select
                    className="input"
                    id={pinId}
                    aria-label={`${label} · ${de ? "Fixierung" : "Pinning"}`}
                    value={column.pin ?? ""}
                    disabled={
                      locked.has(column.id) || policy?.tablePinning === false
                    }
                    onChange={(event) =>
                      onChange(
                        updateStudioColumn(layout, column.id, {
                          pin:
                            event.target.value === "left"
                              ? "left"
                              : event.target.value === "right"
                                ? "right"
                                : undefined,
                        }),
                      )
                    }
                  >
                    <option value="">{de ? "Keine" : "None"}</option>
                    <option value="left">{de ? "Links" : "Left"}</option>
                    <option value="right">{de ? "Rechts" : "Right"}</option>
                  </select>
                </label>
              )}
              <span className={styles.moveButtons}>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={
                    !allowMove(column.id, layout.columns[index - 1]?.id)
                  }
                  aria-label={`${label} · ${de ? "Nach oben" : "Move up"}`}
                  onClick={() =>
                    move(column.id, layout.columns[index - 1]!.id, label)
                  }
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={
                    !allowMove(column.id, layout.columns[index + 1]?.id)
                  }
                  aria-label={`${label} · ${de ? "Nach unten" : "Move down"}`}
                  onClick={() =>
                    move(column.id, layout.columns[index + 1]!.id, label)
                  }
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
              </span>
            </li>
          );
        })}
      </ol>
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </>
  );
}

export function StudioColumnResize({
  width,
  min,
  max,
  label,
  onPreview,
  onCommit,
}: {
  width: number;
  min: number;
  max: number;
  label: string;
  onPreview: (width?: number) => void;
  onCommit: (width: number) => void;
}) {
  const gesture = useRef<{
    start: number;
    width: number;
    current: number;
  } | null>(null);
  const clamp = (value: number) =>
    Math.round(Math.max(min, Math.min(max, value)));
  const stop = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    if (!gesture.current) return;
    const next = gesture.current.current;
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    onPreview();
    if (commit && next !== width) onCommit(next);
  };
  return (
    <button
      type="button"
      className={styles.resize}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onCommit(clamp(width + (event.key === "ArrowLeft" ? -8 : 8)));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { start: event.clientX, width, current: width };
      }}
      onPointerMove={(event) => {
        if (!gesture.current) return;
        gesture.current.current = clamp(
          gesture.current.width + event.clientX - gesture.current.start,
        );
        onPreview(gesture.current.current);
      }}
      onPointerUp={(event) => stop(event, true)}
      onPointerCancel={(event) => stop(event, false)}
      onLostPointerCapture={(event) => stop(event, false)}
    />
  );
}
