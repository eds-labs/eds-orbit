export { previewDraftShippingTax } from "./shipping-tax-preview.ts";
/** Public sales contracts. Commercial reads are project scoped; portal adapters additionally require exact object grants. */
export {
  releaseIssuer,
  createOffer,
  acceptOffer,
  createOrder,
  orderView,
  reserve,
  deliver,
  cancelRemainder,
  issueDelivery,
  issuedView,
  salesOverview,
  offerSnapshot,
  ids,
  json,
  day,
  currency,
} from "./service.ts";
export {
  assertDirectOrderPartnerMayCommit,
  claimDirectOrder,
  completeDirectOrder,
  readDirectOrderRequest,
  releaseDirectOrder,
} from "./direct-fulfillment.ts";
export { READ as SALES_READ, WRITE as SALES_WRITE } from "./permissions.ts";
export { readInventoryPlanningSales } from "./inventory-planning.ts";
export {
  assertCustomerReplacementSalesWrite,
  canApproveCustomerReplacement,
  createCustomerReplacement,
  prepareCustomerReplacement,
  readCustomerReplacementOrder,
  readCustomerReplacementOrderReferences,
} from "./customer-replacements.ts";
export {
  canCombineCustomerReplacement,
  readCustomerReplacementFinancialState,
} from "./invoice-corrections.ts";


import { z } from "zod";
import { setSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { companyReference } from "../crm/contract.ts";
import {
  salesCurrencies,
  salesLineMoneyInput,
  salesLineTotalsView,
} from "../../../../../packages/schemas/src/sales-line.ts";
import { salesLineTotals } from "./line-amounts.ts";
import {
  fulfilmentPositions,
  shipmentLineQuantity,
  storedSetSnapshot,
} from "./set-fulfilment.ts";
import { salesOrderDraftAddress } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { wholeSalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import {
  orderSource,
  readOrderSource,
  regulatoryItemsByPosition,
} from "./operations-context.ts";
export { fulfilmentPositions, shipmentLineQuantity } from "./set-fulfilment.ts";

/** Logistics has already stored physical quantity for stock and whole sets for bundles. */
export function shipmentStockMovements(
  line: Parameters<typeof fulfilmentPositions>[0],
  quantity: number,
) {
  return fulfilmentPositions({ ...line, unitSnapshot: null }, quantity);
}
export { regulatoryItems, saleDestination } from "./operations-context.ts";
export { readDeliveryPositionBindings } from "./delivery-sources.ts";
async function readReference(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "sales"), READ);
}
const storedRecipient = z.object({
  recipient: z.object({
    name: z.string(),
    country: z.string(),
    address: z.string(),
  }),
  documentAddresses: salesDocumentAddresses.optional(),
  address: salesOrderDraftAddress.optional(),
});

function consolidatedRecipient(snapshot: unknown) {
  const {
    address: native,
    documentAddresses,
    recipient,
  } = storedRecipient.parse(snapshot);
  const shipping = documentAddresses?.shipping;
  const address = shipping ?? native;
  return {
    name: shipping?.name ?? recipient.name,
    country: address?.countryCode ?? recipient.country,
    ...(address
      ? {
          street: [
            [address.street, address.houseNumber].filter(Boolean).join(" "),
            address.extra,
          ]
            .filter(Boolean)
            .join("\n"),
          postalCode: address.postalCode,
          city: address.city,
        }
      : { rawAddress: recipient.address }),
  };
}

function bundlePick(
  row: Parameters<typeof storedSetSnapshot>[0],
  quantity: number,
) {
  const snapshot = storedSetSnapshot(row);
  return snapshot
    ? {
        lineId: row.id,
        quantity,
        version: snapshot.version,
        location: snapshot.location,
        components: snapshot.components.map(
          ({ sku, name, baseUnitCode, quantityPerSet }) => ({
            sku,
            name,
            baseUnitCode,
            quantity: quantityPerSet * quantity,
          }),
        ),
      }
    : null;
}

