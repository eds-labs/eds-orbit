import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  attributeMapping, categoryMapping, channelReadiness, contentField, contentFields, contentOverride, contentPolicy,
  effectiveChannelContent, type externalAttributeValue, type taxonomyAttribute,
} from "../../../../../packages/schemas/src/commerce-content.ts";
import { normalizeContentSlug, resolveVariantContentField, type ArticleContentFields } from "../../../../../packages/schemas/src/inventory-content.ts";
import { validateAttributeValue, type AttributeValue } from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { z } from "zod";
import { commerceCatalogReferences, commerceNativeContent, contentLanguages } from "../inventory/contract.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { composeGallery } from "./content-media.ts";
import { commerceConflict, commerceNotFound, readChannel } from "./records.ts";
import { activeTaxonomy, mappingValidity } from "./taxonomy.ts";

type Field = z.infer<typeof contentField>;
type Content = z.infer<typeof effectiveChannelContent>;
type Native = Awaited<ReturnType<typeof commerceNativeContent>>;
type Override = z.infer<typeof contentOverride>;
type Attribute = z.infer<typeof taxonomyAttribute>;
type Value = z.infer<typeof externalAttributeValue>;
type Issues = z.infer<typeof channelReadiness>["issues"];
export type ContentReader = "member" | "authorized-connector";
export const channelWhere = (scope: Scope, channelId: string) => ({ ...commerceTenant(scope), channelId });

const defaultPolicy: z.infer<typeof contentPolicy> = {
  enabled: false, locales: [], requiredFields: ["name"], requireCategory: false, requireMedia: false,
};
export async function readContentPolicy(tx: DbTx, scope: Scope, channelId: string) {
  const row = await tx.commerceContentPolicy.findFirst({ where: channelWhere(scope, channelId) });
  return row ? { ...contentPolicy.parse({ ...(row.requirements as object), enabled: row.enabled, locales: row.locales }), revision: row.revision }
    : { ...defaultPolicy, revision: 0 };
}

export async function writeContentPolicy(tx: DbTx, scope: Scope, channelId: string, policy: z.infer<typeof contentPolicy>, expected: number) {
  if ((scope.projectRole ?? scope.role) !== "owner") throw new DomainError("FORBIDDEN", 403);
  const where = channelWhere(scope, channelId);
  const current = await readContentPolicy(tx, scope, channelId);
  if (current.revision !== expected) throw commerceConflict();
  const { enabled, locales, ...requirements } = policy;
  const config = await contentLanguages(tx, scope);
  if (locales.some((locale) => !config.languages.includes(locale))) throw new DomainError("COMMERCE_CONTENT_LANGUAGE_INVALID", 422);
  const row = await tx.commerceContentPolicy.upsert({
    where: { workspaceId_projectId_channelId: where }, create: { ...where, enabled, locales, requirements },
    update: { enabled, locales, requirements, revision: { increment: 1 } },
  });
  await audit(tx, scope, "commerce.content.policy_changed", channelId, { enabled, revision: row.revision });
  return { ...policy, revision: row.revision };
}

export async function contentEligibility(tx: DbTx, scope: Scope, channelId: string, articleId: string, reader: ContentReader) {
  const [ref, channel] = await Promise.all([
    commerceCatalogReferences(tx, scope, [articleId], [], reader),
    readChannel(tx, scope, channelId),
  ]);
  const article = ref.articles.find(({ id }) => id === articleId);
  if (!article) throw commerceNotFound();
  const assignments = await tx.commerceArticleAssignment.findMany({
    where: { ...channelWhere(scope, channelId), OR: [
      { subjectKind: "article", subjectId: articleId },
      ...(article.variantGroupId ? [{ subjectKind: "variant-group", subjectId: article.variantGroupId }] : []),
    ] },
  });
  const direct = assignments.find(({ subjectKind }) => subjectKind === "article");
  const parent = assignments.find(({ subjectKind, status }) => subjectKind === "variant-group" && status === "active");
  const assignment = direct && direct.status !== "removed" ? direct : parent;
  return { article, channel, parent, assigned: assignment?.status === "active",
    eligible: assignment?.status === "active" && article.saleAllowed
      && [channel.status, channel.account.status, channel.account.installation.status].every((status) => status === "active") };
}

