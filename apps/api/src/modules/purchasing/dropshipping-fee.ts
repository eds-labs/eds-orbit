import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  DropshippingFee,
  supplierDropshippingFeeUpdate,
  supplierDropshippingFeeView,
} from "../../../../../packages/schemas/src/purchasing-dropshipping-fee.ts";
import { audit, DomainError } from "../../shared.ts";
import { knownCurrency } from "./prices.ts";

type FeeView = z.output<typeof supplierDropshippingFeeView>;
type FeeUpdate = z.output<typeof supplierDropshippingFeeUpdate>;
type FeeColumns = {
  dropshipFeeNetMicros: bigint | null;
  dropshipFeeCurrency: string | null;
};

const supplierScope = ({ workspaceId, projectId }: Scope, id: string) => ({
  workspaceId,
  projectId,
  id,
});

export function projectDropshippingFee({
  dropshipFeeNetMicros: netMicros,
  dropshipFeeCurrency: currency,
}: FeeColumns): DropshippingFee | null {
  return netMicros === null || currency === null
    ? null
    : { currency, net: formatMicros(netMicros, 6) };
}

async function supplierFee(tx: DbTx, scope: Scope, supplierId: string) {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: supplierScope(scope, supplierId),
    select: {
      active: true,
      version: true,
      dropshipFeeNetMicros: true,
      dropshipFeeCurrency: true,
    },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  return supplier;
}

export async function readSupplierDropshippingFee(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
): Promise<FeeView> {
  const supplier = await supplierFee(tx, scope, supplierId);
  return { version: supplier.version, fee: projectDropshippingFee(supplier) };
}

export async function updateSupplierDropshippingFee(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: FeeUpdate,
): Promise<FeeView> {
  const current = await supplierFee(tx, scope, supplierId);
  if (current.version !== input.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (input.fee && !current.active)
    throw new DomainError("SUPPLIER_ARCHIVED", 409);

  if (input.fee) knownCurrency(input.fee.currency);
  const fields: FeeColumns = {
    dropshipFeeNetMicros: input.fee ? decimalToMicros(input.fee.net) : null,
    dropshipFeeCurrency: input.fee?.currency ?? null,
  };
  if (
    current.dropshipFeeNetMicros === fields.dropshipFeeNetMicros &&
    current.dropshipFeeCurrency === fields.dropshipFeeCurrency
  )
    return { version: current.version, fee: projectDropshippingFee(current) };

  const changed = await tx.purchasingSupplier.updateMany({
    where: { ...supplierScope(scope, supplierId), version: input.version },
    data: { ...fields, version: { increment: 1 } },
  });
  if (changed.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);

  const version = input.version + 1;
  await audit(
    tx,
    scope,
    "purchasing.supplier.dropshipping_fee.updated",
    supplierId,
    { fields: ["dropshippingFee"], version },
  );
  return { version, fee: projectDropshippingFee(fields) };
}
