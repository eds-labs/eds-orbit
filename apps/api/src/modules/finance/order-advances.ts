import { createHash, randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  financeAdvanceActionInput,
  financeAdvanceDetailView,
  financeAdvanceReceiptInput,
  financeAdvanceReceiptView,
  type SalesAdvanceRequestRef,
} from "../../../../../packages/schemas/src/sales-order-advance.ts";
import { registeredSalesAdvanceRequest } from "../../platform/modules/contributions.ts";
import {
  F06_ADVANCE_PROFILE_VERSION,
  f06AdvanceProfileEnabled,
} from "../../platform/modules/f06-advance-profile.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  advancesConsumedByReceipt,
  assertAdvanceReceiptUnapplied,
} from "./advance-consumption.ts";
import { financeActive } from "./gate.ts";
import { reverseEntry } from "./ledger/reversal.ts";
import { formatMicros, parseAmount } from "./money.ts";
import {
  assertAdvanceSourceNotOrdinaryPayment,
  completedF06BankDate,
  f06BankReferencePosted,
  f06PostingAccounts,
  f06ReceiptAmounts,
  postOrLinkF06Receipt,
  renderF06AdvanceReceipt,
} from "./order-advances-profile.ts";

const currency = "EUR";
const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const projectScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

type ReceiptAmounts = ReturnType<typeof f06ReceiptAmounts>;
type Receipt = ReceiptAmounts & {
  id: string;
  sourceReference: string;
  valueDate: Date;
  documentNumber: string;
  originRequestId: string;
};
type Action = { requestId: string | null; kind: string; sequence: number };

const receiptMetadata = {
  id: true,
  originRequestId: true,
  sourceReference: true,
  valueDate: true,
  grossMicros: true,
  netMicros: true,
  taxMicros: true,
  documentNumber: true,
} as const;

const stateOf = (action?: Action) =>
  action?.kind === "reverse"
    ? "reversed"
    : action?.kind === "allocate"
      ? "assigned"
      : "unassigned";

function receiptView(receipt: Receipt, action?: Action) {
  const state = stateOf(action);
  return financeAdvanceReceiptView.parse({
    id: receipt.id,
    sourceReference: receipt.sourceReference,
    valueDate: receipt.valueDate.toISOString().slice(0, 10),
    currency,
    amount: formatMicros(receipt.grossMicros, currency),
    net: formatMicros(receipt.netMicros, currency),
    tax: formatMicros(receipt.taxMicros, currency),
    state,
    requestId: state === "assigned" ? action?.requestId : null,
    documentNumber: receipt.documentNumber,
  });
}

async function requireRequest(tx: DbTx, scope: Scope, requestId: string) {
  if (!f06AdvanceProfileEnabled(scope))
    throw new DomainError("FINANCE_ADVANCE_PROFILE_DISABLED", 404);
  const request = await registeredSalesAdvanceRequest()?.(tx, scope, requestId);
  if (
    !request ||
    request.workspaceId !== scope.workspaceId ||
    request.projectId !== scope.projectId ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION ||
    request.currency !== currency
  )
    throw new DomainError("FINANCE_ADVANCE_REQUEST_NOT_FOUND", 404);
  return request;
}

async function latestActions(tx: DbTx, scope: Scope, receiptIds: string[]) {
  if (!receiptIds.length) return new Map<string, Action>();
  const entries = await tx.financeAdvanceAction.findMany({
    where: { ...projectScope(scope), receiptId: { in: receiptIds } },
    orderBy: [{ receiptId: "asc" }, { sequence: "desc" }],
    distinct: ["receiptId"],
    select: { receiptId: true, requestId: true, kind: true, sequence: true },
  });
  return new Map(
    entries.map(({ receiptId, ...action }) => [receiptId, action]),
  );
}

