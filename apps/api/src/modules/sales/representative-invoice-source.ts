import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RepresentativeOrderEvent } from "../../../../../packages/schemas/src/representatives.ts";
import { frozenSalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-representative-reference.ts";
import { DomainError } from "../../shared.ts";
import { companyReference } from "../crm/contract.ts";
import { requireModule } from "./gate.ts";
import { offerScope } from "./offer-lifecycle.ts";
import {
  correctionOrderLines,
  releasedRepresentative,
} from "./representative-events.ts";

const releaseIdentity = releasedRepresentative.extend({ partnerId: z.uuid() });
const missing = () =>
  new DomainError("REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND", 404);

async function orderRelease(
  tx: DbTx,
  s: Scope,
  event: RepresentativeOrderEvent,
) {
  const tenant = offerScope(s);
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant, id: event.orderId },
    select: {
      offerId: true,
      createdAt: true,
      offerRepresentativeSnapshot: true,
      releaseSnapshot: true,
      releasedAt: true,
      releaseVersion: true,
    },
  });
  if (!order) throw missing();
  if (order.offerId && event.releaseVersion === 1) {
    const reference = frozenSalesRepresentativeReference.safeParse(
      order.offerRepresentativeSnapshot,
    );
    if (!reference.success || reference.data.status !== "assigned")
      throw missing();
    const offer = await tx.financeSaleOffer.findFirst({
      where: {
        ...tenant,
        id: order.offerId,
        acceptedAt: { lte: order.createdAt },
      },
      select: { companyId: true },
    });
    if (!offer) throw missing();
    const { counterpartyId } = await companyReference(tx, s, offer.companyId);
    return {
      customerId: counterpartyId,
      releasedAt: order.createdAt,
      frozenAssignmentRevisionId: reference.data.assignmentRevisionId,
    };
  }
  const identity = releaseIdentity.safeParse(order.releaseSnapshot);
  if (
    !identity.success ||
    !order.releasedAt ||
    order.releaseVersion !== event.releaseVersion
  ) {
    throw missing();
  }
  const reference = identity.data.representative;
  if (reference && reference.status !== "assigned") throw missing();
  return {
    customerId: identity.data.partnerId,
    releasedAt: order.releasedAt,
    frozenAssignmentRevisionId: reference?.assignmentRevisionId,
  };
}

/** Internal provenance read for the AP07 receiver after native actor authorization. */
export async function representativeInvoiceSource(
  tx: DbTx,
  scope: Scope,
  event: RepresentativeOrderEvent,
) {
  await requireModule(tx, scope);
  const tenant = offerScope(scope);
  const release = await orderRelease(tx, scope, event);
  if (
    release.frozenAssignmentRevisionId &&
    release.frozenAssignmentRevisionId !== event.assignmentRevisionId
  ) {
    throw missing();
  }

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
    const parsed = correctionOrderLines.safeParse(correction?.lines);
    if (
      !parsed.success ||
      !parsed.data.some(({ orderId }) => orderId === event.orderId)
    ) {
      throw missing();
    }
  }

  return { ...release, financeInvoiceId: invoice.invoiceId };
}
