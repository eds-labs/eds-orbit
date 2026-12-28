import type { ArticleLogisticsSummary } from "../../../../../packages/schemas/src/inventory-article-logistics.ts";
import type { ArticlePagePricing, ArticlePriceCells, ArticlePriceColumn } from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import type { ArticleMediaFilters, ArticleMediaSummary } from "./media-api";
import type { ArticleContent, CategoryContent, ContentLanguageConfig, VariantGroupContentFields } from "../../../../../packages/schemas/src/inventory-content.ts";
import { contentSummaryFields, type ArticleContentFilters, type ArticleContentSummary } from "./content-draft";
import type { AttributeChange, AttributeFilter } from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { api, patch, post, remove } from "@/lib/api";
import { bundleColumns, type BundleFilters, type BundleSummary } from "./bundle-api";
import type { ErpTagColor } from "./classification-api";
import type {
  ArticleUnitRole,
  IdentifierKind,
  UnitDimension,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";

import {
  articleMasterColumns,
  type ArticleMaster,
  type ArticleMasterFilters,
  type ArticleMasterPatch,
  type ArticleQuality,
} from "./article-master-api";

export const articleColumns = [
  "sku",
  "name",
  "mainImage",
  "onHand",
  "reserved",
  "available",
  "physicalOnHand",
  "inspectionOnHand",
  "blocked",
  "publishable",
  "ean",
  "unit",
  "primaryCategoryName",
  "manufacturerName",
  "brandName",
  "manufacturerPartNumber",
  "itemGroupNumber",
  "itemGroupName",
  "tags",
  ...articleMasterColumns,
  ...bundleColumns,
  ...contentSummaryFields,
] as const;
export type ArticleColumn = (typeof articleColumns)[number];

export type ArticleIdentity = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  ean: string | null;
  version: number;
};

export type ArticleMakerReference = {
  id: string;
  name: string;
  active: boolean;
};

export type ArticleItemGroup = ArticleMakerReference & { groupNumber: string };
export type ArticleTag = ArticleMakerReference & { color: ErpTagColor };

type ArticleClassification = {
  itemGroupId: string | null;
  itemGroup: ArticleItemGroup | null;
  tags: ArticleTag[];
};

type Quantity = {
  onHand: number;
  reserved: number;
  available: number;
  physicalOnHand?: number;
  inspectionOnHand?: number;
  blocked?: number;
  publishable?: number;
};
export type ArticleRow = ArticleIdentity &
  Quantity &
  ArticleClassification & {
    primaryCategoryName: string | null;
    prices?: ArticlePriceCells;
    bundleSummary?: BundleSummary | null;
    contentSummary?: ArticleContentSummary;
    mediaSummary?: ArticleMediaSummary;
    logistics?: ArticleLogisticsSummary;
    master: Omit<ArticleMaster, "internalNote">;
    attributeQuality: ArticleQuality | null;
    manufacturerName: string | null;
    brandName: string | null;
    manufacturerPartNumber: string | null;
  };
export type StockPosition = Quantity & {
  id: string;
  location: string;
  expiredOnHand?: number;
  channelBound?: number;
  countConflict?: true;
  salesEligible?: boolean;
  reservationEligible?: boolean;
  warehouseId?: string | null;
  locationId?: string | null;
};
export type ArticleDetail = ArticleIdentity &
  ArticleClassification & {
    master: ArticleMaster;
    trackingMode?: "none" | "lot" | "serial";
    content?: ArticleContent[];
    contentLanguages?: ContentLanguageConfig;
    variantGroupContent?: { groupId: string; revision: string; items: { locale: string; fields: VariantGroupContentFields }[] };
    attributeQuality: ArticleQuality;
    manufacturerId: string | null;
    brandId: string | null;
    manufacturerPartNumber: string | null;
    manufacturer: ArticleMakerReference | null;
    brand: ArticleMakerReference | null;
    brandManufacturerMismatch: boolean;
    categoryIds: string[];
    primaryCategoryId: string | null;
    positions: StockPosition[];
    inTransit?: number;
    projectPhysicalOnHand?: number;
    defaultLocationId?: string | null;
    effectiveDefaultLocationId?: string | null;
    stockLocationPreferences?: { locationId: string; pickRank: number }[];
    baseUnitCode: string | null;
    identifiers: ArticleIdentifier[];
    units: ArticleUnit[];
  };