async function receiptActivity(
  tx: DbTx,
  scope: Scope,
  request: SalesAdvanceRequestRef,
) {
  const receipts = await tx.financeAdvanceReceipt.findMany({
    where: {
      ...projectScope(scope),
      partnerId: request.partnerId,
      profileVersion: F06_ADVANCE_PROFILE_VERSION,
    },
    orderBy: [{ valueDate: "asc" }, { sourceReference: "asc" }, { id: "asc" }],
    select: receiptMetadata,
  });
  return {
    receipts,
    actions: await latestActions(
      tx,
      scope,
      receipts.map(({ id }) => id),
    ),
  };
}

/** Resolve only effective Finance assignments in the bank date/reference order. */
export async function effectiveFinanceAdvanceReceipts(
  tx: DbTx,
  scope: Scope,
  request: SalesAdvanceRequestRef,
) {
  const { receipts, actions } = await receiptActivity(tx, scope, request);
  return receipts.filter((receipt) => {
    const action = actions.get(receipt.id);
    return action?.kind === "allocate" && action.requestId === request.id;
  });
}

/** Internal aggregate for native Sales. Finance permissions protect details and mutations. */
export async function financeAdvanceBalance(
  tx: DbTx,
  scope: Scope,
  request: SalesAdvanceRequestRef,
) {
  if (
    !f06AdvanceProfileEnabled(scope) ||
    request.workspaceId !== scope.workspaceId ||
    request.projectId !== scope.projectId ||
    !request.current ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION ||
    request.currency !== currency ||
    !(await financeActive(tx, scope))
  )
    return null;

  const receipts = await effectiveFinanceAdvanceReceipts(tx, scope, request);
  const consumed = await advancesConsumedByReceipt(
    tx,
    scope,
    receipts.map(({ id }) => id),
  );
  const effectiveMicros = receipts.reduce(
    (sum, { grossMicros }) => sum + grossMicros,
    0n,
  );
  const appliedMicros = [...consumed.values()].reduce(
    (sum, { grossMicros }) => sum + grossMicros,
    0n,
  );
  if (appliedMicros > effectiveMicros)
    throw new DomainError("FINANCE_ADVANCE_APPLICATION_INVALID", 409);
  return { effectiveMicros, availableMicros: effectiveMicros - appliedMicros };
}

function visibleForRequest(
  receipt: Receipt,
  action: Action | undefined,
  request: SalesAdvanceRequestRef,
) {
  return (
    receipt.originRequestId === request.id ||
    action?.requestId === request.id ||
    stateOf(action) === "unassigned"
  );
}

export async function financeAdvanceDetail(
  tx: DbTx,
  scope: Scope,
  requestId: string,
) {
  const request = await requireRequest(tx, scope, requestId);
  const { receipts, actions } = await receiptActivity(tx, scope, request);
  return financeAdvanceDetailView.parse({
    receipts: receipts
      .filter((receipt) =>
        visibleForRequest(receipt, actions.get(receipt.id), request),
      )
      .map((receipt) => receiptView(receipt, actions.get(receipt.id))),
  });
}

