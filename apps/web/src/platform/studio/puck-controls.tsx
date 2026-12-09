"use client";

import { useId, useState, type ReactNode } from "react";
import { Drawer, createUsePuck, useGetPuck, type Data } from "@puckeditor/core";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Badge, Button, FieldLabel, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  studioLayoutLimits,
  type StudioMode,
} from "../../../../../packages/studio/src/layout";
import type { StudioDetail } from "./api";
import {
  puckChildrenSlot,
  puckRootZone,
  studioPuckField,
  studioPuckLibrary,
} from "./puck-adapter";
import styles from "./studio.module.css";

const useStudioPuck = createUsePuck();
type Library = ReturnType<typeof studioPuckLibrary>;

type Placement = {
  id: string;
  type: string;
  label?: string;
  childCount: number | null;
  depth: number;
  zone: string;
  index: number;
  siblingCount: number;
  parents: string[];
};

function collectPlacements(
  nodes: Data["content"],
  parents: string[] = [],
): Placement[] {
  return nodes.flatMap(({ type, props }, index) => {
    const children = props[puckChildrenSlot] as Data["content"] | undefined;
    const placement: Placement = {
      id: props.id,
      type,
      label: props.title,
      childCount: children?.length ?? null,
      depth: parents.length + 1,
      zone: parents.length
        ? `${parents.at(-1)}:${puckChildrenSlot}`
        : puckRootZone,
      index,
      siblingCount: nodes.length,
      parents,
    };
    return children
      ? [placement, ...collectPlacements(children, [...parents, props.id])]
      : [placement];
  });
}

