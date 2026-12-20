import type { AttributeFilter } from "../../../../../packages/module-contracts/src/item-attributes.ts";

import type { BundleFilters } from "./bundle-api";
import type { ArticleMediaFilters } from "./media-api";
import type { ArticleContentFilters } from "./content-draft";
import type { ArticleMasterFilters } from "./article-master-api";

export const inventoryHref = (projectId: string) =>
  `/p/${encodeURIComponent(projectId)}/inventory`;

export function taxRatesHref(projectId: string, taxClassId?: string | null) {
  const params = new URLSearchParams({ erpView: "tax-rates" });
  if (taxClassId) params.set("taxClass", taxClassId);
  return `${inventoryHref(projectId)}/tax-rates?${params}`;
}

export const articleHref = (projectId: string, articleId: string) =>
  `${inventoryHref(projectId)}/articles/${encodeURIComponent(articleId)}`;

export function articleIdFromPath(projectId: string, pathname: string) {
  const parent = `${inventoryHref(projectId)}/articles/`;
  if (!pathname.startsWith(parent)) return null;
  const id = pathname.slice(parent.length).replace(/\/$/, "");
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
    ? id.toLowerCase()
    : null;
}

export type ListContext = {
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
  contentFilters?: ArticleContentFilters;
  mediaFilters?: ArticleMediaFilters;
  page: number;
  selectedId: string | null;
};

export const initialArticleList: ListContext = {
  q: "",
  category: "all",
  descendants: true,
  location: "",
  page: 1,
  selectedId: null,
};
const pages = new Map<string, ListContext>();

export function readArticleList(scope: string) {
  return pages.get(scope) ?? initialArticleList;
}

export function rememberArticleList(scope: string, context: ListContext) {
  pages.delete(scope);
  if (pages.size >= 24) pages.delete(pages.keys().next().value!);
  pages.set(scope, context);
}

type Visit = { articleId: string; listSearch?: string; scroll?: { top: number; left: number } };
const visits = new Map<string, Visit>();

// A same-tab visit carries only navigation metadata. The article draft has
// its own store and is already isolated by the same scope and article ID.
function rememberVisit(scope: string, visit: Visit) {
  visits.delete(scope);
  if (visits.size >= 24) visits.delete(visits.keys().next().value!);
  visits.set(scope, visit);
}

export function rememberArticleVisit(scope: string, articleId: string) {
  rememberVisit(scope, {
    articleId,
    listSearch: window.location.search,
    scroll: { top: window.scrollY, left: window.scrollX },
  });
}

export function ensureArticleReturn(scope: string, articleId: string) {
  if (visits.get(scope)?.articleId !== articleId)
    rememberVisit(scope, { articleId });
}

export function articleVisit(scope: string) {
  return visits.get(scope);
}

export function clearArticleVisit(scope: string) {
  visits.delete(scope);
}