export async function confirmFinanceAdvanceReceipt(
  tx: DbTx,
  scope: Scope,
  requestId: string,
  raw: unknown,
) {
  const request = await requireRequest(tx, scope, requestId);
  const input = financeAdvanceReceiptInput.parse(raw);
  const grossMicros = parseAmount(input.amount, currency);
  if (grossMicros <= 0n || grossMicros > 9_223_372_036_854_775_807n)
    throw new DomainError("FINANCE_ADVANCE_AMOUNT_INVALID", 422);
  const existingJournalId = input.existingJournalId?.toLowerCase();
  const confirmationHash = digest(
    JSON.stringify([
      request.id,
      request.partnerId,
      input.sourceReference,
      input.valueDate,
      grossMicros.toString(),
      input.currency,
      existingJournalId ?? null,
    ]),
  );
  const where = projectScope(scope);
  const prior = await tx.financeAdvanceReceipt.findFirst({
    where: { ...where, sourceReference: input.sourceReference },
    select: { ...receiptMetadata, confirmationHash: true },
  });
  if (prior) {
    if (prior.confirmationHash !== confirmationHash)
      throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);
    return receiptView(prior);
  }
  if (!request.current)
    throw new DomainError("FINANCE_ADVANCE_REQUEST_STALE", 409);
  const valueDate = completedF06BankDate(input.valueDate);
  if (
    await tx.financeAdvanceAction.findFirst({
      where: { ...where, reversalReference: input.sourceReference },
      select: { id: true },
    })
  )
    throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);

  const id = randomUUID();
  const accounts = await f06PostingAccounts(tx, scope);
  const amounts = f06ReceiptAmounts(grossMicros);
  const entry = await postOrLinkF06Receipt(tx, scope, {
    receiptId: id,
    sourceReference: input.sourceReference,
    partnerId: request.partnerId,
    valueDate: input.valueDate,
    amounts,
    accounts,
    ...(existingJournalId ? { existingJournalId } : {}),
  });
  const documentNumber = `F06-ANZ-${entry.number}`;
  const pdf = await renderF06AdvanceReceipt({
    number: documentNumber,
    profileVersion: F06_ADVANCE_PROFILE_VERSION,
    orderId: request.orderId,
    requestId: request.id,
    sourceReference: input.sourceReference,
    valueDate,
    journalNumber: entry.number,
    amounts,
  });
  const receipt = await tx.financeAdvanceReceipt.create({
    data: {
      id,
      ...where,
      ...amounts,
      valueDate,
      documentNumber,
      pdf: Uint8Array.from(pdf),
      originRequestId: request.id,
      partnerId: request.partnerId,
      bankAccountId: accounts.bank,
      sourceReference: input.sourceReference,
      confirmationHash,
      journalEntryId: entry.id,
      profileVersion: F06_ADVANCE_PROFILE_VERSION,
      sha256: digest(pdf),
      createdBy: scope.userId,
    },
    select: receiptMetadata,
  });
  await audit(tx, scope, "finance.advance.receipt.confirmed", receipt.id, {
    requestId: request.id,
    journalEntryId: entry.id,
    profileVersion: F06_ADVANCE_PROFILE_VERSION,
  });
  return receiptView(receipt);
}

