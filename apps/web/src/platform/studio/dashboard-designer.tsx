"use client";

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  closestCenter,
  DndContext,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  rectSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Monitor,
  PanelsTopLeft,
  Plus,
  Redo2,
  Smartphone,
  Tablet,
  Trash2,
  Undo2,
} from "lucide-react";
import { Badge, Button, FieldLabel, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  createDashboardInstance,
  getDashboard,
  MAX_DASHBOARD_SECTIONS,
  MAX_DASHBOARD_WIDGETS,
  type DashboardFilters,
  type DashboardLayout,
  type DashboardPersonalPolicy,
  type DashboardSection,
  type DashboardWidgetDefinition,
  type DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard";
import {
  editDashboardSection,
  findDashboardWidget,
  moveDashboardSection,
  moveDashboardWidget,
  removeDashboardSection,
} from "./dashboard-designer-model";
import {
  DashboardFilterOptions,
  DashboardLibrary,
  DashboardProperties,
} from "./dashboard-designer-options";
import {
  DashboardSample,
  dashboardCellSize,
  dashboardWidgetIcon,
} from "./dashboard-designer-preview";
import {
  dashboardDesignerText,
  type DashboardDesignerText,
} from "./dashboard-designer-text";
import styles from "./dashboard-designer.module.css";

const HISTORY_LIMIT = 40;
const devices = {
  auto: PanelsTopLeft,
  desktop: Monitor,
  tablet: Tablet,
  phone: Smartphone,
};
const widgetKey = (id: string) => `widget/${id}`;
const sectionKey = (id: string) => `section/${id}`;

type History = {
  undo: DashboardLayout[];
  redo: DashboardLayout[];
};

function PreviewCell({
  placement,
  definition,
  active,
  movable,
  keyboardState,
  instructionsId,
  onKeyboard,
  onKeyboardBlur,
  filters,
  locale,
  text,
  onSelect,
}: {
  placement: DashboardWidgetInstance;
  definition?: DashboardWidgetDefinition;
  active: boolean;
  movable: boolean;
  keyboardState?: "picked" | "target";
  instructionsId: string;
  onKeyboard: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onKeyboardBlur: () => void;
  filters: DashboardFilters;
  locale: Locale;
  text: DashboardDesignerText;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: widgetKey(placement.id),
    disabled: { draggable: !movable },
  });
  const title = definition
    ? placement.config.title || definition.title[locale]
    : text.unavailable;
  const Icon = definition
    ? dashboardWidgetIcon[definition.category]
    : undefined;
  return (
    <li
      ref={setNodeRef}
      className={styles.cell}
      data-instance-id={placement.id}
      data-selected={active || undefined}
      data-dragging={isDragging || undefined}
      data-keyboard-target={keyboardState === "target" || undefined}
      data-height={placement.height}
      style={{
        ...dashboardCellSize(placement.width),
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      <div className={styles.cellHead}>
        {movable && (
          <Button
            ref={setActivatorNodeRef}
            type="button"
            size="icon"
            variant="ghost"
            className={styles.dragHandle}
            data-dashboard-drag-handle=""
            {...attributes}
            {...listeners}
            aria-label={`${text.move} · ${title}`}
            aria-describedby={instructionsId}
            aria-pressed={isDragging || keyboardState === "picked"}
            onKeyDown={onKeyboard}
            onBlur={onKeyboardBlur}
          >
            <GripVertical aria-hidden="true" size={18} />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          aria-pressed={active}
          data-dashboard-select-widget=""
          onClick={onSelect}
          className={styles.cellSelect}
        >
          {Icon && <Icon aria-hidden="true" size={16} />}
          <span>{title}</span>
        </Button>
      </div>
      {definition && (
        <div className={styles.cellBody}>
          {placement.config.description && (
            <p>{placement.config.description}</p>
          )}
          <DashboardSample
            definition={definition}
            placement={placement}
            filters={filters}
            text={text}
          />
        </div>
      )}
    </li>
  );
}

function SectionCanvas({
  section,
  text,
  head,
  keyboardTarget,
  children,
}: {
  section: DashboardSection;
  text: DashboardDesignerText;
  head: ReactNode;
  keyboardTarget: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: sectionKey(section.id) });
  return (
    <section
      className={styles.section}
      aria-label={section.title || text.defaultSection}
    >
      {head}
      <SortableContext
        items={section.widgets.map(({ id }) => widgetKey(id))}
        strategy={rectSortingStrategy}
      >
        <ul
          ref={setNodeRef}
          aria-label={section.title || text.defaultSection}
          className={styles.grid}
          data-over={isOver || keyboardTarget || undefined}
        >
          {section.widgets.length ? (
            children
          ) : (
            <li className={styles.sectionEmpty}>{text.emptySection}</li>
          )}
        </ul>
      </SortableContext>
    </section>
  );
}

function SectionActions({
  section,
  editable,
  removeEnabled,
  earlierEnabled,
  laterEnabled,
  text,
  onEdit,
  onMove,
  onRemove,
}: {
  section: DashboardSection;
  editable: boolean;
  removeEnabled: boolean;
  earlierEnabled: boolean;
  laterEnabled: boolean;
  text: DashboardDesignerText;
  onEdit: (
    update: Partial<Pick<DashboardSection, "title" | "collapsible">>,
  ) => void;
  onMove: (direction: number) => void;
  onRemove: () => void;
}) {
  const id = useId();
  if (!editable) return <h4>{section.title || text.defaultSection}</h4>;
  return (
    <div className={styles.sectionHead}>
      <div className={styles.field}>
        <FieldLabel htmlFor={id}>{text.section}</FieldLabel>
        <Input
          id={id}
          value={section.title}
          placeholder={text.defaultSection}
          maxLength={120}
          onChange={(event) => onEdit({ title: event.target.value })}
        />
      </div>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={section.collapsible}
          onChange={(event) => onEdit({ collapsible: event.target.checked })}
        />
        {text.collapsed}
      </label>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={text.earlier}
          title={text.earlier}
          disabled={!earlierEnabled}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={text.later}
          title={text.later}
          disabled={!laterEnabled}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={text.removeSection}
          title={
            section.widgets.length ? text.removeSectionHint : text.removeSection
          }
          disabled={!removeEnabled}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function DashboardDesigner({
  layout,
  widgets,
  onChange,
  locale,
  personal = false,
  policy,
  lockedNodeIds = [],
  busy = false,
  onPlaceGlobally,
}: {
  layout: DashboardLayout;
  /** Already authorized for this dashboard and access context. */
  widgets: readonly DashboardWidgetDefinition[];
  /** A revision or editing-session change should remount the designer. */
  onChange: (layout: DashboardLayout) => void;
  locale: Locale;
  personal?: boolean;
  policy?: DashboardPersonalPolicy;
  lockedNodeIds?: readonly string[];
  busy?: boolean;
  onPlaceGlobally?: (instance: DashboardWidgetInstance) => void | Promise<void>;
}) {
  const text = dashboardDesignerText(locale);
  const titleId = useId();
  const instructionsId = useId();
  const editorRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [device, setDevice] = useState<keyof typeof devices>("auto");
  const [selectedId, setSelectedId] = useState("");
  const [keyboardMove, setKeyboardMove] = useState<{
    id: string;
    target: string;
  }>();
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<History>({ undo: [], redo: [] });
  const selected = findDashboardWidget(layout, selectedId);
  const available = new Map(widgets.map((widget) => [widget.id, widget]));
  const selectedDefinition =
    selected && available.get(selected.widget.widgetId);
  const placements = layout.sections.flatMap(({ widgets }) => widgets);
  const used = new Set(placements.map(({ widgetId }) => widgetId));
  const allow = (key: keyof DashboardPersonalPolicy) =>
    !busy && (!personal || policy?.[key] === true);
  const maySelect = allow("widgetSelection");
  const mayMove = allow("widgetPosition");
  const mayEditSections = allow("dashboardSections");
  const locked = new Set(personal ? lockedNodeIds : []);
  const unlocked = layout.sections.filter(({ id }) => !locked.has(id));
  const moveTargets = unlocked.filter(({ widgets }) =>
    widgets.every(({ id }) => !locked.has(id)),
  );
  const addTarget =
    selected && !locked.has(selected.section.id)
      ? selected.section
      : unlocked[0];
  const selectionLocked =
    !!selected &&
    (locked.has(selected.widget.id) || locked.has(selected.section.id));
  const selectionMovable =
    mayMove && !!selected && moveTargets.includes(selected.section);
  const mayAdd =
    maySelect &&
    (layout.dashboardId !== "orbit.home" || allow("globalPlacement")) &&
    placements.length < MAX_DASHBOARD_WIDGETS &&
    (!!addTarget ||
      (mayEditSections && layout.sections.length < MAX_DASHBOARD_SECTIONS));
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 },
    }),
  );

  function change(next: DashboardLayout) {
    if (busy || next === layout) return;
    setHistory(({ undo }) => ({
      undo: [...undo, layout].slice(-HISTORY_LIMIT),
      redo: [],
    }));
    onChange(next);
  }

  function travel(direction: keyof History) {
    if (busy) return;
    const target = history[direction].at(-1);
    if (!target) return;
    setHistory(
      direction === "undo"
        ? { undo: history.undo.slice(0, -1), redo: [...history.redo, layout] }
        : { redo: history.redo.slice(0, -1), undo: [...history.undo, layout] },
    );
    onChange(target);
  }

  function focusPlacement(id?: string, dragHandle = false) {
    requestAnimationFrame(() => {
      const control = dragHandle
        ? "[data-dashboard-drag-handle]"
        : "[data-dashboard-select-widget]";
      const match =
        id &&
        editorRef.current?.querySelector<HTMLButtonElement>(
          `[data-instance-id="${globalThis.CSS.escape(id)}"] ${control}`,
        );
      if (match) match.focus();
      else titleRef.current?.focus();
    });
  }

  function add(
    definition: DashboardWidgetDefinition,
    copy?: DashboardWidgetInstance,
  ) {
    if (
      !mayAdd ||
      definition.status !== "active" ||
      (used.has(definition.id) && !definition.repeatable)
    )
      return;
    const widget = createDashboardInstance(definition, crypto.randomUUID());
    if (copy && allow("widgetSize")) {
      widget.width = copy.width;
      widget.height = copy.height;
    }
    if (copy && allow("widgetConfig")) widget.config = { ...copy.config };
    const section = addTarget;
    const next = section
      ? editDashboardSection(layout, section.id, (entry) => {
          const index = entry.widgets.findIndex(({ id }) => id === copy?.id);
          const widgets = [...entry.widgets];
          widgets.splice(index < 0 ? widgets.length : index + 1, 0, widget);
          return { ...entry, widgets };
        })
      : {
          ...layout,
          sections: [
            {
              id: crypto.randomUUID(),
              title: "",
              collapsible: false,
              widgets: [widget],
            },
          ],
        };
    change(next);
    setSelectedId(widget.id);
    focusPlacement(widget.id);
  }

  function moveTo(id: string, targetKey: string) {
    if (!mayMove || widgetKey(id) === targetKey) return;
    const source = findDashboardWidget(layout, id);
    if (
      !source ||
      !moveTargets.includes(source.section) ||
      !available.has(source.widget.widgetId)
    )
      return;
    const target = targetKey.startsWith("widget/")
      ? findDashboardWidget(layout, targetKey.slice("widget/".length))
      : undefined;
    const targetSection =
      target?.section ??
      layout.sections.find(({ id }) => sectionKey(id) === targetKey);
    if (!targetSection || !moveTargets.includes(targetSection)) return;
    change(
      moveDashboardWidget(
        layout,
        id,
        targetSection.id,
        target?.index ?? targetSection.widgets.length,
      ),
    );
    setSelectedId(id);
    focusPlacement(id, true);
  }

  function drop({ active, over }: DragEndEvent) {
    if (!over) return;
    moveTo(String(active.id).slice("widget/".length), String(over.id));
  }

  function cancelKeyboardMove(id: string) {
    if (keyboardMove?.id !== id) return;
    setKeyboardMove(undefined);
    setNotice(text.cancelled);
  }

  function moveWithKeyboard(
    event: KeyboardEvent<HTMLButtonElement>,
    id: string,
  ) {
    if (!mayMove) return;
    const key = widgetKey(id);
    const picking = keyboardMove?.id === id;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (picking) {
        setKeyboardMove(undefined);
        moveTo(id, keyboardMove.target);
        setNotice(`${text.dropped} · ${dragLabel(key)}`);
      } else {
        setKeyboardMove({ id, target: key });
        setNotice(`${text.pickedUp} · ${dragLabel(key)}`);
      }
      return;
    }
    if (!picking) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancelKeyboardMove(id);
      return;
    }
    const direction =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : 0;
    if (!direction) return;
    event.preventDefault();
    // Keyboard movement follows the same reading order in every preview.
    const keys = moveTargets.flatMap((section) =>
      section.widgets.length
        ? section.widgets.map(({ id }) => widgetKey(id))
        : [sectionKey(section.id)],
    );
    const index = keys.indexOf(keyboardMove.target);
    const target = index < 0 ? undefined : keys[index + direction];
    if (!target) return;
    setKeyboardMove({ id, target });
    setNotice(`${text.moved} · ${keys.indexOf(target) + 1} / ${keys.length}`);
  }

  function dragLabel(key: string) {
    const found = findDashboardWidget(layout, key.slice("widget/".length));
    if (!found) return "";
    const definition = available.get(found.widget.widgetId);
    return definition
      ? found.widget.config.title || definition.title[locale]
      : text.unavailable;
  }

  const global =
    allow("globalPlacement") &&
    layout.dashboardId !== "orbit.home" &&
    selectedDefinition?.dashboards.includes("orbit.home")
      ? onPlaceGlobally
      : undefined;

  return (
    <div
      ref={editorRef}
      className={styles.editor}
      data-personal={personal || undefined}
      onKeyDown={(event) => {
        if (
          (!event.metaKey && !event.ctrlKey) ||
          event.altKey ||
          !(event.target instanceof HTMLElement) ||
          event.target.closest(
            "input, textarea, select, [contenteditable=true]",
          )
        )
          return;
        const key = event.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        event.preventDefault();
        travel(event.shiftKey || key === "y" ? "redo" : "undo");
      }}
    >
      <DashboardLibrary
        widgets={widgets}
        used={used}
        disabled={!mayAdd}
        locale={locale}
        text={text}
        onAdd={add}
      />
      <section className={styles.panel} aria-labelledby={titleId}>
        <div className={styles.previewHeader}>
          <div className={styles.previewTitle}>
            <h3 id={titleId} ref={titleRef} tabIndex={-1}>
              {personal ? text.personal : text.canvas}
            </h3>
            <Badge>{text.sample}</Badge>
          </div>
          <div className={styles.actions}>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={text.undo}
              title={text.undo}
              disabled={busy || !history.undo.length}
              onClick={() => travel("undo")}
            >
              <Undo2 aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={text.redo}
              title={text.redo}
              disabled={busy || !history.redo.length}
              onClick={() => travel("redo")}
            >
              <Redo2 aria-hidden="true" />
            </Button>
          </div>
        </div>
        {!personal && (
          <div
            role="group"
            aria-label={text.arrangement}
            className={styles.actions}
          >
            {(Object.keys(devices) as (keyof typeof devices)[]).map((name) => {
              const Icon = devices[name];
              return (
                <Button
                  key={name}
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={name === device}
                  onClick={() => setDevice(name)}
                >
                  <Icon size={16} aria-hidden="true" />
                  {text[name]}
                </Button>
              );
            })}
          </div>
        )}
        {personal &&
          policy &&
          Object.values(policy).some((value) => !value) && (
            <p>{text.changeRestricted}</p>
          )}
        {getDashboard(layout.dashboardId)?.filters && (
          <DashboardFilterOptions
            widgets={widgets}
            text={text}
            filters={layout.filters}
            disabled={!allow("widgetConfig")}
            onChange={(filters) => change({ ...layout, filters })}
          />
        )}
        <p id={instructionsId} className="sr-only">
          {text.dragInstructions}
        </p>
        <div className="sr-only" role="status">
          {notice}
        </div>
        <div
          className={styles.preview}
          data-device={personal ? undefined : device}
        >
          <DndContext
            sensors={sensors}
            collisionDetection={(args) => {
              const ordered = closestCenter(args);
              // A populated section is also a container. Its cards are the
              // nearest targets for insertion; empty sections remain droppable.
              return ordered.filter(
                ({ id }) =>
                  !layout.sections.some(
                    (section) =>
                      sectionKey(section.id) === id && section.widgets.length,
                  ),
              );
            }}
            onDragStart={() => setKeyboardMove(undefined)}
            onDragEnd={drop}
            accessibility={{
              screenReaderInstructions: { draggable: text.dragInstructions },
              announcements: {
                onDragStart: ({ active }) =>
                  `${text.pickedUp} · ${dragLabel(String(active.id))}`,
                onDragOver: ({ active, over }) =>
                  over
                    ? `${text.moved} · ${dragLabel(String(active.id))}`
                    : undefined,
                onDragEnd: ({ active, over }) =>
                  over
                    ? `${text.dropped} · ${dragLabel(String(active.id))}`
                    : text.cancelled,
                onDragCancel: () => text.cancelled,
              },
            }}
          >
            {layout.sections.map((section, index) => (
              <SectionCanvas
                key={section.id}
                section={section}
                text={text}
                keyboardTarget={keyboardMove?.target === sectionKey(section.id)}
                head={
                  <SectionActions
                    section={section}
                    editable={mayEditSections && !locked.has(section.id)}
                    earlierEnabled={index > 0}
                    laterEnabled={index < layout.sections.length - 1}
                    removeEnabled={
                      section.widgets.length === 0 ||
                      (moveTargets.includes(section) &&
                        mayMove &&
                        section.widgets.every(({ widgetId }) =>
                          available.has(widgetId),
                        ) &&
                        moveTargets.includes(
                          layout.sections[index + 1] ??
                            layout.sections[index - 1],
                        ))
                    }
                    text={text}
                    onEdit={(update) =>
                      change(
                        editDashboardSection(layout, section.id, (entry) => ({
                          ...entry,
                          ...update,
                        })),
                      )
                    }
                    onMove={(direction) =>
                      change(
                        moveDashboardSection(layout, section.id, direction),
                      )
                    }
                    onRemove={() =>
                      change(removeDashboardSection(layout, section.id))
                    }
                  />
                }
              >
                {section.widgets.map((placement) => (
                  <PreviewCell
                    key={placement.id}
                    placement={placement}
                    definition={available.get(placement.widgetId)}
                    active={selectedId === placement.id}
                    movable={
                      mayMove &&
                      moveTargets.includes(section) &&
                      available.has(placement.widgetId)
                    }
                    keyboardState={
                      keyboardMove?.id === placement.id
                        ? "picked"
                        : keyboardMove?.target === widgetKey(placement.id)
                          ? "target"
                          : undefined
                    }
                    instructionsId={instructionsId}
                    onKeyboard={(event) =>
                      moveWithKeyboard(event, placement.id)
                    }
                    onKeyboardBlur={() => cancelKeyboardMove(placement.id)}
                    filters={layout.filters}
                    locale={locale}
                    text={text}
                    onSelect={() => setSelectedId(placement.id)}
                  />
                ))}
              </SectionCanvas>
            ))}
          </DndContext>
          {mayEditSections && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={layout.sections.length >= MAX_DASHBOARD_SECTIONS}
              onClick={() =>
                change({
                  ...layout,
                  sections: [
                    ...layout.sections,
                    {
                      id: crypto.randomUUID(),
                      title: text.newSection,
                      collapsible: false,
                      widgets: [],
                    },
                  ],
                })
              }
            >
              <Plus aria-hidden="true" />
              {text.addSection}
            </Button>
          )}
        </div>
      </section>
      <DashboardProperties
        definition={selectedDefinition}
        placement={selected?.widget}
        section={selected?.section}
        sections={layout.sections}
        moveTargets={
          selectionMovable ? moveTargets : selected ? [selected.section] : []
        }
        positionEnabled={selectionMovable}
        sizeEnabled={!selectionLocked && allow("widgetSize")}
        configEnabled={!selectionLocked && allow("widgetConfig")}
        selectionEnabled={!selectionLocked && maySelect}
        full={!personal}
        duplicateEnabled={mayAdd}
        locale={locale}
        text={text}
        onChange={(widget) =>
          selected &&
          change(
            editDashboardSection(layout, selected.section.id, (section) => ({
              ...section,
              widgets: section.widgets.map((entry) =>
                entry.id === widget.id ? widget : entry,
              ),
            })),
          )
        }
        onMove={(id) => {
          const target = moveTargets.find((section) => section.id === id);
          if (target)
            change(
              moveDashboardWidget(
                layout,
                selectedId,
                id,
                target.widgets.length,
              ),
            );
        }}
        onOffset={(offset) =>
          selected &&
          change(
            moveDashboardWidget(
              layout,
              selectedId,
              selected.section.id,
              selected.index + offset,
            ),
          )
        }
        onDuplicate={() =>
          selectedDefinition &&
          selected &&
          add(selectedDefinition, selected.widget)
        }
        onRemove={() => {
          if (!selected) return;
          change(
            editDashboardSection(layout, selected.section.id, (section) => ({
              ...section,
              widgets: section.widgets.filter(({ id }) => id !== selectedId),
            })),
          );
          const next =
            selected.section.widgets[selected.index + 1] ??
            selected.section.widgets[selected.index - 1];
          setSelectedId(next?.id ?? "");
          focusPlacement(next?.id);
        }}
        onPlaceGlobally={global}
      />
    </div>
  );
}
