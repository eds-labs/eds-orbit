import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { requireFinance } from "./gate.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { FINANCE_WRITE } from "./permissions.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  ids,
  day,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { recordPayment } from "./payments.ts";
import { parseAmount } from "./money.ts";
/** Reconcile a reviewed provider payment reference. No provider is connected here. */
export async function reconcileSubscriptionPayment(
  tx: DbTx,
  s: Scope,
  source: { subscriptionId: string; counterpartyId: string; currency: string },
  raw: unknown,
) {
  await requireFinance(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "finance"), FINANCE_WRITE);
  const { subscriptionId } = source;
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
  const requestHash = hash({ subscriptionId, ...i });
  const old = await tx.financePaymentNotice.findFirst({
    where: { projectId: s.projectId, sourceKey: i.sourceKey },
  });
  if (old) {
    if (old.requestHash !== requestHash)
      throw new DomainError("PAYMENT_NOTICE_CONFLICT", 409);
    return old;
  }
  const invoice = await tx.financeInvoice.findFirst({
    where: {
      projectId: s.projectId,
      id: i.invoiceId,
      counterpartyId: source.counterpartyId,
      direction: "receivable",
      currency: source.currency,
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
    counterpartyId: source.counterpartyId,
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
