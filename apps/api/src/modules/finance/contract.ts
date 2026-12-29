export { reservationInvoicePayment, hasUnassignedReservationAdvance } from "./reservation-payment.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesInvoiceSettlement,
  SalesInvoiceSettlementPayment,
} from "../../../../../packages/schemas/src/sales-settlement.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { requireFinance } from "./gate.ts";
import { FINANCE_READ, FINANCE_WRITE } from "./permissions.ts";
import { bookingInput, createInvoice } from "./invoices.ts";
import { readInvoiceSettlementLedger } from "./payments.ts";
import type { SalesInvoiceAdvanceApplication } from "../../../../../packages/schemas/src/sales-order-advance.ts";
import {
  bookSalesInvoiceAdvance,
  revalidateSalesInvoiceAdvance,
  type SalesInvoiceAdvanceSource,
} from "./invoice-advance-application.ts";
export { planSalesInvoiceAdvance, type SalesInvoiceAdvanceSource } from "./invoice-advance-application.ts";

export { hasGenericCustomerReplacementFinanceConflict } from "./invoices.ts";
export {
  assertSalesInvoiceCorrectionRead,
  postSalesInvoiceCorrection,
  readSalesCorrectionOpenCredits,
  readSalesInvoiceCorrectionTarget,
} from "./sales-corrections.ts";
export * from "./money.ts";
export { readFinanceSettings } from "./settings.ts";
export { f06AdvanceLedgerReady } from "./order-advances-profile.ts";
export { readSalesCustomerFinanceMetrics } from "./sales-customer-metrics.ts";
export { readSalesRefundProgress } from "./refund-intents.ts";
export {
  listOfferPaymentConditionOptions,
  listWorkflowPaymentMethods,
  paymentCalendarDeadline,
  paymentInstallmentSchedule,
  resolvePaymentCondition,
} from "./payment-conditions.ts";
export { invoiceDetail } from "./queries.ts";
export {
  allocationSchema,
  assertUnreferenced,
  assertUpdated,
  versionField,
} from "./common.ts";
export { assertAllocationTargets } from "./cost-centers.ts";
export { reconcileSubscriptionPayment } from "./payment-notice-record.ts";

export type IssuedPaymentState = "open" | "partially_paid" | "settled";

type IssuedDocumentFlowPayment = {
  allocationId: string;
  financeInvoiceId: string;
  paymentId: string;
  entryId: string;
  reference: string;
  documentDate: string;
  state: "posted" | "voided";
  amountMicros: string;
  currency: string;
};

/** Read actual allocations for linked Sales invoices and customer credits. */
export async function readIssuedDocumentFlowPayments(
  tx: DbTx,
  s: Scope,
  financeInvoiceIds: readonly string[],
  limit = 100,
): Promise<{ payments: IssuedDocumentFlowPayment[]; partial: boolean }> {
  if (!financeInvoiceIds.length) return { payments: [], partial: false };
  try {
    await requireFinance(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "finance"), FINANCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return { payments: [], partial: false };
    throw error;
  }

  const invoiceIds = [...new Set(financeInvoiceIds)];
  const take = Math.max(0, Math.min(100, Math.trunc(limit)));
  const payments = await tx.$queryRaw<IssuedDocumentFlowPayment[]>`
    SELECT allocation.id AS "allocationId", invoice.id AS "financeInvoiceId",
           payment.id AS "paymentId", entry.id AS "entryId", entry.number AS reference,
           to_char(payment.date, 'YYYY-MM-DD') AS "documentDate",
           CASE WHEN payment."voidedAt" IS NULL THEN 'posted' ELSE 'voided' END AS state,
           allocation."amountMicros"::text AS "amountMicros", payment.currency
    FROM "FinanceInvoice" invoice
    JOIN "FinancePaymentAllocation" allocation
      ON (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
         (invoice."workspaceId", invoice."projectId", invoice.id)
    JOIN "FinancePayment" payment
      ON (payment."workspaceId", payment."projectId", payment.id) =
         (allocation."workspaceId", allocation."projectId", allocation."paymentId")
    JOIN "FinanceJournalEntry" entry
      ON (entry."workspaceId", entry."projectId", entry.id) =
         (payment."workspaceId", payment."projectId", payment."entryId")
    WHERE invoice."workspaceId" = ${s.workspaceId}::uuid
      AND invoice."projectId" = ${s.projectId}::uuid
      AND invoice.id = ANY(${invoiceIds}::uuid[])
      AND invoice.direction = 'receivable'
      AND invoice.kind IN ('invoice', 'credit_note')
    ORDER BY payment.date DESC, payment.id, allocation.id
    LIMIT ${take + 1}
  `;
  return { payments: payments.slice(0, take), partial: payments.length > take };
}

