import { assertSerialStockVacant } from "./stock-transit-guard.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ProductOperationInput } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import {
  ids,
  key,
  text,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { stockTraceCode } from "../../../../../packages/schemas/src/inventory-manual-movements.ts";
import { DomainError, hash } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import { allocateSalesForReceipt } from "./receipt-allocation.ts";
import { assertProductOperation } from "./regulatory-operations.ts";
import {
  appendPhysicalStockMovement,
  customerReturnInspectionKinds,
} from "./service.ts";
import { requireLocation } from "./stock-location-preferences.ts";
import {
  allocateTrackedStock,
  readTrackingPolicy,
  packagingMaterialMovementPrefix,
  trackingMovementPrefix,
  type TrackingPolicy,
} from "./tracking-policy.ts";

const common = {
  externalKey: key,
  reason: text,
  quantity: z.int().positive().max(1_000_000),
};
const origin = { traceId: z.uuid(), originMovementId: z.uuid() };
export const trackedMovementInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("receipt"),
    lotCode: stockTraceCode.optional(),
    expiresOn: z.iso.date().optional(),
    serial: stockTraceCode.optional(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("withdrawal"),
    traceId: z.uuid().optional(),
  }),
  z.strictObject({ ...common, kind: z.literal("return"), ...origin }),
  z.strictObject({
    ...common,
    kind: z.literal("inspection_restock"),
    ...origin,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("inspection_dispose"),
    ...origin,
  }),
]);
export const trackedMovementReceipt = z.object({
  movementId: z.uuid(),
  traceIds: z.array(z.uuid()),
});
type Input = z.infer<typeof trackedMovementInput>;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
function fail(code: string, status = 409): never {
  throw new DomainError(code, status);
}

export async function validateTrackedReceiptIdentity(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  policy: TrackingPolicy,
  input: Pick<
    Extract<Input, { kind: "receipt" }>,
    "lotCode" | "expiresOn" | "serial"
  >,
) {
  if (
    (policy.mode === "lot" && (!input.lotCode || input.serial)) ||
    (policy.mode === "serial" && !input.serial) ||
    (policy.expiryRequired && (!input.lotCode || !input.expiresOn)) ||
    (input.expiresOn && !input.lotCode)
  )
    fail("TRACKING_RECEIPT_IDENTITY_REQUIRED", 422);
  if (
    input.serial &&
    (await tx.inventoryStockTrace.findFirst({
      where: { ...tenant(scope), serial: input.serial },
      select: { id: true },
    }))
  )
    fail("TRACKING_DUPLICATE_SERIAL");
  if (!input.lotCode) return null;
  const lot = await tx.inventoryStockLot.findFirst({
    where: { ...tenant(scope), articleId, code: input.lotCode },
    select: { id: true, expiresOn: true },
  });
  const previous = lot?.expiresOn?.toISOString().slice(0, 10) ?? null;
  if (lot && previous !== (input.expiresOn ?? null))
    fail("TRACKING_LOT_EXPIRY_CONFLICT");
  return lot?.id ?? null;
}

