import { z } from "zod";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { supplierImportBatchIssue } from "../../../../../packages/schemas/src/supplier-import-batches";
import { supplierCsvRowLimit } from "../../../../../packages/schemas/src/supplier-import-preview";
import { label, purchasingError } from "./requests";

const rowIssueDetail = z.strictObject({
  rows: z
    .array(
      z.strictObject({
        row: z
          .int()
          .min(2)
          .max(supplierCsvRowLimit + 1),
        issue: supplierImportBatchIssue,
      }),
    )
    .max(supplierCsvRowLimit),
});

function configuredPriceMessage(locale: Locale) {
  return label(locale)(
    "Die Preisrevision hat Mengenregeln oder ein Gültigkeitsende. Pflege den Preis bei der Bezugsquelle.",
    "The price revision has quantity rules or an end date. Update it on the supplier source.",
  );
}

export function supplierImportRowIssue(issue: string, locale: Locale) {
  const L = label(locale);
  const messages: Record<string, string> = {
    CSV_COLUMN_COUNT_MISMATCH: L(
      "Die Spaltenzahl weicht von der Kopfzeile ab.",
      "The column count differs from the header.",
    ),
    SUPPLIER_IDENTIFIER_REQUIRED: L(
      "Lieferantenartikelnummer oder GTIN fehlt.",
      "Supplier SKU or GTIN is missing.",
    ),
    SUPPLIER_SKU_INVALID: L(
      "Ungültige Lieferantenartikelnummer.",
      "Invalid supplier SKU.",
    ),
    GTIN_INVALID: L("Ungültige GTIN.", "Invalid GTIN."),
    SOURCE_NOT_FOUND: L(
      "Diese Artikelnummer ist beim Lieferanten nicht hinterlegt.",
      "This SKU is not linked to the supplier.",
    ),
    SOURCE_INACTIVE: L(
      "Die Bezugsquelle ist inaktiv.",
      "The source is inactive.",
    ),
    ARTICLE_NOT_PURCHASABLE: L(
      "Der verknüpfte Artikel ist nicht für den Einkauf freigegeben.",
      "The linked article is not available for purchasing.",
    ),
    GTIN_NOT_LINKED: L(
      "Für diese GTIN gibt es keine Bezugsquelle des Lieferanten.",
      "No source for this supplier matches the GTIN.",
    ),
    GTIN_AMBIGUOUS: L(
      "Die GTIN passt zu mehreren Artikeln.",
      "The GTIN matches multiple articles.",
    ),
    SUPPLIER_IDENTIFIER_CONFLICT: L(
      "Artikelnummer und GTIN bezeichnen verschiedene Artikel.",
      "The supplier SKU and GTIN do not identify the same article.",
    ),
    DUPLICATE_SOURCE: L(
      "Die Bezugsquelle kommt in mehreren Zeilen vor.",
      "The source appears in multiple rows.",
    ),
    PRICE_FIELDS_INVALID: L(
      "Prüfe Preis, Währung, Einheit und Gültigkeitsdatum.",
      "Check the net price, currency, unit and effective date.",
    ),
    PRICE_CONDITIONS_UNSUPPORTED: configuredPriceMessage(locale),
    CURRENCY_UNSUPPORTED: L(
      "Die Währung wird nicht unterstützt.",
      "The currency is unsupported.",
    ),
    INVENTORY_UNIT_INCOMPATIBLE: L(
      "Die Einkaufseinheit ist für diesen Artikel nicht verfügbar.",
      "The purchasing unit is unavailable for this item.",
    ),
  };
  return (
    messages[issue] ??
    L(
      "Prüfe Preis, Währung, Einheit und Gültigkeitsdatum.",
      "Check the net price, currency, unit and effective date.",
    )
  );
}

