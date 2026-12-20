import { describe, expect, it } from "vitest";
import { planningPolicyInput } from "../../../../../packages/schemas/src/inventory-planning.ts";
import { calculateInventoryPlan } from "./planning-calculation.ts";

const policy = {
  unitCode: "piece",
  version: 1,
  minimum: 4,
  reorderPoint: 8,
  maximum: 21,
  safetyStock: 2,
  minimumOrder: 5,
  multiple: 4,
  orderLot: null,
  salesWindowDays: 30,
};
const inbound = { normal: 6, replacement: 2, undated: 2, unassigned: 20 };
const sales = { unreserved: 4, sold: 12, returned: 2 };

describe("Inventory planning", () => {
  it("counts assigned inbound once and subtracts only unreserved demand at the inclusive reorder point", () => {
    expect(
      calculateInventoryPlan({ policy, free: 4, inbound, sales }),
    ).toMatchObject({
      projected: 8,
      threshold: "at_or_below_reorder",
      suggested: 16,
      exceedsMaximum: true,
      belowSafety: false,
      coverageDays: 10,
      coverageState: "known",
    });
    expect(
      calculateInventoryPlan({ policy, free: 5, inbound, sales }),
    ).toMatchObject({
      projected: 9,
      threshold: "above_reorder",
      suggested: null,
    });
    expect(
      calculateInventoryPlan({
        policy,
        free: 4,
        inbound: { ...inbound, normal: 0 },
        sales,
      }),
    ).toMatchObject({
      projected: 2,
      threshold: "below_minimum",
      belowSafety: false,
    });
    expect(
      calculateInventoryPlan({
        policy,
        free: 3,
        inbound: { ...inbound, normal: 0 },
        sales,
      }),
    ).toMatchObject({
      projected: 1,
      threshold: "below_minimum",
      belowSafety: true,
    });
  });

  it("combines a fixed lot with minimum and order multiple", () => {
    expect(
      calculateInventoryPlan({
        policy: { ...policy, orderLot: 6 },
        free: 4,
        inbound,
        sales,
      }),
    ).toMatchObject({ suggested: 8, exceedsMaximum: false });
    expect(
      calculateInventoryPlan({
        policy: { ...policy, orderLot: 3, minimumOrder: 9 },
        free: 4,
        inbound,
        sales,
      }),
    ).toMatchObject({ suggested: 12 });
  });

  it("keeps unavailable projections and no-sales coverage explicit", () => {
    expect(
      calculateInventoryPlan({ policy, free: 4, inbound, sales: null }),
    ).toMatchObject({
      projected: null,
      suggested: null,
      threshold: "unknown",
      coverageDays: null,
      coverageState: "unavailable",
    });
    expect(
      calculateInventoryPlan({
        policy,
        free: 4,
        inbound: null,
        sales: { ...sales, sold: 0 },
      }),
    ).toMatchObject({
      projected: null,
      suggested: null,
      coverageDays: null,
      coverageState: "no_sales",
    });
    expect(
      calculateInventoryPlan({ policy: null, free: 4, inbound, sales }),
    ).toMatchObject({
      projected: 8,
      threshold: "unconfigured",
      coverageDays: null,
      coverageState: "unconfigured",
    });
  });

  it("rejects fractional quantities, inconsistent thresholds, and invalid day periods", () => {
    const { unitCode: _, ...input } = policy;
    expect(planningPolicyInput.safeParse(input).success).toBe(true);
    for (const change of [
      { minimum: 2.5 },
      { safetyStock: 5 },
      { reorderPoint: 22 },
      { salesWindowDays: 0 },
      { multiple: 0 },
    ])
      expect(
        planningPolicyInput.safeParse({ ...input, ...change }).success,
      ).toBe(false);
  });
});
