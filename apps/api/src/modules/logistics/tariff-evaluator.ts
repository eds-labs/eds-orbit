import { normalizeTariffPostal } from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import type {
  ShippingRule,
  ShippingZone,
  TariffCandidate,
  TariffContext,
  TariffDecision,
} from "../../../../../packages/schemas/src/logistics-tariffs.ts";

type Match = boolean | null;
type Range = { min?: number; max?: number };

function compareRange(value: number | null, range?: Range): Match {
  if (!range) return true;
  if (value === null) return null;
  return (
    (range.min === undefined || value >= range.min) &&
    (range.max === undefined || value <= range.max)
  );
}

function decimalMicros(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

function parcelVolume({ lengthMm, widthMm, heightMm }: TariffContext) {
  if (lengthMm === null || widthMm === null || heightMm === null) return null;
  return BigInt(lengthMm) * BigInt(widthMm) * BigInt(heightMm);
}

function weight(
  context: TariffContext,
  divisor: number | undefined,
  volume: bigint | null,
) {
  if (!divisor) return context.weightGrams;
  if (volume === null || context.weightGrams === null) return null;
  // mm³ / (cm³/kg) has the numerical scale of grams. Round up to a whole gram.
  const denominator = BigInt(divisor);
  const dimensional = (volume + denominator - 1n) / denominator;
  if (dimensional > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Math.max(context.weightGrams, Number(dimensional));
}

export function matchTariffConditions(
  context: TariffContext,
  rule: Pick<ShippingRule, "conditions" | "zoneId"> & {
    effect: Pick<ShippingRule["effect"], "eligibility">;
  },
  zone: ShippingZone | undefined,
  volume = parcelVolume(context),
) {
  const constraints = rule.conditions;
  const chargeableWeight = weight(
    context,
    constraints.dimensionalDivisor,
    volume,
  );
  const results: Match[] = [
    compareRange(chargeableWeight, constraints.weightGrams),
    compareRange(context.lengthMm, constraints.lengthMm),
    compareRange(context.widthMm, constraints.widthMm),
    compareRange(context.heightMm, constraints.heightMm),
    compareRange(
      volume !== null && volume <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(volume)
        : null,
      constraints.volumeMm3,
    ),
  ];

  if (constraints.dimensionalDivisor && chargeableWeight === null)
    results.push(null);
  if (rule.zoneId)
    results.push(
      !zone?.active
        ? null
        : context.country === null
          ? null
          : zone.countries.includes(context.country),
    );
  if (constraints.countries)
    results.push(
      context.country === null
        ? null
        : constraints.countries.includes(context.country),
    );
  if (constraints.postal) {
    const { country, value, mode } = constraints.postal;
    if (context.country && country !== context.country) results.push(false);
    else {
      const expected = normalizeTariffPostal(country, value, mode === "exact");
      const actual =
        context.country &&
        context.postalCode &&
        normalizeTariffPostal(country, context.postalCode, true);
      results.push(
        !expected || !actual
          ? null
          : mode === "exact"
            ? expected === actual
            : actual.startsWith(expected),
      );
    }
  }

  if (constraints.orderValue) {
    const { basis, currency, min, max } = constraints.orderValue;
    const value = context.orderValue?.[basis];
    if (!value || context.orderValue?.currency !== currency) results.push(null);
    else {
      const exact = decimalMicros(value);
      results.push(
        (min === undefined || exact >= decimalMicros(min)) &&
          (max === undefined || exact <= decimalMicros(max)),
      );
    }
  }
  if (constraints.customerGroupIds) {
    results.push(
      context.customerGroupIds === null
        ? null
        : context.customerGroupIds.some((group) =>
            constraints.customerGroupIds!.includes(group),
          ),
    );
  }
  if (constraints.shippingClassIds) {
    const allowed = constraints.shippingClassIds;
    const classes = context.shippingClassIds;
    results.push(
      classes === null
        ? null
        : rule.effect.eligibility === "exclude"
          ? classes.some((shippingClass) => allowed.includes(shippingClass))
          : classes.length > 0 &&
            classes.every((shippingClass) => allowed.includes(shippingClass)),
    );
  }
  if (constraints.hazardous !== undefined) {
    results.push(
      context.hazardous === null
        ? null
        : context.hazardous === constraints.hazardous,
    );
  }
  if (constraints.quantity) {
    results.push(
      context.quantity?.unitCode === constraints.quantity.unitCode
        ? compareRange(context.quantity.amount, constraints.quantity)
        : null,
    );
  }

  return {
    match: results.includes(false)
      ? false
      : results.includes(null)
        ? null
        : true,
    chargeableWeight,
  };
}

export function evaluateShippingTariff(
  context: TariffContext,
  candidate: TariffCandidate,
  rules: readonly ShippingRule[],
  zones: readonly ShippingZone[],
  at: Date,
  channelId?: string,
): TariffDecision {
  const result: TariffDecision = {
    methodId: candidate.methodId,
    eligibility: "eligible",
    price: null,
    ruleId: null,
    ruleVersion: null,
    ruleRevisionId: null,
    zoneId: null,
    zoneVersion: null,
    reason: "BASE_RATE",
    matchedRuleIds: [],
    chargeableWeightGrams: context.weightGrams,
  };
  if (channelId) result.ruleScope = "base";
  if (candidate.safety !== "allowed") {
    return candidate.safety === "blocked"
      ? { ...result, eligibility: "excluded", reason: "SAFETY_BLOCKED" }
      : { ...result, eligibility: "incomplete", reason: "SAFETY_INCOMPLETE" };
  }

  const instant = at.getTime();
  const latest = new Map<string, ShippingRule>();
  for (const rule of rules) {
    if (Date.parse(rule.validFrom) <= instant &&
      (latest.get(rule.id)?.version ?? 0) < rule.version)
      latest.set(rule.id, rule);
  }
  const volume = parcelVolume(context);
  const byZone = new Map(zones.map((zone) => [zone.id, zone]));
  const viable = [...latest.values()]
    .filter(
      (rule) =>
        rule.methodId === candidate.methodId &&
        (rule.channelId == null || rule.channelId === channelId) &&
        rule.enabled &&
        Date.parse(rule.validFrom) <= instant &&
        (rule.validUntil === null || instant < Date.parse(rule.validUntil)),
    )
    .sort(
      (left, right) =>
        right.priority - left.priority || left.id.localeCompare(right.id),
    )
    .map((rule) => ({
      rule,
      ...matchTariffConditions(
        context,
        rule,
        rule.zoneId ? byZone.get(rule.zoneId) : undefined,
        volume,
      ),
    }))
    .filter(({ match }) => match !== false);

  const highestTier = (entries: typeof viable) =>
    entries.filter(({ rule }) => rule.priority === entries[0]?.rule.priority);
  const shared = viable.filter(({ rule }) => !rule.channelId);
  const scoped = viable.filter(({ rule }) => rule.channelId != null);
  const sharedTop = highestTier(shared);
  // A project-wide decision that can still exclude the shipment takes precedence.
  const baselineCanExclude = sharedTop.some(({ rule }) => rule.effect.eligibility === "exclude");
  const effective = scoped.length && !baselineCanExclude ? scoped : shared;
  const top = highestTier(effective);
  result.matchedRuleIds = effective
    .filter(({ match }) => match === true)
    .map(({ rule }) => rule.id);
  if (top.filter(({ match }) => match === true).length > 1) {
    return { ...result, eligibility: "conflict", reason: "PRIORITY_CONFLICT" };
  }
  if (top.some(({ match }) => match === null)) {
    return {
      ...result,
      eligibility: "incomplete",
      reason: "CONTEXT_INCOMPLETE",
    };
  }

  const selected = top[0];
  if (selected) {
    result.ruleId = selected.rule.id;
    if (channelId) result.ruleScope = selected.rule.channelId ? "channel" : "project";
    result.ruleVersion = selected.rule.version;
    result.ruleRevisionId = selected.rule.revisionId;
    result.zoneId = selected.rule.zoneId;
    result.zoneVersion = selected.rule.zoneId
      ? (byZone.get(selected.rule.zoneId)?.version ?? null)
      : null;
    result.chargeableWeightGrams = selected.chargeableWeight;
    result.reason = "RULE_APPLIED";
    if (selected.rule.effect.eligibility === "exclude") {
      return { ...result, eligibility: "excluded", reason: "RULE_EXCLUDED" };
    }
  }

  const price = selected?.rule.effect.price;
  const currency =
    price?.kind === "fixed"
      ? price.currency
      : price?.kind === "free"
        ? (context.orderValue?.currency ?? candidate.baseCurrency)
        : candidate.baseCurrency;
  const amount =
    price?.kind === "fixed"
      ? price.amount
      : price?.kind === "free"
        ? "0"
        : candidate.baseAmount;
  if (currency === null || amount === null)
    return { ...result, reason: "RATE_UNAVAILABLE" };
  if (context.orderValue && context.orderValue.currency !== currency)
    return { ...result, reason: "CURRENCY_MISMATCH" };
  return { ...result, price: { amount, currency } };
}
