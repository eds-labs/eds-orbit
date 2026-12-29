import { z } from "zod";
import {
  withSavepoint,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  readSalesAllocationReceipt,
  reservationReceiptKeys,
  reservationStockPositions,
} from "../inventory/contract.ts";
import { saleDestination } from "./operations-context.ts";
import { bookOrderReservations, planOrderReservation } from "./service.ts";
import {
  availableWithin,
  MAX_STOCK_SALES_QUANTITY,
  stockPositionIds,
} from "./stock-availability.ts";

type Receipt = { movementId: string; stockItemId: string; quantity: number };
type Candidate = {
  id: string;
  orderId: string;
  articleId: string | null;
  itemId: string | null;
  setVersionId: string | null;
  setSnapshot: unknown;
  unitSnapshot: unknown;
  destination: unknown;
  outstanding: Prisma.Decimal;
  reserved: Prisma.Decimal;
};

const processedAction = "sales.backlog.receipt.processed";
const maxCandidates = 100;
const maxAllocationMs = 4_000;
const maxTransactionAgeMs = 18_000;

function budgetExceeded() {
  return new DomainError("SALES_RECEIPT_ALLOCATION_BUDGET_EXCEEDED", 409);
}

function tenant({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId };
}

function candidates(
  tx: DbTx,
  scope: Scope,
  stockItemIds: readonly string[],
  excluded: readonly string[],
  limit: number,
) {
  return tx.$queryRaw<Candidate[]>`
    SELECT
      line.id, line."orderId", line."articleId", line."itemId", line."setVersionId",
      line."setSnapshot", line."unitSnapshot", line.reserved,
      line.quantity - line.delivered - line.performed - line.canceled - expiry.pending AS outstanding,
      COALESCE(NULLIF(sale.destination, 'null'::jsonb), document.snapshot->'destination') AS destination
    FROM "FinanceSaleLine" line
    JOIN "FinanceSaleOrder" sale
      ON (sale."workspaceId", sale."projectId", sale.id) =
         (line."workspaceId", line."projectId", line."orderId")
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    LEFT JOIN LATERAL (
      SELECT revision.document->'snapshot' AS snapshot
      FROM "SalesOrderRevision" revision
      WHERE (revision."workspaceId", revision."projectId", revision."orderId") =
            (sale."workspaceId", sale."projectId", sale.id)
        AND revision.revision > COALESCE(sale."releaseVersion", 1)
      ORDER BY revision.revision DESC
      LIMIT 1
    ) latest_revision ON true
    CROSS JOIN LATERAL (SELECT COALESCE(
      latest_revision.snapshot,
      CASE WHEN sale."offerId" IS NULL THEN sale."releaseSnapshot" ELSE offer.snapshot END
    ) AS snapshot) document
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(binding."reallocationPending"), 0) AS pending
      FROM "SalesReservationBinding" binding
      WHERE (binding."workspaceId", binding."projectId", binding."lineId") =
        (line."workspaceId", line."projectId", line.id)
      AND binding."reallocationPending" > 0 AND binding."releaseSignalId" IS NULL
    ) expiry
    CROSS JOIN LATERAL (SELECT document.snapshot->>'promisedDeliveryOn' AS day) promised
    WHERE line."workspaceId" = ${scope.workspaceId}::uuid
      AND line."projectId" = ${scope.projectId}::uuid
      AND NOT (line.id = ANY(${excluded}::uuid[]))
      AND sale.status = 'open'
      AND NOT sale."directFulfillment" AND NOT sale."immediateSale" AND NOT sale."noChargeReplacement"
      AND (sale."releaseVersion" IS NOT NULL OR offer."acceptedAt" IS NOT NULL)
      AND line.quantity > line.delivered + line.performed + line.canceled + line.reserved + expiry.pending
      AND (
        line."itemId" = ANY(${stockItemIds}::uuid[])
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(CASE
            WHEN jsonb_typeof(line."setSnapshot"->'components') = 'array'
              THEN line."setSnapshot"->'components'
            ELSE '[]'::jsonb END
          ) component
          WHERE component->>'itemId' = ANY(${stockItemIds}::text[])
        )
      )
      AND COALESCE(sale.destination->>'kind', document.snapshot#>>'{destination,kind}', '') <> 'service'
    ORDER BY
      CASE WHEN promised.day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                 AND pg_input_is_valid(promised.day, 'date') THEN promised.day END ASC NULLS LAST,
      COALESCE(sale."releasedAt", sale."createdAt") ASC,
      sale.id ASC, line.position ASC, line.id ASC
    LIMIT ${limit + 1}
  `;
}

