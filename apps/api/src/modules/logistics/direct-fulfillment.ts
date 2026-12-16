import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  directOrderLines,
  directReleasedQuote,
  directState,
  requestDirectFulfillment,
  releaseDirectFulfillment,
  dispatchDirectFulfillment,
  cancelDirectFulfillment,
  type DirectFulfillmentSummary,
  type DirectSalesRequestContext,
} from "../../../../../packages/schemas/src/direct-fulfillment.ts";
import {
  assertModuleEnabled,
  enabledModules,
} from "../../platform/modules/enforcement.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { assertProductOperation } from "../inventory/contract.ts";
import {
  hasSalesProcurementHandoffs,
  listDirectPurchaseCandidates,
  previewDirectPurchase,
  quoteDirectPurchase,
  recheckDirectPurchase,
} from "../purchasing/contract.ts";
import {
  assertDirectOrderPartnerMayCommit,
  claimDirectOrder,
  completeDirectOrder,
  readDirectOrderRequest,
  releaseDirectOrder,
} from "../sales/contract.ts";
import { createSupplierDispatch } from "./direct-dispatch.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const history = [{ createdAt: "desc" }, { id: "desc" }] as const;
const queueSize = 25;
type Row = NonNullable<
  Awaited<ReturnType<DbTx["logisticsDirectFulfillment"]["findFirst"]>>
>;

