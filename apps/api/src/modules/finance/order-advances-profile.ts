import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { randomUUID } from "node:crypto";
import { DomainError } from "../../shared.ts";
import { renderTechnicalPdf } from "../../platform/documents/technical-pdf.ts";
import {
  F06_TEST_CUSTOMER_NAME,
  F06_TEST_ISSUER_NAME,
  f06AdvanceProfileEnabled,
} from "../../platform/modules/f06-advance-profile.ts";
import { localOf } from "../../platform/time/zoned-time.ts";
import { postEntry, isoDate } from "./ledger/post.ts";
import type { DraftLine } from "./ledger/posting.ts";
import { formatMicros, roundHalfEven } from "./money.ts";
import { readFinanceSettings } from "./settings.ts";

const currency = "EUR";
const accounts = {
  bank: {
    code: "F06-BANK",
    name: "F06 Testbank",
    type: "asset",
    paymentAccount: true,
    currency,
  },
  advance: {
    code: "F06-ADVANCES",
    name: "F06 Erhaltene Kundenanzahlungen",
    type: "liability",
    paymentAccount: false,
    currency: null,
  },
  tax: {
    code: "F06-VAT",
    name: "F06 Umsatzsteuer",
    type: "liability",
    paymentAccount: false,
    currency: null,
  },
  revenue: {
    code: "F06-REVENUE",
    name: "F06 Erlöse",
    type: "income",
    paymentAccount: false,
    currency: null,
  },
} as const;

async function resolveTestAccount(
  tx: DbTx,
  scope: Scope,
  spec: (typeof accounts)[keyof typeof accounts],
) {
  const existing = await tx.financeAccount.findUnique({
    where: { projectId_code: { projectId: scope.projectId, code: spec.code } },
  });
  if (!existing) {
    return (
      await tx.financeAccount.create({
        data: {
          id: randomUUID(),
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          ...spec,
        },
      })
    ).id;
  }
  if (
    existing.archivedAt ||
    existing.type !== spec.type ||
    existing.role !== null ||
    existing.paymentAccount !== spec.paymentAccount ||
    existing.currency !== spec.currency
  )
    throw new DomainError("FINANCE_ADVANCE_TEST_ACCOUNT_INVALID", 409);
  return existing.id;
}

/** Read-only ledger readiness for the pinned synthetic EUR profile. */
export async function f06AdvanceLedgerReady(tx: DbTx, scope: Scope) {
  const { settings } = await readFinanceSettings(tx, scope);
  return settings.baseCurrency === currency;
}

export async function f06PostingAccounts(tx: DbTx, scope: Scope) {
  if (!(await f06AdvanceLedgerReady(tx, scope)))
    throw new DomainError("FINANCE_ADVANCE_EUR_LEDGER_REQUIRED", 409);
  return {
    bank: await resolveTestAccount(tx, scope, accounts.bank),
    advance: await resolveTestAccount(tx, scope, accounts.advance),
    tax: await resolveTestAccount(tx, scope, accounts.tax),
  };
}

export async function f06InvoicePostingAccounts(tx: DbTx, scope: Scope) {
  const chart = await f06PostingAccounts(tx, scope);
  return {
    ...chart,
    revenue: await resolveTestAccount(tx, scope, accounts.revenue),
  };
}

/** A final F06 bank movement has a value date in the German profile's current day or past. */
export function completedF06BankDate(valueDate: string): Date {
  const date = isoDate(valueDate);
  if (valueDate > localOf(new Date(), "Europe/Berlin").slice(0, 10))
    throw new DomainError("FINANCE_ADVANCE_VALUE_DATE_IN_FUTURE", 422);
  return date;
}

export function f06ReceiptAmounts(grossMicros: bigint) {
  // Gross is an exact whole-cent amount. The denominator 119 cannot place
  // its net at a half-cent or within a micro of one.
  const netMicros = roundHalfEven((grossMicros * 100n) / 119n, 2);
  return { grossMicros, netMicros, taxMicros: grossMicros - netMicros };
}

type ReceiptAmounts = ReturnType<typeof f06ReceiptAmounts>;
type PostingAccounts = Awaited<ReturnType<typeof f06PostingAccounts>>;
export type F06BankIdentity = { sourceReference: string; partnerId: string };

const marker = "F06-Testbank ";
const testBankMemoPrefix = ({
  sourceReference,
}: Pick<F06BankIdentity, "sourceReference">) =>
  `${marker}${JSON.stringify(sourceReference)} / `;
const testBankSource = (
  identity: Pick<F06BankIdentity, "sourceReference">,
) => ({
  startsWith: testBankMemoPrefix(identity).replace(/[\\_%]/g, "\\$&"),
});
export const f06TestBankMemo = (identity: F06BankIdentity) =>
  testBankMemoPrefix(identity) + identity.partnerId;

export async function f06BankReferencePosted(
  tx: DbTx,
  scope: Scope,
  sourceReference: string,
) {
  return Boolean(
    await tx.financeJournalEntry.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        memo: testBankSource({ sourceReference }),
      },
      select: { id: true },
    }),
  );
}