async function physicalPositions(
  tx: DbTx,
  s: Scope,
  deliveries: { id: string; orderId: string; lines: unknown }[],
  sourceGroups?: Awaited<ReturnType<typeof readDeliverySourceGroups>>,
) {
  const sources =
    sourceGroups ?? (await readDeliverySourceGroups(tx, s, deliveries));
  const positions = deliveries.map((delivery) =>
    recordedDeliveryPositions.parse(delivery.lines),
  );
  const lineIds = [...new Set(positions.flat().map(({ lineId }) => lineId))];
  const rows = lineIds.length
    ? await tx.financeSaleLine.findMany({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          id: { in: lineIds },
          OR: [{ itemId: { not: null } }, { setVersionId: { not: null } }],
        },
        select: {
          id: true,
          orderId: true,
          itemId: true,
          setSnapshot: true,
          unitSnapshot: true,
        },
      })
    : [];
  const physicalByLine = new Map(rows.map((row) => [row.id, row]));
  return positions.map((lines, index) => {
    const shippable = [];
    const setPicking = [];
    const delivery = deliveries[index]!;
    for (const position of lines) {
      const { lineId, quantity } = position;
      const orderId = deliveryPositionOrderId(
        position,
        delivery,
        sources.get(delivery.id),
      );
      const row = physicalByLine.get(lineId);
      if (!row || row.orderId !== orderId) continue;
      const physical = shipmentLineQuantity(row, quantity);
      shippable.push({ lineId: row.id, quantity: physical });
      const pick = bundlePick(row, physical);
      if (pick) setPicking.push(pick);
    }
    return { shippable, setPicking };
  });
}

export async function fulfilmentReference(tx: DbTx, s: Scope, id: string) {
  await readReference(tx, s);
  const delivery = await tx.financeDelivery.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
  });
  const order =
    delivery &&
    (await tx.financeSaleOrder.findFirst({
      where: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        id: delivery.orderId,
      },
    }));
  if (!delivery || !order) throw new DomainError("NOT_FOUND", 404);
  if (delivery.directFulfillment)
    throw new DomainError("DELIVERY_DIRECT_FULFILLMENT", 409);
  const source = await orderSource(
    tx,
    s,
    order,
    delivery.orderRevision ?? null,
  );
  const sources = await readDeliverySourceGroups(tx, s, [delivery]);
  const [physical] = await physicalPositions(tx, s, [delivery], sources);
  const knownRecipient = storedRecipient.safeParse(source.snapshot);
  return {
    delivery,
    order,
    companyId: source.companyId,
    defaultRecipient: knownRecipient.success
      ? consolidatedRecipient(knownRecipient.data)
      : null,
    recipient: sources.has(delivery.id) || order.noChargeReplacement
      ? consolidatedRecipient(source.snapshot)
      : null,
    ...physical!,
  };
}
async function committedShipmentLines(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...tenant, id: deliveryId },
    select: {
      id: true,
      orderId: true,
      orderRevision: true,
      lines: true,
      destination: true,
    },
  });
  if (!delivery) throw new DomainError("NOT_FOUND", 404);
  const sources = (await readDeliverySourceGroups(tx, s, [delivery])).get(
    delivery.id,
  );
  const known = new Map(
    recordedDeliveryPositions.parse(delivery.lines).flatMap((position) => {
      const orderId = deliveryPositionOrderId(position, delivery, sources);
      return orderId
        ? [[position.lineId, { orderId, quantity: position.quantity }] as const]
        : [];
    }),
  );
  const lines = await tx.financeSaleLine.findMany({
    where: {
      ...tenant,
      id: { in: positions.map((row) => row.lineId) },
    },
    select: {
      id: true,
      orderId: true,
      sourceDraftLineId: true,
      description: true,
      articleId: true,
      itemId: true,
      setSnapshot: true,
      setVersionId: true,
      unitSnapshot: true,
    },
  });
  const byLine = new Map(lines.map((line) => [line.id, line]));
  const selected = positions.map(({ lineId, quantity }) => {
    const id = lineId.toLowerCase();
    const line = byLine.get(id);
    const delivered = known.get(id);
    if (
      !line ||
      !delivered ||
      line.orderId !== delivered.orderId ||
      (!line.itemId && !line.setSnapshot) ||
      quantity > shipmentLineQuantity(line, delivered.quantity)
    )
      throw new DomainError("SHIPMENT_LINE_NOT_PHYSICAL", 409);
    return { line, quantity };
  });
  return { delivery, sources, selected };
}

