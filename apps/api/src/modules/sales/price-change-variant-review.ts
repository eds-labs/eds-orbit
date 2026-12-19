import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPositiveDecimal,
  type SalesPriceRuleInput,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import {
  salesPricingArticles,
  salesPricingVariantGroups,
  salesPricingVariantMemberIds,
} from "../inventory/contract.ts";
import { readArticleCalculationCost } from "./article-calculation.ts";
import {
  projectArticleMargin,
  readArticleMarginPolicy,
} from "./article-margin-policy.ts";
import { assertSalesPriceChannels } from "./pricing-channel.ts";
import {
  decimalQuantity,
  discountPercent,
  roundPrice,
} from "./pricing-arithmetic.ts";
import { fixedPriceAmount, resolvePrice } from "./pricing-resolver.ts";
import { loadPricingCandidateBatch } from "./pricing-store.ts";
import { loadVariantPricePolicies } from "./variant-price-policy.ts";

type Price = Extract<SalesPriceRuleInput["value"], { kind: "price" }>;
type Review = {
  outcome: "ready" | "warning" | "blocked";
  reason?: string;
  evidence: unknown;
  requiresCalculation?: true;
};

const memberLimit = 25;
const termLimit = 200;

function amounts(value: Price, decimals: number) {
  const discounts = value.combinable ? (value.quantityDiscounts ?? []) : [];
  const thresholds = new Map(
    [...(value.tiers ?? []), ...discounts].map(({ minimum }) => [
      decimalToMicros(minimum),
      minimum,
    ]),
  );
  return [
    { kind: "base" as const, quantity: "1", net: value.net },
    ...[...thresholds.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([quantity, minimum]) => {
        const fixed = fixedPriceAmount(
          { value, ratio: [1n, 1n] },
          decimalQuantity(minimum),
        );
        const discount = discounts.findLast(
          ({ minimum }) => decimalToMicros(minimum) <= quantity,
        );
        return {
          kind: "breakpoint" as const,
          quantity: minimum,
          net: formatMicros(
            roundPrice(
              discount
                ? discountPercent(fixed.net, discount.basisPoints)
                : fixed.net,
              decimals,
            ),
            decimals,
          ),
        };
      }),
  ];
}

/**
 * Review the start-date prices of explicitly inheriting variants without writing a prospective
 * rule. Published group floors affect arbitrary customer and list prices and require native review.
 */
