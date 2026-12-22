import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesCurrency,
  SalesOrderShippingCharge,
} from "../../../../../packages/schemas/src/sales-line.ts";
import type {
  SalesLineTaxEvidence,
  SalesTaxContext,
} from "../../../../../packages/schemas/src/sales-tax.ts";
import { DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { resolveTaxClassRate } from "../inventory/contract.ts";

type ShippingTaxLine = {
  taxBasisPoints: number;
  taxEvidence?: SalesLineTaxEvidence | undefined;
};

export function orderShippingChargeLineId(orderId: string): string {
  const source = hash({ orderId, purpose: "shipping_charge" });
  return `${source.slice(0, 8)}-${source.slice(8, 12)}-4${source.slice(13, 16)}-8${source.slice(17, 20)}-${source.slice(20, 32)}`;
}

/** A customer-facing order charge calculated from a scoped method and the document VAT context. */
export async function resolveOrderShippingCharge(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  {
    methodId,
    currency,
    taxContext,
    lines,
    preview = false,
  }: {
    methodId?: string | null | undefined;
    currency: SalesCurrency;
    taxContext?: SalesTaxContext | null | undefined;
    lines: readonly ShippingTaxLine[];
    preview?: boolean;
  },
): Promise<SalesOrderShippingCharge | undefined> {
  if (!methodId) return;
  const scope = { workspaceId, projectId };
  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...scope, id: methodId, active: true },
    select: {
      type: true,
      baseAmount: true,
      baseCurrency: true,
      taxClassId: true,
    },
  });
  if (!method) throw new DomainError("SHIPPING_METHOD_UNAVAILABLE", 409);
  if (
    method.type === "pickup" ||
    !method.baseAmount ||
    method.baseAmount.isZero()
  )
    return;
  if (method.baseCurrency !== currency)
    throw new DomainError("SALES_SHIPPING_CURRENCY_MISMATCH", 422);
  if (lines.length >= 100)
    throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);

  let unitNet;
  try {
    unitNet = formatMicros(
      parseAmount(method.baseAmount.toString(), currency),
      currency,
    );
  } catch {
    throw new DomainError("SALES_SHIPPING_AMOUNT_INVALID", 422);
  }
  const unresolved = () =>
    new DomainError("SALES_SHIPPING_TAX_UNRESOLVED", 422);
  if (
    taxContext &&
    !preview &&
    lines.some(({ taxEvidence }) => taxEvidence?.status === "missing")
  )
    throw unresolved();

  const treatment = taxContext?.treatment ?? "taxable";
  if (method.taxClassId && treatment === "taxable") {
    if (!taxContext) throw unresolved();
    const { countryCode, on } = taxContext;
    const rate = await resolveTaxClassRate(tx, scope, {
      taxClassId: method.taxClassId,
      countryCode,
      on,
    });
    if (!rate) throw unresolved();
    return {
      unitNet,
      taxBasisPoints: rate.basisPoints,
      taxEvidence: {
        countryCode,
        on,
        treatment,
        basisPoints: rate.basisPoints,
        classId: rate.taxClassId,
        rateId: rate.rateId,
        status: "resolved",
      },
    };
  }

  const first = lines[0];
  if (
    !first ||
    lines.some(({ taxBasisPoints }) => taxBasisPoints !== first.taxBasisPoints)
  )
    throw unresolved();
  if (taxContext && !preview && !first.taxEvidence) throw unresolved();
  return {
    unitNet,
    taxBasisPoints: first.taxBasisPoints,
    ...(first.taxEvidence && { taxEvidence: first.taxEvidence }),
  };
}
