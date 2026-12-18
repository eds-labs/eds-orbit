import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type {
  SalesPriceListRevision as List,
  SalesPriceRuleRevision as Rule,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import type { PricingArticle, PricingUnit } from "../inventory/contract.ts";
import { CURRENCY_DECIMALS, type Currency } from "../finance/contract.ts";
import {
  addTax,
  compareFractions,
  decimalQuantity,
  discountPercent,
  multiplyFractions,
  roundPrice,
  type Fraction,
} from "./pricing-arithmetic.ts";

export type PricingCustomer = {
  id: string;
  groupId: string | null;
  version: number;
  groupVersion?: number | null;
};

export type CandidateRules = {
  rules: Rule[];
  lists: List[];
  customer: PricingCustomer | null;
};

export type QuoteProblem = {
  status: "unresolved" | "conflict" | "not_available" | "approval_required";
  managed: boolean;
  reason: string;
};

const missing = (reason: string, managed = false): QuoteProblem => ({
  status: "unresolved",
  reason,
  managed,
});
const conflict = (reason: string): QuoteProblem => ({
  status: "conflict",
  reason,
  managed: true,
});

function active(
  row: Pick<Rule, "archived" | "validFrom" | "validUntil">,
  on: string,
) {
  return (
    !row.archived &&
    row.validFrom <= on &&
    (!row.validUntil || on <= row.validUntil)
  );
}

function currentOn<T extends { version: number; validFrom: string }>(
  rows: T[],
  identity: (row: T) => string,
  on: string,
) {
  const current = new Map<string, T>();
  for (const row of rows) {
    if (row.validFrom > on) continue;
    const id = identity(row);
    const previous = current.get(id);
    if (!previous || row.version > previous.version) current.set(id, row);
  }
  return [...current.values()];
}

const rank = (a: readonly number[], b: readonly number[]) => {
  for (let index = 0; index < a.length; index += 1) {
    const difference = a[index]! - b[index]!;
    if (difference) return difference;
  }
  return 0;
};

function select<T>(
  candidates: T[],
  scores: (value: T) => readonly number[],
): T | "conflict" | undefined {
  let best: T | undefined;
  let bestScore: readonly number[] = [];
  let tie = false;
  for (const candidate of candidates) {
    const score = scores(candidate);
    const comparison = best === undefined ? 1 : rank(score, bestScore);
    if (comparison > 0) {
      best = candidate;
      bestScore = score;
      tie = false;
    } else if (comparison === 0) {
      tie = true;
    }
  }
  return tie ? "conflict" : best;
}

function conversion(
  rule: Rule,
  article: PricingArticle,
  unit: PricingUnit,
  allowed: boolean,
): Fraction | null {
  const authored = rule.unit;
  if (!authored || authored.baseUnit !== article.baseUnit) return null;
  const current = article.units.find(({ code }) => code === rule.unitCode);
  if (
    !current ||
    current.numerator !== authored.numerator ||
    current.denominator !== authored.denominator
  )
    return null;
  if (rule.unitCode === unit.code) return [1n, 1n];
  return allowed
    ? [
        BigInt(unit.numerator) * BigInt(authored.denominator),
        BigInt(unit.denominator) * BigInt(authored.numerator),
      ]
    : null;
}

function revision(rule: Rule | List | undefined) {
  return rule ? { id: rule.id, version: rule.version } : null;
}

function reached<T extends { minimum: string }>(
  thresholds: T[] | undefined,
  quantity: Fraction,
) {
  return thresholds?.findLast(
    ({ minimum }) => compareFractions(decimalQuantity(minimum), quantity) <= 0,
  );
}

export function pickFixedPrice(
  rows: Rule[],
  article: PricingArticle,
  unit: PricingUnit,
) {
  const choices = rows.flatMap((rule) => {
    if (rule.value.kind !== "price") return [];
    const ratio = conversion(rule, article, unit, rule.value.convert);
    return ratio ? [{ rule, ratio, value: rule.value }] : [];
  });
  return select(choices, ({ rule, value }) => [
    value.campaign ? 1 : 0,
    rule.priority,
    rule.unitCode === unit.code ? 1 : 0,
  ]);
}

export function fixedPriceAmount(
  base: Exclude<ReturnType<typeof pickFixedPrice>, "conflict" | undefined>,
  quantity: Fraction,
) {
  const tier = reached(
    base.value.tiers,
    multiplyFractions(quantity, base.ratio),
  );
  return {
    tier,
    net: multiplyFractions(
      [decimalToMicros(tier?.net ?? base.value.net), 1n],
      base.ratio,
    ),
  };
}

export function resolvePrice(
  context: CandidateRules & { article: PricingArticle },
  request: {
    currency: Currency;
    unit?: string;
    quantity: string;
    on: string;
    manualTaxBasisPoints?: number;
    manualUnitNet?: string;
    useNativeUnit?: boolean;
  },
) {
  const { article, customer } = context;
  const { currency, on } = request;
  const decimals = CURRENCY_DECIMALS[currency];
  const unit = article.units.find(
    ({ code }) => code === (request.unit ?? article.nativeUnit),
  );
  const rules = currentOn(context.rules, (row) => row.ruleId, on).filter(
    (rule) =>
      rule.currency === currency &&
      active(rule, on) &&
      (rule.articleId === null || rule.articleId === article.id),
  );
  const lists = currentOn(context.lists, (row) => row.listId, on).filter(
    (list) => list.currency === currency && active(list, on),
  );
  const byId = new Map(lists.map((list) => [list.listId, list]));
  const belongs = (rule: Rule) =>
    (rule.scope === "customer" &&
      customer !== null &&
      rule.customerId === customer.id) ||
    (rule.scope === "group" &&
      customer?.groupId != null &&
      rule.groupId === customer.groupId);
  const assignments = rules.filter(
    (rule) => rule.value.kind === "assignment" && belongs(rule),
  );
  const customerList = select(
    assignments.filter(({ scope }) => scope === "customer"),
    ({ priority }) => [priority],
  );
  const groupList = select(
    assignments.filter(({ scope }) => scope === "group"),
    ({ priority }) => [priority],
  );
  const standardLists = lists.filter(({ standard }) => standard);
  const priceRules = rules.filter((rule) => rule.value.kind === "price");
  const floorRules = rules.filter(
    (rule) => rule.value.kind === "floor" && rule.scope === "standard",
  );
  const exclusive = (rule: Rule | undefined) =>
    rule?.value.kind === "assignment" && rule.value.exclusive;
  let managed =
    floorRules.length > 0 ||
    (customerList !== "conflict" && exclusive(customerList)) ||
    (groupList !== "conflict" && exclusive(groupList)) ||
    priceRules.some(
      (rule) =>
        belongs(rule) ||
        rule.scope === "standard" ||
        (rule.listId !== null &&
          ((customerList !== "conflict" &&
            rule.listId === customerList?.listId) ||
            (groupList !== "conflict" && rule.listId === groupList?.listId) ||
            byId.get(rule.listId)?.standard)),
    );
  if (!unit || (request.useNativeUnit && unit.code !== article.nativeUnit))
    return {
      status: "not_available",
      managed,
      reason: "SALE_UNIT_UNAVAILABLE",
    } satisfies QuoteProblem;

  const pick = (rows: Rule[]) => pickFixedPrice(rows, article, unit);

  const listPrices = (assignment: Rule | undefined) => {
    const list = assignment?.listId && byId.get(assignment.listId);
    return list
      ? priceRules.filter(
          (rule) => rule.scope === "list" && rule.listId === list.listId,
        )
      : [];
  };

  let base = pick(
    priceRules.filter((rule) => rule.scope === "customer" && belongs(rule)),
  );
  let assignment: Rule | undefined;
  if (!base) {
    if (customerList === "conflict") return conflict("CUSTOMER_LIST_CONFLICT");
    base = pick(listPrices(customerList));
    assignment = base ? customerList : undefined;
    if (!base && exclusive(customerList))
      return missing("EXCLUSIVE_PRICE_LIST_NO_MATCH", true);
  }
  if (!base)
    base = pick(
      priceRules.filter((rule) => rule.scope === "group" && belongs(rule)),
    );
  if (!base) {
    if (groupList === "conflict") return conflict("GROUP_LIST_CONFLICT");
    base = pick(listPrices(groupList));
    assignment = base ? groupList : undefined;
    if (!base && exclusive(groupList))
      return missing("EXCLUSIVE_PRICE_LIST_NO_MATCH", true);
  }
  if (!base) {
    if (standardLists.length > 1) return conflict("STANDARD_LIST_CONFLICT");
    const standardList = standardLists[0];
    if (standardList)
      base = pick(
        priceRules.filter(
          (rule) =>
            rule.scope === "list" && rule.listId === standardList.listId,
        ),
      );
  }
  if (!base)
    base = pick(priceRules.filter((rule) => rule.scope === "standard"));
  if (base === "conflict") return conflict("PRICE_RULE_CONFLICT");

  managed = managed || Boolean(base);
  if (!base && request.manualUnitNet === undefined)
    return missing("PRICE_NOT_CONFIGURED", managed);

  const quantity = decimalQuantity(request.quantity);
  const quantityInRuleUnit = base
    ? multiplyFractions(quantity, base.ratio)
    : quantity;
  const fixed = base ? fixedPriceAmount(base, quantity) : undefined;
  const tier = fixed?.tier;
  let exactUnitNet: Fraction = fixed?.net ?? [0n, 1n];
  const exactBasis = exactUnitNet;
  let discountRule: Rule | undefined;
  let quantityDiscount: { minimum: string; basisPoints: number } | undefined;
  if (request.manualUnitNet !== undefined) {
    exactUnitNet = [decimalToMicros(request.manualUnitNet), 1n];
  } else if (base?.value.combinable) {
    const customerDiscount = select(
      rules.filter(
        (rule) =>
          rule.value.kind === "discount" &&
          rule.scope === "customer" &&
          belongs(rule) &&
          (rule.unitCode === null || rule.unitCode === unit.code) &&
          (rule.unit === null ||
            conversion(rule, article, unit, false) !== null),
      ),
      (rule) => [
        rule.articleId === null ? 0 : 1,
        rule.unitCode === null ? 0 : 1,
        rule.priority,
      ],
    );
    if (customerDiscount === "conflict")
      return conflict("DISCOUNT_RULE_CONFLICT");
    if (customerDiscount?.value.kind === "discount") {
      const { discount } = customerDiscount.value;
      discountRule = customerDiscount;
      exactUnitNet =
        discount.type === "percent"
          ? discountPercent(exactUnitNet, discount.basisPoints)
          : [
              exactUnitNet[0] - decimalToMicros(discount.net) * exactUnitNet[1],
              exactUnitNet[1],
            ];
    } else {
      quantityDiscount = reached(
        base.value.quantityDiscounts,
        quantityInRuleUnit,
      );
      if (quantityDiscount)
        exactUnitNet = discountPercent(
          exactUnitNet,
          quantityDiscount.basisPoints,
        );
    }
  }

  const unitNet = roundPrice(exactUnitNet, decimals);
  if (unitNet <= 0n) return missing("NON_POSITIVE_SALE_PRICE", managed);
  const floors = floorRules.flatMap((rule) => {
    if (rule.value.kind !== "floor") return [];
    const ratio = conversion(rule, article, unit, rule.value.convert);
    return ratio
      ? [
          {
            rule,
            minimum: multiplyFractions(
              [decimalToMicros(rule.value.net), 1n],
              ratio,
            ),
          },
        ]
      : [];
  });
  const floor = select(floors, ({ rule }) => [
    rule.unitCode === unit.code ? 1 : 0,
    rule.priority,
  ]);
  if (floor === "conflict") return conflict("PRICE_FLOOR_CONFLICT");
  // Existing rules for this reference must not turn into a manual bypass after a unit edit.
  if (!floor && floorRules.length)
    return missing("PRICE_FLOOR_UNIT_UNAVAILABLE", true);

  const belowFloor = floor
    ? compareFractions([unitNet, 1n], floor.minimum) < 0
    : false;
  const taxBasisPoints = request.manualTaxBasisPoints ?? null;
  const totals = addTax(unitNet, quantity, decimals, taxBasisPoints);
  const display = (amount: bigint | null) =>
    amount === null ? null : formatMicros(amount, decimals);
  return {
    status: "resolved" as const,
    managed,
    belowFloor,
    unitNet: formatMicros(unitNet, decimals),
    unitGross: display(totals.unitGross),
    taxBasisPoints,
    snapshot: {
      policy: "orbit-sales-pricing-v1",
      articleId: article.id,
      articleVersion: article.version,
      taxClassId: article.taxClassId,
      taxSource: taxBasisPoints === null ? null : "manual",
      customer,
      currency,
      priceOn: on,
      quantity: formatMicros(decimalToMicros(request.quantity), 6),
      unit,
      baseUnit: article.baseUnit,
      unitNet: formatMicros(unitNet, decimals),
      unitGross: display(totals.unitGross),
      lineNet: display(totals.lineNet),
      lineTax: display(totals.lineTax),
      lineGross: display(totals.lineGross),
      taxBasisPoints,
      source:
        request.manualUnitNet !== undefined
          ? ("manual" as const)
          : ("price_book" as const),
      rule: revision(base?.rule),
      ruleScope: base?.rule.scope ?? null,
      list: revision(
        base?.rule.listId ? byId.get(base.rule.listId) : undefined,
      ),
      assignment: revision(assignment),
      assignmentScope: assignment?.scope ?? null,
      tier: tier?.minimum ?? null,
      floor: revision(floor?.rule),
      floorOutcome: floor ? (belowFloor ? "below" : "met") : "unconfigured",
      discount: revision(discountRule),
      quantityDiscount: quantityDiscount ?? null,
      priceUnit: base?.rule.unit ?? null,
      exactBasis: exactBasis.map((part) => part.toString()),
      exactFinal: exactUnitNet.map((part) => part.toString()),
    },
  };
}

export type ResolvedPrice = Extract<
  ReturnType<typeof resolvePrice>,
  { status: "resolved" }
>;
