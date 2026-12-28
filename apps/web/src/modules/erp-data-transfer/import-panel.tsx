"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  FieldLabel,
  FieldHint,
  Input,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation, useResource } from "@/lib/api";
import { Panel } from "@/platform/ui/layout-patterns";
import type { Locale } from "@/lib/i18n";
import { MappingSuggestions } from "./mapping-suggestions";
import styles from "./transfer.module.css";
import { PreviewCounts, PreviewRows } from "./preview-table";
import {
  autoMapping,
  download,
  transferFieldLabel,
  transferIssue,
  type Dataset,
  type Delimiter,
  type ImportResult,
  type Inspection,
  type Mapping,
  type Preview,
  type PreviewRow,
  type Template,
  type Translate,
} from "./transfer-types";

const FILE_LIMIT = 512 * 1024;
type Encoding = "utf-8" | "windows-1252";
type Draft = Inspection & { csv: string };
type PreviewRun = { key: number; value: Preview };

function issueCsv(rows: PreviewRow[], L: Translate) {
  function cell(input: string) {
    const safe = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(input)
      ? "'" + input
      : input;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return [
    [
      L("Zeile", "Row"),
      L("Schlüssel", "Key"),
      L("Feld", "Field"),
      L("Meldung", "Message"),
    ],
    ...rows.flatMap((row) =>
      row.issues.map((issue) => [
        String(row.line),
        row.key,
        issue.field ?? "",
        transferIssue(issue.message, L),
      ]),
    ),
  ]
    .map((values) => values.map(cell).join(";"))
    .join("\r\n");
}

function SampleRows({ draft, L }: { draft: Draft; L: Translate }) {
  return (
    <Disclosure
      title={L("CSV-Beispielzeilen anzeigen", "Show CSV sample rows")}
    >
      <div
        className="table-wrap"
        role="region"
        aria-label={L("CSV-Beispielzeilen", "CSV sample rows")}
        tabIndex={0}
      >
        <table className="table-plain-head">
          <thead>
            <tr>
              {draft.headers.map((value, i) => (
                <th scope="col" key={i}>
                  {value}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {draft.rows.map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td className={styles.wrappingCell} key={j}>
                    {value || "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Disclosure>
  );
}

export function ImportPanel({
  base,
  dataset,
  mappingAi,
  locale,
  L,
}: {
  base: string;
  dataset: Dataset;
  mappingAi: boolean;
  locale: Locale;
  L: Translate;
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [encoding, setEncoding] = useState<Encoding>("utf-8");
  const [delimiter, setDelimiter] = useState<Delimiter | "">("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [sourceSystem, setSourceSystem] = useState("");
  const [clearEmpty, setClearEmpty] = useState(false);
  const [spreadsheetEscaped, setSpreadsheetEscaped] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [savedName, setSavedName] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<PreviewRun | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState("");
  const templates = useResource<{ templates: Template[] }>(
    `${base}/templates?${new URLSearchParams({ dataset: dataset.key })}`,
  );
  const action = useMutation();
  const mappingHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (draft) mappingHeading.current?.focus();
  }, [draft]);
  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);

  function invalidatePreview() {
    setPreview(null);
    setResult(null);
    setApplyFeedback("");
    action.clear();
  }

  function invalidateFile() {
    setDraft(null);
    invalidatePreview();
  }

  function loadTemplate(selectedId: string) {
    const template = templates.data?.templates.find(
      (item) => item.id === selectedId,
    );
    setTemplateId(selectedId);
    setDelimiter(template?.delimiter ?? "");
    setMapping(template?.mapping ?? {});
    setClearEmpty(template?.clearEmpty ?? false);
    setSpreadsheetEscaped(template?.spreadsheetEscaped ?? false);
    setSourceSystem(template?.sourceSystem ?? "");
    setSavedName("");
    invalidateFile();
  }

  async function inspect() {
    if (!file) return;
    invalidateFile();
    await action.run(async () => {
      if (file.size > FILE_LIMIT)
        throw new Error(
          L(
            "Die CSV-Datei darf höchstens 512 KiB groß sein.",
            "The CSV file may be at most 512 KiB.",
          ),
        );
      let csv: string;
      try {
        csv = new TextDecoder(encoding, { fatal: true }).decode(
          await file.arrayBuffer(),
        );
      } catch {
        throw new Error(
          L(
            "CSV konnte nicht gelesen werden. Wähle die Zeichencodierung der Datei.",
            "The CSV file could not be read. Choose its character encoding.",
          ),
        );
      }
      const next = await post<Inspection>(`${base}/inspect`, {
        csv,
        dataset: dataset.key,
        delimiter: delimiter || undefined,
      });
      const proposed = templateId
        ? mapping
        : { ...autoMapping(next.headers, dataset.fields), ...mapping };
      setMapping(
        Object.fromEntries(
          Object.entries(proposed).filter(([, header]) =>
            next.headers.includes(header),
          ),
        ),
      );
      setDraft({ ...next, csv });
    });
  }

  function chooseSuggestion(field: string, header: string) {
    if (mapping[field] || Object.values(mapping).includes(header)) return;
    setMapping((previous) =>
      previous[field] || Object.values(previous).includes(header)
        ? previous
        : { ...previous, [field]: header },
    );
    setSavedName("");
    invalidatePreview();
    document.getElementById(id + "-" + field)?.focus();
  }

  const settings = {
    delimiter: draft?.delimiter,
    mapping,
    clearEmpty,
    spreadsheetEscaped,
    sourceSystem: sourceSystem.trim() || undefined,
  };
  const missing = dataset.fields.filter(
    (field) => field.required && !mapping[field.key],
  );
  const sourceSelected = Boolean(mapping.sourceId);
  const sourcePairValid = sourceSelected === Boolean(sourceSystem.trim());
  const ready =
    !!draft &&
    missing.length === 0 &&
    sourcePairValid &&
    Object.values(mapping).some(Boolean);
  async function check() {
    if (!draft || !ready) return;
    invalidatePreview();
    await action.run(async () => {
      const value = await post<Preview>(`${base}/preview`, {
        dataset: dataset.key,
        csv: draft.csv,
        ...settings,
      });
      setPreview((previous) => ({ key: (previous?.key ?? 0) + 1, value }));
      setResult(null);
      setApplyFeedback("");
    });
  }

  async function saveTemplate() {
    const name = templateName.trim();
    if (!ready || !name) return;
    await action.run(async () => {
      await post<Template>(`${base}/templates`, {
        dataset: dataset.key,
        name,
        ...settings,
      });
      setTemplateName("");
      setSavedName(name);
      templates.refresh();
    });
  }

  async function apply() {
    const previewId = preview?.value.previewId;
    if (!draft || !previewId || result) return;
    await action.run(async () => {
      setApplyFeedback("");
      try {
        const value = await post<ImportResult>(`${base}/apply`, {
          previewId,
          csv: draft.csv,
        });
        setResult(value);
        setConfirm(false);
      } catch (reason) {
        if (
          reason instanceof ApiError &&
          (reason.status === 404 ||
            reason.status === 410 ||
            [
              "ERP_CSV_FILE_CHANGED",
              "ERP_CSV_PREVIEW_EXPIRED",
              "ERP_CSV_PREVIEW_CHANGED",
              "ERP_TRANSFER_PRICE_STALE",
              "ERP_TRANSFER_STOCK_STALE",
            ].includes(reason.code))
        ) {
          setPreview(null);
          setConfirm(false);
          setApplyFeedback(
            L(
              "Der geprüfte Stand ist nicht mehr verfügbar. Führe einen neuen Testlauf durch.",
              "The tested state is no longer available. Run another test.",
            ),
          );
          return;
        }
        setApplyFeedback(
          L(
            "Bestätigung ohne eindeutiges Ergebnis. Versuche dieselbe Bestätigung erneut.",
            "Confirmation returned no definitive result. Retry the same confirmation.",
          ),
        );
        throw reason;
      }
    });
  }

  const importPreview = preview?.value;
  const acceptedCount = importPreview
    ? importPreview.counts.new +
      importPreview.counts.update +
      importPreview.counts.book
    : 0;
  const canConfirm =
    !!importPreview?.previewId &&
    importPreview.counts.error === 0 &&
    acceptedCount > 0;
  const priceImport = dataset.key.toLowerCase().includes("price");
  const stockImport = /stock|balance/i.test(dataset.key);
  return (
    <div className={styles.flow}>
      <Panel title={L("CSV-Datei", "CSV file")}>
        <fieldset className={styles.flow} disabled={action.pending}>
          <div className={styles.fields}>
            <Field>
              <FieldLabel htmlFor={id + "-file"}>
                {L("Datei auswählen", "Choose file")}
              </FieldLabel>
              <Input
                id={id + "-file"}
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={(event) => {
                  setFile(event.currentTarget.files?.[0] ?? null);
                  invalidateFile();
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-encoding"}>
                {L("Zeichencodierung", "Encoding")}
              </FieldLabel>
              <Select
                id={id + "-encoding"}
                value={encoding}
                onChange={(event) => {
                  setEncoding(event.currentTarget.value as Encoding);
                  invalidateFile();
                }}
              >
                <option value="utf-8">UTF-8</option>
                <option value="windows-1252">Windows-1252</option>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-delimiter"}>
                {L("Trennzeichen", "Delimiter")}
              </FieldLabel>
              <Select
                id={id + "-delimiter"}
                value={delimiter}
                onChange={(event) => {
                  setDelimiter(event.currentTarget.value as Delimiter | "");
                  invalidateFile();
                }}
              >
                <option value="">
                  {L("Automatisch erkennen", "Detect automatically")}
                </option>
                <option value=";">{L("Semikolon (;)", "Semicolon (;)")}</option>
                <option value=",">{L("Komma (,)", "Comma (,)")}</option>
                <option value="tab">{L("Tabulator", "Tab")}</option>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-template"}>
                {L("Zuordnungsvorlage", "Mapping template")}
              </FieldLabel>
              <Select
                id={id + "-template"}
                value={templateId}
                disabled={templates.loading}
                onChange={(event) => loadTemplate(event.currentTarget.value)}
              >
                <option value="">{L("Keine Vorlage", "No template")}</option>
                {templates.data?.templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {templates.error && (
            <Alert kind="warning">
              <p>
                {L(
                  "Vorlagen konnten nicht geladen werden.",
                  "Templates could not be loaded.",
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={templates.refresh}
              >
                {L("Vorlagen erneut laden", "Reload templates")}
              </Button>
            </Alert>
          )}
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={!file}
              onClick={inspect}
            >
              {L("CSV einlesen", "Read CSV")}
            </Button>
          </div>
          {draft && (
            <p role="status">
              {draft.rowCount}{" "}
              {draft.rowCount === 1
                ? L("Datenzeile erkannt", "data row detected")
                : L("Datenzeilen erkannt", "data rows detected")}
            </p>
          )}
          {draft && <SampleRows draft={draft} L={L} />}
        </fieldset>
      </Panel>
      {draft && (
        <Panel
          title={L("Feldzuordnung", "Field mapping")}
          headingProps={{ ref: mappingHeading, tabIndex: -1 }}
        >
          <fieldset className={styles.flow} disabled={action.pending}>
            <FieldHint>
              {L(
                "Wähle zu jedem Orbit-Feld die passende CSV-Spalte. Pflichtfelder sind mit * markiert.",
                "Choose a CSV column for each Orbit field. Required fields are marked with *.",
              )}
            </FieldHint>
            {mappingAi && draft.mappingAi && (
              <MappingSuggestions
                key={draft.mappingAi.receipt}
                base={base}
                dataset={dataset}
                headers={draft.headers}
                inspection={draft.mappingAi}
                mapping={mapping}
                onChoose={chooseSuggestion}
                locale={locale}
                L={L}
              />
            )}
            <div className={styles.fields}>
              {dataset.fields.map((field) => (
                <Field key={field.key}>
                  <FieldLabel htmlFor={id + "-" + field.key}>
                    {transferFieldLabel(field, locale)}
                    {field.required && " *"}
                  </FieldLabel>
                  <Select
                    id={id + "-" + field.key}
                    value={mapping[field.key] ?? ""}
                    aria-required={field.required}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setMapping((previous) => {
                        const next = { ...previous };
                        if (value) next[field.key] = value;
                        else delete next[field.key];
                        return next;
                      });
                      setSavedName("");
                      invalidatePreview();
                    }}
                  >
                    <option value="">{L("Keine Zuordnung", "Unmapped")}</option>
                    {draft.headers.map((header, i) => (
                      <option value={header} key={i}>
                        {header}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            {dataset.fields.some(({ key }) => key === "sourceId") && (
              <Field className={styles.compactField}>
                <FieldLabel htmlFor={id + "-source"}>
                  {L("Quellsystem", "Source system")}
                </FieldLabel>
                <Input
                  id={id + "-source"}
                  maxLength={100}
                  value={sourceSystem}
                  aria-describedby={id + "-source-help"}
                  aria-invalid={!sourcePairValid}
                  onChange={(event) => {
                    setSourceSystem(event.currentTarget.value);
                    invalidatePreview();
                  }}
                />
                <FieldHint id={id + "-source-help"}>
                  {L(
                    "Für eine externe Datensatz-ID ist ein Quellsystem erforderlich. Beide Angaben gehören zusammen.",
                    "An external record ID requires a source system. Set both together.",
                  )}
                </FieldHint>
              </Field>
            )}
            <label className={styles.choice}>
              <Checkbox
                checked={clearEmpty}
                onChange={(event) => {
                  setClearEmpty(event.currentTarget.checked);
                  invalidatePreview();
                }}
              />
              {L(
                "Leere Zellen dürfen zugeordnete Felder leeren",
                "Allow empty cells to clear mapped fields",
              )}
            </label>
            <label className={styles.choice}>
              <Checkbox
                checked={spreadsheetEscaped}
                onChange={(event) => {
                  setSpreadsheetEscaped(event.currentTarget.checked);
                  invalidatePreview();
                }}
              />
              {L(
                "Formelschutz aus Orbit-Export beim Einlesen zurückwandeln",
                "Restore original values from an Orbit CSV export",
              )}
            </label>
            <div className={styles.actions}>
              <Field className="min-w-0">
                <FieldLabel htmlFor={id + "-template-name"}>
                  {L("Vorlagenname", "Template name")}
                </FieldLabel>
                <Input
                  id={id + "-template-name"}
                  maxLength={100}
                  value={templateName}
                  onChange={(event) =>
                    setTemplateName(event.currentTarget.value)
                  }
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                disabled={!ready || !templateName.trim()}
                onClick={saveTemplate}
              >
                {L("Vorlage speichern", "Save template")}
              </Button>
            </div>
            {savedName && (
              <Alert kind="success">
                {L("Vorlage gespeichert", "Template saved")} · {savedName}
              </Alert>
            )}
            <div>
              <Button type="button" disabled={!ready} onClick={check}>
                {L("Testlauf starten", "Run test")}
              </Button>
            </div>
          </fieldset>
        </Panel>
      )}
      {action.pending && (
        <p role="status">{L("Wird verarbeitet …", "Processing…")}</p>
      )}
      {!confirm && action.error && (
        <Alert kind="error">{transferIssue(action.error, L)}</Alert>
      )}
      {!confirm && applyFeedback && (
        <Alert kind="warning">{applyFeedback}</Alert>
      )}
      {importPreview && (
        <Panel
          title={L("Vorabcheck", "Preflight check")}
          headingProps={{ ref: previewHeading, tabIndex: -1 }}
        >
          <div className={styles.flow}>
            <FieldHint>
              {L(
                "Der Testlauf hat keine Fachdaten geändert.",
                "The test run made no changes to business data.",
              )}
            </FieldHint>
            <PreviewCounts counts={importPreview.counts} L={L} />
            {importPreview.counts.error === 0 && !canConfirm && (
              <Alert>
                {L(
                  "Der Testlauf hat keine anzuwendenden Änderungen gefunden.",
                  "The test run found no changes to apply.",
                )}
              </Alert>
            )}
            <PreviewRows
              key={preview.key}
              dataset={dataset}
              locale={locale}
              L={L}
              preview={importPreview}
            />
            {importPreview.counts.error > 0 && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    download(
                      new Blob(["\uFEFF", issueCsv(importPreview.rows, L)], {
                        type: "text/csv;charset=utf-8",
                      }),
                      "orbit-import-errors.csv",
                    )
                  }
                >
                  {L("Fehlerbericht herunterladen", "Download error report")}
                </Button>
              </div>
            )}
            {canConfirm && !result && (
              <div>
                <Button
                  type="button"
                  disabled={action.pending}
                  onClick={() => setConfirm(true)}
                >
                  {L("Import bestätigen", "Confirm import")}
                </Button>
              </div>
            )}
            {result && (
              <Alert kind="success">
                {L("Import verarbeitet", "Import processed")} · {result.applied}{" "}
                {result.applied === 1
                  ? L("Zeile angewendet", "row applied")
                  : L("Zeilen angewendet", "rows applied")}
                {priceImport && (
                  <p>
                    {L(
                      "Preisänderungen stehen zur Freigabe bereit.",
                      "Price changes are ready for approval.",
                    )}
                  </p>
                )}
              </Alert>
            )}
          </div>
        </Panel>
      )}
      {confirm && (
        <Modal
          title={L("Geprüften Import ausführen?", "Run the verified import?")}
          closeLabel={L("Dialog schließen", "Close dialog")}
          onClose={() => {
            if (!action.pending) setConfirm(false);
          }}
        >
          <div className={styles.group}>
            <p>
              {acceptedCount}{" "}
              {L(
                "Zeilen mit geplanten Änderungen oder Buchungen.",
                "rows with planned changes or postings.",
              )}
            </p>
            {priceImport && (
              <p>
                {L(
                  "Preisänderungen durchlaufen die Preisfreigabe in Orbit.",
                  "Price changes follow the Orbit approval workflow.",
                )}
              </p>
            )}
            {stockImport && (
              <p>
                {L(
                  "Bestandsänderungen werden als Lagerbewegungen gebucht.",
                  "Stock changes are recorded as inventory movements.",
                )}
              </p>
            )}
            {applyFeedback && <Alert kind="warning">{applyFeedback}</Alert>}
            {action.error && (
              <Alert kind="error">{transferIssue(action.error, L)}</Alert>
            )}
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={action.pending}
                onClick={() => setConfirm(false)}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
              <Button type="button" disabled={action.pending} onClick={apply}>
                {action.pending
                  ? L("Import läuft …", "Importing…")
                  : L("Import ausführen", "Run import")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
