import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  articlePriceSource,
  articlePriceTaxPreview,
  type ArticlePriceTaxPreview,
  articlePricingAmountInput,
  articlePricingOverviewQuery,
  articleStandardListSetup,
  articleStandardListStatus,
} from "../../../../../packages/schemas/src/sales-article-prices.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
  salesPriceListQuery,
  salesPriceListRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import { readCompanyTaxCountry } from "../../platform/management/company-data.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { CURRENCY_DECIMALS, readFinanceSettings } from "../finance/contract.ts";
import {
  articlePriceMaintenanceReference,
  articleProjectDay,
  describeMissingTaxClassRate,
  resolveTaxClassRate,
} from "../inventory/contract.ts";
import { CONDITIONS_READ } from "./permissions.ts";
import {
  projectPriceQuote,
  publicPriceQuote,
  quoteSalePrices,
  type SalePriceQuote,
} from "./price-quote.ts";
import { addTax, roundPrice } from "./pricing-arithmetic.ts";
import { loadPublishedPricing } from "./pricing-publication-store.ts";
import {
  listAt,
  listPriceLists,
  publishPriceList,
  standardListHead,
} from "./pricing-store.ts";

const today = () => new Date().toISOString().slice(0, 10);
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const pageSize = 20;
const uuid = z.uuid();
const label = z.strictObject({ id: uuid, name: z.string() });
const quoted = z.strictObject({
  quote: publicPriceQuote,
  source: articlePriceSource,
});
const pageFields = {
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
};
const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({ ...pageFields, items: z.array(item) });

export const articlePricingOverviewView = z.strictObject({
  projectCurrency: salesPriceCurrency,
  currency: salesPriceCurrency,
  unit: z.string().nullable(),
  on: salesPriceDay,
  taxBasisPoints: z.int().min(0).max(10_000).nullable(),
  configuredTaxBasisPoints: z.int().min(0).max(10_000).nullable(),
  taxPreview: articlePriceTaxPreview.optional(),
  standardList: salesPriceListRevision.nullable(),
  standardListStatus: articleStandardListStatus,
  standard: publicPriceQuote,
  standardSource: articlePriceSource,
  groups: page(label.extend({ ...quoted.shape })),
  lists: page(quoted.extend({ list: salesPriceListRevision })),
  discountGroups: z.array(label),
});

async function currentStandardList(
  tx: DbTx,
  scope: Scope,
  currency: z.output<typeof salesPriceCurrency>,
  on: string,
) {
  const identity = await standardListHead(tx, scope, currency);
  const list = identity ? await listAt(tx, scope, identity.id, on) : null;
  const latest =
    !list && identity ? await listAt(tx, scope, identity.id) : null;
  const status = list
    ? "active"
    : latest && latest.validFrom > on
      ? "scheduled"
      : identity
        ? "inactive"
        : "missing";
  return { list, status, latest } as const;
}

export async function setupArticleStandardList(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  { currency, mode }: z.output<typeof articleStandardListSetup>,
) {
  const article = await articlePriceMaintenanceReference(tx, scope, articleId);
  if (!article.unit || article.lifecycle === "archived")
    throw new DomainError("SALES_PRICE_UNIT_NOT_AVAILABLE", 422);
  const validFrom = today();
  // The scoped project write transaction serializes this lookup and the native
  // publish path. The existing unique index also protects the list identity.
  const current = await currentStandardList(tx, scope, currency, validFrom);
  if (current.list) return { list: current.list, created: false };
  if (current.status === "scheduled")
    throw new DomainError("SALES_STANDARD_PRICE_LIST_SCHEDULED", 409);
  if (current.latest) {
    if (mode !== "reactivate")
      throw new DomainError("SALES_STANDARD_PRICE_LIST_INACTIVE", 409);
    const { listId, version, name, code } = current.latest;
    const list = await publishPriceList(tx, scope, {
      listId,
      requestId: randomUUID(),
      expectedVersion: version,
      code,
      name,
      currency,
      standard: true,
      archived: false,
      validFrom,
      validUntil: null,
    });
    return { list, created: false };
  }
  if (mode === "reactivate")
    throw new DomainError("VERSION_CONFLICT", 409);
  const prefix = "STANDARD-" + currency;
  const reserved = new Set(
    (
      await tx.salesPriceList.findMany({
        where: { ...tenant(scope), code: { startsWith: prefix } },
        select: { code: true },
      })
    ).map(({ code }) => code),
  );
  let code = prefix;
  for (let suffix = 2; reserved.has(code); suffix++)
    code = prefix + "-" + suffix;
  const list = await publishPriceList(tx, scope, {
    listId: randomUUID(),
    requestId: randomUUID(),
    expectedVersion: null,
    code,
    name: "Standard",
    currency,
    standard: true,
    archived: false,
    validFrom,
    validUntil: null,
  });
  return { list, created: true };
}

