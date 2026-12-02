import { patch, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  localizedAttributeText,
  type AttributeKind,
  type AttributeTranslations,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { ErpTagColor } from "./classification-api";

type AttributeRecord = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  translations: AttributeTranslations;
  sortOrder: number;
  active: boolean;
  version: number;
};

export type AttributeGroup = AttributeRecord;
export type AttributeOption = AttributeRecord & { color: ErpTagColor | null };
export type AttributeDefinition = AttributeRecord & {
  groupId: string;
  groupName?: string;
  kind: AttributeKind;
  unitCode: string | null;
  minNumeric: string | null;
  maxNumeric: string | null;
  precision: number | null;
  maxLength: number | null;
  minOptions: number | null;
  maxOptions: number | null;
  defaultValue: AttributeValue | null;
  translatable: boolean;
  filterable: boolean;
  variantAxis: boolean;
  options: AttributeOption[];
  categoryCount: number;
  articleCount: number;
};

export type AttributeColumn =
  | "code"
  | "name"
  | "group"
  | "kind"
  | "unitCode"
  | "categoryCount"
  | "articleCount"
  | "filterable"
  | "active"
  | "sortOrder";

export type AttributeDirectory = {
  items: AttributeDefinition[];
  total: number;
  page: number;
  pageSize: number;
};

export type CategoryAttributeRule = {
  definitionId: string;
  required: boolean;
  inherit: boolean;
  sortOrder: number;
  defaultValue: AttributeValue | null;
};

export type AttributeSource = {
  categoryId: string;
  categoryName: string;
  distance: number;
};

export type CategoryAttributeResponse = {
  categoryId: string;
  version: number;
  rules: CategoryAttributeRule[];
  inherited: (CategoryAttributeRule & AttributeSource)[];
  affectedArticleCount: number;
  affectedArticles: {
    id: string;
    sku: string;
    name: string;
    conflictCount: number;
  }[];
};

export type EffectiveAttribute = {
  definition: AttributeDefinition;
  group: AttributeGroup;
  origin?: "fixed" | "own" | "empty" | "group" | "category" | "missing";
  ownValue?: AttributeValue | null;
  inheritedValue?: AttributeValue | null;
  sourceGroupId?: string | null;
  sourceGroupVersion?: number | null;
  value: AttributeValue | null;
  suggested: AttributeValue | null;
  required: boolean;
  conflict: boolean;
  identityLocked: boolean;
  sources: AttributeSource[];
  issue:
    | "missing-required"
    | "archived-definition"
    | "archived-option"
    | "invalid-value"
    | null;
};

export type EffectiveAttributes = {
  variantGroupId?: string | null;
  variantGroupVersion?: number | null;
  items: EffectiveAttribute[];
  quality: "complete" | "incomplete" | "conflict";
  defaultLocale?: string;
};

export const attributeGroupsPath = (base: string) => base + "/attribute-groups";
export const attributeDirectoryPath = (base: string) => base + "/attributes";
export const attributePreferencePath = (base: string) =>
  base + "/attribute-list-preference";
export const attributePath = (base: string, id: string) =>
  attributeDirectoryPath(base) + "/" + encodeURIComponent(id);

export function attributeQueryPath(
  base: string,
  filters: {
    q?: string;
    status?: "all" | "active" | "inactive";
    groupId?: string;
    kind?: AttributeKind | "";
    filterable?: "true" | "false";
    sort?: AttributeColumn;
    direction?: "asc" | "desc";
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value) params.set(key, String(value));
  return attributeDirectoryPath(base) + "?" + params;
}

export const categoryAttributePath = (base: string, id: string) =>
  base + "/categories/" + encodeURIComponent(id) + "/attribute-rules";

export function articleAttributesPath(
  base: string,
  id: string,
  preview?: { categoryIds: string[]; primaryCategoryId: string | null },
) {
  const path = base + "/articles/" + encodeURIComponent(id) + "/attributes";
  if (!preview) return path;
  return (
    path +
    "?" +
    new URLSearchParams({
      categoryIds: preview.categoryIds.join(","),
      primaryCategoryId: preview.primaryCategoryId ?? "null",
    })
  );
}

export function saveAttributeGroup(
  base: string,
  input: object,
  record?: AttributeGroup,
) {
  const path = attributeGroupsPath(base);
  return record
    ? patch<AttributeGroup>(path + "/" + encodeURIComponent(record.id), {
        ...input,
        version: record.version,
      })
    : post<AttributeGroup>(path, input);
}

export function saveAttributeDefinition(
  base: string,
  input: object,
  record?: AttributeDefinition,
) {
  return record
    ? patch<AttributeDefinition>(attributePath(base, record.id), {
        ...input,
        version: record.version,
      })
    : post<AttributeDefinition>(attributeDirectoryPath(base), input);
}

export function saveAttributeOption(
  base: string,
  definitionId: string,
  input: object,
  record?: AttributeOption,
) {
  const path = attributePath(base, definitionId) + "/options";
  return record
    ? patch<AttributeOption>(path + "/" + encodeURIComponent(record.id), {
        ...input,
        version: record.version,
      })
    : post<AttributeOption>(path, input);
}

export const saveCategoryAttributes = (
  base: string,
  id: string,
  version: number,
  rules: CategoryAttributeRule[],
) =>
  put<CategoryAttributeResponse>(categoryAttributePath(base, id), {
    version,
    rules,
  });

export function labelFor(
  record: Pick<AttributeRecord, "name" | "translations">,
  locale: Locale,
  fallbackLocale?: string,
) {
  return localizedAttributeText(
    record.name,
    Object.fromEntries(
      Object.entries(record.translations ?? {}).map(([key, value]) => [
        key,
        value.name,
      ]),
    ),
    locale,
    fallbackLocale,
  );
}

export function descriptionFor(
  record: Pick<AttributeRecord, "description" | "translations">,
  locale: Locale,
  fallbackLocale?: string,
) {
  return localizedAttributeText(
    record.description ?? "",
    Object.fromEntries(
      Object.entries(record.translations ?? {}).map(([key, value]) => [
        key,
        value.description,
      ]),
    ),
    locale,
    fallbackLocale,
  );
}

export function attributeKindLabel(kind: AttributeKind, locale: Locale) {
  const labels = {
    text: { de: "Text", en: "Text" },
    multiline: { de: "Mehrzeiliger Text", en: "Multiline text" },
    integer: { de: "Ganzzahl", en: "Integer" },
    decimal: { de: "Dezimalzahl", en: "Decimal" },
    boolean: { de: "Ja/Nein", en: "Yes/No" },
    single: { de: "Einfachauswahl", en: "Single choice" },
    multi: { de: "Mehrfachauswahl", en: "Multiple choice" },
    measurement: { de: "Messgröße", en: "Measurement" },
  };
  return labels[kind][locale];
}
