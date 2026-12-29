import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { workspaceAccess } from "./workspace-lists.ts";
import { commerceTenant } from "./contract.ts";

export type NativeLifecycleKind = "order" | "shipment" | "return" | "invoice";

async function orderIds(tx: DbTx, scope: Scope, kind: NativeLifecycleKind, ref: string): Promise<string[]> {
  const tenant = commerceTenant(scope);
  if (kind === "order") return [ref];
  let deliveryId: string | null | undefined;
  if (kind === "invoice") {
    const invoice = await tx.financeIssuedInvoice.findFirst({
      where: { ...tenant, invoiceId: ref }, select: { deliveryId: true },
    });
    deliveryId = invoice?.deliveryId;
  } else {
    const origin = kind === "return" ? await tx.financeReturnCase.findFirst({
      where: { ...tenant, id: ref }, select: { originShipmentId: true },
    }) : null;
    const shipmentId = kind === "shipment" ? ref : origin?.originShipmentId;
    if (!shipmentId) return [];
    const shipment = await tx.financeShipment.findFirst({
      where: { ...tenant, id: shipmentId, originShipmentId: null }, select: { deliveryId: true },
    });
    deliveryId = shipment?.deliveryId;
  }
  if (!deliveryId) return [];
  const sources = await tx.salesDeliverySource.findMany({ where: { ...tenant, deliveryId }, select: { orderId: true } });
  if (sources.length) return sources.map(row => row.orderId);
  const delivery = await tx.financeDelivery.findFirst({ where: { ...tenant, id: deliveryId }, select: { orderId: true } });
  return delivery?.orderId ? [delivery.orderId] : [];
}

export async function nativeLifecycleContext(tx: DbTx, scope: Scope, kind: NativeLifecycleKind, ref: string) {
  const tenant = commerceTenant(scope);
  const ids = await orderIds(tx, scope, kind, ref);
  const allowed = await workspaceAccess(tx, scope);
  if (!ids.length) return { items: [] };
  const imports = await tx.commerceOrderImport.findMany({
    where: { ...tenant, orderId: { in: ids } }, select: { id: true, channelId: true, externalOrderNumber: true, currentReceiptId: true }, take: 100,
  });
  const channels = await tx.commerceChannel.findMany({
    where: { ...tenant, id: { in: imports.map(row => row.channelId) } }, select: { id: true, name: true },
  });
  const names = new Map(channels.map(row => [row.id, row.name]));
  const receipts = kind === "order" || allowed("sales.read") ? await tx.commerceInboxReceipt.findMany({
    where: { ...tenant, id: { in: imports.map(row => row.currentReceiptId) } },
    select: { id: true, state: true },
  }) : [];
  const states = new Map(receipts.map(row => [row.id, row.state]));
  return { items: imports.flatMap(row => {
    const channelName = names.get(row.channelId);
    return channelName ? [{
      id: row.id, channelId: row.channelId, externalOrderNumber: row.externalOrderNumber, channelName,
      importStatus: states.get(row.currentReceiptId) ?? null,
      receiptId: states.has(row.currentReceiptId) ? row.currentReceiptId : null,
    }] : [];
  }) };
}

export async function nativeCommerceOrderRecords(tx: DbTx, scope: Scope, orderRef: string) {
  const tenant = commerceTenant(scope);
  const allowed = await workspaceAccess(tx, scope);
  const source = await tx.commerceOrderImport.findFirst({
    where: { ...tenant, id: orderRef }, select: { orderId: true },
  });
  const orderId = source?.orderId;
  const items: { kind: "shipment" | "return" | "invoice"; id: string; label: string }[] = [];
  if (!orderId || !allowed("logistics.read") && !allowed("finance.read")) return { items };
  const links = await tx.salesDeliverySource.findMany({ where: { ...tenant, orderId }, select: { deliveryId: true } });
  const deliveries = await tx.financeDelivery.findMany({
    where: { ...tenant, OR: [{ orderId }, { id: { in: links.map(row => row.deliveryId) } }] }, select: { id: true },
  });
  const deliveryIds = deliveries.map(row => row.id);
  const shared = await tx.salesDeliverySource.findMany({
    where: { ...tenant, deliveryId: { in: deliveryIds }, orderId: { not: orderId } },
    select: { deliveryId: true },
  });
  const sharedIds = new Set(shared.map(row => row.deliveryId));
  const owned = deliveryIds.filter(id => !sharedIds.has(id));
  if (allowed("logistics.read")) {
    const shipments = await tx.financeShipment.findMany({
      where: { ...tenant, deliveryId: { in: owned }, originShipmentId: null },
      select: { id: true, carrier: true, trackingNumber: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 50,
    });
    items.push(...shipments.map(row => ({ kind: "shipment" as const, id: row.id, label: row.trackingNumber ?? row.carrier })));
    const returns = await tx.financeReturnCase.findMany({
      where: { ...tenant, originShipmentId: { in: shipments.map(row => row.id) } },
      select: { id: true, state: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 50,
    });
    items.push(...returns.map(row => ({ kind: "return" as const, id: row.id, label: row.id.slice(0, 8) })));
  }
  if (allowed("finance.read")) {
    const invoices = await tx.financeIssuedInvoice.findMany({
      where: { ...tenant, deliveryId: { in: owned }, invoiceId: { not: null } },
      select: { invoiceId: true, number: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 50,
    });
    items.push(...invoices.flatMap(row => row.invoiceId ? [{ kind: "invoice" as const, id: row.invoiceId, label: row.number }] : []));
  }
  return { items };
}
