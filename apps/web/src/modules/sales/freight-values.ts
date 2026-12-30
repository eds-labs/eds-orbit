import type { SalesCurrency } from "../../../../../packages/schemas/src/sales-line";
import type { ShippingAgreementTerms } from "../../../../../packages/schemas/src/sales-shipping-agreement";

export type FreightValues = {
  packages: string;
  amount: string;
  basis: "net" | "gross";
  reason: string;
};

export function freightValues(terms?: ShippingAgreementTerms): FreightValues {
  return {
    packages: String(terms?.packageCount ?? ""),
    amount: terms?.manualPrice?.amount ?? "",
    basis: terms?.manualPrice?.basis ?? "net",
    reason: terms?.manualPrice?.reason ?? "",
  };
}

export function freightTerms(
  value: FreightValues,
  currency: SalesCurrency,
): ShippingAgreementTerms {
  const amount = value.amount.trim().replace(",", ".");
  return {
    ...(value.packages && { packageCount: Number(value.packages) }),
    ...((amount || value.reason.trim()) && {
      manualPrice: {
        amount,
        currency,
        basis: value.basis,
        reason: value.reason.trim(),
      },
    }),
  };
}
