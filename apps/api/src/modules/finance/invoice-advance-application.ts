import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceAdvanceApplication,
  type SalesAdvanceRequestRef,
  type SalesInvoiceAdvanceApplication,
} from "../../../../../packages/schemas/src/sales-order-advance.ts";
import { registeredSalesAdvanceRequest } from "../../platform/modules/contributions.ts";
import {
  F06_ADVANCE_PROFILE_VERSION,
  f06AdvanceProfileEnabled,
} from "../../platform/modules/f06-advance-profile.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  advancesConsumedByReceipt,
  F06_APPLIED_ADVANCE_SOURCE,
  noAdvance,
  type AdvanceAmounts,
} from "./advance-consumption.ts";
import { requireFinance } from "./gate.ts";
import { systemAccounts } from "./ledger/accounts.ts";
import { isoDate, postEntry } from "./ledger/post.ts";
import type { DraftLine } from "./ledger/posting.ts";
import { formatMicros, parseAmount } from "./money.ts";
import { effectiveFinanceAdvanceReceipts } from "./order-advances.ts";
import { f06PostingAccounts } from "./order-advances-profile.ts";
import type { BookingInput } from "./invoices.ts";
import { refreshInvoiceStatus } from "./payments.ts";

const currency = "EUR";
const cent = 10_000n;
const scopeIds = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () =>
  new DomainError("FINANCE_ADVANCE_APPLICATION_UNAVAILABLE", 409);
const invalid = () =>
  new DomainError("FINANCE_ADVANCE_APPLICATION_INVALID", 409);

export type SalesInvoiceAdvanceSource = {
  request: SalesAdvanceRequestRef;
  counterpartyId: string;
  currency: "EUR";
  netMicros: bigint;
  taxMicros: bigint;
  issueDate: string;
};
type FrozenAdvancePlan = {
  source: SalesInvoiceAdvanceSource;
  expected: SalesInvoiceAdvanceApplication;
};

function amountView({ netMicros, taxMicros, grossMicros }: AdvanceAmounts) {
  return {
    net: formatMicros(netMicros, currency),
    tax: formatMicros(taxMicros, currency),
    gross: formatMicros(grossMicros, currency),
  };
}

function microsOf({
  net,
  tax,
  gross,
}: SalesInvoiceAdvanceApplication["applied"]): AdvanceAmounts {
  return {
    netMicros: parseAmount(net, currency),
    taxMicros: parseAmount(tax, currency),
    grossMicros: parseAmount(gross, currency),
  };
}

/** One exact division and one cumulative half-even rounding to the profile's whole cents. */
function cumulativeNet(grossApplied: bigint, receipt: AdvanceAmounts) {
  const numerator = grossApplied * receipt.netMicros;
  const divisor = receipt.grossMicros * cent;
  const cents = numerator / divisor;
  const twiceRemainder = (numerator % divisor) * 2n;
  const roundUp =
    twiceRemainder > divisor ||
    (twiceRemainder === divisor && cents % 2n !== 0n);
  return (cents + (roundUp ? 1n : 0n)) * cent;
}

function applicationPart(
  receipt: AdvanceAmounts,
  used: AdvanceAmounts,
  grossMicros: bigint,
): AdvanceAmounts {
  const netMicros =
    cumulativeNet(used.grossMicros + grossMicros, receipt) - used.netMicros;
  const taxMicros = grossMicros - netMicros;
  if (
    netMicros < 0n ||
    taxMicros < 0n ||
    used.netMicros + netMicros > receipt.netMicros ||
    used.taxMicros + taxMicros > receipt.taxMicros
  )
    throw invalid();
  return { grossMicros, netMicros, taxMicros };
}

/** Resolve the credit preview for one released, versioned Sales source. No value is reserved here. */
export async function planSalesInvoiceAdvance(
  tx: DbTx,
  scope: Scope,
  source: SalesInvoiceAdvanceSource,
): Promise<SalesInvoiceAdvanceApplication> {
  if (!f06AdvanceProfileEnabled(scope) || source.currency !== currency)
    throw unavailable();
  await requireFinance(tx, scope);
  const request = await registeredSalesAdvanceRequest()?.(
    tx,
    scope,
    source.request.id,
  );
  if (
    !request?.current ||
    request.workspaceId !== scope.workspaceId ||
    request.projectId !== scope.projectId ||
    request.orderId !== source.request.orderId ||
    request.orderVersion !== source.request.orderVersion ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION ||
    request.currency !== currency ||
    request.partnerId !== source.counterpartyId
  )
    throw unavailable();

  const { netMicros, taxMicros } = source;
  const grossMicros = netMicros + taxMicros;
  if (
    netMicros <= 0n ||
    taxMicros < 0n ||
    netMicros % cent ||
    taxMicros % cent ||
    grossMicros > request.orderGrossMicros
  )
    throw invalid();
  const issueDate = isoDate(source.issueDate);
  const receipts = (
    await effectiveFinanceAdvanceReceipts(tx, scope, request)
  ).filter(({ valueDate }) => valueDate <= issueDate);
  const usedByReceipt = await advancesConsumedByReceipt(
    tx,
    scope,
    receipts.map(({ id }) => id),
  );
  const sources: SalesInvoiceAdvanceApplication["sources"] = [];
  let applied: AdvanceAmounts = { ...noAdvance };
  for (const receipt of receipts) {
    const used = usedByReceipt.get(receipt.id) ?? noAdvance;
    const available = receipt.grossMicros - used.grossMicros;
    if (available < 0n) throw invalid();
    const demand = grossMicros - applied.grossMicros;
    if (!demand) break;
    if (!available) continue;
    const part = applicationPart(
      receipt,
      used,
      available < demand ? available : demand,
    );
    applied = {
      grossMicros: applied.grossMicros + part.grossMicros,
      netMicros: applied.netMicros + part.netMicros,
      taxMicros: applied.taxMicros + part.taxMicros,
    };
    sources.push({
      receiptId: receipt.id,
      documentNumber: receipt.documentNumber,
      valueDate: receipt.valueDate.toISOString().slice(0, 10),
      applied: amountView(part),
    });
  }
  return salesInvoiceAdvanceApplication.parse({
    profileVersion: F06_ADVANCE_PROFILE_VERSION,
    currency,
    total: amountView({ netMicros, taxMicros, grossMicros }),
    applied: amountView(applied),
    remaining: amountView({
      netMicros: netMicros - applied.netMicros,
      taxMicros: taxMicros - applied.taxMicros,
      grossMicros: grossMicros - applied.grossMicros,
    }),
    sources,
  });
}

