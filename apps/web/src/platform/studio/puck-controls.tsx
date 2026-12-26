"use client";

import {
  createContext,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react";
import { Drawer, createUsePuck, useGetPuck, type Data } from "@puckeditor/core";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  LocateFixed,
  Plus,
  Trash2,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { mediaQueries } from "@/platform/design-tokens/tokens.generated";
import {
  studioLayoutBounds,
  studioLayoutTypes,
  validateStudioLayout,
  walkStudioNodes,
  type StudioField,
  type StudioLayoutType,
  type StudioMode,
  type StudioNode,
} from "../../../../../packages/studio/src/layout";
import {
  changeStudioLayoutType,
  cloneStudioBranch,
} from "../../../../../packages/studio/src/layout-operations";
import type { StudioDetail } from "./api";
import { studioPuckField } from "./puck-adapter";
import {
  personalPuckCanInsert,
  personalPuckOperations,
  type PersonalPuckOptions,
} from "./puck-personal";
import {
  advancedKind,
  encodePlacement,
  fromPuckData,
  puckChildAllowed,
  puckChildrenSlot,
  puckDisplayTitle,
  puckHierarchyValid,
  puckKind,
  puckLayoutType,
  puckRootZone,
  puckType,
  studioViewForDesigner,
  toPuckData,
} from "./puck-layout-data";
import styles from "./studio.module.css";

const useStudioPuck = createUsePuck();

export const StudioClipboard = createContext<{
  branch: StudioNode | null;
  copy: (node: StudioNode) => void;
} | null>(null);

const categoryLabels = {
  fields: { de: "Felder", en: "Fields" },
  layout: { de: "Layout", en: "Layout" },
  navigation: { de: "Navigation", en: "Navigation" },
  tabs: { de: "Register", en: "Tabs" },
  info: { de: "Information", en: "Information" },
  tables: { de: "Tabellen", en: "Tables" },
  media: { de: "Medien", en: "Media" },
  actions: { de: "Aktionen", en: "Actions" },
  module: { de: "Modul", en: "Module" },
} as const;

type Category = keyof typeof categoryLabels;
type LibraryItem = {
  type: string;
  name: string;
  category: Category;
  section: string;
  description?: string;
  registryId?: string;
  fieldType?: StudioField["dataType"];
  readOnly?: boolean;
  license?: string;
  required?: boolean;
  unavailable?: boolean;
  singleton?: boolean;
};

function libraryItems(detail: StudioDetail, locale: Locale): LibraryItem[] {
  return [
    ...detail.fields.map((field) => ({
      type: puckType("field", field.id),
      name: field.label[locale],
      category: "fields" as const,
      section: field.category[locale],
      description: field.description?.[locale] ?? field.helpText?.[locale],
      registryId: field.id,
      fieldType: field.dataType,
      readOnly:
        !field.writePermission ||
        field.modes.every(
          (mode) => mode === "view" || field.readOnlyIn.includes(mode),
        ),
      required:
        field.requiredIn.length > 0 ||
        Object.values(
          detail.definition?.conditionallyRequiredFields ?? {},
        ).some((ids) => ids.includes(field.id)),
      unavailable: field.status !== "active",
      singleton: true,
    })),
    ...detail.components
      .filter(
        (component) =>
          component.kind !== "field" && component.kind !== "registered",
      )
      .map((component) => {
        const category: Category = component.kind.startsWith("nav")
          ? "navigation"
          : component.kind.startsWith("tab")
            ? "tabs"
            : "layout";
        return {
          type: puckType(component.kind),
          name: component.label[locale],
          category,
          section: categoryLabels[category][locale],
          singleton: component.kind === "navigation",
        };
      }),
    ...(detail.definition?.complexComponents ?? []).map((component) => {
      const categoryByRegistry = {
        information: "info",
        status: "info",
        table: "tables",
        media: "media",
        action: "actions",
        module: "module",
      } as const;
      const category = categoryByRegistry[component.category ?? "module"];
      return {
        type: puckType("registered", component.id),
        name: component.label[locale],
        category,
        section: categoryLabels[category][locale],
        description: component.description?.[locale],
        registryId: component.id,
        license: component.license,
        unavailable: component.status === "deprecated",
        singleton: !component.repeatable,
      };
    }),
  ];
}

const types = {
  legacy: { de: "Formular (Schema 1)", en: "Form (schema 1)" },
  form: { de: "Formular", en: "Form" },
  tabs: { de: "Register", en: "Tabs" },
  tree: { de: "Baumnavigation", en: "Tree navigation" },
  hybrid: { de: "Baum und Register", en: "Tree and tabs" },
} as const;

export function StudioStructureControl({
  detail,
  locale,
  fixedType = false,
}: {
  detail: StudioDetail;
  locale: Locale;
  fixedType?: boolean;
}) {
  const id = useId();
  const data = useStudioPuck((store) => store.appState.data);
  const dispatch = useStudioPuck((store) => store.dispatch);
  const openPanel = useStudioPuck((store) =>
    store.appState.ui.leftSideBarVisible
      ? store.appState.ui.plugin.current
      : null,
  );
  const [unavailable, setUnavailable] = useState(false);
  if (!detail.definition?.layoutTypes?.length) return null;
  const current = puckLayoutType(data);
  const supported = studioLayoutTypes.filter((type) =>
    detail.definition?.layoutTypes?.includes(type),
  );
  const de = locale === "de";
  return (
    <div className={styles.structureControl}>
      <div
        className={styles.inlineActions}
        aria-label={de ? "Studio-Bedienfelder" : "Studio panels"}
      >
        {[
          { id: "blocks", label: de ? "Komponenten" : "Components" },
          { id: "outline", label: de ? "Struktur" : "Outline" },
        ].map((panel) => (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            key={panel.id}
            aria-pressed={openPanel === panel.id}
            onClick={() =>
              dispatch({
                type: "setUi",
                ui: { leftSideBarVisible: true, plugin: { current: panel.id } },
                recordHistory: false,
              })
            }
          >
            {panel.label}
          </Button>
        ))}
      </div>
      {!fixedType && (
        <>
          <FieldLabel htmlFor={id}>
            {de ? "Layouttyp" : "Layout type"}
          </FieldLabel>
          <select
            id={id}
            className="input"
            value={current ?? "legacy"}
            onChange={(event) => {
              const type = supported.find(
                (value) => value === event.target.value,
              );
              if (!type) return;
              const result = changeStudioLayoutType(
                fromPuckData(data, detail),
                type,
                locale,
              );
              if (!result) {
                setUnavailable(true);
                return;
              }
              dispatch({
                type: "setUi",
                ui: { itemSelector: null },
                recordHistory: false,
              });
              dispatch({
                type: "setData",
                data: () => toPuckData(result),
                recordHistory: true,
              });
            }}
          >
            {!current && (
              <option value="legacy" disabled>
                {types.legacy[locale]}
              </option>
            )}
            {supported.map((type) => (
              <option value={type} key={type}>
                {types[type][locale]}
              </option>
            ))}
          </select>
          {unavailable && (
            <Modal
              title={de ? "Struktur beibehalten" : "Keep existing structure"}
              onClose={() => setUnavailable(false)}
              description={
                de
                  ? "Der gewählte Layouttyp kann die vorhandene Navigation oder ihre Regeln nicht abbilden. Wähle eine passende Struktur."
                  : "The selected layout type cannot represent the existing navigation or its rules. Choose a compatible structure."
              }
            >
              <Button type="button" onClick={() => setUnavailable(false)}>
                {de ? "Schließen" : "Close"}
              </Button>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}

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
  viewKey: string,
  locale: Locale,
  parents: string[] = [],
): Placement[] {
  return nodes.flatMap(({ type, props }, index) => {
    const children = props[puckChildrenSlot] as Data["content"] | undefined;
    const placement: Placement = {
      id: props.id,
      type,
      label: puckDisplayTitle(viewKey, puckKind(type), props.id, props.title, locale),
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
      ? [placement, ...collectPlacements(children, viewKey, locale, [...parents, props.id])]
      : [placement];
  });
}

function zoneAllows(
  placements: Placement[],
  parent: Placement | undefined,
  childType: string,
  layoutType: StudioLayoutType | null,
  movingId?: string,
) {
  if (!puckChildAllowed(parent?.type ?? null, childType, layoutType))
    return false;
  const kind = puckKind(childType);
  const singleton =
    layoutType !== null &&
    ((!parent && layoutType !== "form") ||
      kind === "tabs" ||
      kind === "tabContent");
  const zone = parent ? `${parent.id}:${puckChildrenSlot}` : puckRootZone;
  return (
    !singleton ||
    !placements.some(
      (item) =>
        item.zone === zone && item.type === childType && item.id !== movingId,
    )
  );
}

function inserting(
  placements: Placement[],
  selected: Placement | undefined,
  childType: string,
  layoutType: StudioLayoutType | null,
  maximumDepth: number,
) {
  const inside =
    selected &&
    selected.childCount !== null &&
    selected.depth < maximumDepth &&
    zoneAllows(placements, selected, childType, layoutType);
  if (inside)
    return {
      zone: `${selected.id}:${puckChildrenSlot}`,
      index: selected.childCount!,
    };
  if (selected) {
    const parent = placements.find(
      (node) => node.id === selected.parents.at(-1),
    );
    if (zoneAllows(placements, parent, childType, layoutType))
      return { zone: selected.zone, index: selected.index + 1 };
  }
  return zoneAllows(placements, undefined, childType, layoutType)
    ? {
        zone: puckRootZone,
        index: placements.filter((node) => node.depth === 1).length,
      }
    : null;
}

export function StudioPuckLibrary({
  locale,
  detail,
  personal,
}: {
  locale: Locale;
  detail: StudioDetail;
  personal?: PersonalPuckOptions;
}) {
  const labelId = useId();
  const categoryId = useId();
  const placementId = useId();
  const fieldTypeId = useId();
  const de = locale === "de";
  const data = useStudioPuck((store) => store.appState.data);
  const getPuck = useGetPuck();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [placement, setPlacement] = useState("");
  const [fieldType, setFieldType] = useState("");
  const q = query.trim().toLocaleLowerCase(locale);
  const placements = collectPlacements(data.content, detail.view.key, locale);
  const used = new Set(placements.map((item) => item.type));
  const layoutType = puckLayoutType(data);
  const limits = studioLayoutBounds(
    detail.definition ?? {},
    layoutType ? 2 : 1,
  );
  const library = libraryItems(detail, locale).filter((item) => {
    const kind = puckKind(item.type);
    return (
      (layoutType !== null || !advancedKind(kind)) &&
      (!personal || personalPuckCanInsert(personal, item.type))
    );
  });
  const groups = new Map<string, LibraryItem[]>();
  const selected = useStudioPuck((store) => store.selectedItem?.props.id);
  const selection = placements.find((node) => node.id === selected);

  const fieldTypes = {
    string: "Text",
    reference: de ? "Referenz" : "Reference",
    enum: de ? "Auswahl" : "Selection",
    number: de ? "Zahl" : "Number",
    boolean: de ? "Ja/Nein" : "Yes/no",
  } satisfies Record<StudioField["dataType"], string>;

  for (const item of library) {
    if (category && item.category !== category) continue;
    if (
      layoutType &&
      fieldType &&
      (!category || category === "fields") &&
      item.fieldType !== fieldType
    )
      continue;
    if (
      layoutType &&
      placement &&
      used.has(item.type) !== (placement === "placed")
    )
      continue;
    if (
      q &&
      !`${item.name} ${item.section} ${item.registryId ?? ""} ${item.description ?? ""}`
        .toLocaleLowerCase(locale)
        .includes(q)
    )
      continue;
    const group = groups.get(item.section) ?? [];
    group.push(item);
    groups.set(item.section, group);
  }

  function add(componentType: string) {
    const { dispatch } = getPuck();
    const target = inserting(
      placements,
      selection,
      componentType,
      layoutType,
      limits.depth,
    );
    if (!target) return;
    dispatch({
      type: "insert",
      componentType,
      destinationZone: target.zone,
      destinationIndex: target.index,
      recordHistory: true,
    });
    dispatch({
      type: "setUi",
      ui: { itemSelector: target },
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
      {layoutType && (
        <div>
          <FieldLabel htmlFor={categoryId}>
            {de ? "Kategorie" : "Category"}
          </FieldLabel>
          <select
            id={categoryId}
            className="input"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="">
              {de ? "Alle Kategorien" : "All categories"}
            </option>
            {Object.entries(categoryLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label[locale]}
              </option>
            ))}
          </select>
        </div>
      )}
      {layoutType && (
        <>
          <div>
            <FieldLabel htmlFor={placementId}>
              {de ? "Platzierung" : "Placement status"}
            </FieldLabel>
            <select
              id={placementId}
              className="input"
              value={placement}
              onChange={(event) => setPlacement(event.target.value)}
            >
              <option value="">
                {de ? "Alle Platzierungen" : "All placements"}
              </option>
              <option value="placed">
                {de ? "Bereits platziert" : "Already placed"}
              </option>
              <option value="unused">
                {de ? "Noch nicht platziert" : "Not yet placed"}
              </option>
            </select>
          </div>
          {(category === "fields" || !category) && (
            <div>
              <FieldLabel htmlFor={fieldTypeId}>
                {de ? "Feldtyp" : "Field type"}
              </FieldLabel>
              <select
                id={fieldTypeId}
                className="input"
                value={fieldType}
                onChange={(event) => setFieldType(event.target.value)}
              >
                <option value="">
                  {de ? "Alle Feldtypen" : "All field types"}
                </option>
                {Object.entries(fieldTypes).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
      {groups.size ? (
        Array.from(groups, ([section, items]) => (
          <section key={section} aria-label={section}>
            <h3>{section}</h3>
            <Drawer>
              {items.map((item) => {
                const placed = !!item.singleton && used.has(item.type);
                const disabled =
                  placed ||
                  !!item.unavailable ||
                  placements.length >= limits.nodes;
                const addLabel = de
                  ? `${item.name} hinzufügen`
                  : `Add ${item.name}`;
                const canAdd =
                  !disabled &&
                  inserting(
                    placements,
                    selection,
                    item.type,
                    layoutType,
                    limits.depth,
                  ) !== null;
                return (
                  <div key={item.type} className={styles.libraryEntry}>
                    <div className={styles.libraryRow}>
                      <Drawer.Item
                        name={item.type}
                        label={item.name}
                        isDragDisabled={disabled}
                      />
                      {placed || item.unavailable ? (
                        <span className={styles.placed}>
                          {item.unavailable
                            ? de
                              ? "Nicht verfügbar"
                              : "Unavailable"
                            : de
                              ? "Platziert"
                              : "Placed"}
                        </span>
                      ) : (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={!canAdd}
                          aria-label={addLabel}
                          title={
                            canAdd
                              ? addLabel
                              : de
                                ? "Wähle einen passenden Bereich"
                                : "Select a compatible region"
                          }
                          onClick={() => add(item.type)}
                        >
                          <Plus aria-hidden="true" size={16} />
                        </Button>
                      )}
                    </div>
                    {layoutType &&
                      (item.description ||
                        item.required ||
                        item.readOnly ||
                        item.license) && (
                        <small className={styles.libraryHint}>
                          {item.required &&
                            (de ? "Pflichtfeld. " : "Required field. ")}
                          {item.readOnly &&
                            (de ? "Schreibgeschützt. " : "Read only. ")}
                          {item.license &&
                            (de
                              ? `Lizenz: ${item.license}. `
                              : `License: ${item.license}. `)}
                          {item.description}
                        </small>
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
  detail,
  locale,
  children,
  personal,
}: {
  detail: StudioDetail;
  locale: Locale;
  children: ReactNode;
  personal?: PersonalPuckOptions;
}) {
  const selectId = useId();
  const [destination, setDestination] = useState("");
  const [notice, setNotice] = useState("");
  const [remove, setRemove] = useState(false);
  const clipboard = useContext(StudioClipboard);
  const getPuck = useGetPuck();
  const de = locale === "de";
  const appData = useStudioPuck((store) => store.appState.data);
  const data = appData.content;
  const layoutType = puckLayoutType(appData);
  const limits = studioLayoutBounds(
    detail.definition ?? {},
    layoutType ? 2 : 1,
  );
  const selected = useStudioPuck((store) => store.selectedItem);
  const dispatch = useStudioPuck((store) => store.dispatch);
  const config = useStudioPuck((store) => store.config);
  const placements = collectPlacements(data, detail.view.key, locale);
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
  const personalOperations =
    personal && personalPuckOperations(personal, current.type, current.id);
  const field = studioPuckField(detail.fields, selected.type);
  const complex = detail.definition?.complexComponents?.find(
    (component) => puckType("registered", component.id) === selected.type,
  );
  const canonical = layoutType && fromPuckData(appData, detail);
  const canonicalSelection =
    canonical &&
    [...walkStudioNodes(canonical.nodes)].find(
      ({ node }) => node.id === current.id,
    )?.node;
  const fieldCount =
    canonicalSelection && "children" in canonicalSelection
      ? [...walkStudioNodes(canonicalSelection.children)].filter(
          ({ node }) => node.kind === "field",
        ).length
      : 0;
  const depthOfSelection = placements.reduce(
    (depth, item) =>
      item.parents.includes(current.id)
        ? Math.max(depth, item.depth - current.depth + 1)
        : depth,
    1,
  );
  const destinations = placements
    .filter(
      (item) =>
        item.childCount !== null &&
        !personal?.locked.has(item.id) &&
        item.id !== current.id &&
        !item.parents.includes(current.id) &&
        current.parents.at(-1) !== item.id,
    )
    .map((item) => ({
      ...item,
      valid:
        item.depth + depthOfSelection <= limits.depth &&
        zoneAllows(placements, item, current.type, layoutType, current.id),
    }));
  const rootAllowed =
    current.parents.length > 0 &&
    zoneAllows(placements, undefined, current.type, layoutType, current.id);
  const target = destinations.find(
    (item) => item.id === destination && item.valid,
  );
  const value =
    target?.id ?? (destination === "root" && rootAllowed ? "root" : "");
  const moveLabel = de ? "In Bereich verschieben" : "Move into region";
  const modeName = (mode: StudioMode) =>
    mode === "create"
      ? de
        ? "Anlegen"
        : "Create"
      : mode === "edit"
        ? de
          ? "Bearbeiten"
          : "Edit"
        : de
          ? "Ansehen"
          : "View";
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

  function removeSelected() {
    if (!current) return;
    dispatch({
      type: "remove",
      index: current.index,
      zone: current.zone,
      recordHistory: true,
    });
    dispatch({
      type: "setUi",
      ui: { itemSelector: null },
      recordHistory: false,
    });
    setRemove(false);
  }

  function copyTo(
    source: StudioNode,
    target: { zone: string; index: number } | null,
  ) {
    if (!canonical || !target) {
      setNotice(
        de
          ? "Wähle einen passenden Bereich zum Einfügen."
          : "Select a compatible region to paste.",
      );
      return;
    }
    const clone = cloneStudioBranch(
      source,
      canonical.nodes,
      studioViewForDesigner(detail),
      () => crypto.randomUUID(),
    );
    if (!clone) {
      setNotice(
        de
          ? "Diese Platzierung darf nur einmal vorkommen."
          : "This placement is allowed only once.",
      );
      return;
    }
    const parentId =
      target.zone === puckRootZone ? null : target.zone.split(":")[0];
    const placement = encodePlacement(clone);
    function insert(
      content: Data["content"],
      owner: string | null,
    ): Data["content"] {
      if (parentId === owner)
        return [
          ...content.slice(0, target!.index),
          placement,
          ...content.slice(target!.index),
        ];
      return content.map((item) =>
        Array.isArray(item.props[puckChildrenSlot])
          ? {
              ...item,
              props: {
                ...item.props,
                [puckChildrenSlot]: insert(
                  item.props[puckChildrenSlot],
                  item.props.id,
                ),
              },
            }
          : item,
      );
    }
    const next = { ...appData, content: insert(data, null) };
    if (!puckHierarchyValid(next, detail)) {
      setNotice(
        de
          ? "Die Kopie passt nicht in den Zielbereich."
          : "The copy does not fit the target region.",
      );
      return;
    }
    dispatch({ type: "setData", data: () => next, recordHistory: true });
    const selector = getPuck().getSelectorForId(clone.id);
    if (selector)
      dispatch({
        type: "setUi",
        ui: { itemSelector: selector },
        recordHistory: false,
      });
    setNotice(de ? "Kopie eingefügt." : "Copy pasted.");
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
            disabled={personalOperations?.drag === false || current.index === 0}
            onClick={() => move(current.index - 1, current.zone)}
          >
            <ArrowUp aria-hidden="true" size={14} />{" "}
            {de ? "Nach oben" : "Move up"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              personalOperations?.drag === false ||
              current.index === current.siblingCount - 1
            }
            onClick={() => move(current.index + 1, current.zone)}
          >
            <ArrowDown aria-hidden="true" size={14} />{" "}
            {de ? "Nach unten" : "Move down"}
          </Button>
        </div>
        {(personalOperations?.allowMoveAcross ?? true) &&
          (destinations.length > 0 || current.parents.length > 0) && (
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
                  <option value="root" disabled={!rootAllowed}>
                    {de ? "Formular" : "Form"}
                  </option>
                )}
                {destinations.map((item) => (
                  <option key={item.id} value={item.id} disabled={!item.valid}>
                    {`${item.label || config.components[item.type]?.label || item.type} · ${item.id}`}
                    {!item.valid &&
                      (de ? " (nicht zulässig)" : " (unavailable)")}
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
                    move(
                      target.childCount!,
                      `${target.id}:${puckChildrenSlot}`,
                    );
                  setDestination("");
                }}
              >
                {de ? "Verschieben" : "Move"}
              </Button>
            </div>
          )}
        {layoutType && canonicalSelection && (
          <>
            <div className={styles.inlineActions}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  document
                    .querySelector<HTMLIFrameElement>(
                      "[data-studio-designer-editor] iframe",
                    )
                    ?.contentDocument?.querySelector(
                      `[data-puck-component="${CSS.escape(current.id)}"]`,
                    )
                    ?.scrollIntoView({ block: "nearest", behavior: "auto" })
                }
              >
                <LocateFixed size={14} aria-hidden="true" />{" "}
                {de ? "Auf Arbeitsfläche zeigen" : "Show on canvas"}
              </Button>
              {!personal && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      clipboard?.copy(canonicalSelection);
                      setNotice(
                        de ? "Komponente kopiert." : "Component copied.",
                      );
                    }}
                  >
                    <Copy size={14} aria-hidden="true" />{" "}
                    {de ? "Komponente kopieren" : "Copy component"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!clipboard?.branch}
                    onClick={() => {
                      if (!clipboard?.branch) return;
                      const branch = clipboard.branch;
                      const type = puckType(
                        branch.kind,
                        branch.kind === "field"
                          ? branch.fieldId
                          : branch.kind === "registered"
                            ? branch.componentId
                            : undefined,
                      );
                      copyTo(
                        branch,
                        inserting(
                          placements,
                          current,
                          type,
                          layoutType,
                          limits.depth,
                        ),
                      );
                    }}
                  >
                    {de ? "Komponente einfügen" : "Paste component"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      !!field ||
                      complex?.repeatable === false ||
                      !zoneAllows(
                        placements,
                        placements.find(
                          (node) => node.id === current.parents.at(-1),
                        ),
                        current.type,
                        layoutType,
                      )
                    }
                    onClick={() => {
                      copyTo(canonicalSelection, {
                        zone: current.zone,
                        index: current.index + 1,
                      });
                    }}
                  >
                    {de ? "Komponente duplizieren" : "Duplicate component"}
                  </Button>
                </>
              )}
              {(personalOperations?.delete ?? true) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    fieldCount ? setRemove(true) : removeSelected()
                  }
                >
                  <Trash2 size={14} aria-hidden="true" />{" "}
                  {de ? "Komponente entfernen" : "Remove component"}
                </Button>
              )}
            </div>
            {notice && (
              <p role="status" className={styles.sampleHelp}>
                {notice}
              </p>
            )}
            {remove && (
              <Modal
                title={de ? "Bereich entfernen" : "Remove region"}
                onClose={() => setRemove(false)}
                description={
                  de
                    ? `Der Bereich enthält ${fieldCount} Felder. Beim Entfernen gehen ihre Platzierungen verloren. Die gespeicherten Werte bleiben erhalten.`
                    : `This region contains ${fieldCount} fields. Removing it removes their placements. Stored values are preserved.`
                }
              >
                <div className={styles.inlineActions}>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRemove(false)}
                  >
                    {de ? "Abbrechen" : "Cancel"}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={removeSelected}
                  >
                    {de ? "Entfernen" : "Remove"}
                  </Button>
                </div>
              </Modal>
            )}
          </>
        )}
      </section>
      {layoutType && !field && (
        <section
          className={styles.inspector}
          aria-label={de ? "Komponentenmetadaten" : "Component metadata"}
        >
          <div className={styles.inspectorTitle}>
            <h3>{de ? "Komponentenmetadaten" : "Component metadata"}</h3>
            <Badge>{de ? "Schreibgeschützt" : "Read-only"}</Badge>
          </div>
          {complex?.description && <p>{complex.description[locale]}</p>}
          <dl>
            <dt>{de ? "Platzierungs-ID" : "Placement ID"}</dt>
            <dd>
              <code>{current.id}</code>
            </dd>
            <dt>{de ? "Komponententyp" : "Component type"}</dt>
            <dd>
              <code>{complex?.id ?? puckKind(current.type)}</code>
            </dd>
            {complex && (
              <>
                <dt>{de ? "Berechtigung" : "Permission"}</dt>
                <dd>
                  <code>{complex.permission}</code>
                </dd>
                <dt>{de ? "Lizenz" : "License"}</dt>
                <dd>
                  <code>{complex.license ?? "—"}</code>
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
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

export function StudioPuckOutline({
  detail,
  locale,
  children,
}: {
  detail: StudioDetail;
  locale: Locale;
  children: ReactNode;
}) {
  const id = useId();
  const de = locale === "de";
  const data = useStudioPuck((store) => store.appState.data);
  const selected = useStudioPuck((store) => store.selectedItem?.props.id);
  const config = useStudioPuck((store) => store.config);
  const getPuck = useGetPuck();
  const layout = puckLayoutType(data) ? fromPuckData(data, detail) : null;
  const result =
    layout &&
    validateStudioLayout(studioViewForDesigner(detail), layout, "publish");

  function select(componentId: string) {
    const { getSelectorForId, dispatch } = getPuck();
    const selector = getSelectorForId(componentId);
    if (!selector) return;
    const desktop = window.matchMedia(
      mediaQueries["orbit-studio-puck-desktop"],
    ).matches;
    dispatch({
      type: "setUi",
      ui: {
        itemSelector: selector,
        ...(desktop
          ? { rightSideBarVisible: true }
          : {
              leftSideBarVisible: true,
              plugin: { current: "fields" },
            }),
      },
      recordHistory: false,
    });
  }

  return (
    <section aria-label={de ? "Layoutstruktur" : "Layout outline"}>
      {layout && (
        <div className={styles.outlinePicker}>
          <FieldLabel htmlFor={id}>
            {de
              ? "Komponente in der Struktur auswählen"
              : "Select outline component"}
          </FieldLabel>
          <select
            id={id}
            className="input"
            value={selected ?? ""}
            onChange={(event) => select(event.target.value)}
          >
            <option value="">
              {de ? "Komponente auswählen" : "Choose component"}
            </option>
            {collectPlacements(data.content, detail.view.key, locale).map((placement) => (
              <option value={placement.id} key={placement.id}>
                {`${"— ".repeat(placement.depth - 1)}${placement.label || config.components[placement.type]?.label || placement.type}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {children}
      {result && (
        <section
          className={styles.inspector}
          aria-label={de ? "Layoutdiagnose" : "Layout diagnostics"}
        >
          <h3>{de ? "Layoutdiagnose" : "Layout diagnostics"}</h3>
          {!result.ok && <strong>{de ? "Fehler" : "Errors"}</strong>}
          {result.ok && (
            <p>{de ? "Bereit zur Veröffentlichung." : "Ready to publish."}</p>
          )}
          {[
            ...(!result.ok ? result.issues : []),
            ...(result.warnings ?? []),
            ...(result.information ?? []),
          ].map((issue, index) =>
            issue.nodeId ? (
              <Button
                key={`${issue.path}-${index}`}
                type="button"
                size="sm"
                variant="ghost"
                className={styles.diagnosticLink}
                onClick={() => {
                  if (issue.nodeId) select(issue.nodeId);
                }}
              >
                {issue.message}
              </Button>
            ) : (
              <p key={`${issue.path}-${index}`}>{issue.message}</p>
            ),
          )}
        </section>
      )}
    </section>
  );
}
