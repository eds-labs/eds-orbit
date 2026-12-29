import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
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
  if (!ids.length) return { items: [] };
  const imports = await tx.commerceOrderImport.findMany({
    where: { ...tenant, orderId: { in: ids } }, select: { id: true, channelId: true, externalOrderNumber: true }, take: 100,
  });
  const channels = await tx.commerceChannel.findMany({
    where: { ...tenant, id: { in: imports.map(row => row.channelId) } }, select: { id: true, name: true },
  });
  const names = new Map(channels.map(row => [row.id, row.name]));
  return { items: imports.flatMap(row => {
    const channelName = names.get(row.channelId);
    return channelName ? [{ ...row, channelName }] : [];
  }) };
}