async function get(tx: DbTx, scope: Scope, id: string): Promise<Row> {
  const row = await tx.logisticsDirectFulfillment.findFirst({
    where: { ...tenant(scope), id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

async function summaries(
  tx: DbTx,
  scope: Scope,
  rows: Row[],
): Promise<DirectFulfillmentSummary[]> {
  const references = rows.flatMap(({ shipmentId }) =>
    shipmentId ? [shipmentId] : [],
  );
  const shipments = references.length
    ? await tx.financeShipment.findMany({
        where: { ...tenant(scope), id: { in: references } },
        select: {
          id: true,
          carrier: true,
          status: true,
          lastEventAt: true,
          trackingNumber: true,
        },
      })
    : [];
  const byId = new Map(shipments.map((shipment) => [shipment.id, shipment]));
  return rows.map(
    ({
      id,
      salesOrderId,
      country,
      version,
      state,
      createdAt,
      deliveryId,
      shipmentId,
    }) => {
      const shipment = shipmentId ? byId.get(shipmentId) : undefined;
      return {
        id,
        salesOrderId,
        country,
        version,
        state: directState.parse(state),
        createdAt: createdAt.toISOString(),
        deliveryId,
        shipmentId,
        tracking: shipment?.trackingNumber
          ? {
              number: shipment.trackingNumber,
              carrier: shipment.carrier,
              state: shipment.status,
              lastEventAt: shipment.lastEventAt?.toISOString() ?? null,
            }
          : null,
      };
    },
  );
}
async function summary(tx: DbTx, scope: Scope, row: Row) {
  const [view] = await summaries(tx, scope, [row]);
  return view!;
}

export async function salesFulfillment(
  tx: DbTx,
  scope: Scope,
  salesOrderId: string,
) {
  const context = await readDirectOrderRequest(tx, scope, salesOrderId);
  let requestContext = context;
  if (context.canRequest) {
    const active = await enabledModules(tx, scope);
    const blockReason: DirectSalesRequestContext["blockReason"] = ![
      "inventory",
      "purchasing",
      "logistics",
    ].every((id) => active.has(id))
      ? "module_unavailable"
      : (await hasSalesProcurementHandoffs(tx, scope, salesOrderId))
        ? "procurement_handoff"
        : null;
    if (blockReason)
      requestContext = { ...context, canRequest: false, blockReason };
  }
  const base = { ...tenant(scope), salesOrderId };
  const row =
    (await tx.logisticsDirectFulfillment.findFirst({
      where: { ...base, state: { not: "cancelled" } },
    })) ??
    (await tx.logisticsDirectFulfillment.findFirst({
      where: base,
      orderBy: [...history],
    }));
  return {
    fulfillment: row ? await summary(tx, scope, row) : null,
    requestContext,
  };
}

export async function directQueue(
  tx: DbTx,
  scope: Scope,
  owner: "purchasing" | "logistics",
  page: number,
) {
  const rows = await tx.logisticsDirectFulfillment.findMany({
    where: {
      ...tenant(scope),
      ...(owner === "logistics"
        ? { state: { in: ["released", "dispatched"] } }
        : {}),
    },
    orderBy: [...history],
    skip: queueSize * (page - 1),
    take: queueSize + 1,
  });
  const selected = rows.slice(0, queueSize);
  const items = await summaries(tx, scope, selected);
  return {
    items:
      owner === "purchasing"
        ? items.map((item, index) => ({
            ...item,
            lines: directOrderLines.parse(selected[index]!.lines),
          }))
        : items,
    hasNextPage: rows.length > queueSize,
  };
}

export async function purchaseDetail(tx: DbTx, scope: Scope, id: string) {
  const row = await get(tx, scope, id);
  return {
    ...(await summary(tx, scope, row)),
    lines: directOrderLines.parse(row.lines),
    released: row.quote
      ? { ...directReleasedQuote.parse(row.quote), address: row.address }
      : null,
  };
}

export async function submitDirectFulfillment(
  tx: DbTx,
  scope: Scope,
  salesOrderId: string,
  input: z.output<typeof requestDirectFulfillment>,
) {
  await assertModuleEnabled(tx, scope, "logistics");
  await assertModuleEnabled(tx, scope, "purchasing");
  const requestHash = hash({ salesOrderId, ...input });
  const existing = await tx.logisticsDirectFulfillment.findFirst({
    where: { ...tenant(scope), requestId: input.requestId },
  });
  if (existing) {
    verifyReplay(existing.requestHash, requestHash);
    return { fulfillment: await summary(tx, scope, existing) };
  }
  if (await hasSalesProcurementHandoffs(tx, scope, salesOrderId))
    throw new DomainError("ORDER_PROCUREMENT_ALREADY_REFERENCED", 409);
  const claimed = await claimDirectOrder(
    tx,
    scope,
    salesOrderId,
    input.expectedVersion,
    input.address,
  );
  const lines = directOrderLines.parse(claimed.lines);
  const row = await tx.logisticsDirectFulfillment.create({
    data: {
      ...tenant(scope),
      id: randomUUID(),
      salesOrderId,
      requestId: input.requestId,
      requestHash,
      country: claimed.country,
      address: json(claimed.address ?? input.address),
      lines: json(lines),
    },
  });
  await audit(tx, scope, "logistics.direct_fulfillment.requested", row.id, {
    salesOrderId,
  });
  return { fulfillment: await summary(tx, scope, row) };
}

function verifyReplay(saved: string, attempt: string) {
  if (saved !== attempt) throw new DomainError("RETRY_CONFLICT", 409);
}
function requireTransition(row: Row, version: number, states: string[]) {
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  if (!states.includes(row.state))
    throw new DomainError("DIRECT_FULFILLMENT_STATE_CONFLICT", 409);
}
async function update(
  tx: DbTx,
  row: Row,
  data: Parameters<DbTx["logisticsDirectFulfillment"]["update"]>[0]["data"],
) {
  const result = await tx.logisticsDirectFulfillment.updateMany({
    where: {
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      id: row.id,
      version: row.version,
    },
    data: { ...data, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  return tx.logisticsDirectFulfillment.findUniqueOrThrow({
    where: { id: row.id },
  });
}

export async function purchaseCandidates(
  tx: DbTx,
  scope: Scope,
  id: string,
  afterSupplierId?: string,
) {
  const row = await get(tx, scope, id);
  if (row.state !== "requested")
    throw new DomainError("DIRECT_FULFILLMENT_STATE_CONFLICT", 409);
  return listDirectPurchaseCandidates(tx, scope, {
    country: row.country,
    lines: directOrderLines.parse(row.lines),
    afterSupplierId,
  });
}

async function directPurchaseInput(
  tx: DbTx,
  scope: Scope,
  row: Row,
  input: z.output<typeof releaseDirectFulfillment>,
) {
  requireTransition(row, input.expectedVersion, ["requested"]);
  await assertModuleEnabled(tx, scope, "logistics");
  await assertModuleEnabled(tx, scope, "sales");
  await assertDirectOrderPartnerMayCommit(tx, scope, row.salesOrderId);
  const lines = directOrderLines.parse(row.lines);
  const byLine = new Map(
    input.lines.map(({ lineId, sourceId }) => [lineId, sourceId]),
  );
  if (byLine.size !== lines.length)
    throw new DomainError("DIRECT_LINES_MISMATCH", 409);
  return {
    country: row.country,
    supplierId: input.supplierId,
    currency: input.currency,
    expectedSupplierVersion: input.expectedSupplierVersion,
    expectedPreviewToken: input.expectedPreviewToken,
    lines: lines.map((line) => {
      const sourceId = byLine.get(line.lineId);
      if (!sourceId) throw new DomainError("DIRECT_LINES_MISMATCH", 409);
      return { ...line, sourceId };
    }),
  };
}

export async function previewDirectFulfillmentOrder(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof releaseDirectFulfillment>,
) {
  const row = await get(tx, scope, id);
  return previewDirectPurchase(
    tx,
    scope,
    await directPurchaseInput(tx, scope, row, input),
  );
}

export async function releaseDirectFulfillmentOrder(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof releaseDirectFulfillment>,
) {
  const row = await get(tx, scope, id);
  const releaseHash = hash({
    ...input,
    lines: [...input.lines].sort((a, b) => a.lineId.localeCompare(b.lineId)),
  });
  if (row.releaseHash) {
    verifyReplay(row.releaseHash, releaseHash);
    return summary(tx, scope, row);
  }
  const quote = await quoteDirectPurchase(
    tx,
    scope,
    await directPurchaseInput(tx, scope, row, input),
  );
  await assertProductOperation(tx, scope, {
    action: "order",
    destinationCountry: row.country,
    items: quote.lines.map(({ articleId, quantity, unitCode }) => ({
      articleId,
      quantity: String(quantity),
      unit: unitCode,
    })),
    reference: { kind: "direct_fulfillment", id },
  });
  const saved = await update(tx, row, {
    state: "released",
    releaseHash,
    quote: json({ at: new Date().toISOString(), quote }),
  });
  await audit(tx, scope, "logistics.direct_fulfillment.released", id, {
    supplierId: input.supplierId,
  });
  return summary(tx, scope, saved);
}

export async function cancelDirectFulfillmentOrder(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof cancelDirectFulfillment>,
) {
  const row = await get(tx, scope, id);
  const cancelHash = hash(input);
  if (row.cancelHash) {
    verifyReplay(row.cancelHash, cancelHash);
    return summary(tx, scope, row);
  }
  requireTransition(row, input.expectedVersion, ["requested", "released"]);
  await releaseDirectOrder(tx, scope, row.salesOrderId);
  const saved = await update(tx, row, { state: "cancelled", cancelHash });
  await audit(tx, scope, "logistics.direct_fulfillment.cancelled", id, {
    salesOrderId: row.salesOrderId,
  });
  return summary(tx, scope, saved);
}

export async function dispatchDirectFulfillmentOrder(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.output<typeof dispatchDirectFulfillment>,
) {
  const row = await get(tx, scope, id);
  const occurredAt = new Date(input.occurredAt).toISOString();
  const dispatchHash = hash({ ...input, occurredAt });
  if (row.dispatchHash) {
    verifyReplay(row.dispatchHash, dispatchHash);
    return summary(tx, scope, row);
  }
  requireTransition(row, input.expectedVersion, ["released"]);
  const { at, quote } = directReleasedQuote.parse(row.quote);
  // Supplier times are captured to the second; the release audit retains milliseconds.
  if (
    Math.floor(Date.parse(occurredAt) / 1000) <
      Math.floor(Date.parse(at) / 1000) ||
    Date.parse(occurredAt) > Date.now()
  )
    throw new DomainError("DIRECT_DISPATCH_TIME_INVALID", 422);
  await recheckDirectPurchase(tx, scope, quote, row.country);
  await assertModuleEnabled(tx, scope, "inventory");
  await assertProductOperation(tx, scope, {
    action: "dispatch",
    destinationCountry: row.country,
    items: quote.lines.map(({ articleId, quantity, unitCode }) => ({
      articleId,
      quantity: String(quantity),
      unit: unitCode,
    })),
    shipment: input.transport
      ? { ...input.transport, carrier: input.carrier, service: input.service }
      : null,
    reference: { kind: "direct_fulfillment", id },
  });
  const delivery = await completeDirectOrder(
    tx,
    scope,
    row.salesOrderId,
    row.country,
    occurredAt.slice(0, 10),
  );
  const { shipmentId } = await createSupplierDispatch(tx, scope, {
    deliveryId: delivery.deliveryId,
    companyId: delivery.companyId,
    lines: delivery.shipmentLines,
    requestId: id,
    carrier: input.carrier,
    service: input.service,
    trackingNumber: input.trackingNumber,
    occurredAt,
    country: row.country,
  });
  const saved = await update(tx, row, {
    state: "dispatched",
    dispatchHash,
    deliveryId: delivery.deliveryId,
    shipmentId,
  });
  await audit(tx, scope, "logistics.direct_fulfillment.dispatched", id, {
    shipmentId,
    deliveryId: delivery.deliveryId,
  });
  return summary(tx, scope, saved);
}

export async function dispatchedFulfillment(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const row = await get(tx, scope, id);
  if (!row.shipmentId)
    throw new DomainError("DIRECT_FULFILLMENT_STATE_CONFLICT", 409);
  return {
    row,
    shipmentId: row.shipmentId,
    view: () => summary(tx, scope, row),
  };
}
