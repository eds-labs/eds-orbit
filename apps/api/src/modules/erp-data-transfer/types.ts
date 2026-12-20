import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export const datasets = {
  customerGroups: "Customer groups",
  customers: "Customers",
  suppliers: "Suppliers",
  categories: "Article categories",
  articles: "Articles",
  variants: "Article variants",
  supplierArticles: "Article suppliers",
  purchasePrices: "Purchase prices",
  salePrices: "Sale prices",
  openingStock: "Opening stock",
  stockCorrections: "Stock corrections",
} as const;
export type Dataset = keyof typeof datasets;
export type TransferRow = Record<string, string>;
export type Field = {
  key: string;
  label: string;
  required?: boolean;
  identity?: boolean;
};
export type PermissionRequirement = {
  moduleId: string;
  read: PermissionDef | readonly PermissionDef[];
  write: PermissionDef | readonly PermissionDef[];
};
export type PreparedRow = {
  key: string;
  recordId?: string;
  revision?: string;
  kind?: "book";
  command?: unknown;
  warning?: string;
  before: TransferRow | null;
  after: TransferRow;
  apply(runId: string): Promise<void | string>;
};
export type TransferAdapter = {
  fields: readonly Field[];
  identityField?: string;
  permissions: readonly PermissionRequirement[];
  list(tx: DbTx, scope: Scope): Promise<TransferRow[]>;
  prepare(
    tx: DbTx,
    scope: Scope,
    row: TransferRow,
    knownIdentity?: string,
  ): Promise<PreparedRow>;
  validateBatch?(
    tx: DbTx,
    scope: Scope,
    rows: readonly PreparedRow[],
  ): Promise<ReadonlyMap<string, string>>;
  applyBatch?(
    tx: DbTx,
    scope: Scope,
    rows: readonly PreparedRow[],
    runId: string,
  ): Promise<void>;
};
