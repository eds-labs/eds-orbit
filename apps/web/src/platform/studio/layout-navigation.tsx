"use client";

import { Select } from "@/components/ui/primitives";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Box,
  ChevronDown,
  ClipboardList,
  FileText,
  Folder,
  Image,
  Info,
  Mail,
  MapPin,
  Package,
  Phone,
  Settings,
  Tag,
  Users,
} from "lucide-react";
import {
  evaluateStudioCondition,
  studioFieldVisible,
  type StudioComplexComponent,
  type StudioConditionSource,
  type StudioConditionValue,
  type StudioField,
  type StudioLayout,
  type StudioMode,
  type StudioNode,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import { studioPlacementTitle } from "../../../../../packages/studio/src/layout-titles.ts";
import type { Locale } from "@/lib/i18n";
import styles from "./layout-grid.module.css";

export type StudioValues = Readonly<
  Record<string, StudioConditionValue | undefined>
>;

const icons = {
  box: Box,
  clipboard: ClipboardList,
  file: FileText,
  folder: Folder,
  info: Info,
  mail: Mail,
  map: MapPin,
  package: Package,
  phone: Phone,
  settings: Settings,
  stock: Package,
  tag: Tag,
  users: Users,
  overview: Info,
  details: ClipboardList,
  contact: Users,
  address: MapPin,
  communication: Mail,
  sales: Tag,
  documents: FileText,
  media: Image,
} as const;

export function StudioNodeIcon({ name }: { name?: string }) {
  const Icon =
    name && Object.hasOwn(icons, name)
      ? icons[name as keyof typeof icons]
      : null;
  return Icon ? <Icon size={16} aria-hidden="true" /> : null;
}

type NavigationItem = StudioNode & { kind: "navItem"; children: StudioNode[] };

function isNavigationItem(node: StudioNode): node is NavigationItem {
  return node.kind === "navItem";
}

export function isNavigationNode(node: StudioNode) {
  return [
    "navigation",
    "navGroup",
    "navItem",
    "navHeading",
    "navDivider",
  ].includes(node.kind);
}

export function visibleStudioNode(
  node: StudioNode,
  values: StudioValues = {},
  sources?: readonly StudioConditionSource[],
) {
  return !node.rule || evaluateStudioCondition(node.rule, values, sources);
}

function findStudioPath(
  nodes: readonly StudioNode[],
  matches: (node: StudioNode) => boolean,
  ancestors: StudioNode[] = [],
): StudioNode[] | null {
  for (const node of nodes) {
    if (matches(node)) return [...ancestors, node];
    if ("children" in node) {
      const match = findStudioPath(node.children, matches, [
        ...ancestors,
        node,
      ]);
      if (match) return match;
    }
  }
  return null;
}

export function findStudioField(nodes: readonly StudioNode[], fieldId: string) {
  return findStudioPath(
    nodes,
    (node) => node.kind === "field" && node.fieldId === fieldId,
  );
}

export function findStudioComponent(
  nodes: readonly StudioNode[],
  componentId: string,
) {
  return findStudioPath(
    nodes,
    (node) => node.kind === "registered" && node.componentId === componentId,
  );
}

export function findStudioTab(nodes: readonly StudioNode[], tabId: string) {
  return findStudioPath(
    nodes,
    (node) => node.kind === "tab" && node.id === tabId,
  );
}

export function findStudioDisclosure(
  nodes: readonly StudioNode[],
  disclosureId: string,
) {
  return findStudioPath(
    nodes,
    (node) => node.kind === "collapse" && node.id === disclosureId,
  );
}

export function studioTabsOnPath(path: readonly StudioNode[] | null) {
  const tabs: Record<string, string> = {};
  for (const [index, node] of path?.entries() ?? []) {
    if (node.kind === "tab" && path?.[index - 1]?.kind === "tabs")
      tabs[path[index - 1].id] = node.id;
  }
  return tabs;
}

export type StudioAccess = {
  view: StudioView;
  mode: StudioMode;
  conditionValues?: StudioValues;
  canRead: (field: StudioField) => boolean;
  canReadComponent?: (component: StudioComplexComponent) => boolean;
  hasComponentLicense?: (key: string) => boolean;
};

export function studioNodeReachable(
  node: StudioNode,
  access: StudioAccess,
): boolean {
  if (
    !visibleStudioNode(
      node,
      access.conditionValues,
      access.view.conditionSources,
    )
  )
    return false;
  if (node.kind === "field") {
    const field = access.view.fields.find(({ id }) => id === node.fieldId);
    return (
      !!field &&
      studioFieldVisible(field, node, access.mode) &&
      access.canRead(field)
    );
  }
  if (node.kind === "registered") {
    const component = access.view.complexComponents?.find(
      ({ id }) => id === node.componentId,
    );
    return (
      !!component &&
      component.modes.includes(access.mode) &&
      component.entities.includes(access.view.entity) &&
      component.views.includes(access.view.key) &&
      access.canReadComponent?.(component) === true &&
      (!component.license ||
        access.hasComponentLicense?.(component.license) === true)
    );
  }
  if ("children" in node)
    return node.children.some(
      (child) =>
        (node.kind !== "navItem" || !isNavigationNode(child)) &&
        studioNodeReachable(child, access),
    );
  return node.kind === "heading";
}

function collectEntries(
  nodes: readonly StudioNode[],
  values: StudioValues,
  canOpen?: (item: StudioNode) => boolean,
  sources?: readonly StudioConditionSource[],
): NavigationItem[] {
  return nodes.flatMap((node) => {
    if (!isNavigationNode(node) || !visibleStudioNode(node, values, sources))
      return [];
    const nested =
      "children" in node
        ? collectEntries(node.children, values, canOpen, sources)
        : [];
    return isNavigationItem(node) && (!canOpen || canOpen(node))
      ? [node, ...nested]
      : nested;
  });
}

function NavigationGroup({
  title,
  containsActive,
  children,
}: {
  title?: string;
  containsActive: boolean;
  children: ReactNode;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (containsActive && disclosure.current) disclosure.current.open = true;
  }, [containsActive]);
  return (
    <details data-disclosure-style="custom" ref={disclosure}>
      <summary className={styles.railHeading}>
        <ChevronDown size={14} aria-hidden="true" /> {title}
      </summary>
      {children}
    </details>
  );
}

