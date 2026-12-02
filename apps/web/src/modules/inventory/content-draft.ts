import type { Locale } from "@/lib/i18n";
import { canonicalJson } from "../../../../../packages/content-doc/src/index.ts";
import type {
  ArticleContent,
  ArticleContentFields,
  ContentEdit,
} from "../../../../../packages/schemas/src/inventory-content.ts";

export type ContentFields = ArticleContentFields;
export type ContentField = keyof ContentFields;
export type ContentEdits = ContentEdit<ContentFields>[];

export function applyContentEdits(
  rows: readonly ArticleContent[],
  edits: ContentEdits,
): ArticleContent[] {
  const values = new Map(rows.map(({ locale, fields }) => [locale, fields]));
  for (const { locale, fields } of edits) {
    const next = { ...values.get(locale), ...fields };
    for (const field of Object.keys(next) as ContentField[]) {
      if (next[field] === null) delete next[field];
    }
    if (Object.keys(next).length) values.set(locale, next as ContentFields);
    else values.delete(locale);
  }
  return Array.from(values, ([locale, fields]) => ({ locale, fields }));
}

export function minimizeContentEdits(
  edits: ContentEdits,
  base: readonly ArticleContent[],
): ContentEdits {
  return edits.flatMap(({ locale, fields }) => {
    const persisted = base.find((row) => row.locale === locale)?.fields;
    const differences = Object.fromEntries(
      (Object.keys(fields) as ContentField[]).flatMap((field) => {
        const value = fields[field];
        return canonicalJson(value ?? null) ===
          canonicalJson(persisted?.[field] ?? null)
          ? []
          : [[field, value]];
      }),
    );
    return Object.keys(differences).length
      ? [{ locale, fields: differences }]
      : [];
  });
}

export function editContent(edits: ContentEdits, edit: ContentEdits[number]) {
  const previous = edits.find(({ locale }) => locale === edit.locale);
  return [
    ...edits.filter(({ locale }) => locale !== edit.locale),
    { locale: edit.locale, fields: { ...previous?.fields, ...edit.fields } },
  ];
}

export const contentSummaryFields = [
  "hasShortDescription",
  "hasLongDescription",
  "missingTranslations",
  "missingSeo",
] as const;
export type ArticleContentSummary = Record<
  (typeof contentSummaryFields)[number],
  boolean
>;
export type ArticleContentFilters = Partial<ArticleContentSummary> & {
  contentLocale?: string;
};

export function contentSummaryLabel(
  field: keyof ArticleContentSummary,
  locale: Locale,
) {
  const de = locale === "de";
  return {
    hasShortDescription: de
      ? "Kurzbeschreibung vorhanden"
      : "Has short description",
    hasLongDescription: de
      ? "Langbeschreibung vorhanden"
      : "Has long description",
    missingTranslations: de ? "Fehlende Übersetzungen" : "Missing translations",
    missingSeo: de ? "Fehlende SEO-Daten" : "Missing SEO data",
  }[field];
}