export type ArticleIdentifier = {
  id: string;
  kind: IdentifierKind;
  value: string;
  unitCode: string | null;
};
export type ArticleIdentifierInput = Omit<ArticleIdentifier, "id"> & {
  id?: string;
};
export type ArticleUnit = {
  unitCode: string;
  roles: ArticleUnitRole[];
  numerator: string;
  denominator: string;
};
export type ArticleUnitInput = Pick<ArticleUnit, "unitCode" | "roles"> &
  Partial<Pick<ArticleUnit, "numerator" | "denominator">>;
export type InventoryUnit = {
  code: string;
  label: string;
  dimension: UnitDimension;
  factorNumerator: string | null;
  factorDenominator: string | null;
  builtin: boolean;
};
export type UnitCatalog = { items: InventoryUnit[] };
type UnitFields = Omit<InventoryUnit, "builtin">;

export type CategoryFields = {
  name: string;
  parentId: string | null;
  sortOrder: number;
};
type CategoryCreate = CategoryFields & {
  categoryNumber?: string;
  active?: boolean;
};
export type CategoryRecord = CategoryFields & {
  id: string;
  categoryNumber: string;
  active: boolean;
  effectiveActive: boolean;
  version: number;
};
export type CategoryContentRecord = CategoryRecord & {
  content: CategoryContent[];
  contentLanguages: ContentLanguageConfig;
};
export type ArticleCategory = CategoryRecord & { count: number };
export type CategoryImpact = {
  descendants: { id: string; name: string }[];
  articles: { id: string; sku: string; name: string }[];
  articleCount: number;
  assignmentCount: number;
  primaryArticleCount: number;
};

export type ArticleList = {
  pricing?: ArticlePagePricing;
  items: ArticleRow[];
  total: number;
  mpnAmbiguous: boolean;
  page: number;
  pageSize: number;
  locations: string[];
  categories: ArticleCategory[];
  counts: { all: number; uncategorized: number };
};

export type ArticleListQuery = {
  q: string;
  category: string;
  descendants: boolean;
  location: string;
  warehouseId?: string;
  locationId?: string;
  manufacturerId?: string;
  brandId?: string;
  mpn?: string;
  itemGroupId?: string;
  tagIds?: string[];
  withoutItemGroup?: boolean;
  withoutTags?: boolean;
  attributeFilters?: AttributeFilter[];
  masterFilters?: ArticleMasterFilters;
  bundleFilters?: BundleFilters;
  bundleComponent?: boolean;
  includeQuality?: boolean;
  contentFilters?: ArticleContentFilters;
  mediaFilters?: ArticleMediaFilters;
  pricingColumns?: ArticlePriceColumn[];
  priceOn?: string;
  priceCurrency?: ArticlePagePricing["currency"];
  priceListId?: string;
  priceTaxBasisPoints?: number;
  sort: ArticleColumn;
  direction: "asc" | "desc";
  page: number;
  pageSize: number;
};

export type ArticlePatch = {
  version: number;
  manufacturerId?: string | null;
  brandId?: string | null;
  itemGroupId?: string | null;
  tagIds?: string[];
  manufacturerPartNumber?: string | null;
  name?: string;
  ean?: string | null;
  categoryIds?: string[];
  primaryCategoryId?: string | null;
  identifiers?: ArticleIdentifierInput[];
  units?: ArticleUnitInput[];
  attributes?: AttributeChange[];
  variantGroupVersion?: number;
  groupContentRevision?: string;
  master?: ArticleMasterPatch;
  content?: ArticleContent[];
};
type ArticleCreate = Pick<ArticleIdentity, "sku" | "name"> & {
  baseUnitCode: string;
  ean?: string | null;
  location?: string;
  activate?: boolean;
  master?: ArticleMasterPatch;
};

