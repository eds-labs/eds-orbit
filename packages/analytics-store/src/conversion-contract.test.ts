import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  conversionConfigSchema,
  goalDefinitionSchema,
  assertConversionConfigRevision,
  sanitizedEventSchema,
} from "./index.ts";
const goal = {
  id: randomUUID(),
  revision: 1,
  name: "Registration",
  kind: "event" as const,
  match: "registration",
  category: "registration" as const,
  enabled: true,
  requireServer: false,
};
describe("conversion input and semantic revision contract", () => {
  it("requires authenticated monetary provenance and minimized opaque metadata", () => {
    const e = {
      id: randomUUID(),
      occurredAt: new Date().toISOString(),
      type: "event",
      name: "purchase",
      url: "https://example.test/",
      source: "server",
      conversion: { key: randomUUID(), amountMinor: 100, currency: "EUR" },
    };
    expect(sanitizedEventSchema.safeParse(e).success).toBe(true);
    for (const extra of [
      { source: "browser" },
      { conversion: { key: "order-123" } },
      { conversion: { ...e.conversion, customerId: "customer" } },
      { conversion: { key: randomUUID(), currency: "EUR" } },
      { conversion: { ...e.conversion, amountMinor: 0.1 } },
      {
        conversion: {
          ...e.conversion,
          amountMinor: Number.MAX_SAFE_INTEGER + 1,
        },
      },
    ])
      expect(sanitizedEventSchema.safeParse({ ...e, ...extra }).success).toBe(
        false,
      );
    expect(
      goalDefinitionSchema.safeParse({ ...goal, category: "purchase" }).success,
    ).toBe(false);
    expect(
      goalDefinitionSchema.safeParse({ ...goal, category: "subscription" })
        .success,
    ).toBe(false);
  });
  it("permits presentation toggles but requires revisions for semantics and valid funnel references", () => {
    const before = { goals: [goal], funnels: [] };
    expect(() =>
      assertConversionConfigRevision(before, {
        goals: [{ ...goal, enabled: false, name: "Renamed" }],
        funnels: [],
      }),
    ).not.toThrow();
    expect(() =>
      assertConversionConfigRevision(before, {
        goals: [{ ...goal, match: "changed" }],
        funnels: [],
      }),
    ).toThrow("ANALYTICS_DEFINITION_REVISION_CONFLICT");
    expect(
      conversionConfigSchema.safeParse({
        goals: [goal],
        funnels: [
          {
            id: randomUUID(),
            revision: 1,
            name: "Flow",
            steps: [
              { goalId: goal.id, goalRevision: 1 },
              { goalId: randomUUID(), goalRevision: 1 },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });
  it("classifies observed goals and requires immutable typed evidence for macro goals", () => {
    const macro = {
      ...goal,
      kind: "business",
      classification: "macro",
      match: "registration_completed",
      requireServer: true,
    };
    expect(goalDefinitionSchema.safeParse(macro).success).toBe(true);
    const goals = [goal, { ...macro, id: randomUUID() }];
    expect(
      conversionConfigSchema.safeParse({
        goals,
        funnels: [
          {
            id: randomUUID(),
            revision: 1,
            name: "Flow",
            steps: goals.map(({ id, revision }) => ({
              goalId: id,
              goalRevision: revision,
            })),
          },
        ],
      }).error?.issues,
    ).toEqual([
      expect.objectContaining({ message: "FUNNEL_BUSINESS_GOAL_UNSUPPORTED" }),
    ]);
    expect(
      goalDefinitionSchema.safeParse({ ...goal, classification: "micro" })
        .success,
    ).toBe(true);
    for (const patch of [
      { ...goal, classification: "macro", requireServer: true },
      { ...macro, classification: "micro" },
      { ...macro, match: "registration" },
      { ...macro, requireServer: false },
    ])
      expect(goalDefinitionSchema.safeParse(patch).success).toBe(false);
    expect(() =>
      assertConversionConfigRevision(
        { goals: [goal], funnels: [] },
        { goals: [{ ...goal, classification: "micro" }], funnels: [] },
      ),
    ).toThrow("ANALYTICS_DEFINITION_REVISION_CONFLICT");
  });
});
