"use client";

import { Activity, useEffect, useRef, useState, type ReactNode } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { FieldHint } from "@/components/ui/primitives";
import { Section } from "@/platform/ui/layout-patterns";
import { RecordTabs } from "@/platform/ui/record-workspace";
import type { Locale } from "@/lib/i18n";
import {
  studioFieldVisible,
  type StudioAppearance,
  type StudioComplexComponent,
  type StudioField,
  type StudioFieldNode,
  type StudioLayout,
  type StudioNode,
  type StudioRegisteredNode,
} from "../../../../../packages/studio/src/layout.ts";
import {
  findStudioComponent,
  findStudioDisclosure,
  findStudioField,
  findStudioTab,
  isNavigationNode,
  studioNodeReachable,
  StudioNodeIcon,
  studioTabsOnPath,
  useStudioNavigation,
  visibleStudioNode,
  type StudioAccess,
  type StudioNavigationState,
} from "./layout-navigation";
import { studioPlacementTitle } from "../../../../../packages/studio/src/layout-titles.ts";
import grid from "./layout-grid.module.css";

export { studioNodeReachable, useStudioNavigation } from "./layout-navigation";
export type { StudioNavigationState, StudioValues } from "./layout-navigation";
export type StudioControlText = { label: string; helpText?: string };

type RuntimeOptions = StudioAccess & {
  canWrite: (field: StudioField) => boolean;
  renderField: (
    node: StudioFieldNode,
    field: StudioField,
    editable: boolean,
  ) => ReactNode;
  renderComponent?: (
    node: StudioRegisteredNode,
    component: StudioComplexComponent,
  ) => ReactNode;
  locale?: Locale;
  errorFieldId?: string;
  errorComponentId?: string;
  errorFocusId?: string;
  retainPanels?: boolean;
  navigation?: StudioNavigationState;
};

type RenderOptions = RuntimeOptions & {
  navigationState: StudioNavigationState;
  selections: Readonly<Record<string, string>>;
  linkedTabs: Readonly<Record<string, string>>;
  linkedDisclosures: ReadonlySet<string>;
  selectTab: (container: string, tab: string) => void;
  errorTabs: ReadonlySet<string>;
};

function VisitedStudioPanel({
  active,
  render,
}: {
  active: boolean;
  render: () => ReactNode;
}) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  if (!active && !visited) return null;
  return (
    <Activity mode={active ? "visible" : "hidden"}>
      <div data-studio-inactive={active ? undefined : ""}>{render()}</div>
    </Activity>
  );
}

function nodeGrid(
  nodes: readonly StudioNode[],
  options: RenderOptions,
  appearance?: StudioAppearance,
) {
  return (
    <div className={grid.container}>
      <div
        className={grid.grid}
        data-gap={appearance?.gap}
        data-align={appearance?.align}
      >
        {renderNodes(nodes, options)}
      </div>
    </div>
  );
}