function NavigationTree({
  nodes,
  entries,
  selection,
  select,
  values,
  sources,
  errorEntry,
  active,
  locale,
  viewKey,
}: {
  nodes: readonly StudioNode[];
  entries: Set<string>;
  selection: string | null;
  select: (id: string) => void;
  values: StudioValues;
  sources?: readonly StudioConditionSource[];
  errorEntry?: string;
  active: boolean;
  locale: Locale;
  viewKey: string;
}) {
  const errorLabel = locale === "de" ? "Eingaben prüfen" : "Check inputs";

  function level(items: readonly StudioNode[], nested = false): ReactNode {
    const children = items.flatMap((node) => {
      if (!isNavigationNode(node) || !visibleStudioNode(node, values, sources))
        return [];
      if (node.kind === "navDivider")
        return (
          <li key={node.id}>
            <hr className={styles.divider} />
          </li>
        );
      if (node.kind === "navHeading")
        return (
          <li key={node.id} className={styles.railHeading}>
            {studioPlacementTitle(viewKey, node, locale)}
          </li>
        );
      if (!("children" in node)) return [];
      const subtree = level(node.children, true);
      if (node.kind === "navigation")
        return subtree ? <li key={node.id}>{subtree}</li> : [];
      if (
        node.kind === "navGroup" ||
        (node.kind === "navItem" && !entries.has(node.id))
      ) {
        if (!subtree) return [];
        const containsActive = collectEntries(
          node.children,
          values,
          undefined,
          sources,
        ).some(({ id }) => id === selection);
        return (
          <li key={node.id}>
            <NavigationGroup title={studioPlacementTitle(viewKey, node, locale)} containsActive={containsActive}>
              {subtree}
            </NavigationGroup>
          </li>
        );
      }
      if (node.kind !== "navItem") return [];
      return (
        <li key={node.id}>
          <button
            type="button"
            className={styles.railButton}
            aria-current={
              active && selection === node.id ? "location" : undefined
            }
            onClick={() => select(node.id)}
          >
            <StudioNodeIcon name={node.icon} />
            <span>{studioPlacementTitle(viewKey, node, locale)}</span>
            {node.id === errorEntry && (
              <span className={styles.railError} title={errorLabel}>
                <span className="sr-only">{errorLabel}</span>!
              </span>
            )}
          </button>
          {subtree}
        </li>
      );
    });
    return children.length ? (
      <ul className={nested ? styles.railChildren : styles.railList}>
        {children}
      </ul>
    ) : null;
  }
  return level(nodes);
}

export type StudioNavigationState = {
  entry: NavigationItem | undefined;
  entryTitle: string | undefined;
  entries: readonly NavigationItem[];
  selectionId: string | null;
  selectEntry: (id: string) => void;
  activateError: (fieldId: string) => void;
  activateComponent: (componentId: string) => void;
  rail: ReactNode;
  tabFromLink: string | null;
  disclosureFromLink: string | null;
  setLinkedTab: (id: string) => void;
};

