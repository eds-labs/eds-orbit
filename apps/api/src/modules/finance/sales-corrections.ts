import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { isF06FinalInvoice } from "./advance-consumption.ts";
import { allocationSchema } from "./common.ts";
import { requireFinance } from "./gate.ts";
import { bookingInput, createInvoice } from "./invoices.ts";
import { CURRENCY_DECIMALS, formatMicros, isCurrency } from "./money.ts";
import { readInvoiceSettlementLedger } from "./payments.ts";
import { FINANCE_READ, FINANCE_WRITE } from "./permissions.ts";

const correctionPosting = z.strictObject({
  salesInvoiceId: z.uuid(),
  correctionId: z.uuid(),
  number: z.string().trim().min(1).max(78),
  issueDate: z.iso.date(),
  lines: z
    .array(
      z.strictObject({
        originalPosition: z.number().int().nonnegative(),
        description: z.string().trim().min(1).max(500),
        netMicros: z.bigint().nonnegative(),
        taxMicros: z.bigint().nonnegative(),
        categoryId: z.uuid(),
      }),
    )
    .min(1)
    .max(200),
});

type CorrectionLine = z.output<typeof correctionPosting>["lines"][number];

async function authorizeCorrectionFinance(
  tx: DbTx,
  s: Scope,
  permission: typeof FINANCE_READ,
) {
  await requireFinance(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "finance"), permission);
}

export function assertSalesInvoiceCorrectionRead(tx: DbTx, s: Scope) {
  return authorizeCorrectionFinance(tx, s, FINANCE_READ);
}

function historicalCategoryAccounts(
  journal: Array<{ categoryId: string | null; accountId: string }>,
) {
  const historical = new Map<string, string | null>();
  for (const { categoryId, accountId } of journal) {
    if (!categoryId) continue;
    const current = historical.get(categoryId);
    historical.set(
      categoryId,
      current === undefined || current === accountId ? accountId : null,
    );
  }
  return historical;
}

function allocatedCostCenters(allocation: unknown) {
  if (allocation === null || (Array.isArray(allocation) && !allocation.length))
    return [];
  const parsed = allocationSchema.safeParse(allocation);
  return parsed.success
    ? parsed.data.map(({ costCenterId }) => costCenterId)
    : null;
}

async function correctionTarget(tx: DbTx, s: Scope, salesInvoiceId: string) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const [issued, handoff] = await Promise.all([
    tx.financeIssuedInvoice.findFirst({
      where: { ...tenant, id: salesInvoiceId },
      select: { invoiceId: true },
    }),
    tx.financeDocumentHandoff.findFirst({
      where: {
        ...tenant,
        sourceModule: "sales",
        sourceDocumentId: salesInvoiceId,
      },
      select: { invoiceId: true },
    }),
  ]);
  if (!issued?.invoiceId || (handoff && handoff.invoiceId !== issued.invoiceId))
    throw new DomainError("SALES_CORRECTION_FINANCE_UNAVAILABLE", 409);
  const invoice = await tx.financeInvoice.findFirst({
    where: {
      ...tenant,
      id: issued.invoiceId,
      kind: "invoice",
      direction: "receivable",
      status: { not: "void" },
    },
  });
  if (!invoice?.entryId || !invoice.counterpartyId)
    throw new DomainError("SALES_CORRECTION_FINANCE_UNAVAILABLE", 409);
  if (await isF06FinalInvoice(tx, s, invoice.entryId))
    throw new DomainError("FINANCE_ADVANCE_INVOICE_CORRECTION_REQUIRED", 409);

  const [lines, ledger, previous, journal] = await Promise.all([
    tx.financeInvoiceLine.findMany({
      where: { ...tenant, invoiceId: invoice.id },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: {
        description: true,
        amountMicros: true,
        taxMicros: true,
        categoryId: true,
        allocation: true,
      },
    }),
    readInvoiceSettlementLedger(tx, s, [invoice], { includeHistory: true }),
    tx.salesInvoiceCorrection.findMany({
      where: { ...tenant, financeInvoiceId: invoice.id },
      select: { id: true, issueDate: true, appliedCreditInvoiceId: true },
    }),
    tx.financeJournalLine.findMany({
      where: { ...tenant, entryId: invoice.entryId, categoryId: { not: null } },
      select: { categoryId: true, accountId: true },
    }),
  ]);
  const balance = ledger.balances.get(invoice.id);
  if (!balance) throw new DomainError("FINANCE_INVOICE_POSTING_INVALID", 409);

  const historical = historicalCategoryAccounts(journal);
  const centers = lines.map(({ allocation }) =>
    allocatedCostCenters(allocation),
  );
  const historicalAccountIds = [...new Set(historical.values())].filter(
    (id): id is string => id !== null,
  );
  const [accounts, categories, costCenters] = await Promise.all([
    tx.financeAccount.findMany({
      where: {
        ...tenant,
        id: { in: historicalAccountIds },
        archivedAt: null,
        type: "income",
      },
      select: { id: true },
    }),
    tx.financeCategory.findMany({
      where: {
        ...tenant,
        id: { in: [...historical.keys()] },
        archivedAt: null,
        kind: "income",
      },
      select: { id: true },
    }),
    tx.financeCostCenter.findMany({
      where: {
        ...tenant,
        id: { in: [...new Set(centers.flatMap((ids) => ids ?? []))] },
        archivedAt: null,
      },
      select: { id: true },
    }),
  ]);
  const liveAccounts = new Set(accounts.map(({ id }) => id));
  const liveCategories = new Set(categories.map(({ id }) => id));
  const liveCenters = new Set(costCenters.map(({ id }) => id));

  const appliedCredits = ledger.credits;
  const earliest = [
    ...ledger.payments
      .filter(({ voidedAt }) => !voidedAt)
      .map(({ date }) => date),
    ...appliedCredits.map(({ issueDate }) => issueDate),
    ...previous.map(({ issueDate }) => issueDate),
  ].reduce(
    (latest, date) => (date > latest ? date : latest),
    invoice.issueDate,
  );
  return {
    invoice,
    lines: lines.map((line, position) => {
      const accountId = line.categoryId
        ? (historical.get(line.categoryId) ?? null)
        : null;
      const postingAvailable = Boolean(
        line.categoryId &&
        liveCategories.has(line.categoryId) &&
        accountId &&
        liveAccounts.has(accountId) &&
        centers[position]?.every((id) => liveCenters.has(id)),
      );
      return { ...line, accountId, postingAvailable };
    }),
    openAmountMicros: balance.openAmountMicros,
    appliedCredits,
    previous,
    earliestCorrectionDate: earliest.toISOString().slice(0, 10),
    counterpartyId: invoice.counterpartyId,
  };
}

