import type { SalesCurrency } from "../../../../../packages/schemas/src/sales-line.ts";

type OrderAdvanceIdentity = {
  workspaceId: string;
  projectId: string;
  orderId: string;
  partnerId: string;
  currency: SalesCurrency;
};

type OrderAdvanceRequirement = OrderAdvanceIdentity & {
  requiredMicros: bigint;
};

type EffectiveOrderAdvance = OrderAdvanceIdentity & {
  effectiveMicros: bigint;
};

type OrderAdvanceEligibility =
  | { status: "unavailable" }
  | { status: "held" | "satisfied"; effectiveMicros: bigint };

/**
 * For an order with a prepayment requirement, evaluate a fresh Finance total
 * of confirmed, still-effective allocations. Read both inputs in the
 * authorization and transaction context of the calling operation.
 *
 * A missing total means the payment status is unknown. A successful Finance
 * read with no qualifying allocations supplies zero. Applying an advance to an
 * invoice uses a separate balance.
 */
export function evaluateOrderAdvanceEligibility(
  requirement: OrderAdvanceRequirement,
  advance: EffectiveOrderAdvance | null,
): OrderAdvanceEligibility {
  if (
    requirement.requiredMicros <= 0n ||
    !advance ||
    advance.effectiveMicros < 0n ||
    advance.workspaceId !== requirement.workspaceId ||
    advance.projectId !== requirement.projectId ||
    advance.orderId !== requirement.orderId ||
    advance.partnerId !== requirement.partnerId ||
    advance.currency !== requirement.currency
  ) {
    return { status: "unavailable" };
  }

  return {
    status:
      advance.effectiveMicros >= requirement.requiredMicros
        ? "satisfied"
        : "held",
    effectiveMicros: advance.effectiveMicros,
  };
}
