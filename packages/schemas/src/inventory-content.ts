import { z } from "zod";
import {
  ORBIT_DOC_SCHEMA,
  ORBIT_DOC_VERSION,
  canonicalize,
  type Block,
  type OrbitDoc,
  validateOrbitDoc,
} from "../../content-doc/src/index.ts";
import { languageCode, MAX_CONTENT_LANGUAGES } from "./project-settings.ts";

export const contentLimits = {
  name: 240,
  shortDescription: 2_000,
  technicalDescription: 12_000,
  salesDescription: 12_000,
  purchaseDescription: 2_000,
  internalDescription: 12_000,
  seoTitle: 300,
  seoDescription: 1_000,
  slug: 120,
  keywords: 40,
  keyword: 100,
  richBytes: 64_000,
  richBlocks: 200,
  richText: 24_000,
} as const;

/** Fold Latin accents for internal search while preserving other scripts. */
export function normalizeContentSearch(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/\p{Script=Latin}\p{M}*/gu, (letter) =>
      letter.normalize("NFD").replace(/\p{M}/gu, ""),
    )
    .replace(/\s+/gu, " ")
    .trim();
}

/** Keep letters, combining marks and digits across scripts, with hyphen separators. */
export function normalizeContentSlug(value: string): string {
  const clean = normalizeContentSearch(value)
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^[\p{M}-]+|-+$/gu, "");
  return Array.from(clean)
    .slice(0, contentLimits.slug)
    .join("")
    .replace(/-+$/u, "");
}

const inlineText = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]*$/u);
const boundedText = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/u);

export const contentSearchTerms = z
  .array(inlineText(contentLimits.keyword).trim().min(1))
  .max(contentLimits.keywords);

export function deduplicateContentSearchTerms(
  terms: readonly string[],
): string[] {
  const seen = new Set<string>();
  return terms.flatMap((term) => {
    const normalized = normalizeContentSearch(term);
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    return [term.trim().replace(/\s+/gu, " ")];
  });
}

function supportedRichBlocks(
  blocks: readonly Block[],
  limits: { blocks: number; text: number },
): boolean {
  for (const block of blocks) {
    limits.blocks++;
    switch (block.type) {
      case "heading":
      case "paragraph":
        for (const inline of block.content) {
          if (
            "text" in inline &&
            /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(inline.text)
          ) {
            return false;
          }
          limits.text += "text" in inline ? inline.text.length : 1;
        }
        break;
      case "list":
        if (!block.items.every((item) => supportedRichBlocks(item, limits)))
          return false;
        break;
      default:
        return false;
    }
    if (
      limits.blocks > contentLimits.richBlocks ||
      limits.text > contentLimits.richText
    )
      return false;
  }
  return true;
}

/** Store a restricted OrbitDoc, never editor HTML or external assets. */
export const richContent = z
  .strictObject({
    schema: z.literal(ORBIT_DOC_SCHEMA),
    version: z.literal(ORBIT_DOC_VERSION),
    blocks: z.array(z.unknown()).max(contentLimits.richBlocks),
  })
  .superRefine((value, ctx) => {
    const serialized = new TextEncoder().encode(JSON.stringify(value));
    if (serialized.length > contentLimits.richBytes) {
      ctx.addIssue({
        code: "custom",
        message: "Rich text exceeds the byte limit",
      });
      return;
    }
    const validation = validateOrbitDoc(value);
    for (const problem of validation.problems) {
      ctx.addIssue({ code: "custom", path: ["blocks"], message: problem.code });
    }
    if (
      validation.valid &&
      !supportedRichBlocks(value.blocks as Block[], { blocks: 0, text: 0 })
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks"],
        message: "Unsupported block or content size",
      });
    }
  }) as unknown as z.ZodType<OrbitDoc>;

export function canonicalizeContentDocument(doc: OrbitDoc): OrbitDoc {
  return canonicalize(doc);
}

const slug = inlineText(contentLimits.slug * 2).refine(
  (value) => !value.trim() || Boolean(normalizeContentSlug(value)),
  "Enter a slug containing a letter or digit",
);
const commonFields = {
  name: inlineText(contentLimits.name).trim().min(1).nullish(),
  shortDescription: boundedText(contentLimits.shortDescription).nullish(),
  longDescription: richContent.nullish(),
  seoTitle: inlineText(contentLimits.seoTitle).nullish(),
  seoDescription: inlineText(contentLimits.seoDescription).nullish(),
  slug: slug.nullish(),
};
export const categoryContentFields = z.strictObject(commonFields);
export const articleContentFields = z.strictObject({
  ...commonFields,
  technicalDescription: boundedText(
    contentLimits.technicalDescription,
  ).nullish(),
  salesDescription: boundedText(contentLimits.salesDescription).nullish(),
  purchaseDescription: boundedText(contentLimits.purchaseDescription).nullish(),
  internalDescription: boundedText(contentLimits.internalDescription).nullish(),
  keywords: contentSearchTerms.nullish(),
});

export const variantGroupContentFields = articleContentFields.omit({ slug: true });
export type VariantGroupContentFields = z.infer<typeof variantGroupContentFields>;

