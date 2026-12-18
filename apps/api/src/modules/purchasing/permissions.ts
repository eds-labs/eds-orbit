import { permission } from "../../platform/tenancy/permissions.ts";

export const READ = permission("purchasing.read", "Read suppliers", [
  "owner",
  "editor",
  "viewer",
]);
export const WRITE = permission(
  "purchasing.write",
  "Manage supplier profiles",
  ["owner", "editor"],
);
export const SETTINGS = permission(
  "purchasing.settings",
  "Manage supplier groups",
  ["owner"],
);
export const DROPSHIPPING_MANAGE = permission(
  "purchasing.dropshipping.manage",
  "Approve supplier dropshipping destinations",
  ["owner"],
);
export const SUPPLIER_AGREEMENT_MANAGE = {
  ...permission("purchasing.agreement.manage", "Manage supplier agreements", [
    "owner",
  ]),
  sensitive: true,
};
export const SUPPLIER_DOCUMENT_READ = {
  ...permission(
    "purchasing.supplier_document.read",
    "Read supplier document contacts and addresses",
    ["owner", "editor"],
  ),
  sensitive: true,
};
export const ORDER_MINIMUM_MANAGE = {
  ...permission(
    "purchasing.order_minimum.manage",
    "Manage supplier order minimums",
    ["owner"],
  ),
  sensitive: true,
};
export const FREIGHT_MANAGE = {
  ...permission("purchasing.freight.manage", "Manage supplier freight terms", [
    "owner",
  ]),
  sensitive: true,
};
export const DELIVERY_DAYS_MANAGE = {
  ...permission(
    "purchasing.delivery_days.manage",
    "Manage supplier delivery days",
    ["owner"],
  ),
  sensitive: true,
};
export const PRICE_READ = {
  ...permission("purchasing.prices.read", "Read supplier prices", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const PRICE_WRITE = {
  ...permission("purchasing.prices.write", "Append supplier prices", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const PRICE_PUBLISH = {
  ...permission("purchasing.prices.publish", "Publish supplier price revisions and lists", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const COST_WRITE = {
  ...permission("purchasing.costs.write", "Confirm manual calculation cost", ["owner"]),
  sensitive: true,
};
export const ORDER_ISSUE = {
  ...permission(
    "purchasing.orders.issue",
    "Approve and issue purchase orders",
    ["owner"],
  ),
  sensitive: true,
};
export const ORDER_CANCEL = {
  ...permission("purchasing.orders.cancel", "Cancel open purchase quantities", [
    "owner",
  ]),
  sensitive: true,
};
export const ORDER_RETURN = {
  ...permission("purchasing.orders.return", "Post supplier returns", ["owner"]),
  sensitive: true,
};
export const ORDER_REPLACE = {
  ...permission("purchasing.orders.replace", "Approve supplier replacements", [
    "owner",
  ]),
  sensitive: true,
};
export const ORDER_RECEIVE = {
  ...permission("purchasing.orders.receive", "Post purchase order receipts", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const IMPORT_DECIDE = {
  ...permission(
    "purchasing.imports.decide",
    "Approve or reject supplier price imports",
    ["owner"],
  ),
  sensitive: true,
};
export const STOCK_READ = {
  ...permission("purchasing.stock.read", "Read supplier stock reports", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const STOCK_WRITE = permission(
  "purchasing.stock.write",
  "Record supplier stock reports",
  ["owner", "editor"],
);
export const STOCK_SETTINGS = permission(
  "purchasing.stock.settings",
  "Manage supplier stock policy",
  ["owner"],
);

export const permissions = [
  READ,
  WRITE,
  SETTINGS,
  DROPSHIPPING_MANAGE,
  ORDER_MINIMUM_MANAGE,
  SUPPLIER_AGREEMENT_MANAGE,
  SUPPLIER_DOCUMENT_READ,
  FREIGHT_MANAGE,
  DELIVERY_DAYS_MANAGE,
  PRICE_READ,
  PRICE_WRITE,
  PRICE_PUBLISH,
  COST_WRITE,
  ORDER_ISSUE,
  ORDER_CANCEL,
  ORDER_RETURN,
  ORDER_REPLACE,
  ORDER_RECEIVE,
  IMPORT_DECIDE,
  STOCK_READ,
  STOCK_WRITE,
  STOCK_SETTINGS,
];
