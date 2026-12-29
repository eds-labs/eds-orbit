import { describe, expect, it } from "vitest";
import type {
  ShippingRule,
  ShippingZone,
  TariffCandidate,
  TariffContext,
} from "../../../packages/schemas/src/logistics-tariffs.ts";
import { evaluateShippingTariff } from "../src/modules/logistics/tariff-evaluator.ts";

const methodId = "00000000-0000-4000-8000-000000000001";
const ruleId = "00000000-0000-4000-8000-000000000011";
const zoneId = "00000000-0000-4000-8000-000000000021";
const rule: ShippingRule = {
  id: ruleId,
  revisionId: "00000000-0000-4000-8000-000000000012",
  version: 1,
  code: "STANDARD",
  name: "Synthetic rate",
  methodId,
  zoneId: null,
  priority: 10,
  enabled: true,
  validFrom: "2026-12-01T10:00:00+01:00",
  validUntil: "2026-12-31T12:00:00+01:00",
  conditions: {},
  effect: {
    eligibility: "allow",
    price: { kind: "fixed", amount: "12.5", currency: "EUR" },
  },
};
const zone: ShippingZone = {
  id: zoneId,
  code: "DE",
  name: "Germany",
  active: true,
  countries: ["DE"],
  version: 3,
};
const candidate: TariffCandidate = {
  methodId,
  baseAmount: "9",
  baseCurrency: "EUR",
  safety: "allowed",
};
const context: TariffContext = {
  country: "DE",
  postalCode: "01234",
  weightGrams: 1000,
  lengthMm: 200,
  widthMm: 200,
  heightMm: 100,
  orderValue: { net: "99.999999", gross: "100.000001", currency: "EUR" },
  customerGroupIds: [],
  shippingClassIds: [],
  hazardous: false,
  quantity: { amount: 4, unitCode: "piece" },
};
const now = new Date("2026-12-15T00:00:00Z");
const base = { price: { amount: "9", currency: "EUR" }, reason: "BASE_RATE" };

