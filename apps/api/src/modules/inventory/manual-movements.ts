import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ManualMovementCommit,
  ManualMovementInput,
} from "../../../../../packages/schemas/src/inventory-manual-movements.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { articleOperations } from "./article-policy.ts";
import {
  assessProductOperation,
  assertProductOperation,
  requireProductOperationAllowed,
} from "./regulatory-operations.ts";
import { appendPhysicalStockMovement } from "./service.ts";
import { allocateSalesForReceipt } from "./receipt-allocation.ts";
import {
  MAX_STOCK_QUANTITY,
  readTrackingAvailability,
  stockWithdrawalCapacity,
} from "./stock-balances.ts";
import { requireLocation } from "./stock-location-preferences.ts";
import {
  postTrackedMovement,
  validateTrackedReceiptIdentity,
} from "./tracked-movements.ts";
import {
  allocateTrackedStock,
  readTrackingPolicy,
  trackingMovementPrefix,
} from "./tracking-policy.ts";

export const manualMovementAction = "inventory.manual_movement.confirmed";
export const manualMovementKeyPrefix = trackingMovementPrefix + "manual:";
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const fail = (code: string, status = 409): never => {
  throw new DomainError(code, status);
};

function quantities({ expectedQuantity, actualQuantity }: ManualMovementInput) {
  return {
    expectedQuantity,
    actualQuantity,
    discrepancy: actualQuantity - expectedQuantity,
  };
}

function dispatchInput(articleId: string, quantity: number, id: string) {
  return {
    action: "dispatch" as const,
    items: [{ articleId, quantity: String(quantity) }],
    destinationCountry: null,
    reference: { kind: "manual_withdrawal", id },
  };
}

async function plan(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: ManualMovementInput,
) {
  const identity = tenant(scope);
  const position = await tx.financeStockItem.findFirst({
    where: { ...identity, id: itemId },
  });
  if (!position) return fail("NOT_FOUND", 404);
  if (!position.stockLocationId) return fail("STOCK_LOCATION_UNAVAILABLE");
  const location = await requireLocation(tx, scope, position.stockLocationId);
  const warehouse = await tx.inventoryWarehouse.findFirstOrThrow({
    where: { ...identity, id: location.warehouseId },
    select: { id: true, code: true, type: true, version: true },
  });
  if (warehouse.type !== "standard" || location.zone === "quarantine")
    return fail("MANUAL_MOVEMENT_LOCATION_UNSUPPORTED");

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
  if (!article) return fail("NOT_FOUND", 404);
  const blocked = articleOperations(article).stock;
  if (blocked) return fail(blocked);

  const policy = await readTrackingPolicy(tx, scope, position.articleId);
  const delta =
    input.kind === "receipt" ? input.actualQuantity : -input.actualQuantity;
  const free = await stockWithdrawalCapacity(tx, scope, itemId);
  if (free + delta < 0 || position.onHand + delta > MAX_STOCK_QUANTITY)
    return fail("STOCK_UNAVAILABLE");
  if (policy.mode === "serial" && input.actualQuantity !== 1)
    return fail("TRACKING_SERIAL_QUANTITY_INVALID", 422);

  let lotId: string | null = null;
  let traceIds: string[] = [];
  if (input.kind === "receipt") {
    if (policy.mode === "none") {
      if (input.lotCode || input.expiresOn || input.serial)
        return fail("MANUAL_MOVEMENT_UNEXPECTED_TRACKING", 422);
    } else {
      lotId = await validateTrackedReceiptIdentity(
        tx,
        scope,
        position.articleId,
        policy,
        input,
      );
    }
  } else {
    if (policy.mode === "none" && input.traceId)
      return fail("MANUAL_MOVEMENT_UNEXPECTED_TRACKING", 422);
    if (policy.mode !== "none") {
      if (!input.traceId) return fail("MANUAL_MOVEMENT_TRACE_REQUIRED", 422);
      const allocation = await allocateTrackedStock(
        tx,
        scope,
        itemId,
        policy,
        input.actualQuantity,
        input.traceId,
      );
      traceIds = allocation.map(({ id }) => id);
    }
  }

  const available =
    policy.mode === "none"
      ? free
      : Math.min(
          free,
          (await readTrackingAvailability(tx, scope, [position])).get(itemId)
            ?.available ?? 0,
        );
  const assessment =
    input.kind === "withdrawal"
      ? await assessProductOperation(
          tx,
          scope,
          dispatchInput(position.articleId, input.actualQuantity, itemId),
        )
      : null;
  if (assessment) requireProductOperationAllowed(assessment);

  const destination = {
    itemId,
    warehouseId: warehouse.id,
    warehouseCode: warehouse.code,
    locationId: location.id,
    locationCode: location.code,
    zone: location.zone,
  };
  const previewToken = hash({
    scope: { ...identity, userId: scope.userId },
    destination,
    input,
    warehouseVersion: warehouse.version,
    locationVersion: location.version,
    positionVersion: position.version,
    policy,
    available,
    lotId,
    traceIds,
    revisions: assessment?.revisions
      .map(({ domain, id, revision }) => `${domain}:${id}:${revision}`)
      .sort(),
  });
  return {
    position,
    policy,
    delta,
    preview: {
      ...destination,
      ...quantities(input),
      available,
      traceIds,
      previewToken,
    },
  };
}

