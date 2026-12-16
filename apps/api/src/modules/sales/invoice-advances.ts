import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesInvoiceAdvanceApplication } from "../../../../../packages/schemas/src/sales-order-advance.ts";
import {
  F06_ADVANCE_PROFILE_VERSION,
  f06AdvanceProfileEnabled,
} from "../../platform/modules/f06-advance-profile.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
import { parseAmount, planSalesInvoiceAdvance } from "../finance/contract.ts";
import { companyReference } from "../crm/contract.ts";
import { readOrderSource } from "./operations-context.ts";
import { salesAdvanceRequest } from "./order-advances.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export function advanceInvoiceReviewDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export async function assertNoLegacyInvoiceAdvance(
  tx: DbTx,
  scope: Scope,
  orderIds: readonly string[],
) {
  if (
    await tx.salesAdvanceRequest.findFirst({
      where: { ...tenant(scope), orderId: { in: [...orderIds] } },
      select: { id: true },
    })
  )
    throw new DomainError("SALES_ADVANCE_INVOICE_DRAFT_REQUIRED", 409);
}

type CommercialInvoice = {
  currency: string;
  totals: { net: string; tax: string };
  lines: readonly {
    orderId: string;
    orderRevision: number | null;
    taxBasisPoints: number;
  }[];
};

/** An actual delivered position pins the source identity; only the reviewed
 * current request of that same order supplies settlement credit. */
export async function planInvoiceAdvance(
  tx: DbTx,
  scope: Scope,
  invoice: CommercialInvoice,
  issueDate: string,
) {
  const orderIds = [...new Set(invoice.lines.map(({ orderId }) => orderId))];
  const latest = await tx.salesAdvanceRequest.findFirst({
    where: { ...tenant(scope), orderId: { in: orderIds } },
    select: { id: true, orderVersion: true },
    orderBy: { orderVersion: "desc" },
  });
  if (!latest) return undefined;
  if (
    !f06AdvanceProfileEnabled(scope) ||
    !(await moduleActive(tx, scope, "finance"))
  )
    throw new DomainError("SALES_ADVANCE_INVOICE_UNAVAILABLE", 409);
  if (
    orderIds.length !== 1 ||
    invoice.currency !== "EUR" ||
    invoice.lines.some(
      ({ orderRevision, taxBasisPoints }) =>
        orderRevision === null ||
        orderRevision > latest.orderVersion ||
        taxBasisPoints !== 1900,
    )
  )
    throw new DomainError("SALES_ADVANCE_INVOICE_SOURCE_UNAVAILABLE", 409);

  const request = await salesAdvanceRequest(tx, scope, latest.id);
  if (
    !request?.current ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION
  )
    throw new DomainError("SALES_ADVANCE_INVOICE_UNAVAILABLE", 409);
  const revisions = new Set(
    invoice.lines.map(({ orderRevision }) => orderRevision),
  );
  for (const revision of revisions) {
    const deliverySource = await readOrderSource(
      tx,
      scope,
      request.orderId,
      revision,
    );
    const company = await companyReference(tx, scope, deliverySource.companyId);
    if (company.counterpartyId !== request.partnerId)
      throw new DomainError("SALES_ADVANCE_INVOICE_SOURCE_UNAVAILABLE", 409);
  }
  const source = {
    request,
    counterpartyId: request.partnerId,
    currency: "EUR" as const,
    issueDate,
    netMicros: parseAmount(invoice.totals.net, "EUR"),
    taxMicros: parseAmount(invoice.totals.tax, "EUR"),
  };
  const expected = await planSalesInvoiceAdvance(tx, scope, source);
  return { source, expected };
}

const storedInvoiceApplication = z.object({
  advanceApplication: salesInvoiceAdvanceApplication.optional(),
});

export function readIssuedInvoiceAdvance(snapshot: unknown) {
  return storedInvoiceApplication.safeParse(snapshot).data?.advanceApplication;
}

export function hasAppliedInvoiceAdvance(snapshot: unknown) {
  const raw = z
    .object({ advanceApplication: z.unknown().optional() })
    .safeParse(snapshot).data?.advanceApplication;
  if (raw === undefined) return false;
  const parsed = salesInvoiceAdvanceApplication.safeParse(raw);
  return !parsed.success || parseAmount(parsed.data.applied.gross, "EUR") > 0n;
}
