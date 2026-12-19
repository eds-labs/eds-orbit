import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type {
  SalesPriceListRevision as List,
  SalesPriceRuleRevision as Rule,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import type {
  SalesPricingDraftRevision as PublishedRule,
  SalesPricingDraftValue,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import type {
  SalesVariantDecisionEvidence,
  SalesVariantPricePolicyRevision,
} from "../../../../../packages/schemas/src/sales-variant-pricing.ts";
import { salesPositiveDecimal } from "../../../../../packages/schemas/src/sales-pricing.ts";
import type { PricingArticle, PricingUnit } from "../inventory/contract.ts";
import { CURRENCY_DECIMALS, type Currency } from "../finance/contract.ts";
import {
  addTax,
  MAX_PRICING_DRAFT_DERIVATION_DEPTH,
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
  published?: readonly PublishedRule[];
  variantPolicies?: readonly SalesVariantPricePolicyRevision[];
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
  row: Pick<Rule, "validFrom" | "validUntil"> & { archived?: boolean },
  on: string,
) {
  return (
    !row.archived &&
    row.validFrom <= on &&
    (!row.validUntil || on <= row.validUntil)
  );
}

type Validity = Pick<Rule, "validFrom" | "validUntil">;

function selectedValidity(rows: (Validity | undefined)[]) {
  let result: Validity | undefined;
  for (const row of rows) {
    if (!row) continue;
    if (!result) {
      result = { validFrom: row.validFrom, validUntil: row.validUntil };
      continue;
    }
    if (row.validFrom > result.validFrom) result.validFrom = row.validFrom;
    if (
      row.validUntil &&
      (!result.validUntil || row.validUntil < result.validUntil)
    )
      result.validUntil = row.validUntil;
  }
  return result;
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

function revision(rule: Pick<Rule, "id" | "version"> | undefined) {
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
  channelId?: string,
) {
  const choices = rows.flatMap((rule) => {
    if (rule.value.kind !== "price" || !eligibleChannel(rule.value, channelId))
      return [];
    const ratio = conversion(rule, article, unit, rule.value.convert);
    return ratio ? [{ rule, ratio, value: rule.value }] : [];
  });
  return select(choices, ({ rule, value }) => [
    rule.articleId === null ? 0 : 1,
    value.channelId === undefined ? 0 : 1,
    rule.unitCode === unit.code ? 1 : 0,
    rule.priority,
    value.campaign ? 1 : 0,
  ]);
}

type NativePrice = Extract<Rule["value"], { kind: "price" }>;
function eligibleChannel(value: NativePrice, channelId: string | undefined) {
  return value.channelId === undefined || value.channelId === channelId;
}

export function fixedPriceAmount(
  base: Pick<Exclude<ReturnType<typeof pickFixedPrice>, "conflict" | undefined>, "value" | "ratio">,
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

type Fixed = Exclude<ReturnType<typeof pickFixedPrice>, "conflict" | undefined>;
type Derivation = Extract<SalesPricingDraftValue, { kind: "derivation" }>;
type Matrix = Extract<SalesPricingDraftValue, { kind: "matrix" }>;
type RevisionReference = NonNullable<ReturnType<typeof revision>>;
export type PricingDerivationStep = {
  listId: string;
  list: RevisionReference;
  formula: RevisionReference;
};

function nonzeroNet(net: string) {
  return net.startsWith("-")
    ? -decimalToMicros(net.slice(1))
    : decimalToMicros(net);
}

function addFixed([numerator, denominator]: Fraction, net: bigint): Fraction {
  return [numerator + net * denominator, denominator];
}

export function applyPricingDiscount(
  net: Fraction,
  discount: Matrix["discount"],
) {
  return discount.type === "percent"
    ? discountPercent(net, discount.basisPoints)
    : addFixed(net, -decimalToMicros(discount.net));
}

const withinNativeRange = (net: bigint, decimals: number) =>
  salesPositiveDecimal.safeParse(formatMicros(net, decimals)).success;

function applyDerivation(net: Fraction, formula: Derivation) {
  const { adjustment } = formula;
  return adjustment.type === "percent"
    ? discountPercent(net, -adjustment.basisPoints)
    : addFixed(net, nonzeroNet(adjustment.net));
}

export type ListFormula = { value: Derivation; revision?: RevisionReference };
export type ListPriceCandidates = {
  list: List | null;
  fixed: Fixed | "conflict" | undefined;
  formulas: ListFormula[];
  hasRules: boolean;
  blocked?: string;
  missingReference?: string;
};

type ListPriceStep = { list: List; formula: ListFormula };
type ListQuote =
  | {
      status: "resolved";
      fixed: Fixed;
      leaf: List;
      steps: ListPriceStep[];
      net: Fraction;
      tier: ReturnType<typeof fixedPriceAmount>["tier"];
    }
  | {
      status: "missing" | "conflict" | "invalid";
      reason: string;
      managed: boolean;
    };

/** Resolves the selected list with the same tier selection and formula arithmetic in preview and issue. */
export function resolveListPrice(
  listId: string,
  quantity: Fraction,
  currency: keyof typeof CURRENCY_DECIMALS,
  candidates: ReadonlyMap<string, ListPriceCandidates>,
): ListQuote {
  const steps: ListPriceStep[] = [];
  const visited = new Set<string>();
  let current = listId;
  for (;;) {
    if (visited.has(current))
      return {
        status: "conflict",
        reason: "SALES_PRICING_DRAFT_CYCLE",
        managed: true,
      };
    visited.add(current);
    const node = candidates.get(current);
    if (!node?.list)
      return {
        status: "invalid",
        reason: "SALES_PRICING_DRAFT_LIST_UNAVAILABLE",
        managed: true,
      };
    if (node.list.currency !== currency)
      return {
        status: "invalid",
        reason: "SALES_PRICE_CURRENCY_MISMATCH",
        managed: true,
      };
    if (node.blocked)
      return { status: "invalid", managed: true, reason: node.blocked };
    if (node.fixed === "conflict")
      return {
        status: "conflict",
        reason: "PRICE_RULE_CONFLICT",
        managed: true,
      };
    if (node.fixed) {
      let { net, tier } = fixedPriceAmount(node.fixed, quantity);
      for (let index = steps.length - 1; index >= 0; index -= 1) {
        net = applyDerivation(net, steps[index]!.formula.value);
        if (net[0] <= 0n)
          return {
            status: "invalid",
            reason: "SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE",
            managed: true,
          };
      }
      if (
        steps.length &&
        !withinNativeRange(
          roundPrice(net, CURRENCY_DECIMALS[currency]),
          CURRENCY_DECIMALS[currency],
        )
      )
        return {
          status: "invalid",
          reason: "SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE",
          managed: true,
        };
      return {
        status: "resolved",
        fixed: node.fixed,
        leaf: node.list,
        steps,
        net,
        tier,
      };
    }
    if (node.formulas.length > 1)
      return {
        status: "conflict",
        reason: "SALES_PRICING_DRAFT_CONFLICT",
        managed: true,
      };
    const formula = node.formulas[0];
    if (!formula && node.missingReference)
      return { status: "invalid", managed: true, reason: node.missingReference };
    if (!formula)
      return {
        status: "missing",
        reason: node.hasRules
          ? "SALES_PRICE_UNIT_NOT_AVAILABLE"
          : "PRICE_NOT_CONFIGURED",
        managed: node.hasRules || steps.length > 0,
      };
    if (steps.length >= MAX_PRICING_DRAFT_DERIVATION_DEPTH)
      return {
        status: "conflict",
        reason: "SALES_PRICING_DRAFT_CHAIN_LIMIT",
        managed: true,
      };
    steps.push({ list: node.list, formula });
    current = formula.value.referenceListId;
  }
}

type ActivatedRule<K extends SalesPricingDraftValue["kind"]> = PublishedRule & {
  value: Extract<SalesPricingDraftValue, { kind: K }>;
};
type PricingMatrixEvidence = {
  rule: RevisionReference;
  customerMembership: RevisionReference;
  articleMembership: RevisionReference;
};

function publishedKind<K extends SalesPricingDraftValue["kind"]>(
  rows: readonly PublishedRule[],
  kind: K,
) {
  return rows.filter(
    (row): row is ActivatedRule<K> => !row.archived && row.value.kind === kind,
  );
}

function pickMatrix(
  rows: readonly PublishedRule[],
  articleId: string,
  customerId: string,
  unitCode: string,
  currency: string,
  on: string,
) {
  const customers = publishedKind(rows, "customerDiscountMembership").filter(
    ({ value }) => value.customerId === customerId,
  );
  const articles = publishedKind(rows, "articleDiscountMembership").filter(
    ({ value }) => value.articleId === articleId,
  );
  if (customers.length > 1 || articles.length > 1) return "conflict" as const;
  const customer = customers[0];
  const article = articles[0];
  if (!customer || !article) return undefined;
  const customerGroup = publishedKind(rows, "customerDiscountGroup").find(
    ({ draftId }) => draftId === customer.value.groupId,
  );
  const articleGroup = publishedKind(rows, "articleDiscountGroup").find(
    ({ draftId }) => draftId === article.value.groupId,
  );
  if (!customerGroup || !articleGroup) return undefined;
  const matrix = select(
    publishedKind(rows, "matrix").filter(
      ({ value }) =>
        value.customerGroupId === customerGroup.draftId &&
        value.articleGroupId === articleGroup.draftId &&
        value.currency === currency &&
        value.unitCode === unitCode &&
        active(value, on),
    ),
    ({ value }) => [value.priority],
  );
  if (!matrix || matrix === "conflict") return matrix;
  return {
    value: matrix.value,
    evidence: {
      rule: revision(matrix)!,
      customerMembership: revision(customer)!,
      articleMembership: revision(article)!,
    } satisfies PricingMatrixEvidence,
  };
}

export function rulesForVariantPolicy(
  article: PricingArticle,
  rows: Rule[],
  policy: SalesVariantPricePolicyRevision | undefined,
): { rows: Rule[]; blocked?: string; missingReference?: string } {
  const local = rows.filter(({ variantGroupId }) => !variantGroupId);
  if (!policy) return { rows: local };
  if (policy.mode === "exclude") {
    return {
      rows: [],
      ...(policy.kind === "price" && { blocked: "SALES_VARIANT_PRICE_EXCLUDED" }),
    };
  }
  if (policy.mode === "override")
    return { rows: local, missingReference: "SALES_VARIANT_PRICE_OVERRIDE_MISSING" };
  const group = article.variantGroup;
  if (!group?.active || group.baseUnitCode !== article.baseUnit)
    return { rows: [], blocked: "SALES_VARIANT_GROUP_UNAVAILABLE" };
  return {
    rows: rows.filter(({ variantGroupId }) => variantGroupId === group.id),
    missingReference: "SALES_VARIANT_PRICE_SOURCE_UNAVAILABLE",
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
    channelId?: string;
    listId?: string;
    groupId?: string;
  },
) {
  const { article, customer, published = [], variantPolicies = [] } = context;
  const variantGroup = article.variantGroup;
  const listPolicies = new Map(variantPolicies.filter(({ kind }) => kind === "price")
    .map((policy) => [policy.listId!, policy]));
  const floorPolicy = variantPolicies.find(({ kind }) => kind === "floor");
  const retailPolicy = variantPolicies.find(({ kind }) => kind === "retail");
  const appliedPolicies = new Map<string, SalesVariantPricePolicyRevision>();
  const recordPolicy = (policy: SalesVariantPricePolicyRevision | undefined) => {
    if (policy) appliedPolicies.set(policy.id, policy);
  };
  const { currency, on } = request;
  const decimals = CURRENCY_DECIMALS[currency];
  const unit = article.units.find(
    ({ code }) => code === (request.unit ?? article.nativeUnit),
  );
  const rules = currentOn(context.rules, (row) => row.ruleId, on).filter(
    (rule) =>
      rule.currency === currency &&
      active(rule, on) &&
      (rule.variantGroupId
        ? rule.variantGroupId === variantGroup?.id
        : rule.articleId === null || rule.articleId === article.id),
  );
  const lists = currentOn(context.lists, (row) => row.listId, on).filter(
    (list) => list.currency === currency && active(list, on),
  );
  const byId = new Map(lists.map((list) => [list.listId, list]));
  const groupId = customer?.groupId ?? request.groupId;
  const belongs = (rule: Rule) =>
    (rule.scope === "customer" &&
      customer !== null &&
      rule.customerId === customer.id) ||
    (rule.scope === "group" &&
      groupId != null &&
      rule.groupId === groupId);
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
  const priceRules = rules.filter(
    ({ value }) =>
      value.kind === "price" && eligibleChannel(value, request.channelId),
  );
  const formulas = publishedKind(published, "derivation").filter(({ value }) =>
    active(value, on),
  );
  const activeFormula = (listId: string | null | undefined) =>
    Boolean(listId && formulas.some(({ value }) => value.listId === listId));
  const floorSelection = rulesForVariantPolicy(article, rules.filter(({ value, scope }) =>
    value.kind === "floor" && scope === "standard",
  ), floorPolicy);
  const floorRules = floorSelection.rows;
  const exclusive = (rule: Rule | undefined) =>
    rule?.value.kind === "assignment" && rule.value.exclusive;
  let managed =
    floorRules.length > 0 ||
    Boolean(floorPolicy) ||
    variantPolicies.some(({ kind, listId }) => kind === "price" && (
      request.listId === listId ||
      (customerList !== "conflict" && customerList?.listId === listId) ||
      (groupList !== "conflict" && groupList?.listId === listId) ||
      standardLists.some((list) => list.listId === listId)
    )) ||
    (customerList !== "conflict" && exclusive(customerList)) ||
    (groupList !== "conflict" && exclusive(groupList)) ||
    (customerList !== "conflict" && activeFormula(customerList?.listId)) ||
    (groupList !== "conflict" && activeFormula(groupList?.listId)) ||
    standardLists.some(({ listId }) => activeFormula(listId)) ||
    priceRules.some(
      (rule) => !rule.variantGroupId && (
        belongs(rule) ||
        rule.scope === "standard" ||
        (rule.listId !== null &&
          ((customerList !== "conflict" &&
            rule.listId === customerList?.listId) ||
            (groupList !== "conflict" && rule.listId === groupList?.listId) ||
            byId.get(rule.listId)?.standard))),
    );
  if (!unit || (request.useNativeUnit && unit.code !== article.nativeUnit))
    return {
      status: "not_available",
      managed,
      reason: "SALE_UNIT_UNAVAILABLE",
    } satisfies QuoteProblem;

  const pick = (rows: Rule[]) =>
    pickFixedPrice(rows, article, unit, request.channelId);
  const quantity = decimalQuantity(request.quantity);
  const listCandidates = new Map<string, ListPriceCandidates>();
  const rulesByList = new Map<string, Rule[]>();
  const formulaByList = new Map<string, ListFormula[]>();
  for (const rule of priceRules) {
    if (rule.scope !== "list" || !rule.listId) continue;
    const rows = rulesByList.get(rule.listId) ?? [];
    rows.push(rule);
    rulesByList.set(rule.listId, rows);
  }
  for (const formula of formulas) {
    const rows = formulaByList.get(formula.value.listId) ?? [];
    rows.push({ value: formula.value, revision: revision(formula)! });
    formulaByList.set(formula.value.listId, rows);
  }
  for (const list of lists) {
    const policy = listPolicies.get(list.listId);
    const selection = rulesForVariantPolicy(article, rulesByList.get(list.listId) ?? [], policy);
    const { rows, blocked, missingReference } = selection;
    listCandidates.set(list.listId, {
      list,
      fixed: pick(rows),
      formulas: policy?.mode === "override" ? [] : (formulaByList.get(list.listId) ?? []),
      blocked,
      missingReference,
      hasRules: rows.some(
        ({ value }) =>
          value.kind === "price" && eligibleChannel(value, request.channelId),
      ),
    });
  }

  const pickList = (listId?: string | null) => {
    if (!listId || !byId.has(listId)) return undefined;
    recordPolicy(listPolicies.get(listId));
    const found = resolveListPrice(listId, quantity, currency, listCandidates);
    if (found.status === "resolved") {
      for (const step of found.steps) recordPolicy(listPolicies.get(step.list.listId));
      recordPolicy(listPolicies.get(found.leaf.listId));
      return found;
    }
    if (found.status === "conflict") return conflict(found.reason);
    if (found.status === "invalid") return missing(found.reason, true);
    return undefined;
  };
  let base: ReturnType<typeof pick>;
  let listResult: Extract<ListQuote, { status: "resolved" }> | undefined;
  let assignment: Rule | undefined;
  if (request.listId) {
    if (!byId.has(request.listId)) return missing("SALES_PRICE_LIST_NOT_AVAILABLE", true);
    const match = pickList(request.listId);
    if (match && match.status !== "resolved") return match;
    listResult = match;
    base = match?.fixed;
  } else {
    base = pick(
      priceRules.filter((rule) => rule.scope === "customer" && belongs(rule)),
    );
    if (!base) {
      if (customerList === "conflict") return conflict("CUSTOMER_LIST_CONFLICT");
      const match = pickList(customerList?.listId);
      if (match && match.status !== "resolved") return match;
      listResult = match;
      base = match?.fixed;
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
      const match = pickList(groupList?.listId);
      if (match && match.status !== "resolved") return match;
      listResult = match;
      base = match?.fixed;
      assignment = base ? groupList : undefined;
      if (!base && exclusive(groupList))
        return missing("EXCLUSIVE_PRICE_LIST_NO_MATCH", true);
    }
    if (!base) {
      if (standardLists.length > 1) return conflict("STANDARD_LIST_CONFLICT");
      const match = pickList(standardLists[0]?.listId);
      if (match && match.status !== "resolved") return match;
      listResult = match;
      base = match?.fixed;
    }
    if (!base)
      base = pick(priceRules.filter((rule) => rule.scope === "standard"));
  }
  if (base === "conflict") return conflict("PRICE_RULE_CONFLICT");

  managed = managed || Boolean(base);
  if (!base && request.manualUnitNet === undefined)
    return missing("PRICE_NOT_CONFIGURED", managed);

  const quantityInRuleUnit = base
    ? multiplyFractions(quantity, base.ratio)
    : quantity;
  const fixed =
    listResult ?? (base ? fixedPriceAmount(base, quantity) : undefined);
  const tier = fixed?.tier;
  let exactUnitNet: Fraction = fixed?.net ?? [0n, 1n];
  const exactBasis = exactUnitNet;
  let discountRule: Rule | undefined;
  let matrix: PricingMatrixEvidence | undefined;
  let matrixValidity: Validity | undefined;
  let quantityDiscount: { minimum: string; basisPoints: number } | undefined;
  let stacked = false;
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
    let mayStack = Boolean(base.value.combineQuantityDiscount);
    let firstDiscount = false;
    if (customerDiscount?.value.kind === "discount") {
      discountRule = customerDiscount;
      exactUnitNet = applyPricingDiscount(
        exactUnitNet,
        customerDiscount.value.discount,
      );
      firstDiscount = true;
    } else if (customer) {
      const selected = pickMatrix(
        published,
        article.id,
        customer.id,
        unit.code,
        currency,
        on,
      );
      if (selected === "conflict") return conflict("DISCOUNT_MATRIX_CONFLICT");
      if (selected) {
        matrix = selected.evidence;
        matrixValidity = selected.value;
        exactUnitNet = applyPricingDiscount(
          exactUnitNet,
          selected.value.discount,
        );
        firstDiscount = true;
        mayStack &&= selected.value.combinable;
      }
    }
    if (!firstDiscount || mayStack) {
      quantityDiscount = reached(
        base.value.quantityDiscounts,
        quantityInRuleUnit,
      );
      if (quantityDiscount) {
        exactUnitNet = discountPercent(
          exactUnitNet,
          quantityDiscount.basisPoints,
        );
        stacked = firstDiscount;
      }
    }
  }

  const unitNet = roundPrice(exactUnitNet, decimals);
  if (unitNet <= 0n) return missing("NON_POSITIVE_SALE_PRICE", managed);
  if (floorSelection.blocked || (floorSelection.missingReference && !floorRules.length))
    return missing(floorSelection.blocked ?? floorSelection.missingReference!, true);
  recordPolicy(floorPolicy);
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
  const derivation = listResult?.steps.flatMap(
    ({ list, formula }): PricingDerivationStep[] =>
      formula.revision
        ? [
            {
              listId: list.listId,
              list: revision(list)!,
              formula: formula.revision,
            },
          ]
        : [],
  );
  const retail = rulesForVariantPolicy(article, rules.filter(({ value, scope }) =>
    value.kind === "retail" && scope === "standard",
  ), retailPolicy);
  const retailCandidates = retail.rows.flatMap((rule) => {
    if (rule.value.kind !== "retail") return [];
    const ratio = conversion(rule, article, unit, rule.value.convert);
    if (!ratio) return [];
    const net = roundPrice(multiplyFractions([decimalToMicros(rule.value.net), 1n], ratio), decimals);
    return withinNativeRange(net, decimals) ? [{ rule, net: formatMicros(net, decimals) }] : [];
  });
  const selectedRetail = select(retailCandidates, ({ rule }) => [
    rule.unitCode === unit.code ? 1 : 0,
    rule.priority,
  ]);
  if (selectedRetail && selectedRetail !== "conflict") recordPolicy(retailPolicy);
  const variant = variantGroup && appliedPolicies.size ? {
    groupId: variantGroup.id,
    groupVersion: variantGroup.version,
    decisions: [...appliedPolicies.values()].map(({ id, version, listId, kind, mode }) => ({
      id, version, listId, kind, mode,
    })),
  } satisfies SalesVariantDecisionEvidence : undefined;
  const version2 = Boolean(
    derivation?.length || matrix || stacked || request.channelId || variant,
  );
  if (version2 && !withinNativeRange(unitNet, decimals))
    return missing("SALES_PRICE_OUT_OF_RANGE", managed);
  const referenceAmount =
    unit.code === article.baseUnit
      ? null
      : roundPrice(
          [unitNet * BigInt(unit.denominator), BigInt(unit.numerator)],
          decimals,
        );
  const referenceNet =
    referenceAmount !== null && withinNativeRange(referenceAmount, decimals)
      ? { unit: article.baseUnit, net: formatMicros(referenceAmount, decimals) }
      : undefined;
  const validity = selectedValidity([
    base?.rule,
    assignment,
    listResult?.leaf,
    ...(listResult?.steps.flatMap(({ list, formula }) => [
      list,
      formula.value,
    ]) ?? []),
    floor?.rule,
    discountRule,
    matrixValidity,
    ...[...appliedPolicies.values()].map(({ validFrom }) => ({ validFrom, validUntil: null })),
  ]);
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
    ...(floor && {
      floorNet: formatMicros(roundPrice(floor.minimum, 6), 6),
    }),
    ...(referenceNet && { referenceNet }),
    ...(validity && { validity }),
    ...(selectedRetail && selectedRetail !== "conflict" && {
      retailNet: { net: selectedRetail.net, source: revision(selectedRetail.rule)! },
    }),
    snapshot: {
      policy: version2 ? "orbit-sales-pricing-v2" : "orbit-sales-pricing-v1",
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
        listResult?.steps[0]?.list ??
          listResult?.leaf ??
          (base?.rule.listId ? byId.get(base.rule.listId) : undefined),
      ),
      ...(request.listId && { requestedListId: request.listId }),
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
      ...(derivation?.length && { derivation }),
      ...(variant && { variant }),
      ...(matrix && { matrix }),
      ...(stacked && { stacked: true as const }),
      ...(request.channelId && { channelId: request.channelId }),
      ...(version2 && referenceNet && { referenceNet }),
      ...(version2 && validity && { validity }),
    },
  };
}

export type ResolvedPrice = Extract<
  ReturnType<typeof resolvePrice>,
  { status: "resolved" }
>;
