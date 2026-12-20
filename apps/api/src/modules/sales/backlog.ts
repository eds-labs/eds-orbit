import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesBacklogQuery,
  type SalesBacklogList,
  type SalesBacklogRow,
  type SalesBacklogQuery,
} from "../../../../../packages/schemas/src/sales-backlog.ts";
import { z } from "zod";
import { DomainError, hash } from "../../shared.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import {
  storedSalesUnitSnapshot,
  storedSetSnapshot,
} from "./set-fulfilment.ts";
import { availableWithin, stockPositionIds } from "./stock-availability.ts";

type Quantity = Prisma.Decimal;
type Candidate = {
  id: string;
  orderId: string;
  orderReference: string;
  orderedAt: Date;
  destinationKind: string | null;
  promisedOn: string | null;
  articleId: string | null;
  article: string;
  position: number;
  itemId: string | null;
  unitSnapshot: unknown;
  setSnapshot: unknown;
  open: Quantity;
  reserved: Quantity;
};

type RowEntry = {
  candidate: Candidate;
  row: SalesBacklogRow;
};

const isoDay = z.iso.date();

export async function backlogCandidates(
  tx: DbTx,
  s: Scope,
  q: string | undefined,
  limit?: number,
  positionIds?: readonly string[],
) {
  // Treat percent, underscore and backslash as literal characters in search.
  const text = q ? "%" + q.replace(/[\\%_]/gu, "\\$&") + "%" : null;
  return tx.$queryRaw<Candidate[]>`
    SELECT
      line.id, line."orderId", line."position", line."itemId", line."articleId",
      sale."externalKey" AS "orderReference", sale."createdAt" AS "orderedAt",
      COALESCE(sale.destination ->> 'kind',
        CASE
          WHEN sale."releaseSnapshot" IS NOT NULL
            THEN sale."releaseSnapshot" #>> '{destination,kind}'
          ELSE offer.snapshot #>> '{destination,kind}'
        END
      ) AS "destinationKind",
      CASE
        WHEN sale."releaseSnapshot" IS NOT NULL
          THEN sale."releaseSnapshot" ->> 'promisedDeliveryOn'
        ELSE offer.snapshot ->> 'promisedDeliveryOn'
      END AS "promisedOn",
      COALESCE(NULLIF(line."articleName", ''), line.description) AS article,
      line."unitSnapshot", line."setSnapshot",
      line.quantity - line.delivered - line.performed - line.canceled AS open,
      line.reserved
    FROM "FinanceSaleLine" line
    JOIN "FinanceSaleOrder" sale
      ON (sale."workspaceId", sale."projectId", sale.id) =
         (line."workspaceId", line."projectId", line."orderId")
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    WHERE line."workspaceId" = ${s.workspaceId}::uuid
      AND line."projectId" = ${s.projectId}::uuid
      AND sale.status = 'open'
      AND NOT sale."directFulfillment"
      AND (sale."releaseVersion" IS NOT NULL OR offer."acceptedAt" IS NOT NULL)
      AND (line."itemId" IS NOT NULL OR line."setSnapshot" IS NOT NULL)
      AND line.quantity > line.delivered + line.performed + line.canceled + line.reserved
      ${
        positionIds?.length
          ? Prisma.sql`AND (
              line."itemId" = ANY(${positionIds}::uuid[])
              OR EXISTS (
                SELECT 1
                FROM jsonb_array_elements(line."setSnapshot"->'components') component
                WHERE component->>'itemId' = ANY(${positionIds}::text[])
              )
            )`
          : Prisma.empty
      }
      ${
        text
          ? Prisma.sql`AND (
              sale."externalKey" ILIKE ${text}
              OR line."articleName" ILIKE ${text}
              OR line.description ILIKE ${text}
            )`
          : Prisma.empty
      }
      ${
        limit === undefined
          ? Prisma.empty
          : Prisma.sql`ORDER BY sale."createdAt" DESC, sale.id, line."position", line.id LIMIT ${limit}`
      }
  `;
}

async function backlogStock(
  tx: DbTx,
  s: Scope,
  positionIds: readonly string[],
) {
  try {
    return await reservationStockPositions(tx, s, positionIds, false, {
      includeArticleIdentity: true,
    });
  } catch (error) {
    if (
      error instanceof DomainError &&
      ([403, 404].includes(error.status) ||
        error.code === "RESERVATION_POSITION_UNAVAILABLE")
    )
      return null;
    throw error;
  }
}

function comparePriority(a: Candidate, b: Candidate) {
  return (
    a.orderedAt.getTime() - b.orderedAt.getTime() ||
    a.orderId.localeCompare(b.orderId) ||
    a.position - b.position ||
    a.id.localeCompare(b.id)
  );
}