async function ensureBalances(
  tx: DbTx,
  scope: Scope,
  stock: Map<string, number>,
  itemIds: readonly string[],
) {
  const unknown = itemIds.filter((id) => !stock.has(id));
  if (!unknown.length) return;
  const { positions } = await reservationStockPositions(
    tx,
    scope,
    unknown,
    true,
  );
  for (const { id, available } of positions)
    stock.set(id, Math.max(0, available));
}

/** Inventory calls this synchronously after posting a receipt and its trace ledger.
 * The existing project transaction lock serializes incoming stock with Sales reservations. */
export async function allocateBacklogOnReceipt(
  tx: DbTx,
  scope: Scope,
  receipts: readonly Receipt[],
) {
  if (!receipts.length || !(await moduleActive(tx, scope, "sales"))) return;
  const [timing] = await tx.$queryRaw<
    { transactionMs: number; statementMs: number }[]
  >`
    SELECT
      GREATEST(0, FLOOR(EXTRACT(EPOCH FROM clock_timestamp() - transaction_timestamp()) * 1000))::int AS "transactionMs",
      (SELECT setting::int FROM pg_settings WHERE name = 'statement_timeout') AS "statementMs"
  `;
  const budgetMs = Math.min(
    maxAllocationMs,
    maxTransactionAgeMs - timing!.transactionMs,
  );
  if (budgetMs <= 0) throw budgetExceeded();

  // Keep the receipt transaction within its normal timeout. If processing fails,
  // Inventory rolls back this entire attempt, including the local setting.
  const statementMs = Math.min(budgetMs, timing!.statementMs || budgetMs);
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(statementMs)}, true)`;
  await allocateWithinBudget(tx, scope, receipts, performance.now() + budgetMs);
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(timing!.statementMs)}, true)`;
}

export type AllocationReceipt = Receipt & {
  allocated: number;
  allocatedLines: Set<string>;
};

async function pendingReceipts(
  tx: DbTx,
  scope: Scope,
  incoming: readonly Receipt[],
  deadline: number,
) {
  const unique = [
    ...new Map(
      incoming.map((receipt) => [receipt.movementId, receipt]),
    ).values(),
  ].sort((a, b) => a.movementId.localeCompare(b.movementId));
  const result: AllocationReceipt[] = [];
  for (const receipt of unique) {
    if (performance.now() >= deadline) throw budgetExceeded();
    const origin = await readSalesAllocationReceipt(tx, scope, receipt);
    if (!origin) continue;
    if (!Number.isSafeInteger(receipt.quantity) || receipt.quantity <= 0)
      throw new DomainError("SALES_ALLOCATION_RECEIPT_INVALID", 409);
    if (
      await tx.auditEvent.findFirst({
        where: {
          ...tenant(scope),
          action: processedAction,
          resourceId: receipt.movementId,
          createdAt: { gte: origin.createdAt },
        },
        select: { id: true },
      })
    )
      continue;
    result.push({
      ...receipt,
      quantity: Math.min(origin.quantity, receipt.quantity),
      allocated: 0,
      allocatedLines: new Set<string>(),
    });
  }
  return result;
}

function recordConsumption(
  receipts: AllocationReceipt[],
  lineId: string,
  quantity: number,
) {
  let remaining = quantity;
  for (const receipt of receipts) {
    if (!remaining) break;
    const take = Math.min(remaining, receipt.quantity - receipt.allocated);
    if (take === 0) continue;
    receipt.allocated += take;
    receipt.allocatedLines.add(lineId);
    remaining -= take;
  }
  if (remaining)
    throw new DomainError("SALES_RECEIPT_ALLOCATION_CAP_EXCEEDED", 409);
}

async function allocateWithinBudget(
  tx: DbTx,
  scope: Scope,
  incoming: readonly Receipt[],
  deadline: number,
) {
  const receipts = await pendingReceipts(tx, scope, incoming, deadline);
  if (!receipts.length) return;
  const { batchKey, skippedLines } = await distributeBacklog(tx, scope, receipts, {
    operation: "receipt-backlog",
    auditSource: "receipt",
    limit: maxCandidates,
    deadline,
  });

  for (const receipt of receipts) {
    if (performance.now() >= deadline) throw budgetExceeded();
    await audit(tx, scope, processedAction, receipt.movementId, {
      stockItemId: receipt.stockItemId,
      receiptQuantity: receipt.quantity,
      allocated: receipt.allocated,
      allocatedLines: receipt.allocatedLines.size,
      skippedLines,
      batchKey,
    });
  }
}