export async function reviewVariantGroupPriceChange(
  tx: DbTx,
  scope: Scope,
  rule: SalesPriceRuleInput,
): Promise<Review | null> {
  const groupId = rule.variantGroupId;
  if (!groupId || (rule.value.kind !== "price" && rule.value.kind !== "floor"))
    return null;
  const [group] = await salesPricingVariantGroups(tx, scope, [groupId]);
  if (!group || !group.active || group.baseUnitCode !== rule.unitCode)
    throw new DomainError("PRICE_CHANGE_VARIANT_GROUP_UNAVAILABLE", 422);
  const unit = group.baseUnitCode;
  const on = rule.validFrom;
  const listId = rule.listId;
  const currency = rule.currency;
  const kind = rule.value.kind;
  const members = await salesPricingVariantMemberIds(
    tx,
    scope,
    groupId,
    memberLimit,
  );
  const policies = await loadVariantPricePolicies(
    tx,
    scope,
    members.map((articleId, position) => ({
      articleId,
      variantGroupId: groupId,
      currency,
      on,
      position,
    })),
  );
  const inheritors = members.flatMap((articleId, position) => {
    const revisions = policies.get(position) ?? [];
    const source = revisions.find(
      (policy) => policy.kind === kind && policy.listId === listId,
    );
    return source?.mode === "inherit" ? [{ articleId, source, revisions }] : [];
  });
  const evidence = {
    groupId,
    groupVersion: group.version,
    on,
    kind,
    inheritors: inheritors.map(({ articleId, source }) => ({
      articleId,
      policyId: source.id,
      policyVersion: source.version,
    })),
  };
  if (!inheritors.length) return { outcome: "ready", evidence };
  if (rule.value.kind === "floor")
    return {
      outcome: "blocked",
      reason: "PRICE_CHANGE_VARIANT_FLOOR_NATIVE_REVIEW_REQUIRED",
      evidence,
    };
  if (rule.archived)
    return {
      outcome: "warning",
      reason: "PRICE_CHANGE_INHERITED_PRICE_ARCHIVE",
      evidence,
    };

  const references = inheritors.map(({ articleId }) => ({ articleId }));
  const cases = amounts(rule.value, CURRENCY_DECIMALS[currency]);
  if (references.length * cases.length > termLimit)
    throw new DomainError("PRICE_CHANGE_VARIANT_GROUP_LIMIT", 422);
  if (!listId) throw new DomainError("PRICE_CHANGE_VARIANT_LIST_REQUIRED", 422);
  const channelId = rule.value.channelId;
  if (channelId) await assertSalesPriceChannels(tx, scope, [channelId]);
  const [articles, candidates] = await Promise.all([
    salesPricingArticles(tx, scope, references),
    loadPricingCandidateBatch(
      tx,
      scope,
      references.map(({ articleId }) => ({
        articleId,
        variantGroupId: groupId,
        currency,
        on,
        listId,
        channelId,
      })),
    ),
  ]);
  const { requestId: _requestId, expectedVersion, ...commercial } = rule;
  const proposed: SalesPriceRuleRevision = {
    ...commercial,
    id: rule.ruleId,
    version: (expectedVersion ?? 0) + 1,
    kind: "price",
    unit: { baseUnit: unit, numerator: "1", denominator: "1" },
    recordedBy: scope.userId,
    recordedAt: on + "T00:00:00.000Z",
  };
  const reviewed: {
    articleId: string;
    articleVersion?: number;
    sku: string;
    terms: unknown[];
  }[] = [];
  let requiresCalculation = false;
  let warning: string | undefined;
  let blocked: string | undefined;
  for (const [index, item] of inheritors.entries()) {
    const article = articles[index];
    if (!article || article.baseUnit !== unit) {
      blocked ??= "PRICE_CHANGE_VARIANT_UNIT_UNAVAILABLE";
      reviewed.push({
        articleId: item.articleId,
        sku: "",
        terms: [{ reason: blocked }],
      });
      continue;
    }
    const candidate = candidates[index]!;
    const rules = candidate.rules.filter(
      ({ ruleId }) => ruleId !== proposed.ruleId,
    );
    const policy = await readArticleMarginPolicy(
      tx,
      scope,
      article.id,
      currency,
    );
    const terms = [];
    for (const sample of cases) {
      if (!salesPositiveDecimal.safeParse(sample.net).success) {
        blocked ??= "NON_POSITIVE_SALE_PRICE";
        terms.push({ ...sample, reason: "NON_POSITIVE_SALE_PRICE" });
        continue;
      }
      const floor = resolvePrice(
        {
          article,
          ...candidate,
          rules: [...rules, proposed],
          variantPolicies: item.revisions,
        },
        {
          on,
          currency,
          unit,
          listId,
          quantity: sample.quantity,
          manualUnitNet: sample.net,
          ...(channelId && { channelId }),
        },
      );
      if (floor.status !== "resolved" || floor.belowFloor) {
        const reason =
          floor.status === "resolved"
            ? "PRICE_APPROVAL_REQUIRED"
            : floor.reason;
        blocked ??= reason;
        terms.push({ ...sample, reason });
        continue;
      }
      const price = {
        ...sample,
        floor: floor.snapshot.floor,
        floorOutcome: floor.snapshot.floorOutcome,
      };
      if (!policy || policy.mode === "off") {
        terms.push(price);
        continue;
      }
      requiresCalculation = true;
      const cost = await readArticleCalculationCost(tx, scope, article.id, {
        currency,
        on,
        unit,
        quantity: sample.quantity,
        costBasis: policy.costBasis,
      });
      const margin = projectArticleMargin(policy, floor.unitNet, cost.exact)!;
      if (margin.outcome !== "pass") {
        if (policy.mode === "block")
          blocked ??= "SALES_MARGIN_PUBLICATION_BLOCKED";
        else warning ??= "SALES_MARGIN_WARNING_CONFIRMATION_REQUIRED";
      }
      terms.push({
        ...price,
        policyVersion: margin.version,
        margin: margin.outcome,
        costEvidence: hash({
          source: cost.cost,
          exact: cost.exact?.map(String) ?? null,
        }),
      });
    }
    reviewed.push({
      articleId: item.articleId,
      articleVersion: article.version,
      sku: article.sku,
      terms,
    });
  }
  return {
    outcome: blocked ? "blocked" : warning ? "warning" : "ready",
    ...((blocked ?? warning) && { reason: blocked ?? warning }),
    evidence: { ...evidence, reviewed },
    ...(requiresCalculation && { requiresCalculation: true as const }),
  };
}
