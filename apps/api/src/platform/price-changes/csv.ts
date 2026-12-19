import { DomainError } from "../shared.ts";
import { priceChangeLimit } from "../../../../../packages/schemas/src/price-changes.ts";

export const priceCsvMaxBytes = 262_144;
const formula = (text: string) => /^[\s\uFEFF]*[=+@-]|^[\t\n\r]/u.test(text);

export function writePriceCsv(rows: readonly (readonly string[])[]) {
  const csv = rows.map((row) => row.map((field) => {
    const value = formula(field) || field.startsWith("'") ? "'" + field : field;
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
  if (Buffer.byteLength(csv) > priceCsvMaxBytes) throw new DomainError("PRICE_CSV_LIMIT", 422);
  return csv;
}

export function readPriceCsv(document: string) {
  if (Buffer.byteLength(document) > priceCsvMaxBytes || document.includes("\0"))
    throw new DomainError("PRICE_CSV_LIMIT", 422);
  const input = document.replace(/^\uFEFF/u, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let state: "start" | "quoted" | "closed" | "plain" = "start";
  function cell() {
    row.push(value);
    if (row.length > 64) throw new DomainError("PRICE_CSV_LIMIT", 422);
    value = "";
    state = "start";
  }
  function line() {
    cell();
    rows.push(row);
    if (rows.length > priceChangeLimit + 1) throw new DomainError("PRICE_CSV_LIMIT", 422);
    row = [];
  }
  const invalid = () => new DomainError("PRICE_CSV_INVALID_QUOTING", 422);
  for (let index = 0; index < input.length; index++) {
    const char = input[index]!;
    if (state === "quoted") {
      if (char !== '"') value += char;
      else if (input[index + 1] === '"') { value += '"'; index++; }
      else state = "closed";
    } else if (char === ",") {
      cell();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && input[++index] !== "\n") throw invalid();
      line();
    } else if (char === '"' && state === "start") {
      state = "quoted";
    } else {
      if (char === '"' || state === "closed") throw invalid();
      state = "plain";
      value += char;
    }
  }
  if (state === "quoted") throw invalid();
  if (state !== "start" || row.length) line();
  return rows;
}

export function restorePriceCsvCell(text: string) {
  if (formula(text)) throw new DomainError("PRICE_CSV_FORMULA_TEXT", 422);
  const remainder = text.slice(1);
  return text.startsWith("'") && (formula(remainder) || remainder.startsWith("'")) ? remainder : text;
}