/** Return logistics needs only the physical allocation of exact committed positions. */
export async function committedShipmentStockComponents(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  const { selected } = await committedShipmentLines(tx, s, deliveryId, positions);
  return new Map(
    selected.map(({ line }) => {
      const byItem = new Map<string, number>();
      for (const { itemId, quantity } of shipmentStockMovements(line, 1))
        byItem.set(itemId, (byItem.get(itemId) ?? 0) + quantity);
      return [
        line.id,
        [...byItem].map(([itemId, quantityPerUnit]) => ({ itemId, quantityPerUnit })),
      ];
    }),
  );
}

/** An authorized Logistics action needs item identity, not access to Sales records. */
export async function shipmentRegulatoryItems(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  return shipmentRegulatoryEvidence(tx, s, await committedShipmentLines(tx, s, deliveryId, positions));
}

async function shipmentRegulatoryEvidence(
  tx: DbTx,
  s: Scope,
  { delivery, sources, selected }: Awaited<ReturnType<typeof committedShipmentLines>>,
) {
  const source = sources?.length
    ? await readOrderSource(
        tx,
        s,
        delivery.orderId,
        delivery.orderRevision ?? null,
      )
    : null;
  const byPosition = await regulatoryItemsByPosition(tx, s, selected, "base");
  const items = byPosition.flat();
  const lineArticles = byPosition.map((articles, index) => {
    const { line } = selected[index]!;
    const set = storedSetSnapshot(line);
    return {
      lineId: line.id,
      description: line.description,
      unitCode: articles[0]?.unit ?? null,
      articleIds: [...new Set(articles.map(({ articleId }) => articleId))],
      physicalArticleIds: [...new Set((set ? articles.slice(1) : articles).map(({ articleId }) => articleId))],
    };
  });
  const sets = new Map(
    selected.flatMap(({ line }) => {
      const set = storedSetSnapshot(line);
      return set ? [[set.versionId, set.articleId] as const] : [];
    }),
  );
  return {
    items,
    lineArticles,
    physicalItems: items.filter(
      ({ articleId, setVersionId }) =>
        !setVersionId || sets.get(setVersionId) !== articleId,
    ),
    hasUnidentifiedItems:
      selected.filter(({ line }) => !storedSetSnapshot(line)).length !==
      items.filter(({ setVersionId }) => !setVersionId).length,
    destination: delivery.destination,
    recipient: source ? consolidatedRecipient(source.snapshot) : null,
  };
}

const tariffOrder = z.object({
  currency: salesCurrencies,
  amounts: z.unknown().optional(),
  lines: z.array(z.object(salesLineMoneyInput.shape)).min(1).max(100).optional(),
});

function frozenTariffOrderValue(raw: unknown) {
  const parsed = tariffOrder.safeParse(raw);
  if (!parsed.success) return null;
  const { currency, amounts, lines } = parsed.data;
  if (amounts !== undefined) {
    const frozen = salesLineTotalsView.safeParse(amounts);
    if (!frozen.success || frozen.data.currency !== currency) return null;
    const { net, gross } = frozen.data.totals;
    return { net, gross, currency };
  }
  if (!lines) return null;
  try {
    const { net, gross } = salesLineTotals({ currency, lines }).totals;
    return { net, gross, currency };
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}

export async function readAgreedOrderFreight(tx: DbTx, scope: Scope, orderId: string) {
  await readReference(tx, scope);
  const target = await tx.financeSaleOrder.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id: orderId },
    select: { id: true, offerId: true, releaseSnapshot: true, releaseCompanyId: true, releaseVersion: true },
  });
  if (!target || (!target.offerId && !target.releaseSnapshot)) return null;
  const { snapshot } = await readOrderSource(tx, scope, orderId);
  const parsed = tariffOrder.safeParse(snapshot);
  const frozen = salesLineTotalsView.safeParse(parsed.data?.amounts).data;
  if (!frozen?.shipping || frozen.currency !== parsed.data?.currency) return null;
  return { orderId, currency: frozen.currency,
    net: frozen.shipping.net, tax: frozen.shipping.tax, gross: frozen.shipping.gross };
}