describe("AP04.09 shipping tariff evaluator", () => {
  it("prefers an exact channel and preserves the internal standard and shared veto", () => {
    const channelId = "00000000-0000-4000-8000-000000000031";
    const channelRule: ShippingRule = {
      ...rule, channelId, id: "00000000-0000-4000-8000-000000000032", priority: 1,
      effect: { eligibility: "allow", price: { kind: "free" } },
    };
    const otherChannel = { ...channelRule, channelId: "00000000-0000-4000-8000-000000000033" };
    const evaluate = (rules: ShippingRule[], selected?: string, facts = context, method = candidate) =>
      evaluateShippingTariff(facts, method, rules, [zone], now, selected);
    expect(evaluate([rule, channelRule])).toMatchObject({ ruleId: rule.id });
    expect(evaluate([rule, otherChannel], channelId)).toMatchObject({ ruleId: rule.id });
    expect(evaluate([rule, channelRule], channelId)).toMatchObject({ ruleId: channelRule.id, price: { amount: "0" } });
    const higher = { ...channelRule, id: "00000000-0000-4000-8000-000000000034", priority: 2 };
    expect(evaluate([rule, channelRule, higher], channelId)).toMatchObject({ ruleId: higher.id });
    expect(evaluate([rule, channelRule, { ...higher, priority: 1 }], channelId)).toMatchObject({ reason: "PRIORITY_CONFLICT" });
    expect(evaluate([rule, channelRule, { ...higher, conditions: { weightGrams: { max: 100 } } }],
      channelId, { ...context, weightGrams: null })).toMatchObject({ reason: "CONTEXT_INCOMPLETE" });
    const veto = { eligibility: "exclude", price: { kind: "base" } } as const;
    expect(evaluate([{ ...rule, effect: veto }, channelRule], channelId)).toMatchObject({ reason: "RULE_EXCLUDED", ruleId: rule.id });
    expect(evaluate([rule, channelRule], channelId, context, { ...candidate, safety: "blocked" })).toMatchObject({ reason: "SAFETY_BLOCKED" });
  });

  it("uses inclusive grams and millimeters, scoped zones and zero-prefixed postcodes", () => {
    const rules = [
      {
        ...rule,
        zoneId,
        conditions: {
          postal: { country: "DE", mode: "prefix" as const, value: "01" },
          weightGrams: { min: 1000, max: 1000 },
          lengthMm: { max: 200 },
          volumeMm3: { max: 4_000_000 },
        },
      },
    ];
    expect(
      evaluateShippingTariff(context, candidate, rules, [zone], now),
    ).toMatchObject({
      price: { amount: "12.5", currency: "EUR" },
      ruleRevisionId: rule.revisionId,
      zoneId,
      zoneVersion: 3,
    });
    for (const changes of [
      { country: "NL" },
      { postalCode: "11234" },
      { weightGrams: 1001 },
      { lengthMm: 201 },
    ]) {
      expect(
        evaluateShippingTariff(
          { ...context, ...changes },
          candidate,
          rules,
          [zone],
          now,
        ),
      ).toMatchObject(base);
    }
    expect(
      evaluateShippingTariff(
        { ...context, postalCode: "1234" },
        candidate,
        rules,
        [zone],
        now,
      ),
    ).toMatchObject({
      eligibility: "incomplete",
      price: null,
    });
  });

  it("calculates chargeable grams exactly and rounds up once", () => {
    const rules = [
      {
        ...rule,
        conditions: {
          weightGrams: { min: 1334, max: 1334 },
          dimensionalDivisor: 3000,
        },
      },
    ];
    expect(
      evaluateShippingTariff(context, candidate, rules, [], now),
    ).toMatchObject({
      ruleId,
      chargeableWeightGrams: 1334,
    });
    expect(
      evaluateShippingTariff(
        { ...context, heightMm: null },
        candidate,
        rules,
        [],
        now,
      ),
    ).toMatchObject({
      eligibility: "incomplete",
      price: null,
    });
  });

  it("uses explicit gross versus net value and selects one higher-priority free rule over a fixed rate", () => {
    const free: ShippingRule = {
      ...rule,
      id: "00000000-0000-4000-8000-000000000013",
      priority: 11,
      conditions: {
        orderValue: { min: "100.000001", basis: "gross", currency: "EUR" },
      },
      effect: { eligibility: "allow", price: { kind: "free" } },
    };
    expect(
      evaluateShippingTariff(context, candidate, [rule, free], [], now),
    ).toMatchObject({
      price: { amount: "0", currency: "EUR" },
      matchedRuleIds: [free.id, rule.id],
      ruleId: free.id,
    });
    const net = {
      ...free,
      conditions: {
        orderValue: {
          min: "100.000001",
          basis: "net" as const,
          currency: "EUR",
        },
      },
    };
    expect(
      evaluateShippingTariff(context, candidate, [rule, net], [], now),
    ).toMatchObject({ ruleId });
    expect(
      evaluateShippingTariff(
        { ...context, orderValue: null },
        candidate,
        [rule, free],
        [],
        now,
      ),
    ).toMatchObject({
      eligibility: "incomplete",
      price: null,
    });
    expect(
      evaluateShippingTariff(
        { ...context, orderValue: { ...context.orderValue!, currency: "USD" } },
        candidate,
        [rule],
        [],
        now,
      ),
    ).toMatchObject({
      reason: "CURRENCY_MISMATCH",
      price: null,
    });
  });

  it("uses a half-open validity interval and never revives older revisions after reassignment", () => {
    expect(
      evaluateShippingTariff(
        context,
        candidate,
        [rule],
        [],
        new Date("2026-12-01T09:00:00Z"),
      ).ruleId,
    ).toBe(ruleId);
    expect(
      evaluateShippingTariff(
        context,
        candidate,
        [rule],
        [],
        new Date("2026-12-31T11:00:00Z"),
      ),
    ).toMatchObject(base);
    expect(
      evaluateShippingTariff(
        context,
        candidate,
        [
          rule,
          {
            ...rule,
            version: 2,
            methodId: "00000000-0000-4000-8000-000000000021",
          },
        ],
        [],
        now,
      ),
    ).toMatchObject(base);
  });

  it("rejects equally ranked rules and resolves safety before commercial pricing", () => {
    const duplicate = { ...rule, id: "00000000-0000-4000-8000-000000000013" };
    expect(
      evaluateShippingTariff(context, candidate, [rule, duplicate], [], now),
    ).toMatchObject({
      eligibility: "conflict",
      price: null,
    });
    expect(
      evaluateShippingTariff(
        context,
        { ...candidate, safety: "blocked" },
        [rule, duplicate],
        [],
        now,
      ),
    ).toMatchObject({
      eligibility: "excluded",
      reason: "SAFETY_BLOCKED",
      price: null,
    });
    expect(
      evaluateShippingTariff(
        context,
        { ...candidate, safety: "incomplete" },
        [rule],
        [],
        now,
      ),
    ).toMatchObject({
      eligibility: "incomplete",
      reason: "SAFETY_INCOMPLETE",
      price: null,
    });
  });

  it("distinguishes known group, class, hazard and quantity from unknown or mixed context", () => {
    const rules = [
      {
        ...rule,
        conditions: {
          customerGroupIds: [rule.id],
          shippingClassIds: [zone.id],
          hazardous: false,
          quantity: { unitCode: "piece", min: 4, max: 4 },
        },
      },
    ];
    const completed = {
      ...context,
      customerGroupIds: [rule.id],
      shippingClassIds: [zone.id],
    };
    expect(
      evaluateShippingTariff(completed, candidate, rules, [], now).ruleId,
    ).toBe(ruleId);
    expect(
      evaluateShippingTariff(
        { ...completed, shippingClassIds: [zone.id, rule.id] },
        candidate,
        rules,
        [],
        now,
      ),
    ).toMatchObject(base);
    for (const changes of [
      { customerGroupIds: null },
      { hazardous: null },
      { quantity: { amount: 4, unitCode: "carton" } },
    ]) {
      expect(
        evaluateShippingTariff(
          { ...completed, ...changes },
          candidate,
          rules,
          [],
          now,
        ),
      ).toMatchObject({
        eligibility: "incomplete",
        price: null,
      });
    }
  });
});