export async function actOnFinanceAdvanceReceipt(
  tx: DbTx,
  scope: Scope,
  requestId: string,
  receiptId: string,
  raw: unknown,
) {
  const request = await requireRequest(tx, scope, requestId);
  const input = financeAdvanceActionInput.parse(raw);
  const where = projectScope(scope);
  const receipt = await tx.financeAdvanceReceipt.findFirst({
    where: {
      ...where,
      id: receiptId,
      partnerId: request.partnerId,
      profileVersion: F06_ADVANCE_PROFILE_VERSION,
    },
    select: { ...receiptMetadata, journalEntryId: true, bankAccountId: true },
  });
  if (!receipt) throw new DomainError("FINANCE_ADVANCE_RECEIPT_NOT_FOUND", 404);

  const requestHash = digest(
    JSON.stringify([
      request.id,
      receipt.id,
      input.kind,
      ...(input.kind === "reverse"
        ? [input.valueDate, input.reversalReference]
        : []),
    ]),
  );
  const replay = await tx.financeAdvanceAction.findFirst({
    where: { ...where, requestKey: input.requestKey },
  });
  if (replay) {
    if (replay.requestHash !== requestHash)
      throw new DomainError("FINANCE_ADVANCE_ACTION_CONFLICT", 409);
    return receiptView(receipt, replay);
  }

  const latest = (await latestActions(tx, scope, [receiptId])).get(receiptId);
  const state = stateOf(latest);
  if (state === "reversed")
    throw new DomainError("FINANCE_ADVANCE_ALREADY_REVERSED", 409);
  if (state === "assigned" && latest?.requestId !== request.id)
    throw new DomainError("FINANCE_ADVANCE_ALREADY_ASSIGNED", 409);

  if (input.kind !== "allocate")
    await assertAdvanceReceiptUnapplied(tx, scope, receiptId);

  let journalEntryId: string | null = null;
  let reversalReference: string | null = null;
  switch (input.kind) {
    case "allocate": {
      if (!request.current)
        throw new DomainError("FINANCE_ADVANCE_REQUEST_STALE", 409);
      if (state === "assigned")
        throw new DomainError("FINANCE_ADVANCE_ALREADY_ASSIGNED", 409);
      const balance = await financeAdvanceBalance(tx, scope, request);
      if (!balance)
        throw new DomainError("FINANCE_ADVANCE_REQUEST_NOT_FOUND", 404);
      if (
        balance.effectiveMicros + receipt.grossMicros >
        request.orderGrossMicros
      )
        throw new DomainError("FINANCE_ADVANCE_ALLOCATION_EXCEEDS_ORDER", 409);
      break;
    }
    case "deallocate":
      if (state !== "assigned")
        throw new DomainError("FINANCE_ADVANCE_NOT_ASSIGNED", 409);
      break;
    case "reverse": {
      if (
        state === "unassigned" &&
        receipt.originRequestId !== request.id &&
        latest?.requestId !== request.id
      )
        throw new DomainError("FINANCE_ADVANCE_RECEIPT_NOT_FOUND", 404);
      completedF06BankDate(input.valueDate);
      reversalReference = input.reversalReference;
      await assertAdvanceSourceNotOrdinaryPayment(
        tx,
        scope,
        receipt.bankAccountId,
        reversalReference,
      );
      const [confirmed, reversed, posted] = await Promise.all([
        tx.financeAdvanceReceipt.findFirst({
          where: { ...where, sourceReference: reversalReference },
          select: { id: true },
        }),
        tx.financeAdvanceAction.findFirst({
          where: { ...where, reversalReference },
          select: { id: true },
        }),
        f06BankReferencePosted(tx, scope, reversalReference),
      ]);
      if (confirmed || reversed || posted)
        throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);
      const entry = await reverseEntry(
        tx,
        scope,
        receipt.journalEntryId,
        `F06-Testrückbuchung ${reversalReference} / ${receipt.documentNumber}`,
        input.valueDate,
      );
      journalEntryId = entry.id;
      break;
    }
  }

  const action = await tx.financeAdvanceAction.create({
    data: {
      id: randomUUID(),
      ...where,
      receiptId,
      sequence: (latest?.sequence ?? 0) + 1,
      requestId: request.id,
      kind: input.kind,
      requestKey: input.requestKey,
      requestHash,
      journalEntryId,
      reversalReference,
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, `finance.advance.receipt.${input.kind}`, receiptId, {
    requestId: request.id,
    actionId: action.id,
    journalEntryId,
  });
  return receiptView(receipt, action);
}

export async function readFinanceAdvanceReceiptPdf(
  tx: DbTx,
  scope: Scope,
  requestId: string,
  receiptId: string,
) {
  const request = await requireRequest(tx, scope, requestId);
  const receipt = await tx.financeAdvanceReceipt.findFirst({
    where: {
      ...projectScope(scope),
      id: receiptId,
      partnerId: request.partnerId,
      profileVersion: F06_ADVANCE_PROFILE_VERSION,
    },
    select: { ...receiptMetadata, pdf: true, sha256: true },
  });
  if (
    !receipt ||
    !visibleForRequest(
      receipt,
      (await latestActions(tx, scope, [receiptId])).get(receiptId),
      request,
    )
  )
    throw new DomainError("FINANCE_ADVANCE_RECEIPT_NOT_FOUND", 404);
  const pdf = Buffer.from(receipt.pdf);
  if (digest(pdf) !== receipt.sha256)
    throw new DomainError("FINANCE_ADVANCE_PDF_INTEGRITY", 503);
  return {
    pdf,
    documentNumber: receipt.documentNumber,
    sha256: receipt.sha256,
  };
}