function renderNodes(
  nodes: readonly StudioNode[],
  options: RenderOptions,
): ReactNode[] {
  return nodes.flatMap((node) => {
    if (
      !visibleStudioNode(
        node,
        options.conditionValues,
        options.view.conditionSources,
      ) ||
      isNavigationNode(node)
    )
      return [];
    let content: ReactNode;
    const appearance = "appearance" in node ? node.appearance : undefined;
    const title = studioPlacementTitle(options.view.key, node, options.locale ?? "en");
    switch (node.kind) {
      case "field": {
        const field = options.view.fields.find(({ id }) => id === node.fieldId);
        if (
          !field ||
          !studioFieldVisible(field, node, options.mode) ||
          !options.canRead(field)
        )
          return [];
        const editable =
          options.mode !== "view" &&
          !field.readOnlyIn.includes(options.mode) &&
          options.canWrite(field);
        content = options.renderField(node, field, editable);
        break;
      }
      case "registered": {
        const component = options.view.complexComponents?.find(
          ({ id }) => id === node.componentId,
        );
        if (!component || !studioNodeReachable(node, options)) return [];
        content = options.renderComponent?.(node, component);
        break;
      }
      case "tabs": {
        const visible = node.children.filter(
          (child) =>
            child.kind === "tab" && studioNodeReachable(child, options),
        );
        const selected =
          visible.find(({ id }) => id === options.linkedTabs[node.id]) ??
          visible.find(({ id }) => id === options.selections[node.id]) ??
          visible.find((tab) => tab.kind === "tab" && tab.isDefault) ??
          visible[0];
        if (!selected || !("children" in selected)) return [];
        const german = options.locale === "de";
        content = (
          <RecordTabs
            label={title ?? (german ? "Formularregister" : "Form tabs")}
            tabs={visible.map((child) => ({
              id: child.id,
              label: studioPlacementTitle(options.view.key, child, options.locale ?? "en") ?? "",
              icon:
                child.kind === "tab" ? (
                  <>
                    <StudioNodeIcon name={child.icon} />
                    {options.errorTabs.has(child.id) && (
                      <span className={grid.railError}>
                        <span className="sr-only">
                          {german ? "Eingaben prüfen" : "Check inputs"}
                        </span>
                        !
                      </span>
                    )}
                  </>
                ) : null,
            }))}
            active={selected.id}
            onChange={(id) => options.selectTab(node.id, id)}
          >
            {options.retainPanels
              ? visible.map(
                  (tab) =>
                    "children" in tab && (
                      <VisitedStudioPanel
                        key={tab.id}
                        active={selected.id === tab.id}
                        render={() => nodeGrid(tab.children, options)}
                      />
                    ),
                )
              : nodeGrid(selected.children, options)}
          </RecordTabs>
        );
        break;
      }
      case "heading":
        content = <h3 className={grid.heading}>{title}</h3>;
        break;
      case "divider":
        content = <hr className={grid.divider} />;
        break;
      case "space":
        content = (
          <div
            className={grid.space}
            data-size={node.size}
            aria-hidden="true"
          />
        );
        break;
      default: {
        if (
          !("children" in node) ||
          !node.children.some((child) => studioNodeReachable(child, options))
        )
          return [];
        const nested = (
          <>
            {node.description && <FieldHint>{node.description}</FieldHint>}
            {nodeGrid(node.children, options, appearance)}
          </>
        );
        if (node.kind === "group")
          content = (
            <fieldset
              className={grid.group}
              data-border={appearance?.border === false ? "none" : undefined}
            >
              {title && <legend>{title}</legend>}
              {nested}
            </fieldset>
          );
        else if (node.kind === "section")
          content = (
            <Section
              as="h3"
              title={title}
              className={grid.section}
              data-border={appearance?.border === false ? "none" : undefined}
            >
              {nested}
            </Section>
          );
        else if (node.kind === "collapse")
          content = (
            <Disclosure
              className={grid.collapsible}
              title={title || "Details"}
              open={
                options.linkedDisclosures.has(node.id) ||
                appearance?.initiallyCollapsed === false ||
                undefined
              }
              data-border={appearance?.border === false ? "none" : undefined}
            >
              {nested}
            </Disclosure>
          );
        else
          content = (
            <>
              {title && <h3 className={grid.heading}>{title}</h3>}
              {nested}
            </>
          );
      }
    }

    return content ? (
      <div
        key={node.id}
        className={grid.item}
        data-studio-node={node.id}
        data-studio-field={node.kind === "field" ? node.fieldId : undefined}
        data-studio-component={
          node.kind === "registered" ? node.componentId : undefined
        }
        tabIndex={node.kind === "registered" ? -1 : undefined}
        data-span={node.span}
        data-tablet-span={appearance?.tabletSpan}
        data-mobile-span={appearance?.mobileSpan}
      >
        {content}
      </div>
    ) : (
      []
    );
  });
}