/** Bind an immutable customer-facing plan to the actual Finance invoice and live receipt balances. */
export async function revalidateSalesInvoiceAdvance(
  tx: DbTx,
  scope: Scope,
  advance: FrozenAdvancePlan,
  document: BookingInput,
) {
  const { source, expected } = advance;
  if (
    document.kind !== "invoice" ||
    document.direction !== "receivable" ||
    document.paid ||
    document.currency !== source.currency ||
    document.counterpartyId !== source.counterpartyId ||
    document.issueDate !== source.issueDate ||
    document.lines.reduce(
      (net, { amount }) => net + parseAmount(amount, currency),
      0n,
    ) !== source.netMicros ||
    document.lines.reduce(
      (tax, line) => tax + parseAmount(line.tax, currency),
      0n,
    ) !== source.taxMicros
  )
    throw invalid();
  const current = await planSalesInvoiceAdvance(tx, scope, source);
  if (hash(current) !== hash(expected))
    throw new DomainError("FINANCE_ADVANCE_APPLICATION_CHANGED", 409);
}

async function assertReceiptPostingAccounts(
  tx: DbTx,
  scope: Scope,
  chart: Awaited<ReturnType<typeof f06PostingAccounts>>,
  receiptIds: string[],
) {
  const tenant = scopeIds(scope);
  const receipts = await tx.financeAdvanceReceipt.findMany({
    where: { ...tenant, id: { in: receiptIds } },
    select: { journalEntryId: true, netMicros: true, taxMicros: true },
  });
  const lines = await tx.financeJournalLine.findMany({
    where: {
      ...tenant,
      entryId: { in: receipts.map(({ journalEntryId }) => journalEntryId) },
      side: "credit",
    },
    select: { entryId: true, accountId: true, amountMicros: true },
  });
  const matches = (entryId: string, accountId: string, amountMicros: bigint) =>
    lines.some(
      (line) =>
        line.entryId === entryId &&
        line.accountId === accountId &&
        line.amountMicros === amountMicros,
    );
  if (
    receipts.length !== receiptIds.length ||
    receipts.some(
      ({ journalEntryId, netMicros, taxMicros }) =>
        !matches(journalEntryId, chart.advance, netMicros) ||
        (taxMicros > 0n && !matches(journalEntryId, chart.tax, taxMicros)),
    )
  )
    throw new DomainError("FINANCE_ADVANCE_POSTING_ACCOUNTS_CHANGED", 409);
}

export async function bookSalesInvoiceAdvance(
  tx: DbTx,
  scope: Scope,
  invoiceId: string,
  advance: FrozenAdvancePlan,
) {
  const { source, expected } = advance;
  const { grossMicros, netMicros, taxMicros } = microsOf(expected.applied);
  if (!grossMicros) return;

  const chart = await f06PostingAccounts(tx, scope);
  await assertReceiptPostingAccounts(
    tx,
    scope,
    chart,
    expected.sources.map(({ receiptId }) => receiptId),
  );
  const roles = await systemAccounts(tx, scope);
  const line = (
    accountId: string,
    side: DraftLine["side"],
    amountMicros: bigint,
  ): DraftLine => ({
    accountId,
    side,
    currency,
    amountMicros,
    baseAmountMicros: amountMicros,
    fxRate: "1",
    rateDate: source.issueDate,
    rateSource: "identity",
  });
  const lines = [line(roles.receivables, "credit", grossMicros)];
  if (netMicros) lines.push(line(chart.advance, "debit", netMicros));
  if (taxMicros) lines.push(line(chart.tax, "debit", taxMicros));
  const entry = await postEntry(tx, scope, {
    kind: "adjustment",
    entryDate: source.issueDate,
    sourceType: F06_APPLIED_ADVANCE_SOURCE,
    sourceId: invoiceId,
    memo: "F06 Test-Schlussrechnung · Verrechnung",
    lines,
  });
  await tx.financeAdvanceApplication.createMany({
    data: expected.sources.map(({ receiptId, applied }) => ({
      id: randomUUID(),
      ...scopeIds(scope),
      receiptId,
      requestId: source.request.id,
      invoiceId,
      journalEntryId: entry.id,
      createdBy: scope.userId,
      ...microsOf(applied),
    })),
  });
  await refreshInvoiceStatus(tx, scope, invoiceId, source.issueDate);
  await audit(tx, scope, "finance.advance.invoice_applied", invoiceId, {
    requestId: source.request.id,
    journalEntryId: entry.id,
    sourceCount: expected.sources.length,
  });
}
