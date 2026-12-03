import {
  supplierCsvByteLimit,
  supplierCsvRowLimit,
} from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import { DomainError } from "../../shared.ts";

const MAX_COLUMNS = 50;
const MAX_RECORD_SIZE = 4096;
const MAX_BASE64_LENGTH = 4 * Math.ceil(supplierCsvByteLimit / 3);
const invalidCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u;
const xmlDeclaration =
  /^<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(?:"1\.0"|'1\.0')(?:[ \t\n]+encoding[ \t\n]*=[ \t\n]*(?:"[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8'))?[ \t\n]*\?>/u;
const predefinedEntities = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
]);

function invalidXml(): never {
  throw new DomainError("SUPPLIER_XML_INVALID", 422);
}

function decodeSupplierXml(base64: string): string {
  if (base64.length > MAX_BASE64_LENGTH)
    throw new DomainError("SUPPLIER_XML_TOO_LARGE", 413);
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > supplierCsvByteLimit)
    throw new DomainError("SUPPLIER_XML_TOO_LARGE", 413);
  if (bytes.toString("base64") !== base64) invalidXml();
  let document: string;
  try {
    document = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    invalidXml();
  }
  if (invalidCharacters.test(document)) invalidXml();
  return document.replace(/\r\n?/gu, "\n");
}

function decodeField(value: string) {
  if (value.includes("]]>")) invalidXml();
  return value.replace(
    /&(?:amp;|lt;|gt;|quot;|apos;)?/gu,
    (reference) => predefinedEntities.get(reference) ?? invalidXml(),
  );
}

/**
 * Read the bounded supplierData/row/field XML profile as the shared import table.
 * Only flat character data, five predefined escapes and an optional UTF-8
 * declaration are recognized. There is no general XML parser or I/O resolver.
 */
export function readSupplierXml(input: { base64: string }) {
  const document = decodeSupplierXml(input.base64);
  const whitespace = /[ \t\n]*/uy;
  const openingTag = /<([A-Za-z_][A-Za-z0-9_.-]{0,127})[ \t\n]*(\/?)>/uy;
  const closingTag = /<\/([A-Za-z_][A-Za-z0-9_.-]{0,127})[ \t\n]*>/uy;
  let offset = xmlDeclaration.exec(document)?.[0].length ?? 0;

  function take(pattern: RegExp) {
    pattern.lastIndex = offset;
    const token = pattern.exec(document);
    if (token) offset = pattern.lastIndex;
    return token;
  }

  function close(name: string) {
    closingTag.lastIndex = offset;
    const token = closingTag.exec(document);
    if (token?.[1] !== name) return false;
    offset = closingTag.lastIndex;
    return true;
  }

  take(whitespace);
  const root = take(openingTag);
  if (root?.[1] !== "supplierData") invalidXml();

  const rows: Array<Map<string, string>> = [];
  const headers = new Set<string>();
  take(whitespace);
  while (root[2] !== "/" && !close("supplierData")) {
    const row = take(openingTag);
    if (row?.[1] !== "row") invalidXml();
    if (rows.length === supplierCsvRowLimit)
      throw new DomainError("SUPPLIER_XML_TOO_MANY_ROWS", 422);
    const fields = new Map<string, string>();
    let recordSize = 0;
    take(whitespace);
    while (row[2] !== "/" && !close("row")) {
      const [, name, selfClosing] = take(openingTag) ?? [];
      if (!name) invalidXml();
      headers.add(name);
      if (headers.size > MAX_COLUMNS || fields.has(name))
        throw new DomainError("SUPPLIER_XML_HEADER_INVALID", 422);

      let value = "";
      if (selfClosing !== "/") {
        const end = document.indexOf("<", offset);
        if (end < 0) invalidXml();
        recordSize += end - offset;
        if (recordSize > MAX_RECORD_SIZE) invalidXml();
        value = decodeField(document.slice(offset, end));
        offset = end;
        if (!close(name)) invalidXml();
      }
      fields.set(name, value);
      take(whitespace);
    }
    if (!fields.size)
      throw new DomainError("SUPPLIER_XML_HEADER_INVALID", 422);
    rows.push(fields);
    take(whitespace);
  }

  take(whitespace);
  if (offset !== document.length) invalidXml();
  if (!rows.length) throw new DomainError("SUPPLIER_XML_EMPTY", 422);

  const columns = [...headers];
  const data = rows.map((row) => columns.map((name) => row.get(name) ?? ""));
  return { columns, data };
}
