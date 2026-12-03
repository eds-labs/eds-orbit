"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, api, post } from "@/lib/api";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";
import {
  supplierCsvByteLimit,
  supplierImportInput,
  type SupplierImportPreview as Preview,
} from "../../../../../packages/schemas/src/supplier-import-preview";
import {
  prepareSupplierImportBatch,
  type SupplierImportBatch,
} from "../../../../../packages/schemas/src/supplier-import-batches";
import { label } from "./requests";
import { SupplierImportBatches } from "./supplier-import-batches";
import {
  readImportRequestId,
  supplierImportError,
  supplierImportRequestUncertain,
  supplierImportRowErrors,
  supplierImportRowIssue,
  writeImportRequestId,
} from "./supplier-import-requests";
import styles from "./supplier-workspace.module.css";

const priceColumns = { net: "", currency: "", unitCode: "", validFrom: "" };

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
  const { identity, locale } = useWorkspace();
  const L = label(locale);
  const batchPath = `${base}/suppliers/${supplier.id}/import-batches`;
  const requestKey = `orbit.supplier-import:${identity.user.id}:${batchPath}`;
  const [format, setFormat] = useState<"csv" | "xml">("csv");
  const isXml = format === "xml";
  const xmlStructureId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [delimiter, setDelimiter] = useState<"," | ";" | "\t">(",");
  const [sku, setSku] = useState("supplierSku");
  const [gtin, setGtin] = useState("");
  const [mappedPrices, setMappedPrices] = useState(priceColumns);
  const [result, setResult] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<
    ReturnType<typeof supplierImportRowErrors>
  >([]);
  const [pending, setPending] = useState<
    "preview" | "prepare" | "check" | null
  >(null);
  const [requestId, setRequestId] = useState(() =>
    readImportRequestId(requestKey),
  );
  const [checkNeeded, setCheckNeeded] = useState(Boolean(requestId));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const lock = useRef(false);

  function clear() {
    setError(null);
    setRowErrors([]);
    setResult(null);
  }

  function recordRequest(id: string | null) {
    setRequestId(id);
    writeImportRequestId(requestKey, id);
  }

  function selectPrepared(batch: SupplierImportBatch) {
    clear();
    recordRequest(null);
    setCheckNeeded(false);
    setSelectedId(batch.id);
    setRevision((value) => value + 1);
  }

  async function checkPreparation(id: string) {
    try {
      selectPrepared(
        await api<SupplierImportBatch>(`${batchPath}/by-request/${id}`),
      );
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 404) {
        setCheckNeeded(false);
        setError(
          L(
            "Für diese Anfrage ist noch kein Import gespeichert. Du kannst dieselbe Datei erneut vorbereiten.",
            "No import has been saved for this request yet. You can prepare the same file again.",
          ),
        );
      } else {
        setError(supplierImportError(problem, locale));
      }
    }
  }

  async function check() {
    if (lock.current || !requestId) return;
    lock.current = true;
    setPending("check");
    setError(null);
    try {
      await checkPreparation(requestId);
    } finally {
      lock.current = false;
      setPending(null);
    }
  }

  async function submit(action: "preview" | "prepare") {
    if (
      lock.current ||
      !file ||
      !canWrite ||
      !supplier.active ||
      (action === "prepare" && checkNeeded)
    )
      return;
    if (
      file.size === 0 ||
      file.size > supplierCsvByteLimit ||
      (isXml && !file.name.toLowerCase().endsWith(".xml"))
    ) {
      setError(
        isXml
          ? L(
              "Wähle eine UTF-8-XML-Datei mit maximal 128 KiB.",
              "Choose a UTF-8 XML file up to 128 KiB.",
            )
          : L(
              "Wähle eine UTF-8-CSV-Datei mit maximal 128 KiB.",
              "Choose a UTF-8 CSV file up to 128 KiB.",
            ),
      );
      return;
    }
    lock.current = true;
    setPending(action);
    clear();
    let submittedId: string | null = null;
    try {
      const document = await base64(file);
      const input = supplierImportInput.safeParse({
        ...(isXml ? { xml: document } : { base64: document, delimiter }),
        columns: {
          ...(sku.trim() ? { supplierSku: sku.trim() } : {}),
          ...(gtin.trim() ? { gtin: gtin.trim() } : {}),
        },
      });
      if (!input.success) {
        setError(
          isXml
            ? L(
                "Gib mindestens einen eindeutigen XML-Elementnamen an.",
                "Enter at least one unique XML element name.",
              )
            : L(
                "Gib mindestens einen eindeutigen Spaltennamen an.",
                "Enter at least one unique column name.",
              ),
        );
        return;
      }
      if (action === "preview") {
        setResult(
          await post<Preview>(
            `${base}/suppliers/${supplier.id}/import-preview`,
            input.data,
          ),
        );
        return;
      }
      const stage = prepareSupplierImportBatch.safeParse({
        ...input.data,
        requestId: requestId ?? crypto.randomUUID(),
        columns: { ...input.data.columns, ...mappedPrices },
      });
      if (!stage.success) {
        setError(
          isXml
            ? L(
                "Ordne jedes Preisfeld einem eigenen XML-Element zu.",
                "Map each price field to its own XML element.",
              )
            : L(
                "Ordne jedes Preisfeld einer eigenen Spalte zu.",
                "Map each price field to its own column.",
              ),
        );
        return;
      }
      submittedId = stage.data.requestId;
      recordRequest(submittedId);
      selectPrepared(await post<SupplierImportBatch>(batchPath, stage.data));
    } catch (problem) {
      if (
        submittedId &&
        (supplierImportRequestUncertain(problem) ||
          (problem instanceof ApiError && problem.code === "RETRY_CONFLICT"))
      ) {
        setCheckNeeded(true);
        await checkPreparation(submittedId);
      } else {
        if (submittedId) recordRequest(null);
        setError(supplierImportError(problem, locale));
        setRowErrors(supplierImportRowErrors(problem));
      }
    } finally {
      lock.current = false;
      setPending(null);
    }
  }

  if (!canWrite)
    return (
      <Alert>
        {L(
          "Die Importvorschau ist für diesen Lieferanten nicht verfügbar.",
          "Import preview is unavailable for this supplier.",
        )}
      </Alert>
    );
  const fieldLabels: Record<keyof typeof priceColumns, string> = isXml
    ? {
        net: L("XML-Element für Nettopreis", "Net price XML element"),
        currency: L("XML-Element für Währung", "Currency XML element"),
        unitCode: L(
          "XML-Element für Einkaufseinheit",
          "Purchasing unit XML element",
        ),
        validFrom: L(
          "XML-Element für Gültigkeitsbeginn",
          "Effective date XML element",
        ),
      }
    : {
        net: L("Spaltenname für Nettopreis", "Net price column name"),
        currency: L("Spaltenname für Währung", "Currency column name"),
        unitCode: L(
          "Spaltenname für Einkaufseinheit",
          "Purchasing unit column name",
        ),
        validFrom: L(
          "Spaltenname für Gültigkeitsbeginn",
          "Effective date column name",
        ),
      };
  const canSubmit = !pending && !!file && !!(sku.trim() || gtin.trim());
  return (
    <div className={styles.stack}>
      {supplier.active && (
        <>
          <h3>{L("Lieferantendaten prüfen", "Preview supplier data")}</h3>
          <p>
            {L(
              "Prüfe, welche Datensätze zu bestehenden Bezugsquellen passen. Preise lassen sich anschließend zur Freigabe vorbereiten.",
              "Check which rows match existing supplier sources, then prepare any price changes for approval.",
            )}
          </p>
          <form
            className={styles.stack}
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              void submit("preview");
            }}
          >
            <fieldset className="field-group" disabled={Boolean(pending)}>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Dateiformat", "File format")}
                </span>
                <select
                  className="input"
                  value={format}
                  onChange={(event) => {
                    const nextFormat =
                      event.target.value === "xml" ? "xml" : "csv";
                    if (nextFormat === format) return;
                    setFormat(nextFormat);
                    setFile(null);
                    clear();
                  }}
                >
                  <option value="csv">CSV</option>
                  <option value="xml">XML</option>
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {isXml
                    ? L("UTF-8-XML-Datei", "UTF-8 XML file")
                    : L("UTF-8-CSV-Datei", "UTF-8 CSV file")}
                </span>
                <Input
                  key={format}
                  required
                  type="file"
                  accept={
                    isXml ? ".xml,application/xml,text/xml" : ".csv,text/csv"
                  }
                  aria-describedby={isXml ? xmlStructureId : undefined}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    clear();
                  }}
                />
              </label>
              {isXml ? (
                <p id={xmlStructureId} className="field-hint">
                  {L(
                    "Verwende ein Element <supplierData> mit einem <row> je Datensatz. Gib die Namen der enthaltenen Elemente genau wie in der Datei an.",
                    "Use a <supplierData> element with one <row> per record. Enter the child element names exactly as they appear in the file.",
                  )}
                </p>
              ) : (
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
              )}
              <label className={styles.field}>
                <span className="field-label">
                  {isXml
                    ? L(
                        "XML-Element für Lieferantenartikelnummer",
                        "Supplier SKU XML element",
                      )
                    : L(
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
                  {isXml
                    ? L("XML-Element für GTIN", "GTIN XML element")
                    : L("Spaltenname für GTIN", "GTIN column name")}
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
              <Button type="submit" disabled={!canSubmit}>
                {pending === "preview"
                  ? L("Prüft …", "Checking…")
                  : isXml
                    ? L("XML-Vorschau erstellen", "Preview XML")
                    : L("CSV-Vorschau erstellen", "Preview CSV")}
              </Button>
            </div>
            <details className={styles.stack}>
              <summary>
                {L("Preisänderungen vorbereiten", "Prepare price changes")}
              </summary>
              <fieldset className="field-group" disabled={Boolean(pending)}>
                {(
                  Object.keys(fieldLabels) as Array<keyof typeof priceColumns>
                ).map((column) => (
                  <label className={styles.field} key={column}>
                    <span className="field-label">{fieldLabels[column]}</span>
                    <Input
                      maxLength={128}
                      value={mappedPrices[column]}
                      onChange={(event) => {
                        setMappedPrices({
                          ...mappedPrices,
                          [column]: event.target.value,
                        });
                        setError(null);
                        setRowErrors([]);
                      }}
                    />
                  </label>
                ))}
              </fieldset>
              <div className={styles.actions}>
                <Button
                  type="button"
                  disabled={
                    !canSubmit ||
                    checkNeeded ||
                    Object.values(mappedPrices).some((value) => !value.trim())
                  }
                  onClick={() => void submit("prepare")}
                >
                  {pending === "prepare"
                    ? L("Bereitet vor …", "Preparing…")
                    : L("Preisimport vorbereiten", "Prepare price import")}
                </Button>
              </div>
            </details>
          </form>
          {checkNeeded && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(pending)}
                onClick={() => void check()}
              >
                {L("Vorbereitung prüfen", "Check preparation status")}
              </Button>
            </div>
          )}
          {error && <Alert kind="error">{error}</Alert>}
          {!!rowErrors.length && (
            <ul
              className={styles.sourceList}
              aria-label={L("Zeilenfehler", "Row errors")}
            >
              {rowErrors.map(({ row, issue }) => (
                <li key={row} className={styles.sourceRow}>
                  <strong>
                    {L("Zeile", "Row")} {row}
                  </strong>
                  <span>{supplierImportRowIssue(issue, locale)}</span>
                </li>
              ))}
            </ul>
          )}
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
                        {[row.supplierSku, row.gtin]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    {row.status === "matched" ? (
                      <div className={styles.field}>
                        <Badge tone="success">
                          {L("Zugeordnet", "Matched")}
                        </Badge>
                        <span>
                          {row.article.sku} · {row.article.name}
                        </span>
                      </div>
                    ) : (
                      <div className={styles.field}>
                        <Badge tone="warning">{L("Prüfen", "Review")}</Badge>
                        <span>{supplierImportRowIssue(row.issue, locale)}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <SupplierImportBatches
        path={batchPath}
        selectedId={selectedId}
        onSelect={setSelectedId}
        revision={revision}
        supplierActive={supplier.active}
      />
    </div>
  );
}
