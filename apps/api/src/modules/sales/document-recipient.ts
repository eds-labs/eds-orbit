import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesOutputKind } from "../../../../../packages/schemas/src/sales-document-output.ts";
import { DomainError } from "../../shared.ts";
import { companyReference, suggestDocumentEmailForPartner } from "../crm/contract.ts";
import { readDeliverySourceGroups } from "./delivery-sources.ts";
import { readOrderSource } from "./operations-context.ts";

type OrderReference = { orderId: string; orderRevision: number | null };
const purpose: Partial<Record<SalesOutputKind, "purchasing" | "accounting">> = {
  offer: "purchasing",
  confirmation: "purchasing",
  invoice: "accounting",
};

async function confirmedCompany(tx: DbTx, scope: Scope, orders: OrderReference[]) {
  // Ambiguous or unverified links never become a suggestion. The recipient
  // stays editable and can be entered explicitly without CRM access.
  if (!orders.length) return undefined;
  let companyId: string | undefined;
  for (const { orderId, orderRevision } of orders) {
    const source = await readOrderSource(tx, scope, orderId, orderRevision);
    if (companyId && companyId !== source.companyId) return undefined;
    companyId = source.companyId;
  }
  return companyId;
}

async function documentCompany(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  switch (kind) {
    case "offer":
      return (await tx.financeSaleOffer.findFirst({
        where: { ...tenant, id },
        select: { companyId: true },
      }))?.companyId;
    case "confirmation": {
      const row = await tx.salesOrderConfirmation.findFirst({
        where: { ...tenant, id },
        select: { orderId: true, orderRevision: true },
      });
      return row ? confirmedCompany(tx, s, [row]) : undefined;
    }
    case "delivery": {
      const row = await tx.financeDelivery.findFirst({
        where: { ...tenant, id },
        select: { orderId: true, orderRevision: true },
      });
      if (!row) return undefined;
      const group = (await readDeliverySourceGroups(tx, s, [{ id }])).get(id);
      return confirmedCompany(tx, s, group?.length ? group : [row]);
    }
    case "invoice": {
      if (await tx.salesInvoiceSourceFinding.findFirst({
        where: { ...tenant, invoiceId: id },
        select: { invoiceId: true },
      })) return undefined;
      const sources = await tx.salesInvoiceAllocation.findMany({
        where: { ...tenant, invoiceId: id },
        distinct: ["orderId", "orderRevision"],
        select: { orderId: true, orderRevision: true },
      });
      return confirmedCompany(tx, s, sources);
    }
  }
}

export async function suggestSalesOutputRecipient(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
  requirePurpose = false,
) {
  try {
    const companyId = await documentCompany(tx, s, kind, id);
    if (!companyId) return undefined;
    const { counterpartyId } = await companyReference(tx, s, companyId);
    return await suggestDocumentEmailForPartner(tx, s, counterpartyId, purpose[kind], requirePurpose);
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return undefined;
    throw error;
  }
}
