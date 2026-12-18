import { describe, expect, it } from "vitest";
import type {
  SalesPriceListRevision,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing.ts";
import type { PricingArticle } from "../src/modules/inventory/contract.ts";

import { resolvePrice } from "../src/modules/sales/pricing-resolver.ts";

const on = "2026-12-04";
const article: PricingArticle = {
  id: "article-A",
  version: 3,
  sku: "ART-A",
  name: "Synthetic article A",
  baseUnit: "piece",
  nativeUnit: "piece",
  taxClassId: null,
  units: [
    { code: "piece", numerator: "1", denominator: "1" },
    { code: "carton", numerator: "6", denominator: "1" },
  ],
};
const customer = {
  id: "customer",
  version: 1,
  groupId: "group",
  groupVersion: 1,
};
const list = (listId: string, standard = false): SalesPriceListRevision => ({
  id: listId + "-v1",
  listId,
  standard,
  version: 1,
  currency: "EUR",
  code: listId,
  name: listId,
  validFrom: "2026-11-01",
  validUntil: null,
  archived: false,
  recordedBy: "synthetic",
  recordedAt: "2026-11-01T00:00:00Z",
});

type PriceValue = Extract<SalesPriceRuleRevision["value"], { kind: "price" }>;
const price = (
  net: string,
  override: Partial<PriceValue> = {},
): PriceValue => ({
  kind: "price",
  net,
  campaign: false,
  combinable: false,
  convert: false,
  ...override,
});

function rule(
  ruleId: string,
  value: SalesPriceRuleRevision["value"],
  override: Partial<SalesPriceRuleRevision> = {},
): SalesPriceRuleRevision {
  return {
    id: ruleId + "-v1",
    ruleId,
    value,
    kind: value.kind,
    version: 1,
    scope: "standard",
    currency: "EUR",
    articleId: article.id,
    unitCode: "piece",
    customerId: null,
    groupId: null,
    listId: null,
    validFrom: "2026-11-01",
    validUntil: null,
    unit: { baseUnit: "piece", numerator: "1", denominator: "1" },
    priority: 0,
    archived: false,
    recordedBy: "synthetic",
    recordedAt: "2026-11-01T00:00:00Z",
    ...override,
  };
}

function resolve(
  rules: SalesPriceRuleRevision[],
  input: Partial<Parameters<typeof resolvePrice>[1]> = {},
  details: Partial<Parameters<typeof resolvePrice>[0]> = {},
) {
  return resolvePrice(
    { article, rules, lists: [], customer, ...details },
    {
      currency: "EUR",
      on,
      quantity: "1",
      ...input,
    },
  );
}
function amount(result: ReturnType<typeof resolve>) {
  expect(result.status).toBe("resolved");
  return result.status === "resolved" ? result.unitNet : null;
}

describe("AP03 deterministic pricing policy", () => {
  it("uses the highest commercial scope, including an explicit exclusive list", () => {
    const standardList = list("standard", true);
    const customerList = list("preferred");
    const lists = [standardList, customerList];
    const standard = rule("standard-price", price("100"), {
      scope: "list",
      listId: standardList.listId,
    });
    const group = rule("group-price", price("90"), {
      scope: "group",
      groupId: customer.groupId,
    });
    const preferred = rule("list-price", price("85"), {
      scope: "list",
      listId: customerList.listId,
    });
    const assignment = rule(
      "customer-assignment",
      { kind: "assignment", exclusive: false },
      {
        scope: "customer",
        customerId: customer.id,
        listId: customerList.listId,
        articleId: null,
        unit: null,
        unitCode: null,
      },
    );
    const fixed = rule("customer-price", price("80"), {
      scope: "customer",
      customerId: customer.id,
    });
    expect(
      amount(
        resolve([standard, group, preferred, assignment, fixed], {}, { lists }),
      ),
    ).toBe("80.00");
    expect(
      amount(resolve([standard, group, preferred, assignment], {}, { lists })),
    ).toBe("85.00");
    expect(amount(resolve([standard, group, assignment], {}, { lists }))).toBe(
      "90.00",
    );
    expect(amount(resolve([standard], {}, { lists }))).toBe("100.00");
    const exclusive = {
      ...assignment,
      value: { kind: "assignment" as const, exclusive: true },
    };
    expect(resolve([standard, group, exclusive], {}, { lists })).toMatchObject({
      status: "unresolved",
      reason: "EXCLUSIVE_PRICE_LIST_NO_MATCH",
      managed: true,
    });
  });

  it("prefers an action inside the winning scope and detects equal-rank conflicts regardless of read order", () => {
    const baseline = rule("standard", price("100"));
    const action = rule("campaign", price("75", { campaign: true }), {
      validFrom: "2026-12-01",
      validUntil: "2026-12-05",
    });
    const fixed = rule("customer", price("80"), {
      scope: "customer",
      customerId: customer.id,
    });
    expect(amount(resolve([baseline, action, fixed]))).toBe("80.00");
    for (const [date, expected] of [
      ["2026-11-30", "100.00"],
      ["2026-12-01", "75.00"],
      ["2026-12-05", "75.00"],
      ["2026-12-06", "100.00"],
    ] as const)
      expect(amount(resolve([baseline, action], { on: date }))).toBe(expected);
    const competing = rule("competing", price("99"));
    expect(resolve([baseline, competing])).toEqual(
      resolve([competing, baseline]),
    );
    expect(resolve([baseline, competing]).status).toBe("conflict");
    const expiredReplacement = rule("standard", price("95"), {
      id: "standard-v2",
      version: 2,
      validFrom: "2026-12-01",
      validUntil: "2026-12-03",
    });
    expect(resolve([baseline, expiredReplacement]).status).toBe("unresolved");
  });

  it("uses inclusive tiers and exact package conversions, with customer discounts before quantity discounts", () => {
    const standard = rule(
      "tier",
      price("100", {
        combinable: true,
        convert: true,
        tiers: [
          { minimum: "10", net: "90" },
          { minimum: "100", net: "80" },
        ],
        quantityDiscounts: [{ minimum: "12", basisPoints: 500 }],
      }),
    );
    const tiersOnly = rule(
      "tier",
      price("100", {
        tiers: [
          { minimum: "10", net: "90" },
          { minimum: "100", net: "80" },
        ],
      }),
    );
    expect(
      ["9", "10", "11", "99", "100", "101"].map((quantity) =>
        amount(resolve([tiersOnly], { quantity }, { customer: null })),
      ),
    ).toEqual(["100.00", "90.00", "90.00", "90.00", "80.00", "80.00"]);
    expect(
      amount(resolve([standard], { quantity: "99" }, { customer: null })),
    ).toBe("85.50");
    const discount = rule(
      "discount",
      { kind: "discount", discount: { type: "percent", basisPoints: 1000 } },
      {
        articleId: null,
        unitCode: null,
        unit: null,
        scope: "customer",
        customerId: customer.id,
      },
    );
    const packageQuote = resolve([standard, discount], {
      quantity: "2",
      unit: "carton",
    });
    expect(packageQuote).toMatchObject({
      status: "resolved",
      unitNet: "486.00",
      snapshot: {
        lineNet: "972.00",
        tier: "10",
        unit: { code: "carton", numerator: "6", denominator: "1" },
      },
    });
    const fixed = rule("fixed", price("80"), {
      scope: "customer",
      customerId: customer.id,
    });
    expect(amount(resolve([standard, discount, fixed]))).toBe("80.00");
    expect(resolve([standard], { unit: "kg" }).status).toBe("not_available");
  });

  it("keeps currencies, variants and RRP separate and rounds once at the native price boundary", () => {
    const rules = [
      rule("article-a", price("1.005")),
      rule("article-b", price("120"), { articleId: "article-B" }),
      rule("rrp", { kind: "retail", net: "130", convert: false }),
      rule("usd", price("110"), { currency: "USD" }),
      rule("usdc", price("1.000001"), { currency: "USDC" }),
    ];
    expect(amount(resolve(rules))).toBe("1.00");
    expect(amount(resolve([rule("article-a", price("1.015"))]))).toBe("1.02");
    expect(amount(resolve(rules, { currency: "USD" }))).toBe("110.00");
    expect(amount(resolve(rules, { currency: "USDC" }))).toBe("1.000001");
    expect(resolve(rules, { currency: "CHF" }).status).toBe("unresolved");
    expect(resolve(rules.slice(1)).status).toBe("unresolved");
  });

  it("keeps missing tax unknown and compares the final payable net against the floor", () => {
    const base = rule(
      "base",
      price("100", {
        combinable: true,
        quantityDiscounts: [{ minimum: "1", basisPoints: 1000 }],
      }),
    );
    const floor = rule("floor", { kind: "floor", net: "95", convert: false });
    expect(resolve([base, floor])).toMatchObject({
      status: "resolved",
      belowFloor: true,
      unitNet: "90.00",
    });
    expect(resolve([floor], { manualUnitNet: "90.00" })).toMatchObject({
      status: "resolved",
      belowFloor: true,
      managed: true,
    });
    const hundred = rule("base", price("100"));
    expect(resolve([hundred])).toMatchObject({
      unitGross: null,
      taxBasisPoints: null,
    });
    expect(resolve([hundred], { manualTaxBasisPoints: 0 })).toMatchObject({
      unitGross: "100.00",
    });
    expect(resolve([hundred], { manualTaxBasisPoints: 1900 })).toMatchObject({
      unitGross: "119.00",
      snapshot: { lineTax: "19.00", lineGross: "119.00" },
    });
  });
});

function released<
  V extends
    import("../../../packages/schemas/src/sales-pricing-drafts.ts").SalesPricingDraftValue,
>(draftId: string, value: V, version = 1) {
  return {
    draftId,
    id: `${draftId}-v${version}`,
    value,
    version,
    archived: false,
    reason: "Synthetic published configuration",
    recordedBy: "synthetic",
    recordedAt: "2026-11-01T00:00:00Z",
  };
}

const formula = (
  listId: string,
  referenceListId: string,
  basisPoints = -1500,
) =>
  released(`formula-${listId}`, {
    kind: "derivation",
    listId,
    referenceListId,
    validFrom: "2026-11-01",
    validUntil: null,
    adjustment: { type: "percent", basisPoints },
  });

const memberships = [
  released("premium", {
    kind: "customerDiscountGroup",
    code: "PREMIUM",
    name: "Premium",
  }),
  released("parts", {
    kind: "articleDiscountGroup",
    code: "PARTS",
    name: "Parts",
  }),
  released("customer-premium", {
    kind: "customerDiscountMembership",
    customerId: customer.id,
    groupId: "premium",
  }),
  released("article-parts", {
    kind: "articleDiscountMembership",
    articleId: article.id,
    groupId: "parts",
  }),
];
const matrixValue = {
  kind: "matrix" as const,
  customerGroupId: "premium",
  articleGroupId: "parts",
  currency: "EUR" as const,
  unitCode: "piece",
  validFrom: "2026-12-01",
  validUntil: "2026-12-05",
  priority: 1,
  combinable: false,
  discount: { type: "percent" as const, basisPoints: 500 },
};

function assignment(listId: string, exclusive = false): SalesPriceRuleRevision {
  return rule(
    "customer-assignment",
    { kind: "assignment", exclusive },
    {
      scope: "customer",
      customerId: customer.id,
      listId,
      articleId: null,
      unit: null,
      unitCode: null,
    },
  );
}

function listRule(
  listId: string,
  net: string,
  options: Partial<PriceValue> = {},
) {
  return rule(`price-${listId}`, price(net, options), {
    scope: "list",
    listId,
  });
}

const individual = (basisPoints: number) =>
  rule(
    "individual-discount",
    {
      kind: "discount",
      discount: { type: "percent", basisPoints },
    },
    { scope: "customer", customerId: customer.id },
  );

describe("PR03 published price decisions", () => {
  it("resolves dated published chains, pins each revision and prefers a concrete target price", () => {
    const lists = [list("standard", true), list("dealer"), list("partner")];
    const releasedDealer = formula("dealer", "partner");
    const releasedPartner = released("formula-partner", {
      kind: "derivation",
      listId: "partner",
      referenceListId: "standard",
      validFrom: "2026-12-01",
      validUntil: "2026-12-05",
      adjustment: { type: "fixed", net: "-5" },
    });
    const fixed = listRule("standard", "100", {
      tiers: [{ minimum: "10", net: "80" }],
    });
    const rules = [assignment("dealer"), fixed];
    const details = { lists, published: [releasedDealer, releasedPartner] };
    expect(resolve(rules, { quantity: "9.999999" }, details)).toMatchObject({
      status: "resolved",
      unitNet: "80.75",
      snapshot: {
        policy: "orbit-sales-pricing-v2",
        rule: { id: fixed.id, version: 1 },
        list: { id: "dealer-v1", version: 1 },
        assignmentScope: "customer",
        validity: { validFrom: "2026-12-01", validUntil: "2026-12-05" },
        derivation: [
          {
            listId: "dealer",
            list: { id: "dealer-v1", version: 1 },
            formula: { id: releasedDealer.id, version: 1 },
          },
          {
            listId: "partner",
            list: { id: "partner-v1", version: 1 },
            formula: { id: releasedPartner.id, version: 1 },
          },
        ],
      },
    });
    expect(amount(resolve(rules, { quantity: "10" }, details))).toBe("63.75");
    expect(amount(resolve(rules, { on: "2026-12-05" }, details))).toBe("80.75");
    expect(amount(resolve(rules, { on: "2026-12-06" }, details))).toBe(
      "100.00",
    );
    expect(
      resolve(
        [assignment("dealer", true), fixed],
        { on: "2026-12-06" },
        details,
      ),
    ).toMatchObject({
      status: "unresolved",
      reason: "EXCLUSIVE_PRICE_LIST_NO_MATCH",
      managed: true,
    });
    expect(
      resolve([...rules, listRule("dealer", "75")], {}, details),
    ).toMatchObject({
      status: "resolved",
      unitNet: "75.00",
      snapshot: { policy: "orbit-sales-pricing-v1" },
    });
  });

  it("blocks cyclic or invalid references, allows eight links and rejects a ninth", () => {
    const lists = [
      list("standard", true),
      ...Array.from({ length: 10 }, (_, index) => list(`d${index}`)),
    ];
    const rules = [
      assignment("d0"),
      listRule("standard", "100"),
      listRule("d8", "8"),
    ];
    const chain = Array.from({ length: 9 }, (_, index) =>
      formula(`d${index}`, `d${index + 1}`, 0),
    );
    expect(amount(resolve(rules, {}, { lists, published: chain }))).toBe(
      "8.00",
    );
    expect(
      resolve(
        [rules[0]!, rules[1]!, listRule("d9", "9")],
        {},
        { lists, published: chain },
      ),
    ).toMatchObject({
      status: "conflict",
      reason: "SALES_PRICING_DRAFT_CHAIN_LIMIT",
    });
    expect(
      resolve(
        rules,
        {},
        { lists, published: [formula("d0", "d1"), formula("d1", "d0")] },
      ),
    ).toMatchObject({
      status: "conflict",
      reason: "SALES_PRICING_DRAFT_CYCLE",
    });
    expect(
      resolve(rules, {}, { lists, published: [formula("d0", "external")] }),
    ).toMatchObject({
      status: "unresolved",
      reason: "SALES_PRICING_DRAFT_LIST_UNAVAILABLE",
      managed: true,
    });
    expect(
      resolve(
        rules,
        {},
        { lists, published: [formula("d0", "standard"), formula("d0", "d8")] },
      ),
    ).toMatchObject({
      status: "conflict",
      reason: "SALES_PRICING_DRAFT_CONFLICT",
    });
    const negative = released("negative", {
      kind: "derivation",
      listId: "d0",
      referenceListId: "standard",
      validFrom: "2026-11-01",
      validUntil: null,
      adjustment: { type: "fixed", net: "-100" },
    });
    expect(resolve(rules, {}, { lists, published: [negative] })).toMatchObject({
      status: "unresolved",
      reason: "SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE",
      managed: true,
    });
  });

  it("chooses one matrix row, honors the individual zero and does not discount locked prices", () => {
    const cell = released("cell", matrixValue);
    const details = { published: [...memberships, cell] };
    const listPrice = rule(
      "standard",
      price("75", {
        combinable: true,
        quantityDiscounts: [{ minimum: "1", basisPoints: 1000 }],
      }),
    );
    expect(resolve([listPrice], {}, details)).toMatchObject({
      status: "resolved",
      unitNet: "71.25",
      snapshot: {
        matrix: {
          rule: { id: cell.id, version: 1 },
          customerMembership: { id: "customer-premium-v1", version: 1 },
          articleMembership: { id: "article-parts-v1", version: 1 },
        },
        quantityDiscount: null,
      },
    });
    expect(amount(resolve([listPrice, individual(800)], {}, details))).toBe(
      "69.00",
    );
    expect(amount(resolve([listPrice, individual(0)], {}, details))).toBe(
      "75.00",
    );
    expect(amount(resolve([listPrice], { on: "2026-12-06" }, details))).toBe(
      "67.50",
    );
    expect(amount(resolve([rule("locked", price("75"))], {}, details))).toBe(
      "75.00",
    );
    expect(
      amount(
        resolve(
          [listPrice],
          {},
          {
            published: [
              ...memberships,
              released("other-unit", { ...matrixValue, unitCode: "carton" }),
            ],
          },
        ),
      ),
    ).toBe("67.50");
    expect(
      resolve(
        [listPrice],
        {},
        { published: [...details.published, released("tie", matrixValue)] },
      ),
    ).toMatchObject({
      status: "conflict",
      reason: "DISCOUNT_MATRIX_CONFLICT",
    });
  });

  it("uses exactly multiplicative, explicitly enabled quantity stacking and applies the floor", () => {
    const discounted = rule(
      "with-stack",
      price("100", {
        combinable: true,
        combineQuantityDiscount: true,
        quantityDiscounts: [{ minimum: "1", basisPoints: 500 }],
      }),
    );
    const floor = rule("minimum", { kind: "floor", net: "86", convert: false });
    expect(resolve([discounted, individual(1000), floor])).toMatchObject({
      status: "resolved",
      unitNet: "85.50",
      belowFloor: true,
      snapshot: {
        stacked: true,
        quantityDiscount: { minimum: "1", basisPoints: 500 },
      },
    });
    const cell = released("cell", {
      ...matrixValue,
      discount: { type: "fixed", net: "10" },
    });
    expect(
      amount(resolve([discounted], {}, { published: [...memberships, cell] })),
    ).toBe("90.00");
    const combinable = released("cell", { ...cell.value, combinable: true });
    expect(
      amount(
        resolve([discounted], {}, { published: [...memberships, combinable] }),
      ),
    ).toBe("85.50");
    expect(
      amount(resolve([discounted, individual(1000)], { manualUnitNet: "92" })),
    ).toBe("92.00");
  });

  it("prioritizes the matched trusted channel only at the winning scope and projects the physical base unit", () => {
    const global = rule("neutral", price("100", { convert: true }));
    const web = rule("web", price("70", { channelId: "web", convert: true }));
    const partner = rule("partner", price("80", { convert: true }), {
      scope: "customer",
      customerId: customer.id,
    });
    expect(amount(resolve([global, web]))).toBe("100.00");
    expect(amount(resolve([global, web], { channelId: "phone" }))).toBe(
      "100.00",
    );
    expect(amount(resolve([global, web, partner], { channelId: "web" }))).toBe(
      "80.00",
    );
    expect(
      resolve([global, web], { channelId: "web", unit: "carton" }),
    ).toMatchObject({
      status: "resolved",
      unitNet: "420.00",
      referenceNet: { unit: "piece", net: "70.00" },
      snapshot: { policy: "orbit-sales-pricing-v2", channelId: "web" },
    });
    expect(
      amount(
        resolve([
          { ...global, priority: 5 },
          rule("action", price("60", { campaign: true }), { priority: 4 }),
        ]),
      ),
    ).toBe("100.00");
  });

  it("prefers an exact order unit over an otherwise eligible conversion", () => {
    const convertible = rule("piece-price", price("100", { convert: true }), {
      priority: 10,
    });
    const exact = rule("carton-price", price("575"), {
      unitCode: "carton",
      unit: { baseUnit: "piece", numerator: "6", denominator: "1" },
    });
    expect(amount(resolve([convertible, exact], { unit: "carton" }))).toBe(
      "575.00",
    );
  });
});