export async function shippingCustomerGroupExists(tx: DbTx, scope: Scope, id: string) {
  await readReference(tx, scope);
  return Boolean(await tx.salesCustomerGroup.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id, active: true },
    select: { id: true },
  }));
}

async function requestedTariffCustomerGroups(tx: DbTx, scope: Scope, companyId: string) {
  if (!(await moduleActive(tx, scope, "crm"))) return null;
  try {
    moduleScope(scope, "crm");
    const { counterpartyId } = await companyReference(tx, scope, companyId);
    if (!counterpartyId) return null;
    const where = { workspaceId: scope.workspaceId, projectId: scope.projectId, active: true };
    const customer = await tx.salesCustomerProfile.findFirst({
      where: { ...where, partnerId: counterpartyId },
      select: { groupId: true },
    });
    if (!customer) return null;
    if (!customer.groupId) return [];
    const group = await tx.salesCustomerGroup.findFirst({ where: { ...where, id: customer.groupId }, select: { id: true } });
    return group ? [group.id] : null;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status)) return null;
    throw error;
  }
}

/** Only exact committed parcel positions can identify an order's Commerce source. */
export async function shipmentChannelSource(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  await readReference(tx, scope);
  const { delivery, sources, selected } = await committedShipmentLines(tx, scope, deliveryId, positions);
  const orderIds = [...new Set(selected.map(({ line }) => line.orderId))];
  const orderId = orderIds.length === 1 ? orderIds[0] : undefined;
  const revision = sources?.find((source) => source.orderId === orderId)?.orderRevision ??
    (delivery.orderId === orderId ? delivery.orderRevision : null);
  const source = orderId ? await readOrderSource(tx, scope, orderId, revision ?? null) : null;
  return {
    orderIds,
    orderRevision: source?.orderRevision ?? null,
    methodId: source?.deliveryDetails?.shippingMethod?.id ?? null,
    draftLineIds: selected.map(({ line }) => line.sourceDraftLineId),
  };
}

/** Commercial tariff facts belong to the exact committed order revision. */
export async function shipmentTariffSource(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  await readReference(tx, scope);
  const committed = await committedShipmentLines(tx, scope, deliveryId, positions);
  const regulation = await shipmentRegulatoryEvidence(tx, scope, committed);
  const orderIds = [...new Set(committed.selected.map(({ line }) => line.orderId))];
  if (orderIds.length !== 1) {
    return { ...regulation, orderId: null, orderRevision: null, orderValue: null, customerGroupIds: null };
  }
  const orderId = orderIds[0]!;
  const revision = committed.sources?.find((source) => source.orderId === orderId)?.orderRevision ??
    (committed.delivery.orderId === orderId ? committed.delivery.orderRevision : null);
  const source = await readOrderSource(tx, scope, orderId, revision ?? null);
  return {
    ...regulation,
    orderId,
    orderRevision: source.orderRevision,
    orderValue: frozenTariffOrderValue(source.snapshot),
    customerGroupIds: await requestedTariffCustomerGroups(tx, scope, source.companyId),
  };
}

export async function saleLineReference(tx: DbTx, s: Scope, id: string) {
  await readReference(tx, s);
  const line = await tx.financeSaleLine.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!line) throw new DomainError("NOT_FOUND", 404);
  return line;
}

/** Optional document labels for another owner's already verified positions. */
export async function saleLineReferences(
  tx: DbTx,
  s: Scope,
  ids: readonly string[],
) {
  await readReference(tx, s);
  return tx.financeSaleLine.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: [...new Set(ids)] },
    },
    select: {
      id: true,
      description: true,
      itemId: true,
      unitSnapshot: true,
    },
  });
}