export function StudioPuckLibrary({
  locale,
  library,
}: {
  locale: Locale;
  library: Library;
}) {
  const labelId = useId();
  const de = locale === "de";
  const list = useStudioPuck((store) => store.appState.data.content);
  const getPuck = useGetPuck();
  const [query, setQuery] = useState("");
  const q = query.trim().toLocaleLowerCase(locale);
  const placements = collectPlacements(list);
  const used = new Set(placements.map((item) => item.type));
  const groups = new Map<string, Library>();
  for (const item of library) {
    if (
      q &&
      !`${item.name} ${item.category} ${item.fieldId ?? ""}`
        .toLocaleLowerCase(locale)
        .includes(q)
    )
      continue;
    const group = groups.get(item.category) ?? [];
    group.push(item);
    groups.set(item.category, group);
  }

  function add(componentType: string) {
    const { appState, dispatch, selectedItem } = getPuck();
    const selected = placements.find(
      (node) => node.id === selectedItem?.props.id,
    );
    const insertInside =
      selected &&
      selected.childCount !== null &&
      selected.depth < studioLayoutLimits.depth;
    const destinationZone = insertInside
      ? `${selected.id}:${puckChildrenSlot}`
      : (selected?.zone ?? puckRootZone);
    const destinationIndex = insertInside
      ? selected.childCount!
      : selected
        ? selected.index + 1
        : appState.data.content.length;
    dispatch({
      type: "insert",
      componentType,
      destinationZone,
      destinationIndex,
      recordHistory: true,
    });
    dispatch({
      type: "setUi",
      ui: { itemSelector: { index: destinationIndex, zone: destinationZone } },
      recordHistory: false,
    });
  }

  return (
    <section
      className={styles.library}
      aria-label={de ? "Komponentenbibliothek" : "Component library"}
    >
      <div>
        <FieldLabel htmlFor={labelId}>
          {de ? "Felder und Komponenten suchen" : "Find fields and components"}
        </FieldLabel>
        <Input
          id={labelId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {groups.size ? (
        Array.from(groups, ([category, items]) => (
          <section key={category} aria-label={category}>
            <h3>{category}</h3>
            <Drawer>
              {items.map((item) => {
                const placed = item.fieldId !== null && used.has(item.type);
                const disabled =
                  placed || placements.length >= studioLayoutLimits.nodes;
                const addLabel = de
                  ? `${item.name} hinzufügen`
                  : `Add ${item.name}`;
                return (
                  <div key={item.type} className={styles.libraryRow}>
                    <Drawer.Item
                      name={item.type}
                      label={item.name}
                      isDragDisabled={disabled}
                    />
                    {placed ? (
                      <span className={styles.placed}>
                        {de ? "Platziert" : "Placed"}
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={addLabel}
                        title={addLabel}
                        onClick={() => add(item.type)}
                      >
                        <Plus aria-hidden="true" size={16} />
                      </Button>
                    )}
                  </div>
                );
              })}
            </Drawer>
          </section>
        ))
      ) : (
        <p role="status">
          {de ? "Keine passenden Komponenten." : "No matching components."}
        </p>
      )}
    </section>
  );
}

export function StudioPuckInspector({
  fields,
  locale,
  children,
}: {
  fields: StudioDetail["fields"];
  locale: Locale;
  children: ReactNode;
}) {
  const selectId = useId();
  const [destination, setDestination] = useState("");
  const de = locale === "de";
  const data = useStudioPuck((store) => store.appState.data.content);
  const selected = useStudioPuck((store) => store.selectedItem);
  const dispatch = useStudioPuck((store) => store.dispatch);
  const config = useStudioPuck((store) => store.config);
  const placements = collectPlacements(data);
  const current = placements.find(({ id }) => id === selected?.props.id);
  if (!selected || !current) {
    return (
      <p className={styles.inspectorHint}>
        {de
          ? "Wähle ein Element, um seine Eigenschaften zu ändern."
          : "Select an element to edit its properties."}
      </p>
    );
  }
  const field = studioPuckField(fields, selected.type);
  const depthOfSelection = placements.reduce(
    (depth, item) =>
      item.parents.includes(current.id)
        ? Math.max(depth, item.depth - current.depth + 1)
        : depth,
    1,
  );
  const destinations = placements.filter(
    (item) =>
      item.childCount !== null &&
      item.id !== current.id &&
      !item.parents.includes(current.id) &&
      !current.zone.startsWith(`${item.id}:`) &&
      item.depth + depthOfSelection <= studioLayoutLimits.depth,
  );
  const target = destinations.find((item) => item.id === destination);
  const value =
    target?.id ??
    (destination === "root" && current.parents.length ? "root" : "");
  const moveLabel = de ? "In Bereich verschieben" : "Move into region";
  const modeName = (mode: StudioMode) =>
    mode === "edit" ? (de ? "Bearbeiten" : "Edit") : de ? "Ansehen" : "View";
  const modeList = (modes: readonly StudioMode[]) =>
    modes.map(modeName).join(", ") || "—";

  function move(index: number, zone: string) {
    if (!current) return;
    dispatch({
      type: "move",
      sourceIndex: current.index,
      sourceZone: current.zone,
      destinationIndex: index,
      destinationZone: zone,
      recordHistory: true,
    });
    dispatch({
      type: "setUi",
      ui: { itemSelector: { index, zone } },
      recordHistory: false,
    });
  }

  return (
    <>
      {children}
      <section
        className={styles.inspector}
        aria-label={de ? "Anordnung" : "Placement"}
      >
        <div className={styles.inlineActions}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={current.index === 0}
            onClick={() => move(current.index - 1, current.zone)}
          >
            <ArrowUp aria-hidden="true" size={14} />{" "}
            {de ? "Nach oben" : "Move up"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={current.index === current.siblingCount - 1}
            onClick={() => move(current.index + 1, current.zone)}
          >
            <ArrowDown aria-hidden="true" size={14} />{" "}
            {de ? "Nach unten" : "Move down"}
          </Button>
        </div>
        {(destinations.length > 0 || current.parents.length > 0) && (
          <div className={styles.moveGroup}>
            <FieldLabel htmlFor={selectId}>{moveLabel}</FieldLabel>
            <select
              id={selectId}
              className="input"
              value={value}
              onChange={(event) => setDestination(event.target.value)}
            >
              <option value="">
                {de ? "Bereich auswählen" : "Select region"}
              </option>
              {current.parents.length > 0 && (
                <option value="root">{de ? "Formular" : "Form"}</option>
              )}
              {destinations.map((item) => (
                <option key={item.id} value={item.id}>
                  {`${item.label || config.components[item.type]?.label || item.type} · ${item.id}`}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!value}
              onClick={() => {
                if (value === "root") move(data.length, puckRootZone);
                else if (target)
                  move(target.childCount!, `${target.id}:${puckChildrenSlot}`);
                setDestination("");
              }}
            >
              {de ? "Verschieben" : "Move"}
            </Button>
          </div>
        )}
      </section>
      {field && (
        <section
          className={styles.inspector}
          aria-label={de ? "Feldmetadaten" : "Field metadata"}
        >
          <div className={styles.inspectorTitle}>
            <h3>{de ? "Feldmetadaten" : "Field metadata"}</h3>
            <Badge>{de ? "Schreibgeschützt" : "Read-only"}</Badge>
          </div>
          {field.description && <p>{field.description[locale]}</p>}
          <dl>
            <dt>{de ? "Technische Feld-ID" : "Technical field ID"}</dt>
            <dd>
              <code>{field.id}</code>
            </dd>
            <dt>{de ? "Datenbindung" : "Data binding"}</dt>
            <dd>
              <code>{field.binding}</code>
            </dd>
            <dt>{de ? "Pflicht in" : "Required in"}</dt>
            <dd>{modeList(field.requiredIn)}</dd>
            <dt>{de ? "Schreibgeschützt in" : "Read-only in"}</dt>
            <dd>{modeList(field.readOnlyIn)}</dd>
            <dt>{de ? "Leserecht" : "Read permission"}</dt>
            <dd>
              <code>{field.readPermission}</code>
            </dd>
            <dt>{de ? "Schreibrecht" : "Write permission"}</dt>
            <dd>
              <code>{field.writePermission ?? "—"}</code>
            </dd>
          </dl>
        </section>
      )}
    </>
  );
}
