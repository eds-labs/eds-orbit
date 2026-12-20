import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPickListConfirmInput,
  salesPickListPreviewInput,
  salesPickListPreviewView,
  type SalesPickListConfirmation,
  type SalesPickListPreview,
} from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  assertSalesPickStockAccess,
  readSalesPickStock,
  salesPickStockProgress,
  requireProductOperationAllowed,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { regulatoryItems } from "./operations-context.ts";
import { orderView, planReservedDeliveryOrder } from "./service.ts";
import { physicalLine, storedSetSnapshot } from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const conflict = (code: string) => new DomainError(code, 409);

type Selection = { lineId: string; quantity: SalesQuantity }[];
type Order = Awaited<ReturnType<typeof orderView>>;

function normalizeSelection(lines?: Selection) {
  return lines
    ?.map(({ lineId, quantity }) => ({
      lineId: lineId.toLowerCase(),
      quantity: normalizeSalesQuantity(quantity),
    }))
    .sort((a, b) => a.lineId.localeCompare(b.lineId));
}

async function currentPlan(
  tx: DbTx,
  scope: Scope,
  order: Order,
  requested?: Selection,
): Promise<SalesPickListPreview> {
  if (order.directFulfillment) throw conflict("ORDER_DIRECT_FULFILLMENT");
  const eligible = order.lines.filter(
    (line) =>
      physicalLine(line) && compareSalesQuantities(line.reserved, 0) > 0,
  );
  const byLine = new Map(eligible.map((line) => [line.id, line]));
  const lines =
    requested ??
    eligible.map(({ id, reserved: quantity }) => ({ lineId: id, quantity }));
  if (!lines.length) throw conflict("PICK_LIST_EMPTY");
  for (const { lineId } of lines) {
    if (!order.lines.some(({ id }) => id === lineId))
      throw new DomainError("NOT_FOUND", 404);
    if (!byLine.has(lineId)) throw conflict("PICK_LINE_NOT_RESERVED");
  }

  const { destination, selected } = planReservedDeliveryOrder(order, { lines });
  const assessment = await assessProductOperation(tx, scope, {
    action: "dispatch",
    items: await regulatoryItems(tx, scope, selected),
    destinationCountry: destination?.country ?? null,
    shipment: null,
    reference: { kind: "order", id: order.id },
  });
  // Picking is internal. The delivery owner validates the actual carrier,
  // packaging and transport context when dispatch is booked.
  if (
    assessment.decision === "blocked" ||
    assessment.issues.some(({ code }) => code !== "TRANSPORT_CONTEXT_REQUIRED")
  )
    requireProductOperationAllowed(assessment);

  const stock = await readSalesPickStock(
    tx,
    scope,
    selected.flatMap(({ line, components }) =>
      components.map(({ itemId, quantity }) => ({
        itemId,
        quantity,
        ownerLineId: line.id,
      })),
    ),
  );
  const grouped = new Map<string, SalesPickListPreview["groups"][number]>();
  for (const {
    warehouse,
    bin,
    ownerLineId,
    slices,
    itemId,
    articleId,
    sku,
    itemTitle,
    unitCode,
  } of stock) {
    const line = byLine.get(ownerLineId)!;
    const set = storedSetSnapshot(line);
    const component = set?.components.find((entry) => entry.itemId === itemId);
    const group = grouped.get(bin.id) ?? {
      warehouseId: warehouse.id,
      warehouseCode: warehouse.code,
      warehouseName: warehouse.name,
      binId: bin.id,
      binCode: bin.code,
      positions: [],
    };
    for (const { quantity, ...trace } of slices) {
      group.positions.push({
        lineId: ownerLineId,
        lineNo: line.position + 1,
        itemId,
        articleId,
        sku,
        itemTitle,
        quantity: String(quantity),
        unitCode:
          component?.baseUnitCode ??
          line.unitSnapshot?.baseUnitCode ??
          unitCode,
        ...trace,
      });
    }
    grouped.set(bin.id, group);
  }

  const plan = {
    orderId: order.id,
    lines: lines
      .map(({ lineId, quantity }) => ({ lineId, quantity: String(quantity) }))
      .sort(
        (a, b) =>
          byLine.get(a.lineId)!.position - byLine.get(b.lineId)!.position,
      ),
    groups: [...grouped.values()].sort(
      (a, b) =>
        a.warehouseCode.localeCompare(b.warehouseCode) ||
        a.binCode.localeCompare(b.binCode) ||
        a.binId.localeCompare(b.binId),
    ),
  };
  for (const group of plan.groups) {
    group.positions.sort(
      (a, b) => a.lineNo - b.lineNo || a.itemId.localeCompare(b.itemId),
    );
  }
  const previewToken = hash({
    scope: tenant(scope),
    plan,
    destination,
    orderVersion: order.version,
    orderRevision: order.orderRevision,
    lines: selected
      .map(({ line }) => ({
        id: line.id,
        reserved: line.reserved,
        delivered: line.delivered,
        canceled: line.canceled,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    stock: stock
      .map(
        ({
          itemId,
          ownerLineId,
          stockVersion,
          policyVersion,
          warehouse,
          bin,
        }) => ({
          itemId,
          ownerLineId,
          stockVersion,
          policyVersion,
          warehouseVersion: warehouse.version,
          binVersion: bin.version,
        }),
      )
      .sort(
        (a, b) =>
          a.ownerLineId.localeCompare(b.ownerLineId) ||
          a.itemId.localeCompare(b.itemId),
      ),
    revisions: assessment.revisions,
  });
  return { ...plan, previewToken };
}

export async function previewSalesPickList(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, scope);
  await assertSalesPickStockAccess(tx, scope);
  const input = salesPickListPreviewInput.parse(raw);
  return currentPlan(
    tx,
    scope,
    await orderView(tx, scope, orderId),
    normalizeSelection(input.lines),
  );
}

/**
 * A whole order can have one outstanding pick at each native stock milestone.
 * The native journal count changes after release and re-reservation at the
 * same quantity. Unrelated stock movements and metadata edits leave it stable.
 */
async function orderProgressToken(tx: DbTx, scope: Scope, order: Order) {
  const physical = order.lines.filter(physicalLine);
  const positionIds = physical.flatMap((line) => {
    const set = storedSetSnapshot(line);
    if (set) return set.components.map(({ itemId }) => itemId);
    return line.itemId ? [line.itemId] : [];
  });
  const movementCount = await salesPickStockProgress(
    tx,
    scope,
    order.id,
    positionIds,
  );
  return hash({
    movementCount,
    lines: physical
      .map(({ id, reserved, delivered }) => ({ id, reserved, delivered }))
      .filter(
        ({ reserved, delivered }) =>
          compareSalesQuantities(reserved, 0) > 0 ||
          compareSalesQuantities(delivered, 0) > 0,
      )
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function receipt(row: {
  id: string;
  createdAt: Date;
  payload: unknown;
}): SalesPickListConfirmation {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    plan: salesPickListPreviewView.parse(row.payload),
  };
}

/** Run in the same project transaction used by Sales reservation and delivery. */
export async function confirmSalesPickList(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesPickListConfirmation> {
  await requireModule(tx, scope);
  await assertSalesPickStockAccess(tx, scope);
  const input = salesPickListConfirmInput.parse(raw);
  const requestId = input.requestId.toLowerCase();
  const lines = normalizeSelection(input.lines);
  const { previewToken } = input;
  const order = await orderView(tx, scope, orderId);
  const where = tenant(scope);
  const requestHash = hash({
    orderId,
    actorId: scope.userId,
    previewToken,
    lines,
  });
  const previous = await tx.salesPickConfirmation.findFirst({
    where: { ...where, requestId },
  });
  if (previous) {
    if (previous.requestHash !== requestHash) throw conflict("RETRY_CONFLICT");
    return receipt(previous);
  }

  let plan: SalesPickListPreview;
  try {
    plan = await currentPlan(tx, scope, order, lines);
  } catch (error) {
    if (error instanceof DomainError && [404, 409, 422].includes(error.status))
      throw conflict("PICK_LIST_STALE");
    throw error;
  }
  if (plan.previewToken !== previewToken) throw conflict("PICK_LIST_STALE");
  const progressToken = await orderProgressToken(tx, scope, order);
  if (
    await tx.salesPickConfirmation.findFirst({
      where: { ...where, orderId, progressToken },
      select: { id: true },
    })
  )
    throw conflict("PICK_LIST_ALREADY_CONFIRMED");

  const row = await tx.salesPickConfirmation.create({
    data: {
      id: randomUUID(),
      ...where,
      orderId,
      requestId,
      requestHash,
      previewToken,
      progressToken,
      payload: json(plan),
      confirmedBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.pick-list.confirmed", row.id, { orderId });
  return receipt(row);
}
