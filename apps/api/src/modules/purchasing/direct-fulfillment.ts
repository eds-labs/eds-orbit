import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type {
  DirectCandidates,
  DirectPurchaseReleasePreview,
} from "../../../../../packages/schemas/src/direct-fulfillment.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchaseQuantity,
  type SourcePrice,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  commercialPartnerIdentityProjection,
  requireCommercialPartner,
} from "../crm/contract.ts";
import {
  purchasingPriceUnits,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { projectDropshippingFee } from "./dropshipping-fee.ts";
import { effectiveDropshippingCountries } from "./dropshipping-policy.ts";
import { projectSupplierFreight } from "./freight.ts";
import {
  requirePurchaseOrderCharges,
  reviewPurchaseOrderCharges,
  supplierOrderChargesSelect,
} from "./order-charges.ts";
import {
  projectSupplierOrderMinimum,
  sumPurchaseGoodsNet,
} from "./order-minimum.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { ORDER_ISSUE } from "./permissions.ts";
import { effectivePrice } from "./prices.ts";

type DirectSource = {
  sourceId: string;
  articleId: string;
};

type DirectPurchaseLine = DirectSource & {
  lineId: string;
  quantity: number;
};

export type DirectPurchaseInput = {
  country: string;
  supplierId: string;
  currency: string;
  expectedSupplierVersion?: number;
  expectedPreviewToken?: string;
  lines: readonly DirectPurchaseLine[];
};

type SupplierFeeColumns = Parameters<typeof projectDropshippingFee>[0];
type SupplierMinimumColumns = Parameters<typeof projectSupplierOrderMinimum>[0];
type SupplierFreightColumns = Parameters<typeof projectSupplierFreight>[0];

export type DirectPurchaseQuote = {
  supplierId: string;
  supplierName: string;
  supplierVersion: number;
  currency: string;
  asOf: string;
  amounts: DirectPurchaseReleasePreview["amounts"] &
    Pick<DirectPurchaseReleasePreview, "fee">;
  lines: (DirectPurchaseLine & {
    sourceVersion: number;
    supplierSku: string;
    unitCode: string;
    price: SourcePrice;
  })[];
};

type CandidateLine = Omit<DirectPurchaseLine, "sourceId">;
type CandidateSource = { sourceId: string; supplierSku: string };
const supplierPageSize = 25;

/** Page eligible suppliers and their order terms without loading catalog prices. */
export async function listDirectPurchaseCandidates(
  tx: DbTx,
  scope: Scope,
  {
    country,
    lines,
    afterSupplierId,
  }: {
    country: string;
    lines: readonly CandidateLine[];
    afterSupplierId?: string;
  },
): Promise<DirectCandidates> {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_ISSUE);
  if (!lines.length) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  const articles = [...new Set(lines.map(({ articleId }) => articleId))];
  await Promise.all(
    articles.map((articleId) =>
      requirePurchasableArticle(tx, actor, articleId),
    ),
  );

  // The WHERE clause mirrors effectiveDropshippingCountries before paging.
  const rows = await tx.$queryRaw<
    (SupplierFeeColumns &
      SupplierFreightColumns &
      SupplierMinimumColumns & {
        supplierId: string;
        supplierName: string;
        supplierVersion: number;
        sources: (CandidateSource & { articleId: string })[];
      })[]
  >`
    SELECT supplier.id AS "supplierId", partner.name AS "supplierName",
      supplier.version AS "supplierVersion",
      supplier."dropshipFeeNetMicros", supplier."dropshipFeeCurrency",
      supplier."orderMinimumCurrency", supplier."minimumOrderNetMicros",
      supplier."smallOrderSurchargeNetMicros",
      supplier."freightCurrency", supplier."freightNetMicros",
      supplier."freeFreightMinimumNetMicros",
      jsonb_agg(jsonb_build_object(
        'sourceId', source.id,
        'articleId', source."articleId",
        'supplierSku', source."supplierSku"
      ) ORDER BY source.id) AS sources
    FROM "PurchasingSupplierSource" source
    JOIN "PurchasingSupplier" supplier
      ON (supplier."workspaceId", supplier."projectId", supplier.id)
      = (source."workspaceId", source."projectId", source."supplierId")
    JOIN (${commercialPartnerIdentityProjection(actor)}) partner ON partner.id = supplier."partnerId"
    WHERE source."workspaceId" = ${actor.workspaceId}::uuid
      AND source."projectId" = ${actor.projectId}::uuid
      AND source."articleId" = ANY(${articles}::uuid[])
      AND source.active AND source."dropshipEnabled"
      AND supplier.active AND supplier."dropshipEnabled"
      AND ${country} = ANY(supplier."dropshipCountries")
      AND (cardinality(source."dropshipCountries") = 0
        OR ${country} = ANY(source."dropshipCountries"))
      ${afterSupplierId ? Prisma.sql`AND supplier.id > ${afterSupplierId}::uuid` : Prisma.empty}
    GROUP BY supplier.id, partner.name
    HAVING count(DISTINCT source."articleId") = ${articles.length}
    ORDER BY supplier.id
    LIMIT ${supplierPageSize + 1}
  `;

  const suppliers = rows.slice(0, supplierPageSize).map((supplier) => {
    const { supplierId, supplierName, supplierVersion, sources } = supplier;
    const byArticle = new Map<string, CandidateSource[]>();
    for (const { articleId, sourceId, supplierSku } of sources) {
      const choices = byArticle.get(articleId) ?? [];
      choices.push({ sourceId, supplierSku });
      byArticle.set(articleId, choices);
    }
    return {
      supplierId,
      supplierName,
      supplierVersion,
      fee: projectDropshippingFee(supplier),
      minimumOrder: projectSupplierOrderMinimum(supplier),
      freight: projectSupplierFreight(supplier),
      lines: lines.map(({ lineId, articleId }) => ({
        lineId,
        sources: byArticle.get(articleId) ?? [],
      })),
    };
  });
  return {
    suppliers,
    nextAfterSupplierId:
      rows.length > supplierPageSize
        ? suppliers[supplierPageSize - 1]!.supplierId
        : null,
  };
}