export async function previewManualMovement(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  input: ManualMovementInput,
) {
  return (await plan(tx, scope, itemId, input)).preview;
}

/** The HTTP owner executes this inside the standard project-locked transaction. */
export async function commitManualMovement(
  tx: DbTx,
  scope: Scope,
  itemId: string,
  { externalKey: clientKey, previewToken, ...input }: ManualMovementCommit,
) {
  const identity = tenant(scope);
  // Nested in the reserved tracking namespace. Native routes cannot append these keys.
  const externalKey = manualMovementKeyPrefix + hash(clientKey);
  const requestHash = hash({ itemId, input });
  const resultQuantities = quantities(input);
  const old = await tx.financeStockMovement.findFirst({
    where: { ...identity, externalKey },
    select: { id: true, itemId: true, kind: true, delta: true, requestHash: true },
  });
  if (old) {
    if (old.requestHash !== requestHash) return fail("RETRY_CONFLICT");
    await allocateSalesForReceipt(tx, scope, old, "replay");
    const rows = await tx.inventoryStockTraceMovement.findMany({
      where: { ...identity, movementId: old.id },
      select: { traceId: true },
      orderBy: { traceId: "asc" },
    });
    return {
      movementId: old.id,
      traceIds: rows.map(({ traceId }) => traceId),
      ...resultQuantities,
    };
  }

  const planned = await plan(tx, scope, itemId, input).catch(
    (error: unknown) => {
      if (
        error instanceof DomainError &&
        [404, 409, 422].includes(error.status)
      )
        return fail("MANUAL_MOVEMENT_PREVIEW_STALE");
      throw error;
    },
  );
  const { position, policy, delta, preview } = planned;
  if (preview.previewToken !== previewToken)
    return fail("MANUAL_MOVEMENT_PREVIEW_STALE");

  const result =
    policy.mode === "none"
      ? await postUntrackedMovement(tx, scope, position, input, {
          externalKey,
          requestHash,
          delta,
        })
      : await postTrackedMovement(
          tx,
          scope,
          position.id,
          { ...input, externalKey: clientKey, quantity: input.actualQuantity },
          { externalKey, requestHash },
        );
  await audit(tx, scope, manualMovementAction, result.movementId, {
    itemId,
    warehouseId: preview.warehouseId,
    warehouseCode: preview.warehouseCode,
    locationId: preview.locationId,
    locationCode: preview.locationCode,
    zone: preview.zone,
    kind: input.kind,
    reason: input.reason,
    ...resultQuantities,
    traceIds: result.traceIds,
  });
  return { ...result, ...resultQuantities };
}

async function postUntrackedMovement(
  tx: DbTx,
  scope: Scope,
  position: Parameters<typeof appendPhysicalStockMovement>[2],
  input: ManualMovementInput,
  movement: { externalKey: string; requestHash: string; delta: number },
) {
  const id = ids(scope).id;
  if (input.kind === "withdrawal")
    await assertProductOperation(
      tx,
      scope,
      dispatchInput(position.articleId, input.actualQuantity, id),
    );
  await appendPhysicalStockMovement(
    tx,
    scope,
    position,
    {
      ...movement,
      id,
      kind: input.kind,
      reason: input.reason,
    },
    "inventory.stock.moved",
  );
  return { movementId: id, traceIds: [] };
}
