"use client";

import { useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post } from "@/lib/api";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";
import {
  supplierCsvByteLimit,
  supplierCsvInput,
  type SupplierImportPreview as Preview,
} from "../../../../../packages/schemas/src/supplier-import-preview";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

async function base64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(""));
}

export function SupplierImportPreview({
  base,
  supplier,
  canWrite,
}: {
  base: string;
  supplier: Supplier;
  canWrite: boolean;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [file, setFile] = useState<File | null>(null);
  const [delimiter, setDelimiter] = useState<"," | ";" | "\t">(",");
  const [sku, setSku] = useState("supplierSku");
  const [gtin, setGtin] = useState("");
  const [result, setResult] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const issues = {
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
  } satisfies Record<
    Extract<Preview["rows"][number], { status: "error" }>["issue"],
    string
  >;

  function clear() {
    setError(null);
    setResult(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !file || !canWrite || !supplier.active) return;
    if (file.size === 0 || file.size > supplierCsvByteLimit) {
      setError(
        L(
          "Wähle eine UTF-8-CSV-Datei mit maximal 128 KiB.",
          "Choose a UTF-8 CSV file up to 128 KiB.",
        ),
      );
      return;
    }
    lock.current = true;
    setPending(true);
    clear();
    try {
      const input = supplierCsvInput.safeParse({
        base64: await base64(file),
        delimiter,
        columns: {
          ...(sku.trim() ? { supplierSku: sku.trim() } : {}),
          ...(gtin.trim() ? { gtin: gtin.trim() } : {}),
        },
      });
      if (!input.success) {
        setError(
          L(
            "Gib mindestens einen eindeutigen Spaltennamen an.",
            "Enter at least one unique column name.",
          ),
        );
        return;
      }
      setResult(
        await post<Preview>(
          `${base}/suppliers/${supplier.id}/import-preview`,
          input.data,
        ),
      );
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : "";
      const detail: Record<string, string> = {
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
      };
      setError(detail[code] ?? purchasingError(reason, locale));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  if (!canWrite || !supplier.active)
    return (
      <Alert>
        {L(
          "Die CSV-Vorschau ist für diesen Lieferanten nicht verfügbar.",
          "CSV preview is unavailable for this supplier.",
        )}
      </Alert>
    );
  return (
    <div className={styles.stack}>
      <h3>{L("Lieferantendaten prüfen", "Preview supplier data")}</h3>
      <p>
        {L(
          "Ordne CSV-Zeilen vorhandenen Bezugsquellen zu. Die Vorschau speichert keine Preise, Bestände oder Dateien.",
          "Match CSV rows to existing supplier sources. Preview leaves prices, stock and files untouched.",
        )}
      </p>
      <form className={styles.stack} onSubmit={submit}>
        <fieldset className="field-group" disabled={pending}>
          <label className={styles.field}>
            <span className="field-label">
              {L("UTF-8-CSV-Datei", "UTF-8 CSV file")}
            </span>
            <Input
              required
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                clear();
              }}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Trennzeichen", "Delimiter")}
            </span>
            <select
              className="input"
              value={delimiter}
              onChange={(event) => {
                setDelimiter(event.target.value as typeof delimiter);
                clear();
              }}
            >
              <option value=",">{L("Komma", "Comma")}</option>
              <option value=";">{L("Semikolon", "Semicolon")}</option>
              <option value={"\t"}>{L("Tabulator", "Tab")}</option>
            </select>
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L(
                "Spaltenname für Lieferantenartikelnummer",
                "Supplier SKU column name",
              )}
            </span>
            <Input
              maxLength={128}
              value={sku}
              onChange={(event) => {
                setSku(event.target.value);
                clear();
              }}
            />
          </label>
          <label className={styles.field}>
            <span className="field-label">
              {L("Spaltenname für GTIN", "GTIN column name")}
            </span>
            <Input
              maxLength={128}
              value={gtin}
              onChange={(event) => {
                setGtin(event.target.value);
                clear();
              }}
            />
          </label>
        </fieldset>
        <div className={styles.actions}>
          <Button
            type="submit"
            disabled={pending || !file || (!sku.trim() && !gtin.trim())}
          >
            {pending
              ? L("Prüft …", "Checking…")
              : L("Vorschau erstellen", "Preview CSV")}
          </Button>
        </div>
      </form>
      {error && <Alert kind="error">{error}</Alert>}
      {result && (
        <>
          <p role="status">
            {result.rows.filter((row) => row.status === "matched").length} /{" "}
            {result.rows.length} {L("Zeilen zugeordnet", "rows matched")}
          </p>
          <ul className={styles.sourceList}>
            {result.rows.map((row) => (
              <li key={row.row} className={styles.sourceRow}>
                <div className={styles.field}>
                  <strong>
                    {L("Zeile", "Row")} {row.row}
                  </strong>
                  <span>
                    {[row.supplierSku, row.gtin].filter(Boolean).join(" · ")}
                  </span>
                </div>
                {row.status === "matched" ? (
                  <div className={styles.field}>
                    <Badge tone="success">{L("Zugeordnet", "Matched")}</Badge>
                    <span>
                      {row.article.sku} · {row.article.name}
                    </span>
                  </div>
                ) : (
                  <div className={styles.field}>
                    <Badge tone="warning">{L("Prüfen", "Review")}</Badge>
                    <span>{issues[row.issue]}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
