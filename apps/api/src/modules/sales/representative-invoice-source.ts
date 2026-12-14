import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RepresentativeOrderEvent } from "../../../../../packages/schemas/src/representatives.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";

const releaseIdentity = z.object({ partnerId: z.uuid() });
const correctionLines = z.array(z.object({ orderId: z.uuid() }));

/** Internal provenance read for the AP07 receiver after native actor authorization. */
export async function representativeInvoiceSource(
  tx: DbTx,
  scope: Scope,
  event: RepresentativeOrderEvent,
) {
  await requireModule(tx, scope);
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const missing = () =>
    new DomainError("REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND", 404);
  const order = await tx.financeSaleOrder.findFirst({
    where: {
      ...tenant,
      id: event.orderId,
      releaseVersion: event.releaseVersion,
    },
    select: { releaseSnapshot: true, releasedAt: true },
  });
  const identity = releaseIdentity.safeParse(order?.releaseSnapshot);
  if (!identity.success || !order?.releasedAt) throw missing();

  const invoiceId =
    event.kind === "invoice_issued" ? event.sourceId : event.originalSourceId;
  const invoice = await tx.financeIssuedInvoice.findFirst({
    where: { ...tenant, id: invoiceId },
    select: { invoiceId: true },
  });
  if (!invoice) throw missing();
  const allocation = await tx.salesInvoiceAllocation.findFirst({
    where: { ...tenant, invoiceId, orderId: event.orderId },
    select: { id: true },
  });
  if (!allocation) throw missing();

  if (event.kind === "invoice_corrected") {
    const correction = await tx.salesInvoiceCorrection.findFirst({
      where: { ...tenant, id: event.sourceId, originalInvoiceId: invoiceId },
      select: { lines: true },
    });
    const parsed = correctionLines.safeParse(correction?.lines);
    if (
      !parsed.success ||
      !parsed.data.some(({ orderId }) => orderId === event.orderId)
    ) {
      throw missing();
    }
  }

  return {
    customerId: identity.data.partnerId,
    releasedAt: order.releasedAt,
    financeInvoiceId: invoice.invoiceId,
  };
}