export async function readOverride(tx: DbTx, scope: Scope, channelId: string, subjectKind: string, subjectId: string) {
  const row = await tx.commerceContentOverride.findFirst({ where: { ...channelWhere(scope, channelId), subjectKind, subjectId } });
  return { revision: row?.revision ?? 0, data: contentOverride.parse(row?.data ?? {}) };
}

export async function writeOverride(tx: DbTx, scope: Scope, channelId: string, subjectKind: "article" | "variant-group",
  subjectId: string, data: Override, expected: number) {
  const where = { ...channelWhere(scope, channelId), subjectKind, subjectId };
  if (subjectKind === "variant-group") {
    const ref = await commerceCatalogReferences(tx, scope, [], [subjectId], "member");
    if (!ref.groups.some(({ id }) => id === subjectId)) throw commerceNotFound();
    const group = await tx.commerceArticleAssignment.findFirst({ where: { ...where, status: "active" } });
    if (!group) throw commerceNotFound();
  } else if (!(await contentEligibility(tx, scope, channelId, subjectId, "member")).assigned) throw commerceNotFound();
  const config = await contentLanguages(tx, scope);
  const languages = [...Object.keys(data.texts), ...data.gallery?.items.flatMap(({ captions }) => Object.keys(captions)) ?? []];
  if (languages.some((locale) => !config.languages.includes(locale))) throw new DomainError("COMMERCE_CONTENT_LANGUAGE_INVALID", 422);
  const current = await readOverride(tx, scope, channelId, subjectKind, subjectId);
  if (current.revision !== expected) throw commerceConflict();
  if (hash(current.data) === hash(data)) return current;
  const stored: Prisma.InputJsonObject = JSON.parse(JSON.stringify(data));
  const row = await tx.commerceContentOverride.upsert({
    where: { workspaceId_projectId_channelId_subjectKind_subjectId: where },
    create: { ...where, data: stored }, update: { data: stored, revision: { increment: 1 } },
  });
  await audit(tx, scope, "commerce.content.override_changed", subjectId, { channelId, subjectKind, revision: row.revision });
  return { revision: row.revision, data };
}

export function resolveChannelTexts(native: Pick<Native, "article" | "text" | "brand" | "manufacturer">, locale: string, own: Override, parent: Override) {
  const { content, contentLanguages: language, variantGroupContent } = native.text;
  const localRows = language.canonicalNameLanguage
    ? [{ locale: language.canonicalNameLanguage, fields: { name: native.article.name } }, ...content] : content;
  const fields: Record<string, unknown> = {};
  const sources: Content["sources"] = {} as Content["sources"];
  for (const key of contentField.options) {
    const local = own.texts[locale]?.[key];
    const inherited = parent.texts[locale]?.[key];
    if (local !== undefined || inherited !== undefined) {
      const value = local !== undefined ? local : inherited;
      fields[key] = value;
      sources[key] = { source: value === null ? "empty" : local !== undefined ? "override" : "inherited", locale };
      continue;
    }
    if (key === "productTitle") {
      fields[key] = fields.name;
      sources[key] = sources.name;
      continue;
    }
    if (key === "manufacturer" || key === "brand" || key === "publicInformation") {
      const value = key === "publicInformation" ? null : native[key];
      fields[key] = value;
      sources[key] = { source: value ? "standard" : "missing", locale: null };
      continue;
    }
    const standard = resolveVariantContentField<ArticleContentFields, keyof ArticleContentFields>(
      key === "name" ? localRows : content, variantGroupContent?.items ?? [], key, locale, language.defaultLanguage,
    );
    const value = standard.value ?? (key === "name" ? native.article.name : null);
    fields[key] = key === "slug" && typeof value === "string" ? normalizeContentSlug(value) : value;
    sources[key] = { source: standard.source.startsWith("group_") ? "inherited" : value === null ? "missing" : "standard",
      locale: standard.source.endsWith("requested") ? locale : standard.source.endsWith("default") ? language.defaultLanguage
        : key === "name" ? language.canonicalNameLanguage : null };
  }
  return { fields: contentFields.parse(fields), sources };
}

