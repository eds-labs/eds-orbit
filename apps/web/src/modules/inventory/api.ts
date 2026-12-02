import { api, patch, post, remove } from "@/lib/api";
import type {
  ArticleUnitRole,
  IdentifierKind,
  UnitDimension,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";

export const articleColumns = [
  "sku",
  "name",
  "onHand",
  "reserved",
  "available",
  "ean",
  "unit",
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

type Quantity = { onHand: number; reserved: number; available: number };
export type ArticleRow = ArticleIdentity & Quantity;
export type StockPosition = Quantity & { id: string; location: string };
export type ArticleDetail = ArticleIdentity & {
  categoryIds: string[];
  positions: StockPosition[];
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
export type ArticleCategory = CategoryFields & { id: string; count: number };

export type ArticleList = {
  items: ArticleRow[];
  total: number;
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
  sort: ArticleColumn;
  direction: "asc" | "desc";
  page: number;
  pageSize: number;
};

export type ArticlePatch = {
  version: number;
  name?: string;
  ean?: string | null;
  categoryIds?: string[];
  identifiers?: ArticleIdentifierInput[];
  units?: ArticleUnitInput[];
};
type ArticleCreate = Pick<ArticleIdentity, "sku" | "name"> & {
  baseUnitCode: string;
  ean?: string | null;
  location?: string;
};

export const inventoryPath = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/inventory`;

export const articlePath = (base: string, id: string) =>
  `${base}/articles/${encodeURIComponent(id)}`;

export function articleListPath(base: string, query: ArticleListQuery) {
  const { location, q, ...parameters } = query;
  const params = new URLSearchParams(
    Object.entries(parameters).map(([key, value]) => [key, String(value)]),
  );
  if (location) params.set("location", location);
  if (q) params.set("q", q);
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
  input: { location: string },
) => post<ArticleDetail>(`${articlePath(base, id)}/positions`, input);

export const createCategory = (base: string, input: CategoryFields) =>
  post<CategoryFields & { id: string }>(`${base}/categories`, input);

export const patchCategory = (
  base: string,
  id: string,
  input: CategoryFields,
) =>
  patch<CategoryFields & { id: string }>(
    `${base}/categories/${encodeURIComponent(id)}`,
    input,
  );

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
