import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CommercePriceSelection } from "../../../../../packages/schemas/src/commerce-pricing.ts";
import type { SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { futureTaxClassRateDays, resolveTaxClassRate, salesPricingArticles, type PricingArticle } from "../inventory/contract.ts";
import { assertManagedTaxJurisdiction } from "./cross-border-tax.ts";
import { automaticDocumentTaxContext } from "./document-tax.ts";
import { loadPublishedPricing } from "./pricing-publication-store.ts";
import { resolvePrice, type CandidateRules, type QuoteProblem } from "./pricing-resolver.ts";
import { commercePriceBoundaries, loadPricingCandidateBatch, standardListHead } from "./pricing-store.ts";
import { loadVariantPricePolicies } from "./variant-price-policy.ts";

export type CommercePriceSource = {
  channelId: string;
  audience: "B2C" | "B2B";
  currency: SalesPriceListRevision["currency"];
  listId: string | null;
  allowStandardPrice: boolean;
  destinationCountry: string | null;
  requireGross: boolean;
};
type TaxBasis = { country: string; dispatchCountry: string; rateId: string; basisPoints: number };
type Segment = { day: string; inputs: CandidateRules; tax: TaxBasis | null };
export type CommercePriceSnapshot = {
  article: PricingArticle;
  variantIdentity: string;
  source: CommercePriceSource;
  standardListId: string | null;
  segments: Segment[];
};

export const priceDay = (now = new Date()) => now.toISOString().slice(0, 10);
const shiftDay = (day: string, offset: number) => priceDay(new Date(Date.parse(day) + offset * 86_400_000));
const digestOrder = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));

export function priceArticleIdentity(article: PricingArticle) {
  return hash({
    id: article.id, baseUnit: article.baseUnit, nativeUnit: article.nativeUnit,
    units: [...article.units].sort((a, b) => a.code.localeCompare(b.code)),
    taxClassId: article.taxClassId,
    group: article.variantGroup && {
      id: article.variantGroup.id, active: article.variantGroup.active, baseUnit: article.variantGroup.baseUnitCode,
    },
  });
}

export async function catalogueTax(
  tx: DbTx, scope: Scope, taxClassId: string | null, source: CommercePriceSource, day: string,
): Promise<TaxBasis | null> {
  if (!taxClassId || !source.destinationCountry) return null;
  const destination = { country: source.destinationCountry, kind: "delivery" as const };
  try {
    const tax = await automaticDocumentTaxContext(tx, scope, destination, source.audience);
    const origin = tax.dispatchCountry;
    if (tax.treatment !== "taxable" || !origin) return null;
    assertManagedTaxJurisdiction({
      origin, destination: destination.country, taxCountry: tax.countryCode,
      kind: destination.kind, businessType: source.audience,
    });
    const rate = await resolveTaxClassRate(tx, scope, { taxClassId, countryCode: tax.countryCode, on: day });
    return rate ? { country: tax.countryCode, dispatchCountry: origin, rateId: rate.rateId, basisPoints: rate.basisPoints } : null;
  } catch (error) {
    if (error instanceof DomainError && [409, 422].includes(error.status)) return null;
    throw error;
  }
}

