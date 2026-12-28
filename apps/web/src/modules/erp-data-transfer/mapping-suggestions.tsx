"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  Alert,
  Button,
  Checkbox,
  FieldHint,
  Modal,
} from "@/components/ui/primitives";
import { post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { Section } from "@/platform/ui/layout-patterns";
import {
  transferFieldLabel,
  transferIssue,
  type Dataset,
  type Field,
  type Inspection,
  type Mapping,
  type MappingSuggestion,
  type Translate,
} from "./transfer-types";
import styles from "./transfer.module.css";

export function MappingSuggestions({
  base,
  dataset,
  headers,
  inspection,
  mapping,
  onChoose,
  locale,
  L,
}: {
  base: string;
  dataset: Dataset;
  headers: string[];
  inspection: NonNullable<Inspection["mappingAi"]>;
  mapping: Mapping;
  onChoose: (field: string, header: string) => void;
  locale: Locale;
  L: Translate;
}) {
  const [dialog, setDialog] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [requested, setRequested] = useState(false);
  const [results, setResults] = useState<MappingSuggestion[] | null>(null);
  const action = useMutation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (requested) heading.current?.focus();
  }, [requested]);
  const used = new Set(Object.values(mapping));
  const openColumns = inspection.columns.filter(
    (column) => headers[column] && !used.has(headers[column]),
  );
  const openFields = dataset.fields.filter(({ key }) => !mapping[key]);
  const remaining = results?.flatMap<{ column: number; target?: Field }>(
    ({ column, field, status }) => {
      if (!openColumns.includes(column)) return [];
      if (status === "ambiguous") return [{ column, target: undefined }];
      const target = openFields.find(({ key }) => key === field);
      return target ? [{ column, target }] : [];
    },
  );

  function open() {
    setSelected(openColumns);
    setConfirmed(false);
    setDialog(true);
  }

  function request() {
    if (!confirmed || !selected.length || requested) return;
    setRequested(true);
    setDialog(false);
    void action.run(async () => {
      const result = await post<{ suggestions: MappingSuggestion[] }>(
        base + "/suggest-mapping",
        {
          dataset: dataset.key,
          receipt: inspection.receipt,
          columns: selected,
          fields: openFields.map(({ key }) => key),
          headersConfirmed: true,
        },
      );
      setResults(result.suggestions);
    });
  }

  if ((!openColumns.length || !openFields.length) && !requested) return null;
  return (
    <Section
      as="h3"
      title={L("KI-Vorschläge", "AI suggestions")}
      headingProps={{ ref: heading, tabIndex: -1 }}
    >
      {!requested && (
        <div>
          <Button type="button" variant="outline" onClick={open}>
            <Sparkles size={16} aria-hidden="true" />
            {L("KI-Vorschläge holen", "Get AI suggestions")}
          </Button>
        </div>
      )}
      {action.pending && (
        <p role="status">
          {L(
            "KI prüft die ausgewählten Überschriften …",
            "AI is checking the selected headers…",
          )}
        </p>
      )}
      {action.error && (
        <Alert kind="warning">{transferIssue(action.error, L)}</Alert>
      )}
      {remaining &&
        (remaining.length ? (
          <ul className={styles.suggestionList}>
            {remaining.map(({ column, target }) => (
              <li key={column}>
                <span>
                  <strong>{headers[column]}</strong>
                  {" · "}
                  {target
                    ? transferFieldLabel(target, locale)
                    : L("Mehrdeutig", "Ambiguous")}
                </span>
                {target && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={L(
                      headers[column] +
                        " für " +
                        transferFieldLabel(target, locale) +
                        " übernehmen",
                      "Use " +
                        headers[column] +
                        " for " +
                        transferFieldLabel(target, locale),
                    )}
                    onClick={() => onChoose(target.key, headers[column])}
                  >
                    {L("Übernehmen", "Use suggestion")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p role="status">
            {L("Keine offenen KI-Vorschläge.", "No remaining AI suggestions.")}
          </p>
        ))}
      {dialog && (
        <Modal
          title={L(
            "Überschriften für die KI auswählen",
            "Choose headers for AI",
          )}
          closeLabel={L("Dialog schließen", "Close dialog")}
          onClose={() => setDialog(false)}
        >
          <div className={styles.group}>
            <FieldHint>
              {L(
                "Die KI erhält die ausgewählten Überschriften und die verfügbaren Orbit-Felddefinitionen. Zellwerte und Dateiinhalte bleiben in Orbit.",
                "AI receives the selected headers and the available Orbit field definitions. Cell values and file contents stay in Orbit.",
              )}
            </FieldHint>
            <fieldset className={styles.group}>
              <legend className="field-label">
                {L("CSV-Spaltenüberschriften", "CSV headers")}
              </legend>
              {openColumns.map((column) => (
                <label key={column} className={styles.choice}>
                  <Checkbox
                    checked={selected.includes(column)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setSelected((previous) =>
                        checked
                          ? [...previous, column]
                          : previous.filter((entry) => entry !== column),
                      );
                      setConfirmed(false);
                    }}
                  />
                  {headers[column]}
                </label>
              ))}
            </fieldset>
            <label className={styles.choice}>
              <Checkbox
                checked={confirmed}
                onChange={(event) => setConfirmed(event.currentTarget.checked)}
              />
              {L(
                "Die Auswahl enthält nur Spaltenüberschriften und keine vertraulichen Angaben.",
                "The selection contains only headers and no confidential information.",
              )}
            </label>
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialog(false)}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
              <Button
                type="button"
                disabled={!confirmed || !selected.length}
                onClick={request}
              >
                {L("Senden und Vorschläge holen", "Send and get suggestions")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Section>
  );
}
