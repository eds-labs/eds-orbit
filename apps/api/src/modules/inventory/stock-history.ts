import { customerReturnInspectionKinds } from "./service.ts";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { ensureArticle } from "./articles.ts";
import {
  manualMovementDetails,
  type ManualMovementDetails,
} from "../../../../../packages/schemas/src/inventory-manual-movements.ts";
import {
  manualMovementAction,
  manualMovementKeyPrefix,
} from "./manual-movements.ts";

export const historyQuery = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number<string>().int().min(1).max(100).default(25),
});
export const historyView = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      itemId: z.uuid(),
      kind: z.string(),
      delta: z.int(),
      inspectionDelta: z.int(),
      reservedDelta: z.int(),
      blockedDelta: z.int(),
      reference: z.string(),
      reason: z.string(),
      createdAt: z.iso.datetime(),
      stockHoldId: z.uuid().nullable(),
      reversesMovementId: z.uuid().nullable(),
      manualMovement: manualMovementDetails.optional(),
      transferId: z.uuid().optional(),
      countSessionId: z.uuid().optional(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});

export async function readStockHistory(
  tx: DbTx,
  { workspaceId, projectId, ...actor }: Scope,
  target: { itemId: string } | { articleId: string },
  { cursor, limit }: z.infer<typeof historyQuery>,
) {
  const tenant = { workspaceId, projectId };
  if ("articleId" in target)
    await ensureArticle(tx, { ...tenant, ...actor }, target.articleId);
  else if (
    !(await tx.financeStockItem.findFirst({
      where: { ...tenant, id: target.itemId },
      select: { id: true },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);

  const items =
    "itemId" in target
      ? [target.itemId]
      : (
          await tx.financeStockItem.findMany({
            where: { ...tenant, articleId: target.articleId },
            select: { id: true },
          })
        ).map(({ id }) => id);
  const scope = { ...tenant, itemId: { in: items } };
  let before: Prisma.FinanceStockMovementWhereInput = {};
  if (cursor) {
    const source = await tx.financeStockMovement.findFirst({
      where: { ...scope, id: cursor },
      select: { id: true, createdAt: true },
    });
    if (!source) throw new DomainError("NOT_FOUND", 404);
    before = {
      OR: [
        { createdAt: { lt: source.createdAt } },
        { createdAt: source.createdAt, id: { lt: source.id } },
      ],
    };
  }
  const rows = await tx.financeStockMovement.findMany({
    where: { ...scope, ...before },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true,
      itemId: true,
      kind: true,
      delta: true,
      inspectionDelta: true,
      reservedDelta: true,
      blockedDelta: true,
      externalKey: true,
      reason: true,
      createdAt: true,
      stockHoldId: true,
    },
  });
  const page = rows.slice(0, limit);
  const manualIds = page
    .filter(({ externalKey }) =>
      externalKey.startsWith(manualMovementKeyPrefix),
    )
    .map(({ id }) => id);
  const manualEvents = manualIds.length
    ? await tx.auditEvent.findMany({
        where: {
          ...tenant,
          action: manualMovementAction,
          resourceId: { in: manualIds },
        },
        select: { resourceId: true, metadata: true },
      })
    : [];
  const manualById = new Map<string, ManualMovementDetails>();
  for (const event of manualEvents) {
    const details = manualMovementDetails.safeParse(event.metadata);
    if (details.success) manualById.set(event.resourceId, details.data);
  }
  const stockOperationIds = page.flatMap(({ id, kind }) =>
    ["transfer_out", "transfer_in", "transfer_return", "correction"].includes(kind) ? [id] : [],
  );
  const stockEvents = stockOperationIds.length
    ? await tx.inventoryStockTransferEvent.findMany({
        where: {
          ...tenant,
          OR: [
            { outMovementId: { in: stockOperationIds } },
            { inMovementId: { in: stockOperationIds } },
          ],
        },
        select: { outMovementId: true, inMovementId: true, transferId: true, reversesMovementId: true },
      })
    : [];
  const stockOperationById = new Map(
    stockEvents.flatMap((event) =>
      [event.outMovementId, event.inMovementId].flatMap((id) => id ? [[id, event] as const] : []),
    ),
  );
  const corrections = page.filter(({ kind }) => kind === "correction").map(({ id }) => id);
  const countLines = corrections.length ? await tx.inventoryCountLine.findMany({
    where: { ...tenant, movementId: { in: corrections } },
    select: { movementId: true, sessionId: true },
  }) : [];
  const countByMovement = new Map(countLines.map(({ movementId, sessionId }) => [movementId, sessionId]));
  const holdIds = page.flatMap((row) =>
    row.stockHoldId && row.kind !== "hold_created" ? [row.stockHoldId] : [],
  );
  const returnReversal = (kind: string) =>
    kind === customerReturnInspectionKinds.restock ||
    kind === customerReturnInspectionKinds.dispose;
  const returnSourceKeys = page.flatMap(({ kind, reason }) =>
    returnReversal(kind) ? [reason] : [],
  );
  const originals =
    holdIds.length || returnSourceKeys.length
      ? await tx.financeStockMovement.findMany({
          where: {
            ...scope,
            OR: [
              { stockHoldId: { in: holdIds }, kind: "hold_created" },
              {
                externalKey: { in: returnSourceKeys },
                kind: customerReturnInspectionKinds.receipt,
              },
            ],
          },
          select: { id: true, stockHoldId: true, externalKey: true },
        })
      : [];
  const originalHolds = new Map(
    originals.flatMap(({ stockHoldId, id }) =>
      stockHoldId ? ([[stockHoldId, id]] as const) : [],
    ),
  );
  const originalReturns = new Map(
    originals.map(({ externalKey, id }) => [externalKey, id]),
  );
  return {
    items: page.map(({ externalKey, createdAt, ...row }) => ({
      ...row,
      reference: row.stockHoldId ? row.reason : externalKey,
      createdAt: createdAt.toISOString(),
      manualMovement: manualById.get(row.id),
      transferId: stockOperationById.get(row.id)?.transferId ?? undefined,
      countSessionId: countByMovement.get(row.id),
      reversesMovementId: returnReversal(row.kind)
        ? (originalReturns.get(row.reason) ?? null)
        : row.stockHoldId && row.kind !== "hold_created"
          ? (originalHolds.get(row.stockHoldId) ?? null)
          : (stockOperationById.get(row.id)?.reversesMovementId ?? null),
    })),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
}