export async function assertAdvanceSourceNotOrdinaryPayment(
  tx: DbTx,
  scope: Scope,
  bankAccountId: string,
  sourceReference: string,
) {
  const claimed = await tx.financePayment.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      accountId: bankAccountId,
      currency,
      reference: sourceReference,
    },
    select: { id: true },
  });
  if (claimed) throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);
}

export async function assertOrdinaryPaymentNotAdvanceSource(
  tx: DbTx,
  scope: Scope,
  bankAccountId: string,
  sourceReference: string,
) {
  if (!f06AdvanceProfileEnabled(scope)) return;
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const reversal = await tx.financeAdvanceAction.findFirst({
    where: { ...tenant, reversalReference: sourceReference },
    select: { receiptId: true },
  });
  const captured = await tx.financeAdvanceReceipt.findFirst({
    where: {
      ...tenant,
      bankAccountId,
      OR: [
        { sourceReference },
        ...(reversal ? [{ id: reversal.receiptId }] : []),
      ],
    },
    select: { id: true },
  });
  if (captured) throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);

  // A previously marked native adjustment might await its receipt binding.
  const entries = await tx.financeJournalEntry.findMany({
    where: {
      ...tenant,
      sourceType: "manual",
      kind: "adjustment",
      memo: testBankSource({ sourceReference }),
    },
    select: { id: true },
  });
  if (
    entries.length &&
    (await tx.financeJournalLine.findFirst({
      where: {
        ...tenant,
        accountId: bankAccountId,
        side: "debit",
        currency,
        entryId: { in: entries.map(({ id }) => id) },
      },
      select: { id: true },
    }))
  )
    throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);
}

function f06ReceiptLines(
  accounts: PostingAccounts,
  valueDate: string,
  amounts: ReceiptAmounts,
): DraftLine[] {
  const line = (
    accountId: string,
    side: DraftLine["side"],
    amountMicros: bigint,
  ): DraftLine => ({
    accountId,
    side,
    amountMicros,
    currency,
    baseAmountMicros: amountMicros,
    fxRate: "1",
    rateDate: valueDate,
    rateSource: "identity",
  });
  const expected = [
    line(accounts.bank, "debit", amounts.grossMicros),
    line(accounts.advance, "credit", amounts.netMicros),
  ];
  if (amounts.taxMicros > 0n)
    expected.push(line(accounts.tax, "credit", amounts.taxMicros));
  return expected;
}

function readTestBankMemo(memo: string): F06BankIdentity | null {
  const end = memo.lastIndexOf(" / ");
  if (end < marker.length) return null;
  try {
    const sourceReference: unknown = JSON.parse(memo.slice(marker.length, end));
    const partnerId = memo.slice(end + 3);
    if (
      typeof sourceReference !== "string" ||
      sourceReference.trim() !== sourceReference ||
      !sourceReference.length ||
      sourceReference.length > 128 ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(partnerId)
    )
      return null;
    const identity = { sourceReference, partnerId };
    return f06TestBankMemo(identity) === memo ? identity : null;
  } catch {
    return null;
  }
}

/** Protects the reserved reference when a synthetic bank movement is booked before confirmation. */
export async function assertNewF06TestBankPosting(
  tx: DbTx,
  scope: Scope,
  entry: { memo?: string; kind: string; valueDate: string; lines: DraftLine[] },
) {
  if (!entry.memo?.startsWith(marker)) return;
  if (!f06AdvanceProfileEnabled(scope))
    throw new DomainError("FINANCE_ADVANCE_PROFILE_DISABLED", 404);

  const identity = readTestBankMemo(entry.memo);
  if (!identity || entry.kind !== "adjustment")
    throw new DomainError("FINANCE_ADVANCE_TEST_BANK_MARKER_INVALID", 422);
  completedF06BankDate(entry.valueDate);

  const { workspaceId, projectId } = scope;
  const [booked, reversed, partner] = await Promise.all([
    f06BankReferencePosted(tx, scope, identity.sourceReference),
    tx.financeAdvanceAction.findFirst({
      where: {
        workspaceId,
        projectId,
        reversalReference: identity.sourceReference,
      },
      select: { id: true },
    }),
    tx.financeCounterparty.findFirst({
      where: { workspaceId, projectId, id: identity.partnerId },
      select: { id: true },
    }),
  ]);
  if (booked || reversed)
    throw new DomainError("FINANCE_ADVANCE_SOURCE_CONFLICT", 409);
  if (!partner)
    throw new DomainError("FINANCE_ADVANCE_TEST_BANK_MARKER_INVALID", 422);

  const chart = await f06PostingAccounts(tx, scope);
  await assertAdvanceSourceNotOrdinaryPayment(
    tx,
    scope,
    chart.bank,
    identity.sourceReference,
  );
  const gross = entry.lines.find(
    ({ accountId, side }) => accountId === chart.bank && side === "debit",
  );
  if (!gross || gross.amountMicros <= 0n || gross.amountMicros % 10_000n !== 0n)
    throw new DomainError("FINANCE_ADVANCE_JOURNAL_MISMATCH", 409);
  const expected = f06ReceiptLines(
    chart,
    entry.valueDate,
    f06ReceiptAmounts(gross.amountMicros),
  );
  if (
    entry.lines.length !== expected.length ||
    !expected.every((target) =>
      entry.lines.some(
        (line) =>
          line.accountId === target.accountId &&
          line.side === target.side &&
          line.currency === target.currency &&
          line.amountMicros === target.amountMicros &&
          line.baseAmountMicros === target.baseAmountMicros &&
          line.rateDate === target.rateDate &&
          line.fxRate === target.fxRate &&
          line.rateSource === target.rateSource &&
          !line.categoryId &&
          !line.costCenterId,
      ),
    )
  )
    throw new DomainError("FINANCE_ADVANCE_JOURNAL_MISMATCH", 409);
}