/** The posted receivable and its billable positions for a Finance-authorized Sales correction. */
export async function readSalesInvoiceCorrectionTarget(
  tx: DbTx,
  s: Scope,
  salesInvoiceId: string,
) {
  await assertSalesInvoiceCorrectionRead(tx, s);
  const {
    invoice,
    lines,
    openAmountMicros,
    appliedCredits,
    earliestCorrectionDate,
  } = await correctionTarget(tx, s, salesInvoiceId);
  return {
    financeInvoiceId: invoice.id,
    currency: invoice.currency,
    openAmountMicros,
    appliedCredits: appliedCredits.map(({ id, totalMicros }) => ({
      id,
      totalMicros,
    })),
    earliestCorrectionDate,
    lines: lines.map(
      ({
        description,
        amountMicros,
        taxMicros,
        categoryId,
        postingAvailable,
      }) => ({
        description,
        netMicros: amountMicros,
        taxMicros,
        categoryId,
        postingAvailable,
      }),
    ),
  };
}

/**
 * Allocate the applied portion proportionally in currency units. Cumulative
 * splitting makes the applied and residual components add back to each original
 * net and tax amount, even when either side gets a rounding cent.
 */
function splitCorrectionLines(
  lines: CorrectionLine[],
  gross: bigint,
  applied: bigint,
  unit: bigint,
) {
  let cumulative = 0n;
  let allocated = 0n;
  const allocate = (amount: bigint) => {
    cumulative += amount;
    const target = ((cumulative * applied) / gross / unit) * unit;
    const portion = target - allocated;
    allocated = target;
    return portion;
  };
  return lines.map((line) => {
    const netMicros = allocate(line.netMicros);
    const taxMicros = allocate(line.taxMicros);
    return {
      applied: { ...line, netMicros, taxMicros },
      residual: {
        ...line,
        netMicros: line.netMicros - netMicros,
        taxMicros: line.taxMicros - taxMicros,
      },
    };
  });
}

/**
 * Posts Finance's two possible effects of one verified commercial correction.
 * The caller validates and reserves the commercial positions and persists the
 * one correction linking the results in the same project transaction.
 */
