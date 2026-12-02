import { createHash } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type ArticleContent,
  type ArticleContentFields,
  type CategoryContent,
  type CategoryContentFields,
  type ContentEdit,
  type ContentLanguageConfig,
  type VariantGroupContentFields,
  canonicalizeContentDocument,
  deduplicateContentSearchTerms,
  normalizeContentSearch,
  normalizeContentSlug,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import {
  languageCode,
  MAX_CONTENT_LANGUAGES,
  normalizeLanguageCode,
} from "../../../../../packages/schemas/src/project-settings.ts";
import { audit, DomainError } from "../../shared.ts";

type TextScope = Pick<Scope, "workspaceId" | "projectId">;
type ContentRecord = { id: string; canonicalNameLanguage: string | null };
type ContentEntity = "article" | "category";
const scoped = ({ workspaceId, projectId }: TextScope) => ({
  workspaceId,
  projectId,
});

export async function contentLanguages(
  tx: DbTx,
  scope: TextScope,
): Promise<ContentLanguageConfig> {
  const project = await tx.project.findFirst({
    where: { workspaceId: scope.workspaceId, id: scope.projectId },
    select: { language: true, contentLanguages: true },
  });
  if (!project) throw new DomainError("NOT_FOUND", 404);

  const normalizedDefault = languageCode.safeParse(
    normalizeLanguageCode(project.language),
  );
  const defaultLanguage = normalizedDefault.data ?? "en";
  const languages = new Set([defaultLanguage]);
  for (const language of project.contentLanguages) {
    const normalized = languageCode.safeParse(normalizeLanguageCode(language));
    if (normalized.success) languages.add(normalized.data);
    if (languages.size >= MAX_CONTENT_LANGUAGES) break;
  }
  return { defaultLanguage, languages: [...languages] };
}

export function requireContentLanguage(
  config: ContentLanguageConfig,
  locale: string,
) {
  if (!config.languages.includes(locale))
    throw new DomainError("CONTENT_LANGUAGE_DISABLED", 400);
}

/** Exact normalized word keys are indexed, independent of the UI language. */
export function contentSearchKeys(value: string) {
  return [
    ...new Set(normalizeContentSearch(value).match(/[\p{L}\p{M}\p{N}]+/gu)),
  ];
}

const categoryContentSelect = {
  locale: true,
  name: true,
  shortDescription: true,
  longDescription: true,
  seoTitle: true,
  seoDescription: true,
  slug: true,
} as const;

const articleContentSelect = {
  ...categoryContentSelect,
  technicalDescription: true,
  salesDescription: true,
  purchaseDescription: true,
  internalDescription: true,
  keywords: true,
} as const;

const groupContentSelect = {
  locale: true,
  version: true,
  shortDescription: true,
  longDescription: true,
  technicalDescription: true,
  salesDescription: true,
  purchaseDescription: true,
  name: true,
  internalDescription: true,
  keywords: true,
  seoTitle: true,
  seoDescription: true,
} as const;

export async function variantGroupsForArticles(
  tx: DbTx,
  scope: TextScope,
  articleIds: readonly string[],
) {
  const links = await tx.inventoryVariant.findMany({
    where: { ...scoped(scope), articleId: { in: [...articleIds] } },
    select: { articleId: true, groupId: true },
  });
  return new Map(links.map(({ articleId, groupId }) => [articleId, groupId]));
}

export async function variantGroupContentRows(
  tx: DbTx,
  scope: TextScope,
  groupId: string,
  locales: string[],
) {
  const rows = await tx.inventoryVariantGroupContent.findMany({
    where: { ...scoped(scope), groupId, locale: { in: locales } },
    orderBy: { locale: "asc" },
    select: groupContentSelect,
  });
  return rows.map(({ locale, version, ...fields }) => ({
    locale,
    version,
    fields: fields as VariantGroupContentFields,
  }));
}

export async function readArticleGroupContent(
  tx: DbTx,
  scope: TextScope,
  articleId: string,
  locales: string[],
) {
  const groupId = (await variantGroupsForArticles(tx, scope, [articleId])).get(articleId);
  if (!groupId) return undefined;
  const rows = await variantGroupContentRows(tx, scope, groupId, locales);
  const items = rows.map(({ locale, fields }) => ({ locale, fields }));
  const revision = createHash("sha256").update(JSON.stringify([
    groupId, locales, rows.map(({ locale, version }) => [locale, version]),
  ])).digest("hex");
  return { groupId, revision, items };
}

