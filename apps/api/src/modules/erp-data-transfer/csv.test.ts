import { describe, expect, it } from "vitest";
import { encodeCsv, mapRecords, parseCsv } from "./csv.ts";
import type { Field } from "./types.ts";

const fields: Field[] = [
  { key: "sku", label: "SKU", required: true, identity: true },
  { key: "name", label: "Name" },
];
const mapping = { sku: "Artikelnummer", name: "Bezeichnung" };

describe("ERP CSV", () => {
  it("detects the delimiter and keeps empty, quoted and multiline fields distinct", () => {
    const input = parseCsv(
      '\uFEFFArtikelnummer;Bezeichnung\r\n001;"Müller; ""GmbH"""\r\n002;"Zwei\r\nZeilen"\r\n003;\r\n',
    );
    expect(input.delimiter).toBe(";");
    expect(mapRecords(input, fields, mapping, false)).toEqual([
      { line: 2, row: { sku: "001", name: 'Müller; "GmbH"' } },
      { line: 3, row: { sku: "002", name: "Zwei\r\nZeilen" } },
      { line: 5, row: { sku: "003" } },
    ]);
    expect(mapRecords(input, fields, mapping, true)[2]?.row).toEqual({
      sku: "003",
      name: "",
    });
  });

  it("rejects ambiguous headers, malformed rows, invalid destinations and excessive input", () => {
    expect(() => parseCsv("A;A\n1;2", ";")).toThrow("ERP_CSV_INVALID_HEADER");
    expect(() => parseCsv('A;B\n"1;2', ";")).toThrow("ERP_CSV_INVALID_FORMAT");
    const parsed = parseCsv("A;B\n1;2", ";");
    expect(() =>
      mapRecords(parsed, fields, { sku: "A", unknown: "B" }, false),
    ).toThrow("ERP_CSV_INVALID_MAPPING");
    expect(() => parseCsv("A\n" + "1\n".repeat(501), ";")).toThrow(
      "ERP_CSV_TOO_MANY_ROWS",
    );
  });

  it("protects export text from formula interpretation with explicit lossless Orbit reimport", () => {
    const rows = [
      { sku: "001", name: "  =1+1" },
      { sku: "002", name: "'@literal" },
      { sku: "003", name: "-5" },
      { sku: "004", name: "＝1+1" },
      { sku: "005", name: "\tStart" },
    ];
    const csv = encodeCsv(["sku", "name"], rows);
    expect(csv).toContain('"\'  =1+1"');
    expect(csv).toContain("\"''@literal\"");
    expect(csv).toContain('"\'＝1+1"');
    expect(csv).toContain('"\'\tStart"');
    const decoded = mapRecords(
      parseCsv(csv),
      fields,
      { sku: "sku", name: "name" },
      false,
      true,
    );
    expect(decoded.map(({ row }) => row)).toEqual(rows);
    expect(
      mapRecords(parseCsv(csv), fields, { sku: "sku", name: "name" }, false)[0]
        ?.row.name,
    ).toBe("'  =1+1");
  });
});
