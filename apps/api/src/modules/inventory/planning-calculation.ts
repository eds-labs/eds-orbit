import type { PlanningView } from "../../../../../packages/schemas/src/inventory-planning.ts";
import { MAX_STOCK_QUANTITY } from "./stock-balances.ts";

type Inputs = Pick<PlanningView, "policy" | "free" | "inbound" | "sales">;
type Projection = Pick<
  PlanningView,
  | "projected"
  | "threshold"
  | "belowSafety"
  | "suggested"
  | "exceedsMaximum"
  | "coverageDays"
  | "coverageState"
>;

export function calculateInventoryPlan({
  policy,
  free,
  inbound,
  sales,
}: Inputs): Projection {
  const projected =
    inbound && sales
      ? free + inbound.normal + inbound.replacement - sales.unreserved
      : null;
  const coverageState: Projection["coverageState"] = !policy
    ? "unconfigured"
    : !sales
      ? "unavailable"
      : sales.sold === 0
        ? "no_sales"
        : "known";
  const coverageDays =
    policy && sales && sales.sold > 0
      ? Math.round(((free * policy.salesWindowDays) / sales.sold) * 100) / 100
      : null;
  const noProposal = {
    projected,
    coverageDays,
    coverageState,
    suggested: null,
    exceedsMaximum: false,
  };
  if (!policy)
    return { ...noProposal, threshold: "unconfigured", belowSafety: null };
  if (projected === null)
    return { ...noProposal, threshold: "unknown", belowSafety: null };
  const belowSafety = projected < policy.safetyStock;
  if (projected > policy.reorderPoint) {
    return {
      ...noProposal,
      threshold: "above_reorder",
      belowSafety,
      exceedsMaximum: projected > policy.maximum,
    };
  }

  // The maximum is a planning target. An explicit lot instead builds up to
  // the reorder boundary and at least the fixed lot. Rule rounding may exceed max.
  const raw =
    policy.orderLot === null
      ? policy.maximum - projected
      : Math.max(policy.orderLot, policy.reorderPoint - projected);
  const rounded =
    Math.ceil(Math.max(raw, policy.minimumOrder) / policy.multiple) *
    policy.multiple;
  return {
    ...noProposal,
    threshold:
      projected < policy.minimum ? "below_minimum" : "at_or_below_reorder",
    belowSafety,
    suggested: rounded <= MAX_STOCK_QUANTITY ? rounded : null,
    exceedsMaximum: projected + rounded > policy.maximum,
  };
}