const sortComparators: Record<
  SalesBacklogQuery["sort"],
  (a: RowEntry, b: RowEntry) => number
> = {
  priority: (a, b) => comparePriority(a.candidate, b.candidate),
  need: (a, b) =>
    (a.row.unit ?? "").localeCompare(b.row.unit ?? "") ||
    compareSalesQuantities(a.row.need, b.row.need),
  order: (a, b) => a.row.orderReference.localeCompare(b.row.orderReference),
  article: (a, b) => a.row.article.localeCompare(b.row.article),
};

async function projectBacklogEntries(
  tx: DbTx,
  s: Scope,
  candidates: Candidate[],
  groupBy: SalesBacklogQuery["groupBy"],
) {
  const stock = await backlogStock(tx, s, candidates.flatMap(stockPositionIds));
  const balances = new Map(
    stock?.positions.map((position) => [position.id, position.available]) ?? [],
  );
  const positions = new Map(
    stock?.positions.map((position) => [position.id, position]) ?? [],
  );
  const canAllocate = Boolean(stock?.canWrite && can(s, WRITE));
  const entries: RowEntry[] = candidates.map((candidate) => {
    const { id, orderId, orderReference, orderedAt, article, itemId } =
      candidate;
    const set = storedSetSnapshot(candidate);
    const inventory = itemId ? positions.get(itemId) : undefined;
    const articleId =
      candidate.articleId ?? set?.articleId ?? inventory?.articleId ?? null;
    const unit =
      storedSalesUnitSnapshot(candidate)?.unitCode ??
      (set ? "set" : (inventory?.unit ?? null));
    const open = normalizeSalesQuantity(candidate.open);
    const reserved = normalizeSalesQuantity(candidate.reserved);
    const need = subtractSalesQuantities(open, reserved);
    const available = stock ? availableWithin(candidate, balances, need) : null;
    const hasStock =
      available !== null && compareSalesQuantities(available, 0) > 0;
    return {
      candidate,
      row: {
        groupKey:
          groupBy === "order"
            ? orderId
            : (articleId ?? `legacy-${hash(itemId ?? id)}`),
        orderId,
        orderReference,
        lineId: id,
        articleId,
        article,
        unit,
        open,
        reserved,
        need,
        available,
        promisedOn: isoDay.safeParse(candidate.promisedOn).data ?? null,
        orderedOn: orderedAt.toISOString().slice(0, 10),
        cause:
          available === null
            ? "availability_unknown"
            : hasStock
              ? "stock_available"
              : "stock_shortage",
        owner: hasStock ? "warehouse" : "sales",
        action:
          hasStock && canAllocate && candidate.destinationKind !== "service"
            ? "allocate"
            : "review",
      },
    };
  });

  return { entries, inventoryReadable: stock !== null };
}

/** Scoped position state shared with the Sales cockpit before filtering or paging. */
export async function readSalesBacklogProjection(
  tx: DbTx,
  s: Scope,
  limit?: number,
) {
  await requireModule(tx, s);
  const candidates = await backlogCandidates(
    tx,
    s,
    undefined,
    limit === undefined ? undefined : limit + 1,
  );
  const { entries, inventoryReadable } = await projectBacklogEntries(
    tx,
    s,
    candidates.slice(0, limit),
    "order",
  );
  return inventoryReadable
    ? {
        rows: entries.map(({ row }) => row),
        partial: limit !== undefined && candidates.length > limit,
      }
    : null;
}

/** Filter and group the entire scoped projection before server-side pagination.
 * Availability is per line. The native allocation preview consumes the shared pool. */
export async function readSalesBacklog(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesBacklogList> {
  await requireModule(tx, s);
  const { q, groupBy, cause, sort, direction, page, pageSize } =
    salesBacklogQuery.parse(raw);
  const candidates = await backlogCandidates(tx, s, q);
  if (!candidates.length) return { items: [], total: 0, page, pageSize };

  const { entries } = await projectBacklogEntries(tx, s, candidates, groupBy);
  const compare = sortComparators[sort];
  const ordered = entries
    .filter(({ row }) => !cause || row.cause === cause)
    .sort(
      (a, b) =>
        (direction === "asc" ? compare(a, b) : compare(b, a)) ||
        comparePriority(a.candidate, b.candidate),
    );
  // Each group's position follows its first row under the requested sort. All
  // group members remain adjacent and retain the same ordering within the group.
  const groups = new Map<string, SalesBacklogRow[]>();
  for (const { row } of ordered) {
    const group = groups.get(row.groupKey);
    if (group) group.push(row);
    else groups.set(row.groupKey, [row]);
  }
  const offset = (page - 1) * pageSize;
  return {
    items: [...groups.values()].flat().slice(offset, offset + pageSize),
    total: ordered.length,
    page,
    pageSize,
  };
}