export type CategoryContentFields = z.infer<typeof categoryContentFields>;
export type ArticleContentFields = z.infer<typeof articleContentFields>;
export type ContentEdit<Fields> = { locale: string; fields: Fields };
export type ArticleContent = ContentEdit<ArticleContentFields>;
export type CategoryContent = ContentEdit<CategoryContentFields>;

export const contentLanguageConfig = z.strictObject({
  defaultLanguage: languageCode,
  languages: z.array(languageCode).min(1).max(MAX_CONTENT_LANGUAGES),
  canonicalNameLanguage: languageCode.nullish(),
});
export type ContentLanguageConfig = z.infer<typeof contentLanguageConfig>;

export const articleContentRow = z.strictObject({
  locale: languageCode,
  fields: articleContentFields,
});
export const variantGroupContentRow = z.strictObject({
  locale: languageCode,
  fields: variantGroupContentFields,
});
export const variantContentRevision = z.string().regex(/^[0-9a-f]{64}$/);
export const articleVariantGroupContent = z.strictObject({
  groupId: z.uuid(),
  revision: variantContentRevision,
  items: z.array(variantGroupContentRow),
});
export const variantGroupContentView = z.strictObject({
  contentLanguages: contentLanguageConfig,
  items: z.array(variantGroupContentRow.extend({ version: z.int().positive() })),
});
export const patchVariantGroupContentInput = variantGroupContentRow.extend({
  version: z.int().min(0).max(2147483646),
}).refine(({ fields }) => Object.keys(fields).length > 0, "Supply at least one field");

export const categoryContentRow = z.strictObject({
  locale: languageCode,
  fields: categoryContentFields,
});

const uniqueLocales = (rows: readonly { locale: string }[]) =>
  new Set(rows.map(({ locale }) => locale)).size === rows.length;

export const articleContentEdits = z
  .array(articleContentRow)
  .max(MAX_CONTENT_LANGUAGES)
  .refine(uniqueLocales, "Send each language once");
export const categoryContentEdits = z
  .array(categoryContentRow)
  .max(MAX_CONTENT_LANGUAGES)
  .refine(uniqueLocales, "Send each language once");

type LocalizedValue<Value> =
  | {
      value: NonNullable<Value>;
      source: "requested" | "project_default" | "canonical";
    }
  | { value: undefined; source: "missing" };

/** Null and absent continue the chain. Empty text, documents and lists stop it. */
export function resolveLocalizedField<Fields, Field extends keyof Fields>(
  rows: readonly ContentEdit<Fields>[],
  field: Field,
  requested: string,
  projectDefault: string,
  canonical?: Fields[Field],
): LocalizedValue<Fields[Field]> {
  const requestedValue = rows.find(({ locale }) => locale === requested)
    ?.fields[field];
  if (requestedValue != null)
    return { value: requestedValue, source: "requested" };
  const defaultValue = rows.find(({ locale }) => locale === projectDefault)
    ?.fields[field];
  if (defaultValue != null)
    return { value: defaultValue, source: "project_default" };
  if (canonical != null) return { value: canonical, source: "canonical" };
  return { value: undefined, source: "missing" };
}

/** Prefer the requested language, then the project default. Within each, the child wins. */
export function resolveVariantContentField<Fields, Field extends keyof Fields>(
  rows: readonly ContentEdit<Fields>[],
  groupRows: readonly ContentEdit<Fields>[],
  field: Field,
  requested: string,
  projectDefault: string,
) {
  const sources = [
    [rows, requested, "requested"],
    [groupRows, requested, "group_requested"],
    [rows, projectDefault, "project_default"],
    [groupRows, projectDefault, "group_default"],
  ] as const;
  for (const [sourceRows, locale, source] of sources) {
    const value = sourceRows.find((row) => row.locale === locale)?.fields[field];
    if (value != null) return { value, source };
  }
  return { value: undefined, source: "missing" } as const;
}

export function resolveVariantContentName(
  rows: readonly ContentEdit<Pick<ArticleContentFields, "name">>[],
  groupRows: readonly ContentEdit<Pick<ArticleContentFields, "name">>[],
  requested: string,
  config: ContentLanguageConfig,
  canonical: string,
) {
  const bound = config.canonicalNameLanguage;
  const localRows = bound ? [{ locale: bound, fields: { name: canonical } }, ...rows] : rows;
  const result = resolveVariantContentField(localRows, groupRows, "name", requested, config.defaultLanguage);
  return result.value ?? canonical;
}

/** Treat the bound name as an explicit localized value before applying language fallback. */
export function resolveLocalizedName(
  rows: readonly ContentEdit<Pick<CategoryContentFields, "name">>[],
  requested: string,
  config: ContentLanguageConfig,
  canonical: string,
): LocalizedValue<string> {
  const { canonicalNameLanguage, defaultLanguage } = config;
  if (!canonicalNameLanguage) {
    return resolveLocalizedField(
      rows,
      "name",
      requested,
      defaultLanguage,
      canonical,
    );
  }
  const names = [
    { locale: canonicalNameLanguage, fields: { name: canonical } },
    ...rows,
  ];
  return resolveLocalizedField(
    names,
    "name",
    requested,
    defaultLanguage,
    canonical,
  );
}