/** Both stock sources use the same prioritized candidate query and booking rules. */
export async function distributeBacklog(
  tx: DbTx,
  scope: Scope,
  receipts: AllocationReceipt[],
  options: {
    operation: string;
    auditSource: "receipt" | "release";
    limit: number;
    deadline: number;
    excluded?: readonly string[];
    continue?: boolean;
  },
) {
  const byPosition = new Map<string, AllocationReceipt[]>();
  for (const receipt of receipts) {
    const current = byPosition.get(receipt.stockItemId) ?? [];
    current.push(receipt);
    byPosition.set(receipt.stockItemId, current);
  }
  const positionIds = [...byPosition.keys()];
  const receiptIds = receipts.map(({ movementId }) => movementId);
  const batchKey = hash(receiptIds);
  const { prefix } = reservationReceiptKeys(`${options.operation}:${batchKey}`);
  const auditReceiptId = receiptIds[0]!;
  const stock = new Map<string, number>();
  await ensureBalances(tx, scope, stock, positionIds);
  for (const [stockItemId, positionReceipts] of byPosition) {
    const limit = positionReceipts.reduce(
      (total, { quantity }) => total + quantity,
      0,
    );
    stock.set(stockItemId, Math.min(limit, stock.get(stockItemId) ?? 0));
  }

  let skippedLines = 0;
  let more = false;
  const visited: string[] = [];
  const affected = new Set<string>();
  const stockAvailable = () =>
    positionIds.some((id) => (stock.get(id) ?? 0) > 0);
  if (stockAvailable()) {
    const rows = await candidates(tx, scope, positionIds, options.excluded ?? [], options.limit);
    for (const [index, row] of rows.entries()) {
      if (!stockAvailable()) break;
      if (index >= options.limit || performance.now() >= options.deadline) {
        if (!options.continue) throw budgetExceeded();
        if (!visited.length) throw budgetExceeded();
        more = true;
        break;
      }
      visited.push(row.id);
      const { id: lineId, orderId, destination } = row;
      const booked = await withSavepoint(
        tx,
        async () => {
          const line = {
            ...row,
            outstanding: normalizeSalesQuantity(row.outstanding),
            reserved: normalizeSalesQuantity(row.reserved),
          };
          const requiredPositions = stockPositionIds(line);
          if (!requiredPositions.some((id) => byPosition.has(id))) return null;
          const maximum =
            compareSalesQuantities(line.outstanding, MAX_STOCK_SALES_QUANTITY) >
            0
              ? MAX_STOCK_SALES_QUANTITY
              : line.outstanding;
          const remaining = subtractSalesQuantities(maximum, line.reserved);
          await ensureBalances(tx, scope, stock, requiredPositions);
          const quantity = availableWithin(line, stock, remaining);
          if (compareSalesQuantities(quantity, 0) <= 0) return null;
          const change = planOrderReservation(line, quantity);
          await bookOrderReservations(
            tx,
            scope,
            {
              id: orderId,
              destination: saleDestination.nullish().parse(destination) ?? null,
            },
            [change],
            {
              prefix,
              automaticAllocation: true,
              requestHash: hash({ receiptIds, orderId, lineId, quantity }),
            },
          );
          return change.components;
        },
        async (error) => {
          const code =
            error instanceof z.ZodError
              ? "BACKLOG_ALLOCATION_POSITION_UNAVAILABLE"
              : error instanceof DomainError &&
                  [404, 409, 422].includes(error.status)
                ? /^[A-Z0-9_]{1,80}$/u.test(error.code)
                  ? error.code
                  : "BACKLOG_ALLOCATION_POSITION_UNAVAILABLE"
                : null;
          if (!code) throw error;
          await audit(
            tx,
            scope,
            `sales.backlog.${options.auditSource}.skipped`,
            auditReceiptId,
            { batchKey, orderId, lineId, code },
          );
          skippedLines++;
          return null;
        },
      );
      if (!booked) continue;
      affected.add(orderId);
      for (const { itemId, quantity } of booked) {
        stock.set(itemId, (stock.get(itemId) ?? 0) - quantity);
        const positionReceipts = byPosition.get(itemId);
        if (positionReceipts)
          recordConsumption(positionReceipts, lineId, quantity);
      }
    }
  }

  return { batchKey, skippedLines, more, visited, affected: [...affected] };
}
