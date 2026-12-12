import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesProcurementRequest,
  type SalesProcurementOptions,
  type SalesProcurementReason,
  type SalesProcurementView,
} from "../../../../../packages/schemas/src/sales-procurement.ts";
import { can, authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import {
  createSalesProcurementDraft,
  getSalesProcurementAccess,
  readSalesProcurementReferences,
  readSalesProcurementReplay,
  resolveSalesProcurementOptions,
} from "../purchasing/contract.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import { orderView, type OrderLine } from "./service.ts";
import { shipmentLineQuantity } from "./set-fulfilment.ts";
import { availableWithin } from "./stock-availability.ts";

type Order = Awaited<ReturnType<typeof orderView>>;
type Stock = Awaited<
  ReturnType<typeof reservationStockPositions>
>["positions"][number];
const stale = () => new DomainError("SALES_PROCUREMENT_CHANGED", 409);
const exists = () =>
  new DomainError("SALES_PROCUREMENT_ALREADY_REFERENCED", 409);

async function stockPositions(tx: DbTx, scope: Scope, lines: OrderLine[]) {
  const ids = lines.flatMap(({ itemId }) => (itemId ? [itemId] : []));
  if (!ids.length) return new Map<string, Stock>();
  try {
    const { positions } = await reservationStockPositions(
      tx,
      scope,
      ids,
      false,
      {
        includeArticleIdentity: true,
      },
    );
    return new Map(positions.map((position) => [position.id, position]));
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.status === 403 ||
        error.status === 404 ||
        error.code === "RESERVATION_POSITION_UNAVAILABLE")
    )
      return new Map<string, Stock>();
    throw error;
  }
}

function inspect(order: Order, line: OrderLine, stock: Stock | undefined) {
  const need = subtractSalesQuantities(line.outstanding, line.reserved);
  const unit = line.unitSnapshot?.unitCode ?? stock?.unit ?? null;
  let reason: SalesProcurementReason = "eligible";
  let quantity = need;
  if (order.directFulfillment) reason = "direct_fulfillment";
  else if (order.status !== "open" || order.destination?.kind === "service")
    reason = "order_closed";
  else if (line.setSnapshot !== null) reason = "set_requires_review";
  else if (!line.itemId) reason = "not_stock_position";
  else if (compareSalesQuantities(need, 0) <= 0) reason = "no_demand";
  else if (!stock?.articleId) reason = "stock_unavailable";
  else {
    const available = availableWithin(
      line,
      new Map([[stock.id, stock.available]]),
      need,
    );
    quantity = subtractSalesQuantities(need, available);
    if (compareSalesQuantities(quantity, 0) <= 0)
      reason = "warehouse_stock_available";
  }
  return { need, reason, quantity, unit };
}

export async function readOrderProcurement(
  tx: DbTx,
  scope: Scope,
  orderId: string,
): Promise<SalesProcurementView> {
  const order = await orderView(tx, scope, orderId);
  const purchasing = await getSalesProcurementAccess(tx, scope);
  if (purchasing === "none" || purchasing === "unavailable")
    return { purchasing, canWrite: false, lines: [] };
  const references = await readSalesProcurementReferences(tx, scope, orderId);
  const byLine = new Map(
    references.map((reference) => [reference.lineId, reference]),
  );
  const stock = await stockPositions(tx, scope, order.lines);
  return {
    purchasing,
    canWrite: purchasing === "write" && can(scope, WRITE),
    lines: order.lines.map((line) => {
      const current = inspect(
        order,
        line,
        line.itemId ? stock.get(line.itemId) : undefined,
      );
      const reference = byLine.get(line.id) ?? null;
      return {
        lineId: line.id,
        label: line.articleName ?? line.description,
        need: current.need,
        unit: current.unit,
        reason: reference ? "already_referenced" : current.reason,
        reference,
      };
    }),
  };
}

