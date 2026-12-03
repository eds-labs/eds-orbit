import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchaseQuantity,
  type SourcePrice,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
import {
  partnerIdentityProjection,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import {
  purchasingPriceUnits,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { effectiveDropshippingCountries } from "./dropshipping-policy.ts";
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
  lines: readonly DirectPurchaseLine[];
};

export type DirectPurchaseQuote = {
  supplierId: string;
  supplierName: string;
  supplierVersion: number;
  currency: string;
  asOf: string;
  lines: (DirectPurchaseLine & {
    sourceVersion: number;
    supplierSku: string;
    unitCode: string;
    price: SourcePrice;
  })[];
};

type CandidateLine = Omit<DirectPurchaseLine, "sourceId">;
type CandidateSource = { sourceId: string; supplierSku: string };
type CandidateSupplier = {
  supplierId: string;
  supplierName: string;
  lines: { lineId: string; sources: CandidateSource[] }[];
};

const supplierPageSize = 25;

/** Page suppliers eligible for every selected line without disclosing prices. */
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
): Promise<{
  suppliers: CandidateSupplier[];
  nextAfterSupplierId: string | null;
}> {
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
    {
      supplierId: string;
      supplierName: string;
      sources: (CandidateSource & { articleId: string })[];
    }[]
  >`
    SELECT supplier.id AS "supplierId", partner.name AS "supplierName",
      jsonb_agg(jsonb_build_object(
        'sourceId', source.id,
        'articleId', source."articleId",
        'supplierSku', source."supplierSku"
      ) ORDER BY source.id) AS sources
    FROM "PurchasingSupplierSource" source
    JOIN "PurchasingSupplier" supplier
      ON (supplier."workspaceId", supplier."projectId", supplier.id)
      = (source."workspaceId", source."projectId", source."supplierId")
    JOIN (${partnerIdentityProjection(actor)}) partner ON partner.id = supplier."partnerId"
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

  const suppliers = rows
    .slice(0, supplierPageSize)
    .map(({ supplierId, supplierName, sources }) => {
      const byArticle = new Map<string, CandidateSource[]>();
      for (const { articleId, sourceId, supplierSku } of sources) {
        const choices = byArticle.get(articleId) ?? [];
        choices.push({ sourceId, supplierSku });
        byArticle.set(articleId, choices);
      }
      return {
        supplierId,
        supplierName,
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
        version: true,
        active: true,
        dropshipEnabled: true,
        dropshipCountries: true,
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

/** Resolve purchase terms from the current catalog in the issue transaction. */
export async function quoteDirectPurchase(
  tx: DbTx,
  scope: Scope,
  { country, supplierId, currency, lines }: DirectPurchaseInput,
): Promise<DirectPurchaseQuote> {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_ISSUE);
  if (!lines.length) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  const { supplier, sources } = await approvedSources(
    tx,
    actor,
    supplierId,
    country,
    lines,
  );
  const { name: supplierName } = await requirePartnerIdentity(
    tx,
    actor,
    supplier.partnerId,
  );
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
  return {
    supplierId,
    supplierName,
    supplierVersion: supplier.version,
    currency,
    asOf,
    lines: lines.map(({ lineId, articleId, quantity, sourceId }) => ({
      lineId,
      articleId,
      quantity,
      sourceId,
      ...quotedBySource.get(sourceId)!,
    })),
  };
}

/** A trusted fulfillment caller already authorized dispatch. Keep issued prices fixed. */
export async function recheckDirectPurchase(
  tx: DbTx,
  scope: Scope,
  { supplierId, lines }: DirectPurchaseQuote,
  country: string,
): Promise<void> {
  await assertModuleEnabled(tx, scope, "purchasing");
  if (!lines.length) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  await approvedSources(tx, scope, supplierId, country, lines);
}
