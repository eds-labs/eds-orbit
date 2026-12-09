"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RecordTabs } from "@/platform/ui/record-workspace";
import type { Locale } from "@/lib/i18n";
import {
  studioFieldVisible,
  type StudioComplexComponent,
  type StudioField,
  type StudioFieldNode,
  type StudioLayout,
  type StudioNode,
  type StudioRegisteredNode,
} from "../../../../../packages/studio/src/layout.ts";
import {
  findStudioField,
  isNavigationNode,
  studioNodeReachable,
  StudioNodeIcon,
  useStudioNavigation,
  visibleStudioNode,
  type StudioAccess,
  type StudioNavigationState,
} from "./layout-navigation";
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
  navigation?: StudioNavigationState;
};

type RenderOptions = RuntimeOptions & {
  navigationState: StudioNavigationState;
  selections: Readonly<Record<string, string>>;
  selectTab: (container: string, tab: string) => void;
  errorTabs: ReadonlySet<string>;
};

function nodeGrid(
  nodes: readonly StudioNode[],
  options: RenderOptions,
  appearance?: unknown,
) {
  const visual = appearance as { gap?: string; align?: string } | undefined;
  return (
    <div className={grid.container}>
      <div
        className={grid.grid}
        data-gap={visual?.gap}
        data-align={visual?.align}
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
          visible.find(
            ({ id }) => id === options.navigationState.tabFromLink,
          ) ??
          visible.find(({ id }) => id === options.selections[node.id]) ??
          visible.find((tab) => tab.kind === "tab" && tab.isDefault) ??
          visible[0];
        if (!selected || !("children" in selected)) return [];
        const german = options.locale === "de";
        content = (
          <RecordTabs
            label={node.title ?? (german ? "Formularregister" : "Form tabs")}
            tabs={visible.map((child) => ({
              id: child.id,
              label: (child.kind === "tab" ? child.title : child.id) ?? "",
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
            {nodeGrid(selected.children, options)}
          </RecordTabs>
        );
        break;
      }
      case "heading":
        content = <h3 className={grid.heading}>{node.title}</h3>;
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
        const nested = nodeGrid(node.children, options, appearance);
        if (node.kind === "group")
          content = (
            <fieldset
              className={grid.group}
              data-border={appearance?.border === false ? "none" : undefined}
            >
              {node.title && <legend>{node.title}</legend>}
              {nested}
            </fieldset>
          );
        else if (node.kind === "section")
          content = (
            <section
              className={grid.section}
              data-border={appearance?.border === false ? "none" : undefined}
            >
              {node.title && <h3 className={grid.heading}>{node.title}</h3>}
              {nested}
            </section>
          );
        else if (node.kind === "collapse")
          content = (
            <details
              className={grid.group}
              open={appearance?.initiallyCollapsed === false || undefined}
              data-border={appearance?.border === false ? "none" : undefined}
            >
              <summary>{node.title ?? "Details"}</summary>
              {nested}
            </details>
          );
        else
          content = (
            <>
              {node.title && <h3 className={grid.heading}>{node.title}</h3>}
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
    conditionValues: options.conditionValues,
    conditionSources: options.view.conditionSources,
    canOpen: (node) => studioNodeReachable(node, options),
    syncUrl: false,
  });
  const navigationState = options.navigation ?? localNavigation;
  const [selections, setSelections] = useState<Record<string, string>>({});
  const handled = useRef<{ layout: StudioLayout; field: string } | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const path = options.errorFieldId
    ? findStudioField(layout.nodes, options.errorFieldId)
    : null;
  const errorTabs = new Set(
    path?.filter(({ kind }) => kind === "tab").map(({ id }) => id),
  );
  const rendered = navigationState.entry
    ? navigationState.entry.children.filter((node) => !isNavigationNode(node))
    : layout.nodes;

  useEffect(() => {
    const field = options.errorFieldId;
    if (!field) {
      handled.current = null;
      pendingFocus.current = null;
      return;
    }
    if (
      !path ||
      (handled.current?.field === field && handled.current.layout === layout)
    )
      return;
    handled.current = { layout, field };
    pendingFocus.current = field;
    const tabs: Record<string, string> = {};
    for (const [index, node] of path.entries()) {
      if (node.kind === "tab" && path[index - 1]?.kind === "tabs")
        tabs[path[index - 1].id] = node.id;
    }
    navigationState.activateError(field);
    setSelections((current) => ({ ...current, ...tabs }));
  }, [layout, navigationState, options.errorFieldId, path]);

  // The target may be mounted by the selection updates in the next commit.
  useEffect(() => {
    const field = pendingFocus.current;
    if (!field) return;
    const target = Array.from(
      root.current?.querySelectorAll<HTMLElement>("[data-studio-field]") ?? [],
    ).find((element) => element.dataset.studioField === field);
    const input = target?.querySelector<HTMLElement>(
      "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
    );
    if (!target || !input) return;
    for (
      let parent = target.closest("details");
      parent;
      parent = parent.parentElement?.closest("details") ?? null
    )
      parent.open = true;
    input.focus();
    if (document.activeElement === input) pendingFocus.current = null;
  });

  const content = nodeGrid(rendered, {
    ...options,
    navigationState,
    selections,
    errorTabs,
    selectTab: (container, tab) => {
      setSelections((current) => ({ ...current, [container]: tab }));
      navigationState.setLinkedTab(tab);
    },
  });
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
          <p className="field-hint">{navigationState.entry.description}</p>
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
