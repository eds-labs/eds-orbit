import { requireParcelIsolation } from "./parcel-lines.ts";
import { managedDispatched, returnOriginEligible } from "./shipment-modes.ts";
import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  logisticsReturnContext,
  logisticsReturnCreateInput,
  logisticsReturnDetail,
  logisticsReturnListView,
  logisticsReturnListQuery,
  logisticsReturnReceipt,
  logisticsReturnReceiptInput,
  type LogisticsReturnListItem,
  type LogisticsReturnReceiptInput,
} from "../../../../../packages/schemas/src/logistics-return.ts";
import { salesQuantitySnapshot } from "../../../../../packages/schemas/src/sales-line.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertCustomerReturnStockAuthority,
  postCustomerReturnInspectionReceipt,
} from "../inventory/contract.ts";
import {
  committedShipmentStockComponents,
  saleLineReferences,
} from "../sales/contract.ts";
import { requireModule } from "./gate.ts";
import {
  assertReturnLogisticsWrite,
  readReturnInspection,
  returnReceiptStockOrigin,
  returnStockComponents,
} from "./return-inspection.ts";
import { readReturnReplacementContext } from "./return-replacements.ts";
import {
  insertReturnShipment,
  shipment,
  shipmentPositions,
} from "./service.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const invalidOrigin = () => new DomainError("RETURN_ORIGIN_INVALID", 409);
const retryConflict = () => new DomainError("RETRY_CONFLICT", 409);

type Origin = Awaited<ReturnType<typeof shipment>>;
type Position = { lineId: string; quantity: number };
type Case = Prisma.FinanceReturnCaseGetPayload<Record<never, never>>;
type ReturnLine = Prisma.LogisticsReturnLineGetPayload<Record<never, never>>;
type Receipt = Prisma.LogisticsReturnReceiptGetPayload<Record<never, never>>;
type ReceiptLine = Prisma.LogisticsReturnReceiptLineGetPayload<
  Record<never, never>
>;

function byLine<T extends { lineId: string }>(lines: T[]) {
  return [...lines].sort((a, b) => a.lineId.localeCompare(b.lineId));
}

async function originForReturn(tx: DbTx, s: Scope, id: string) {
  const origin = await shipment(tx, s, id);
  if (!returnOriginEligible(origin))
    throw invalidOrigin();
  const lines = shipmentPositions.safeParse(origin.lines);
  if (
    !lines.success ||
    !lines.data.length ||
    lines.data.length > 100 ||
    new Set(lines.data.map(({ lineId }) => lineId)).size !== lines.data.length
  )
    throw invalidOrigin();
  return { origin, lines: lines.data };
}

async function lineLabels(tx: DbTx, s: Scope, lines: Position[]) {
  const unidentified = (lineId: string) => ({
    description: lineId,
    unitCode: null,
  });
  try {
    const records = await saleLineReferences(
      tx,
      s,
      lines.map(({ lineId }) => lineId),
    );
    const labels = new Map(
      records.map((line) => {
        const unit = salesQuantitySnapshot.safeParse(line.unitSnapshot);
        return [
          line.id,
          {
            description: line.description,
            unitCode: unit.success
              ? line.itemId
                ? unit.data.baseUnitCode
                : unit.data.unitCode
              : null,
          },
        ];
      }),
    );
    return (lineId: string) => labels.get(lineId) ?? unidentified(lineId);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return unidentified;
    throw error;
  }
}

async function claimedQuantities(
  tx: DbTx,
  s: Scope,
  origin: Origin,
  original: Position[],
) {
  const where = { ...tenant(s), originShipmentId: origin.id };
  const legacy = await tx.financeReturnCase.findFirst({
    where: { ...where, lineMode: "legacy" },
    select: { id: true },
  });
  if (legacy)
    return new Map(original.map(({ lineId, quantity }) => [lineId, quantity]));
  const totals = await tx.logisticsReturnLine.groupBy({
    by: ["lineId"],
    where,
    _sum: { quantity: true },
  });
  return new Map(
    totals.map(({ lineId, _sum }) => [lineId, _sum.quantity ?? 0]),
  );
}

