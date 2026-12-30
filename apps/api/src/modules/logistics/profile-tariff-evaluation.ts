import type {
  PublishedShippingRule,
  ShippingProfileQuote,
  ShippingQuoteContext,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import type { ShippingZone } from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import {
  CURRENCY_DECIMALS,
  convert,
  formatMicros,
  isCurrency,
  parseAmount,
} from "../finance/contract.ts";
import { matchTariffConditions } from "./tariff-evaluator.ts";

type Entry = {
  rule: PublishedShippingRule;
  match: boolean | null;
  issues: string[];
};
type QuoteBasis = Pick<
  ShippingProfileQuote,
  "basis" | "profileId" | "revisionId" | "version"
>;
type Component = ShippingProfileQuote["parts"][number];

export function emptyProfileQuote(
  currency: string,
  basis?: QuoteBasis,
): ShippingProfileQuote {
  return {
    currency,
    basis: "net",
    profileId: null,
    revisionId: null,
    version: null,
    ...basis,
    status: "unavailable",
    reason: "RATE_UNAVAILABLE",
    total: null,
    parts: [],
    issues: [],
    conflictingRevisionIds: [],
    requiresPackageConfirmation: false,
  };
}

function ruleEntry(
  context: ShippingQuoteContext,
  rule: PublishedShippingRule,
  zone: ShippingZone | undefined,
): Entry {
  const conditions = rule.conditions;
  const { match } = matchTariffConditions(
    context,
    {
      conditions,
      zoneId: rule.zoneId,
      effect: {
        eligibility: rule.effect.kind === "exclude" ? "exclude" : "allow",
      },
    },
    zone,
  );
  const qualifiers = [
    match,
    conditions.customerId
      ? context.customerId === null
        ? null
        : context.customerId === conditions.customerId
      : true,
    conditions.packageCount
      ? context.packages
        ? (conditions.packageCount.min ?? 0) <= context.packages.count &&
          context.packages.count <= (conditions.packageCount.max ?? Infinity)
        : null
      : true,
  ];
  const verdict = qualifiers.includes(false)
    ? false
    : qualifiers.includes(null)
      ? null
      : true;
  const issues =
    verdict === null
      ? [
          ...(!context.country &&
          (rule.zoneId || conditions.countries || conditions.postal)
            ? ["country"]
            : []),
          ...(!context.postalCode && conditions.postal ? ["postalCode"] : []),
          ...(conditions.customerId && !context.customerId ? ["customer"] : []),
          ...(conditions.customerGroupIds && !context.customerGroupIds
            ? ["customerGroups"]
            : []),
          ...(conditions.shippingClassIds && !context.shippingClassIds
            ? ["shippingClasses"]
            : []),
          ...(conditions.weightGrams && context.weightGrams === null
            ? ["weight"]
            : []),
          ...(conditions.hazardous !== undefined && context.hazardous === null
            ? ["hazard"]
            : []),
          ...(conditions.orderValue &&
          !context.orderValue?.[conditions.orderValue.basis]
            ? ["orderValue"]
            : []),
          ...(conditions.quantity &&
          context.quantity?.unitCode !== conditions.quantity.unitCode
            ? ["quantity"]
            : []),
          ...(conditions.packageCount && !context.packages ? ["packages"] : []),
          ...((conditions.dimensionalDivisor ||
            conditions.lengthMm ||
            conditions.widthMm ||
            conditions.heightMm ||
            conditions.volumeMm3) &&
          (context.lengthMm === null ||
            context.widthMm === null ||
            context.heightMm === null)
            ? ["dimensions"]
            : []),
        ]
      : [];
  return {
    rule,
    match: verdict,
    issues: verdict === null && !issues.length ? ["ruleContext"] : issues,
  };
}

function top(entries: Entry[]) {
  const order = entries.toSorted((a, b) => b.rule.priority - a.rule.priority);
  return order.filter(({ rule }) => rule.priority === order[0]?.rule.priority);
}

export function evaluateProfileTariff(
  context: ShippingQuoteContext,
  profile: QuoteBasis,
  rules: readonly PublishedShippingRule[],
  zones: readonly ShippingZone[],
  safety: "allowed" | "blocked" | "incomplete",
): ShippingProfileQuote {
  const quote = emptyProfileQuote(context.currency, profile);
  if (!isCurrency(context.currency))
    return { ...quote, reason: "CURRENCY_MISMATCH" };
  const currency = context.currency;
  if (safety !== "allowed")
    return {
      ...quote,
      status: safety === "blocked" ? "excluded" : "incomplete",
      reason: safety === "blocked" ? "SAFETY_BLOCKED" : "SAFETY_INCOMPLETE",
      issues: safety === "incomplete" ? ["transportEvidence"] : [],
    };
  const byZone = new Map(zones.map((zone) => [zone.id, zone]));
  const entries = rules
    .filter(
      ({ enabled, effect }) =>
        enabled && (!("currency" in effect) || effect.currency === currency),
    )
    .map((rule) =>
      ruleEntry(
        context,
        rule,
        rule.zoneId ? byZone.get(rule.zoneId) : undefined,
      ),
    )
    .filter(({ match }) => match !== false);
  const exclusion = entries.filter(
    ({ rule }) => rule.effect.kind === "exclude",
  );
  if (exclusion.some(({ match }) => match === true))
    return { ...quote, status: "excluded", reason: "RULE_EXCLUDED" };
  const groups = new Map<string, Entry[]>();
  const stack: Entry[] = [];
  for (const entry of entries) {
    const { effect } = entry.rule;
    if (effect.kind === "exclude") continue;
    const adjustment =
      effect.kind === "surcharge" ||
      effect.kind === "discount" ||
      effect.kind === "discount_percent";
    if (adjustment && !effect.group) {
      stack.push(entry);
      continue;
    }
    const group = adjustment
      ? (effect.kind === "surcharge" ? "surcharge:" : "discount:") +
        effect.group
      : effect.kind === "free_threshold"
        ? "threshold"
        : "base";
    const bucket = groups.get(group) ?? [];
    groups.set(group, [...bucket, entry]);
  }
  const competing = [...groups.values()].flatMap((bucket) => {
    const matches = top(bucket).filter(({ match }) => match === true);
    return matches.length > 1 ? matches : [];
  });
  if (competing.length)
    return {
      ...quote,
      status: "conflict",
      reason: "PRIORITY_CONFLICT",
      conflictingRevisionIds: competing.map(({ rule }) => rule.id).sort(),
    };
  const winners = [...groups.values()].flatMap(top);
  const unresolved = [...exclusion, ...winners, ...stack].filter(
    ({ match }) => match === null,
  );
  if (unresolved.length)
    return {
      ...quote,
      status: "incomplete",
      reason: "CONTEXT_INCOMPLETE",
      issues: [...new Set(unresolved.flatMap(({ issues }) => issues))].sort(),
    };
  const base = top(groups.get("base") ?? [])[0]?.rule;
  if (!base) return quote;
  const applied = [...winners, ...stack].map(({ rule }) => rule);
  const digits = CURRENCY_DECIMALS[currency];
  const parts: Component[] = [];
  function record(rule: PublishedShippingRule, value: bigint) {
    parts.push({
      id: rule.ruleId,
      revisionId: rule.id,
      name: rule.name,
      kind: rule.effect.kind,
      amount: formatMicros(value, currency),
    });
    return value;
  }
  const effect = base.effect;
  const unitQuantity =
    effect.kind === "per_unit"
      ? context.units?.find(({ unitCode }) => unitCode === effect.unitCode)
          ?.quantity
      : undefined;
  const missing =
    effect.kind === "per_unit" && unitQuantity === undefined
      ? "units"
      : effect.kind === "per_article" && context.articleCount === null
        ? "articles"
        : effect.kind === "per_package" && context.packages === null
          ? "packages"
          : null;
  if (missing)
    return {
      ...quote,
      status: "incomplete",
      reason: "CONTEXT_INCOMPLETE",
      issues: [missing],
    };
  const rate = "amount" in effect ? parseAmount(effect.amount, currency) : 0n;
  const basePrice = record(
    base,
    effect.kind === "per_unit"
      ? convert(rate, unitQuantity!, digits)
      : effect.kind === "per_article"
        ? rate * BigInt(context.articleCount!)
        : effect.kind === "per_package"
          ? rate * BigInt(context.packages!.count)
          : rate,
  );
  let balance = basePrice;
  const threshold = applied.find(
    ({ effect }) => effect.kind === "free_threshold",
  );
  if (threshold) balance += record(threshold, -basePrice);
  for (const rule of applied) {
    if (rule.effect.kind === "surcharge")
      balance += record(rule, parseAmount(rule.effect.amount, currency));
  }
  for (const rule of applied) {
    if (rule.effect.kind === "discount")
      balance += record(rule, -parseAmount(rule.effect.amount, currency));
  }
  const percentBasis = balance > 0n ? balance : 0n;
  for (const rule of applied) {
    if (rule.effect.kind === "discount_percent") {
      const rateText = String(rule.effect.basisPoints).padStart(5, "0");
      balance += record(
        rule,
        -convert(
          percentBasis,
          rateText.slice(0, -4) + "." + rateText.slice(-4),
          digits,
        ),
      );
    }
  }
  const total = formatMicros(balance > 0n ? balance : 0n, currency);
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/u.test(total))
    return { ...quote, reason: "PRICE_OUT_OF_RANGE" };
  const requiresPackageConfirmation =
    context.packages?.status === "estimated" &&
    applied.some(
      (rule) =>
        rule.conditions.packageCount || rule.effect.kind === "per_package",
    );
  return {
    ...quote,
    status: "priced",
    reason: null,
    total,
    parts,
    requiresPackageConfirmation,
  };
}
