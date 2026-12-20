import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PreviewCounts, PreviewRows } from "./preview-table";
import { autoMapping, type Dataset, type Preview } from "./transfer-types";

const dataset: Dataset = {
  key: "stockCorrections",
  label: "Stock corrections",
  fields: [
    {
      key: "sku",
      label: { en: "Article reference", de: "Artikelnummer" },
      required: true,
    },
    { key: "quantity", label: { en: "Target quantity", de: "Zielbestand" } },
  ],
  canImport: true,
  canExport: false,
};
const L = (de: string, _en: string) => de;

describe("ERP CSV preview", () => {
  it("suggests stable or localized field names and leaves ambiguous columns unmapped", () => {
    expect(
      autoMapping([" SKU ", "Artikelnummer", "Zielbestand"], dataset.fields),
    ).toEqual({ quantity: "Zielbestand" });
    expect(autoMapping(["Article reference", "TGT"], dataset.fields)).toEqual({
      sku: "Article reference",
    });
  });

  it("shows a proposed movement, its value change, and the field of a blocking issue", () => {
    const preview: Preview = {
      previewId: null,
      counts: { new: 0, update: 0, unchanged: 0, book: 1, error: 1 },
      rows: [
        {
          line: 2,
          key: "00017",
          status: "book",
          changes: [
            { field: "quantity", before: "12", after: "9" },
            { field: "movementQuantity", before: null, after: "-3" },
          ],
          issues: [],
        },
        {
          line: 3,
          key: "00018",
          status: "error",
          changes: [],
          issues: [{ field: "sku", message: "Artikel fehlt" }],
        },
      ],
    };
    const html = renderToStaticMarkup(
      <>
        <PreviewCounts counts={preview.counts} L={L} />
        <PreviewRows dataset={dataset} locale="de" L={L} preview={preview} />
      </>,
    );
    for (const text of [
      "Buchen · 1",
      "Fehler · 1",
      "00017",
      "12",
      "9",
      "-3",
      "Istbestand / Zielbestand",
      "Buchungsmenge",
      "Artikelnummer",
      "Artikel fehlt",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="wird zu"');
    expect(html).toContain('scope="row">3');
  });
});
