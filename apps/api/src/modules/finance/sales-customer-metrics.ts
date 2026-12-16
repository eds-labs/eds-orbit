import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { requireFinance } from "./gate.ts";
import { readInvoiceSettlementLedger } from "./payments.ts";
import { FINANCE_READ } from "./permissions.ts";

type CustomerFinanceMetrics = {
  currency: string;
  bookedRevenueNetMicros: string;
  openReceivableMicros?: string;
};

type OpenInvoice = {
  id: string;
  kind: "invoice";
  direction: "receivable";
  currency: string;
  totalMicros: bigint;
  status: string;
  entryId: string;
  creditsInvoiceId: null;
};

const balanceBatchSize = 100;

const livePosting = Prisma.sql`
  JOIN "FinanceJournalEntry" posting
    ON (posting."workspaceId", posting."projectId", posting.id) =
       (invoice."workspaceId", invoice."projectId", invoice."entryId")
   AND posting.status = 'posted'
   AND posting."reversedById" IS NULL
   AND posting."sourceType" = 'invoice'
   AND posting."sourceId" = invoice.id`;

/** Finance's posted turnover (net) and open receivables (gross) for linked Sales invoices. */
export async function readSalesCustomerFinanceMetrics(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
): Promise<CustomerFinanceMetrics[] | null> {
  try {
    await requireFinance(tx, scope);
    const actor = await actorScope(
      scope.workspaceId,
      scope.projectId,
      scope.userId,
    );
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "finance"), FINANCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return null;
    throw error;
  }

  const customerPosting = Prisma.sql`
    invoice."workspaceId" = ${scope.workspaceId}::uuid
    AND invoice."projectId" = ${scope.projectId}::uuid
    AND invoice."counterpartyId" = ${partnerId}::uuid
    AND invoice.direction = 'receivable'
    AND invoice.status <> 'void'`;
  const postedSalesInvoices = Prisma.sql`
    FROM "FinanceInvoice" invoice
    ${livePosting}
    JOIN "FinanceIssuedInvoice" issued
      ON (issued."workspaceId", issued."projectId", issued."invoiceId") =
         (invoice."workspaceId", invoice."projectId", invoice.id)
    WHERE ${customerPosting} AND invoice.kind = 'invoice'
      AND NOT EXISTS (
        SELECT 1 FROM "FinanceDocumentHandoff" handoff
        WHERE (handoff."workspaceId", handoff."projectId", handoff."sourceDocumentId") =
              (issued."workspaceId", issued."projectId", issued.id::text)
          AND handoff."sourceModule" = 'sales'
          AND handoff."invoiceId" <> invoice.id
      )`;

  // Use each posted document once, independently of its delivery allocations.
  // A correction can post an applied credit and a separate customer credit.
  // The actual posted notes reduce turnover. The commercial summary is not
  // a third credit, and unrelated standalone credits are outside this source.
  const revenue = await tx.$queryRaw<
    Array<Pick<CustomerFinanceMetrics, "currency" | "bookedRevenueNetMicros">>
  >`
    WITH originals AS (
      SELECT invoice.id, invoice.currency, invoice."netMicros", issued.id AS "issuedId"
      ${postedSalesInvoices}
    ),
    turnover AS (
      SELECT currency, "netMicros" FROM originals
      UNION ALL
      SELECT invoice.currency, -invoice."netMicros"
      FROM "FinanceInvoice" invoice
      ${livePosting}
      WHERE ${customerPosting} AND invoice.kind = 'credit_note'
        AND (
          EXISTS (
            SELECT 1 FROM originals original
            WHERE original.id = invoice."creditsInvoiceId"
              AND original.currency = invoice.currency
          )
          OR (
            invoice."creditsInvoiceId" IS NULL
            AND EXISTS (
              SELECT 1 FROM "SalesInvoiceCorrection" correction
              JOIN originals original
                ON original.id = correction."financeInvoiceId"
               AND original."issuedId" = correction."originalInvoiceId"
               AND original.currency = invoice.currency
              WHERE (correction."workspaceId", correction."projectId", correction."customerCreditInvoiceId") =
                    (invoice."workspaceId", invoice."projectId", invoice.id)
                AND correction.currency = invoice.currency
                AND correction."customerCreditAmountMicros" = invoice."totalMicros"
            )
          )
        )
    )
    SELECT currency, sum("netMicros")::text AS "bookedRevenueNetMicros"
    FROM turnover
    GROUP BY currency
    ORDER BY currency
  `;

  // The Finance ledger subtracts applied notes and live allocations. A
  // standalone customer credit is a separate liability until applied/refunded.
  // Batches keep the ledger's IN queries bounded independently of total sales.
  const outstanding = new Map<string, bigint>();
  const unavailableBalances = new Set<string>();
  let afterId: string | null = null;
  do {
    const invoices: OpenInvoice[] = await tx.$queryRaw<OpenInvoice[]>`
      SELECT invoice.id, invoice.kind, invoice.direction, invoice.currency,
             invoice."totalMicros", invoice.status, invoice."entryId", invoice."creditsInvoiceId"
      ${postedSalesInvoices}
        AND invoice.status IN ('open', 'partially_paid')
        ${afterId ? Prisma.sql`AND invoice.id > ${afterId}::uuid` : Prisma.empty}
      ORDER BY invoice.id
      LIMIT ${balanceBatchSize}
    `;
    const { balances } = await readInvoiceSettlementLedger(
      tx,
      scope,
      invoices,
      {
        includeHistory: true,
      },
    );
    for (const { id, currency } of invoices) {
      const remaining = balances.get(id)?.openAmountMicros;
      if (remaining === undefined) {
        unavailableBalances.add(currency);
      } else if (remaining > 0n) {
        outstanding.set(
          currency,
          (outstanding.get(currency) ?? 0n) + remaining,
        );
      }
    }
    afterId = invoices.length === balanceBatchSize ? invoices.at(-1)!.id : null;
  } while (afterId !== null);

  return revenue.map((row) => ({
    ...row,
    ...(!unavailableBalances.has(row.currency) && {
      openReceivableMicros: (outstanding.get(row.currency) ?? 0n).toString(),
    }),
  }));
}