export async function readReturnContext(tx: DbTx, s: Scope, id: string) {
  const { origin, lines } = await originForReturn(tx, s, id.toLowerCase());
  const [claimed, label] = await Promise.all([
    claimedQuantities(tx, s, origin, lines),
    lineLabels(tx, s, lines),
  ]);
  return logisticsReturnContext.parse({
    originShipmentId: origin.id,
    shipmentReference: origin.externalKey,
    lines: lines.map(({ lineId, quantity }) => ({
      lineId,
      ...label(lineId),
      shippedQuantity: quantity,
      claimedQuantity: claimed.get(lineId) ?? 0,
      availableQuantity: quantity - (claimed.get(lineId) ?? 0),
    })),
  });
}

function summary(
  row: Case,
  shipmentReference: string,
  hasReceipt: boolean,
): LogisticsReturnListItem {
  return {
    id: row.id,
    originShipmentId: row.originShipmentId,
    shipmentId: row.shipmentId,
    reference: row.externalKey,
    shipmentReference,
    state:
      row.state === "received"
        ? "received"
        : hasReceipt
          ? "partially_received"
          : "requested",
    mode: row.lineMode === "position" ? "position" : "legacy",
    createdAt: row.createdAt.toISOString(),
    receivedAt: row.receivedAt?.toISOString() ?? null,
  };
}

function claimedLineView(row: ReturnLine, receivedQuantity: number) {
  return {
    lineId: row.lineId,
    description: row.description,
    unitCode: row.unitCode,
    shippedQuantity: row.originalQuantity,
    requestedQuantity: row.quantity,
    receivedQuantity,
    reason: row.reason,
    handling: row.handling,
  };
}

async function findReturn(tx: DbTx, s: Scope, id: string) {
  const row = await tx.financeReturnCase.findFirst({
    where: { ...tenant(s), id },
  });
  if (!row) throw missing();
  return row;
}

async function returnLines(tx: DbTx, s: Scope, returnCaseId: string) {
  return tx.logisticsReturnLine.findMany({
    where: { ...tenant(s), returnCaseId },
    orderBy: { lineId: "asc" },
  });
}

function receiptView(
  row: Receipt,
  lines: ReceiptLine[],
  claims: ReadonlyMap<string, ReturnLine>,
) {
  const received = lines.map(({ returnLineId, quantity }) => {
    const claim = claims.get(returnLineId);
    if (!claim) throw invalidOrigin();
    return { lineId: claim.lineId, quantity };
  });
  return logisticsReturnReceipt.parse({
    id: row.id,
    returnCaseId: row.returnCaseId,
    receivedAt: row.receivedAt.toISOString(),
    lines: byLine(received),
  });
}

async function receiptLinesFor(tx: DbTx, s: Scope, returnCaseId: string) {
  return tx.logisticsReturnReceiptLine.findMany({
    where: { ...tenant(s), returnCaseId },
    orderBy: [{ receiptId: "asc" }, { returnLineId: "asc" }],
  });
}

function receiptTotals(lines: ReceiptLine[]) {
  const totals = new Map<string, number>();
  for (const { returnLineId, quantity } of lines)
    totals.set(returnLineId, (totals.get(returnLineId) ?? 0) + quantity);
  return totals;
}

function requestView(row: Case, origin: Origin, lines: ReturnLine[]) {
  return logisticsReturnDetail.parse({
    ...summary(row, origin.externalKey, false),
    state: "requested",
    receivedAt: null,
    reason: row.reason,
    customerMessage: row.customerMessage,
    lines: lines.map((line) => claimedLineView(line, 0)),
    receipts: [],
  });
}

