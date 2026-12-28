"use client";

import { useId, useState } from "react";
import dynamic from "next/dynamic";
import { patch } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { languageName } from "@/platform/project-settings/catalog";
import { emptyDoc } from "../../../../../packages/content-doc/src/index.ts";
import {
  contentLimits,
  type ContentLanguageConfig,
  type VariantGroupContentFields,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import { localizedFieldLabel } from "./localized-content";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./localized-content.module.css";

const RichText = dynamic(() => import("@/platform/ui/content-rich-text"), { ssr: false });
const textFields = [
  "name",
  "shortDescription",
  "technicalDescription",
  "salesDescription",
  "purchaseDescription",
  "internalDescription",
  "seoTitle",
  "seoDescription",
] as const;
type Row = {
  locale: string;
  version: number;
  fields: VariantGroupContentFields;
};
type Content = { contentLanguages: ContentLanguageConfig; items: Row[] };

export function VariantGroupContentPanel({
  base,
  groupId,
  locale,
  editable,
}: {
  base: string;
  groupId: string;
  locale: Locale;
  editable: boolean;
}) {
  const id = useId();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const path = `${base}/variant-groups/${groupId}/content`;
  const loaded = useInventoryQuery<Content>(path);
  const [updates, setUpdates] = useState<Content>();
  const [language, setLanguage] = useState<string>();
  const [draft, setDraft] = useState<VariantGroupContentFields>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const view = updates ?? loaded.data;
  if (!view)
    return loaded.error ? (
      <InventoryRequestError
        error={loaded.error}
        locale={locale}
        retry={loaded.refresh}
      />
    ) : (
      <Loading
        label={L("Gruppentexte werden geladen …", "Loading group text…")}
      />
    );
  const selected = language ?? view.contentLanguages.defaultLanguage;
  const row = view.items.find(({ locale }) => locale === selected);
  const fields = { ...row?.fields, ...draft };
  const dirty = Object.keys(draft).length > 0;
  function change<Field extends keyof VariantGroupContentFields>(
    field: Field,
    value: VariantGroupContentFields[Field],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
    setSaved(false);
  }
  async function save() {
    setError(undefined);
    setSaving(true);
    try {
      const result = await patch<Content>(path, {
        locale: selected,
        version: row?.version ?? 0,
        fields: draft,
      });
      setUpdates(result);
      setDraft({});
      setSaved(true);
    } catch (problem) {
      setError(
        problem instanceof Error && "code" in problem
          ? String(problem.code)
          : "",
      );
    } finally {
      setSaving(false);
    }
  }
  const clear = (field: keyof VariantGroupContentFields) =>
    editable &&
    fields[field] != null && (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={saving}
        aria-label={`${L("Gruppenwert entfernen", "Remove group value")} · ${localizedFieldLabel(field, locale)}`}
        onClick={() => change(field, null)}
      >
        {L("Gruppenwert entfernen", "Remove group value")}
      </Button>
    );
  return (
    <div className={styles.stack}>
      <Field>
        <FieldLabel htmlFor={`${id}-language`}>
          {L("Sprache der Gruppentexte", "Group text language")}
        </FieldLabel>
        <select
          id={`${id}-language`}
          className="input"
          value={selected}
          disabled={dirty || saving}
          onChange={(event) => {
            setLanguage(event.currentTarget.value);
            setSaved(false);
          }}
        >
          {view.contentLanguages.languages.map((code) => (
            <option key={code} value={code}>
              {languageName(code, locale)} ({code})
            </option>
          ))}
        </select>
      </Field>
      {textFields.map((field) => (
        <Field key={field}>
          <FieldLabel htmlFor={`${id}-${field}`}>
            {localizedFieldLabel(field, locale)}
          </FieldLabel>
          <Textarea
            id={`${id}-${field}`}
            rows={field === "name" || field === "seoTitle" ? 1 : 2}
            value={fields[field] ?? ""}
            disabled={!editable || saving}
            maxLength={contentLimits[field]}
            onChange={(event) =>
              change(
                field,
                field === "name" && !event.currentTarget.value.trim()
                  ? null
                  : event.currentTarget.value,
              )
            }
          />
          {clear(field)}
        </Field>
      ))}
      <Field>
        <FieldLabel htmlFor={`${id}-long`}>
          {localizedFieldLabel("longDescription", locale)}
        </FieldLabel>
        <RichText
          id={`${id}-long`}
          key={selected}
          label={localizedFieldLabel("longDescription", locale)}
          value={fields.longDescription ?? emptyDoc()}
          editable={editable && !saving}
          onChange={(value) => change("longDescription", value)}
          L={L}
        />
        {clear("longDescription")}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-keywords`}>
          {L(
            "Suchbegriffe, durch Kommas getrennt",
            "Search terms, comma separated",
          )}
        </FieldLabel>
        <Input
          key={`${selected}-${row?.version ?? 0}`}
          id={`${id}-keywords`}
          defaultValue={fields.keywords?.join(", ") ?? ""}
          disabled={!editable || saving}
          onChange={(event) =>
            change(
              "keywords",
              event.currentTarget.value
                .split(",")
                .map((term) => term.trim())
                .filter(Boolean),
            )
          }
        />
        {clear("keywords")}
      </Field>
      {editable && (
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            {L("Gruppentexte speichern", "Save group text")}
          </Button>
          {dirty && (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setDraft({});
                setError(undefined);
              }}
            >
              {L("Änderungen verwerfen", "Discard changes")}
            </Button>
          )}
          {saved && <span role="status">{L("Gespeichert.", "Saved.")}</span>}
        </div>
      )}
      {error !== undefined && (
        <Alert kind="error">
          {error === "INVENTORY_VARIANT_CONTENT_VERSION_CONFLICT"
            ? L(
                "Diese Sprache wurde inzwischen geändert. Lade die Seite neu, um den aktuellen Stand abzurufen.",
                "This language changed. Reload the page to retrieve the latest version.",
              )
            : L(
                "Die Gruppentexte konnten nicht gespeichert werden.",
                "Group text could not be saved.",
              )}
        </Alert>
      )}
    </div>
  );
}
