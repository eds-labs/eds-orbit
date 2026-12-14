import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesImmediateSaleInput,
  salesImmediateSaleView,
} from "../../../../../packages/schemas/src/sales-immediate-sale.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { bookDelivery, previewDelivery } from "./delivery-assistant.ts";
import { requireModule } from "./gate.ts";
import { createImmediateSaleInvoiceDraft } from "./invoice-drafts.ts";
import { assertNoOrderAdvanceForAlternateFulfillment } from "./order-advances.ts";
import { previewOrderRelease, releaseOrderDraft } from "./release-order.ts";
import { recordServiceProof } from "./service-proofs.ts";
import { orderView } from "./service.ts";
import { physicalLine } from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function immediateSaleOrder(tx: DbTx, s: Scope, id: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(s), id, immediateSale: true },
    select: { id: true, status: true, version: true },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return order;
}

const saleSelect = {
  id: true,
  orderId: true,
  deliveryId: true,
  soldOn: true,
  requestHash: true,
} as const;

async function bookedView(
  tx: DbTx,
  s: Scope,
  sale: {
    id: string;
    orderId: string;
    deliveryId: string | null;
    soldOn: Date;
  },
) {
  const draft = await tx.salesInvoiceDraft.findFirst({
    where: { ...tenant(s), immediateSaleId: sale.id },
    select: { id: true, status: true, issuedInvoiceId: true },
  });
  if (!draft || draft.status === "discarded")
    throw new DomainError("SALES_IMMEDIATE_SALE_INVOICE_UNAVAILABLE", 409);
  return salesImmediateSaleView.parse({
    orderId: sale.orderId,
    saleId: sale.id,
    status: draft.issuedInvoiceId ? "issued" : "invoicing",
    soldOn: sale.soldOn.toISOString().slice(0, 10),
    deliveryId: sale.deliveryId ?? undefined,
    invoiceDraftId: draft.id,
    issuedInvoiceId: draft.issuedInvoiceId ?? undefined,
  });
}

export async function readImmediateSale(tx: DbTx, s: Scope, orderId: string) {
  await requireModule(tx, s);
  const order = await immediateSaleOrder(tx, s, orderId);
  const sale = await tx.salesImmediateSale.findFirst({
    where: { ...tenant(s), orderId },
    select: saleSelect,
  });
  if (sale) return bookedView(tx, s, sale);
  if (order.status !== "draft")
    throw new DomainError("SALES_IMMEDIATE_SALE_ORDER_UNAVAILABLE", 409);
  return salesImmediateSaleView.parse({ orderId, status: "draft" });
}

// Namespaced child operation IDs keep retry keys separate from manual bookings.
function fulfillmentKey(requestHash: string, child: string) {
  const digest = hash({
    operation: "sales.immediate_sale.fulfillment",
    requestHash,
    child,
  });
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

/** Fulfill one frozen sale and its invoice draft under the existing project transaction. */
export async function bookImmediateSale(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const input = salesImmediateSaleInput.parse(raw);
  const { requestId, soldOn } = input;
  const scope = tenant(s);
  const order = await immediateSaleOrder(tx, s, orderId);
  const requestHash = hash({
    operation: "sales.immediate_sale",
    ...scope,
    actor: s.userId,
    orderId,
    ...input,
  });
  const replay = await tx.salesImmediateSale.findFirst({
    where: { ...scope, requestId },
    select: saleSelect,
  });
  if (replay) {
    if (replay.orderId !== orderId || replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return bookedView(tx, s, replay);
  }
  await assertNoOrderAdvanceForAlternateFulfillment(tx, s, orderId);
  if (order.status !== "draft")
    throw new DomainError("SALES_IMMEDIATE_SALE_ORDER_UNAVAILABLE", 409);
  if (order.version !== input.expectedVersion)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  if (soldOn > new Date().toISOString().slice(0, 10))
    throw new DomainError("SALES_IMMEDIATE_SALE_DATE_IN_FUTURE", 422);

  const saleReleaseLane = { immediateSale: true, soldOn } as const;
  const release = await previewOrderRelease(
    tx,
    s,
    orderId,
    {},
    saleReleaseLane,
  );
  const released = await releaseOrderDraft(
    tx,
    s,
    orderId,
    {
      expectedVersion: input.expectedVersion,
      approvalHash: release.approvalHash,
      confirmed: true,
    },
    saleReleaseLane,
  );
  const stockLines = released.lines.filter(physicalLine);
  const nonstockLines = released.lines.filter((line) => !physicalLine(line));

  let deliveryId: string | null = null;
  if (stockLines.length > 0) {
    const delivery = {
      deliveredOn: soldOn,
      lines: stockLines.map(({ id, quantity }) => ({ lineId: id, quantity })),
    };
    const approval = await previewDelivery(tx, s, orderId, delivery);
    const booked = await bookDelivery(tx, s, orderId, {
      ...delivery,
      externalKey: fulfillmentKey(requestHash, "delivery"),
      approvalHash: approval.approvalHash,
      confirmed: true,
    });
    deliveryId = booked.id;
  }

  for (const { id, quantity } of nonstockLines) {
    await recordServiceProof(tx, s, orderId, {
      requestId: fulfillmentKey(requestHash, id),
      lineId: id,
      quantity,
      performedOn: soldOn,
    });
  }

  const fulfilled = await orderView(tx, s, orderId);
  if (
    fulfilled.status !== "closed" ||
    fulfilled.lines.some(
      (line) => compareSalesQuantities(line.outstanding, 0) !== 0,
    )
  )
    throw new DomainError("SALES_IMMEDIATE_SALE_FULFILLMENT_INCOMPLETE", 409);

  const sale = await tx.salesImmediateSale.create({
    data: {
      ...scope,
      id: randomUUID(),
      orderId,
      requestId,
      requestHash,
      deliveryId,
      soldOn: new Date(soldOn),
    },
    select: saleSelect,
  });
  const draft = await createImmediateSaleInvoiceDraft(tx, s, sale.id);
  await audit(tx, s, "sales.immediate_sale.booked", sale.id, {
    orderId,
    soldOn,
    deliveryId,
    invoiceDraftId: draft.id,
  });
  return bookedView(tx, s, sale);
}
