import type { ProfileRule } from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import {
  normalizeTariffPostal,
  type ShippingZone,
} from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import { parseAmount } from "../finance/contract.ts";
import { DomainError } from "../../shared.ts";

function selectionGroup({ effect }: ProfileRule) {
  switch (effect.kind) {
    case "exclude":
      return null;
    case "free_threshold":
      return "threshold";
    case "surcharge":
      return effect.group ? "surcharge:" + effect.group : null;
    case "discount":
    case "discount_percent":
      return effect.group ? "discount:" + effect.group : null;
    default:
      return "base";
  }
}

function countries(rule: ProfileRule, zones: readonly ShippingZone[]) {
  const values = [
    rule.conditions.countries,
    zones.find(({ id }) => id === rule.zoneId)?.countries,
    rule.conditions.postal && [rule.conditions.postal.country],
  ].filter((part): part is string[] => Array.isArray(part));
  return values.length
    ? values.reduce((left, right) =>
        left.filter((value) => right.includes(value)),
      )
    : null;
}

function rangesOverlap(
  left?: { min?: number; max?: number },
  right?: { min?: number; max?: number },
) {
  return (
    (left?.min ?? 0) <= (right?.max ?? Infinity) &&
    (right?.min ?? 0) <= (left?.max ?? Infinity)
  );
}

function canOverlap(
  left: ProfileRule,
  right: ProfileRule,
  zones: readonly ShippingZone[],
) {
  const a = left.conditions;
  const b = right.conditions;
  const leftCountries = countries(left, zones);
  const rightCountries = countries(right, zones);
  if (
    leftCountries &&
    rightCountries &&
    !leftCountries.some((value) => rightCountries.includes(value))
  )
    return false;
  if (a.customerId && b.customerId && a.customerId !== b.customerId)
    return false;
  if (
    a.hazardous !== undefined &&
    b.hazardous !== undefined &&
    a.hazardous !== b.hazardous
  )
    return false;
  if (a.postal && b.postal) {
    const first = normalizeTariffPostal(
      a.postal.country,
      a.postal.value,
      a.postal.mode === "exact",
    );
    const second = normalizeTariffPostal(
      b.postal.country,
      b.postal.value,
      b.postal.mode === "exact",
    );
    if (
      first &&
      second &&
      first !== second &&
      !(a.postal.mode === "prefix" && second.startsWith(first)) &&
      !(b.postal.mode === "prefix" && first.startsWith(second))
    )
      return false;
  }
  if (
    a.shippingClassIds &&
    b.shippingClassIds &&
    !a.shippingClassIds.some((id) => b.shippingClassIds!.includes(id))
  )
    return false;
  if (a.orderValue && b.orderValue) {
    if (a.orderValue.currency !== b.orderValue.currency) return false;
    if (a.orderValue.basis === b.orderValue.basis) {
      const currency = a.orderValue.currency;
      const leftBefore =
        a.orderValue.max !== undefined &&
        b.orderValue.min !== undefined &&
        parseAmount(a.orderValue.max, currency) <
          parseAmount(b.orderValue.min, currency);
      const rightBefore =
        b.orderValue.max !== undefined &&
        a.orderValue.min !== undefined &&
        parseAmount(b.orderValue.max, currency) <
          parseAmount(a.orderValue.min, currency);
      if (leftBefore || rightBefore) return false;
    }
  }
  return (
    (a.dimensionalDivisor !== b.dimensionalDivisor ||
      rangesOverlap(a.weightGrams, b.weightGrams)) &&
    rangesOverlap(a.lengthMm, b.lengthMm) &&
    rangesOverlap(a.widthMm, b.widthMm) &&
    rangesOverlap(a.heightMm, b.heightMm) &&
    rangesOverlap(a.volumeMm3, b.volumeMm3) &&
    rangesOverlap(a.packageCount, b.packageCount) &&
    (!a.quantity ||
      !b.quantity ||
      (a.quantity.unitCode === b.quantity.unitCode &&
        rangesOverlap(a.quantity, b.quantity)))
  );
}

export function assertProfileRuleConflicts(
  rules: readonly ProfileRule[],
  zones: readonly ShippingZone[],
) {
  const exclusive = rules.filter(
    (rule) => rule.enabled && selectionGroup(rule) !== null,
  );
  for (const [index, rule] of exclusive.entries()) {
    const conflict = exclusive
      .slice(index + 1)
      .find(
        (other) =>
          "currency" in rule.effect &&
          "currency" in other.effect &&
          rule.effect.currency === other.effect.currency &&
          rule.priority === other.priority &&
          selectionGroup(rule) === selectionGroup(other) &&
          canOverlap(rule, other, zones),
      );
    if (conflict)
      throw Object.assign(
        new DomainError("SHIPPING_PROFILE_RULE_CONFLICT", 409),
        {
          detail: { rules: [rule.code, conflict.code] },
        },
      );
  }
}