export async function readArticleContent(
  tx: DbTx,
  scope: TextScope,
  article: ContentRecord,
) {
  const config = await contentLanguages(tx, scope);
  const [rows, variantGroupContent] = await Promise.all([
    tx.inventoryArticleContent.findMany({
    where: {
      ...scoped(scope),
      articleId: article.id,
      locale: { in: config.languages },
    },
    orderBy: { locale: "asc" },
    select: articleContentSelect,
    }),
    readArticleGroupContent(tx, scope, article.id, config.languages),
  ]);
  return {
    ...(variantGroupContent ? { variantGroupContent } : {}),
    content: rows.map(({ locale, ...fields }) => ({
      locale,
      fields: fields as ArticleContentFields,
    })),
    contentLanguages: {
      ...config,
      canonicalNameLanguage: article.canonicalNameLanguage,
    },
  };
}

export async function readCategoryContent(
  tx: DbTx,
  scope: TextScope,
  category: ContentRecord,
) {
  const config = await contentLanguages(tx, scope);
  const rows = await tx.inventoryCategoryContent.findMany({
    where: {
      ...scoped(scope),
      categoryId: category.id,
      locale: { in: config.languages },
    },
    orderBy: { locale: "asc" },
    select: categoryContentSelect,
  });
  return {
    content: rows.map(({ locale, ...fields }) => ({
      locale,
      fields: fields as CategoryContentFields,
    })),
    contentLanguages: {
      ...config,
      canonicalNameLanguage: category.canonicalNameLanguage,
    },
  };
}

export async function checkContentSlug(
  tx: DbTx,
  scope: TextScope,
  input: { entity: ContentEntity; locale: string; value: string; id?: string },
) {
  const config = await contentLanguages(tx, scope);
  requireContentLanguage(config, input.locale);
  const slug = normalizeContentSlug(input.value);
  if (!slug) return { slug, available: !input.value.trim() };
  const filter = { ...scoped(scope), locale: input.locale, slug };
  const existing =
    input.entity === "article"
      ? await tx.inventoryArticleContent.findFirst({
          where: { ...filter, articleId: { not: input.id } },
          select: { articleId: true },
        })
      : await tx.inventoryCategoryContent.findFirst({
          where: { ...filter, categoryId: { not: input.id } },
          select: { categoryId: true },
        });
  return { slug, available: !existing };
}

/** The master name remains the one leading value for the explicitly bound locale.
 * Clearing that locale's translation leaves the untagged fallback intact.
 */
export async function planLocalizedContent<
  Fields extends CategoryContentFields,
>(
  tx: DbTx,
  scope: TextScope,
  entity: ContentEntity,
  existing: ContentRecord | null,
  canonicalName: string | undefined,
  edits: ContentEdit<Fields>[],
) {
  const config = await contentLanguages(tx, scope);
  for (const { locale } of edits) requireContentLanguage(config, locale);
  const existingLanguage = existing?.canonicalNameLanguage ?? null;
  const controllingLanguage = existingLanguage ?? config.defaultLanguage;
  const nameEdit = edits.find(({ locale }) => locale === controllingLanguage)
    ?.fields.name;
  if (nameEdit === undefined) return { master: {}, rows: edits };

  // A previous translation may become the project default. It remains a
  // separate locale label when the existing canonical name was never bound.
  if (!existingLanguage && existing) {
    const where = { ...scoped(scope), locale: controllingLanguage };
    const localized =
      entity === "article"
        ? await tx.inventoryArticleContent.findFirst({
            where: { ...where, articleId: existing.id },
            select: { name: true },
          })
        : await tx.inventoryCategoryContent.findFirst({
            where: { ...where, categoryId: existing.id },
            select: { name: true },
          });
    if (localized?.name != null) return { master: {}, rows: edits };
  }

  if (
    nameEdit !== null &&
    canonicalName !== undefined &&
    canonicalName !== nameEdit
  )
    throw new DomainError("CONTENT_CANONICAL_NAME_CONFLICT", 400);
  const rows = edits.map(({ locale, fields }) => ({
    locale,
    fields: locale === controllingLanguage ? { ...fields, name: null } : fields,
  }));
  return {
    master:
      nameEdit === null
        ? { canonicalNameLanguage: null }
        : { name: nameEdit, canonicalNameLanguage: controllingLanguage },
    rows,
  };
}