/** Layout draws only registered controls supplied by the owning record view. */
export function StudioLayoutRuntime({
  layout,
  ...options
}: RuntimeOptions & { layout: StudioLayout }) {
  const root = useRef<HTMLDivElement>(null);
  const localNavigation = useStudioNavigation({
    layout: options.navigation ? null : layout,
    locale: options.locale ?? "en",
    viewKey: options.view.key,
    conditionValues: options.conditionValues,
    conditionSources: options.view.conditionSources,
    canOpen: (node) => studioNodeReachable(node, options),
    errorFieldId: options.errorFieldId,
    errorComponentId: options.errorComponentId,
    syncUrl: false,
  });
  const navigationState = options.navigation ?? localNavigation;
  const [selections, setSelections] = useState<Record<string, string>>({});
  const handled = useRef<{
    layout: StudioLayout;
    target: string;
    focusId?: string;
  } | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const path = options.errorFieldId
    ? findStudioField(layout.nodes, options.errorFieldId)
    : options.errorComponentId
      ? findStudioComponent(layout.nodes, options.errorComponentId)
      : null;
  const errorTabs = new Set(
    path?.filter(({ kind }) => kind === "tab").map(({ id }) => id),
  );
  const rendered = navigationState.entry
    ? navigationState.entry.children.filter((node) => !isNavigationNode(node))
    : layout.nodes;

  useEffect(() => {
    const field = options.errorFieldId;
    const component = options.errorComponentId;
    const target = field ?? component;
    if (!target) {
      handled.current = null;
      pendingFocus.current = null;
      return;
    }
    if (
      !path ||
      (handled.current?.target === target &&
        handled.current.layout === layout &&
        handled.current.focusId === options.errorFocusId)
    )
      return;
    handled.current = { layout, target, focusId: options.errorFocusId };
    pendingFocus.current = target;
    const tabs = studioTabsOnPath(path);
    if (field) navigationState.activateError(field);
    else if (component) navigationState.activateComponent(component);
    setSelections((current) => ({ ...current, ...tabs }));
  }, [
    layout,
    navigationState,
    options.errorFieldId,
    options.errorComponentId,
    options.errorFocusId,
    path,
  ]);

  // The target may be mounted by the selection updates in the next commit.
  useEffect(() => {
    const key = pendingFocus.current;
    if (!key) return;
    const target = Array.from(
      root.current?.querySelectorAll<HTMLElement>(
        "[data-studio-field], [data-studio-component]",
      ) ?? [],
    ).find(
      (element) =>
        (element.dataset.studioField === key ||
          element.dataset.studioComponent === key) &&
        !element.closest("[data-studio-inactive]"),
    );
    if (!target) return;
    const exact = options.errorFocusId
      ? document.getElementById(options.errorFocusId)
      : null;
    const input =
      exact && target.contains(exact) && !exact.matches(":disabled")
        ? exact
        : (target.querySelector<HTMLElement>(
            "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
          ) ?? target);
    for (
      let parent = target.closest("details");
      parent;
      parent = parent.parentElement?.closest("details") ?? null
    )
      parent.open = true;
    input.focus();
    if (document.activeElement === input) pendingFocus.current = null;
  });

  const disclosurePath = navigationState.disclosureFromLink
    ? findStudioDisclosure(layout.nodes, navigationState.disclosureFromLink)
    : null;
  const renderOptions: RenderOptions = {
    ...options,
    navigationState,
    selections,
    linkedTabs: studioTabsOnPath(
      navigationState.tabFromLink
        ? findStudioTab(layout.nodes, navigationState.tabFromLink)
        : null,
    ),
    linkedDisclosures: new Set(
      disclosurePath?.flatMap(({ kind, id }) => kind === "collapse" ? [id] : []),
    ),
    errorTabs,
    selectTab: (container, tab) => {
      setSelections((current) => ({ ...current, [container]: tab }));
      navigationState.setLinkedTab(tab);
    },
  };
  const content =
    options.retainPanels && navigationState.entry
      ? navigationState.entries.map((entry) => {
          const active = entry.id === navigationState.entry?.id;
          return (
            <VisitedStudioPanel
              key={entry.id}
              active={active}
              render={() =>
                nodeGrid(
                  entry.children.filter((node) => !isNavigationNode(node)),
                  renderOptions,
                )
              }
            />
          );
        })
      : nodeGrid(rendered, renderOptions);
  return (
    <div
      ref={root}
      className={
        options.navigation || !navigationState.rail
          ? grid.container
          : grid.inlineWorkspace
      }
      data-studio-layout=""
    >
      {!options.navigation && navigationState.rail}
      <div className={grid.container}>
        {navigationState.entry?.description && (
          <FieldHint>{navigationState.entry.description}</FieldHint>
        )}
        {layout.nodes.some((node) => node.kind === "navigation") &&
        !navigationState.entry ? (
          <p role="status">
            {options.locale === "de"
              ? "Keine verfügbaren Layoutbereiche."
              : "No layout sections are available."}
          </p>
        ) : (
          content
        )}
      </div>
    </div>
  );
}