/** Project only Finance's settlement state for the caller's linked Sales invoices. */
export async function readIssuedPaymentStates(
  tx: DbTx,
  s: Scope,
  invoiceIds: readonly string[],
): Promise<Map<string, IssuedPaymentState> | null> {
  try {
    await requireFinance(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "finance"), FINANCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return null;
    throw error;
  }
  const states = new Map<string, IssuedPaymentState>();
  if (!invoiceIds.length) return states;
  const invoices = await tx.financeInvoice.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: [...new Set(invoiceIds)] },
      direction: "receivable",
      kind: "invoice",
    },
    select: { id: true, status: true },
  });
  for (const { id, status } of invoices) {
    // Finance's paid state includes settlement through applied credits.
    if (status === "paid") states.set(id, "settled");
    else if (status === "open" || status === "partially_paid")
      states.set(id, status);
  }
  return states;
}

/**
 * Authorized receivable balances for issued Sales documents handed to Finance.
 * Missing documents, disabled Finance and denied actors leave no result entry.
 */
export async function readIssuedInvoiceSettlements(
  tx: DbTx,
  s: Scope,
  financeInvoiceIds: readonly string[],
): Promise<Map<string, SalesInvoiceSettlement>> {
  const settlements = new Map<string, SalesInvoiceSettlement>();
  if (!financeInvoiceIds.length) return settlements;

  let mayRecordPayment: boolean;
  try {
    await requireFinance(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    const finance = moduleScope(actor, "finance");
    authorize(finance, FINANCE_READ);
    mayRecordPayment = can(finance, FINANCE_WRITE);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return settlements;
    throw error;
  }

  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const invoices = await tx.financeInvoice.findMany({
    where: {
      ...scope,
      id: { in: [...new Set(financeInvoiceIds)] },
      direction: "receivable",
      kind: "invoice",
    },
    select: {
      id: true,
      kind: true,
      direction: true,
      currency: true,
      totalMicros: true,
      status: true,
      entryId: true,
      creditsInvoiceId: true,
    },
  });
  if (!invoices.length) return settlements;

  const [{ balances, allocations, payments, creditedInvoiceIds }, corrections] =
    await Promise.all([
      readInvoiceSettlementLedger(tx, scope, invoices, {
        includeHistory: true,
      }),
      tx.salesInvoiceCorrection.findMany({
        where: {
          ...scope,
          financeInvoiceId: { in: invoices.map(({ id }) => id) },
        },
        select: { financeInvoiceId: true },
        distinct: ["financeInvoiceId"],
      }),
    ]);
  const correctedInvoiceIds = new Set(
    corrections.map(({ financeInvoiceId }) => financeInvoiceId),
  );
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  const historyByInvoice = new Map<string, SalesInvoiceSettlementPayment[]>();
  for (const { invoiceId, paymentId, amountMicros } of allocations) {
    const payment = paymentById.get(paymentId);
    if (!payment) continue;
    const history = historyByInvoice.get(invoiceId) ?? [];
    history.push({
      id: payment.id,
      bookedOn: payment.date.toISOString().slice(0, 10),
      amountMicros: amountMicros.toString(),
      voidedAt: payment.voidedAt?.toISOString() ?? null,
    });
    historyByInvoice.set(invoiceId, history);
  }

  for (const invoice of invoices) {
    const voided = invoice.status === "void";
    const open = balances.get(invoice.id)?.openAmountMicros;
    if (!voided && open === undefined) continue;
    const paymentHistory = historyByInvoice.get(invoice.id) ?? [];
    paymentHistory.sort(
      (a, b) =>
        a.bookedOn.localeCompare(b.bookedOn) || a.id.localeCompare(b.id),
    );
    let status: "unpaid" | "partially_paid" | "paid" | "corrected";
    if (
      voided ||
      creditedInvoiceIds.has(invoice.id) ||
      correctedInvoiceIds.has(invoice.id)
    )
      status = "corrected";
    else if (open !== undefined && open <= 0n) status = "paid";
    else if (open === invoice.totalMicros) status = "unpaid";
    else status = "partially_paid";
    settlements.set(invoice.id, {
      status,
      financeInvoiceId: invoice.id,
      currency: invoice.currency,
      totalMicros: invoice.totalMicros.toString(),
      openAmountMicros: open?.toString() ?? null,
      payments: paymentHistory,
      canRecordPayment: mayRecordPayment && open !== undefined && open > 0n,
    });
  }
  return settlements;
}

type SalesReceivableSource = {
  id: string;
  issuedId: string;
  reference: string;
  subject: string | null;
  dueOn: string | null;
  kind: "invoice";
  direction: "receivable";
  currency: string;
  status: string;
  entryId: string;
  totalMicros: bigint;
  creditsInvoiceId: string | null;
};

/** The Sales cockpit gets only actionable Sales receivables and their native target. */
export async function readSalesOpenReceivables(tx: DbTx, s: Scope) {
  try {
    await requireFinance(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "finance"), FINANCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return null;
    throw error;
  }

  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const invoices = await tx.$queryRaw<SalesReceivableSource[]>`
    SELECT invoice.id, issued.id AS "issuedId", issued.number AS reference,
           CASE WHEN jsonb_typeof(issued.snapshot #> '{recipient,name}') = 'string'
             THEN NULLIF(issued.snapshot #>> '{recipient,name}', '') END AS subject,
           to_char(invoice."dueDate", 'YYYY-MM-DD') AS "dueOn",
           invoice.kind, invoice.direction, invoice.currency, invoice.status,
           invoice."entryId", invoice."totalMicros", invoice."creditsInvoiceId"
    FROM "FinanceInvoice" invoice
    JOIN "FinanceIssuedInvoice" issued
      ON (issued."workspaceId", issued."projectId", issued."invoiceId") =
         (invoice."workspaceId", invoice."projectId", invoice.id)
    WHERE invoice."workspaceId" = ${s.workspaceId}::uuid
      AND invoice."projectId" = ${s.projectId}::uuid
      AND invoice.direction = 'receivable'
      AND invoice.kind = 'invoice'
      AND invoice.status IN ('open', 'partially_paid')
      AND invoice."entryId" IS NOT NULL
    ORDER BY invoice.id
  `;
  // The ledger groups payments and posted credits per invoice. Batches bound
  // the ledger joins while still counting every authorized open receivable.
  const receipts = [];
  for (let start = 0; start < invoices.length; start += 100) {
    const batch = invoices.slice(start, start + 100);
    const { allocations, balances, payments } =
      await readInvoiceSettlementLedger(tx, scope, batch, {
        includeHistory: true,
      });
    const livePayments = new Set(
      payments.filter(({ voidedAt }) => !voidedAt).map(({ id }) => id),
    );
    const partiallyPaid = new Set(
      allocations
        .filter(({ paymentId }) => livePayments.has(paymentId))
        .map(({ invoiceId }) => invoiceId),
    );
    for (const { id, issuedId, reference, subject, dueOn } of batch) {
      if ((balances.get(id)?.openAmountMicros ?? 0n) > 0n) {
        receipts.push({
          id,
          issuedId,
          reference,
          subject,
          dueOn,
          partiallyPaid: partiallyPaid.has(id),
        });
      }
    }
  }
  return receipts;
}

/** Availability does not imply a member may post a financial record. */
export async function canPostIssuedDocument(tx: DbTx, s: Scope) {
  try {
    await requireFinance(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "finance"), FINANCE_WRITE);
    return true;
  } catch (e) {
    if (e instanceof DomainError && [403, 404].includes(e.status)) return false;
    throw e;
  }
}
/** Idempotent immutable Sales-to-Finance handoff, in the caller's project transaction. */
export async function postIssuedDocument(
  tx: DbTx,
  s: Scope,
  input: {
    sourceModule: "sales";
    sourceDocumentId: string;
    document: unknown;
    advance?: { source: SalesInvoiceAdvanceSource; expected: SalesInvoiceAdvanceApplication };
  },
) {
  await requireFinance(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "finance"), FINANCE_WRITE);
  const document = bookingInput.parse(input.document);
  const { advance } = input;
  const sourceHash = advance
    ? hash({
        document,
        requestId: advance.source.request.id,
        orderId: advance.source.request.orderId,
        orderVersion: advance.source.request.orderVersion,
        advance: advance.expected,
      })
    : hash(document);
  const old = await tx.financeDocumentHandoff.findFirst({
    where: {
      projectId: s.projectId,
      sourceModule: input.sourceModule,
      sourceDocumentId: input.sourceDocumentId,
    },
  });
  if (old) {
    if (old.sourceHash !== sourceHash)
      throw new DomainError("FINANCE_HANDOFF_CONFLICT", 409);
    return { invoiceId: old.invoiceId };
  }
  if (advance) await revalidateSalesInvoiceAdvance(tx, s, advance, document);
  const result = await createInvoice(tx, s, document, advance ? { f06FinalInvoice: true } : undefined);
  if (advance) await bookSalesInvoiceAdvance(tx, s, result.invoiceId, advance);
  await tx.financeDocumentHandoff.create({
    data: {
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      sourceModule: input.sourceModule,
      sourceDocumentId: input.sourceDocumentId,
      sourceHash,
      invoiceId: result.invoiceId,
    },
  });
  await audit(tx, s, "finance.document_handoff.accepted", result.invoiceId, {
    sourceModule: input.sourceModule,
    sourceDocumentId: input.sourceDocumentId,
  });
  return result;
}
export async function assertIncomeCategory(tx: DbTx, s: Scope, id: string) {
  await requireFinance(tx, s);
  if (
    !(await tx.financeCategory.findFirst({
      where: { projectId: s.projectId, id, kind: "income", archivedAt: null },
    }))
  )
    throw new DomainError("FINANCE_CATEGORY_INVALID", 422);
}
/** Narrow integrity capability; licensing must never permit deletion of referenced identity. */
export async function assertPartnerUnreferenced(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  const where = { projectId: s.projectId, counterpartyId: id };
  if (
    (await tx.financeInvoice.count({ where })) ||
    (await tx.financePayment.count({ where })) ||
    (await tx.financeRecurring.count({ where })) ||
    (await tx.financePartyNumber.findFirst({
      where: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        partnerId: id,
      },
      select: { kind: true },
    }))
  )
    throw new DomainError("FINANCE_IN_USE", 409);
}
export async function assertPartnerCategory(
  tx: DbTx,
  s: Scope,
  id: string | null | undefined,
) {
  if (!id) return;
  if (
    !(await tx.financeCategory.findFirst({
      where: { id, projectId: s.projectId, archivedAt: null },
    }))
  )
    throw new DomainError("FINANCE_CATEGORY_INVALID", 422);
}
/** Optional accounting selector; absent Finance yields no editable accounting capability. */
export async function accountingReferenceOptions(tx: DbTx, s: Scope) {
  if (!(await canPostIssuedDocument(tx, s))) return [];
  return tx.financeCategory.findMany({
    where: { projectId: s.projectId, archivedAt: null },
    select: { id: true, name: true, kind: true },
  });
}

/** Resolve Finance authority against the current member's module permissions. */
export async function assertFinanceWorkflowConfirmation(tx: DbTx, actor: Scope) {
  const finance = moduleScope(actor, "finance");
  authorize(finance, FINANCE_WRITE);
  await requireFinance(tx, finance);
}
