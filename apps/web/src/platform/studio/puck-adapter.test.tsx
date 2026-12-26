import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Render } from "@puckeditor/core";
import {
  studioComponents,
  validateStudioLayout,
  type StudioLayout,
} from "../../../../../packages/studio/src/layout";
import {
  advancedArticleStudioView,
  articleStockOverviewId,
  articleStudioView,
  articleTypeSourceId,
} from "../../../../../packages/studio/src/inventory";
import { fullArticleStudioFields } from "../../../../../packages/studio/src/inventory-full-fields";
import { changeStudioLayoutType } from "../../../../../packages/studio/src/layout-operations";
import {
  encodePlacement,
  puckChildAllowed,
  puckHierarchyValid,
} from "./puck-layout-data";
import { fromPuckData, studioPuckConfig, toPuckData } from "./puck-adapter";
import type { StudioDetail } from "./api";
import { studioReturnHref, studioViewHref } from "./paths";
import { StudioPuckPreview } from "./puck-surface";

const fields = articleStudioView.fields;
const detail = { fields, components: studioComponents };

describe("Orbit's Puck adapter", () => {
  const layout: StudioLayout = {
    schemaVersion: 1,
    nodes: [
      {
        id: "group1",
        kind: "group",
        span: 12,
        title: "Main <details>",
        titleSource: "custom",
        children: [
          {
            id: "sku",
            kind: "field",
            fieldId: fields[0].id,
            span: 3,
            visibility: "view",
          },
          {
            id: "name",
            kind: "field",
            fieldId: "erp.article.name",
            span: 8,
            label: "Display title",
            helpText: "Sample help",
          },
          { id: "divider", kind: "divider", span: 9 },
        ],
      },
    ],
  };

  it("round-trips an ordered group, widths and display overrides without article data or Puck zones", () => {
    const puck = toPuckData(layout);
    const decoded = fromPuckData({ ...puck, zones: { ignored: [] } }, detail);
    expect(decoded).toEqual(layout);
    expect(JSON.stringify(decoded)).not.toContain(fields[0].sample);
  });

  it("escapes captions and applies preview mode visibility in the Puck renderer", () => {
    const data = toPuckData(layout);
    const edit = renderToStaticMarkup(
      <Render
        config={studioPuckConfig(fields, studioComponents, "en", "edit")}
        data={data}
      />,
    );
    const view = renderToStaticMarkup(
      <Render
        config={studioPuckConfig(fields, studioComponents, "en", "view")}
        data={data}
      />,
    );
    expect(edit).toContain("Main &lt;details&gt;");
    expect(edit).toContain('data-span="8"');
    expect(edit).toContain("Sample help");
    expect(edit).not.toContain(fields[0].sample);
    expect(view).toContain(fields[0].sample);
  });
});

