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
    const page = await document.getPage(1);
    const content = await page.getTextContent({ disableNormalization: true });
    return {
      pages: document.numPages,
      text: content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join("\n"),
    };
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
