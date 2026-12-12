import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  financeRefundActionReceipt,
  financeRefundApproveInput,
  financeRefundContext,
  financeRefundOutcomeInput,
  financeRefundPrepareInput,
  salesRefundProgress,
  type FinanceRefundActionReceipt,
  type FinanceRefundContext,
  type FinanceRefundOutcomeInput,
  type FinanceRefundStatus,
  type SalesRefundProgress,
} from "../../../../../packages/schemas/src/finance-refunds.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireFinance } from "./gate.ts";
import { formatMicros, parseAmount } from "./money.ts";
import {
  invoiceBalance,
  invoiceBalances,
  recordConfirmedRefundPayment,
} from "./payments.ts";
import { FINANCE_READ, FINANCE_WRITE } from "./permissions.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const unavailable = () => new DomainError("FINANCE_REFUND_STATE_CONFLICT", 409);
const activeStatuses = ["prepared", "approved", "unknown"] as const;
const eventOrder = ["prepared", "approved", "unknown", "failed", "executed"];

const creditSelect = {
  id: true,
  kind: true,
  direction: true,
  currency: true,
  totalMicros: true,
  status: true,
  entryId: true,
  counterpartyId: true,
  creditsInvoiceId: true,
  issueDate: true,
} as const;

function creditWhere(scope: Scope) {
  return {
    ...tenant(scope),
    kind: "credit_note",
    direction: "receivable",
    creditsInvoiceId: null,
  };
}

async function financeRole(tx: DbTx, scope: Scope) {
  await requireFinance(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw missing();
  return moduleScope(actor, "finance");
}

async function writeAccess(tx: DbTx, scope: Scope) {
  authorize(await financeRole(tx, scope), FINANCE_WRITE);
}

async function creditInvoice(tx: DbTx, scope: Scope, id: string) {
  const credit = await tx.financeInvoice.findFirst({
    where: { ...creditWhere(scope), id },
    select: creditSelect,
  });
  if (!credit) throw missing();
  return credit;
}

async function refundIntent(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  refundIntentId: string,
) {
  const intent = await tx.financeRefundIntent.findFirst({
    where: { ...tenant(scope), creditInvoiceId, id: refundIntentId },
  });
  if (!intent) throw missing();
  return intent;
}

function sortEvents<T extends { occurredAt: Date; status: string }>(
  events: T[],
) {
  return events.sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      eventOrder.indexOf(a.status) - eventOrder.indexOf(b.status),
  );
}

function isActive(status: string) {
  return activeStatuses.some((active) => active === status);
}

function usableCredit(credit: {
  status: string;
  entryId: string | null;
  counterpartyId: string | null;
}) {
  return (
    credit.status !== "void" &&
    credit.entryId !== null &&
    credit.counterpartyId !== null
  );
}

function nonnegative(value: bigint) {
  return value > 0n ? value : 0n;
}

