import { describe, expect, it } from "vitest";
import { quickPartnerStudioView } from "./crm-quick.ts";
import { partnerContactStudioView } from "./crm.ts";
import {
  partnerDetailStandardLayout,
  partnerDetailStudioView,
  partnerQuickEditStandardLayout,
  partnerQuickEditStudioView,
  partnerStudioPanelId,
} from "./crm-partner.ts";
import {
  type StudioLayout,
  type StudioNode,
  validateStudioLayout,
} from "./layout.ts";
import {
  partnerChildStudioTables,
  partnerListTable,
} from "./table-references.ts";
import { validateStudioTableLayout } from "./table.ts";

function withoutNodes(
  layout: StudioLayout,
  predicate: (node: StudioNode) => boolean,
): StudioLayout {
  function omit(nodes: StudioNode[]): StudioNode[] {
    return nodes
      .filter((node) => !predicate(node))
      .map((node) =>
        "children" in node ? { ...node, children: omit(node.children) } : node,
      );
  }
  return { ...layout, nodes: omit(layout.nodes) };
}

describe("CRM partner Studio references", () => {
  it("keeps contact and read-only pilot revisions independent of the two editable layouts", () => {
    const references = [
      partnerContactStudioView,
      quickPartnerStudioView,
      partnerDetailStudioView,
      partnerQuickEditStudioView,
      { key: partnerListTable.viewKey },
    ];
    expect(new Set(references.map(({ key }) => key)).size).toBe(
      references.length,
    );
    expect(quickPartnerStudioView.modes).toEqual(["view"]);
    expect(
      validateStudioLayout(
        partnerContactStudioView,
        partnerContactStudioView.standardLayout,
      ).ok,
    ).toBe(true);
    expect(
      validateStudioLayout(
        quickPartnerStudioView,
        quickPartnerStudioView.standardLayout,
      ).ok,
    ).toBe(true);
  });

  it.each(["de", "en"] as const)(
    "validates the delivered %s layouts and the address and contact tables",
    (locale) => {
      expect(
        validateStudioLayout(
          partnerDetailStudioView,
          partnerDetailStandardLayout(locale),
        ),
      ).toMatchObject({ ok: true });
      expect(
        validateStudioLayout(
          partnerQuickEditStudioView,
          partnerQuickEditStandardLayout(locale),
        ),
      ).toMatchObject({ ok: true });
      for (const table of partnerChildStudioTables) {
        expect(
          validateStudioTableLayout(table, table.standardLayout),
        ).toMatchObject({ ok: true });
        expect(table.sorts).toEqual([]);
        expect(table.actions.every(({ protected: required }) => required)).toBe(
          true,
        );
      }
    },
  );

  it("rejects unpublished layouts that lose the identity name or inject a full-only component into quick edit", () => {
    const removed = withoutNodes(
      partnerQuickEditStandardLayout("en"),
      (node) => node.kind === "field" && node.fieldId === "erp.partner.name",
    );
    expect(validateStudioLayout(partnerQuickEditStudioView, removed).ok).toBe(
      false,
    );
    const injected = partnerQuickEditStandardLayout("en");
    const tabs = injected.nodes[0];
    if (tabs.kind !== "tabs") throw new Error("Missing quick tabs");
    const first = tabs.children[0];
    if (first.kind !== "tab") throw new Error("Missing identity tab");
    const content = first.children[0];
    if (content.kind !== "tabContent") throw new Error("Missing tab content");
    content.children.push({
      id: "finance-in-quick",
      kind: "registered",
      componentId: partnerStudioPanelId("finance"),
      span: 12,
    });
    expect(validateStudioLayout(partnerQuickEditStudioView, injected).ok).toBe(
      false,
    );
  });
});