export async function readReturnDetail(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = await findReturn(tx, s, id.toLowerCase());
  const origin = await shipment(tx, s, row.originShipmentId);
  const context = {
    ...summary(row, origin.externalKey, false),
    reason: row.reason,
    customerMessage: row.customerMessage,
  };
  const [claims, replacement] = await Promise.all([
    returnLines(tx, s, row.id),
    readReturnReplacementContext(tx, s, row),
  ]);
  if (row.lineMode === "legacy" && !claims.length) {
    const original = shipmentPositions.parse(origin.lines);
    const label = await lineLabels(tx, s, original);
    return logisticsReturnDetail.parse({
      ...context,
      lines: original.map(({ lineId, quantity }) => ({
        lineId,
        ...label(lineId),
        shippedQuantity: quantity,
        requestedQuantity: quantity,
        receivedQuantity: row.receivedAt ? quantity : 0,
        reason: row.reason,
        handling: null,
      })),
      receipts: [],
      replacement,
      inspection: await readReturnInspection(
        tx,
        s,
        row.id,
        new Map(),
        new Set(),
        [],
      ),
    });
  }

  const where = { ...tenant(s), returnCaseId: row.id };
  const [receipts, receiptLines] = await Promise.all([
    tx.logisticsReturnReceipt.findMany({
      where,
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    }),
    receiptLinesFor(tx, s, row.id),
  ]);
  const claimsById = new Map(claims.map((line) => [line.id, line]));
  const totals = receiptTotals(receiptLines);
  const byReceipt = new Map<string, ReceiptLine[]>();
  for (const line of receiptLines) {
    const previous = byReceipt.get(line.receiptId) ?? [];
    previous.push(line);
    byReceipt.set(line.receiptId, previous);
  }
  return logisticsReturnDetail.parse({
    ...context,
    ...summary(row, origin.externalKey, receipts.length > 0),
    lines: claims.map((line) => ({
      ...claimedLineView(line, totals.get(line.id) ?? 0),
      handling: row.lineMode === "legacy" ? null : line.handling,
    })),
    receipts: receipts.map((receipt) =>
      receiptView(receipt, byReceipt.get(receipt.id) ?? [], claimsById),
    ),
    replacement,
    inspection: await readReturnInspection(
      tx,
      s,
      row.id,
      claimsById,
      new Set(
        receipts
          .filter(({ inspectionManaged }) => inspectionManaged)
          .map(({ id }) => id),
      ),
      receiptLines,
    ),
  });
}

