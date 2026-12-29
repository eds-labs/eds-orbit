import { publishPackTaskOnConfirmedPick } from "../../platform/packtisch/assignments.ts";
import { publishErpWorkflowPrerequisite } from "../../platform/events/erp-workflow-events.ts";
import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPickListConfirmInput,
  salesPickListPreviewInput,
  type SalesPickListConfirmation,
  type SalesPickListPreview,
} from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  assertSalesPickStockAccess,
  readSalesPickStock,
  requireProductOperationAllowed,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { regulatoryItems } from "./operations-context.ts";
import {
  activeOrderPickLock,
  latestSalesPickConfirmation,
  nextSalesPickCreatedAt,
  readConfirmedPickPlan,
  storeSalesPickPlan,
} from "./pick-lock.ts";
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
  forDispatch = false,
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
  // Manual picking is internal. Shipping readiness also requires a known
  // dispatch decision and has no carrier or packaging context at this stage.
  if (
    forDispatch &&
    assessment.decision === "incomplete" &&
    assessment.issues.every(({ code }) => code === "TRANSPORT_CONTEXT_REQUIRED")
  )
    throw conflict("TRANSPORT_CONTEXT_REQUIRED");
  if (
    forDispatch ||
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

export function previewShippingReadyPick(
  tx: DbTx,
  scope: Scope,
  order: Order,
  lines: Selection,
) {
  return currentPlan(tx, scope, order, normalizeSelection(lines), true);
}

function receipt(row: {
  id: string;
  createdAt: Date;
  payload: unknown;
}): SalesPickListConfirmation {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    plan: readConfirmedPickPlan(row.payload),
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
  const requestHash = hash({
    orderId,
    actorId: scope.userId,
    previewToken,
    lines,
  });
  return confirmPick(
    tx,
    scope,
    orderId,
    requestId,
    requestHash,
    async (order) => {
      let plan: SalesPickListPreview;
      try {
        plan = await currentPlan(tx, scope, order, lines);
      } catch (error) {
        if (
          error instanceof DomainError &&
          [404, 409, 422].includes(error.status)
        )
          throw conflict("PICK_LIST_STALE");
        throw error;
      }
      if (plan.previewToken !== previewToken) throw conflict("PICK_LIST_STALE");
      return plan;
    },
  );
}

/** Use the native confirmation journal, with all shipping prerequisites
 * rechecked inside the owning project-locked transaction for new claims. */
export async function confirmPickWithShippingReadiness(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: { requestId: string; readinessToken: string },
  prepare: (order: Order) => Promise<SalesPickListPreview>,
) {
  await requireModule(tx, scope);
  await assertSalesPickStockAccess(tx, scope);
  const requestHash = hash({
    orderId,
    actorId: scope.userId,
    readinessToken: input.readinessToken,
  });
  return confirmPick(tx, scope, orderId, input.requestId, requestHash, prepare);
}

async function confirmPick(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  requestId: string,
  requestHash: string,
  prepare: (order: Order) => Promise<SalesPickListPreview>,
) {
  const order = await orderView(tx, scope, orderId, {
    includeFollowupDocuments: false,
  });
  const where = tenant(scope);
  const previous = await tx.salesPickConfirmation.findFirst({
    where: { ...where, requestId },
  });
  if (previous) {
    if (previous.requestHash !== requestHash) throw conflict("RETRY_CONFLICT");
    return receipt(previous);
  }

  const plan = await prepare(order);
  const { previewToken } = plan;
  if (await activeOrderPickLock(tx, scope, orderId))
    throw conflict("PICK_LIST_ALREADY_CONFIRMED");
  const latest = await latestSalesPickConfirmation(tx, scope, orderId);
  const progressToken = hash({
    previousConfirmationId: latest?.id,
    previewToken,
  });

  const row = await tx.salesPickConfirmation.create({
    data: {
      id: randomUUID(),
      ...where,
      orderId,
      requestId,
      requestHash,
      previewToken,
      progressToken,
      createdAt: nextSalesPickCreatedAt(latest?.createdAt),
      payload: storeSalesPickPlan(plan, order.lines),
      confirmedBy: scope.userId,
    },
  });
  await publishPackTaskOnConfirmedPick(tx, scope, {
    id: orderId,
    version: order.version,
    methodId: order.deliveryDetails?.shippingMethod?.id,
    promisedDeliveryOn: order.promisedDeliveryOn,
  }, row.id, plan);
  await audit(tx, scope, "sales.pick-list.confirmed", row.id, { orderId });
  await publishErpWorkflowPrerequisite(tx, scope, orderId, "pick");
  return receipt(row);
}
