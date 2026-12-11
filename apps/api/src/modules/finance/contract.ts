import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { requireFinance } from "./gate.ts";
import { FINANCE_READ, FINANCE_WRITE } from "./permissions.ts";
import { bookingInput, createInvoice } from "./invoices.ts";
export * from "./money.ts";
export {
  listOfferPaymentConditionOptions,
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
    else if (status === "open" || status === "partially_paid") states.set(id, status);
  }
  return states;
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
  input: { sourceModule: "sales"; sourceDocumentId: string; document: unknown },
) {
  await requireFinance(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "finance"), FINANCE_WRITE);
  const document = bookingInput.parse(input.document);
  const sourceHash = hash(document);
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
  const result = await createInvoice(tx, s, document);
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
      where: { workspaceId: s.workspaceId, projectId: s.projectId, partnerId: id },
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