export async function postSalesInvoiceCorrection(
  tx: DbTx,
  s: Scope,
  input: z.input<typeof correctionPosting>,
) {
  await authorizeCorrectionFinance(tx, s, FINANCE_WRITE);
  const correction = correctionPosting.parse(input);
  const {
    invoice,
    lines: originalLines,
    openAmountMicros,
    appliedCredits,
    counterpartyId,
    earliestCorrectionDate,
    previous,
  } = await correctionTarget(tx, s, correction.salesInvoiceId);

  const { currency } = invoice;
  const attributed = new Set(
    previous.map(({ appliedCreditInvoiceId }) => appliedCreditInvoiceId),
  );
  if (appliedCredits.some(({ id }) => !attributed.has(id)))
    throw new DomainError("SALES_CORRECTION_FINANCE_UNATTRIBUTED_CREDIT", 409);
  if (previous.some(({ id }) => id === correction.correctionId))
    throw new DomainError("FINANCE_SALES_CORRECTION_MANAGED", 409);
  if (!isCurrency(currency)) throw new DomainError("CURRENCY_UNSUPPORTED", 422);
  if (
    correction.issueDate < earliestCorrectionDate ||
    correction.issueDate > new Date().toISOString().slice(0, 10)
  )
    throw new DomainError("SALES_CORRECTION_DATE_INVALID", 422);

  const unit = 10n ** BigInt(6 - CURRENCY_DECIMALS[currency]);
  const positions = new Set<number>();
  const accountByCategory = new Map<string, string>();
  let gross = 0n;
  for (const line of correction.lines) {
    const original = originalLines[line.originalPosition];
    if (
      positions.has(line.originalPosition) ||
      !original ||
      original.categoryId !== line.categoryId ||
      line.netMicros > original.amountMicros ||
      line.taxMicros > original.taxMicros ||
      line.netMicros % unit !== 0n ||
      line.taxMicros % unit !== 0n ||
      line.netMicros + line.taxMicros <= 0n
    )
      throw new DomainError("SALES_CORRECTION_FINANCE_LINES_INVALID", 422);
    if (!original.postingAvailable || !original.accountId)
      throw new DomainError("SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE", 409);
    accountByCategory.set(line.categoryId, original.accountId);
    positions.add(line.originalPosition);
    gross += line.netMicros + line.taxMicros;
  }
  if (openAmountMicros < 0n)
    throw new DomainError("FINANCE_INVOICE_POSTING_INVALID", 409);
  const appliedAmountMicros =
    openAmountMicros < gross ? openAmountMicros : gross;
  const customerCreditAmountMicros = gross - appliedAmountMicros;
  const split = splitCorrectionLines(
    correction.lines,
    gross,
    appliedAmountMicros,
    unit,
  );
  const both = appliedAmountMicros > 0n && customerCreditAmountMicros > 0n;
  const postCredit = async (
    portion: "applied" | "residual",
    number: string,
    creditsInvoiceId?: string,
  ) => {
    const lines = split.flatMap(({ [portion]: line }) =>
      line.netMicros + line.taxMicros > 0n
        ? [
            {
              description: line.description,
              amount: formatMicros(line.netMicros, currency),
              tax: formatMicros(line.taxMicros, currency),
              categoryId: line.categoryId,
              allocation:
                originalLines[line.originalPosition]!.allocation ?? [],
            },
          ]
        : [],
    );
    const document = bookingInput.parse({
      kind: "credit_note",
      direction: "receivable",
      counterpartyId,
      number,
      issueDate: correction.issueDate,
      currency,
      creditsInvoiceId,
      lines,
    });
    const result = await createInvoice(tx, s, document, {
      salesCorrection: { accountByCategory },
    });
    return result.invoiceId;
  };

  const appliedCreditInvoiceId =
    appliedAmountMicros > 0n
      ? await postCredit(
          "applied",
          both ? correction.number + "-A" : correction.number,
          invoice.id,
        )
      : null;
  const customerCreditInvoiceId =
    customerCreditAmountMicros > 0n
      ? await postCredit(
          "residual",
          both ? correction.number + "-B" : correction.number,
        )
      : null;

  await audit(
    tx,
    s,
    "finance.sales_correction.posted",
    correction.correctionId,
    {
      originalInvoiceId: invoice.id,
      appliedCreditInvoiceId,
      customerCreditInvoiceId,
    },
  );
  return {
    financeInvoiceId: invoice.id,
    appliedCreditInvoiceId,
    customerCreditInvoiceId,
    appliedAmountMicros,
    customerCreditAmountMicros,
  };
}

/** Finance-authorized current balances of standalone receivable credit notes. */
export async function readSalesCorrectionOpenCredits(
  tx: DbTx,
  s: Scope,
  financeIds: readonly string[],
) {
  const credits = new Map<
    string,
    { currency: string; openAmountMicros: bigint }
  >();
  if (!financeIds.length) return credits;
  try {
    await assertSalesInvoiceCorrectionRead(tx, s);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return credits;
    throw error;
  }

  const invoices = await tx.financeInvoice.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: [...new Set(financeIds)] },
      status: { not: "void" },
      kind: "credit_note",
      direction: "receivable",
      creditsInvoiceId: null,
    },
  });
  const { balances } = await readInvoiceSettlementLedger(tx, s, invoices, {
    includeHistory: true,
  });
  for (const { id, currency } of invoices) {
    const openAmountMicros = balances.get(id)?.openAmountMicros;
    if (openAmountMicros !== undefined)
      credits.set(id, { currency, openAmountMicros });
  }
  return credits;
}
