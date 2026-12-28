import { parse } from "csv-parse/sync";
import { z } from "zod";
import { DomainError } from "../../shared.ts";
import { datasets, type Field, type TransferRow } from "./types.ts";

export const MAX_CSV_BYTES = 512 * 1024;
export const MAX_IMPORT_ROWS = 500;
export const MAX_EXPORT_ROWS = 5000;
export const MAX_COLUMNS = 100;
export const datasetSchema = z.enum(
  Object.keys(datasets) as [
    keyof typeof datasets,
    ...(keyof typeof datasets)[],
  ],
);
export const delimiterSchema = z.enum([";", ",", "tab"]);
export type Delimiter = z.infer<typeof delimiterSchema>;
const separator = (delimiter: Delimiter) =>
  delimiter === "tab" ? "\t" : delimiter;
export const csvInput = z.string().min(1).max(MAX_CSV_BYTES);
export const mappingSchema = z
  .record(z.string().min(1).max(100), z.string().min(1).max(500))
  .refine((value) => Object.keys(value).length <= MAX_COLUMNS);
export const sourceSystemSchema = z.string().trim().min(1).max(100).optional();

type CsvRecord = { record: string[]; info: { bytes: number } };
function readCsv(csv: string, delimiter: Delimiter): CsvRecord[] {
  try {
    return parse(csv, {
      bom: true,
      delimiter: separator(delimiter),
      skip_empty_lines: true,
      info: true,
      max_record_size: 128 * 1024,
      to: MAX_IMPORT_ROWS + 2,
    }) as unknown as CsvRecord[];
  } catch {
    throw new DomainError("ERP_CSV_INVALID_FORMAT", 422);
  }
}
function detectDelimiter(csv: string): Delimiter {
  let best: Delimiter = ";";
  let width = 0;
  for (const delimiter of [";", ",", "tab"] as const) {
    try {
      const current = readCsv(csv, delimiter)[0]?.record.length ?? 0;
      if (current > width) {
        best = delimiter;
        width = current;
      }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
  return best;
}
export function parseCsv(csv: string, selected?: Delimiter) {
  if (Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES)
    throw new DomainError("ERP_CSV_TOO_LARGE", 413);
  if (csv.includes("\0")) throw new DomainError("ERP_CSV_INVALID_FORMAT", 422);
  const delimiter = selected ?? detectDelimiter(csv);
  const [header, ...records] = readCsv(csv, delimiter);
  const headers = header?.record.map((value) => value.trim()) ?? [];
  if (
    !headers.length ||
    headers.length > MAX_COLUMNS ||
    headers.some((value) => !value || value.length > 500) ||
    new Set(headers).size !== headers.length
  )
    throw new DomainError("ERP_CSV_INVALID_HEADER", 422);
  if (records.length > MAX_IMPORT_ROWS)
    throw new DomainError("ERP_CSV_TOO_MANY_ROWS", 422);
  // Parser line counters may count embedded CRLF twice. Walk consumed
  // byte ranges once to report the physical start line even with skipped blanks.
  const source = Buffer.from(csv, "utf8");
  const countBreaks = (text: string) => text.match(/\r\n|\r|\n/g)?.length ?? 0;
  let offset = header!.info.bytes;
  let line = 1 + countBreaks(source.subarray(0, offset).toString("utf8"));
  return {
    delimiter,
    headers,
    records: records.map(({ record, info }) => {
      const consumed = source.subarray(offset, info.bytes).toString("utf8");
      const blanks = consumed.match(/^(?:\r\n|\r|\n)*/)?.[0] ?? "";
      const start = line + countBreaks(blanks);
      line += countBreaks(consumed);
      offset = info.bytes;
      return { values: record, line: start };
    }),
  };
}
export function mapRecords(
  csv: ReturnType<typeof parseCsv>,
  fields: readonly Field[],
  mapping: Record<string, string>,
  clearEmpty: boolean,
  spreadsheetEscaped = false,
) {
  const sources = csv.headers;
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const columns = Object.entries(mapping).map(([field, header]) => {
    const index = sources.indexOf(header);
    if (!byKey.has(field) || index < 0)
      throw new DomainError("ERP_CSV_INVALID_MAPPING", 422);
    return { field, index };
  });
  if (
    !columns.length ||
    fields.some(({ key, required }) => required && !Object.hasOwn(mapping, key))
  )
    throw new DomainError("ERP_CSV_INVALID_MAPPING", 422);
  return csv.records.map(({ values, line }) => {
    const row: TransferRow = Object.fromEntries(
      columns.flatMap(({ field, index }) => {
        const value = values[index]!;
        if (!value.trim() && (!clearEmpty || byKey.get(field)?.identity))
          return [];
        return [
          [
            field,
            value.trim()
              ? spreadsheetEscaped
                ? restoreSpreadsheetText(value)
                : value
              : "",
          ],
        ];
      }),
    );
    return { row, line };
  });
}
const formula = /^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@＝＋－＠])/u;
function escapedForSpreadsheet(value: string) {
  // Doubling literal leading apostrophes makes the safety prefix reversible.
  return formula.test(value) || value.startsWith("'") ? `'${value}` : value;
}
function restoreSpreadsheetText(value: string) {
  return value.startsWith("'") &&
    (formula.test(value.slice(1)) || value[1] === "'")
    ? value.slice(1)
    : value;
}
export function encodeCsv(
  headers: readonly string[],
  rows: readonly TransferRow[],
  delimiter: Delimiter = ";",
) {
  const quote = (value: string) =>
    `"${escapedForSpreadsheet(value).replaceAll('"', '""')}"`;
  const line = (values: readonly string[]) =>
    values.map(quote).join(separator(delimiter));
  return (
    "\uFEFF" +
    [
      line(headers),
      ...rows.map((row) => line(headers.map((field) => row[field] ?? ""))),
    ].join("\r\n") +
    "\r\n"
  );
}