export async function orderProductReference(tx: DbTx, s: Scope, id: string) {
  const line = await saleLineReference(tx, s, id);
  const articleId =
    line.articleId ??
    (line.itemId
      ? ((
          await tx.financeStockItem.findFirst({
            where: {
              workspaceId: s.workspaceId,
              projectId: s.projectId,
              id: line.itemId,
            },
            select: { articleId: true },
          })
        )?.articleId ?? null)
      : null);
  const snapshot = setSnapshot.safeParse(line.setSnapshot);
  const set =
    snapshot.success &&
    snapshot.data.articleId === articleId &&
    snapshot.data.versionId === line.setVersionId
      ? {
          versionId: snapshot.data.versionId,
          version: snapshot.data.version,
          componentIds: snapshot.data.components.map(
            ({ articleId: componentId }) => componentId,
          ),
        }
      : null;
  return { articleId, set };
}
export async function listFulfilments(tx: DbTx, s: Scope) {
  await readReference(tx, s);
  const deliveries = await tx.financeDelivery.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      directFulfillment: false,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const shippable = await physicalPositions(tx, s, deliveries);
  return deliveries.flatMap((delivery, index) => {
    const { shippable: lines, setPicking } = shippable[index]!;
    return lines.length
      ? [{ ...delivery, lines, ...(setPicking.length ? { setPicking } : {}) }]
      : [];
  });
}
export async function listReservedBundlePicks(tx: DbTx, s: Scope) {
  await readReference(tx, s);
  const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
  const lines = await tx.financeSaleLine.findMany({
    where: { ...scope, setVersionId: { not: null }, reserved: { gt: 0 } },
    select: {
      id: true,
      orderId: true,
      description: true,
      articleName: true,
      itemId: true,
      setSnapshot: true,
      reserved: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 200,
  });
  const orders = await tx.financeSaleOrder.findMany({
    where: { ...scope, id: { in: lines.map((row) => row.orderId) } },
    select: { id: true, externalKey: true },
  });
  const orderKeys = new Map(
    orders.map((order) => [order.id, order.externalKey]),
  );
  return lines.flatMap((line) => {
    const reserved = wholeSalesQuantity(line.reserved);
    const pick = reserved === null ? null : bundlePick(line, reserved);
    const orderKey = orderKeys.get(line.orderId);
    return pick && orderKey
      ? [{ ...pick, orderKey, name: line.articleName ?? line.description }]
      : [];
  });
}
export { handoffIssuedInvoice } from "./service.ts";

export {
  createCustomer,
  createCustomerGroup,
  customerCreate,
  updateCustomer,
  updateCustomerGroup,
} from "./customer-master.ts";

export { PRICING_READ, PRICING_WRITE } from "./permissions.ts";
export { salesPriceChangeAdapter } from "./price-change-adapter.ts";
export { priceChangeId } from "./price-change-csv.ts";
export { currentRule } from "./pricing-store.ts";

export { autoReleaseImportedCommerceOrder, submitImportedCommerceOrderReview } from "./commerce-order-import.ts";

export {
  captureCommercePrice, catalogueTax, priceArticleIdentity, priceDay, priceSegment, quoteReleasedPrice,
  type CommercePriceSnapshot, type CommercePriceSource,
} from "./commerce-price-release.ts";
export { listAt as commerceSalesPriceListAt } from "./pricing-store.ts";
export { PRICING_APPROVE } from "./permissions.ts";
export { SALES_COMMERCE_PRICE_CHANGED } from "./commerce-pricing-events.ts";

export { createOrderDraft, patchOrderDraft } from "./order-drafts.ts";
export { saveCommerceIntakeReview } from "./order-review-processing.ts";
export { salesLineAmounts } from "./line-amounts.ts";

export { approveOrderRevision, previewOrderRevision } from "./order-revisions.ts";
export { cancelCommerceDraft } from "./order-drafts.ts";
export { automaticDocumentTaxContext, resolveDocumentTaxes } from "./document-tax.ts";
export { resolveOrderShippingCharge } from "./order-shipping-charge.ts";
export { displaySalesShippingCharge } from "./line-amounts.ts";
export { releasedOrderSnapshot } from "./release-order.ts";
export { SETTINGS as SALES_SETTINGS } from "./permissions.ts";
export { bookDispatchDelivery, previewDispatchDelivery, readDispatchDeliveryAssistant } from "./delivery-assistant.ts";
export { activeOrderPickLock, assertPickStockRetained } from "./pick-lock.ts";
