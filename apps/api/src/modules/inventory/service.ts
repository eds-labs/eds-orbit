import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  ids,
  text,
  key,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { requireFreeSku } from "./identifiers.ts";
import { inventoryCode } from "./identity-schemas.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { READ, WRITE } from "./permissions.ts";
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};
const legacyStock = { articleId: true } as const;
const found = <T>(v: T | null): T => {
  if (!v) throw new DomainError("NOT_FOUND", 404);
  return v;
};
export async function requireInventoryAccess(
  tx: DbTx,
  s: Scope,
  write = false,
) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "inventory"), write ? WRITE : READ);
}
export async function createStockItem(tx: DbTx, s: Scope, raw: unknown) {
  await requireInventoryAccess(tx, s, true);
  const i = z
    .object({ sku: inventoryCode, variant: text, unit: key, location: key })
    .strict()
    .parse(raw);
  const old = await tx.financeStockItem.findFirst({
    where: { projectId: s.projectId, sku: i.sku, location: i.location },
    omit: legacyStock,
  });
  if (old) {
    if (old.variant !== i.variant || old.unit !== i.unit)
      fail("RETRY_CONFLICT");
    return old;
  }
  // An exact legacy position replay is still supported. New stock positions
  // for an existing article require the explicit, UUID-based position route.
  await requireFreeSku(tx, s, i.sku);
  const article = await tx.inventoryArticle.create({
    data: { ...ids(s), sku: i.sku, name: i.variant, unit: i.unit },
    select: { id: true },
  });
  return tx.financeStockItem.create({
    data: { ...ids(s), ...i, articleId: article.id },
    omit: legacyStock,
  });
}
export async function moveStock(
  tx: DbTx,
  s: Scope,
  itemId: string,
  raw: unknown,
) {
  await requireInventoryAccess(tx, s, true);
  const i = z
    .object({
      externalKey: key,
      kind: z.enum(["receipt", "return", "withdrawal", "adjustment"]),
      delta: z.number().int().min(-1_000_000).max(1_000_000),
      reason: text,
    })
    .strict()
    .parse(raw);
  const requestHash = hash({ itemId, ...i });
  const old = await tx.financeStockMovement.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) fail("RETRY_CONFLICT");
    return old;
  }
  const item = found(
    await tx.financeStockItem.findFirst({
      where: { id: itemId, projectId: s.projectId },
    }),
  );
  if (
    !i.delta ||
    ((i.kind === "receipt" || i.kind === "return") && i.delta < 0) ||
    (i.kind === "withdrawal" && i.delta > 0)
  )
    fail("MOVEMENT_INVALID");
  if (item.onHand + i.delta < item.reserved) fail("STOCK_UNAVAILABLE");
  await tx.financeStockItem.update({
    where: { id: itemId },
    data: { onHand: { increment: i.delta }, version: { increment: 1 } },
  });
  const row = await tx.financeStockMovement.create({
    data: { ...ids(s), ...i, itemId, reservedDelta: 0, requestHash },
  });
  await audit(tx, s, "sales.stock.moved", row.id, { itemId, kind: i.kind });
  return row;
}

export async function listItems(tx: DbTx, s: Scope) {
  await requireInventoryAccess(tx, s);
  return tx.financeStockItem.findMany({
    where: { projectId: s.projectId },
    omit: legacyStock,
  });
}
export async function itemReference(tx: DbTx, s: Scope, id: string) {
  await requireInventoryAccess(tx, s);
  return found(
    await tx.financeStockItem.findFirst({
      where: { projectId: s.projectId, id },
      omit: legacyStock,
    }),
  );
}
export async function movementStatus(
  tx: DbTx,
  s: Scope,
  itemId: string,
  rawKey: unknown,
) {
  await requireInventoryAccess(tx, s, true);
  const externalKey = key
    .refine((value) => !value.includes("\0"))
    .parse(rawKey);
  const where = { workspaceId: s.workspaceId, projectId: s.projectId };
  found(
    await tx.financeStockItem.findFirst({
      where: { ...where, id: itemId },
      select: { id: true },
    }),
  );
  const movement = await tx.financeStockMovement.findFirst({
    where: { ...where, itemId, externalKey },
    select: {
      id: true,
      itemId: true,
      externalKey: true,
      kind: true,
      delta: true,
      reason: true,
    },
  });
  return { movement };
}
export async function reservationReplay(
  tx: DbTx,
  s: Scope,
  prefix: string,
  requestHash: string,
) {
  await requireInventoryAccess(tx, s, true);
  const old = await tx.financeStockMovement.findFirst({
    where: { projectId: s.projectId, externalKey: { startsWith: prefix } },
  });
  if (old && old.requestHash !== requestHash) fail("RETRY_CONFLICT");
  return !!old;
}
export async function applyStockDelta(
  tx: DbTx,
  s: Scope,
  input: {
    itemId: string;
    externalKey: string;
    requestHash: string;
    kind: string;
    delta: number;
    reservedDelta: number;
    reason: string;
  },
) {
  await requireInventoryAccess(tx, s, true);
  const old = await tx.financeStockMovement.findFirst({
    where: { projectId: s.projectId, externalKey: input.externalKey },
  });
  if (old) {
    if (old.requestHash !== input.requestHash) fail("RETRY_CONFLICT");
    return old;
  }
  const item = await itemReference(tx, s, input.itemId);
  const onHand = item.onHand + input.delta,
    reserved = item.reserved + input.reservedDelta;
  if (onHand < 0 || reserved < 0 || reserved > onHand)
    fail("STOCK_UNAVAILABLE");
  await tx.financeStockItem.update({
    where: { id: item.id },
    data: { onHand, reserved, version: { increment: 1 } },
  });
  return tx.financeStockMovement.create({ data: { ...ids(s), ...input } });
}
