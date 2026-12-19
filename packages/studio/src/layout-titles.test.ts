import { describe, expect, it } from "vitest";
import { partnerContactStudioView } from "./crm.ts";
import {
  partnerDetailStandardLayout,
  partnerDetailStudioView,
} from "./crm-partner.ts";
import {
  fullArticleStandardLayout,
  fullArticleStudioView,
} from "./inventory-full.ts";
import {
  studioComponents,
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
} from "./layout.ts";
import { studioPlacementTitle } from "./layout-titles.ts";
import {
  salesOrderDraftStandardLayout,
  salesOrderDetailStudioView,
} from "./sales-order-record.ts";
import {
  supplierDetailStudioView,
  supplierStandardLayout,
} from "./purchasing-supplier.ts";
import {
  logisticsReturnDetailStandardLayout,
  logisticsReturnDetailStudioView,
} from "./logistics-returns.ts";

function titledNodes(layout: StudioLayout) {
  return [...walkStudioNodes(layout.nodes)].flatMap(({ node }) =>
    "title" in node && node.title ? [node] : [],
  );
}

describe("Orbit Studio title localization", () => {
  it.each([
    [fullArticleStudioView.key, fullArticleStandardLayout],
    [partnerDetailStudioView.key, partnerDetailStandardLayout],
    [salesOrderDetailStudioView.key, salesOrderDraftStandardLayout],
    [
      supplierDetailStudioView.key,
      (locale: "de" | "en") => supplierStandardLayout(locale, "detail"),
    ],
    [logisticsReturnDetailStudioView.key, logisticsReturnDetailStandardLayout],
  ] as const)(
    "resolves saved German and English defaults in %s without editing the layout",
    (view, standard) => {
      const english = standard("en");
      const german = standard("de");
      const before = structuredClone(english);
      const englishNodes = titledNodes(english);
      const germanNodes = new Map(
        titledNodes(german).map((node) => [node.id, node]),
      );
      expect(englishNodes.length).toBeGreaterThan(0);
      for (const original of englishNodes) {
        const translated = germanNodes.get(original.id)!;
        expect(studioPlacementTitle(view, original, "de")).toBe(
          translated.title,
        );
        expect(studioPlacementTitle(view, translated, "en")).toBe(
          original.title,
        );
      }
      expect(english).toEqual(before);
    },
  );

  it("preserves custom captions, even when explicitly fixed to a standard title", () => {
    const node = {
      kind: "navItem",
      id: "crm-contact-profile",
      title: "Contact profile",
    } as const;
    expect(studioPlacementTitle(partnerContactStudioView.key, node, "de")).toBe(
      "Kontaktprofil",
    );
    expect(
      studioPlacementTitle(
        partnerContactStudioView.key,
        { ...node, titleSource: "custom" },
        "de",
      ),
    ).toBe("Contact profile");
    expect(
      studioPlacementTitle(
        partnerContactStudioView.key,
        { ...node, title: "CRM UK" },
        "de",
      ),
    ).toBe("CRM UK");
    expect(studioPlacementTitle("sales.customer.detail", node, "de")).toBe(
      "Contact profile",
    );
    expect(
      studioPlacementTitle(
        partnerContactStudioView.key,
        { ...node, id: "custom-contact" },
        "de",
      ),
    ).toBe("Contact profile");
  });

  it("accepts explicit titles in persisted publishable layouts", () => {
    const layout = fullArticleStandardLayout("en");
    const master = titledNodes(layout).find(({ id }) => id === "master");
    if (!master) throw new Error("Missing master data");
    master.titleSource = "custom";
    const saved = validateStudioLayout(
      fullArticleStudioView,
      layout,
      "publish",
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const restored = titledNodes(saved.layout).find(
      ({ id }) => id === "master",
    )!;
    expect(
      studioPlacementTitle(fullArticleStudioView.key, restored, "de"),
    ).toBe("Master data");
  });

  it("recognizes the editor's saved component title only for a generated placement and a known caption", () => {
    const label = studioComponents.find(
      ({ kind }) => kind === "navGroup",
    )!.label;
    const node = {
      kind: "navGroup",
      id: "layout-navGroup-8c04685a-61a7-4af2-8d90-e30492b697c1",
      title: label.en,
    } as const;
    expect(studioPlacementTitle(undefined, node, "de")).toBe(label.de);
    expect(
      studioPlacementTitle(undefined, { ...node, titleSource: "custom" }, "de"),
    ).toBe(label.en);
    expect(
      studioPlacementTitle(
        undefined,
        { ...node, id: "legacy-custom-group" },
        "de",
      ),
    ).toBe(label.en);
  });

  it("resolves new structural defaults and older generated price, form and tab sections", () => {
    expect(
      studioPlacementTitle(
        undefined,
        { kind: "group", id: "new", title: "Group", titleSource: "component" },
        "de",
      ),
    ).toBe("Gruppe");
    expect(
      studioPlacementTitle(
        undefined,
        { kind: "tab", id: "tab-1", title: "Übersicht" },
        "en",
      ),
    ).toBe("Overview");
    expect(
      studioPlacementTitle(
        fullArticleStudioView.key,
        { kind: "collapse", id: "pricing-purchase-2", title: "Einkaufspreise" },
        "en",
      ),
    ).toBe("Purchase prices");
    expect(
      studioPlacementTitle(
        fullArticleStudioView.key,
        {
          kind: "section",
          id: "pricing-group-1",
          title: "Prices and calculation",
        },
        "de",
      ),
    ).toBe("Preise & Kalkulation");
    const legacySales = {
      kind: "navItem",
      id: "pricing-sales",
      title: "Verkaufspreislisten und Staffeln",
    } as const;
    expect(
      studioPlacementTitle(fullArticleStudioView.key, legacySales, "en"),
    ).toBe("Sales prices & tiers");
    expect(
      studioPlacementTitle(
        fullArticleStudioView.key,
        { ...legacySales, titleSource: "custom" },
        "en",
      ),
    ).toBe(legacySales.title);
  });
});
