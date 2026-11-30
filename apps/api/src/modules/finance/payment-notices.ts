import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { ids, day } from "./sales/service.ts";
import { subscriptionFor, contractFor } from "./contracts.ts";
import { recordPayment } from "./payments.ts";
import { parseAmount } from "./money.ts";
/** Reconcile a reviewed provider payment reference. No provider is connected here. */
export async function reconcilePaymentNotice(
  tx: DbTx,
  s: Scope,
  subscriptionId: string,
  raw: unknown,
) {
  const i = z
    .object({
      sourceKey: z.string().trim().min(1).max(160),
      invoiceId: z.uuid(),
      accountId: z.uuid(),
      amount: z.string().max(32),
      occurredOn: day,
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  const sub = await subscriptionFor(tx, s, subscriptionId),
    contract = await contractFor(tx, s, sub.contractId);
  if (sub.direction !== "sale")
    throw new DomainError("SALES_SUBSCRIPTION_REQUIRED", 409);
  const requestHash = hash({ subscriptionId, ...i });
  const old = await tx.financePaymentNotice.findFirst({
    where: { projectId: s.projectId, sourceKey: i.sourceKey },
  });
  if (old) {
    if (old.requestHash !== requestHash)
      throw new DomainError("PAYMENT_NOTICE_CONFLICT", 409);
    return old;
  }
  const company = await tx.crmCompany.findFirstOrThrow({
    where: { projectId: s.projectId, id: contract.companyId },
  });
  const invoice = await tx.financeInvoice.findFirst({
    where: {
      projectId: s.projectId,
      id: i.invoiceId,
      counterpartyId: company.counterpartyId,
      direction: "receivable",
      currency: sub.currency,
      kind: "invoice",
    },
  });
  if (!invoice) throw new DomainError("PAYMENT_INVOICE_INVALID", 422);
  const amountMicros = parseAmount(i.amount, invoice.currency);
  const payment = await recordPayment(tx, s, {
    direction: "incoming",
    accountId: i.accountId,
    date: i.occurredOn,
    currency: invoice.currency,
    amountMicros,
    counterpartyId: company.counterpartyId,
    allocations: [{ invoiceId: invoice.id, amountMicros }],
  });
  const row = await tx.financePaymentNotice.create({
    data: {
      ...ids(s),
      subscriptionId,
      sourceKey: i.sourceKey,
      requestHash,
      invoiceId: invoice.id,
      paymentId: payment.paymentId,
    },
  });
  await audit(tx, s, "subscription.payment.reconciled", row.id, {
    subscriptionId,
    paymentId: payment.paymentId,
  });
  return row;
}