/** The owning Finance view shows the retained evidence and live credit separately. */
export async function readFinanceRefundContext(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
): Promise<FinanceRefundContext> {
  const effective = await financeRole(tx, scope);
  authorize(effective, FINANCE_READ);
  const credit = await creditInvoice(tx, scope, creditInvoiceId);
  const intents = await tx.financeRefundIntent.findMany({
    where: { ...tenant(scope), creditInvoiceId: credit.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const events = intents.length
    ? await tx.financeRefundEvent.findMany({
        where: {
          ...tenant(scope),
          refundIntentId: { in: intents.map(({ id }) => id) },
        },
      })
    : [];
  const byIntent = new Map<string, typeof events>();
  for (const event of events) {
    const current = byIntent.get(event.refundIntentId);
    if (current) current.push(event);
    else byIntent.set(event.refundIntentId, [event]);
  }
  const open = !usableCredit(credit)
    ? 0n
    : nonnegative((await invoiceBalance(tx, scope, credit)).openAmountMicros);
  const active = intents.find((intent) => isActive(intent.status));
  return financeRefundContext.parse({
    creditInvoiceId: credit.id,
    currency: credit.currency,
    openMicros: open.toString(),
    reservedMicros: (active?.amountMicros ?? 0n).toString(),
    availableMicros: (active ? 0n : open).toString(),
    canManage: usableCredit(credit) && can(effective, FINANCE_WRITE),
    intents: intents.map((intent) => ({
      id: intent.id,
      creditInvoiceId: intent.creditInvoiceId,
      currency: intent.currency,
      amountMicros: intent.amountMicros.toString(),
      status: intent.status,
      reason: intent.reason,
      paymentId: intent.paymentId,
      externalReference: intent.externalReference,
      createdAt: intent.createdAt.toISOString(),
      updatedAt: intent.updatedAt.toISOString(),
      events: sortEvents(byIntent.get(intent.id) ?? []).map((event) => ({
        id: event.id,
        status: event.status,
        occurredAt: event.occurredAt.toISOString(),
        evidenceReference: event.evidenceReference ?? undefined,
        reason: event.reason ?? undefined,
        paymentId: event.paymentId ?? undefined,
        externalReference: event.externalReference ?? undefined,
      })),
    })),
  });
}

/** Only Finance-authorized Sales callers receive the status of their linked credits. */
export async function readSalesRefundProgress(
  tx: DbTx,
  scope: Scope,
  creditIds: readonly string[],
): Promise<Map<string, SalesRefundProgress>> {
  const result = new Map<string, SalesRefundProgress>();
  if (!creditIds.length) return result;
  try {
    authorize(await financeRole(tx, scope), FINANCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return result;
    throw error;
  }

  const credits = await tx.financeInvoice.findMany({
    where: { ...creditWhere(scope), id: { in: [...new Set(creditIds)] } },
    select: creditSelect,
  });
  if (!credits.length) return result;
  const [balances, intents] = await Promise.all([
    invoiceBalances(tx, scope, credits.filter(usableCredit)),
    tx.financeRefundIntent.findMany({
      where: {
        ...tenant(scope),
        creditInvoiceId: { in: credits.map(({ id }) => id) },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        creditInvoiceId: true,
        status: true,
        currency: true,
        amountMicros: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  const heldCredits = new Set(
    intents
      .filter(({ status }) => isActive(status))
      .map(({ creditInvoiceId }) => creditInvoiceId),
  );
  for (const { id } of credits)
    result.set(
      id,
      salesRefundProgress.parse({
        refundableAmountMicros: (heldCredits.has(id)
          ? 0n
          : nonnegative(balances.get(id)?.openAmountMicros ?? 0n)
        ).toString(),
        intents: [],
      }),
    );

  for (const intent of intents) {
    const view = result.get(intent.creditInvoiceId)!;
    view.intents.push(
      salesRefundProgress.shape.intents.element.parse({
        id: intent.id,
        status: intent.status,
        currency: intent.currency,
        amountMicros: intent.amountMicros.toString(),
        createdAt: intent.createdAt.toISOString(),
        settledAt:
          intent.status === "executed"
            ? intent.updatedAt.toISOString()
            : undefined,
      }),
    );
  }
  return result;
}

type Command = {
  requestId: string;
  requestHash: string;
};

function command(
  scope: Scope,
  creditInvoiceId: string,
  operation: string,
  input: { requestId: string },
  refundIntentId?: string,
): Command {
  return {
    requestId: input.requestId,
    requestHash: hash({
      operation,
      creditInvoiceId,
      refundIntentId,
      actor: scope.userId,
      input,
    }),
  };
}

function actionReceipt(
  creditInvoiceId: string,
  event: {
    refundIntentId: string;
    status: string;
    paymentId: string | null;
    occurredAt: Date;
  },
): FinanceRefundActionReceipt {
  return financeRefundActionReceipt.parse({
    refundIntentId: event.refundIntentId,
    creditInvoiceId,
    status: event.status,
    paymentId: event.paymentId,
    occurredAt: event.occurredAt.toISOString(),
  });
}

async function replay(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  cmd: Command,
): Promise<FinanceRefundActionReceipt | null> {
  const event = await tx.financeRefundEvent.findFirst({
    where: { ...tenant(scope), requestId: cmd.requestId },
  });
  if (!event) return null;
  if (event.requestHash !== cmd.requestHash)
    throw new DomainError("RETRY_CONFLICT", 409);
  return actionReceipt(creditInvoiceId, event);
}

type OutcomeEvidence = {
  paymentId?: string;
  externalReference?: string;
  evidenceReference?: string;
  reason?: string;
};

async function appendEvent(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  refundIntentId: string,
  status: FinanceRefundStatus,
  cmd: Command,
  evidence?: OutcomeEvidence,
) {
  const event = await tx.financeRefundEvent.create({
    data: {
      ...tenant(scope),
      id: randomUUID(),
      refundIntentId,
      actorId: scope.userId,
      status,
      ...cmd,
      ...evidence,
    },
  });
  await audit(tx, scope, `finance.refund.${status}`, refundIntentId, {
    creditInvoiceId,
    ...(evidence?.paymentId ? { paymentId: evidence.paymentId } : {}),
  });
  return actionReceipt(creditInvoiceId, event);
}

/** Prepare holds the chosen credit amount without creating a payment. */
export async function prepareFinanceRefund(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  raw: unknown,
): Promise<FinanceRefundActionReceipt> {
  await writeAccess(tx, scope);
  const input = financeRefundPrepareInput.parse(raw);
  const cmd = command(scope, creditInvoiceId, "prepare", input);
  const existing = await replay(tx, scope, creditInvoiceId, cmd);
  if (existing) return existing;

  const credit = await creditInvoice(tx, scope, creditInvoiceId);
  if (!usableCredit(credit)) throw unavailable();
  const active = await tx.financeRefundIntent.findFirst({
    where: {
      ...tenant(scope),
      creditInvoiceId: credit.id,
      status: { in: [...activeStatuses] },
    },
    select: { id: true },
  });
  if (active) throw new DomainError("FINANCE_REFUND_IN_PROGRESS", 409);
  const amountMicros = BigInt(input.amountMicros);
  if (
    parseAmount(
      formatMicros(amountMicros, credit.currency),
      credit.currency,
    ) !== amountMicros
  )
    throw new DomainError("MONEY_PRECISION_INVALID", 422);
  if (amountMicros > (await invoiceBalance(tx, scope, credit)).openAmountMicros)
    throw new DomainError("PAYMENT_OVER_ALLOCATED", 422);

  const id = randomUUID();
  await tx.financeRefundIntent.create({
    data: {
      id,
      ...tenant(scope),
      creditInvoiceId: credit.id,
      currency: credit.currency,
      amountMicros,
      status: "prepared",
      reason: input.reason,
      createdBy: scope.userId,
    },
  });
  return appendEvent(tx, scope, creditInvoiceId, id, "prepared", cmd);
}

export async function approveFinanceRefund(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  refundIntentId: string,
  raw: unknown,
): Promise<FinanceRefundActionReceipt> {
  await writeAccess(tx, scope);
  const input = financeRefundApproveInput.parse(raw);
  const cmd = command(scope, creditInvoiceId, "approve", input, refundIntentId);
  const existing = await replay(tx, scope, creditInvoiceId, cmd);
  if (existing) return existing;

  const intent = await refundIntent(tx, scope, creditInvoiceId, refundIntentId);
  if (intent.status !== "prepared") throw unavailable();
  const credit = await creditInvoice(tx, scope, creditInvoiceId);
  if (!usableCredit(credit)) throw unavailable();
  if (
    intent.amountMicros >
    (await invoiceBalance(tx, scope, credit)).openAmountMicros
  )
    throw new DomainError("PAYMENT_OVER_ALLOCATED", 422);
  await tx.financeRefundIntent.update({
    where: { id: intent.id },
    data: { status: "approved" },
  });
  return appendEvent(tx, scope, creditInvoiceId, intent.id, "approved", cmd);
}

const outcomeSourceStates: Record<
  FinanceRefundOutcomeInput["outcome"],
  readonly string[]
> = {
  unknown: ["approved"],
  failed: ["prepared", "approved", "unknown"],
  executed: ["approved", "unknown"],
};

/** See also the project-level unique key, held under the same scoped write lock. */
async function checkExternalReference(
  tx: DbTx,
  scope: Scope,
  externalReference: string,
) {
  const key = externalReference.toLowerCase();
  const [existing, previous] = await Promise.all([
    tx.financeRefundIntent.findFirst({
      where: { ...tenant(scope), externalReferenceKey: key },
      select: { id: true },
    }),
    tx.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM "FinancePayment" AS payment
        WHERE payment."workspaceId" = ${scope.workspaceId}::uuid
          AND payment."projectId" = ${scope.projectId}::uuid
          AND payment.direction = 'outgoing'
          AND payment.reference IS NOT NULL
          AND lower(btrim(payment.reference)) = ${key}
      ) AS found
    `,
  ]);
  if (existing || previous[0]?.found)
    throw new DomainError("FINANCE_REFUND_REFERENCE_CONFLICT", 409);
  return key;
}

/** Record external evidence only. Execution posts the one existing Finance payment atomically. */
export async function recordFinanceRefundOutcome(
  tx: DbTx,
  scope: Scope,
  creditInvoiceId: string,
  refundIntentId: string,
  raw: unknown,
): Promise<FinanceRefundActionReceipt> {
  await writeAccess(tx, scope);
  const input = financeRefundOutcomeInput.parse(raw);
  const cmd = command(scope, creditInvoiceId, "outcome", input, refundIntentId);
  const existing = await replay(tx, scope, creditInvoiceId, cmd);
  if (existing) return existing;

  const intent = await refundIntent(tx, scope, creditInvoiceId, refundIntentId);
  if (!outcomeSourceStates[input.outcome].includes(intent.status))
    throw unavailable();
  if (input.outcome !== "executed") {
    await tx.financeRefundIntent.update({
      where: { id: intent.id },
      data: { status: input.outcome },
    });
    return appendEvent(
      tx,
      scope,
      creditInvoiceId,
      intent.id,
      input.outcome,
      cmd,
      {
        evidenceReference: input.evidenceReference,
        reason: input.reason,
      },
    );
  }

  const credit = await creditInvoice(tx, scope, creditInvoiceId);
  if (!usableCredit(credit)) throw unavailable();
  const project = await tx.project.findFirst({
    where: { workspaceId: scope.workspaceId, id: scope.projectId },
    select: { timezone: true },
  });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: project?.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  if (
    input.paidOn < credit.issueDate.toISOString().slice(0, 10) ||
    input.paidOn > today
  )
    throw new DomainError("FINANCE_REFUND_DATE_INVALID", 422);
  const externalReferenceKey = await checkExternalReference(
    tx,
    scope,
    input.externalReference,
  );
  const { paymentId } = await recordConfirmedRefundPayment(tx, scope, {
    intentId: intent.id,
    invoiceId: credit.id,
    accountId: input.accountId,
    date: input.paidOn,
    currency: intent.currency,
    amountMicros: intent.amountMicros,
    reference: input.externalReference,
    rateOverride: input.rateOverride,
  });
  await tx.financeRefundIntent.update({
    where: { id: intent.id },
    data: {
      status: "executed",
      paymentId,
      externalReference: input.externalReference,
      externalReferenceKey,
    },
  });
  return appendEvent(tx, scope, creditInvoiceId, intent.id, "executed", cmd, {
    paymentId,
    externalReference: input.externalReference,
  });
}
