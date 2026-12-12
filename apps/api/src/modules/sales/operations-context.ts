import type { SalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import type { SetSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { DomainError } from "../../shared.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { languageCode } from "../../../../../packages/schemas/src/project-settings.ts";
import { salesDeliveryDetails } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions.ts";
import {
  fulfilmentPositions,
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
  storedSetSnapshot,
} from "./set-fulfilment.ts";

export const saleDestination = z.strictObject({
  kind: z.enum(["delivery", "pickup", "service"]),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .refine(isErpCountryCode),
});
export type SaleDestination = z.infer<typeof saleDestination>;
const offeredDestination = z.object({
  destination: saleDestination.optional(),
  documentAddresses: salesDocumentAddresses.optional().catch(undefined),
});

export async function orderDestination(
  tx: DbTx,
  s: Scope,
  order: { offerId: string | null; destination: unknown },
): Promise<SaleDestination | null> {
  if (order.destination !== null && order.destination !== undefined)
    return saleDestination.parse(order.destination);
  if (!order.offerId) return null;
  const offer = await tx.financeSaleOffer.findFirst({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: order.offerId,
    },
    select: { snapshot: true },
  });
  if (!offer) throw new DomainError("NOT_FOUND", 404);
  return offeredDestination.parse(offer.snapshot).destination ?? null;
}

const storedOrderContext = offeredDestination.extend({
  recipient: z
    .object({ name: z.string(), address: z.string(), country: z.string() })
    .optional()
    .catch(undefined),
  paymentConditions: selectedPaymentConditions.optional().catch(undefined),
  contentLanguage: languageCode.optional().catch(undefined),
});

type OrderSourceFields = {
  id: string;
  offerId: string | null;
  releaseSnapshot: unknown;
  releaseCompanyId: string | null;
  releaseVersion: number | null;
};

const storedOrderRevision = z.strictObject({
  snapshot: z.record(z.string(), z.unknown()),
  deliveryDetails: salesDeliveryDetails.nullable(),
  lineIds: z
    .array(z.uuid().toLowerCase())
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
});

async function revisedOrderDocument(
  tx: DbTx,
  s: Scope,
  order: OrderSourceFields,
  requestedRevision?: number | null,
) {
  const baseline = order.releaseVersion ?? 1;
  if (requestedRevision === null || requestedRevision === baseline) return null;
  if (requestedRevision !== undefined && requestedRevision < baseline)
    throw new DomainError("ORDER_REVISION_NOT_FOUND", 409);
  const row = await tx.salesOrderRevision.findFirst({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      orderId: order.id,
      revision: requestedRevision ?? { gt: baseline },
    },
    select: { revision: true, document: true, createdAt: true },
    orderBy: { revision: "desc" },
  });
  if (!row) {
    if (requestedRevision !== undefined)
      throw new DomainError("ORDER_REVISION_NOT_FOUND", 409);
    return null;
  }
  const parsed = storedOrderRevision.safeParse(row.document);
  if (!parsed.success)
    throw new DomainError("ORDER_REVISION_DOCUMENT_INVALID", 409);
  return {
    ...parsed.data,
    orderRevision: row.revision,
    revisionCreatedAt: row.createdAt,
  };
}

/**
 * Resolve the immutable commercial source. An omitted revision asks for the
 * current one. Null identifies the original release for an unversioned
 * downstream record that predates the journal.
 */
export async function orderSource(
  tx: DbTx,
  s: Scope,
  order: OrderSourceFields,
  requestedRevision?: number | null,
) {
  const revised = await revisedOrderDocument(tx, s, order, requestedRevision);
  const baseline = {
    orderRevision: order.releaseVersion ?? 1,
    revisionCreatedAt: null,
    lineIds: null,
  };
  if (order.offerId) {
    const offer = await tx.financeSaleOffer.findFirst({
      where: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        id: order.offerId,
      },
      select: {
        id: true,
        externalKey: true,
        revision: true,
        snapshot: true,
        companyId: true,
      },
    });
    if (!offer) throw new DomainError("NOT_FOUND", 404);
    const { companyId, snapshot, ...identity } = offer;
    return {
      companyId,
      offer: identity,
      ...(revised ?? {
        ...baseline,
        snapshot,
        deliveryDetails: await offerDeliveryDetails(tx, s, offer.id),
      }),
    };
  }
  if (order.releaseSnapshot == null || !order.releaseCompanyId)
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);
  if (revised)
    return {
      companyId: order.releaseCompanyId,
      offer: null,
      ...revised,
    };
  const { deliveryDetails } = z
    .object({
      deliveryDetails: salesDeliveryDetails.optional(),
    })
    .parse(order.releaseSnapshot);
  return {
    ...baseline,
    companyId: order.releaseCompanyId,
    snapshot: order.releaseSnapshot,
    offer: null,
    deliveryDetails: deliveryDetails ?? null,
  };
}