export const inventoryPath = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/inventory`;

export const articlePath = (base: string, id: string) =>
  `${base}/articles/${encodeURIComponent(id)}`;

export function articleListPath(base: string, query: ArticleListQuery) {
  const {
    location,
    warehouseId,
    locationId,
    q,
    manufacturerId,
    brandId,
    mpn,
    itemGroupId,
    tagIds,
    withoutItemGroup,
    withoutTags,
    attributeFilters,
    masterFilters,
    bundleFilters,
    bundleComponent,
    includeQuality,
    contentFilters,
    mediaFilters,
    pricingColumns,
    priceOn,
    priceCurrency,
    priceListId,
    priceTaxBasisPoints,
    ...parameters
  } = query;
  const params = new URLSearchParams(
    Object.entries(parameters).map(([key, value]) => [key, String(value)]),
  );
  if (location) params.set("location", location);
  if (warehouseId) params.set("warehouseId", warehouseId);
  if (locationId) params.set("locationId", locationId);
  if (q) params.set("q", q);
  if (manufacturerId) params.set("manufacturerId", manufacturerId);
  if (brandId) params.set("brandId", brandId);
  if (mpn) params.set("mpn", mpn);
  if (itemGroupId) params.set("itemGroupId", itemGroupId);
  if (tagIds?.length) params.set("tagIds", tagIds.join(","));
  if (withoutItemGroup) params.set("withoutItemGroup", "true");
  if (withoutTags) params.set("withoutTags", "true");
  if (attributeFilters?.length) params.set("attributeFilters", JSON.stringify(attributeFilters));
  if (bundleComponent) params.set("bundleComponent", "true");
  for (const [key, value] of Object.entries({ ...masterFilters, ...bundleFilters })) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  for (const [key, value] of Object.entries(contentFilters ?? {})) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  for (const [key, value] of Object.entries(mediaFilters ?? {})) {
    if (value !== undefined) params.set(key, String(value));
  }
  if (includeQuality) params.set("includeQuality", "true");
  if (pricingColumns?.length) {
    params.set("pricingColumns", pricingColumns.join(","));
    if (priceOn) params.set("priceOn", priceOn);
    if (priceCurrency) params.set("priceCurrency", priceCurrency);
    if (priceListId) params.set("priceListId", priceListId);
    if (priceTaxBasisPoints !== undefined)
      params.set("priceTaxBasisPoints", String(priceTaxBasisPoints));
  }
  return `${base}/articles?${params}`;
}

export const articlePreferencePath = (base: string) =>
  `${base}/article-list-preference`;

export const createArticle = (base: string, input: ArticleCreate) =>
  post<ArticleDetail>(`${base}/articles`, input);

export const patchArticle = (base: string, id: string, input: ArticlePatch) =>
  patch<ArticleDetail>(articlePath(base, id), input);

export const addArticlePosition = (
  base: string,
  id: string,
  input: { location: string } | { locationId: string } | { useDefault: true },
) => post<ArticleDetail>(`${articlePath(base, id)}/positions`, input);

const categoryPath = (base: string, id: string) =>
  `${base}/categories/${encodeURIComponent(id)}`;

export const contentLanguagesPath = (base: string) => `${base}/content-languages`;

export const categoryContentPath = (base: string, id: string) => `${categoryPath(base, id)}/content`;

export const categoryImpactPath = (base: string, id: string) =>
  `${categoryPath(base, id)}/impact`;

export const createCategory = (base: string, input: CategoryCreate) =>
  post<CategoryRecord>(`${base}/categories`, input);

export const patchCategory = (
  base: string,
  id: string,
  input: Partial<CategoryCreate> & { version: number; content?: CategoryContent[] },
) => patch<CategoryRecord>(categoryPath(base, id), input);

export const duplicateCategory = (
  base: string,
  id: string,
  input: CategoryFields & { version: number; active: boolean; copyContent?: boolean; copyMedia?: boolean },
) => post<CategoryRecord>(`${categoryPath(base, id)}/duplicate`, input);

export const unitCatalogPath = (base: string) => `${base}/units`;

export const createUnit = (base: string, input: UnitFields) =>
  post<InventoryUnit>(unitCatalogPath(base), input);

export const patchUnit = (
  base: string,
  code: string,
  fields: Omit<UnitFields, "code">,
) =>
  patch<InventoryUnit>(
    `${unitCatalogPath(base)}/${encodeURIComponent(code)}`,
    fields,
  );

export const deleteUnit = (base: string, code: string) =>
  remove(`${unitCatalogPath(base)}/${encodeURIComponent(code)}`);

export const lookupArticle = (base: string, code: string) =>
  api<ArticleDetail>(
    `${base}/articles/lookup?${new URLSearchParams({ code })}`,
  );
