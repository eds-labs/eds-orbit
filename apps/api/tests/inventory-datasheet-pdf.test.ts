import { describe, expect, it } from "vitest";
import type * as PdfJs from "pdfjs-dist";
import type { DatasheetSnapshot } from "../src/modules/inventory/datasheet-schemas.ts";
import { renderDatasheet } from "../src/modules/inventory/datasheet-template.ts";

const base: DatasheetSnapshot = {
  articleId: "54ddd02f-fee1-4fdb-b967-410a369b6001",
  articleVersion: 5,
  companyName: "Orbit",
  companyLogo: null,
  createdBy: "synthetic-owner",
  documentVersion: 2,
  generatedAt: "2026-12-02T18:00:00.000Z",
  language: "en",
  templateLanguage: "en",
  template: "standard-v1",
  mainImage: null,
  product: {
    name: "Connector",
    sku: "D-100",
    unit: "piece",
    manufacturer: null,
    brand: null,
    manufacturerPartNumber: null,
    gtin: null,
    shortDescription: null,
    technicalDescription: null,
  },
  groups: [],
  documents: [],
};

async function readOriginalGlyphs(pdf: Buffer) {
  // PDF.js normally normalizes the micro sign to Greek mu for search. The
  // synthetic output should retain its actual Unicode mapping in the file.
  const legacyPdfJs = "pdfjs-dist/legacy/build/pdf.mjs";
  const { getDocument } = (await import(legacyPdfJs)) as typeof PdfJs;
  const task = getDocument({
    data: Uint8Array.from(pdf),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    const pages = [];
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const content = await page.getTextContent({ disableNormalization: true });
      pages.push(
        content.items.map((item) => ("str" in item ? item.str : "")).join("\n"),
      );
    }
    return { pages: document.numPages, text: pages.join("\n") };
  } finally {
    await task.destroy();
  }
}

describe("embedded Unicode data sheet template", () => {
  it.each([
    ["en", "Connector – ±3 °C", "Technical data sheet"],
    ["de", "Äußerer Durchmesser, 36 µm", "Technisches Datenblatt"],
    ["fr", "Pièce de serrage – œuvre témoin", "Fiche technique"],
    ["pl", "Łącznik żółty — zakres ±3 °C", "Karta danych technicznych"],
    ["el", "Σύνδεσμος δοκιμής", "Φύλλο τεχνικών δεδομένων"],
    ["ru", "Соединитель № 17", "Техническое описание"],
  ])(
    "retains the selected %s values and translated template labels",
    async (language, name, heading) => {
      const pdf = await renderDatasheet({
        ...base,
        language,
        templateLanguage: language,
        product: { ...base.product, name },
      });
      expect(pdf.toString("latin1")).toContain("/FontFile2");
      const extracted = await readOriginalGlyphs(pdf);
      expect(extracted.text).toContain(name);
      expect(extracted.text).toContain(heading);
      expect(extracted.pages).toBe(1);
    },
  );

  it("renders exact-language warning revisions separately for a set and its components", async () => {
    const componentId = "54ddd02f-fee1-4fdb-b967-410a369b6002";
    const versionId = "54ddd02f-fee1-4fdb-b967-410a369b6003";
    const set = {
      identity: {
        articleId: base.articleId,
        name: "Kit de contrôle",
        sku: "D-100",
        gtin: null,
        mpn: null,
        articleType: "set",
        model: "Témoins de réglage",
        variant: null,
        image: null,
      },
      manufacturer: null,
      responsible: null,
      ce: { state: "unknown", marking: null } as const,
      warningApplicability: "applicable" as const,
      warnings: [
        {
          revisionId: versionId,
          revision: 3,
          language: "fr",
          text: "Débrancher avant d’ouvrir.",
        },
        {
          revisionId: componentId,
          revision: 1,
          language: "de",
          text: "Nur Deutsch.",
        },
      ],
      declarations: [
        {
          id: versionId,
          fileVersionId: versionId,
          reference: "NOTICE-042",
          title: "Exemplaire signé",
          versionLabel: "2026/03",
          releaseId: null,
        },
      ],
    };
    const snapshot: DatasheetSnapshot = {
      ...base,
      language: "fr",
      templateLanguage: "fr",
      safety: {
        mode: "preview",
        assessment: {
          articleId: base.articleId,
          market: "FR",
          language: "fr",
          channel: "datasheet",
          profile: null,
          status: "not_checked",
          evaluatedAt: base.generatedAt,
          revision: "a".repeat(64),
          issues: [],
          product: set,
          items: [
            {
              ...set,
              identity: {
                ...set.identity,
                articleId: componentId,
                sku: "C-020",
                name: "Joint renforcé",
              },
              ce: { state: "applicable", marking: "CE" },
              warnings: [
                {
                  revisionId: componentId,
                  revision: 2,
                  language: "fr",
                  text: "Porter des gants.",
                },
              ],
              declarations: [],
            },
          ],
          set: {
            versionId,
            version: 5,
            orderLineId: null,
            componentIds: [componentId],
          },
          sourceRevisions: [],
          history: "current_article",
        },
      },
    };
    const pdf = await renderDatasheet(snapshot);
    const extracted = await readOriginalGlyphs(pdf);
    expect(extracted.text).toContain("Brouillon interne");
    expect(extracted.text).toContain("Non vérifié");
    expect(extracted.text).toContain("Nomenclature");
    expect(extracted.text).toContain("Indéterminée");
    expect(extracted.text).toContain("Débrancher avant d’ouvrir.");
    expect(extracted.text).toContain("Composant C-020");
    expect(extracted.text).toContain("Porter des gants.");
    expect(extracted.text).toContain("NOTICE-042");
    expect(extracted.text).toContain("Version 2026/03");
    expect(extracted.text).toContain("Justificatif interne");
    expect(extracted.text).not.toContain("Nur Deutsch.");
    set.warnings[0]!.text = "Débrancher avant d’ouvrir 🧪";
    await expect(renderDatasheet(snapshot)).rejects.toMatchObject({
      code: "DATASHEET_GLYPH_UNSUPPORTED",
    });
  });

  it("fails closed for missing glyphs, bidi controls and unverified scripts", async () => {
    await expect(
      renderDatasheet({
        ...base,
        product: { ...base.product, name: "Connector 🧪" },
      }),
    ).rejects.toMatchObject({ code: "DATASHEET_GLYPH_UNSUPPORTED" });
    await expect(
      renderDatasheet({
        ...base,
        product: { ...base.product, name: "Connector\u202e" },
      }),
    ).rejects.toMatchObject({ code: "DATASHEET_GLYPH_UNSUPPORTED" });
    await expect(
      renderDatasheet({ ...base, language: "ar" }),
    ).rejects.toMatchObject({ code: "DATASHEET_LANGUAGE_UNSUPPORTED" });
  });
});