function normalizedAttribute(value: Value | AttributeValue, definition: Attribute): Value | null {
  if ("optionIds" in value) {
    if (value.kind !== definition.kind || (value.kind === "single" && value.optionIds.length !== 1)
      || value.optionIds.some((id) => !definition.options.some((option) => option.id === id))) return null;
    return { kind: value.kind, optionIds: [...value.optionIds].sort() };
  }
  return validateAttributeValue(value, { kind: definition.kind, unitCode: definition.unitCode }).value;
}

function hasValue(value: Value | null) {
  if (!value) return false;
  if ("text" in value) return Boolean(value.text.trim());
  if ("optionIds" in value) return Boolean(value.optionIds.length);
  return true;
}

function mappedValue(value: AttributeValue, options: { nativeId: string; externalId: string }[], locale: string, fallback: string): Value | null {
  if ("text" in value) return { kind: value.kind, text: value.translations?.[locale] ?? value.translations?.[fallback] ?? value.text };
  if ("optionIds" in value) {
    const ids = value.optionIds.map((id) => options.find(({ nativeId }) => id === nativeId)?.externalId);
    if (ids.some((id) => id === undefined)) return null;
    return { kind: value.kind, optionIds: [...new Set(ids as string[])] };
  }
  return value;
}

function resolveAttributes(native: Native, definitions: Attribute[], mappings: { nativeId: string; data: unknown }[],
  categories: string[], own: Override, parent: Override, locale: string, issues: Issues) {
  const applicable = new Map(definitions.filter(({ categoryIds }) => !categoryIds.length || categoryIds.some((id) => categories.includes(id)))
    .map((row) => [row.id, row]));
  const candidates = new Map<string, { value: Value | null; fixed: boolean }[]>();
  for (const mapping of mappings) {
    const article = native.attributes.find(({ definition }) => definition.id === mapping.nativeId && definition.active);
    const value = article?.value ?? article?.suggested;
    if (!article || !value) continue;
    for (const target of attributeMapping.parse(mapping.data).targets) {
      const definition = applicable.get(target.id);
      if (!definition) continue;
      const external = mappedValue(value, target.options, locale, native.text.contentLanguages.defaultLanguage);
      const current = candidates.get(target.id) ?? [];
      current.push({ value: external && normalizedAttribute(external, definition), fixed: article.identityLocked });
      candidates.set(target.id, current);
    }
  }
  const overrides = new Map([...(parent.attributes ?? []), ...(own.attributes ?? [])].map(({ id, value }) => [id, value]));
  for (const id of overrides.keys()) {
    if (!applicable.has(id)) issues.push({ section: "attribute", code: "attribute_unavailable", field: id });
  }
  const attributes: Content["attributes"] = [];
  for (const [id, definition] of applicable) {
    const rows = candidates.get(id) ?? [];
    const fixed = rows.find((row) => row.fixed);
    const override = overrides.get(id);
    const consistent = rows.every((row) => row.value && hash(row.value) === hash(rows[0]?.value));
    const requested = override === undefined ? (consistent ? rows[0]?.value ?? null : null) : override && normalizedAttribute(override, definition);
    if (fixed && (override !== undefined && hash(requested) !== hash(fixed.value) || !fixed.value)) {
      issues.push({ section: "variant", code: "variant_attribute_locked", field: id });
    } else if (override != null && !requested || (override === undefined && rows.length && !consistent)) {
      issues.push({ section: "attribute", code: "attribute_invalid", field: id });
    }
    const value = fixed ? fixed.value : requested;
    if ((definition.required || (definition.variant && native.groupId)) && !hasValue(value)) {
      issues.push({ section: definition.variant ? "variant" : "attribute", code: "required_attribute", field: id });
    }
    if (value || override === null) attributes.push({ id, value });
  }
  if (attributes.length > 100) throw new DomainError("COMMERCE_CONTENT_ATTRIBUTE_LIMIT", 422);
  return attributes;
}

