import type { ReactNode } from "react";
import {
  studioFieldVisible,
  type StudioField,
  type StudioFieldNode,
  type StudioLayout,
  type StudioMode,
  type StudioNode,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import grid from "./layout-grid.module.css";

export type StudioControlText = { label: string; helpText?: string };

type RuntimeOptions = {
  fields: ReadonlyMap<string, StudioField>;
  mode: StudioMode;
  canRead: (field: StudioField) => boolean;
  canWrite: (field: StudioField) => boolean;
  renderField: (
    node: StudioFieldNode,
    field: StudioField,
    editable: boolean,
  ) => ReactNode;
};

function renderNodes(
  nodes: StudioNode[],
  options: RuntimeOptions,
): ReactNode[] {
  return nodes.flatMap((node) => {
    let content: ReactNode;
    if (node.kind === "field") {
      const field = options.fields.get(node.fieldId);
      if (
        !field ||
        !studioFieldVisible(field, node, options.mode) ||
        !options.canRead(field)
      )
        return [];
      const editable =
        options.mode === "edit" &&
        !field.readOnlyIn.includes(options.mode) &&
        options.canWrite(field);
      content = options.renderField(node, field, editable);
      if (!content) return [];
    } else if (node.kind === "heading") {
      content = <h3 className={grid.heading}>{node.title}</h3>;
    } else if (node.kind === "divider") {
      content = <hr className={grid.divider} />;
    } else {
      const children = renderNodes(node.children, options);
      if (!children.length) return [];
      const nested = (
        <div className={grid.container}>
          <div className={grid.grid}>{children}</div>
        </div>
      );
      if (node.kind === "group") {
        content = (
          <fieldset className={grid.group}>
            {node.title && <legend>{node.title}</legend>}
            {nested}
          </fieldset>
        );
      } else if (node.kind === "section") {
        content = (
          <section className={grid.section}>
            {node.title && <h3 className={grid.heading}>{node.title}</h3>}
            {nested}
          </section>
        );
      } else {
        content = (
          <>
            {node.title && <h3 className={grid.heading}>{node.title}</h3>}
            {nested}
          </>
        );
      }
    }

    return (
      <div key={node.id} className={grid.item} data-span={node.span}>
        {content}
      </div>
    );
  });
}

/** Layout draws only registered controls supplied by the owning record view. */
export function StudioLayoutRuntime({
  layout,
  view,
  mode,
  canRead,
  canWrite,
  renderField,
}: Omit<RuntimeOptions, "fields"> & {
  layout: StudioLayout;
  view: StudioView;
}) {
  const fields = new Map(view.fields.map((field) => [field.id, field]));
  return (
    <div className={grid.container} data-studio-layout="">
      <div className={grid.grid}>
        {renderNodes(layout.nodes, {
          fields,
          mode,
          canRead,
          canWrite,
          renderField,
        })}
      </div>
    </div>
  );
}
