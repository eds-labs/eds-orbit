import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { projectActualShippingCost } from "../../../../../packages/schemas/src/logistics-actual-cost.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { SETTINGS } from "./permissions.ts";

type CostFields = { costMinor: number | null; currency: string | null; costBasis?: string | null };

export function shipmentViewForOperator<T extends CostFields>(scope: Scope, { costBasis: _basis, ...row }: T) {
  return can(scope, SETTINGS) ? row : { ...row, costMinor: null, currency: null };
}

export function visibleActualShippingCost(scope: Scope, { costMinor, currency }: CostFields) {
  return can(scope, SETTINGS) ? projectActualShippingCost(costMinor, currency) : null;
}

export function authorizeActualShippingCost(scope: Scope, input: { actualCost?: unknown }) {
  if (input.actualCost !== undefined) authorize(scope, SETTINGS);
}