export async function readOrderSource(
  tx: DbTx,
  s: Scope,
  id: string,
  requestedRevision?: number | null,
) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: {
      id: true,
      offerId: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      releaseVersion: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return orderSource(tx, s, order, requestedRevision);
}

export async function orderDocumentContext(
  tx: DbTx,
  s: Scope,
  order: OrderSourceFields & { destination: unknown },
) {
  const source = await orderSource(tx, s, order);
  const original = storedOrderContext.parse(source.snapshot);
  return {
    orderRevision: source.orderRevision,
    destination:
      order.destination == null
        ? (original.destination ?? null)
        : saleDestination.parse(order.destination),
    documentAddresses: original.documentAddresses,
    recipient: original.recipient,
    paymentConditions: original.paymentConditions,
    contentLanguage: original.contentLanguage,
    deliveryDetails: source.deliveryDetails,
    ...(source.offer && { offerRevision: source.offer.revision }),
  };
}

type RegulatoryLine = {
  id: string;
  articleId?: string | null;
  itemId?: string | null;
  setVersionId?: string | null;
  setSnapshot: unknown;
  unitSnapshot?: unknown;
};

type RegulatoryItem = {
  articleId: string;
  quantity: string;
  unit?: string;
  setVersionId?: string;
};

function frozenSet(line: RegulatoryLine): SetSnapshot | null {
  const snapshot = storedSetSnapshot({ ...line, itemId: line.itemId ?? null });
  if (
    (line.setVersionId && snapshot?.versionId !== line.setVersionId) ||
    (snapshot && line.articleId?.toLowerCase() !== snapshot.articleId)
  )
    throw new DomainError("SET_OFFER_SNAPSHOT_INVALID", 409);
  return snapshot;
}

/** Preserve every genuine selected quantity and both levels of a committed set. */
export async function regulatoryItems(
  tx: DbTx,
  s: Scope,
  positions: Array<{ line: RegulatoryLine; quantity: SalesQuantity }>,
  stockQuantityUnit: "commercial" | "base" = "commercial",
): Promise<RegulatoryItem[]> {
  const where = { workspaceId: s.workspaceId, projectId: s.projectId };
  const stockIds = [
    ...new Set(
      positions.flatMap(({ line }) =>
        line.itemId ? [line.itemId.toLowerCase()] : [],
      ),
    ),
  ];
  const articleIds = [
    ...new Set(
      positions.flatMap(({ line }) =>
        line.articleId ? [line.articleId.toLowerCase()] : [],
      ),
    ),
  ];
  const [stock, articles] = await Promise.all([
    stockIds.length
      ? tx.financeStockItem.findMany({
          where: { ...where, id: { in: stockIds } },
          select: { id: true, articleId: true, unit: true },
        })
      : [],
    articleIds.length
      ? tx.inventoryArticle.findMany({
          where: { ...where, id: { in: articleIds } },
          select: { id: true, unit: true, baseUnitCode: true },
        })
      : [],
  ]);
  const stockById = new Map(stock.map((row) => [row.id, row]));
  const articlesById = new Map(articles.map((row) => [row.id, row]));
  return positions.flatMap(({ line, quantity }) => {
    const set = frozenSet(line);
    if (line.itemId && !stockById.has(line.itemId.toLowerCase()))
      throw new DomainError("NOT_FOUND", 404);
    const stockItem = line.itemId
      ? stockById.get(line.itemId.toLowerCase())
      : undefined;
    const articleId =
      set?.articleId ?? stockItem?.articleId ?? line.articleId?.toLowerCase();
    if (!articleId) return [];
    const article = articlesById.get(articleId);
    const storedUnit = storedSalesUnitSnapshot(line);
    const unit = stockItem
      ? (storedUnit?.baseUnitCode ?? stockItem.unit)
      : (storedUnit?.unitCode ?? article?.baseUnitCode ?? article?.unit);
    const regulatoryQuantity =
      stockItem && stockQuantityUnit === "commercial"
        ? shipmentLineQuantity({ ...line, itemId: stockItem.id }, quantity)
        : quantity;
    const parent: RegulatoryItem = {
      articleId,
      quantity: String(regulatoryQuantity),
      ...(unit ? { unit } : {}),
      ...(set ? { setVersionId: set.versionId } : {}),
    };
    if (!set) return [parent];
    // Reuse the stock fulfilment arithmetic and maximum representable quantity.
    const committed = new Map(
      fulfilmentPositions({ ...line, itemId: null }, quantity).map(
        (position) => [position.itemId, position.quantity],
      ),
    );
    return [
      parent,
      ...set.components.map((component) => ({
        articleId: component.articleId,
        quantity: String(committed.get(component.itemId)!),
        unit: component.baseUnitCode,
        setVersionId: set.versionId,
      })),
    ];
  });
}
