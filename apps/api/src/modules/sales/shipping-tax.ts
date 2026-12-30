import type {
  SalesFreightPrice,
  SalesFreightTax,
  SalesFreightTaxGroup,
} from "../../../../../packages/schemas/src/sales-shipping-tax.ts";
import type { SalesLineTaxEvidence } from "../../../../../packages/schemas/src/sales-tax.ts";
import { hash } from "../../shared.ts";
import {
  CURRENCY_DECIMALS,
  formatMicros,
  parseAmount,
} from "../finance/contract.ts";
import { salesLineTax } from "./line-amounts.ts";

type Goods = {
  lineId: string;
  net: bigint;
  evidence?: SalesLineTaxEvidence | undefined;
};
type TaxGroup = {
  key: string;
  goodsNet: bigint;
  basisPoints: number;
  sources: SalesFreightTaxGroup["sources"];
};

function taxGroups(goods: readonly Goods[]) {
  const groups = new Map<string, TaxGroup>();
  for (const { lineId, net, evidence } of goods) {
    if (
      !evidence ||
      evidence.status !== "resolved" ||
      (evidence.treatment === "taxable" &&
        (!evidence.rateId || !evidence.classId)) ||
      (evidence.treatment !== "taxable" && evidence.basisPoints !== 0) ||
      net < 0n
    )
      return null;
    if (net === 0n) continue;
    const { countryCode, treatment, basisPoints } = evidence;
    const key = hash({ countryCode, treatment, basisPoints });
    const group = groups.get(key) ?? {
      key,
      goodsNet: 0n,
      basisPoints,
      sources: [],
    };
    group.goodsNet += net;
    group.sources.push({ lineId, tax: evidence });
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function absolute(value: bigint) {
  return value >= 0n ? value : -value;
}

function allocateNetMinor(total: bigint, groups: TaxGroup[], weight: bigint) {
  const ranked = groups.map((group, index) => {
    const numerator = total * group.goodsNet;
    return { index, minor: numerator / weight, remainder: numerator % weight };
  });
  const remainder = total - ranked.reduce((sum, { minor }) => sum + minor, 0n);
  const order = ranked.toSorted((a, b) =>
    a.remainder > b.remainder
      ? -1
      : a.remainder < b.remainder
        ? 1
        : a.index - b.index,
  );
  for (const share of order.slice(0, Number(remainder))) share.minor++;
  return ranked.map(({ minor }) => minor);
}

type GrossCandidate = { net: bigint; gross: bigint; error: bigint };
type GrossChoice = { amounts: bigint[]; error: bigint };

/** Search the immediately neighboring native line-rounded values. A binding
 * gross total must be exact or require review. */
function allocateGrossMinor(
  total: bigint,
  groups: TaxGroup[],
  unit: bigint,
  currency: SalesFreightPrice["currency"],
) {
  const weights = groups.map(
    ({ goodsNet, basisPoints }) => goodsNet * BigInt(10_000 + basisPoints),
  );
  const weight = weights.reduce((sum, item) => sum + item, 0n);
  const candidates = groups.map(({ basisPoints }, index) => {
    const target = total * weights[index]!;
    const floor = (target * 10_000n) / (weight * BigInt(10_000 + basisPoints));
    return [-1n, 0n, 1n, 2n]
      .flatMap((step): GrossCandidate[] => {
        const net = floor + step;
        if (net < 0n) return [];
        const gross =
          net + salesLineTax(net * unit, basisPoints, currency) / unit;
        return [{ net, gross, error: absolute(gross * weight - target) }];
      })
      .sort((a, b) => (a.error < b.error ? -1 : a.error > b.error ? 1 : 0));
  });

  // For a group only a few adjacent cent values can be represented. Keep the
  // closest combination for each attainable subtotal.
  let possible = new Map<bigint, GrossChoice>([
    [0n, { amounts: [], error: 0n }],
  ]);
  for (const group of candidates) {
    const next = new Map<bigint, GrossChoice>();
    for (const [subtotal, choice] of possible) {
      for (const candidate of group) {
        const gross = subtotal + candidate.gross;
        if (gross > total) continue;
        const error = choice.error + candidate.error;
        const previous = next.get(gross);
        if (!previous || error < previous.error)
          next.set(gross, {
            amounts: [...choice.amounts, candidate.net],
            error,
          });
      }
    }
    possible = next;
  }
  return possible.get(total)?.amounts;
}

export function allocateShippingTax(
  price: SalesFreightPrice,
  goods: readonly Goods[],
): SalesFreightTax {
  const review = (reason: SalesFreightTax["reason"]): SalesFreightTax => ({
    price,
    reason,
    status: "review",
    groups: [],
  });
  const unit = 10n ** BigInt(6 - CURRENCY_DECIMALS[price.currency]);
  const total = parseAmount(price.amount, price.currency) / unit;
  if (!total) return { price, status: "resolved", reason: null, groups: [] };
  const groups = taxGroups(goods);
  if (!groups) return review("TAX_EVIDENCE_REQUIRED");
  const weight = groups.reduce((sum, { goodsNet }) => sum + goodsNet, 0n);
  if (!weight) return review("GOODS_VALUE_REQUIRED");
  const allocated =
    price.basis === "net"
      ? allocateNetMinor(total, groups, weight)
      : allocateGrossMinor(total, groups, unit, price.currency);
  if (!allocated) return review("GROSS_NOT_REPRESENTABLE");

  const text = (amount: bigint) => formatMicros(amount, price.currency);
  return {
    price,
    status: "resolved",
    reason: null,
    groups: groups.map((group, index) => {
      const net = allocated[index]! * unit;
      const tax = salesLineTax(net, group.basisPoints, price.currency);
      return {
        ...group,
        goodsNet: text(group.goodsNet),
        net: text(net),
        tax: text(tax),
        gross: text(net + tax),
      };
    }),
  };
}
