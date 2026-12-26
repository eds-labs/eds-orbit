import { Disclosure } from "@/components/ui/disclosure";
import { ArticleGroupFilters } from "./article-group-filters";
import type { StudioTableFilterState } from "../../../../../packages/studio/src/table.ts";
import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { ArticleRow } from "./api";
import {
  articleMediaBooleanFilters,
  mediaBytes,
  mediaFilterLabel,
  mediaRoleLabel,
  mediaRoles,
  type ArticleMediaFilters,
  type DocumentRole,
} from "./media-api";
import styles from "./inventory.module.css";
import mediaStyles from "./media-panel.module.css";

export function MainArticleImage({
  base,
  row,
  size = "default",
}: {
  base: string;
  row: ArticleRow;
  size?: "default" | "small" | "medium";
}) {
  const image = row.mediaSummary?.mainImage;
  const [width, height] = size === "small" ? [40, 34] : size === "medium" ? [76, 62] : [52, 44];
  if (!image) return "—";
  return (
    // Authenticated and version-bound derivative, served directly by Inventory.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={mediaStyles.listThumbnail}
      src={mediaBytes(
        `${base}/articles/${row.id}/effective-media`,
        image.assignmentId,
        image.versionId,
        "thumbnail",
      )}
      alt={image.decorative ? "" : (image.alt ?? "")}
      loading="lazy"
      width={width}
      height={height}
    />
  );
}

export function InventoryMediaFilter({
  value,
  locale,
  languages,
  selectedLanguage,
  onLanguage,
  onChange,
  initiallyOpen,
  studioFilters,
}: {
  value: ArticleMediaFilters;
  locale: Locale;
  languages: { value: string; label: string }[];
  selectedLanguage: string;
  onLanguage: (language: string) => void;
  initiallyOpen?: boolean;
  studioFilters?: readonly StudioTableFilterState[];
  onChange: (filters: ArticleMediaFilters) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  return (
    <Disclosure
      open={initiallyOpen}
      title={L("Medien und Dokumente filtern", "Filter media and documents")}
    >
      <div className={styles.filters}>
        <ArticleGroupFilters filters={studioFilters} groupClassName={styles.filters} locale={locale}>
        <Field key="contentLocale">
          <FieldLabel htmlFor={id + "-language"}>
            {L("Sprache für Alt-Texte", "Alt text language")}
          </FieldLabel>
          <select
            id={id + "-language"}
            className="input"
            value={selectedLanguage}
            onChange={(event) => onLanguage(event.currentTarget.value)}
          >
            {languages.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {articleMediaBooleanFilters.map((field) => (
          <Field key={field}>
            <FieldLabel htmlFor={id + "-" + field}>
              {mediaFilterLabel(field, locale)}
            </FieldLabel>
            <select
              id={id + "-" + field}
              className="input"
              value={value[field] === undefined ? "" : String(value[field])}
              onChange={(event) =>
                onChange({
                  ...value,
                  [field]:
                    event.currentTarget.value === ""
                      ? undefined
                      : event.currentTarget.value === "true",
                })
              }
            >
              <option value="">{L("Alle", "All")}</option>
              <option value="true">{L("Ja", "Yes")}</option>
              <option value="false">{L("Nein", "No")}</option>
            </select>
          </Field>
        ))}
        <Field key="mediaDocumentType">
          <FieldLabel htmlFor={id + "-document"}>
            {L("Dokumenttyp", "Document type")}
          </FieldLabel>
          <select
            id={id + "-document"}
            className="input"
            value={value.mediaDocumentType ?? ""}
            onChange={(event) => {
              const type = event.currentTarget.value as DocumentRole | "";
              onChange({
                ...value,
                mediaDocumentType: type || undefined,
                ...(type === "" && { mediaDocumentMissing: undefined }),
              });
            }}
          >
            <option value="">
              {L("Alle Dokumenttypen", "All document types")}
            </option>
            {mediaRoles.document.map((role) => (
              <option key={role} value={role}>
                {mediaRoleLabel(role, locale)}
              </option>
            ))}
          </select>
        </Field>
        <Field key="mediaDocumentMissing">
          <FieldLabel htmlFor={id + "-document-missing"}>
            {L("Dokumentstatus im Artikel", "Document status on article")}
          </FieldLabel>
          <select
            id={id + "-document-missing"}
            className="input"
            disabled={!value.mediaDocumentType}
            value={value.mediaDocumentMissing ? "missing" : "present"}
            onChange={(event) =>
              onChange({
                ...value,
                mediaDocumentMissing:
                  event.currentTarget.value === "missing" || undefined,
              })
            }
          >
            <option value="present">{L("Vorhanden", "Present")}</option>
            <option value="missing">{L("Fehlt", "Missing")}</option>
          </select>
        </Field>
        </ArticleGroupFilters>
      </div>
    </Disclosure>
  );
}