export async function captureCommercePrice(
  tx: DbTx, scope: Scope, articleId: string, source: CommercePriceSource, on: string,
): Promise<CommercePriceSnapshot> {
  const [article] = await salesPricingArticles(tx, scope, [{ articleId }]);
  if (!article) throw new DomainError("ARTICLE_UNAVAILABLE", 404);
  const standard = source.allowStandardPrice ? await standardListHead(tx, scope, source.currency) : null;
  const listIds = new Set([source.listId, standard?.id].filter((id): id is string => Boolean(id)));
  const drafts = await loadPublishedPricing(tx, scope, "derivation");
  const availableFormulas = drafts.filter(({ value }) => value.kind === "derivation");
  for (let size = -1; size !== listIds.size;) {
    size = listIds.size;
    for (const { value } of availableFormulas)
      if (value.kind === "derivation" && listIds.has(value.listId)) listIds.add(value.referenceListId);
  }
  const published = digestOrder(availableFormulas.filter(({ value }) => value.kind === "derivation" && listIds.has(value.listId)));
  const references = published.flatMap(({ value }) => value.kind === "derivation" ? [value] : []);
  const dates = new Set([on, ...await commercePriceBoundaries(tx, scope, {
    articleId, ...(article.variantGroup && { variantGroupId: article.variantGroup.id }),
    currency: source.currency, channelId: source.channelId, listIds: [...listIds], on,
  })]);
  for (const { validFrom, validUntil } of references) {
    if (validFrom > on) dates.add(validFrom);
    if (validUntil && validUntil >= on && validUntil < "9999-12-31") dates.add(shiftDay(validUntil, 1));
  }
  if (article.taxClassId && source.destinationCountry) {
    const rates = await futureTaxClassRateDays(tx, scope, article.taxClassId, source.destinationCountry, on);
    if (rates.length > 50) throw new DomainError("COMMERCE_PRICE_WINDOW_LIMIT", 409);
    for (const rate of rates) dates.add(priceDay(rate.effectiveFrom));
  }
  if (dates.size > 50) throw new DomainError("COMMERCE_PRICE_WINDOW_LIMIT", 409);
  const days = [...dates].sort();
  const inputs = days.map((day) => ({
    articleId, currency: source.currency, channelId: source.channelId, on: day,
    ...(source.listId && { listId: source.listId }),
    ...(article.variantGroup && { variantGroupId: article.variantGroup.id }),
  }));
  const [sets, policies] = await Promise.all([
    loadPricingCandidateBatch(tx, scope, inputs, references),
    loadVariantPricePolicies(tx, scope, inputs.flatMap((entry, position) =>
      entry.variantGroupId ? [{ ...entry, variantGroupId: entry.variantGroupId, position }] : [])),
  ]);
  const segments = await Promise.all(days.map(async (day, position): Promise<Segment> => ({
    day,
    inputs: {
      customer: null,
      rules: digestOrder(sets[position]!.rules.filter(({ listId }) => !listId || listIds.has(listId))),
      lists: digestOrder(sets[position]!.lists.filter(({ listId }) => listIds.has(listId))),
      variantPolicies: digestOrder((policies.get(position) ?? []).filter(({ listId }) => !listId || listIds.has(listId))),
      published,
    },
    tax: await catalogueTax(tx, scope, article.taxClassId, source, day),
  })));
  const snapshot = { article, variantIdentity: priceArticleIdentity(article), source, standardListId: standard?.id ?? null, segments };
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 1_000_000)
    throw new DomainError("COMMERCE_PRICE_WINDOW_LIMIT", 409);
  return snapshot;
}

export function priceSegment(snapshot: CommercePriceSnapshot, on: string) {
  const index = snapshot.segments.findLastIndex(({ day }) => day <= on);
  if (index < 0) return null;
  const segment = snapshot.segments[index]!;
  return { ...segment, nextChangeOn: snapshot.segments[index + 1]?.day ?? null };
}

export function quoteReleasedPrice(
  snapshot: CommercePriceSnapshot, on: string, input: Pick<CommercePriceSelection, "quantity" | "unit">,
  options: { explicitList?: boolean; currentTax?: TaxBasis | null } = {},
) {
  const segment = priceSegment(snapshot, on);
  const unavailable: QuoteProblem = { status: "not_available", managed: false, reason: "COMMERCE_PRICE_UNAVAILABLE" };
  if (!segment) return unavailable;
  const { source } = snapshot;
  const pinnedTax = segment.tax;
  const tax = options.currentTax === undefined || hash(options.currentTax) === hash(pinnedTax) ? pinnedTax : null;
  const request = {
    currency: source.currency, on, quantity: input.quantity, ...(input.unit && { unit: input.unit }),
    ...(tax ? { manualTaxBasisPoints: tax.basisPoints } : {}),
  };
  if (source.requireGross && !tax) return unavailable;
  const context = { ...segment.inputs, article: snapshot.article };
  const primary = source.listId
    ? resolvePrice(context, { ...request, listId: source.listId, channelId: source.channelId })
    : null;
  const fallback = !options.explicitList && source.allowStandardPrice
    && (!primary || (primary.status === "unresolved" && primary.reason === "PRICE_NOT_CONFIGURED"));
  const result = fallback ? resolvePrice(context, request) : primary;
  if (!result) return unavailable;
  if (result.status !== "resolved") return result;
  if (result.belowFloor) return { status: "approval_required", managed: true, reason: "PRICE_APPROVAL_REQUIRED" } satisfies QuoteProblem;
  const validUntil = [result.validity?.validUntil, segment.nextChangeOn && shiftDay(segment.nextChangeOn, -1)]
    .filter((day): day is string => Boolean(day)).sort()[0] ?? null;
  return {
    ...result, tax, fallback, nextChangeOn: segment.nextChangeOn,
    validity: { validFrom: segment.day, validUntil },
  };
}