export async function postOrLinkF06Receipt(
  tx: DbTx,
  scope: Scope,
  input: F06BankIdentity & {
    receiptId: string;
    valueDate: string;
    amounts: ReceiptAmounts;
    accounts: PostingAccounts;
    existingJournalId?: string;
  },
) {
  await assertAdvanceSourceNotOrdinaryPayment(
    tx,
    scope,
    input.accounts.bank,
    input.sourceReference,
  );
  const expected = f06ReceiptLines(
    input.accounts,
    input.valueDate,
    input.amounts,
  );
  const { workspaceId, projectId } = scope;
  const manual = await tx.financeJournalEntry.findMany({
    where: {
      workspaceId,
      projectId,
      sourceType: "manual",
      kind: "adjustment",
      memo: testBankSource(input),
    },
    take: 2,
  });
  if (!input.existingJournalId) {
    if (manual.length > 0)
      throw new DomainError("FINANCE_ADVANCE_EXISTING_JOURNAL_REQUIRED", 409);
    return postEntry(tx, scope, {
      kind: "receipt",
      entryDate: input.valueDate,
      sourceType: "f06_order_advance",
      sourceId: input.receiptId,
      memo: f06TestBankMemo(input),
      lines: expected,
    });
  }

  const [entry] = manual;
  if (
    manual.length !== 1 ||
    !entry ||
    entry.id !== input.existingJournalId ||
    entry.memo !== f06TestBankMemo(input) ||
    entry.status !== "posted" ||
    entry.sourceId ||
    entry.documentId ||
    entry.reversalOfId ||
    entry.reversedById ||
    entry.entryDate.getTime() !== isoDate(input.valueDate).getTime()
  )
    throw new DomainError("FINANCE_ADVANCE_JOURNAL_MISMATCH", 409);

  const [linked, lines] = await Promise.all([
    tx.financeAdvanceReceipt.findFirst({
      where: { workspaceId, projectId, journalEntryId: entry.id },
      select: { id: true },
    }),
    tx.financeJournalLine.findMany({
      where: { workspaceId, projectId, entryId: entry.id },
    }),
  ]);
  if (
    linked ||
    lines.length !== expected.length ||
    !expected.every((target) =>
      lines.some(
        (actual) =>
          actual.accountId === target.accountId &&
          actual.side === target.side &&
          actual.currency === target.currency &&
          actual.amountMicros === target.amountMicros &&
          actual.baseAmountMicros === target.baseAmountMicros &&
          actual.fxRate.equals(1) &&
          actual.rateDate.toISOString().slice(0, 10) === target.rateDate &&
          actual.rateSource === target.rateSource &&
          !actual.categoryId &&
          !actual.costCenterId,
      ),
    )
  )
    throw new DomainError("FINANCE_ADVANCE_JOURNAL_MISMATCH", 409);

  return { id: entry.id, number: entry.number };
}

export function renderF06AdvanceReceipt(input: {
  number: string;
  profileVersion: string;
  orderId: string;
  requestId: string;
  sourceReference: string;
  valueDate: Date;
  journalNumber: string;
  amounts: ReceiptAmounts;
}) {
  const amount = (micros: bigint) =>
    `${formatMicros(micros, currency)} ${currency}`;
  return renderTechnicalPdf({
    language: "de-DE",
    heading: "TESTBELEG · Anzahlungsbeleg",
    subtitle: "Synthetischer Entwicklungstest F06",
    issuer: F06_TEST_ISSUER_NAME,
    generatedAt: input.valueDate.toISOString(),
    revision: input.profileVersion,
    identity: [
      { label: "Testbeleg", value: input.number },
      { label: "Kunde", value: F06_TEST_CUSTOMER_NAME },
      { label: "Kundenauftrag", value: input.orderId },
      { label: "Anforderung", value: input.requestId },
      { label: "Bankreferenz", value: input.sourceReference },
      {
        label: "Eingangsdatum",
        value: input.valueDate.toISOString().slice(0, 10),
      },
      { label: "Testjournal", value: input.journalNumber },
    ],
    sections: [
      {
        title: "Testbeträge",
        rows: [
          { label: "Netto", value: amount(input.amounts.netMicros) },
          {
            label: "Umsatzsteuer 19 %",
            value: amount(input.amounts.taxMicros),
          },
          { label: "Brutto", value: amount(input.amounts.grossMicros) },
        ],
      },
    ],
  });
}