function normalizedFields<T extends CategoryContentFields>(fields: T) {
  const { longDescription, slug, ...plain } = fields;
  return {
    ...plain,
    ...(slug !== undefined
      ? { slug: slug === null ? null : normalizeContentSlug(slug) }
      : {}),
    ...(longDescription !== undefined
      ? {
          longDescription:
            longDescription === null
              ? Prisma.DbNull
              : (canonicalizeContentDocument(
                  longDescription,
                ) as unknown as Prisma.InputJsonValue),
        }
      : {}),
  };
}

async function writeWithSlugConstraint<T>(write: () => Promise<T>) {
  try {
    return await write();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new DomainError("CONTENT_SLUG_CONFLICT", 409);
    throw error;
  }
}

function contentAudit(
  tx: DbTx,
  scope: Scope,
  entity: ContentEntity,
  id: string,
  rows: ContentEdit<CategoryContentFields>[],
) {
  return audit(tx, scope, `inventory.${entity}.content_updated`, id, {
    changes: rows.map(({ locale, fields }) => ({
      locale,
      fields: Object.keys(fields),
    })),
  });
}

export async function writeArticleContent(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  rows: ArticleContent[],
) {
  for (const row of rows) {
    if (!Object.keys(row.fields).length) continue;
    const { keywords, ...fields } = row.fields;
    const identifiers = {
      projectId: scope.projectId,
      articleId,
      locale: row.locale,
    };
    const key = { projectId_articleId_locale: identifiers };
    const terms =
      keywords == null ? keywords : deduplicateContentSearchTerms(keywords);

    // Rebuild the search projection only when a source field changes.
    let searchTerms: string[] | undefined;
    if (fields.name !== undefined || terms !== undefined) {
      const current = await tx.inventoryArticleContent.findUnique({
        where: key,
        select: { name: true, keywords: true },
      });
      const name = fields.name === undefined ? current?.name : fields.name;
      const currentKeywords = Array.isArray(current?.keywords)
        ? current.keywords.filter(
            (term): term is string => typeof term === "string",
          )
        : [];
      const nextTerms = terms === undefined ? currentKeywords : (terms ?? []);
      searchTerms = [
        ...new Set([
          ...(name ? contentSearchKeys(name) : []),
          ...nextTerms.flatMap(contentSearchKeys),
        ]),
      ];
    }
    const data = {
      ...normalizedFields(fields),
      ...(terms !== undefined ? { keywords: terms ?? Prisma.DbNull } : {}),
      ...(searchTerms ? { searchTerms } : {}),
    };
    await writeWithSlugConstraint(() =>
      tx.inventoryArticleContent.upsert({
        where: key,
        create: { ...identifiers, workspaceId: scope.workspaceId, ...data },
        update: data,
      }),
    );
  }
  if (rows.some(({ fields }) => Object.keys(fields).length))
    await contentAudit(tx, scope, "article", articleId, rows);
}

export async function writeCategoryContent(
  tx: DbTx,
  scope: Scope,
  categoryId: string,
  rows: CategoryContent[],
) {
  for (const row of rows) {
    if (!Object.keys(row.fields).length) continue;
    const data = normalizedFields(row.fields);
    const identifiers = {
      projectId: scope.projectId,
      categoryId,
      locale: row.locale,
    };
    await writeWithSlugConstraint(() =>
      tx.inventoryCategoryContent.upsert({
        where: { projectId_categoryId_locale: identifiers },
        create: { ...identifiers, workspaceId: scope.workspaceId, ...data },
        update: data,
      }),
    );
  }
  if (rows.some(({ fields }) => Object.keys(fields).length))
    await contentAudit(tx, scope, "category", categoryId, rows);
}

export async function copyCategoryContent(
  tx: DbTx,
  scope: Scope,
  sourceId: string,
  targetId: string,
) {
  const source = await tx.inventoryCategoryContent.findMany({
    where: { ...scoped(scope), categoryId: sourceId },
    select: { ...categoryContentSelect, slug: false },
  });
  await writeCategoryContent(
    tx,
    scope,
    targetId,
    source.map(({ locale, ...fields }) => ({
      locale,
      fields: fields as CategoryContentFields,
    })),
  );
}