async function approvedSources(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  country: string,
  lines: readonly DirectSource[],
) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const [supplier, sources] = await Promise.all([
    tx.purchasingSupplier.findFirst({
      where: { ...tenant, id: supplierId },
      select: {
        partnerId: true,
        active: true,
        dropshipEnabled: true,
        dropshipCountries: true,
        dropshipFeeNetMicros: true,
        dropshipFeeCurrency: true,
        ...supplierOrderChargesSelect,
      },
    }),
    tx.purchasingSupplierSource.findMany({
      where: {
        ...tenant,
        supplierId,
        id: { in: lines.map(({ sourceId }) => sourceId) },
      },
      select: {
        id: true,
        articleId: true,
        version: true,
        supplierSku: true,
        active: true,
        dropshipEnabled: true,
        dropshipCountries: true,
      },
    }),
  ]);
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  const byId = new Map(sources.map((source) => [source.id, source]));
  for (const { sourceId, articleId } of lines) {
    const source = byId.get(sourceId);
    if (!source || source.articleId !== articleId)
      throw new DomainError("NOT_FOUND", 404);
    if (!effectiveDropshippingCountries(source, supplier).includes(country))
      throw new DomainError("DROPSHIPPING_DESTINATION_BLOCKED", 409);
  }

  return { supplier, sources: byId };
}

