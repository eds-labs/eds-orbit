import {
  MICROS_PER_UNIT,
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { ArticleCalculationInput } from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import {
  multiplyFractions,
  roundPrice,
  type Fraction,
} from "./pricing-arithmetic.ts";

const points = 10_000n;
const whole = (value: string): Fraction => [decimalToMicros(value), 1n];

export function proposalAmount(
  strategy: NonNullable<ArticleCalculationInput["strategy"]>,
  cost: Fraction | null,
  components: Fraction | null,
): Fraction | null {
  switch (strategy.kind) {
    case "manual":
      return whole(strategy.net);
    case "componentSales":
      return components;
    case "targetMargin":
      return (
        cost &&
        multiplyFractions(cost, [points, points - BigInt(strategy.basisPoints)])
      );
    case "markup":
      return (
        cost &&
        multiplyFractions(cost, [points + BigInt(strategy.basisPoints), points])
      );
  }
}

export function roundedProposal(
  amount: Fraction,
  decimals: number,
  ending: ArticleCalculationInput["rounding"],
) {
  if (!ending || ending === "none" || amount[0] <= 0n)
    return roundPrice(amount, decimals);
  const end = BigInt(ending) * 10_000n;
  const [numerator, denominator] = amount;
  const first =
    (numerator / (denominator * MICROS_PER_UNIT)) * MICROS_PER_UNIT + end;
  return first * denominator < numerator ? first + MICROS_PER_UNIT : first;
}

export function calculateMetrics(
  net: bigint | null,
  cost: Fraction | null,
  variableCostNet: string | undefined,
  decimals: number,
  priceSource: "current" | "proposal",
) {
  if (net === null || !cost)
    return {
      priceSource,
      grossProfitNet: null,
      marginPercent: null,
      markupPercent: null,
      contributionNet: null,
    };
  const [costNumerator, denominator] = cost;
  const profitNumerator = net * denominator - costNumerator;
  const money = (amount: Fraction) =>
    formatMicros(roundPrice(amount, decimals), decimals);
  const percent = (divisor: bigint) =>
    formatMicros(
      roundPrice([profitNumerator * 100n * MICROS_PER_UNIT, divisor], 2),
      2,
    );
  return {
    priceSource,
    grossProfitNet: money([profitNumerator, denominator]),
    marginPercent: net > 0n ? percent(net * denominator) : null,
    markupPercent: costNumerator > 0n ? percent(costNumerator) : null,
    contributionNet:
      variableCostNet === undefined
        ? null
        : money([
            profitNumerator - decimalToMicros(variableCostNet) * denominator,
            denominator,
          ]),
  };
}
