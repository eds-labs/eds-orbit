import { describe, expect, it } from "vitest";
import fixtures from "../../../../../docs/erp/requirements/orbit-erp-ap08/fixtures/reference-cases.json";
import { parseAmount } from "../../../../../packages/money/src/index.ts";
import { evaluateOrderAdvanceEligibility } from "./order-advance-eligibility.ts";

const fixture = fixtures.cases.find(({ id }) => id === "F06");
if (
  fixture?.kind !== "advance" ||
  !fixture.first_payment ||
  !fixture.second_payment ||
  !fixture.required_advance_gross
) {
  throw new Error("Missing AP08 fixture F06");
}

const parseEur = (amount: string) => parseAmount(amount, 2);
const firstReceipt = parseEur(fixture.first_payment);
const secondReceipt = parseEur(fixture.second_payment);
const complete = firstReceipt + secondReceipt;

const order = {
  workspaceId: "workspace",
  projectId: "project",
  orderId: "order",
  partnerId: "customer",
  currency: "EUR",
} as const;
const requirement = {
  ...order,
  requiredMicros: parseEur(fixture.required_advance_gross),
};

describe("Sales order advance eligibility", () => {
  it.each([
    {
      step: "request with no confirmed allocation",
      effectiveMicros: 0n,
      satisfied: fixture.no_payment_releases_delivery,
    },
    {
      step: "first confirmed allocation",
      effectiveMicros: firstReceipt,
      satisfied: fixture.first_payment_releases_delivery,
    },
    {
      step: "second confirmed allocation",
      effectiveMicros: complete,
      satisfied: fixture.complete_payment_releases_delivery,
    },
    {
      step: "second allocation reversed",
      effectiveMicros: complete - secondReceipt,
      satisfied: fixture.second_payment_reversal_releases_delivery,
    },
  ])("evaluates F06 after $step", ({ effectiveMicros, satisfied }) => {
    const result = evaluateOrderAdvanceEligibility(requirement, {
      ...order,
      effectiveMicros,
    });
    expect(result.status === "satisfied").toBe(satisfied);
    expect(result.status).not.toBe("unavailable");
    expect(result).toHaveProperty("effectiveMicros", effectiveMicros);
  });

  it.each([
    { difference: "short by a cent", adjustment: "-0.01", status: "held" },
    { difference: "over by a cent", adjustment: "0.01", status: "satisfied" },
  ])("evaluates an exact threshold $difference", ({ adjustment, status }) => {
    const effectiveMicros = requirement.requiredMicros + parseEur(adjustment);
    expect(
      evaluateOrderAdvanceEligibility(requirement, {
        ...order,
        effectiveMicros,
      }),
    ).toEqual({ status, effectiveMicros });
  });

  it.each([
    { scope: "workspace", change: { workspaceId: "other-workspace" } },
    { scope: "project", change: { projectId: "other-project" } },
    { scope: "order", change: { orderId: "other-order" } },
    { scope: "customer", change: { partnerId: "other-customer" } },
    { scope: "currency", change: { currency: "USD" as const } },
  ])("does not satisfy the gate for another $scope", ({ change }) => {
    expect(
      evaluateOrderAdvanceEligibility(requirement, {
        ...order,
        effectiveMicros: complete,
        ...change,
      }),
    ).toEqual({ status: "unavailable" });
  });

  it("distinguishes an unknown Finance result from an effective zero", () => {
    expect(evaluateOrderAdvanceEligibility(requirement, null)).toEqual({
      status: "unavailable",
    });
    expect(
      evaluateOrderAdvanceEligibility(requirement, {
        ...order,
        effectiveMicros: 0n,
      }),
    ).toEqual({ status: "held", effectiveMicros: 0n });
  });

  it.each([0n, -1n])(
    "rejects an invalid required amount of %s micros",
    (requiredMicros) => {
      expect(
        evaluateOrderAdvanceEligibility(
          { ...requirement, requiredMicros },
          {
            ...order,
            effectiveMicros: complete,
          },
        ),
      ).toEqual({ status: "unavailable" });
    },
  );

  it("rejects a negative Finance total", () => {
    expect(
      evaluateOrderAdvanceEligibility(requirement, {
        ...order,
        effectiveMicros: -1n,
      }),
    ).toEqual({ status: "unavailable" });
  });
});