/** Resolve the same supplier terms and unit prices for preview and release. */
async function evaluateDirectPurchase(
  tx: DbTx,
  scope: Scope,
  {
    country,
    supplierId,
    currency,
    expectedSupplierVersion,
    lines,
  }: DirectPurchaseInput,
  mode: "preview" | "release",
): Promise<{
  quote: DirectPurchaseQuote;
  review: DirectPurchaseReleasePreview;
}> {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_ISSUE);
  if (!lines.length) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  const { supplier, sources } = await approvedSources(
    tx,
    actor,
    supplierId,
    country,
    lines,
  );
  const { name: supplierName } = await requireCommercialPartner(
    tx,
    actor,
    supplier.partnerId,
  );
  const fee = projectDropshippingFee(supplier);
  const minimum = projectSupplierOrderMinimum(supplier);
  const freight = projectSupplierFreight(supplier);
  if (
    mode === "release" &&
    (fee || minimum || freight || expectedSupplierVersion !== undefined) &&
    supplier.version !== expectedSupplierVersion
  )
    throw new DomainError(
      minimum
        ? "PURCHASE_MINIMUM_VERSION_CONFLICT"
        : freight
          ? "PURCHASE_FREIGHT_VERSION_CONFLICT"
          : "DROPSHIPPING_FEE_VERSION_CONFLICT",
      409,
    );
  if (fee && fee.currency !== currency)
    throw new DomainError("DROPSHIPPING_FEE_CURRENCY_MISMATCH", 409);
  if (mode === "release" && minimum && minimum.currency !== currency)
    throw new DomainError("PURCHASE_MINIMUM_CURRENCY_MISMATCH", 409);
  if (mode === "release" && freight && freight.currency !== currency)
    throw new DomainError("PURCHASE_FREIGHT_CURRENCY_MISMATCH", 409);

  const asOf = new Date().toISOString().slice(0, 10);
  const sourceQuantities = new Map<string, number>();
  for (const { sourceId, quantity } of lines) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0)
      throw new DomainError("PURCHASE_QUANTITY_INVALID", 422);
    const combined = quantity + (sourceQuantities.get(sourceId) ?? 0);
    if (!purchaseQuantity.safeParse(String(combined)).success)
      throw new DomainError("PURCHASE_QUANTITY_INVALID", 422);
    sourceQuantities.set(sourceId, combined);
  }
  // The supplier receives the combined order volume for its SKU. Each Sales line
  // still keeps its original quantity and allocates its share at that unit net.
  const quotedBySource = new Map(
    await Promise.all(
      [...sourceQuantities].map(async ([sourceId, quantity]) => {
        const source = sources.get(sourceId)!;
        const [base] = await purchasingPriceUnits(tx, actor, source.articleId);
        const { unitCode, baseUnitCode, numerator, denominator } = base!;
        const { price } = await effectivePrice(
          tx,
          actor,
          supplierId,
          source.id,
          {
            currency,
            unitCode,
            asOf,
            quantity: String(quantity),
          },
        );
        if (!price) throw new DomainError("SOURCE_PRICE_CHANGED", 409);
        if (
          price.baseUnitCode !== baseUnitCode ||
          price.numerator !== numerator ||
          price.denominator !== denominator
        ) {
          throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
        }
        return [
          sourceId,
          {
            sourceVersion: source.version,
            supplierSku: source.supplierSku,
            unitCode,
            price,
          },
        ] as const;
      }),
    ),
  );
  const issuedLines = lines.map(
    ({ lineId, articleId, quantity, sourceId }) => ({
      lineId,
      articleId,
      quantity,
      sourceId,
      ...quotedBySource.get(sourceId)!,
    }),
  );
  const goodsNetMicros = sumPurchaseGoodsNet(
    issuedLines.map(({ price, quantity }) => ({ net: price.net, quantity })),
  );
  const review = reviewPurchaseOrderCharges(
    supplier,
    currency,
    goodsNetMicros,
    supplier.dropshipFeeNetMicros ?? 0n,
  );
  const quote = {
    supplierId,
    supplierName,
    supplierVersion: supplier.version,
    currency,
    asOf,
    amounts: { ...review.amounts, fee },
    lines: issuedLines,
  };
  return { quote, review: { ...review, fee, previewToken: hash(quote) } };
}

export async function previewDirectPurchase(
  tx: DbTx,
  scope: Scope,
  input: DirectPurchaseInput,
): Promise<DirectPurchaseReleasePreview> {
  const { review } = await evaluateDirectPurchase(tx, scope, input, "preview");
  return review;
}

export async function quoteDirectPurchase(
  tx: DbTx,
  scope: Scope,
  input: DirectPurchaseInput,
): Promise<DirectPurchaseQuote> {
  const { quote, review } = await evaluateDirectPurchase(
    tx,
    scope,
    input,
    "release",
  );
  requirePurchaseOrderCharges(review, input.expectedSupplierVersion);
  if (
    (review.amounts.minimumOrder ||
      review.amounts.freight ||
      input.expectedPreviewToken !== undefined) &&
    input.expectedPreviewToken !== review.previewToken
  )
    throw new DomainError("PURCHASE_MINIMUM_PREVIEW_CHANGED", 409);
  return quote;
}

/** A trusted fulfillment caller already authorized dispatch. Keep issued prices fixed. */
export async function recheckDirectPurchase(
  tx: DbTx,
  scope: Scope,
  { supplierId, lines }: Pick<DirectPurchaseQuote, "supplierId" | "lines">,
  country: string,
): Promise<void> {
  await assertModuleEnabled(tx, scope, "purchasing");
  if (!lines.length) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  await approvedSources(tx, scope, supplierId, country, lines);
}
