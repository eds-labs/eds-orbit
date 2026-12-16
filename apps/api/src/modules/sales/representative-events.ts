import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RepresentativeOrderEvent } from "../../../../../packages/schemas/src/representatives.ts";
import { frozenSalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-representative-reference.ts";
import {
  registeredRepresentativesContract,
  type RepresentativeNativeSource,
} from "../../platform/modules/contributions.ts";
import { offerScope } from "./offer-lifecycle.ts";

export const correctionOrderLines = z.array(z.object({ orderId: z.uuid() }));
export const releasedRepresentative = z.object({
  representative: frozenSalesRepresentativeReference.optional(),
});

type InvoiceEvent = {
  invoiceId: string;
  sourceId: string;
  orderIds?: readonly string[];
};

/** The source operation exists in this transaction. Attribute only its posted Sales allocations. */
async function invoiceEvents(
  tx: DbTx,
  s: Scope,
  source: RepresentativeNativeSource,
): Promise<InvoiceEvent[]> {
  const tenant = offerScope(s);
  switch (source.kind) {
    case "invoice_issued":
      return [{ invoiceId: source.sourceId, sourceId: source.sourceId }];
    case "invoice_corrected": {
      const correction = await tx.salesInvoiceCorrection.findFirst({
        where: { ...tenant, id: source.sourceId },
        select: { originalInvoiceId: true, lines: true },
      });
      if (!correction) return [];
      const lines = correctionOrderLines.safeParse(correction.lines);
      if (!lines.success) return [];
      return [
        {
          invoiceId: correction.originalInvoiceId,
          sourceId: source.sourceId,
          orderIds: lines.data.map(({ orderId }) => orderId),
        },
      ];
    }
    case "payment_recorded": {
      const byInvoice = new Map(
        source.allocations.map(({ id, invoiceId }) => [invoiceId, id]),
      );
      const invoices = await tx.financeIssuedInvoice.findMany({
        where: { ...tenant, invoiceId: { in: [...byInvoice.keys()] } },
        select: { id: true, invoiceId: true },
      });
      return invoices.flatMap(({ id, invoiceId }) => {
        const sourceId = invoiceId && byInvoice.get(invoiceId);
        return sourceId ? [{ invoiceId: id, sourceId }] : [];
      });
    }
  }
}

export async function representativeEventOrders(
  tx: DbTx,
  s: Scope,
  source: RepresentativeNativeSource,
): Promise<RepresentativeOrderEvent[]> {
  const invoices = await invoiceEvents(tx, s, source);
  if (!invoices.length) return [];

  const tenant = offerScope(s);
  const links = await tx.salesInvoiceAllocation.findMany({
    where: {
      ...tenant,
      OR: invoices.map(({ invoiceId, orderIds }) => ({
        invoiceId,
        ...(orderIds && { orderId: { in: [...new Set(orderIds)] } }),
      })),
    },
    distinct: ["invoiceId", "orderId"],
    orderBy: [{ invoiceId: "asc" }, { orderId: "asc" }],
    select: { invoiceId: true, orderId: true },
  });
  const orders = await tx.financeSaleOrder.findMany({
    where: {
      ...tenant,
      id: { in: [...new Set(links.map((link) => link.orderId))] },
    },
    select: {
      id: true,
      offerId: true,
      offerRepresentativeSnapshot: true,
      releaseVersion: true,
      releaseSnapshot: true,
    },
  });
  const attribution = new Map(
    orders.flatMap((order) => {
      const reference = order.offerId
        ? frozenSalesRepresentativeReference
            .nullish()
            .parse(order.offerRepresentativeSnapshot)
        : releasedRepresentative.nullish().parse(order.releaseSnapshot)
            ?.representative;
      const releaseVersion = order.offerId ? 1 : order.releaseVersion;
      return reference?.status === "assigned" && releaseVersion
        ? [
            [
              order.id,
              {
                releaseVersion,
                assignmentRevisionId: reference.assignmentRevisionId,
              },
            ] as const,
          ]
        : [];
    }),
  );
  const byInvoice = new Map(invoices.map((item) => [item.invoiceId, item]));
  return links.flatMap(({ invoiceId, orderId }): RepresentativeOrderEvent[] => {
    const order = attribution.get(orderId);
    if (!order) return [];
    const event = {
      ...order,
      schemaVersion: 1 as const,
      orderId,
      sourceId: byInvoice.get(invoiceId)!.sourceId,
    };
    return source.kind === "invoice_issued"
      ? [{ ...event, kind: source.kind }]
      : [{ ...event, kind: source.kind, originalSourceId: invoiceId }];
  });
}

/** Source calls run after the invoice or correction was stored in the native write transaction. */
export async function publishRepresentativeInvoiceEvent(
  tx: DbTx,
  s: Scope,
  kind: "invoice_issued" | "invoice_corrected",
  sourceId: string,
) {
  await registeredRepresentativesContract()?.acceptRepresentativeNativeEvents(
    tx,
    s,
    { kind, sourceId },
  );
}