export async function prepareChannelContent(tx: DbTx, scope: Scope, channelId: string, articleId: string, reader: ContentReader) {
  const eligibility = await contentEligibility(tx, scope, channelId, articleId, reader);
  if (!eligibility.assigned) throw commerceNotFound();
  const where = channelWhere(scope, channelId);
  const [native, own, parent, active, policy] = await Promise.all([
    commerceNativeContent(tx, scope, articleId, reader),
    readOverride(tx, scope, channelId, "article", articleId),
    eligibility.parent ? readOverride(tx, scope, channelId, "variant-group", eligibility.parent.subjectId) : { revision: 0, data: contentOverride.parse({}) },
    activeTaxonomy(tx, scope, channelId),
    readContentPolicy(tx, scope, channelId),
  ]);
  const mappings = await tx.commerceTaxonomyMapping.findMany({
    where: { ...where, OR: [{ kind: "category", nativeId: { in: native.categories.categoryIds } },
      { kind: "attribute", nativeId: { in: native.attributes.map(({ definition }) => definition.id) } }] },
    orderBy: [{ kind: "asc" }, { nativeId: "asc" }],
  });
  const mappingsByCategory = new Map(mappings.filter(({ kind }) => kind === "category")
    .map(({ nativeId, data }) => [nativeId, categoryMapping.parse(data)]));
  const mappedCategories = [...mappingsByCategory.values()];
  const categorySelection = own.data.categories ?? parent.data.categories ?? {
    ids: [...new Set(mappedCategories.flatMap(({ ids }) => ids))],
    primaryId: (native.categories.primaryCategoryId ? mappingsByCategory.get(native.categories.primaryCategoryId)?.primaryId : null) ?? null,
  };
  const externalIds = new Set(active.taxonomy.categories.map(({ id }) => id));
  const categories = { ids: categorySelection.ids.filter((id) => externalIds.has(id)),
    primaryId: categorySelection.primaryId && externalIds.has(categorySelection.primaryId) ? categorySelection.primaryId : null };
  if (categories.ids.length > 100) throw new DomainError("COMMERCE_CONTENT_CATEGORY_LIMIT", 422);
  const configuredLocales = native.text.contentLanguages.languages;
  const locales = policy.locales.length ? policy.locales : [
    configuredLocales.includes(eligibility.channel.locale) ? eligibility.channel.locale : native.text.contentLanguages.defaultLanguage,
  ];
  return {
    own, parent, policy, locales, configuredLocales, taxonomy: active, native, eligibility,
    async resolve(locale: string) {
      if (!configuredLocales.includes(locale)) throw new DomainError("COMMERCE_CONTENT_LANGUAGE_INVALID", 422);
      const text = resolveChannelTexts(native, locale, own.data, parent.data);
      const issues: Issues = [];
      if (!eligibility.eligible) issues.push({ section: "article", code: "sale_blocked" });
      for (const key of policy.requiredFields) {
        const value = text.fields[key];
        if (value == null || typeof value === "string" && !value.trim() || Array.isArray(value) && !value.length
            || key === "longDescription" && typeof value === "object" && "blocks" in value && !value.blocks.length)
          issues.push({ section: "text", code: "required_content", field: key });
      }
      if (categories.ids.length !== categorySelection.ids.length) issues.push({ section: "category", code: "category_unavailable" });
      if (policy.requireCategory && !categories.ids.length) issues.push({ section: "category", code: "required_category" });
      const attributeMappings = mappings.filter(({ kind }) => kind === "attribute");
      if (attributeMappings.some(({ data }) => !mappingValidity("attribute", data, active.taxonomy)))
        issues.push({ section: "attribute", code: "attribute_mapping_stale" });
      const attributes = resolveAttributes(native, active.taxonomy.attributes,
        attributeMappings.filter(({ data }) => mappingValidity("attribute", data, active.taxonomy)), categories.ids, own.data, parent.data, locale, issues);
      const gallery = await composeGallery(tx, scope, channelId, native, own.data.gallery ?? parent.data.gallery, locale);
      if (gallery.missing.length) issues.push({ section: "media", code: "media_unavailable" });
      if (policy.requireMedia && !gallery.items.length) issues.push({ section: "media", code: "required_media" });
      const content = effectiveChannelContent.parse({
        articleId, variantGroupId: native.groupId, locale, ...text, categories, attributes, media: gallery.items,
        taxonomyRevision: active.revision, readiness: { ready: !issues.length, required: policy.enabled, issues, price: "not_evaluated", inventory: "not_evaluated" },
      });
      return { content, mediaOptions: gallery.available };
    },
  };
}