type PriceTaxInput = Pick<z.output<typeof articlePricingAmountInput>,
  "taxMode" | "taxCountryCode" | "taxOn" | "manualTaxBasisPoints"
>;

async function resolvePricePreviewTax(
  tx: DbTx,
  scope: Scope,
  article: Awaited<ReturnType<typeof articlePriceMaintenanceReference>>,
  input: PriceTaxInput,
  describeMissing: boolean,
): Promise<{ basisPoints: number | null; context?: ArticlePriceTaxPreview }> {
  if (!input.taxMode) {
    return { basisPoints: article.taxBasisPoints ?? input.manualTaxBasisPoints ?? null };
  }
  const configuredCountry = await readCompanyTaxCountry(tx, scope);
  const defaultCountryCode = configuredCountry && isErpCountryCode(configuredCountry)
    ? configuredCountry
    : null;
  const countryCode = input.taxCountryCode ?? defaultCountryCode;
  const taxOn = input.taxOn ?? await articleProjectDay(tx, scope);
  const context = { mode: input.taxMode, countryCode, defaultCountryCode, on: taxOn };
  if (input.taxMode === "manual") {
    const basisPoints = input.manualTaxBasisPoints ?? null;
    return {
      basisPoints,
      context: { ...context, status: basisPoints === null ? "manual_required" : "manual" },
    };
  }
  if (!countryCode) return { basisPoints: null, context: { ...context, status: "missing_country" } };
  if (!article.taxClassId) return { basisPoints: null, context: { ...context, status: "missing_class" } };
  const lookup = { taxClassId: article.taxClassId, countryCode, on: taxOn };
  const rate = await resolveTaxClassRate(tx, scope, lookup);
  if (rate) return { basisPoints: rate.basisPoints, context: { ...context, status: "resolved" } };
  const status = describeMissing && await describeMissingTaxClassRate(tx, scope, lookup) === "ambiguous"
    ? "ambiguous"
    : "missing_rate";
  return { basisPoints: null, context: { ...context, status } };
}

export async function previewArticlePriceAmount(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.output<typeof articlePricingAmountInput>,
) {
  const article = await articlePriceMaintenanceReference(tx, scope, articleId);
  const { basisPoints: taxBasisPoints } = await resolvePricePreviewTax(tx, scope, article, input, false);
  let amount = decimalToMicros(input.amount);
  if (input.basis === "gross") {
    if (taxBasisPoints === null)
      throw new DomainError("SALES_PRICE_TAX_RATE_REQUIRED", 422);
    amount = roundPrice(
      [amount * 10_000n, 10_000n + BigInt(taxBasisPoints)],
      6,
    );
  }
  const decimals = CURRENCY_DECIMALS[input.currency];
  const unitNet = roundPrice([amount, 1n], decimals);
  const net = formatMicros(amount, 6);
  if (
    unitNet <= 0n ||
    !salesPositiveDecimal.safeParse(formatMicros(unitNet, decimals)).success
  )
    throw new DomainError("SALES_PRICE_OUT_OF_RANGE", 422);
  const { unitGross } = addTax(unitNet, [1n, 1n], decimals, taxBasisPoints);
  return {
    net,
    gross: unitGross === null ? null : formatMicros(unitGross, decimals),
    taxBasisPoints,
  };
}

function quoteSource(
  quote: SalePriceQuote,
  articleRuleIds: ReadonlySet<string>,
  group = false,
): z.output<typeof articlePriceSource> {
  const result = quote.status === "approval_required" ? quote.candidate : quote;
  if (result?.status !== "resolved") return "unavailable";
  const { snapshot } = result;
  if (
    snapshot.discount ||
    snapshot.quantityDiscount ||
    snapshot.tier ||
    ("derivation" in snapshot && snapshot.derivation?.length) ||
    ("matrix" in snapshot && snapshot.matrix)
  )
    return "calculated";
  if (
    (group && snapshot.ruleScope !== "group") ||
    !snapshot.rule ||
    !articleRuleIds.has(snapshot.rule.id)
  )
    return "inherited";
  return "individual";
}

