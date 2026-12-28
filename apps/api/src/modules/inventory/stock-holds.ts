import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  ids,
  key,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { articleOperations, canTrackStock } from "./article-policy.ts";
import { publishSetComponentStockChange } from "./bundles.ts";
import { readStockLocations, stockWithdrawalCapacity, withStockAvailability } from "./stock-balances.ts";

export const stockHoldKeyPrefix = "inventory-hold:";
export const createStockHoldInput = z.strictObject({
  externalKey: key,
  kind: z.enum(["block", "reservation"]),
  quantity: z.int().positive().max(1_000_000),
  reference: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\0]+$/),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export const releaseStockHoldInput = z.strictObject({ externalKey: key });
export const stockHoldView = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  kind: z.enum(["block", "reservation"]),
  quantity: z.int().positive(),
  reference: z.string(),
  status: z.enum(["active", "released", "expired"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
});
export const holdReceiptView = z.object({
  hold: stockHoldView,
  movementId: z.uuid(),
});
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
function fail(code: string, status = 409): never {
  throw new DomainError(code, status);
}
const holdSelect = {
  id: true,
  itemId: true,
  kind: true,
  quantity: true,
  reference: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  closedAt: true,
} as const;
type Hold = NonNullable<Awaited<ReturnType<typeof findHold>>>;

function holdDto(hold: Hold) {
  return stockHoldView.parse({
    ...hold,
    createdAt: hold.createdAt.toISOString(),
    expiresAt: hold.expiresAt?.toISOString() ?? null,
    closedAt: hold.closedAt?.toISOString() ?? null,
  });
}

function findHold(tx: DbTx, scope: Scope, itemId: string, holdId: string) {
  return tx.inventoryStockHold.findFirst({
    where: { ...tenant(scope), itemId, id: holdId },
    select: holdSelect,
  });
}
async function position(tx: DbTx, scope: Scope, id: string) {
  return (
    (await tx.financeStockItem.findFirst({
      where: { ...tenant(scope), id },
      select: {
        id: true,
        articleId: true,
        stockLocationId: true,
        unit: true,
        version: true,
        onHand: true,
        reserved: true,
        blocked: true,
      },
    })) ?? fail("NOT_FOUND", 404)
  );
}
type Position = Awaited<ReturnType<typeof position>>;

async function replay(
  tx: DbTx,
  scope: Scope,
  externalKey: string,
  requestHash: string,
) {
  const prior = await tx.financeStockMovement.findFirst({
    where: { ...tenant(scope), externalKey },
    select: { requestHash: true, reservationReceipt: true },
  });
  if (!prior) return null;
  if (prior.requestHash !== requestHash) fail("RETRY_CONFLICT");
  return holdReceiptView.parse(prior.reservationReceipt);
}

async function book(
  tx: DbTx,
  scope: Scope,
  stock: Position,
  hold: Hold,
  input: {
    externalKey: string;
    requestHash: string;
    transition: "created" | "released" | "expired";
  },
) {
  const direction = input.transition === "created" ? 1 : -1;
  const blockedDelta = hold.kind === "block" ? direction * hold.quantity : 0;
  const reservedDelta =
    hold.kind === "reservation" ? direction * hold.quantity : 0;
  await tx.financeStockItem.update({
    where: { id: stock.id },
    data: {
      blocked: { increment: blockedDelta },
      reserved: { increment: reservedDelta },
      version: { increment: 1 },
    },
  });
  const identity = ids(scope);
  const receipt = { hold: holdDto(hold), movementId: identity.id };
  await tx.financeStockMovement.create({
    data: {
      ...identity,
      itemId: stock.id,
      stockHoldId: hold.id,
      kind: `hold_${input.transition}`,
      delta: 0,
      reservedDelta,
      blockedDelta,
      reason: hold.reference,
      externalKey: input.externalKey,
      requestHash: input.requestHash,
      reservationReceipt: receipt,
    },
  });
  await audit(tx, scope, `inventory.hold.${input.transition}`, hold.id, {
    itemId: stock.id,
    movementId: identity.id,
    kind: hold.kind,
    quantity: hold.quantity,
  });
  await publishSetComponentStockChange(tx, scope, {
    articleId: stock.articleId,
    stockItemId: stock.id,
    movementId: identity.id,
  });
  return receipt;
}

