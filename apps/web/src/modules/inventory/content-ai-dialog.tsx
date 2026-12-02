"use client";

import { useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { languageName } from "@/platform/project-settings/catalog";
import {
  emptyDoc,
  plainText,
} from "../../../../../packages/content-doc/src/index.ts";
import {
  articleContentFields,
  contentLimits,
  deduplicateContentSearchTerms,
  type ContentLanguageConfig,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import type { ContentEdits, ContentFields } from "./content-draft";
import styles from "./localized-content.module.css";

export const aiContentFields = [
  "name",
  "shortDescription",
  "longDescription",
  "technicalDescription",
  "seoTitle",
  "seoDescription",
  "keywords",
] as const;
export type AiContentField = (typeof aiContentFields)[number];
type Mode = "translate" | "generate";
type Tone = "neutral" | "technical" | "friendly";
type Length = "short" | "standard" | "detailed";

type Intent = {
  mode: Mode;
  sourceLanguage?: string;
  targetLanguage: string;
  fields: AiContentField[];
  tone?: Tone;
  length?: Length;
};
type Preview = {
  requestId: string;
  confirmation: string;
  expiresAt: string;
  model: string;
  provider: string;
  maximumCostMicros: number;
  sources: { label: string; value: string }[];
};
type Suggestion = {
  fields: ContentFields;
  agentRunId: string | null;
  costMicros: number;
};
type Localize = (de: string, en: string) => string;

function formatCost(micros: number, locale: Locale) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
}

function message(error: unknown, L: Localize) {
  if (!(error instanceof ApiError))
    return L("Die Anfrage ist fehlgeschlagen.", "The request failed.");
  switch (error.code) {
    case "INVENTORY_CONTENT_AI_PROVIDER_REQUIRED":
      return L(
        "Für den Projektauftrag ist kein KI-Anbieter konfiguriert.",
        "No AI provider is configured for this project task.",
      );
    case "INVENTORY_CONTENT_AI_SOURCE_MISSING":
      return L(
        "Speichere zuerst die ausgewählten Texte in der Ausgangssprache.",
        "Save the selected source-language text first.",
      );
    case "INVENTORY_CONTENT_AI_CONFIRMATION_STALE":
      return L(
        "Die Vorschau ist abgelaufen oder die Grundlage wurde geändert. Prüfe eine neue Vorschau.",
        "The preview expired or its source changed. Review a new preview.",
      );
    case "AGENT_OUTCOME_UNKNOWN":
      return L(
        "Der Ausgang des KI-Aufrufs ist unbestätigt. Die Anfrage kann bereits Nutzungskosten verursacht haben.",
        "The provider outcome is unconfirmed. This request may already have incurred usage charges.",
      );
    case "POLICY_REQUIRED":
    case "PAID_MANDATE_EXPIRED":
      return L(
        "Für den KI-Aufruf ist ein gültiger Projektauftrag mit Kostenfreigabe erforderlich.",
        "The AI call requires an active project mandate with spend approval.",
      );
    case "BUDGET_NOT_APPROVED":
    case "BUDGET_EXCEEDED":
    case "RUN_BUDGET_EXCEEDED":
      return L(
        "Das freigegebene Budget deckt diesen KI-Aufruf derzeit nicht.",
        "The approved budget cannot cover this AI call.",
      );
    case "INVENTORY_CONTENT_AI_OUTPUT_INVALID":
      return L(
        "Die Antwort hat die Inhaltsprüfung nicht bestanden.",
        "The answer failed content validation.",
      );
    case "INVENTORY_CONTENT_AI_SELECTION_INVALID":
      return L(
        "Prüfe die Sprachen und ausgewählten Felder.",
        "Review the languages and selected fields.",
      );
    default:
      return error.status === 403
        ? L(
            "Der KI-Aufruf ist für dieses Projekt oder deine Rolle gesperrt.",
            "AI use is blocked for this project or your role.",
          )
        : L(
            `Der KI-Aufruf konnte nicht abgeschlossen werden (${error.code}).`,
            `The AI request could not be completed (${error.code}).`,
          );
  }
}

function preferenceOptions(L: Localize) {
  return {
    tone: {
      neutral: L("Neutral", "Neutral"),
      technical: L("Technisch", "Technical"),
      friendly: L("Freundlich", "Friendly"),
    },
    length: {
      short: L("Kompakt", "Short"),
      standard: L("Standard", "Standard"),
      detailed: L("Ausführlich", "Detailed"),
    },
  };
}

function allowedFields(
  entity: "article" | "category",
  mode: Mode,
  target: string,
  canonical: string | undefined,
) {
  return aiContentFields.filter((field) => {
    if (
      entity === "category" &&
      (field === "technicalDescription" || field === "keywords")
    )
      return false;
    if (field === "name") return mode === "translate" && target !== canonical;
    return field !== "keywords" || mode === "generate";
  });
}

function suggestionText(value: ContentFields[AiContentField]) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.join("\n");
  return value == null ? "" : plainText(value);
}