export async function readArticlePriceOverview(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  query: z.output<typeof articlePricingOverviewQuery>,
) {
  const article = await articlePriceMaintenanceReference(tx, scope, articleId);
  const { settings, version } = await readFinanceSettings(tx, scope);
  const existing =
    version === 1
      ? await tx.salesPriceList.findMany({
          where: { ...tenant(scope), standard: true },
          select: { currency: true },
          take: 2,
        })
      : [];
  const establishedCurrency =
    existing.length === 1 ? existing[0]?.currency : undefined;
  const projectCurrency = salesPriceCurrency.parse(
    version > 1 ? settings.baseCurrency : (establishedCurrency ?? "EUR"),
  );
  const currency = query.currency ?? projectCurrency;
  const { page: pageNumber } = query;
  const on = today();
  const configuredTaxBasisPoints = article.taxBasisPoints;
  const { basisPoints: taxBasisPoints, context: taxPreview } = await resolvePricePreviewTax(
    tx, scope, article, query, true,
  );
  const mayReadConditions = can(scope, CONDITIONS_READ);
  const groupWhere = { ...tenant(scope), active: true };
  const [standardList, lists, groups, groupTotal, published] =
    await Promise.all([
      currentStandardList(tx, scope, currency, on),
      listPriceLists(
        tx,
        scope,
        salesPriceListQuery.parse({
          currency,
          on,
          page: String(pageNumber),
          pageSize: String(pageSize),
        }),
        { excludeStandard: true },
      ),
      mayReadConditions
        ? tx.salesCustomerGroup.findMany({
            where: groupWhere,
            select: { id: true, name: true },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            skip: (pageNumber - 1) * pageSize,
            take: pageSize,
          })
        : [],
      mayReadConditions
        ? tx.salesCustomerGroup.count({ where: groupWhere })
        : 0,
      mayReadConditions
        ? loadPublishedPricing(tx, scope, "articleDiscountGroup")
        : [],
    ]);
  const memberships = published.length
    ? await loadPublishedPricing(tx, scope, "articleDiscountMembership")
    : [];
  const discountIds = new Set(
    memberships.flatMap(({ value }) =>
      value.kind === "articleDiscountMembership" &&
      value.articleId === articleId
        ? [value.groupId]
        : [],
    ),
  );
  const discountGroups = published.flatMap(({ draftId, value }) =>
    value.kind === "articleDiscountGroup" && discountIds.has(draftId)
      ? [{ id: draftId, name: value.name }]
      : [],
  );
  const context = {
    articleId,
    currency,
    on,
    quantity: "1",
    useNativeUnit: true,
    ...(taxBasisPoints !== null && { manualTaxBasisPoints: taxBasisPoints }),
  };
  const quoteResults = await quoteSalePrices(tx, scope, [
    context,
    ...groups.map(({ id }) => ({ ...context, groupId: id })),
    ...lists.items.map(({ listId }) => ({ ...context, listId })),
  ]);
  const ruleIds = quoteResults.flatMap((quote) => {
    const result =
      quote.status === "approval_required" ? quote.candidate : quote;
    return result?.status === "resolved" && result.snapshot.rule
      ? [result.snapshot.rule.id]
      : [];
  });
  const ownRevisions = ruleIds.length
    ? await tx.$queryRaw<{ id: string }[]>`
    SELECT revision.id
    FROM "SalesPriceRuleRevision" revision
    JOIN "SalesPriceRule" rule
      ON (rule."workspaceId", rule."projectId", rule.id) =
        (revision."workspaceId", revision."projectId", revision."ruleId")
    WHERE revision."workspaceId" = ${scope.workspaceId}::uuid
      AND revision."projectId" = ${scope.projectId}::uuid
      AND revision.id = ANY(${ruleIds}::uuid[])
      AND rule."articleId" = ${articleId}::uuid
  `
    : [];
  const articleRuleIds = new Set(ownRevisions.map(({ id }) => id));
  const getQuote = (index: number, group = false) => {
    const result = quoteResults[index]!;
    return {
      quote: projectPriceQuote(result, mayReadConditions),
      source: quoteSource(result, articleRuleIds, group),
    };
  };
  const standard = getQuote(0);
  return {
    projectCurrency,
    currency,
    unit: article.unit,
    on,
    taxBasisPoints,
    configuredTaxBasisPoints,
    ...(taxPreview && { taxPreview }),
    standardList: standardList.list,
    standardListStatus: standardList.status,
    standard: standard.quote,
    standardSource: standard.source,
    groups: {
      page: pageNumber,
      pageSize,
      total: groupTotal,
      items: groups.map((group, i) => ({ ...group, ...getQuote(i + 1, true) })),
    },
    lists: {
      ...lists,
      items: lists.items.map((list, i) => ({
        list,
        ...getQuote(groups.length + i + 1),
      })),
    },
    discountGroups,
  };
}