export async function listStockHolds(tx: DbTx, scope: Scope, itemId: string) {
  await position(tx, scope, itemId);
  const holds = await tx.inventoryStockHold.findMany({
    where: { ...tenant(scope), itemId, status: "active" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: holdSelect,
  });
  return { items: holds.map(holdDto) };
}

/** Uses the native creation checks before either a preview or a stock posting. */
export async function previewStockHold(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: Pick<z.infer<typeof createStockHoldInput>, "kind" | "quantity" | "expiresAt">,
  at = new Date(),
) {
  const expiry = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiry && +expiry <= +at) fail("STOCK_HOLD_EXPIRY_INVALID", 422);
  const stock = await position(tx, scope, itemId);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...tenant(scope), id: stock.articleId },
    select: {
      version: true,
      articleType: true,
      lifecycle: true,
      stockMode: true,
      trackingMode: true,
      salesEnabled: true,
      purchasingEnabled: true,
    },
  });
  if (!article || !canTrackStock(article)) fail("ARTICLE_STOCK_DISABLED");
  if (article.trackingMode !== "none") fail("TRACKED_STOCK_HOLD_UNSUPPORTED");
  if (input.kind === "reservation") {
    const saleBlocked = articleOperations(article).sale;
    if (saleBlocked) fail(saleBlocked);
  }
  const locations = await readStockLocations(tx, scope, [stock]);
  if (
    input.kind === "reservation" &&
    !withStockAvailability(stock, locations).reservationEligible
  )
    fail("STOCK_LOCATION_NOT_RESERVABLE");
  const free = await stockWithdrawalCapacity(tx, scope, stock.id);
  if (input.quantity > free)
    fail("STOCK_UNAVAILABLE");
  return { stock, articleVersion: article.version, free };
}

export async function createStockHold(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: z.infer<typeof createStockHoldInput>,
  at = new Date(),
) {
  const { externalKey, expiresAt, ...fields } = input;
  const receiptKey = `${stockHoldKeyPrefix}request:${hash(externalKey)}`;
  const expiry = expiresAt ? new Date(expiresAt) : null;
  const requestHash = hash({
    operation: "create",
    itemId,
    ...fields,
    expiresAt: expiry?.toISOString() ?? null,
  });
  const existing = await replay(tx, scope, receiptKey, requestHash);
  if (existing) return existing;
  const { stock } = await previewStockHold(tx, scope, itemId, input, at);
  const hold = await tx.inventoryStockHold.create({
    data: {
      ...ids(scope),
      itemId,
      ...fields,
      expiresAt: expiry,
      createdBy: scope.userId,
      createdAt: at,
    },
    select: holdSelect,
  });
  if (expiry) {
    await tx.$executeRaw`UPDATE "Project" SET "workDueAt" = ${expiry}
      WHERE id = ${scope.projectId}::uuid AND "workspaceId" = ${scope.workspaceId}::uuid
        AND ("workDueAt" IS NULL OR "workDueAt" > ${expiry})`;
  }
  return book(tx, scope, stock, hold, {
    externalKey: receiptKey,
    requestHash,
    transition: "created",
  });
}

async function close(
  tx: DbTx,
  scope: Scope,
  stock: Position,
  hold: Hold,
  externalKey: string,
  requestHash: string,
  transition: "released" | "expired",
  at: Date,
) {
  const closed = await tx.inventoryStockHold.update({
    where: { id: hold.id, status: "active" },
    data: { status: transition, closedAt: at },
    select: holdSelect,
  });
  return book(tx, scope, stock, closed, {
    externalKey,
    requestHash,
    transition,
  });
}

export async function releaseStockHold(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  holdId: string,
  input: z.infer<typeof releaseStockHoldInput>,
  at = new Date(),
) {
  const externalKey = `${stockHoldKeyPrefix}request:${hash(input.externalKey)}`;
  const requestHash = hash({ operation: "release", itemId, holdId });
  const existing = await replay(tx, scope, externalKey, requestHash);
  if (existing) return existing;
  const hold =
    (await findHold(tx, scope, itemId, holdId)) ?? fail("NOT_FOUND", 404);
  if (hold.status !== "active") fail("STOCK_HOLD_CLOSED");
  return close(
    tx,
    scope,
    await position(tx, scope, itemId),
    hold,
    externalKey,
    requestHash,
    "released",
    at,
  );
}

export async function expireStockHolds(tx: DbTx, scope: Scope, at: Date) {
  const due = await tx.inventoryStockHold.findMany({
    where: { ...tenant(scope), status: "active", expiresAt: { lte: at } },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    take: 50,
    select: holdSelect,
  });
  for (const hold of due) {
    await close(
      tx,
      scope,
      await position(tx, scope, hold.itemId),
      hold,
      `${stockHoldKeyPrefix}expiry:${hold.id}`,
      hash({ operation: "expiry", holdId: hold.id }),
      "expired",
      at,
    );
  }
  return due.length;
}

export async function nextStockHoldExpiry(tx: DbTx, scope: Scope) {
  return (
    (
      await tx.inventoryStockHold.findFirst({
        where: { ...tenant(scope), status: "active", expiresAt: { not: null } },
        orderBy: { expiresAt: "asc" },
        select: { expiresAt: true },
      })
    )?.expiresAt ?? null
  );
}
