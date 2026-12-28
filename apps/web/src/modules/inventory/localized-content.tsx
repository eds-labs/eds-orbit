"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { Locale } from "@/lib/i18n";
import { languageName } from "@/platform/project-settings/catalog";
import { manageHref } from "@/platform/settings-center/routes";
import {
  emptyDoc,
  plainText,
} from "../../../../../packages/content-doc/src/index.ts";
import {
  contentLimits,
  deduplicateContentSearchTerms,
  normalizeContentSlug,
  resolveLocalizedField,
  resolveLocalizedName,
  resolveVariantContentField,
  type ArticleContent,
  type ContentLanguageConfig,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import { useInventoryAccess } from "./access";
import {
  aiContentFields,
  ContentAiDialog,
  type AiContentField,
} from "./content-ai-dialog";
import { useInventoryQuery } from "./use-inventory-query";
import { InventoryRequestError } from "./inventory-request-error";
import type {
  ContentEdits,
  ContentField,
  ContentFields,
} from "./content-draft";
import styles from "./localized-content.module.css";

const RichText = dynamic(() => import("@/platform/ui/content-rich-text"), {
  ssr: false,
  loading: () => <Loading />,
});

type Localize = (de: string, en: string) => string;

export function localizedFieldLabel(
  field: ContentField,
  locale: Locale,
): string {
  const de = locale === "de";
  return {
    name: de ? "Übersetzte Bezeichnung" : "Translated name",
    shortDescription: de ? "Kurzbeschreibung" : "Short description",
    longDescription: de ? "Langbeschreibung" : "Long description",
    technicalDescription: de
      ? "Technische Beschreibung"
      : "Technical description",
    salesDescription: de ? "Verkaufsbeschreibung" : "Sales description",
    purchaseDescription: de ? "Einkaufsbeschreibung" : "Purchasing description",
    internalDescription: de
      ? "Interne Artikelbeschreibung"
      : "Internal article description",
    keywords: de ? "Suchbegriffe" : "Search terms",
    seoTitle: de ? "SEO-Titel" : "SEO title",
    seoDescription: de ? "Meta-Beschreibung" : "Meta description",
    slug: de ? "URL-Slug" : "URL slug",
  }[field];
}

export function contentErrorMessage(code: string, locale: Locale): string {
  const de = locale === "de";
  switch (code) {
    case "CONTENT_SLUG_CONFLICT":
      return de
        ? "Der URL-Slug ist in dieser Sprache bereits vergeben."
        : "This URL slug is already in use for this language.";
    case "CONTENT_LANGUAGE_DISABLED":
    case "CONTENT_LANGUAGE_INACTIVE":
    case "CONTENT_LANGUAGE_INVALID":
      return de
        ? "Mindestens eine Inhaltssprache ist im Projekt nicht mehr aktiv."
        : "At least one content language is no longer active in this project.";
    case "CONTENT_CANONICAL_NAME_CONFLICT":
    case "CONTENT_CANONICAL_NAME":
      return de
        ? "Bearbeite die kanonische Bezeichnung in den Stammdaten."
        : "Edit the canonical name in the master data.";
    default:
      return de
        ? "Prüfe Format und Länge der Texte. Dein Entwurf ist erhalten."
        : "Review the format and length of the texts. Your draft is still here.";
  }
}

const articleDescriptions = [
  "technicalDescription",
  "salesDescription",
  "purchaseDescription",
  "internalDescription",
] as const;

const emptyDescription = emptyDoc();

function present(value: ContentFields[ContentField]) {
  if (typeof value === "string") return Boolean(value.trim());
  if (Array.isArray(value)) return Boolean(value.length);
  return value == null ? false : Boolean(plainText(value).trim());
}

function SearchTermField({
  id,
  value,
  disabled,
  onChange,
  L,
}: {
  id: string;
  value: string[];
  disabled: boolean;
  onChange: (value: string[]) => void;
  L: Localize;
}) {
  const [term, setTerm] = useState("");
  const add = () => {
    if (!term.trim() || value.length >= contentLimits.keywords) return;
    onChange(deduplicateContentSearchTerms([...value, term]));
    setTerm("");
  };
  return (
    <div className={styles.stack}>
      {value.length > 0 && (
        <ul
          className={styles.terms}
          aria-label={L("Gespeicherte Suchbegriffe", "Entered search terms")}
        >
          {value.map((term) => (
            <li className={styles.term} key={term}>
              <span>{term}</span>
              {!disabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={L(
                    `Suchbegriff ${term} entfernen`,
                    `Remove search term ${term}`,
                  )}
                  onClick={() =>
                    onChange(value.filter((current) => current !== term))
                  }
                >
                  ×
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        <Input
          id={id}
          value={term}
          disabled={disabled || value.length >= contentLimits.keywords}
          maxLength={contentLimits.keyword}
          onChange={(event) => setTerm(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        {!disabled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!term.trim() || value.length >= contentLimits.keywords}
            onClick={add}
          >
            {L("Hinzufügen", "Add")}
          </Button>
        )}
      </div>
      <p className="field-hint">
        {L(
          "Zum Beispiel Synonyme, alternative Produktbezeichnungen oder Herstellerbegriffe.",
          "Examples include synonyms, alternative product names and manufacturer terms.",
        )}
      </p>
    </div>
  );
}

function SlugAvailability({
  base,
  entity,
  entityId,
  contentLocale,
  value,
  disabled,
  locale,
  L,
}: {
  base: string;
  entity: "article" | "category";
  entityId?: string;
  contentLocale: string;
  value: string;
  disabled: boolean;
  locale: Locale;
  L: Localize;
}) {
  const [queried, setQueried] = useState<string>();
  const checkPath =
    queried === value && value
      ? `${base}/content-slug?${new URLSearchParams({ entity, locale: contentLocale, value, ...(entityId ? { id: entityId } : {}) })}`
      : null;
  const check = useInventoryQuery<{ slug: string; available: boolean }>(
    checkPath,
  );
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || check.loading || !normalizeContentSlug(value)}
        onClick={() =>
          queried === value ? check.refresh() : setQueried(value)
        }
      >
        {check.loading
          ? L("Wird geprüft …", "Checking…")
          : L("Slug prüfen", "Check slug")}
      </Button>
      {check.fresh && (
        <span role="status">
          {check.fresh.available
            ? L("Slug verfügbar", "Slug available")
            : L("Slug bereits vergeben", "Slug already in use")}
        </span>
      )}
      {check.error && (
        <InventoryRequestError
          error={check.error}
          locale={locale}
          retry={check.refresh}
        />
      )}
    </>
  );
}

export function LocalizedContentFields({
  base,
  entity,
  entityId,
  id,
  locale,
  languages,
  name,
  setName,
  canonicalNameEditable = true,
  rows,
  persistedRows,
  inheritedRows,
  editable,
  quick,
  onChange,
  errorField,
  errorLocale,
}: {
  base: string;
  entity: "article" | "category";
  entityId?: string;
  id: string;
  locale: Locale;
  languages: ContentLanguageConfig;
  name: string;
  setName: (value: string) => void;
  canonicalNameEditable?: boolean;
  rows: readonly ArticleContent[];
  persistedRows: readonly ArticleContent[];
  inheritedRows?: readonly ArticleContent[];
  editable: boolean;
  quick?: boolean;
  onChange: (edit: ContentEdits[number]) => void;
  errorField?: ContentField;
  errorLocale?: string;
}) {
  const { project, isOwner } = useWorkspace();
  const { settings } = useInventoryAccess();
  const [aiField, setAiField] = useState<AiContentField>();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [requested, setRequested] = useState(
    errorLocale ?? languages.defaultLanguage,
  );
  const [handledErrorLocale, setHandledErrorLocale] = useState(errorLocale);
  if (errorLocale !== handledErrorLocale) {
    setHandledErrorLocale(errorLocale);
    if (errorLocale) setRequested(errorLocale);
  }
  const contentLocale = languages.languages.includes(requested)
    ? requested
    : languages.defaultLanguage;
  const canonicalLanguage =
    languages.canonicalNameLanguage ?? languages.defaultLanguage;
  const establishedDefaultTranslation =
    !languages.canonicalNameLanguage &&
    persistedRows.some(
      (row) => row.locale === canonicalLanguage && row.fields.name != null,
    );
  const canonicalEditor =
    contentLocale === canonicalLanguage && !establishedDefaultTranslation;
  const fields =
    rows.find(({ locale }) => locale === contentLocale)?.fields ?? {};
  const effective = <Field extends Exclude<ContentField, "name">>(field: Field) =>
    inheritedRows && field !== "slug"
      ? resolveVariantContentField(rows, inheritedRows, field, contentLocale, languages.defaultLanguage)
      : resolveLocalizedField(rows, field, contentLocale, languages.defaultLanguage);
  const localName = resolveLocalizedName(rows, contentLocale, languages, name);
  const effectiveName = inheritedRows
    ? resolveVariantContentField(
        languages.canonicalNameLanguage ? [{ locale: languages.canonicalNameLanguage, fields: { name } }, ...rows] : rows,
        inheritedRows, "name", contentLocale, languages.defaultLanguage,
      )
    : localName;
  const saveField = <Field extends ContentField>(
    field: Field,
    value: ContentFields[Field],
  ) => onChange({ locale: contentLocale, fields: { [field]: value } });
  const resultName = canonicalEditor ? name : (effectiveName.value ?? name);
  const summary = effective("shortDescription").value;
  const long = effective("longDescription").value;
  const suggestedDescription = (summary || (long && plainText(long)) || "")
    .replace(/\s+/gu, " ")
    .trim();
  const currentSlug = fields.slug ?? "";
  const resultSlug = normalizeContentSlug(effective("slug").value ?? "");
  const languageLabel = (code: string) =>
    `${languageName(code, locale)} (${code})`;
  const meta = ["seoTitle", "seoDescription"] as const;
  const sectionsId = `${id}-language`;

  function aiAction(field: ContentField) {
    if (
      !editable ||
      quick ||
      !entityId ||
      !isOwner ||
      !settings ||
      !aiContentFields.includes(field as AiContentField)
    )
      return null;
    if (
      (entity === "category" || field === "name") &&
      languages.languages.length < 2
    )
      return null;
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`${L("KI-Vorschlag", "AI suggestion")} · ${localizedFieldLabel(field, locale)}`}
        onClick={() => setAiField(field as AiContentField)}
      >
        {L("KI-Vorschlag", "AI suggestion")}
      </Button>
    );
  }

  function fieldStatus(
    field: ContentField,
    empty: ContentFields[ContentField],
  ) {
    const value = fields[field];
    const resolved = field === "name" ? effectiveName : effective(field);
    return (
      <div className={styles.actions}>
        <span className="field-hint">
          {value == null
            ? resolved.source === "group_requested" || resolved.source === "group_default"
              ? L("Von Variantengruppe geerbt", "Inherited from variant group")
              : resolved.source === "project_default"
              ? L(
                  "Verwendet den Wert der Projektstandardsprache.",
                  "Uses the project default language value.",
                )
              : resolved.source === "canonical"
                ? L(
                    "Verwendet die kanonische Bezeichnung.",
                    "Uses the canonical name.",
                  )
                : L("Fehlt in dieser Sprache.", "Missing in this language.")
            : !present(value)
              ? L("Bewusst leer", "Intentionally blank")
              : inheritedRows ? L("Individueller Wert", "Individual value") : null}
        </span>
        {value == null && (resolved.source === "group_requested" || resolved.source === "group_default") &&
          field === "longDescription" && (
            <p className="field-hint">{effective("longDescription").value && plainText(effective("longDescription").value!)}</p>
          )}
        {editable && value != null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`${L("Auf Sprachfallback zurücksetzen", "Reset to language fallback")} · ${localizedFieldLabel(field, locale)}`}
            onClick={() => saveField(field, null)}
          >
            {L("Auf Sprachfallback zurücksetzen", "Reset to language fallback")}
          </Button>
        )}
        {editable && value == null && empty !== undefined && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`${L("Leer übernehmen", "Set explicitly blank")} · ${localizedFieldLabel(field, locale)}`}
            onClick={() => saveField(field, empty)}
          >
            {L("Leer übernehmen", "Set explicitly blank")}
          </Button>
        )}
      </div>
    );
  }

  function description(
    field: "shortDescription" | (typeof articleDescriptions)[number],
  ) {
    const fieldId = `${id}-${field}`;
    return (
      <Field key={field}>
        <FieldLabel htmlFor={fieldId}>
          {localizedFieldLabel(field, locale)}
        </FieldLabel>
        <Textarea
          id={fieldId}
          disabled={!editable}
          rows={quick ? 2 : 3}
          value={
            fields[field] ?? (!editable ? (effective(field).value ?? "") : "")
          }
          placeholder={
            fields[field] == null ? effective(field).value : undefined
          }
          maxLength={contentLimits[field]}
          aria-invalid={errorField === field || undefined}
          onChange={(event) => saveField(field, event.currentTarget.value)}
        />
        {fieldStatus(field, "")}
        {aiAction(field)}
      </Field>
    );
  }

  return (
    <div className={styles.stack}>
      {aiField && entityId && (
        <ContentAiDialog
          base={base}
          entity={entity}
          entityId={entityId}
          locale={locale}
          languages={languages}
          canonicalLanguage={
            establishedDefaultTranslation ? undefined : canonicalLanguage
          }
          initialLanguage={contentLocale}
          initialField={aiField}
          fieldLabel={(field) => localizedFieldLabel(field, locale)}
          onApply={(edit) => {
            onChange(edit);
            setRequested(edit.locale);
            setAiField(undefined);
          }}
          onClose={() => setAiField(undefined)}
        />
      )}
      <Field>
        <FieldLabel htmlFor={sectionsId}>
          {L("Inhaltssprache", "Content language")}
        </FieldLabel>
        <select
          id={sectionsId}
          className="input"
          value={contentLocale}
          onChange={(event) => setRequested(event.currentTarget.value)}
        >
          {languages.languages.map((code) => (
            <option key={code} value={code}>
              {languageLabel(code)}
              {code === languages.defaultLanguage
                ? L(" · Projektstandard", " · Project default")
                : ""}
            </option>
          ))}
        </select>
        {isOwner && (
          <Link
            className="text-link"
            target="_blank"
            rel="noopener noreferrer"
            href={manageHref(
              { kind: "project", projectId: project.id },
              "profile",
            )}
          >
            {L(
              "Projektsprachen verwalten (neuer Tab)",
              "Manage project languages (new tab)",
            )}
          </Link>
        )}
      </Field>
      {!quick && (
        <ul
          className={styles.languages}
          aria-label={L("Übersetzungsstatus", "Translation status")}
        >
          {languages.languages.map((code) => {
            const row = rows.find(({ locale }) => locale === code)?.fields;
            const hasName =
              (code === canonicalLanguage && !establishedDefaultTranslation) ||
              present(row?.name);
            const complete =
              hasName &&
              present(row?.shortDescription) &&
              present(row?.longDescription);
            return (
              <li key={code}>
                <Badge tone={complete ? "success" : "neutral"}>
                  {languageLabel(code)} ·{" "}
                  {complete
                    ? L("Vollständig", "Complete")
                    : hasName ||
                        present(row?.shortDescription) ||
                        present(row?.longDescription)
                      ? L("Unvollständig", "Incomplete")
                      : L("Fehlt", "Missing")}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>
          {canonicalEditor
            ? L("Kanonische Bezeichnung", "Canonical name")
            : localizedFieldLabel("name", locale)}
        </FieldLabel>
        <Input
          id={`${id}-name`}
          disabled={!editable || (canonicalEditor && !canonicalNameEditable)}
          value={
            canonicalEditor
              ? name
              : (fields.name ?? (!editable ? resultName : ""))
          }
          placeholder={
            !canonicalEditor && fields.name == null ? resultName : undefined
          }
          maxLength={canonicalEditor ? 500 : contentLimits.name}
          aria-invalid={errorField === "name" || undefined}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (canonicalEditor) setName(value);
            else saveField("name", value.trim() ? value : null);
          }}
        />
        {canonicalEditor && !languages.canonicalNameLanguage && (
          <div className={styles.actions}>
            <p className="field-hint">
              {fields.name != null
                ? L(
                    "Die Sprache wird beim Speichern zugeordnet.",
                    "The language is assigned on save.",
                  )
                : L(
                    "Der bisherigen Bezeichnung ist keine Sprache zugeordnet.",
                    "The existing name has no assigned language.",
                  )}
            </p>
            {editable && fields.name == null && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  !name.trim() || name.trim().length > contentLimits.name
                }
                onClick={() => saveField("name", name.trim())}
              >
                {L("Sprache zuordnen", "Assign language")}
              </Button>
            )}
          </div>
        )}
        {!canonicalEditor && (
          <>
            {fieldStatus("name", undefined)}
            {aiAction("name")}
          </>
        )}
      </Field>
      {description("shortDescription")}
      <Field>
        <FieldLabel htmlFor={`${id}-longDescription`}>
          {localizedFieldLabel("longDescription", locale)}
        </FieldLabel>
        <RichText
          id={`${id}-longDescription`}
          key={contentLocale}
          label={localizedFieldLabel("longDescription", locale)}
          value={
            fields.longDescription ??
            (!editable ? effective("longDescription").value : undefined) ??
            emptyDescription
          }
          editable={editable}
          onChange={(value) => saveField("longDescription", value)}
          L={L}
        />
        {fieldStatus("longDescription", emptyDescription)}
        {aiAction("longDescription")}
      </Field>
      {entity === "article" &&
        (quick ? (["salesDescription"] as const) : articleDescriptions).map(
          description,
        )}
      {!quick && entity === "article" && (
        <Field>
          <FieldLabel htmlFor={`${id}-keywords`}>
            {localizedFieldLabel("keywords", locale)}
          </FieldLabel>
          <SearchTermField
            key={contentLocale}
            id={`${id}-keywords`}
            value={
              fields.keywords ??
              (!editable ? effective("keywords").value : undefined) ??
              []
            }
            disabled={!editable}
            onChange={(value) => saveField("keywords", value)}
            L={L}
          />
          {fieldStatus("keywords", [])}
          {aiAction("keywords")}
        </Field>
      )}
      {!quick && (
        <section className={styles.stack} aria-labelledby={`${id}-seo-heading`}>
          <h3 id={`${id}-seo-heading`}>SEO</h3>
          {meta.map((field) => {
            const value =
              fields[field] ??
              (!editable ? (effective(field).value ?? "") : "");
            const fieldId = `${id}-${field}`;
            const suggested =
              field === "seoTitle" ? resultName : suggestedDescription;
            return (
              <Field key={field}>
                <FieldLabel htmlFor={fieldId}>
                  {localizedFieldLabel(field, locale)}
                </FieldLabel>
                <Input
                  id={fieldId}
                  disabled={!editable}
                  value={value}
                  maxLength={contentLimits[field]}
                  aria-describedby={`${fieldId}-counter`}
                  aria-invalid={errorField === field || undefined}
                  placeholder={
                    fields[field] == null ? effective(field).value : undefined
                  }
                  onChange={(event) =>
                    saveField(field, event.currentTarget.value)
                  }
                />
                <p id={`${fieldId}-counter`} className="field-hint">
                  {L(
                    `${value.length} Zeichen · Orientierung: ${field === "seoTitle" ? "50–60" : "120–160"}`,
                    `${value.length} characters · Guideline: ${field === "seoTitle" ? "50–60" : "120–160"}`,
                  )}
                </p>
                {fieldStatus(field, "")}
                <div className={styles.actions}>
                  {editable && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!suggested}
                      onClick={() =>
                        saveField(
                          field,
                          suggested.slice(0, contentLimits[field]),
                        )
                      }
                    >
                      {field === "seoTitle"
                        ? L("Bezeichnung übernehmen", "Use name")
                        : L("Produkttext übernehmen", "Use description")}
                    </Button>
                  )}
                  {aiAction(field)}
                </div>
              </Field>
            );
          })}
          <Field>
            <FieldLabel htmlFor={`${id}-slug`}>
              {localizedFieldLabel("slug", locale)}
            </FieldLabel>
            <Input
              id={`${id}-slug`}
              disabled={!editable}
              value={
                fields.slug ??
                (!editable ? (effective("slug").value ?? "") : "")
              }
              maxLength={contentLimits.slug * 2}
              aria-invalid={errorField === "slug" || undefined}
              onChange={(event) => saveField("slug", event.currentTarget.value)}
            />
            {fieldStatus("slug", "")}
            {editable && (
              <div className={styles.actions}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!normalizeContentSlug(resultName)}
                  onClick={() =>
                    saveField("slug", normalizeContentSlug(resultName))
                  }
                >
                  {L("Slug aus Bezeichnung bilden", "Generate slug from name")}
                </Button>
                <SlugAvailability
                  key={contentLocale}
                  base={base}
                  entity={entity}
                  entityId={entityId}
                  contentLocale={contentLocale}
                  value={currentSlug}
                  disabled={!editable}
                  locale={locale}
                  L={L}
                />
              </div>
            )}
          </Field>
          <section
            aria-labelledby={`${id}-preview-heading`}
            className={styles.preview}
          >
            <h4 id={`${id}-preview-heading`}>
              {L("Suchergebnis-Vorschau", "Search result preview")}
            </h4>
            {resultSlug && (
              <p className="field-hint">
                /{contentLocale}/{resultSlug}
              </p>
            )}
            <p className={styles.previewTitle}>
              {effective("seoTitle").value ?? resultName}
            </p>
            <p>{effective("seoDescription").value ?? suggestedDescription}</p>
          </section>
        </section>
      )}
    </div>
  );
}