/** Request a physical return without purchasing a label or moving inventory. */
export async function createPositionReturn(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const { originShipmentId, lines, returnTransport, labelMode, ...request } =
    logisticsReturnCreateInput.parse(raw);
  const requestHash = hash({
    operation: "logistics.return.position",
    ...tenant(s),
    actor: s.userId,
    originShipmentId,
    ...request,
    returnTransport,
    ...(labelMode && { labelMode }),
    lines: byLine(lines),
  });
  const previous = await tx.financeReturnCase.findFirst({
    where: { ...tenant(s), externalKey: request.externalKey },
  });
  if (previous) {
    if (
      previous.lineMode !== "position" ||
      previous.originShipmentId !== originShipmentId ||
      previous.requestHash !== requestHash
    )
      throw retryConflict();
    const origin = await shipment(tx, s, originShipmentId);
    return requestView(previous, origin, await returnLines(tx, s, previous.id));
  }

  const { origin, lines: original } = await originForReturn(
    tx,
    s,
    originShipmentId,
  );
  const manual = labelMode === "manual" || origin.bookingState === managedDispatched;
  if (origin.bookingState === managedDispatched && labelMode === "fixture") {
    throw new DomainError("RETURN_EXTERNAL_ORIGIN_REQUIRES_MANUAL_LABEL", 409);
  }
  if (manual && !returnTransport) {
    throw new DomainError("RETURN_MANUAL_TRANSPORT_REQUIRED", 422);
  }
  const source = new Map(
    original.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const claimed = await claimedQuantities(tx, s, origin, original);
  for (const { lineId, quantity } of lines) {
    const shipped = source.get(lineId);
    if (shipped === undefined)
      throw new DomainError("RETURN_LINE_NOT_IN_SHIPMENT", 422);
    if (quantity > shipped - (claimed.get(lineId) ?? 0))
      throw new DomainError("RETURN_QUANTITY_EXCEEDED", 409);
  }

  await requireParcelIsolation(tx, s, origin.deliveryId, lines);
  const selection = new Map(
    lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const label = await lineLabels(tx, s, lines);
  const inbound = await insertReturnShipment(
    tx,
    s,
    origin,
    request.externalKey,
    returnTransport,
    original.flatMap(({ lineId }) => {
      const quantity = selection.get(lineId);
      return quantity === undefined ? [] : [{ lineId, quantity }];
    }),
    manual,
  );
  const row = await tx.financeReturnCase.create({
    data: {
      ...ids(s),
      ...request,
      requestHash,
      companyId: origin.companyId,
      originShipmentId,
      shipmentId: inbound.id,
      lineMode: "position",
      createdBy: s.userId,
    },
  });
  await tx.logisticsReturnLine.createMany({
    data: lines.map((line) => ({
      ...ids(s),
      ...line,
      ...label(line.lineId),
      returnCaseId: row.id,
      originShipmentId,
      originalQuantity: source.get(line.lineId)!,
    })),
  });
  await audit(tx, s, "shipping.return_created", row.id, {
    originShipmentId,
    shipmentId: inbound.id,
    lines: lines.map(({ lineId, quantity }) => ({ lineId, quantity })),
  });
  return requestView(row, origin, await returnLines(tx, s, row.id));
}

function receiptFingerprint(
  s: Scope,
  returnCaseId: string,
  input: LogisticsReturnReceiptInput,
) {
  return hash({
    operation: "logistics.return.receipt",
    ...tenant(s),
    actor: s.userId,
    returnCaseId,
    lines: byLine(input.lines),
  });
}

async function receiptClaims(
  tx: DbTx,
  s: Scope,
  row: Case,
  original: Position[],
) {
  const claims = await returnLines(tx, s, row.id);
  if (row.lineMode !== "legacy" || claims.length) return claims;
  const label = await lineLabels(tx, s, original);
  await tx.logisticsReturnLine.createMany({
    data: original.map(({ lineId, quantity }) => ({
      ...ids(s),
      ...label(lineId),
      returnCaseId: row.id,
      originShipmentId: row.originShipmentId,
      lineId,
      quantity,
      originalQuantity: quantity,
      reason: row.reason,
      handling: "inspect",
    })),
  });
  return returnLines(tx, s, row.id);
}

/** Record custody in non-sellable Inventory inspection stock. */
export async function recordReturnReceipt(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await assertReturnLogisticsWrite(tx, s);
  const returnCaseId = id.toLowerCase();
  const input = logisticsReturnReceiptInput.parse(raw);
  const requestHash = receiptFingerprint(s, returnCaseId, input);
  const previous = await tx.logisticsReturnReceipt.findFirst({
    where: { ...tenant(s), requestId: input.requestId },
  });
  if (previous) {
    if (
      previous.returnCaseId !== returnCaseId ||
      previous.requestHash !== requestHash
    )
      throw retryConflict();
    const [claims, lines] = await Promise.all([
      returnLines(tx, s, returnCaseId),
      tx.logisticsReturnReceiptLine.findMany({
        where: { ...tenant(s), returnCaseId, receiptId: previous.id },
      }),
    ]);
    return receiptView(
      previous,
      lines,
      new Map(claims.map((line) => [line.id, line])),
    );
  }

  const row = await findReturn(tx, s, returnCaseId);
  if (row.receivedAt)
    throw new DomainError("RETURN_RECEIPT_QUANTITY_EXCEEDED", 409);
  await assertCustomerReturnStockAuthority(tx, s);
  const { origin, lines } = await originForReturn(tx, s, row.originShipmentId);
  const claims = await receiptClaims(tx, s, row, lines);
  return postReturnReceipt(tx, s, row, origin, claims, input, requestHash);
}

/** Compatibility confirmation receives all still-open promised positions. */
export async function receiveReturn(tx: DbTx, s: Scope, id: string) {
  await assertReturnLogisticsWrite(tx, s);
  const row = await findReturn(tx, s, id.toLowerCase());
  if (row.receivedAt) return row;
  await assertCustomerReturnStockAuthority(tx, s);
  const { origin, lines } = await originForReturn(tx, s, row.originShipmentId);
  const claims = await receiptClaims(tx, s, row, lines);
  const totals = receiptTotals(await receiptLinesFor(tx, s, row.id));
  const input = logisticsReturnReceiptInput.parse({
    requestId: randomUUID(),
    confirmed: true,
    lines: claims.flatMap((line) => {
      const remaining = line.quantity - (totals.get(line.id) ?? 0);
      return remaining ? [{ lineId: line.lineId, quantity: remaining }] : [];
    }),
  });
  await postReturnReceipt(
    tx,
    s,
    row,
    origin,
    claims,
    input,
    receiptFingerprint(s, row.id, input),
  );
  return findReturn(tx, s, row.id);
}

async function postReturnReceipt(
  tx: DbTx,
  s: Scope,
  row: Case,
  origin: Origin,
  claims: ReturnLine[],
  input: LogisticsReturnReceiptInput,
  requestHash: string,
) {
  const byPosition = new Map(claims.map((line) => [line.lineId, line]));
  const totals = receiptTotals(await receiptLinesFor(tx, s, row.id));
  const selected = input.lines.map(({ lineId, quantity }) => {
    const claim = byPosition.get(lineId);
    if (!claim) throw new DomainError("RETURN_LINE_NOT_CLAIMED", 422);
    const next = (totals.get(claim.id) ?? 0) + quantity;
    if (next > claim.quantity)
      throw new DomainError("RETURN_RECEIPT_QUANTITY_EXCEEDED", 409);
    totals.set(claim.id, next);
    return { lineId, returnLineId: claim.id, quantity };
  });
  const allocations = await committedShipmentStockComponents(
    tx,
    s,
    origin.deliveryId,
    input.lines,
  );
  const receipt = await tx.logisticsReturnReceipt.create({
    data: {
      ...ids(s),
      returnCaseId: row.id,
      requestId: input.requestId,
      requestHash,
      receivedBy: s.userId,
      inspectionManaged: true,
    },
  });
  const posting = selected.map(({ lineId, ...line }) => ({
    lineId,
    receiptLine: {
      ...tenant(s),
      ...line,
      returnCaseId: row.id,
      receiptId: receipt.id,
      stockComponents: returnStockComponents.parse(allocations.get(lineId)),
    },
  }));
  const lines = posting.map(({ receiptLine }) => receiptLine);
  await tx.logisticsReturnReceiptLine.createMany({ data: lines });
  for (const { lineId, receiptLine } of posting) {
    for (const { itemId, quantityPerUnit } of receiptLine.stockComponents)
      await postCustomerReturnInspectionReceipt(tx, s, {
        originId: returnReceiptStockOrigin(receipt.id, lineId, itemId),
        itemId,
        quantity: receiptLine.quantity * quantityPerUnit,
      });
  }
  if (claims.every((line) => totals.get(line.id) === line.quantity)) {
    await tx.financeReturnCase.update({
      where: { id: row.id },
      data: { state: "received", receivedAt: receipt.receivedAt },
    });
    if (row.lineMode === "legacy")
      await audit(tx, s, "shipping.return_received", row.id, {
        receiptId: receipt.id,
      });
  }
  await audit(tx, s, "shipping.return_receipt_recorded", row.id, {
    receiptId: receipt.id,
    lines: input.lines,
  });
  return receiptView(
    receipt,
    lines,
    new Map(claims.map((line) => [line.id, line])),
  );
}

const sortColumn = {
  reference: Prisma.sql`lower(reference)`,
  state: Prisma.sql`state`,
  createdAt: Prisma.sql`"createdAt"`,
};

export async function listReturns(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const query = logisticsReturnListQuery.parse(raw);
  const first = (query.page - 1) * query.pageSize;
  const rows = Prisma.sql`
    SELECT r.id, r."originShipmentId", r."shipmentId",
           r."externalKey" AS reference, origin."externalKey" AS "shipmentReference",
           CASE WHEN r.state = 'received' THEN 'received'
                WHEN EXISTS (SELECT 1 FROM "LogisticsReturnReceipt" receipt
                   WHERE (receipt."workspaceId", receipt."projectId", receipt."returnCaseId") =
                         (r."workspaceId", r."projectId", r.id))
                THEN 'partially_received'
                ELSE 'requested' END AS state,
           r."lineMode" AS mode, r."createdAt", r."receivedAt"
    FROM "FinanceReturnCase" r
    JOIN "FinanceShipment" origin
      ON (origin."workspaceId", origin."projectId", origin.id) =
         (r."workspaceId", r."projectId", r."originShipmentId")
    WHERE r."workspaceId" = ${s.workspaceId}::uuid AND r."projectId" = ${s.projectId}::uuid
  `;
  const filter = Prisma.sql`
    WHERE (${query.state ?? null}::text IS NULL OR state = ${query.state ?? null}::text)
      AND (${query.q ?? ""} = ''
        OR strpos(lower(reference), lower(${query.q ?? ""})) > 0
        OR strpos(lower("shipmentReference"), lower(${query.q ?? ""})) > 0)
  `;
  const order =
    query.sortDirection === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  type Row = Omit<LogisticsReturnListItem, "createdAt" | "receivedAt"> & {
    createdAt: Date;
    receivedAt: Date | null;
  };
  const [items, totals] = await Promise.all([
    tx.$queryRaw<Row[]>`
      SELECT * FROM (${rows}) data ${filter}
      ORDER BY ${sortColumn[query.sortBy]} ${order}, id ASC
      LIMIT ${query.pageSize} OFFSET ${first}
    `,
    tx.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM (${rows}) data ${filter}
    `,
  ]);
  return logisticsReturnListView.parse({
    items: items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      receivedAt: item.receivedAt?.toISOString() ?? null,
    })),
    total: totals[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  });
}