export function useStudioNavigation({
  layout,
  locale,
  viewKey,
  conditionValues,
  conditionSources,
  active = true,
  errorFieldId,
  errorComponentId,
  canOpen,
  onActivate,
  syncUrl = true,
  initialEntryId,
}: {
  layout: StudioLayout | null;
  locale: Locale;
  viewKey: string;
  conditionValues?: StudioValues;
  conditionSources?: readonly StudioConditionSource[];
  active?: boolean;
  errorFieldId?: string;
  errorComponentId?: string;
  canOpen?: (item: StudioNode) => boolean;
  onActivate?: () => void;
  syncUrl?: boolean;
  initialEntryId?: string;
}): StudioNavigationState {
  const values = conditionValues ?? emptyValues;
  const nodes = layout?.nodes ?? emptyNodes;
  const [request, setRequest] = useState<{
    entry: string | null;
    tab: string | null;
    disclosure: string | null;
  }>({ entry: null, tab: null, disclosure: null });
  const entries = useMemo(
    () => collectEntries(nodes, values, canOpen, conditionSources),
    [nodes, values, canOpen, conditionSources],
  );
  const errorPath = errorFieldId
    ? findStudioField(nodes, errorFieldId)
    : errorComponentId
      ? findStudioComponent(nodes, errorComponentId)
      : null;
  const errorEntry = errorPath?.findLast((node) => node.kind === "navItem")?.id;
  const entry =
    entries.find(({ id }) => id === request.entry) ??
    entries.find(({ id }) => id === initialEntryId) ??
    entries.find(({ isDefault }) => isDefault) ??
    entries[0];
  const selection = entry?.id ?? null;
  const fallbackKnown = layout?.schemaVersion === 2;

  useEffect(() => {
    if (!syncUrl || !fallbackKnown) return;
    function read() {
      const query = new URLSearchParams(window.location.search);
      setRequest({
        entry: query.get("studioSection"),
        tab: query.get("studioTab"),
        disclosure: query.get("studioDisclosure"),
      });
    }
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [syncUrl, fallbackKnown]);

  const update = useCallback(
    (
      nextEntry: string | null,
      nextTab: string | null,
      disclosure: string | null = null,
    ) => {
      setRequest({ entry: nextEntry, tab: nextTab, disclosure });
      if (!syncUrl) return;
      const url = new URL(window.location.href);
      if (nextEntry) url.searchParams.set("studioSection", nextEntry);
      else url.searchParams.delete("studioSection");
      if (nextTab) url.searchParams.set("studioTab", nextTab);
      else url.searchParams.delete("studioTab");
      if (disclosure) url.searchParams.set("studioDisclosure", disclosure);
      else url.searchParams.delete("studioDisclosure");
      window.history.replaceState(window.history.state, "", url);
    },
    [syncUrl],
  );

  const activatePath = useCallback(
    (path: readonly StudioNode[] | null) => {
      if (!path) return;
      const entryId = path.findLast((node) => node.kind === "navItem")?.id;
      const tabId = path.findLast((node) => node.kind === "tab")?.id;
      const disclosureId = path.findLast((node) => node.kind === "collapse")?.id;
      if (entryId && !entries.some(({ id }) => id === entryId)) return;
      if (
        (entryId || tabId || disclosureId) &&
        (request.entry !== (entryId ?? null) ||
          request.tab !== (tabId ?? null) ||
          request.disclosure !== (disclosureId ?? null))
      )
        update(entryId ?? null, tabId ?? null, disclosureId ?? null);
    },
    [entries, request, update],
  );

  function selectEntry(id: string) {
    if (!entries.some((candidate) => candidate.id === id)) return;
    onActivate?.();
    update(id, request.entry === id ? request.tab : null);
  }

  const label = locale === "de" ? "Layoutbereiche" : "Layout sections";
  const rail = entries.length ? (
    <nav className={styles.rail} aria-label={label} data-studio-navigation="">
      <div className={styles.railDesktop}>
        <h3 className={styles.railHeading}>{label}</h3>
        <NavigationTree
          nodes={nodes}
          entries={new Set(entries.map(({ id }) => id))}
          selection={selection}
          select={selectEntry}
          values={values}
          sources={conditionSources}
          errorEntry={errorEntry}
          active={active}
          locale={locale}
          viewKey={viewKey}
        />
      </div>
      <label className={styles.railMobile}>
        {label}
        <Select
          value={active ? (selection ?? "") : ""}
          onChange={(event) => selectEntry(event.target.value)}
        >
          {!active && (
            <option value="" disabled>
              {locale === "de" ? "Bereich auswählen" : "Select section"}
            </option>
          )}
          {entries.map((item) => (
            <option key={item.id} value={item.id}>
              {studioPlacementTitle(viewKey, item, locale)}
            </option>
          ))}
        </Select>
      </label>
    </nav>
  ) : null;
  return {
    entry,
    entryTitle: entry && studioPlacementTitle(viewKey, entry, locale),
    entries,
    selectionId: selection,
    selectEntry,
    activateError: (fieldId) => activatePath(findStudioField(nodes, fieldId)),
    activateComponent: (componentId) =>
      activatePath(findStudioComponent(nodes, componentId)),
    rail,
    tabFromLink: request.tab,
    disclosureFromLink: request.disclosure,
    setLinkedTab: (id) => update(selection, id),
  };
}

const emptyValues: StudioValues = {};
const emptyNodes: StudioNode[] = [];
