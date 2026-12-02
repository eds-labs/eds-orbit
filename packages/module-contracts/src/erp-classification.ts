/** A single typed assignment scope, independent of Support and CMS tags. */
export const INVENTORY_ARTICLE_TAG_DOMAIN = "inventory.article";

export const ERP_TAG_COLORS = [
  "gray",
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "purple",
  "pink",
] as const;

export type ErpTagColor = (typeof ERP_TAG_COLORS)[number];

/** Keep display casing. Scoped uniqueness and case-insensitive lookup use PostgreSQL. */
export function normalizeErpTagName(name: string) {
  return name.replace(/[ \t\n\r\f\v]+/g, " ").replace(/^ | $/g, "");
}