async function requireProcurementWrite(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  authorize(scope, WRITE);
  const purchasing = await getSalesProcurementAccess(tx, scope);
  if (purchasing === "unavailable")
    throw new DomainError("PURCHASING_UNAVAILABLE", 404);
  if (purchasing !== "write") throw new DomainError("FORBIDDEN", 403);
}

async function prepare(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  lineId: string,
) {
  const order = await orderView(tx, scope, orderId);
  const line = order.lines.find(({ id }) => id === lineId);
  if (!line) throw new DomainError("NOT_FOUND", 404);
  if (
    (await readSalesProcurementReferences(tx, scope, order.id)).some(
      (row) => row.lineId === line.id,
    )
  )
    throw exists();
  const stock = line.itemId
    ? (await stockPositions(tx, scope, [line])).get(line.itemId)
    : undefined;
  const { reason, quantity, unit } = inspect(order, line, stock);
  if (reason !== "eligible" || !stock?.articleId || !unit) throw stale();
  const baseQuantity = shipmentLineQuantity(line, quantity);
  const baseUnitCode = line.unitSnapshot?.baseUnitCode ?? stock.unit;
  const priceOn = new Date().toISOString().slice(0, 10);
  const salesDemand = {
    orderReference: order.externalKey,
    orderRevision: order.orderRevision,
    orderVersion: order.version,
    articleId: stock.articleId,
    itemId: stock.id,
    warehouse: stock.location,
    stockVersion: stock.version,
    quantity,
    unit,
    baseQuantity,
    baseUnitCode,
    destination: order.destination,
    deliveryAddress:
      order.documentAddresses?.shipping ?? order.recipient ?? null,
    ...(order.contentLanguage && { language: order.contentLanguage }),
  };
  const options = await resolveSalesProcurementOptions(tx, scope, {
    articleId: stock.articleId,
    baseUnitCode,
    baseQuantity,
    priceOn,
  });
  return {
    salesDemand,
    priceOn,
    options: options.map((source) => ({
      source,
      approvalHash: hash({
        operation: "sales-procurement",
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        actor: scope.userId,
        orderId,
        lineId,
        salesDemand,
        priceOn,
        source,
      }),
    })),
  };
}

export async function readOrderProcurementOptions(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  lineId: string,
): Promise<SalesProcurementOptions> {
  await requireProcurementWrite(tx, scope);
  const {
    salesDemand: { quantity, unit, warehouse, destination },
    options,
  } = await prepare(tx, scope, orderId, lineId);
  return {
    lineId,
    quantity,
    unit,
    warehouse,
    destination,
    options: options.map(({ approvalHash, source }) => ({
      approvalHash,
      sourceId: source.sourceId,
      supplierName: source.supplierName,
      quantity: source.quantity,
      unitCode: source.unitCode,
      currency: source.currency,
      unitNet: source.unitNet,
    })),
  };
}

export async function handoffOrderProcurement(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  lineId: string,
  raw: unknown,
) {
  await requireProcurementWrite(tx, scope);
  const input = salesProcurementRequest.parse(raw);
  const requestHash = hash({
    operation: "sales-procurement",
    actor: scope.userId,
    orderId,
    lineId,
    input,
  });
  const replay = await readSalesProcurementReplay(
    tx,
    scope,
    input.requestId,
    requestHash,
  );
  if (replay) return replay;

  const { priceOn, salesDemand, options } = await prepare(
    tx,
    scope,
    orderId,
    lineId,
  );
  const selected = options.find(
    ({ source, approvalHash }) =>
      source.sourceId === input.sourceId &&
      source.unitCode === input.unitCode &&
      approvalHash === input.approvalHash,
  );
  if (!selected) throw stale();
  return createSalesProcurementDraft(tx, scope, {
    requestId: input.requestId,
    requestHash,
    orderId,
    lineId,
    source: selected.source,
    priceOn,
    salesDemand,
  });
}
