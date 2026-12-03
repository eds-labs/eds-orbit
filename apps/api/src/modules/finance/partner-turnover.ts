import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  financePartnerTurnoverQuery,
  type FinancePartnerTurnover,
} from "../../../../../packages/schemas/src/finance-partner-turnover.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { requirePartnerIdentity } from "../crm/contract.ts";

type CurrencyTotals = Omit<
  FinancePartnerTurnover["items"][number],
  "netMicros"
>;

export async function financePartnerTurnover(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  input: unknown,
): Promise<FinancePartnerTurnover> {
  const { from, through } = financePartnerTurnoverQuery.parse(input);
  const partner = await requirePartnerIdentity(tx, scope, partnerId);
  const asOf = new Date().toISOString();
  // The invoice holds the net document amount in its native currency. A
  // posted, reciprocal reversal contributes on its own journal date. Read
  // original and reversal events together in the same statement snapshot.
  const totals = await tx.$queryRaw<CurrencyTotals[]>`
    SELECT
      invoice.currency,
      COALESCE(SUM(invoice."netMicros") FILTER (
        WHERE NOT event."isReversal" AND invoice.kind <> 'credit_note'
      ), 0)::text AS "salesMicros",
      COALESCE(SUM(invoice."netMicros") FILTER (
        WHERE NOT event."isReversal" AND invoice.kind = 'credit_note'
      ), 0)::text AS "creditMicros",
      COALESCE(SUM(
        CASE WHEN invoice.kind = 'credit_note'
          THEN invoice."netMicros" ELSE -invoice."netMicros" END
      ) FILTER (WHERE event."isReversal"), 0)::text AS "reversalMicros"
    FROM "FinanceInvoice" invoice
    JOIN "FinanceJournalEntry" posting
      ON posting."workspaceId" = invoice."workspaceId"
     AND posting."projectId" = invoice."projectId"
     AND posting.id = invoice."entryId"
     AND posting.kind = invoice.kind
     AND posting."sourceType" = 'invoice'
     AND posting."sourceId" = invoice.id
     AND posting.status = 'posted'
    LEFT JOIN "FinanceJournalEntry" reversal
      ON reversal."workspaceId" = posting."workspaceId"
     AND reversal."projectId" = posting."projectId"
     AND reversal.id = posting."reversedById"
     AND reversal."reversalOfId" = posting.id
     AND reversal.kind = 'reversal'
     AND reversal.status = 'posted'
    CROSS JOIN LATERAL (
      VALUES (posting."entryDate", false), (reversal."entryDate", true)
    ) AS event("entryDate", "isReversal")
    WHERE invoice."workspaceId" = ${scope.workspaceId}::uuid
      AND invoice."projectId" = ${scope.projectId}::uuid
      AND invoice."counterpartyId" = ${partner.id}::uuid
      AND invoice.direction = 'receivable'
      AND invoice.kind IN ('invoice', 'receipt', 'credit_note')
      AND event."entryDate" BETWEEN ${from}::date AND ${through}::date
    GROUP BY invoice.currency
    ORDER BY invoice.currency
  `;

  return {
    from,
    through,
    asOf,
    items: totals.map((row) => ({
      ...row,
      netMicros: (
        BigInt(row.salesMicros) -
        BigInt(row.creditMicros) +
        BigInt(row.reversalMicros)
      ).toString(),
    })),
  };
}
