import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ReservationFacts } from "../../../../../packages/schemas/src/sales-reservation-lifecycle.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { reservationInvoicePayment } from "../finance/contract.ts";
import { companyReference } from "../crm/contract.ts";
import { deliveriesLinkedToOrders } from "./delivery-sources.ts";
import { orderDocumentContext, orderSource } from "./operations-context.ts";
import { reservationAdvanceState } from "./order-advances.ts";
import { reservationScope } from "./reservation-policy.ts";

export function reservationOrder(tx: DbTx, scope: Scope, id: string) {
  return tx.financeSaleOrder.findFirst({ where: { ...reservationScope(scope), id } });
}
type Order = NonNullable<Awaited<ReturnType<typeof reservationOrder>>>;

export async function reservationAuthority(tx: DbTx, scope: Scope, order: Order) {
  const keys = reservationScope(scope);
  const [imported, handoff] = await Promise.all([
    tx.commerceOrderImport.findFirst({
      where: { ...keys, orderId: order.id }, select: { inventoryAuthority: true },
    }),
    tx.inventoryChannelHandoff.findFirst({
      where: { ...keys, orderId: order.id }, select: { receiptId: true },
    }),
  ]);
  if (handoff || imported?.inventoryAuthority === "channel_claim") return "external" as const;
  if (imported) return "commerce" as const;
  if (order.releaseSnapshot && typeof order.releaseSnapshot === "object" &&
    "commerceImport" in order.releaseSnapshot) return "external" as const;
  return "native" as const;
}

async function orderPayment(tx: DbTx, scope: Scope, orderId: string) {
  const keys = reservationScope(scope);
  const [advance, links, deliveries] = await Promise.all([
    reservationAdvanceState(tx, scope, orderId),
    tx.salesInvoiceAllocation.findMany({
      where: { ...keys, orderId }, select: { invoiceId: true }, distinct: ["invoiceId"], take: 101,
    }),
    deliveriesLinkedToOrders(tx, scope, [orderId]),
  ]);
  if (advance !== "unpaid") return advance;
  if (links.length > 100) return "unknown";
  const issued = await tx.financeIssuedInvoice.findMany({
    where: { ...keys, OR: [
      { id: { in: links.map(({ invoiceId }) => invoiceId) } },
      { deliveryId: { in: (await tx.financeDelivery.findMany({
        where: deliveries, select: { id: true },
      })).map(({ id }) => id) } },
    ] },
    select: { invoiceId: true }, take: 101,
  });
  const invoiceIds = issued.flatMap(({ invoiceId }) => invoiceId ? [invoiceId] : []);
  if (issued.length > 100 || invoiceIds.length !== issued.length ||
    (invoiceIds.length > 0 && !(await moduleActive(tx, scope, "finance")))) return "unknown";
  return reservationInvoicePayment(tx, scope, invoiceIds);
}

export async function reservationFacts(tx: DbTx, scope: Scope, order: Order, origin: "native" | "commerce") {
  const [source, context, nativePayment] = await Promise.all([
    orderSource(tx, scope, order),
    orderDocumentContext(tx, scope, order),
    orderPayment(tx, scope, order.id),
  ]);
  const ids = z.object({ customerId: z.uuid().optional(), partnerId: z.uuid().optional() })
    .parse(source.snapshot);
  let profile = ids.customerId ? await tx.salesCustomerProfile.findFirst({
    where: { ...reservationScope(scope), id: ids.customerId }, select: { id: true, groupId: true },
  }) : null;
  if (!profile && await moduleActive(tx, scope, "crm")) {
    const { counterpartyId } = await companyReference(tx, scope, source.companyId);
    if (counterpartyId)
      profile = await tx.salesCustomerProfile.findFirst({
        where: { ...reservationScope(scope), partnerId: counterpartyId, active: true },
        select: { id: true, groupId: true },
      });
  }
  const customerGroup = profile?.groupId && await tx.salesCustomerGroup.findFirst({
    where: { ...reservationScope(scope), id: profile.groupId, active: true },
    select: { id: true },
  });
  // External payment intake is not proof of a zero effective native balance.
  const payment = origin === "commerce" && nativePayment === "unpaid" ? "unknown" : nativePayment;
  const facts: ReservationFacts = {
    orderStatus: order.status === "open" || order.status === "closed" ? order.status : undefined,
    payment,
    origin,
    paymentMethodId: context.paymentConditions?.method?.id,
    customerGroupId: customerGroup ? customerGroup.id : undefined,
  };
  return { facts, customerId: profile?.id ?? ids.customerId };
}