export async function postTrackedMovement(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: Input,
  ledgerIdentity?: {
    externalKey: string;
    requestHash: string;
    dispatch?: Pick<ProductOperationInput, "destinationCountry" | "shipment" | "reference">;
  },
) {
  const identity = tenant(scope);
  const externalKey =
    ledgerIdentity?.externalKey ??
    trackingMovementPrefix + hash(input.externalKey);
  const requestHash = ledgerIdentity?.requestHash ?? hash({ itemId, ...input });
  const old = await tx.financeStockMovement.findFirst({
    where: { ...identity, externalKey },
    select: { id: true, itemId: true, kind: true, delta: true, requestHash: true },
  });
  if (old) {
    if (old.requestHash !== requestHash) fail("RETRY_CONFLICT");
    await allocateSalesForReceipt(tx, scope, old, "replay");
    const rows = await tx.inventoryStockTraceMovement.findMany({
      where: { ...identity, movementId: old.id },
      select: { traceId: true },
      orderBy: { traceId: "asc" },
    });
    return { movementId: old.id, traceIds: rows.map(({ traceId }) => traceId) };
  }
  const position = await tx.financeStockItem.findFirst({
    where: { ...identity, id: itemId },
  });
  if (!position) fail("NOT_FOUND", 404);
  if (!position.stockLocationId) fail("STOCK_LOCATION_UNAVAILABLE");
  await requireLocation(tx, scope, position.stockLocationId);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...identity, id: position.articleId },
    select: {
      articleType: true,
      stockMode: true,
      lifecycle: true,
      salesEnabled: true,
      purchasingEnabled: true,
    },
  });
  if (!article) fail("NOT_FOUND", 404);
  const stockRestriction = articleOperations(article).stock;
  if (stockRestriction) fail(stockRestriction);
  const policy = await readTrackingPolicy(tx, scope, position.articleId);
  if (policy.mode === "none") fail("TRACKING_POLICY_REQUIRED");
  if (policy.mode === "serial" && input.quantity !== 1)
    fail("TRACKING_SERIAL_QUANTITY_INVALID", 422);

  let lotId: string | null = null;
  let portions: { id: string; quantity: number }[];
  if (input.kind === "receipt") {
    lotId = await validateTrackedReceiptIdentity(
      tx,
      scope,
      position.articleId,
      policy,
      input,
    );
    if (!lotId && input.lotCode) {
      const row = await tx.inventoryStockLot.create({
        data: {
          ...ids(scope),
          articleId: position.articleId,
          code: input.lotCode,
          expiresOn: input.expiresOn
            ? new Date(input.expiresOn + "T00:00:00.000Z")
            : null,
        },
        select: { id: true },
      });
      lotId = row.id;
    }
    portions = [{ id: ids(scope).id, quantity: input.quantity }];
  } else if (input.kind === "withdrawal") {
    portions = await allocateTrackedStock(
      tx,
      scope,
      itemId,
      policy,
      input.quantity,
      input.traceId,
    );
  } else {
    const source = await tx.inventoryStockTraceMovement.findFirst({
      where: {
        ...identity,
        itemId,
        traceId: input.traceId,
        movementId: input.originMovementId,
      },
      select: { delta: true, inspectionDelta: true },
    });
    if (!source) fail("NOT_FOUND", 404);
    const originMovement = await tx.financeStockMovement.findFirst({
      where: { ...identity, id: input.originMovementId, itemId },
      select: { kind: true, externalKey: true },
    });
    if (
      originMovement?.externalKey.startsWith(packagingMaterialMovementPrefix) &&
      !ledgerIdentity?.externalKey.startsWith(packagingMaterialMovementPrefix)
    )
      fail("PACKAGING_MATERIAL_ORIGIN_INVALID");
    const isReturn = input.kind === "return";
    if (
      !originMovement ||
      (isReturn
        ? !["withdrawal", "delivery"].includes(originMovement.kind)
        : originMovement.kind !== customerReturnInspectionKinds.receipt)
    )
      fail("TRACKING_RETURN_ORIGIN_INVALID", 422);
    const sourceQuantity = isReturn ? -source.delta : source.inspectionDelta;
    const offsets = await tx.inventoryStockTraceMovement.aggregate({
      where: {
        ...identity,
        itemId,
        traceId: input.traceId,
        reversesMovementId: input.originMovementId,
      },
      _sum: { inspectionDelta: true },
    });
    if (
      sourceQuantity <
      input.quantity + Math.abs(offsets._sum.inspectionDelta ?? 0)
    )
      fail("TRACKING_RETURN_QUANTITY_INVALID");
    if (isReturn && policy.mode === "serial") {
      const trace = await tx.inventoryStockTrace.findFirstOrThrow({
        where: { ...identity, itemId, id: input.traceId }, select: { serial: true },
      });
      if (trace.serial) await assertSerialStockVacant(tx, scope, trace.serial);
    }
    portions = [{ id: input.traceId, quantity: input.quantity }];
  }

  const delta =
    input.kind === "receipt" || input.kind === "inspection_restock"
      ? input.quantity
      : input.kind === "withdrawal"
        ? -input.quantity
        : 0;
  const inspectionDelta =
    input.kind === "return"
      ? input.quantity
      : input.kind === "inspection_restock" ||
          input.kind === "inspection_dispose"
        ? -input.quantity
        : 0;
  const kind =
    input.kind === "return"
      ? customerReturnInspectionKinds.receipt
      : input.kind === "inspection_restock"
        ? customerReturnInspectionKinds.restock
        : input.kind === "inspection_dispose"
          ? customerReturnInspectionKinds.dispose
          : input.kind;
  const movementId = ids(scope).id;
  if (input.kind === "withdrawal")
    await assertProductOperation(tx, scope, {
      action: "dispatch",
      items: [
        { articleId: position.articleId, quantity: String(input.quantity) },
      ],
      destinationCountry: null,
      reference: { kind: "tracked_withdrawal", id: movementId },
      ...ledgerIdentity?.dispatch,
    });
  const movement = await appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      id: movementId,
      externalKey,
      requestHash,
      reason: input.reason,
      kind,
      delta,
      inspectionDelta,
    },
    "inventory.tracking.moved",
    true,
  );
  for (const portion of portions) {
    const traceDelta = Math.sign(delta) * portion.quantity;
    const traceInspectionDelta = Math.sign(inspectionDelta) * portion.quantity;
    if (input.kind === "receipt") {
      await tx.inventoryStockTrace.create({
        data: {
          ...identity,
          id: portion.id,
          articleId: position.articleId,
          itemId,
          lotId,
          serial: input.serial ?? null,
          receiptMovementId: movement.id,
          receivedAt: movement.createdAt,
          onHand: portion.quantity,
        },
      });
    } else {
      await tx.inventoryStockTrace.update({
        where: { id: portion.id },
        data: {
          onHand: { increment: traceDelta },
          inspectionOnHand: { increment: traceInspectionDelta },
        },
      });
    }
    await tx.inventoryStockTraceMovement.create({
      data: {
        ...identity,
        itemId,
        traceId: portion.id,
        movementId: movement.id,
        delta: traceDelta,
        reservedDelta: 0,
        inspectionDelta: traceInspectionDelta,
        reversesMovementId:
          "originMovementId" in input ? input.originMovementId : null,
      },
    });
  }
  await allocateSalesForReceipt(tx, scope, movement);
  return {
    movementId: movement.id,
    traceIds: portions.map(({ id }) => id).sort(),
  };
}
