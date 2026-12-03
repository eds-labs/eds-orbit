import { describe, expect, it } from "vitest";
import { readSupplierXml } from "../src/modules/purchasing/supplier-import-xml.ts";

function read(document: string | Buffer) {
  const bytes = typeof document === "string" ? Buffer.from(document) : document;
  return readSupplierXml({ base64: bytes.toString("base64") });
}

function document(content: string) {
  return `<supplierData>${content}</supplierData>`;
}

describe("bounded supplier XML import format", () => {
  it("preserves exact identifiers, Unicode, decimal text and first-seen headers", () => {
    const source =
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n' +
      document(`
        <row>
          <sku>SKU-Ä &amp; B</sku>
          <gtin>00012345600012</gtin>
          <price>12,500000</price>
        </row>
        <row>
          <price>0.000001</price>
          <SKU>case-sensitive</SKU>
          <sku>SKU-B</sku>
          <currency>EUR</currency>
          <unit />
        </row>
      `);

    expect(read(source)).toEqual({
      columns: ["sku", "gtin", "price", "SKU", "currency", "unit"],
      data: [
        ["SKU-Ä & B", "00012345600012", "12,500000", "", "", ""],
        ["SKU-B", "", "0.000001", "case-sensitive", "EUR", ""],
      ],
    });
  });

  it("decodes the five predefined escapes exactly once and normalizes newlines", () => {
    const source = document(
      "<row><sku>&lt;&gt;&quot;&apos;&amp;lt;\r\nnew\rline</sku ></row >",
    );
    expect(read(source).data).toEqual([["<>\"'&lt;\nnew\nline"]]);
  });

  it.each([
    ["doctype", "<!DOCTYPE supplierData><supplierData/>"],
    ["processing instruction", "<?local-test ignored?><supplierData/>"],
    [
      "unsupported encoding",
      "<?xml version='1.0' encoding='UTF-16'?><supplierData/>",
    ],
    [
      "XML declaration after whitespace",
      " <?xml version='1.0'?><supplierData/>",
    ],
    ["namespace declaration", '<supplierData xmlns="urn:synthetic:test"/>'],
    ["root with wrong case", "<SupplierData/>"],
    ["attribute", document('<row><sku label="synthetic">A</sku></row>')],
    ["nested element", document("<row><sku><part>A</part></sku></row>")],
    ["comment", document("<!-- synthetic -->")],
    ["CDATA", document("<row><sku><![CDATA[A]]></sku></row>")],
    ["CDATA terminator in plain text", document("<row><sku>A]]></sku></row>")],
    ["custom entity", document("<row><sku>&supplier;</sku></row>")],
    ["numeric reference", document("<row><sku>&#65;</sku></row>")],
    ["bare ampersand", document("<row><sku>A & B</sku></row>")],
    ["mismatched fields", document("<row><sku>A</SKU></row>")],
    ["text outside a field", document("<row>synthetic<sku>A</sku></row>")],
    ["two roots", document("<row><sku>A</sku></row>") + "<supplierData/>"],
    ["trailing text", document("<row><sku>A</sku></row>") + "synthetic"],
    ["invalid XML character", document("<row><sku>A\u0000B</sku></row>")],
  ])("rejects %s with a content-free error", (_name, source) => {
    expect(() => read(source)).toThrow(
      expect.objectContaining({
        code: "SUPPLIER_XML_INVALID",
        message: "SUPPLIER_XML_INVALID",
        status: 422,
      }),
    );
  });

  it("rejects invalid UTF-8 bytes and invalid base64", () => {
    const source = Buffer.concat([
      Buffer.from("<supplierData><row><sku>"),
      Buffer.from([0xc3, 0x28]),
      Buffer.from("</sku></row></supplierData>"),
    ]);
    const expected = expect.objectContaining({ code: "SUPPLIER_XML_INVALID" });
    expect(() => read(source)).toThrow(expected);
    expect(() => readSupplierXml({ base64: "c2~t1" })).toThrow(expected);
  });

  it("requires a row and unique field names within each row", () => {
    expect(() => read("<supplierData />")).toThrow(
      expect.objectContaining({ code: "SUPPLIER_XML_EMPTY" }),
    );
    for (const row of ["<row/>", "<row><sku>A</sku><sku>B</sku></row>"]) {
      expect(() => read(document(row))).toThrow(
        expect.objectContaining({ code: "SUPPLIER_XML_HEADER_INVALID" }),
      );
    }
  });

  it("bounds the decoded byte size, rows, union of fields and each record", () => {
    const row = "<row><sku>A</sku></row>";
    const atRowLimit = document(row.repeat(250));
    expect(read(atRowLimit).data).toHaveLength(250);
    expect(() => read(document(row.repeat(251)))).toThrow(
      expect.objectContaining({ code: "SUPPLIER_XML_TOO_MANY_ROWS" }),
    );
    const fields = Array.from({ length: 51 }, (_, index) => `<c${index}/>`);
    expect(() =>
      read(
        document(
          `<row>${fields.slice(0, 50).join("")}</row><row>${fields[50]}</row>`,
        ),
      ),
    ).toThrow(expect.objectContaining({ code: "SUPPLIER_XML_HEADER_INVALID" }));
    expect(() =>
      read(document(`<row><sku>${"a".repeat(4096)}</sku><gtin>0</gtin></row>`)),
    ).toThrow(expect.objectContaining({ code: "SUPPLIER_XML_INVALID" }));
    expect(() => read(atRowLimit.padEnd(128 * 1024 + 1, " "))).toThrow(
      expect.objectContaining({ code: "SUPPLIER_XML_TOO_LARGE", status: 413 }),
    );
  });
});
