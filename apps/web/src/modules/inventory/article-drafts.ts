import { articleContentEdits, type ArticleContent } from "../../../../../packages/schemas/src/inventory-content.ts";
import { applyContentEdits, editContent, minimizeContentEdits, type ContentEdits, type ContentField } from "./content-draft";
import {
  validateAttributeValue,
  type AttributeValue,
  type AttributeValueIssue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  articleAttributesPath,
  type AttributeDefinition,
  type EffectiveAttributes,
} from "./attribute-api";
import { useSyncExternalStore } from "react";
import { api, ApiError } from "@/lib/api";
import {
  isValidGtin,
  isGtinForKind,
  isInventoryCode,
  isInventoryManufacturerPartNumber,
  trimInventoryCode,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import {
  identifierDrafts,
  rebaseIdentifiers,
  rebaseUnits,
  sameIdentifier,
  sameKeys,
  sameRows,
  sameUnit,
  unitDrafts,
  type ArticleUnitDraft,
  type IdentifierDraft,
} from "./article-draft-collections";
import {
  articlePath,
  patchArticle,
  type ArticleDetail,
  type ArticlePatch,
  type ArticleMakerReference,
  type ArticleItemGroup,
  type ArticleTag,
} from "./api";

import {
  articleMasterFields,
  initialArticleMaster,
  type ArticleMasterField,
  type ArticleMasterPatch,
} from "./article-master-api";

export function isArticleEan(value: string) {
  const trimmed = value.trim();
  return !trimmed || isValidGtin(trimmed);
}

type AttributeEdit = {
  definition: AttributeDefinition;
  value: AttributeValue | null;
  persisted: AttributeValue | null;
  empty: boolean;
  persistedEmpty: boolean;
  groupVersion?: number;
};

function sameAttributeValue(left: AttributeValue | null, right: AttributeValue | null) {
  if (left === null || right === null) return left === right;
  if (left.kind !== right.kind) return false;
  if ("optionIds" in left && "optionIds" in right) return sameKeys(left.optionIds, right.optionIds);
  if ("text" in left && "text" in right) {
    if (left.text !== right.text) return false;
    const leftTranslations = left.translations ?? {};
    const rightTranslations = right.translations ?? {};
    return sameKeys(Object.keys(leftTranslations), Object.keys(rightTranslations)) &&
      Object.entries(leftTranslations).every(([key, text]) => rightTranslations[key] === text);
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

type Changes = Partial<{
  name: string;
  ean: string;
  manufacturer: ArticleMakerReference | null;
  brand: ArticleMakerReference | null;
  manufacturerPartNumber: string;
  itemGroup: ArticleItemGroup | null;
  tags: ArticleTag[];
  categoryIds: string[];
  primaryCategoryId: string | null;
  identifiers: IdentifierDraft[];
  units: ArticleUnitDraft[];
  attributes: Record<string, AttributeEdit>;
  master: ArticleMasterPatch;
  content: ContentEdits;
}>;
export type ArticleDraftField = keyof Changes;
export type ArticleDraftIssue =
  | { kind: "invalid-name"; field: "name" }
  | { kind: "invalid-maker"; field: "manufacturer" | "brand" }
  | { kind: "inactive-maker"; field: "manufacturer" | "brand" }
  | { kind: "invalid-mpn"; field: "manufacturerPartNumber" }
  | { kind: "invalid-classification"; field: "itemGroup" | "tags" }
  | { kind: "inactive-classification"; field: "itemGroup" | "tags" }
  | { kind: "invalid-ean"; field: "ean" }
  | { kind: "invalid-categories"; field: "categoryIds" }
  | { kind: "inactive-category"; field: "categoryIds" | "primaryCategoryId" }
  | { kind: "invalid-primary-category"; field: "primaryCategoryId" }
  | { kind: "invalid-identifiers"; field: "identifiers" }
  | { kind: "identifier-conflict"; field: "ean" | "identifiers" }
  | { kind: "invalid-units"; field: "units" }
  | { kind: "incompatible-units"; field: "units" }
  | { kind: "unit-in-use"; field: "identifiers" | "units" }
  | {
      kind: "conflict";
      latest: ArticleDetail | null;
      latestAttributes?: EffectiveAttributes | null;
    }
  | { kind: "invalid-attribute"; field: "attributes"; definitionId?: string; reason?: AttributeValueIssue }
  | {
      kind: "invalid-master";
      field: "master";
      masterField?: ArticleMasterField;
      code: string;
    }
  | { kind: "invalid-content"; field: "content"; contentField?: ContentField; locale?: string; code: string }
  | { kind: "save-failed" };

type Draft = {
  base: ArticleDetail;
  changes: Changes;
  saving: boolean;
  issue: ArticleDraftIssue | null;
};

// Browser memory only. History navigation can remount a workspace, so a dirty
// record remains keyed by the authenticated user, workspace, project and article.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}
function write(key: string, value: Draft | null) {
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  if (drafts.size) window.addEventListener("beforeunload", warnBeforeUnload);
  else window.removeEventListener("beforeunload", warnBeforeUnload);
  for (const listener of listeners) listener();
}

function masterChanges(
  changes: ArticleMasterPatch,
  base: ArticleDetail,
  normalize: boolean,
): ArticleMasterPatch {
  const values = base.master ?? initialArticleMaster;
  return Object.fromEntries(
    articleMasterFields.flatMap((field) => {
      const proposed = changes[field];
      if (proposed === undefined) return [];
      const tidy = normalize && (field === "customsCode" || field === "customsSystem");
      const value = tidy && typeof proposed === "string" ? proposed.trim().toUpperCase() || null : proposed;
      return value === values[field] ? [] : [[field, value]];
    }),
  );
}

function minimize(
  changes: Changes,
  base: ArticleDetail,
  normalize = false,
): Changes {
  const intended = { ...changes };
  if (intended.master) {
    intended.master = masterChanges(intended.master, base, normalize);
    if (!Object.keys(intended.master).length) delete intended.master;
  }
  if (intended.content) {
    intended.content = minimizeContentEdits(intended.content, base.content ?? []);
    if (!intended.content.length) delete intended.content;
  }
  if (intended.attributes && !Object.keys(intended.attributes).length) delete intended.attributes;
  if (
    intended.name !== undefined &&
    (normalize ? intended.name.trim() : intended.name) === base.name
  )
    delete intended.name;
  if (
    intended.ean !== undefined &&
    (normalize ? intended.ean.trim() : intended.ean) === (base.ean ?? "")
  )
    delete intended.ean;
  if (
    intended.manufacturer !== undefined &&
    (intended.manufacturer?.id ?? null) === (base.manufacturerId ?? null)
  )
    delete intended.manufacturer;
  if (
    intended.brand !== undefined &&
    (intended.brand?.id ?? null) === (base.brandId ?? null)
  )
    delete intended.brand;
  if (
    intended.manufacturerPartNumber !== undefined &&
    (normalize
      ? intended.manufacturerPartNumber.trim()
      : intended.manufacturerPartNumber) === (base.manufacturerPartNumber ?? "")
  )
    delete intended.manufacturerPartNumber;
  if (
    intended.itemGroup !== undefined &&
    (intended.itemGroup?.id ?? null) === (base.itemGroupId ?? null)
  )
    delete intended.itemGroup;
  if (
    intended.tags &&
    sameKeys(
      intended.tags.map(({ id }) => id),
      (base.tags ?? []).map(({ id }) => id),
    )
  )
    delete intended.tags;
  if (intended.categoryIds && sameKeys(intended.categoryIds, base.categoryIds))
    delete intended.categoryIds;
  if (intended.primaryCategoryId === (base.primaryCategoryId ?? null))
    delete intended.primaryCategoryId;
  if (normalize && intended.identifiers) {
    intended.identifiers = intended.identifiers.map((row) => ({
      ...row,
      value: trimInventoryCode(row.value),
    }));
  }
  if (
    intended.identifiers &&
    sameRows(intended.identifiers, identifierDrafts(base), sameIdentifier)
  )
    delete intended.identifiers;
  if (intended.units && sameRows(intended.units, unitDrafts(base), sameUnit))
    delete intended.units;
  return intended;
}

function rebaseAttributeValue(
  intended: AttributeValue | null,
  initial: AttributeValue | null,
  latest: AttributeValue | null,
): AttributeValue | null {
  if (
    intended?.kind === "multi" && initial?.kind === "multi" && latest?.kind === "multi"
  ) {
    const removed = initial.optionIds.filter((id) => !intended.optionIds.includes(id));
    const retained = latest.optionIds.filter((id) => !removed.includes(id));
    const added = intended.optionIds.filter((id) => !initial.optionIds.includes(id));
    return { kind: "multi", optionIds: [...new Set([...retained, ...added])] };
  }
  if (
    intended && initial && latest &&
    "text" in intended && "text" in initial && "text" in latest &&
    intended.kind === initial.kind && intended.kind === latest.kind
  ) {
    const baseTranslations = initial.translations ?? {};
    const edits = intended.translations ?? {};
    const translations = { ...latest.translations };
    for (const locale of new Set([...Object.keys(baseTranslations), ...Object.keys(edits)])) {
      if (baseTranslations[locale] === edits[locale]) continue;
      if (edits[locale] === undefined) delete translations[locale];
      else translations[locale] = edits[locale];
    }
    return {
      kind: intended.kind,
      text: intended.text === initial.text ? latest.text : intended.text,
      translations,
    };
  }
  return intended;
}

function rebaseChanges(
  changes: Changes,
  base: ArticleDetail,
  latest: ArticleDetail,
  latestAttributes?: EffectiveAttributes | null,
) {
  const rebased = { ...changes };
  if (changes.categoryIds !== undefined) {
    const initial = new Set(base.categoryIds);
    const intended = new Set(changes.categoryIds);
    const retained = latest.categoryIds.filter(
      (id) => !initial.has(id) || intended.has(id),
    );
    const added = changes.categoryIds.filter((id) => !initial.has(id));
    rebased.categoryIds = [...new Set([...retained, ...added])];
  }
  if (changes.tags !== undefined) {
    const initial = new Set((base.tags ?? []).map(({ id }) => id));
    const intended = new Set(changes.tags.map(({ id }) => id));
    const retained = (latest.tags ?? []).filter(
      ({ id }) => !initial.has(id) || intended.has(id),
    );
    const retainedIds = new Set(retained.map(({ id }) => id));
    rebased.tags = [
      ...retained,
      ...changes.tags.filter(
        ({ id }) => !initial.has(id) && !retainedIds.has(id),
      ),
    ];
  }
  if (changes.identifiers)
    rebased.identifiers = rebaseIdentifiers(changes.identifiers, base, latest);
  if (changes.units) rebased.units = rebaseUnits(changes.units, base, latest);
  if (changes.attributes && latestAttributes) {
    const current = new Map(
      latestAttributes.items.map((row) => [row.definition.id, row]),
    );
    rebased.attributes = Object.fromEntries(
      Object.entries(changes.attributes).flatMap(([id, edit]) => {
        const row = current.get(id);
        const persisted = row?.ownValue === undefined ? row?.value ?? null : row.ownValue;
        const persistedEmpty = row?.origin === "empty";
        const groupVersion = latestAttributes.variantGroupVersion ?? row?.sourceGroupVersion ?? undefined;
        const value = rebaseAttributeValue(edit.value, edit.persisted, persisted);
        return sameAttributeValue(value, persisted) && edit.empty === persistedEmpty
          ? []
          : [[id, { definition: row?.definition ?? edit.definition, value, persisted, empty: edit.empty, persistedEmpty, groupVersion }]];
      }),
    );
  }
  return minimize(rebased, latest, true);
}

function asPatch(changes: Changes, version: number): ArticlePatch {
  const versions = Object.values(changes.attributes ?? {}).flatMap(({ groupVersion }) => groupVersion === undefined ? [] : [groupVersion]);
  return {
    version,
    ...(changes.content ? { content: changes.content } : {}),
    ...(changes.master ? { master: changes.master } : {}),
    ...(changes.attributes !== undefined ? {
      attributes: Object.entries(changes.attributes).map(([definitionId, { value, empty }]) => ({ definitionId, value, ...(empty && { mode: "empty" as const }) })),
      ...(versions.length && { variantGroupVersion: Math.min(...versions) }),
    } : {}),
    ...(changes.name !== undefined ? { name: changes.name.trim() } : {}),
    ...(changes.ean !== undefined ? { ean: changes.ean.trim() || null } : {}),
    ...(changes.manufacturer !== undefined
      ? { manufacturerId: changes.manufacturer?.id ?? null }
      : {}),
    ...(changes.brand !== undefined
      ? { brandId: changes.brand?.id ?? null }
      : {}),
    ...(changes.manufacturerPartNumber !== undefined
      ? {
          manufacturerPartNumber: changes.manufacturerPartNumber.trim() || null,
        }
      : {}),
    ...(changes.itemGroup !== undefined
      ? { itemGroupId: changes.itemGroup?.id ?? null }
      : {}),
    ...(changes.tags !== undefined
      ? { tagIds: changes.tags.map(({ id }) => id) }
      : {}),
    ...(changes.categoryIds !== undefined
      ? { categoryIds: changes.categoryIds }
      : {}),
    ...(changes.primaryCategoryId !== undefined
      ? { primaryCategoryId: changes.primaryCategoryId }
      : {}),
    ...(changes.identifiers !== undefined
      ? {
          identifiers: changes.identifiers.map(
            ({ id, kind, value, unitCode }) => ({
              ...(id ? { id } : {}),
              kind,
              value,
              unitCode,
            }),
          ),
        }
      : {}),
    ...(changes.units !== undefined
      ? {
          units: changes.units.map(
            ({ unitCode, roles, numerator, denominator }) => ({
              unitCode,
              roles,
              ...(numerator || denominator ? { numerator, denominator } : {}),
            }),
          ),
        }
      : {}),
  };
}

function validRatio(numerator?: string, denominator?: string) {
  const integer = /^[1-9][0-9]{0,17}$/;
  return (
    (numerator === undefined && denominator === undefined) ||
    (integer.test(numerator ?? "") && integer.test(denominator ?? ""))
  );
}

type DraftAdapter = {
  scopeKey: string;
  articleId?: string | null;
  save: (articleId: string, patch: ArticlePatch) => Promise<ArticleDetail>;
  load: (articleId: string) => Promise<ArticleDetail>;
  loadAttributes?: (articleId: string) => Promise<EffectiveAttributes>;
  onSaved: (detail: ArticleDetail) => void;
  onWritten?: (previousVersion: number, version: number) => void;
};

/** Controlled master-data state, shared across article sections and views. */
export function useArticleDraft(
  detail: ArticleDetail | null,
  adapter: DraftAdapter,
) {
  const articleId = detail?.id ?? adapter.articleId;
  const key = articleId ? `${adapter.scopeKey}:${articleId}` : null;
  const draft = useSyncExternalStore(
    subscribe,
    () => (key ? (drafts.get(key) ?? null) : null),
    () => null,
  );
  const current =
    draft?.base && (!detail || draft.base.version > detail.version)
      ? draft.base
      : detail;

  function update(changes: Changes) {
    if (!detail || !key) return;
    const existing = drafts.get(key);
    if (existing?.saving) return;
    const base = existing?.base ?? detail;
    const intended = minimize({ ...existing?.changes, ...changes }, base);
    write(
      key,
      Object.keys(intended).length
        ? {
            base,
            changes: intended,
            saving: false,
            issue: existing?.issue?.kind === "conflict" ? existing.issue : null,
          }
        : null,
    );
  }

  function advanceRelatedRevision(previousVersion: number, version: number) {
    if (!key) return;
    const existing = drafts.get(key);
    // The relationship write changes the article revision, while the article fields retain their original edit base.
    if (existing && !existing.saving && !existing.issue && existing.base.version === previousVersion)
      write(key, { ...existing, base: { ...existing.base, version } });
  }

  function discard() {
    if (key && !drafts.get(key)?.saving) write(key, null);
  }

  async function readConflict(id: string, changes: Changes): Promise<ArticleDraftIssue> {
    const [latest, latestAttributes] = await Promise.all([
      adapter.load(id).catch(() => null),
      changes.attributes && adapter.loadAttributes
        ? adapter.loadAttributes(id).catch(() => null)
        : Promise.resolve(undefined),
    ]);
    return { kind: "conflict", latest, latestAttributes };
  }

  async function loadLatest() {
    if (!key || !articleId) return;
    const existing = drafts.get(key);
    if (!existing || existing.saving || existing.issue?.kind !== "conflict")
      return;
    write(key, { ...existing, saving: true });
    const issue = await readConflict(articleId, existing.changes);
    write(key, { ...existing, saving: false, issue });
  }

  function rebase() {
    if (!key) return;
    const existing = drafts.get(key);
    if (
      !existing ||
      existing.saving ||
      existing.issue?.kind !== "conflict" ||
      !existing.issue.latest || existing.issue.latestAttributes === null
    )
      return;
    const latest = existing.issue.latest;
    const changes = rebaseChanges(existing.changes, existing.base, latest, existing.issue.latestAttributes);
    write(
      key,
      Object.keys(changes).length
        ? { base: latest, changes, saving: false, issue: null }
        : null,
    );
    // Keep detail and list data on the version the person has just reviewed.
    adapter.onSaved(latest);
  }

  function setMaster(patch: ArticleMasterPatch) {
    if (!key) return;
    update({ master: { ...drafts.get(key)?.changes.master, ...patch } });
  }

  async function save(): Promise<boolean> {
    if (!articleId || !key) return true;
    const existing = drafts.get(key);
    if (!existing) return true;
    if (existing.saving || existing.issue?.kind === "conflict") return false;
    const fail = (issue: ArticleDraftIssue) => {
      write(key, { ...existing, saving: false, issue });
      return false;
    };
    const changes = minimize(existing.changes, existing.base, true);
    if (!Object.keys(changes).length) {
      write(key, null);
      return true;
    }
    const patch = asPatch(changes, existing.base.version);
    if (patch.content) {
      patch.groupContentRevision = existing.base.variantGroupContent?.revision;
      const config = existing.base.contentLanguages;
      const language = config?.canonicalNameLanguage ?? config?.defaultLanguage;
      const establishedTranslation = !config?.canonicalNameLanguage &&
        existing.base.content?.some((row) => row.locale === language && row.fields.name != null);
      if (patch.name !== undefined && !establishedTranslation) {
        const name = patch.name;
        patch.content = patch.content.map((edit) => edit.locale === language && edit.fields.name != null
          ? { ...edit, fields: { ...edit.fields, name } }
          : edit);
      }
      const validation = articleContentEdits.safeParse(patch.content);
      if (!validation.success) {
        const [index, , field] = validation.error.issues[0]?.path ?? [];
        return fail({
          kind: "invalid-content", field: "content", code: "CONTENT_INVALID",
          contentField: typeof field === "string" ? field as ContentField : undefined,
          locale: typeof index === "number" ? patch.content[index]?.locale : undefined,
        });
      }
      patch.content = validation.data;
    }
    if (patch.master) {
      const master = { ...existing.base.master, ...patch.master };
      for (const field of ["customsCode", "customsSystem"] as const) {
        const value = patch.master[field];
        if (value && !/^[A-Z0-9][A-Z0-9 .-]{0,39}$/.test(value))
          return fail({
            kind: "invalid-master",
            field: "master",
            masterField: field,
            code: "ARTICLE_MASTER_CUSTOMS_FORMAT",
          });
      }
      if (master.releaseDate && master.discontinueDate && master.releaseDate > master.discontinueDate)
        return fail({
          kind: "invalid-master",
          field: "master",
          masterField: "discontinueDate",
          code: "ARTICLE_MASTER_DATE_ORDER",
        });
    }
    if (patch.name !== undefined && (!patch.name || patch.name.length > 500))
      return fail({ kind: "invalid-name", field: "name" });
    if (
      patch.manufacturerPartNumber &&
      !isInventoryManufacturerPartNumber(patch.manufacturerPartNumber)
    )
      return fail({ kind: "invalid-mpn", field: "manufacturerPartNumber" });
    if (patch.ean && !isArticleEan(patch.ean))
      return fail({ kind: "invalid-ean", field: "ean" });
    if (patch.tagIds && patch.tagIds.length > 100)
      return fail({ kind: "invalid-classification", field: "tags" });
    if (patch.categoryIds && patch.categoryIds.length > 500)
      return fail({ kind: "invalid-categories", field: "categoryIds" });
    if (
      patch.primaryCategoryId &&
      !(patch.categoryIds ?? existing.base.categoryIds).includes(
        patch.primaryCategoryId,
      )
    )
      return fail({
        kind: "invalid-primary-category",
        field: "primaryCategoryId",
      });
    if (
      patch.identifiers?.some(
        ({ kind, value }) =>
          !isInventoryCode(value) || !isGtinForKind(kind, value),
      )
    )
      return fail({ kind: "invalid-identifiers", field: "identifiers" });
    if (
      patch.units?.some(
        ({ unitCode, roles, numerator, denominator }) =>
          !unitCode ||
          roles.length === 0 ||
          !validRatio(numerator, denominator),
      )
    )
      return fail({ kind: "invalid-units", field: "units" });

    for (const [definitionId, edit] of Object.entries(changes.attributes ?? {})) {
      if (edit.value === null) continue;
      const retained = edit.persisted && "optionIds" in edit.persisted ? edit.persisted.optionIds : [];
      const result = validateAttributeValue(edit.value, edit.definition, retained);
      if (result.issue)
        return fail({ kind: "invalid-attribute", field: "attributes", definitionId, reason: result.issue });
    }

    write(key, { ...existing, saving: true, issue: null });
    let saved: ArticleDetail;
    try {
      saved = await adapter.save(articleId, patch);
    } catch (error) {
      if (error instanceof ApiError) {
        if (patch.content && error.code.startsWith("CONTENT_")) {
          const slug = error.code === "CONTENT_SLUG_CONFLICT";
          const slugEdits = patch.content.filter(({ fields }) => fields.slug !== undefined);
          return fail({ kind: "invalid-content", field: "content", code: error.code,
            contentField: slug ? "slug" : undefined, locale: slug && slugEdits.length === 1 ? slugEdits[0]?.locale : undefined });
        }
        if (error.code.startsWith("ATTRIBUTE_") && patch.attributes)
          return fail({ kind: "invalid-attribute", field: "attributes" });
        if (error.code === "ARTICLE_VERSION_CONFLICT" || error.code === "INVENTORY_VARIANT_VERSION_CONFLICT" && patch.attributes) {
          return fail(await readConflict(articleId, changes));
        }
        if (patch.master) {
          const field = {
            ARTICLE_STOCK_MODE_IN_USE: "stockMode",
            ARTICLE_TYPE_STOCK_MODE: "stockMode",
            ARTICLE_SUCCESSOR_CYCLE: "successorArticleId",
            ARTICLE_SUCCESSOR_INVALID: "successorArticleId",
            ARTICLE_MASTER_DATE_ORDER: "discontinueDate",
            ARTICLE_CUSTOMS_CODE_REQUIRED: "customsCode",
            ARTICLE_ORIGIN_COUNTRY_INVALID: "originCountry",
            ARTICLE_TAX_CLASS_INVALID: "taxClassId",
            ARTICLE_TAX_CLASS_INACTIVE: "taxClassId",
          }[error.code] as ArticleMasterField | undefined;
          if (
            field ||
            error.code.startsWith("ARTICLE_MASTER_") ||
            (error.code === "NOT_FOUND" && ("taxClassId" in patch.master || "successorArticleId" in patch.master))
          )
            return fail({
              kind: "invalid-master",
              field: "master",
              masterField: field ?? (error.code === "NOT_FOUND"
                ? "taxClassId" in patch.master ? "taxClassId" : "successorArticleId"
                : undefined),
              code: error.code === "NOT_FOUND"
                ? "taxClassId" in patch.master ? "ARTICLE_TAX_CLASS_INVALID" : "ARTICLE_SUCCESSOR_INVALID"
                : error.code,
            });
        }
        if (
          error.code === "ARTICLE_EAN_INVALID" ||
          error.code === "INVENTORY_GTIN_INVALID"
        )
          return fail(
            patch.identifiers && patch.ean === undefined
              ? { kind: "invalid-identifiers", field: "identifiers" }
              : { kind: "invalid-ean", field: "ean" },
          );
        if (error.code === "INVENTORY_IDENTIFIER_CONFLICT")
          return fail({
            kind: "identifier-conflict",
            field: patch.identifiers ? "identifiers" : "ean",
          });
        if (error.code === "INVENTORY_UNIT_INCOMPATIBLE")
          return fail(
            patch.identifiers && !patch.units
              ? { kind: "unit-in-use", field: "identifiers" }
              : { kind: "incompatible-units", field: "units" },
          );
        if (error.code === "INVENTORY_UNIT_IN_USE")
          return fail({
            kind: "unit-in-use",
            field: patch.units ? "units" : "identifiers",
          });
        if (
          error.code === "INVENTORY_UNIT_INVALID" ||
          error.code === "INVENTORY_UNIT_CONFLICT"
        )
          return fail({ kind: "invalid-units", field: "units" });
        if (
          error.code === "ARTICLE_MANUFACTURER_INVALID" ||
          error.code === "ARTICLE_BRAND_INVALID"
        )
          return fail({
            kind: "invalid-maker",
            field:
              error.code === "ARTICLE_MANUFACTURER_INVALID"
                ? "manufacturer"
                : "brand",
          });
        if (
          error.code === "ARTICLE_MANUFACTURER_INACTIVE" ||
          error.code === "ARTICLE_BRAND_INACTIVE"
        )
          return fail({
            kind: "inactive-maker",
            field:
              error.code === "ARTICLE_MANUFACTURER_INACTIVE"
                ? "manufacturer"
                : "brand",
          });
        if (error.code === "INVENTORY_ITEM_GROUP_INACTIVE")
          return fail({ kind: "inactive-classification", field: "itemGroup" });
        if (error.code === "INVENTORY_ARTICLE_TAG_INACTIVE")
          return fail({ kind: "inactive-classification", field: "tags" });
        if (error.code === "NOT_FOUND" && (patch.itemGroupId || patch.tagIds))
          return fail({
            kind: "invalid-classification",
            field: patch.itemGroupId ? "itemGroup" : "tags",
          });
        if (error.code === "ARTICLE_PRIMARY_CATEGORY_INVALID")
          return fail({
            kind: "invalid-primary-category",
            field: "primaryCategoryId",
          });
        if (error.code === "ARTICLE_CATEGORY_INACTIVE")
          return fail({
            kind: "inactive-category",
            field: patch.categoryIds ? "categoryIds" : "primaryCategoryId",
          });
        if (
          error.code === "ARTICLE_CATEGORY_INVALID" ||
          error.code === "CATEGORY_NOT_FOUND"
        )
          return fail({ kind: "invalid-categories", field: "categoryIds" });
      }
      return fail({ kind: "save-failed" });
    }
    adapter.onSaved(saved);
    adapter.onWritten?.(existing.base.version, saved.version);
    write(key, null);
    return true;
  }

  const categoryIds = draft?.changes.categoryIds ?? current?.categoryIds ?? [];
  const previousPrimary = current?.primaryCategoryId ?? null;
  const primaryCategoryId =
    draft?.changes.primaryCategoryId !== undefined
      ? draft.changes.primaryCategoryId
      : previousPrimary && categoryIds.includes(previousPrimary)
        ? previousPrimary
        : null;

  return {
    name: draft?.changes.name ?? current?.name ?? "",
    ean: draft?.changes.ean ?? current?.ean ?? "",
    manufacturer:
      draft?.changes.manufacturer === undefined
        ? (current?.manufacturer ?? null)
        : draft.changes.manufacturer,
    brand:
      draft?.changes.brand === undefined
        ? (current?.brand ?? null)
        : draft.changes.brand,
    manufacturerPartNumber:
      draft?.changes.manufacturerPartNumber ??
      current?.manufacturerPartNumber ??
      "",
    itemGroup:
      draft?.changes.itemGroup === undefined
        ? (current?.itemGroup ?? null)
        : draft.changes.itemGroup,
    tags: draft?.changes.tags ?? current?.tags ?? [],
    categoryIds,
    primaryCategoryId,
    identifiers: draft?.changes.identifiers ?? identifierDrafts(current),
    units: draft?.changes.units ?? unitDrafts(current),
    dirty: draft !== null,
    saving: draft?.saving ?? false,
    issue: draft?.issue ?? null,
    changedFields: Object.keys(draft?.changes ?? {}) as ArticleDraftField[],
    attributeEdits: draft?.changes.attributes ?? {},
    master: { ...initialArticleMaster, ...current?.master, ...draft?.changes.master },
    persistedContent: current?.content ?? [],
    content: applyContentEdits(current?.content ?? [], draft?.changes.content ?? []),
    contentLanguages: current?.contentLanguages,
    contentEdits: draft?.changes.content ?? [],
    setContent: (edit: ArticleContent) => update({ content: editContent((key ? drafts.get(key)?.changes.content : undefined) ?? [], edit) }),
    masterChangedFields: Object.keys(draft?.changes.master ?? {}) as ArticleMasterField[],
    setMaster,
    setAttribute: (
      definition: AttributeDefinition,
      value: AttributeValue | null,
      persisted: AttributeValue | null,
      settings: { empty?: boolean; persistedEmpty?: boolean; groupVersion?: number } = {},
    ) => {
      const attributes = { ...(key ? drafts.get(key)?.changes.attributes : undefined) };
      const { empty = false, persistedEmpty = false, groupVersion } = settings;
      if (sameAttributeValue(value, persisted) && empty === persistedEmpty) delete attributes[definition.id];
      else attributes[definition.id] = { definition, value, persisted, empty, persistedEmpty, groupVersion };
      update({ attributes });
    },
    setName: (name: string) => update({ name }),
    setEan: (ean: string) => update({ ean }),
    setManufacturer: (manufacturer: ArticleMakerReference | null) =>
      update({ manufacturer }),
    setBrand: (brand: ArticleMakerReference | null) => update({ brand }),
    setManufacturerPartNumber: (manufacturerPartNumber: string) =>
      update({ manufacturerPartNumber }),
    setItemGroup: (itemGroup: ArticleItemGroup | null) => update({ itemGroup }),
    setTags: (tags: ArticleTag[]) => update({ tags }),
    setCategories: (categoryIds: string[]) =>
      update({
        categoryIds,
        ...(draft?.changes.primaryCategoryId &&
        !categoryIds.includes(draft.changes.primaryCategoryId)
          ? { primaryCategoryId: null }
          : {}),
      }),
    setPrimaryCategory: (primaryCategoryId: string | null) =>
      update({ primaryCategoryId }),
    setIdentifiers: (identifiers: IdentifierDraft[]) => update({ identifiers }),
    setUnits: (units: ArticleUnitDraft[]) => update({ units }),
    discard,
    advanceRelatedRevision,
    rebase,
    loadLatest,
    save,
  };
}

export type ArticleDraft = ReturnType<typeof useArticleDraft>;

/** Both Inventory surfaces resolve and save the draft through the same HTTP contract. */
export function useInventoryArticleDraft(
  detail: ArticleDetail | null,
  options: Pick<DraftAdapter, "scopeKey" | "articleId" | "onSaved" | "onWritten"> & {
    base: string;
  },
) {
  const { base, ...adapter } = options;
  return useArticleDraft(detail, {
    ...adapter,
    save: (id, patch) => patchArticle(base, id, patch),
    load: (id) => api<ArticleDetail>(articlePath(base, id)),
    loadAttributes: (id) => api<EffectiveAttributes>(articleAttributesPath(base, id)),
  });
}
