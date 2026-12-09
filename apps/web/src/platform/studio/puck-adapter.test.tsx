import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Render } from "@puckeditor/core";
import {
  studioComponents,
  type StudioLayout,
} from "../../../../../packages/studio/src/layout";
import { articleStudioView } from "../../../../../packages/studio/src/inventory";
import { fromPuckData, studioPuckConfig, toPuckData } from "./puck-adapter";
import { studioReturnHref, studioViewHref } from "./paths";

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

describe("Studio routes", () => {
  it("returns to the originating project route and normalizes unsafe destinations to the Studio index", () => {
    const article = "/p/project/inventory/articles/example?tab=master";
    const editor = studioViewHref("project", articleStudioView.key, article);
    expect(editor).toContain("/p/project/studio/inventory.article.general?");
    expect(studioReturnHref("project", article)).toBe(article);
    for (const unsafe of [
      "/p/other/inventory",
      "https://example.test/p/project/inventory",
      "//example.test/p/project/inventory",
      "/p/project/%2e%2e/other",
      "/p/project/studio/inventory.article.general",
    ]) {
      expect(studioReturnHref("project", unsafe)).toBe("/p/project/studio");
    }
  });
});
