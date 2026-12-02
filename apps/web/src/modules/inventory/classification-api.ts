import { patch, post } from "@/lib/api";
import { ERP_TAG_COLORS } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import type { ArticleItemGroup, ArticleTag } from "./api";
import { inventoryHref } from "./article-navigation";

export { ERP_TAG_COLORS };
export type ErpTagColor = (typeof ERP_TAG_COLORS)[number];
export type ClassificationKind = "item-groups" | "article-tags";
export type ClassificationStatus = "all" | "active" | "inactive";

type Common = {
  description: string | null;
  version: number;
  articleCount: number;
  createdAt: string;
  updatedAt: string;
};
export type ItemGroup = ArticleItemGroup & Common & { sortOrder: number };
export type ErpTag = ArticleTag & Common & { domain: string };
export type ClassificationRecord = ItemGroup | ErpTag;
export type ClassificationPage<
  T extends ClassificationRecord = ClassificationRecord,
> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

type ClassificationValues = {
  name: string;
  description: string | null;
  active: boolean;
  groupNumber?: string;
  sortOrder?: number;
  color?: ErpTagColor;
};

export const classificationHref = (
  projectId: string,
  kind: ClassificationKind,
) => `${inventoryHref(projectId)}/${kind}`;

export function classificationPath(
  base: string,
  kind: ClassificationKind,
  id?: string,
) {
  return id ? `${base}/${kind}/${encodeURIComponent(id)}` : `${base}/${kind}`;
}

export function classificationListPath(
  base: string,
  kind: ClassificationKind,
  query: {
    q?: string;
    status?: ClassificationStatus;
    sort?: string;
    direction?: "asc" | "desc";
    page?: number;
    pageSize?: number;
  },
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== "") params.set(key, String(value));
  return `${classificationPath(base, kind)}?${params}`;
}

export const classificationPreferencePath = (
  base: string,
  kind: ClassificationKind,
) =>
  `${base}/${kind === "item-groups" ? "item-group" : "article-tag"}-list-preference`;

export function saveClassification(
  base: string,
  kind: ClassificationKind,
  values: ClassificationValues,
  original?: ClassificationRecord,
) {
  return original
    ? patch<ClassificationRecord>(classificationPath(base, kind, original.id), {
        ...values,
        version: original.version,
      })
    : post<ClassificationRecord>(classificationPath(base, kind), values);
}