function proposalValue(field: AiContentField, value: string) {
  if (field === "keywords")
    return deduplicateContentSearchTerms(value.split(/\r?\n/u));
  if (field === "longDescription")
    return {
      ...emptyDoc(),
      blocks: value.split(/\r?\n\s*\r?\n/u).map((text) => ({
        type: "paragraph" as const,
        content: [{ text }],
      })),
    };
  return value;
}

export function ContentAiDialog({
  base,
  entity,
  entityId,
  locale,
  languages,
  canonicalLanguage,
  initialLanguage,
  initialField,
  fieldLabel,
  onApply,
  onClose,
}: {
  base: string;
  entity: "article" | "category";
  entityId: string;
  locale: Locale;
  languages: ContentLanguageConfig;
  canonicalLanguage?: string;
  initialLanguage: string;
  initialField: AiContentField;
  fieldLabel: (field: AiContentField) => string;
  onApply: (edit: ContentEdits[number]) => void;
  onClose: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const canTranslate = languages.languages.length > 1;
  const [mode, setMode] = useState<Mode>(
    entity === "category" || initialField === "name" ? "translate" : "generate",
  );
  const [targetLanguage, setTarget] = useState(initialLanguage);
  const [sourceLanguage, setSource] = useState(
    languages.languages.find((language) => language !== initialLanguage) ?? "",
  );
  const [selectedFields, setSelectedFields] = useState<AiContentField[]>([
    initialField,
  ]);
  const [tone, setTone] = useState<Tone>("neutral");
  const [length, setLength] = useState<Length>("standard");
  const [review, setReview] = useState<{
    intent: Intent;
    preview: Preview;
  } | null>(null);
  const [draft, setDraft] = useState<Suggestion | null>(null);
  const [edited, setEdited] = useState<Partial<Record<AiContentField, string>>>(
    {},
  );
  const mutation = useMutation();
  const available = allowedFields(
    entity,
    mode,
    targetLanguage,
    canonicalLanguage,
  );
  const fields = selectedFields.filter((field) => available.includes(field));
  const path = `${base}/${entity === "article" ? "articles" : "categories"}/${encodeURIComponent(entityId)}/content-ai`;
  const options = preferenceOptions(L);
  const languageLabel = (language: string) =>
    `${languageName(language, locale)} (${language})`;
  const sourceLabel = (key: string) =>
    aiContentFields.includes(key as AiContentField)
      ? fieldLabel(key as AiContentField)
      : key === "manufacturer"
        ? L("Hersteller", "Manufacturer")
        : key === "brand"
          ? L("Marke", "Brand")
          : key === "category"
            ? L("Kategorie", "Category")
            : key;
  const proposal =
    draft &&
    articleContentFields.safeParse(
      Object.fromEntries(
        (review?.intent.fields ?? []).map((field) => [
          field,
          edited[field] !== undefined
            ? proposalValue(field, edited[field])
            : draft.fields[field],
        ]),
      ),
    );
  const close = () => {
    if (!mutation.pending) onClose();
  };
  async function prepare() {
    const intent = {
      mode,
      targetLanguage,
      fields,
      ...(mode === "translate" ? { sourceLanguage } : { tone, length }),
    };
    const preview = await mutation.run(async () => {
      try {
        return await post<Preview>(`${path}/preview`, intent);
      } catch (error) {
        throw new Error(message(error, L));
      }
    });
    if (preview) setReview({ intent, preview });
  }
  async function suggest() {
    if (!review) return;
    const { requestId, confirmation, expiresAt } = review.preview;
    const result = await mutation.run(async () => {
      try {
        return await post<Suggestion>(`${path}/suggest`, {
          ...review.intent,
          requestId,
          confirmation,
          expiresAt,
        });
      } catch (error) {
        throw new Error(message(error, L));
      }
    });
    if (result) setDraft(result);
  }

  return createPortal(
    <Modal
      title={L("KI-Textvorschlag", "AI text suggestion")}
      onClose={close}
      wide
    >
      <div className={styles.stack}>
        {!review && (
          <>
            {entity === "article" && canTranslate && (
              <Field>
                <FieldLabel htmlFor={`${id}-mode`}>
                  {L("Auftrag", "Task")}
                </FieldLabel>
                <select
                  id={`${id}-mode`}
                  className="input"
                  value={mode}
                  onChange={(event) =>
                    setMode(event.currentTarget.value as Mode)
                  }
                >
                  <option value="generate">
                    {L("Produkttext erstellen", "Draft product text")}
                  </option>
                  <option value="translate">
                    {L("Texte übersetzen", "Translate text")}
                  </option>
                </select>
              </Field>
            )}
            {mode === "translate" && (
              <Field>
                <FieldLabel htmlFor={`${id}-source`}>
                  {L("Ausgangssprache", "Source language")}
                </FieldLabel>
                <select
                  id={`${id}-source`}
                  className="input"
                  value={sourceLanguage}
                  onChange={(event) => setSource(event.currentTarget.value)}
                >
                  {languages.languages.map((language) => (
                    <option key={language} value={language}>
                      {languageLabel(language)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-target`}>
                {L("Zielsprache", "Target language")}
              </FieldLabel>
              <select
                id={`${id}-target`}
                className="input"
                value={targetLanguage}
                onChange={(event) => setTarget(event.currentTarget.value)}
              >
                {languages.languages.map((language) => (
                  <option key={language} value={language}>
                    {languageLabel(language)}
                  </option>
                ))}
              </select>
            </Field>
            <fieldset>
              <legend>{L("Textfelder", "Text fields")}</legend>
              <div className={styles.stack}>
                {available.map((field) => (
                  <label key={field} className={styles.actions}>
                    <input
                      type="checkbox"
                      checked={fields.includes(field)}
                      onChange={(event) =>
                        setSelectedFields(
                          event.currentTarget.checked
                            ? [...selectedFields, field]
                            : selectedFields.filter(
                                (selected) => selected !== field,
                              ),
                        )
                      }
                    />
                    {fieldLabel(field)}
                  </label>
                ))}
              </div>
            </fieldset>
            {mode === "generate" && (
              <>
                <Field>
                  <FieldLabel htmlFor={`${id}-tone`}>
                    {L("Tonalität", "Tone")}
                  </FieldLabel>
                  <select
                    id={`${id}-tone`}
                    className="input"
                    value={tone}
                    onChange={(event) =>
                      setTone(event.currentTarget.value as Tone)
                    }
                  >
                    {Object.entries(options.tone).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-length`}>
                    {L("Länge", "Length")}
                  </FieldLabel>
                  <select
                    id={`${id}-length`}
                    className="input"
                    value={length}
                    onChange={(event) =>
                      setLength(event.currentTarget.value as Length)
                    }
                  >
                    {Object.entries(options.length).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            <p className="field-hint">
              {L(
                "Der Vorschlag verwendet gespeicherte Quelldaten, die du vor dem KI-Aufruf prüfst.",
                "The suggestion uses saved source data that you review before the AI call.",
              )}
            </p>
          </>
        )}
        {review && !draft && (
          <>
            <h3>{L("Daten für den KI-Aufruf", "Data for the AI call")}</h3>
            <p>
              {review.intent.sourceLanguage &&
                `${languageLabel(review.intent.sourceLanguage)} → `}
              {languageLabel(review.intent.targetLanguage)} ·{" "}
              {review.intent.fields.map(fieldLabel).join(", ")}
            </p>
            <p>
              {review.preview.provider} · {review.preview.model} ·{" "}
              {L("Kostenobergrenze", "Cost limit")}{" "}
              {formatCost(review.preview.maximumCostMicros, locale)}
            </p>
            <dl className={styles.sources}>
              {review.preview.sources.map(({ label, value }) => (
                <div key={label}>
                  <dt>{sourceLabel(label)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {review && draft && (
          <>
            <p role="status">
              {L("Vorschlag für", "Suggestion for")}{" "}
              {languageLabel(review.intent.targetLanguage)} ·{" "}
              {formatCost(draft.costMicros, locale)}
            </p>
            {review.intent.fields.map((field) => {
              const value =
                edited[field] ?? suggestionText(draft.fields[field]);
              const source = review.preview.sources.find(
                ({ label }) => label === field,
              )?.value;
              return (
                <Field key={field}>
                  <FieldLabel htmlFor={`${id}-${field}`}>
                    {fieldLabel(field)}
                  </FieldLabel>
                  {source && (
                    <div className={styles.preview}>
                      <p className="field-hint">
                        {L("Gespeicherter Ausgangstext", "Saved source text")}
                      </p>
                      <p className={styles.sourceText}>{source}</p>
                    </div>
                  )}
                  {field === "name" ||
                  field === "seoTitle" ||
                  field === "seoDescription" ? (
                    <Input
                      id={`${id}-${field}`}
                      value={value}
                      maxLength={contentLimits[field]}
                      onChange={(event) =>
                        setEdited({
                          ...edited,
                          [field]: event.currentTarget.value,
                        })
                      }
                    />
                  ) : (
                    <Textarea
                      id={`${id}-${field}`}
                      value={value}
                      rows={4}
                      maxLength={
                        field === "longDescription"
                          ? contentLimits.richText
                          : field === "keywords"
                            ? undefined
                            : contentLimits[field]
                      }
                      onChange={(event) =>
                        setEdited({
                          ...edited,
                          [field]: event.currentTarget.value,
                        })
                      }
                    />
                  )}
                  {field === "keywords" && (
                    <p className="field-hint">
                      {L(
                        "Ein Suchbegriff pro Zeile.",
                        "One search term per line.",
                      )}
                    </p>
                  )}
                </Field>
              );
            })}
            <p className="field-hint">
              {L(
                "Die Übernahme ersetzt die gewählten Felder im Entwurf. Speichere den Entwurf nach deiner Prüfung.",
                "Applying replaces the selected fields in your draft. Save the draft after reviewing it.",
              )}
            </p>
            {proposal && !proposal.success && (
              <Alert kind="error">
                {L(
                  "Prüfe Länge und Format der bearbeiteten Vorschläge.",
                  "Review the format and length of the edited suggestions.",
                )}
              </Alert>
            )}
          </>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          {!review ? (
            <Button
              type="button"
              disabled={
                mutation.pending ||
                !fields.length ||
                (mode === "translate" && sourceLanguage === targetLanguage)
              }
              onClick={() => void prepare()}
            >
              {L("Vorschau prüfen", "Review preview")}
            </Button>
          ) : !draft ? (
            <>
              <Button
                type="button"
                disabled={mutation.pending}
                onClick={() => void suggest()}
              >
                {mutation.pending
                  ? L("Vorschlag wird erstellt …", "Generating suggestion…")
                  : L("KI-Aufruf bestätigen", "Confirm AI call")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => {
                  setReview(null);
                  mutation.clear();
                }}
              >
                {L("Auswahl ändern", "Change selection")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={!proposal?.success}
              onClick={() => {
                if (proposal?.success)
                  onApply({
                    locale: review.intent.targetLanguage,
                    fields: proposal.data,
                  });
              }}
            >
              {L("In Entwurf übernehmen", "Apply to draft")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={mutation.pending}
            onClick={close}
          >
            {draft
              ? L("Vorschlag verwerfen", "Discard suggestion")
              : L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
