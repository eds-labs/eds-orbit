import { patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { inventoryHref } from "./article-navigation";

export const maxVariantAxes = 5;
export const maxVariantCombinations = 100;

export type VariantGroup = {
  id: string;
  code: string;
  name: string;
  baseUnitCode: string;
  version: number;
  active: boolean;
  axisCount: number;
  variantCount: number;
};

export type VariantAxis = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  options: { id: string; code: string; name: string; active: boolean }[];
};

export type SellableVariant = {
  articleId: string;
  sku: string;
  ean: string | null;
  name: string;
  optionIds: string[];
  label: string;
  inheritance?: {
    attributeQuality: "complete" | "incomplete" | "conflict";
    individualAttributes: number;
    individualText: boolean;
    individualMaster: boolean;
    individualMedia: number;
    excludedMedia: number;
  };
};

export type VariantGroupDetail = {
  group: VariantGroup;
  axes: VariantAxis[];
  variants: SellableVariant[];
};

export type ArticleVariant = {
  variant: { group: VariantGroup; child: SellableVariant } | null;
};

export type VariantSelection = {
  definitionId: string;
  optionIds: string[];
};

export type VariantPreview = {
  version: number;
  defaults?: {
    hasMaster: boolean;
    categoryCount: number;
    tagCount: number;
    attributeCount: number;
    textLocaleCount: number;
    documentCount: number;
    missingRequiredDefinitionIds: string[];
  };
  candidates: {
    key: string;
    optionIds: string[];
    label: string;
    existingArticleId: string | null;
    inheritedImageCount?: number;
    inheritedImages?: {
      assignmentId: string;
      versionId: string;
      title: string;
      source: "option" | "group";
      effectiveMain: boolean;
    }[];
  }[];
};

export type VariantInput = {
  optionIds: string[];
  sku: string;
  name?: string;
  ean?: string | null;
};

export type VariantResult = {
  variants: {
    articleId: string;
    sku: string;
    optionIds: string[];
    created: boolean;
  }[];
};

export function variantGroupHref(projectId: string, id?: string) {
  const directory = inventoryHref(projectId) + "/variant-groups";
  return id === undefined
    ? directory
    : directory + "/" + encodeURIComponent(id);
}

export function variantGroupPath(base: string, id?: string) {
  const directory = base + "/variant-groups";
  return id === undefined
    ? directory
    : directory + "/" + encodeURIComponent(id);
}

export const variantAxesPath = (base: string, locale: Locale) =>
  base + "/variant-axes?locale=" + locale;

export const variantGroupDetailPath = (
  base: string,
  id: string,
  locale: Locale,
) => variantGroupPath(base, id) + "?locale=" + locale;

export const articleVariantPath = (base: string, id: string, locale: Locale) =>
  base + "/articles/" + encodeURIComponent(id) + "/variant?locale=" + locale;

export function createVariantGroup(
  base: string,
  input: {
    code: string;
    name: string;
    baseUnitCode: string;
    axisIds: string[];
  },
) {
  return post<VariantGroupDetail>(variantGroupPath(base), input);
}

export function updateVariantGroup(
  base: string,
  id: string,
  input: { version: number; name?: string; active?: boolean },
) {
  return patch<VariantGroupDetail>(variantGroupPath(base, id), input);
}

export function previewVariants(
  base: string,
  id: string,
  locale: Locale,
  selections: VariantSelection[],
) {
  return post<VariantPreview>(
    variantGroupPath(base, id) + "/preview?locale=" + locale,
    {
      selections,
    },
  );
}

export function applyVariants(
  base: string,
  id: string,
  locale: Locale,
  version: number,
  variants: VariantInput[],
  activate = false,
) {
  return post<VariantResult>(
    variantGroupPath(base, id) + "/apply?locale=" + locale,
    {
      version,
      variants,
      ...(activate ? { activate: true } : {}),
    },
  );
}