describe("Studio V2 Puck integration", () => {
  const view = advancedArticleStudioView;
  const detail = {
    fields: view.fields,
    components: studioComponents,
    definition: view,
  };
  const names = new Set<string>(view.fields.map((field) => field.id));

  it("uses the same read-only ODS sample controls for legacy and current publications", () => {
    const field = view.fields.find(({ id }) => id === "erp.article.name")!;
    const sampleFields = fullArticleStudioFields.filter(({ id }) => [
      "erp.article.condition",
      "erp.article.salesEnabled",
    ].includes(id));
    const sampleNodes = sampleFields.map((field) => ({
      id: `sample-${field.binding}`,
      kind: "field",
      fieldId: field.id,
      span: field.defaultSpan,
    }) as const);
    const node = {
      id: "sample-name",
      kind: "field",
      fieldId: field.id,
      span: 8,
      label: "Preview name",
      helpText: "Synthetic help",
    } as const;
    const group = {
      id: "sample-group",
      kind: "group",
      span: 12,
      title: "Sample group",
    } as const;
    const legacy = {
      schemaVersion: 1,
      nodes: [{ ...group, children: [node, ...sampleNodes] }],
    } satisfies StudioLayout;
    const modern = {
      schemaVersion: 2,
      layoutType: "form",
      nodes: [
        {
          ...group,
          children: [node, ...sampleNodes],
          appearance: { gap: "large", border: false },
        },
      ],
    } satisfies StudioLayout;
    const { fields: registeredFields, ...definition } = view;
    const previewFields = [
      ...registeredFields,
      ...sampleFields.filter(({ id }) => !names.has(id)),
    ];
    const previewDetail: StudioDetail = {
      ...detail,
      fields: previewFields,
      definition,
      view: {
        key: view.key,
        module: view.module,
        entity: view.entity,
        label: view.label,
        permissions: {
          view: true,
          edit: false,
          publish: false,
          restore: false,
          admin: false,
        },
      },
      standardLayout: legacy,
      layoutId: null,
      published: null,
      draft: null,
      revision: 0,
    };
    const sample = {
      id: "preview",
      label: { en: "Preview", de: "Vorschau" },
      values: { [field.id]: "Synthetic item" },
    };
    const preview = (layout: StudioLayout) =>
      renderToStaticMarkup(
        <StudioPuckPreview
          detail={previewDetail}
          layout={layout}
          mode="edit"
          locale="en"
          sample={sample}
        />,
      );

    const runtimePreview = preview(modern);
    for (const html of [preview(legacy), runtimePreview]) {
      expect(html).toContain('data-studio-field-sample=""');
      expect(html).toContain('data-span="8"');
      expect(html).toContain("Preview name");
      expect(html).toContain("Synthetic help");
      expect(html).toContain("Synthetic item");
      expect(html).toMatch(/<input[^>]*readonly=""[^>]*tabindex="-1"[^>]*data-slot="input"/i);
      expect(html).toMatch(/<select[^>]*disabled=""[^>]*data-slot="select"/);
      expect(html).toMatch(/<input[^>]*disabled=""[^>]*type="checkbox"[^>]*data-slot="checkbox"/);
      expect(html).not.toContain("<form");
    }
    expect(runtimePreview).toContain('data-gap="large"');
    expect(runtimePreview).toContain('data-border="none"');
    expect(runtimePreview).not.toContain('data-studio-grid="puck"');

    const data = toPuckData(modern);
    const canvasDetail = { ...detail, fields: previewDetail.fields };
    const canvas = renderToStaticMarkup(
      <Render
        config={studioPuckConfig(canvasDetail.fields, studioComponents, "en", "edit", {
          viewKey: view.key,
          definition: view,
          version: 2,
          layoutType: "form",
        })}
        data={data}
      />,
    );
    expect(canvas).toContain('data-studio-grid="puck"');
    expect(canvas).toContain('data-gap="large"');
    expect(canvas).toContain('data-border="none"');
    expect(fromPuckData(data, canvasDetail)).toEqual(modern);
  });

  it("round-trips an upgraded hybrid hierarchy without replacing existing field IDs", () => {
    const layout = changeStudioLayoutType(view.standardLayout, "hybrid", "de")!;
    expect(layout.layoutType).toBe("hybrid");
    const result = fromPuckData(toPuckData(layout), detail);
    expect(result).toEqual(layout);
    expect(validateStudioLayout(view, result).ok).toBe(true);
    for (const id of names) expect(JSON.stringify(result)).toContain(id);
  });

  it("preserves allowlisted visual settings and condition expressions while stripping foreign registered props", () => {
    const layout: StudioLayout = {
      schemaVersion: 2,
      layoutType: "form",
      nodes: [
        {
          id: "collapse",
          kind: "collapse",
          span: 12,
          title: "Synthetic group",
          description: "Synthetic description",
          appearance: {
            gap: "medium",
            tabletSpan: 8,
            initiallyCollapsed: true,
          },
          children: [
            {
              id: "stock",
              kind: "registered",
              span: 12,
              componentId: articleStockOverviewId,
              rule: { op: "eq", sourceId: articleTypeSourceId, value: "stock" },
              props: {},
            },
          ],
        },
      ],
    };
    const data = toPuckData(layout);
    const child = data.content[0].props.items[0];
    child.props.componentProps = { unregistered: "ignored" };
    expect(fromPuckData(data, detail)).toEqual(layout);
  });

  it("rejects placements that Puck emits outside the containment and singleton rules", () => {
    const layout = changeStudioLayoutType(view.standardLayout, "hybrid")!;
    const start = toPuckData(layout);
    expect(puckHierarchyValid(start, detail)).toBe(true);
    expect(puckChildAllowed(null, "layout-tab", "hybrid")).toBe(false);
    expect(puckChildAllowed("layout-tab", "layout-tabContent", "hybrid")).toBe(
      true,
    );
    expect(puckChildAllowed("layout-navItem", "layout-tabs", "tree")).toBe(
      false,
    );
    const rootField = encodePlacement(view.standardLayout.nodes[0]);
    expect(
      puckHierarchyValid(
        { ...start, content: [...start.content, rootField] },
        detail,
      ),
    ).toBe(false);
    const entry = start.content[0].props.items[0];
    entry.props.items.push(entry.props.items[0]);
    expect(puckHierarchyValid(start, detail)).toBe(false);
  });
});

describe("Studio routes", () => {
  it("returns to the originating project route and normalizes unsafe destinations to the Studio index", () => {
    const article = "/p/project/inventory/articles/example?tab=master";
    const editor = studioViewHref("project", articleStudioView.key, article);
    expect(editor).toContain("/p/project/studio/inventory.article.general?");
    expect(studioReturnHref("project", article)).toBe(article);
    const processSettings = "/manage/p/project/modules/sales/process-profiles";
    expect(studioReturnHref("project", processSettings)).toBe(processSettings);
    for (const unsafe of [
      "/p/other/inventory",
      "/manage/p/other/modules/sales/process-profiles",
      "/manage/p/project/modules/sales/process-profiles/%2e%2e",
      "/manage/system/studio",
      "https://example.test/p/project/inventory",
      "//example.test/p/project/inventory",
      "/p/project/%2e%2e/other",
      "/p/project/studio/inventory.article.general",
    ]) {
      expect(studioReturnHref("project", unsafe)).toBe("/p/project/studio");
    }
  });
});
