import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  financePartnerHistoryQuery,
  type FinancePartnerHistory,
} from "../../../../../packages/schemas/src/finance-partner-history.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { requirePartnerIdentity } from "../crm/contract.ts";
import { invoiceBalances } from "./payments.ts";

type Query = z.output<typeof financePartnerHistoryQuery>;
type HistoryItem = FinancePartnerHistory["items"][number];
type DocumentItem = Extract<HistoryItem, { kind: "document" }>;
type PaymentItem = Extract<HistoryItem, { kind: "payment" }>;

const utcDay = (date: string) => new Date(`${date}T00:00:00.000Z`);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

async function documents(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  query: Query,
): Promise<{ items: DocumentItem[]; more: boolean }> {
  const { from, through, afterDate, afterId, kind, limit } = query;
  const rows = await tx.financeInvoice.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      counterpartyId: partnerId,
      ...(from || through
        ? {
            issueDate: {
              ...(from ? { gte: utcDay(from) } : {}),
              ...(through ? { lte: utcDay(through) } : {}),
            },
          }
        : {}),
      ...(afterDate && afterId
        ? {
            OR: [
              { issueDate: { lt: utcDay(afterDate) } },
              { issueDate: utcDay(afterDate), id: { lt: afterId } },
            ],
          }
        : {}),
      ...(kind === "open_item"
        ? { status: { in: ["open", "partially_paid"] }, entryId: { not: null } }
        : {}),
    },
    select: {
      id: true,
      issueDate: true,
      dueDate: true,
      number: true,
      kind: true,
      direction: true,
      status: true,
      currency: true,
      totalMicros: true,
      entryId: true,
      creditsInvoiceId: true,
    },
    orderBy: [{ issueDate: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  // Finance's native calculation accounts for allocations, voids and credits.
  // Leave records without a posting and void documents without an open amount.
  const balances = await invoiceBalances(
    tx,
    scope,
    page.filter((row) => row.entryId && row.status !== "void"),
  );
  return {
    items: page.map((row) => ({
      kind: "document",
      id: row.id,
      date: isoDay(row.issueDate),
      dueDate: row.dueDate ? isoDay(row.dueDate) : null,
      number: row.number,
      documentKind: row.kind as DocumentItem["documentKind"],
      direction: row.direction as DocumentItem["direction"],
      status: row.status as DocumentItem["status"],
      currency: row.currency,
      totalMicros: row.totalMicros.toString(),
      openAmountMicros:
        balances.get(row.id)?.openAmountMicros.toString() ?? null,
      creditedInvoiceId: row.creditsInvoiceId,
    })),
    more: rows.length > limit,
  };
}

type PaymentRow = Omit<PaymentItem, "kind" | "date" | "amountMicros"> & {
  date: Date;
  amountMicros: bigint;
};

async function paymentAllocations(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  query: Query,
): Promise<{ items: PaymentItem[]; more: boolean }> {
  const { from, through, afterDate, afterId, limit } = query;
  // The models have no ORM relation. Join on the complete tenant key and
  // match the partner on both source records before paging or projecting.
  const rows = await tx.$queryRaw<PaymentRow[]>(Prisma.sql`
    SELECT a.id, p.date, p.direction,
           CASE WHEN p."voidedAt" IS NULL THEN 'posted' ELSE 'void' END AS status,
           p.currency, a."amountMicros", i.id AS "invoiceId", i.number AS "invoiceNumber"
    FROM "FinancePaymentAllocation" AS a
    JOIN "FinancePayment" AS p
      ON p.id = a."paymentId"
     AND p."projectId" = a."projectId"
     AND p."workspaceId" = a."workspaceId"
    JOIN "FinanceInvoice" AS i
      ON i.id = a."invoiceId"
     AND i."projectId" = a."projectId"
     AND i."workspaceId" = a."workspaceId"
    WHERE a."workspaceId" = ${scope.workspaceId}::uuid
      AND a."projectId" = ${scope.projectId}::uuid
      AND i."counterpartyId" = ${partnerId}::uuid
      AND p."counterpartyId" = ${partnerId}::uuid
      ${from ? Prisma.sql`AND p.date >= ${from}::date` : Prisma.empty}
      ${through ? Prisma.sql`AND p.date <= ${through}::date` : Prisma.empty}
      ${
        afterDate && afterId
          ? Prisma.sql`AND (p.date, a.id) < (${afterDate}::date, ${afterId}::uuid)`
          : Prisma.empty
      }
    ORDER BY p.date DESC, a.id DESC
    LIMIT ${limit + 1}
  `);
  return {
    items: rows.slice(0, limit).map((row) => ({
      ...row,
      kind: "payment",
      date: isoDay(row.date),
      amountMicros: row.amountMicros.toString(),
    })),
    more: rows.length > limit,
  };
}

export async function listFinancePartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<FinancePartnerHistory> {
  const query = financePartnerHistoryQuery.parse(rawQuery);
  const partner = await requirePartnerIdentity(tx, scope, partnerId);

  const asOf = new Date().toISOString();
  const { items, more } =
    query.kind === "payment"
      ? await paymentAllocations(tx, scope, partner.id, query)
      : await documents(tx, scope, partner.id, query);
  const last = items.at(-1);
  return {
    asOf,
    items,
    next: more && last ? { date: last.date, id: last.id } : null,
  };
}