export function supplierImportError(problem: unknown, locale: Locale) {
  const L = label(locale);
  const code = problem instanceof ApiError ? problem.code : "";
  const messages: Record<string, string> = {
    SUPPLIER_CSV_INVALID: L(
      "Die Datei ist keine gültige UTF-8-CSV-Datei.",
      "The file is not valid UTF-8 CSV.",
    ),
    SUPPLIER_CSV_EMPTY: L(
      "Die Datei enthält keine Datenzeilen.",
      "The file contains no data rows.",
    ),
    SUPPLIER_CSV_TOO_MANY_ROWS: L(
      "Die Datei enthält mehr als 250 Datenzeilen.",
      "The file contains more than 250 data rows.",
    ),
    SUPPLIER_CSV_HEADER_INVALID: L(
      "Prüfe die Namen und Anzahl der Spalten in der Kopfzeile.",
      "Check the names and count of header columns.",
    ),
    SUPPLIER_CSV_MAPPING_INVALID: L(
      "Die ausgewählten Spalten fehlen in der Kopfzeile oder sind doppelt zugeordnet.",
      "The chosen columns are missing or mapped twice.",
    ),
    SUPPLIER_XML_INVALID: L(
      "Die XML-Datei lässt sich nicht lesen. Prüfe UTF-8 und die vorgegebene Struktur.",
      "The XML file could not be read. Check UTF-8 and the required structure.",
    ),
    SUPPLIER_XML_TOO_LARGE: L(
      "Die XML-Datei ist größer als 128 KiB.",
      "The XML file exceeds 128 KiB.",
    ),
    SUPPLIER_XML_EMPTY: L(
      "Die XML-Datei enthält keine Datensätze.",
      "The XML file contains no records.",
    ),
    SUPPLIER_XML_TOO_MANY_ROWS: L(
      "Die XML-Datei enthält mehr als 250 Datensätze.",
      "The XML file contains more than 250 records.",
    ),
    SUPPLIER_XML_HEADER_INVALID: L(
      "Prüfe die Namen und Anzahl der XML-Elemente.",
      "Check the names and count of XML elements.",
    ),
    SUPPLIER_XML_MAPPING_INVALID: L(
      "Die ausgewählten XML-Elemente fehlen oder sind doppelt zugeordnet.",
      "The chosen XML elements are missing or mapped twice.",
    ),
    SUPPLIER_IMPORT_ROWS_INVALID: L(
      "Prüfe die markierten Zeilen und bereite den Import erneut vor.",
      "Review the marked rows and prepare the import again.",
    ),
    SUPPLIER_IMPORT_NO_CHANGES: L(
      "Die Datei enthält keine neuen Preisänderungen.",
      "The file contains no new price changes.",
    ),
    SUPPLIER_IMPORT_PRICE_CONDITIONS_UNSUPPORTED:
      configuredPriceMessage(locale),
    SUPPLIER_IMPORT_STALE: L(
      "Eine Bezugsquelle, ein Preis oder eine Einheit hat sich geändert. Bereite die Datei erneut zur Freigabe vor.",
      "A source, price or unit has changed. Prepare the file again for approval.",
    ),
    SUPPLIER_IMPORT_NOT_APPROVED: L(
      "Für die Übernahme ist eine Freigabe erforderlich.",
      "Approval is required before importing prices.",
    ),
    SUPPLIER_IMPORT_ALREADY_APPLIED: L(
      "Die Preise aus diesem Import wurden bereits übernommen.",
      "The prices from this import have already been applied.",
    ),
    SUPPLIER_IMPORT_PACKAGE_CHANGED: L(
      "Die Änderungsliste hat sich geändert. Öffne den Import erneut.",
      "The price changes have changed. Reopen the import.",
    ),
    SUPPLIER_IMPORT_ALREADY_DECIDED: L(
      "Für diesen Import wurde bereits eine Entscheidung gespeichert.",
      "A decision has already been saved for this import.",
    ),
    RETRY_CONFLICT: L(
      "Die Anfrage wurde bereits mit anderen Angaben verarbeitet. Prüfe die vorhandenen Importe.",
      "This request was already processed with different details. Check the existing imports.",
    ),
  };
  return messages[code] ?? purchasingError(problem, locale);
}

export function supplierImportRowErrors(problem: unknown) {
  if (
    !(problem instanceof ApiError) ||
    problem.code !== "SUPPLIER_IMPORT_ROWS_INVALID"
  )
    return [];
  const parsed = rowIssueDetail.safeParse(problem.detail);
  return parsed.success ? parsed.data.rows : [];
}

export function supplierImportRequestUncertain(problem: unknown) {
  return !(problem instanceof ApiError) || problem.status >= 500;
}

export function readImportRequestId(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
      ? id
      : null;
  } catch {
    return null;
  }
}

export function writeImportRequestId(key: string, id: string | null) {
  try {
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
  } catch {
    // The mounted form retains its request ID for retry.
  }
}
