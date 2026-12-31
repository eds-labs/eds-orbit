import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  packDraftSchema,
  packOrderBarcodePrefix,
  packRecoveriesView,
  packSessionView,
  type PackAction,
  type PackDraft,
  type PackResolve,
} from "../../../../../packages/schemas/src/packtisch.ts";
import { salesPickListPreviewView } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import {
  activeOrderPickLock,
  assertPickStockRetained,
  bookDispatchDelivery,
  previewDispatchDelivery,
  previewPackDispatchDelivery,
  readDispatchDeliveryAssistant,
} from "../sales/contract.ts";
import { INVENTORY_WRITE, readTrackingPolicy } from "../inventory/contract.ts";
import { LOGISTICS_WRITE, requireParcelPlanIsolation } from "../logistics/contract.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import {
  packTenant,
  withPackDelivery,
} from "../../platform/packtisch/assignments.ts";
import type { StationBinding } from "./stations.ts";
import { movePackContents, numberPackPieces } from "./pieces.ts";
import {
  inspectPackPiece,
  inspectionIsCurrent,
  packPieceMeasures,
  requireCurrentPackInspection,
  requirePackMaterial,
} from "./packaging.ts";
import {
  assertPackedTraces,
  capturePackTrace,
  positionKey as keyOf,
  removePackTrace,
  requiresTrace,
  type PickPosition as Position,
} from "./traces.ts";

const leaseMs = 120_000;
const leaseEnd = () => new Date(Date.now() + leaseMs);
const open = ["active", "checked"];
const retainedSession = { not: "cancelled" } as const;

function emptyPackDraft(): PackDraft {
  const pieceId = randomUUID();
  return {
    activePiece: pieceId,
    pieces: [{ id: pieceId, packagingId: null, dimensionsMm: null, weightG: null, positions: [] }],
    checkedToken: null,
  };
}
const snapshotSchema = z.object({ plan: salesPickListPreviewView });
type Session = NonNullable<
  Awaited<ReturnType<DbTx["packSession"]["findFirst"]>>
>;
const decimal = (n: string) => new Prisma.Decimal(n);

function sessionView(row: Session) {
  const draft = packDraftSchema.parse(row.draft);
  for (const piece of draft.pieces) {
    if (piece.inspection) piece.inspectionCurrent = inspectionIsCurrent(piece);
  }
  return packSessionView.parse({
    id: row.id,
    taskId: row.taskId,
    orderId: row.orderId,
    stationId: row.stationId,
    status:
      open.includes(row.status) && row.leaseUntil <= new Date()
        ? "paused"
        : row.status,
    leaseUntil: row.leaseUntil.toISOString(),
    generation: row.generation,
    revision: row.revision,
    hasEvidence: row.hasEvidence,
    draft,
    deliveryId: row.deliveryId,
  });
}

async function taskFor(tx: DbTx, s: Scope, id: string, warehouseId: string) {
  const task = await tx.packTask.findFirst({
    where: { ...packTenant(s), id, warehouseId },
  });
  if (!task) throw new DomainError("NOT_FOUND", 404);
  return task;
}

async function taskAssistant(
  tx: DbTx,
  s: Scope,
  task: {
    orderId: string;
    pickId: string;
    methodId: string;
    methodRevision: number;
  },
) {
  const sales = moduleScope(s, "sales");
  const pick = await activeOrderPickLock(tx, sales, task.orderId);
  if (!pick || pick.id !== task.pickId)
    throw new DomainError("PACKTISCH_PICK_CHANGED", 409);
  const assistant = await readDispatchDeliveryAssistant(
    tx,
    sales,
    task.orderId,
  );
  const method = await tx.logisticsShippingMethod.findFirst({
    where: {
      ...packTenant(s),
      id: task.methodId,
      version: task.methodRevision,
      active: true,
    },
    select: { id: true },
  });
  if (
    !assistant.activePick ||
    assistant.shippingMethod?.id !== method?.id ||
    !method
  )
    throw new DomainError("PACKTISCH_SHIPPING_CHANGED", 409);
  return assistant;
}

export async function packQueue(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  limit: number,
  cursor?: string,
  search?: string,
) {
  const tenant = packTenant(s);
  const timeId = cursor ? cursor.split("|") : null;
  const [day, stamp, id] = timeId ?? [];
  const cursorShape = z.tuple([
    z.union([z.iso.date(), z.literal("~")]),
    z.iso.datetime(),
    z.uuid(),
  ]);
  if (timeId && !cursorShape.safeParse(timeId).success)
    throw new DomainError("PACKTISCH_CURSOR_INVALID", 400);
  const term = search ? "%" + search.replace(/[\\%_]/gu, "\\$&") + "%" : undefined;
  const rows = await tx.$queryRaw<(Prisma.PackTaskGetPayload<object> & {
    customer: string | null;
    methodName: string | null;
  })[]>`
    SELECT task.*, buyer.name AS customer, method.name AS "methodName"
    FROM "PackTask" task
    JOIN "FinanceSaleOrder" sale ON (sale."workspaceId", sale."projectId", sale.id) =
      (task."workspaceId", task."projectId", task."orderId")
    LEFT JOIN "FinanceSaleOffer" offer ON (offer."workspaceId", offer."projectId", offer.id) =
      (sale."workspaceId", sale."projectId", sale."offerId")
    LEFT JOIN LATERAL (
      SELECT rev.document FROM "SalesOrderRevision" rev
      WHERE (rev."workspaceId", rev."projectId", rev."orderId") =
        (sale."workspaceId", sale."projectId", sale.id)
        AND rev.revision > coalesce(sale."releaseVersion", 1)
      ORDER BY rev.revision DESC
      LIMIT 1
    ) latest ON true
    CROSS JOIN LATERAL (
      SELECT coalesce(latest.document->'snapshot',
        CASE WHEN sale."offerId" IS NULL THEN sale."releaseSnapshot" ELSE offer.snapshot END
      ) #>> '{recipient,name}' AS name
    ) buyer
    LEFT JOIN "LogisticsShippingMethod" method
      ON (method."workspaceId", method."projectId", method.id) =
        (task."workspaceId", task."projectId", task."methodId")
        AND method.version = task."methodRevision" AND method.active
    WHERE task."workspaceId" = ${tenant.workspaceId}::uuid
      AND task."projectId" = ${tenant.projectId}::uuid
      AND task."warehouseId" = ${bound.station.warehouseId}::uuid
      AND task.status = 'ready'
      ${term ? Prisma.sql`AND (sale."externalKey" ILIKE ${term}
        OR buyer.name ILIKE ${term} OR method.name ILIKE ${term})` : Prisma.empty}
      ${day && stamp && id ? Prisma.sql`AND (
        ${day === "~" ? Prisma.empty : Prisma.sql`task."priorityDay" > ${day} OR task."priorityDay" IS NULL OR`}
        (${day === "~" ? Prisma.sql`task."priorityDay" IS NULL` : Prisma.sql`task."priorityDay" = ${day}`}
          AND (task."createdAt", task.id) > (${new Date(stamp)}, ${id}::uuid))
      )` : Prisma.empty}
    ORDER BY task."priorityDay" ASC NULLS LAST, task."createdAt", task.id
    LIMIT ${limit + 1}
  `;
  const items = [];
  for (const row of rows.slice(0, limit)) {
    try {
      const assistant = await taskAssistant(tx, s, row);
      const { plan } = snapshotSchema.parse(row.snapshot);
      const positions = new Set(plan.groups.flatMap((group) => group.positions.map(keyOf)));
      items.push({
        id: row.id,
        orderId: row.orderId,
        pickId: row.pickId,
        warehouseId: row.warehouseId,
        methodId: row.methodId,
        orderReference: assistant.orderReference,
        customer: row.customer,
        methodName: row.methodName,
        positionCount: positions.size,
        deliveredOn: assistant.deliveredOn,
        promisedDeliveryOn: row.priorityDay,
      });
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        ![404, 409, 422].includes(error.status)
      )
        throw error;
    }
  }
  const last = rows[limit - 1];
  return {
    items,
    cursor:
      last && rows.length > limit
        ? `${last.priorityDay ?? "~"}|${last.createdAt.toISOString()}|${last.id}`
        : null,
  };
}

export async function packOrderDetails(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
) {
  const task = await taskFor(tx, s, id, bound.station.warehouseId);
  const session = await tx.packSession.findFirst({
    where: { ...packTenant(s), taskId: id, status: retainedSession },
  });
  if (
    session &&
    session.stationId !== bound.station.id &&
    bound.role !== "supervisor"
  )
    throw new DomainError("NOT_FOUND", 404);
  const { plan } = snapshotSchema.parse(task.snapshot);
  const ids = [
    ...new Set(
      plan.groups.flatMap((group) =>
        group.positions.map((position) => position.articleId),
      ),
    ),
  ];
  const [articles, identifiers, method] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...packTenant(s), id: { in: ids } },
      select: { id: true, ean: true },
    }),
    tx.inventoryArticleIdentifier.findMany({
      where: { ...packTenant(s), articleId: { in: ids } },
      select: { articleId: true, kind: true, value: true, unitCode: true },
    }),
    tx.logisticsShippingMethod.findFirst({
      where: { ...packTenant(s), id: task.methodId, version: task.methodRevision },
      select: { name: true, weightRequired: true },
    }),
  ]);
  let reference: string | null = null;
  let blocker: string | null =
    task.status === "review" ? "PACKTISCH_ROUTE_REVIEW_REQUIRED" : null;
  try {
    const assistant = await taskAssistant(tx, s, task);
    reference = assistant.orderReference;
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![404, 409, 422].includes(error.status)
    )
      throw error;
    blocker ??= error.code;
  }
  return {
    id,
    orderId: task.orderId,
    pickId: task.pickId,
    reference,
    status: task.status,
    methodId: task.methodId,
    methodName: method?.name ?? null,
    weightRequired: method?.weightRequired ?? true,
    blocker,
    groups: plan.groups,
    articles: articles.map((article) => ({
      ...article,
      identifiers: identifiers.filter(
        (identifier) => identifier.articleId === article.id,
      ),
    })),
    session: session ? sessionView(session) : null,
  };
}

async function sessionForStation(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
  allowOther = false,
) {
  const row = await tx.packSession.findFirst({
    where: { ...packTenant(s), id },
  });
  if (!row || (row.stationId !== bound.station.id && !allowOther))
    throw new DomainError("NOT_FOUND", 404);
  const task = await taskFor(tx, s, row.taskId, bound.station.warehouseId);
  return { row, task };
}

export async function packRecoveries(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
) {
  const tenant = packTenant(s);
  const items = await tx.$queryRaw<z.input<typeof packRecoveriesView>["items"]>`
    SELECT session.id, session."taskId", session."orderId", session."stationId",
           sale."externalKey" AS reference, session.revision, session.generation,
           CASE WHEN session.status = 'booked' THEN 'booked' ELSE 'paused' END AS status
    FROM "PackSession" session
    JOIN "PackTask" task ON (task."workspaceId", task."projectId", task.id) =
      (session."workspaceId", session."projectId", session."taskId")
    JOIN "FinanceSaleOrder" sale ON (sale."workspaceId", sale."projectId", sale.id) =
      (session."workspaceId", session."projectId", session."orderId")
    WHERE session."workspaceId" = ${tenant.workspaceId}::uuid
      AND session."projectId" = ${tenant.projectId}::uuid
      AND task."warehouseId" = ${bound.station.warehouseId}::uuid
      AND (
        (session.status = 'booked' AND session."stationId" = ${bound.station.id}::uuid)
        OR (${bound.role === "supervisor"} AND (
          session.status = 'paused' OR
          (session.status IN ('active', 'checked') AND session."leaseUntil" <= now())
        ))
      )
    ORDER BY (session.status = 'booked'), session."updatedAt" DESC, session.id
    LIMIT 30
  `;
  return packRecoveriesView.parse({ items });
}

export async function readPackSession(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
  observationId?: string,
) {
  const { row } = await sessionForStation(tx, s, bound, id);
  const result = sessionView(row);
  if (!observationId) return result;
  if (row.deviceId !== bound.deviceId || row.userId !== s.userId)
    throw new DomainError("NOT_FOUND", 404);
  const receipt = await tx.packReceipt.findUnique({
    where: {
      workspaceId_projectId_sessionId_requestId: {
        ...packTenant(s), sessionId: id, requestId: observationId,
      },
    },
    select: { result: true },
  });
  const observation = receipt ? packSessionView.parse(receipt.result).observation : undefined;
  return { ...result, observation };
}

async function expireStationWriter(tx: DbTx, s: Scope, stationId: string) {
  await tx.packSession.updateMany({
    where: {
      ...packTenant(s),
      stationId,
      status: { in: open },
      leaseUntil: { lte: new Date() },
    },
    data: {
      status: "paused",
      generation: { increment: 1 },
      revision: { increment: 1 },
    },
  });
}

export async function claimPackTask(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
) {
  const scope = packTenant(s);
  const stationId = bound.station.id;
  const task = await taskFor(tx, s, id, bound.station.warehouseId);
  await expireStationWriter(tx, s, stationId);
  const prior = await tx.packSession.findFirst({
    where: { ...scope, taskId: id, status: retainedSession },
  });
  if (
    prior &&
    prior.stationId === stationId &&
    prior.deviceId === bound.deviceId &&
    prior.userId === s.userId
  )
    return sessionView(prior);
  if (prior || task.status !== "ready")
    throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  const conflict = await tx.packSession.findFirst({
    where: {
      ...scope,
      OR: [
        { orderId: task.orderId, status: { in: [...open, "paused"] } },
        { stationId, status: { in: open } },
      ],
    },
  });
  if (conflict) throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  await taskAssistant(tx, s, task);
  const draft = emptyPackDraft();
  const row = await tx.packSession.create({
    data: {
      ...scope,
      id: randomUUID(),
      taskId: task.id,
      orderId: task.orderId,
      stationId,
      deviceId: bound.deviceId,
      userId: s.userId,
      status: "active",
      leaseUntil: leaseEnd(),
      draft,
    },
  });
  await tx.packTask.update({ where: { id }, data: { status: "claimed" } });
  await audit(tx, s, "packtisch.session.claimed", row.id, {
    taskId: id,
    stationId,
  });
  return sessionView(row);
}

export async function claimPackBarcode(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  barcode: string,
) {
  const orderId = barcode.slice(packOrderBarcodePrefix.length).toLowerCase();
  const candidates = await tx.packTask.findMany({
    where: {
      ...packTenant(s), orderId, warehouseId: bound.station.warehouseId,
      status: { in: ["ready", "claimed"] },
    },
    select: { id: true },
    take: 2,
  });
  if (!candidates.length) throw new DomainError("PACKTISCH_ORDER_NOT_READY", 404);
  if (candidates.length !== 1) throw new DomainError("PACKTISCH_ORDER_AMBIGUOUS", 409);
  return claimPackTask(tx, s, bound, candidates[0]!.id);
}

function packed(draft: PackDraft, key: string) {
  return draft.pieces
    .flatMap((piece) => piece.positions)
    .filter((position) => keyOf(position) === key)
    .reduce((sum, position) => sum.plus(position.quantity), decimal("0"));
}

function expected(positions: Position[], key: string) {
  return positions
    .filter((position) => keyOf(position) === key)
    .reduce((sum, position) => sum.plus(position.quantity), decimal("0"));
}

async function scanPosition(
  tx: DbTx,
  s: Scope,
  positions: Position[],
  draft: PackDraft,
  code: string,
) {
  const ids = [...new Set(positions.map((position) => position.articleId))];
  const [base, aliases] = await Promise.all([
    tx.inventoryArticle.findMany({
      where: { ...packTenant(s), id: { in: ids }, ean: code },
      select: { id: true },
    }),
    tx.inventoryArticleIdentifier.findMany({
      where: { ...packTenant(s), articleId: { in: ids }, value: code },
      select: { articleId: true, unitCode: true },
    }),
  ]);
  const matches = positions.filter(
    (position) =>
      position.sku === code ||
      base.some((article) => article.id === position.articleId) ||
      aliases.some(
        (alias) =>
          alias.articleId === position.articleId &&
          (!alias.unitCode || alias.unitCode === position.unitCode),
      ),
  );
  const unique = new Map(
    matches.map((position) => [keyOf(position), position]),
  );
  if (unique.size > 1)
    throw new DomainError("PACKTISCH_BARCODE_AMBIGUOUS", 409);
  if (!unique.size) {
    const tenant = packTenant(s);
    const [article, alias] = await Promise.all([
      tx.inventoryArticle.findFirst({
        where: { ...tenant, OR: [{ sku: code }, { ean: code }] },
        select: { id: true },
      }),
      tx.inventoryArticleIdentifier.findFirst({
        where: { ...tenant, value: code },
        select: { articleId: true },
      }),
    ]);
    throw new DomainError(
      article || alias ? "PACKTISCH_BARCODE_NOT_IN_ORDER" : "PACKTISCH_BARCODE_UNKNOWN",
      409,
    );
  }
  const position = [...unique.values()][0]!;
  if (
    packed(draft, keyOf(position)).greaterThanOrEqualTo(
      expected(positions, keyOf(position)),
    )
  )
    throw new DomainError("PACKTISCH_QUANTITY_EXCEEDED", 409);
  return position;
}

function setQuantity(
  draft: PackDraft,
  positions: Position[],
  pieceId: string,
  key: string,
  amount: Prisma.Decimal,
) {
  const piece = draft.pieces.find(({ id }) => id === pieceId);
  const relevant = positions.filter((position) => keyOf(position) === key);
  if (!piece || !relevant.length) throw new DomainError("NOT_FOUND", 404);
  if (relevant.some(requiresTrace))
    throw new DomainError("PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW", 409);
  const current = piece.positions.find((position) => keyOf(position) === key);
  const total = packed(draft, key)
    .minus(current?.quantity ?? "0")
    .plus(amount);
  if (total.greaterThan(expected(positions, key)) || amount.isNegative())
    throw new DomainError("PACKTISCH_QUANTITY_EXCEEDED", 409);
  piece.positions = piece.positions.filter(
    (position) => keyOf(position) !== key,
  );
  if (!amount.isZero()) {
    const { lineId, itemId } = relevant[0]!;
    piece.positions.push({ lineId, itemId, quantity: amount.toFixed() });
  }
}

async function previousReceipt(
  tx: DbTx,
  s: Scope,
  sessionId: string,
  requestId: string,
  requestHash: string,
) {
  const previous = await tx.packReceipt.findFirst({
    where: { ...packTenant(s), sessionId, requestId },
  });
  if (!previous) return null;
  if (previous.requestHash !== requestHash)
    throw new DomainError("RETRY_CONFLICT", 409);
  return packSessionView.parse(previous.result);
}

async function record(
  tx: DbTx,
  s: Scope,
  row: Session,
  requestId: string,
  requestHash: string,
  observation?: {
    requestId: string;
    outcome: "accepted" | "rejected";
    reason?: string;
  },
) {
  const result = { ...sessionView(row), ...(observation && { observation }) };
  await tx.packReceipt.create({
    data: {
      ...packTenant(s),
      sessionId: row.id,
      requestId,
      requestHash,
      result,
    },
  });
  return result;
}

function fence(row: Session, input: { revision: number; generation: number }) {
  if (row.generation !== input.generation || row.revision !== input.revision)
    throw new DomainError("PACKTISCH_REVISION_CHANGED", 409);
}

export async function mutatePackSession(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
  input: PackAction,
  multiParcel = false,
) {
  const { row, task } = await sessionForStation(tx, s, bound, id);
  if (row.deviceId !== bound.deviceId || row.userId !== s.userId)
    throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  if (
    !multiParcel &&
    (input.type === "move" || (input.type === "piece" && input.inspectionConfirmed))
  )
    throw new DomainError("NOT_FOUND", 404);
  if (row.status === "cancelled" && input.type !== "cancel")
    throw new DomainError("PACKTISCH_CANCEL_UNAVAILABLE", 409);
  const requestHash = hash(input);
  const previous = await previousReceipt(
    tx,
    s,
    id,
    input.requestId,
    requestHash,
  );
  if (previous) return previous;
  fence(row, input);
  if (input.type === "cancel") {
    if (
      (!open.includes(row.status) && row.status !== "paused") ||
      task.status !== "claimed" || row.deliveryId || task.deliveryId
    )
      throw new DomainError("PACKTISCH_CANCEL_UNAVAILABLE", 409);

    const closed = await tx.packSession.update({
      where: { id },
      data: {
        status: "cancelled",
        draft: emptyPackDraft(),
        leaseUntil: new Date(),
        revision: { increment: 1 },
        generation: { increment: 1 },
      },
    });
    await tx.packTask.update({ where: { id: task.id }, data: { status: "ready" } });
    await audit(tx, s, "packtisch.session.cancelled", id, { taskId: task.id, hadEvidence: row.hasEvidence });
    return record(tx, s, closed, input.requestId, requestHash, {
      requestId: input.requestId,
      outcome: "accepted",
    });
  }
  if (!open.includes(row.status) || row.leaseUntil <= new Date())
    throw new DomainError("PACKTISCH_LEASE_EXPIRED", 409);
  const draft = packDraftSchema.parse(row.draft);
  if (multiParcel || draft.nextPieceNumber !== undefined) numberPackPieces(draft);
  const { plan } = snapshotSchema.parse(task.snapshot);
  const positions = plan.groups.flatMap((group) => group.positions);
  let status = "active";
  let leaseUntil = row.leaseUntil;
  let deliveryId: string | undefined;
  if (input.type !== "renew" && input.type !== "book")
    draft.checkedToken = null;

  switch (input.type) {
    case "renew":
      leaseUntil = leaseEnd();
      status = row.status;
      break;
    case "pause":
      status = "paused";
      leaseUntil = new Date();
      break;
    case "piece": {
      if (
        input.packagingId &&
        !(await tx.logisticsPackaging.findFirst({
          where: { ...packTenant(s), id: input.packagingId, active: true },
          select: { id: true },
        }))
      )
        throw new DomainError("NOT_FOUND", 404);
      const piece = draft.pieces.find(
        ({ id: pieceId }) => pieceId === input.pieceId,
      );
      const fields = {
        packagingId: input.packagingId,
        dimensionsMm: input.dimensionsMm,
        weightG: input.weightG,
        ...(input.weightG !== null && input.weightSource !== undefined && {
          weightSource: input.weightSource,
        }),
      };
      if (piece) {
        Object.assign(piece, fields);
        if (!input.weightG || !input.weightSource) delete piece.weightSource;
        if (input.material) piece.material = input.material;
        else delete piece.material;
        if (input.inspectionConfirmed) {
          await inspectPackPiece(
            tx, moduleScope(s, "logistics"), piece, task, input.expectedPackagingVersion,
          );
          await audit(tx, s, "packtisch.piece.inspected", row.id, {
            pieceId: piece.id,
            packagingId: piece.packagingId,
            packagingVersion: piece.inspection?.packagingVersion,
          });
        }
      } else {
        if (input.inspectionConfirmed)
          throw new DomainError("PACKTISCH_PARCEL_INPUT_REQUIRED", 409);
        if (draft.pieces.length >= 30)
          throw new DomainError("PACKTISCH_PIECE_LIMIT", 409);
        draft.pieces.push({ id: input.pieceId, positions: [], ...fields });
        if (draft.nextPieceNumber !== undefined) numberPackPieces(draft);
      }
      break;
    }
    case "remove-piece": {
      const piece = draft.pieces.find(
        ({ id: pieceId }) => pieceId === input.pieceId,
      );
      if (!piece) throw new DomainError("NOT_FOUND", 404);
      if (draft.pieces.length < 2 || piece.positions.length)
        throw new DomainError("PACKTISCH_PIECE_NOT_REMOVABLE", 409);
      draft.pieces = draft.pieces.filter((entry) => entry.id !== piece.id);
      if (draft.activePiece === piece.id)
        draft.activePiece = draft.pieces[0]!.id;
      break;
    }
    case "active-piece":
      if (!draft.pieces.some((piece) => piece.id === input.pieceId))
        throw new DomainError("NOT_FOUND", 404);
      draft.activePiece = input.pieceId;
      break;
    case "quantity":
      setQuantity(
        draft,
        positions,
        input.pieceId,
        keyOf(input.position),
        decimal(input.quantity),
      );
      break;
    case "move":
    case "scan":
    case "trace": {
      try {
        if (input.type === "move") {
          const sales = moduleScope(s, "sales");
          const active = await activeOrderPickLock(tx, sales, task.orderId);
          if (active?.id !== task.pickId)
            throw new DomainError("PACKTISCH_PICK_CHANGED", 409);
          await assertPickStockRetained(tx, sales, task.orderId, [input.position.lineId]);
          movePackContents(draft, positions, input);
        } else if (input.type === "trace") {
          const position = positions.find((entry) => keyOf(entry) === keyOf(input.position));
          if (!position || !requiresTrace(position))
            throw new DomainError("PACKTISCH_TRACE_NOT_RESERVED", 409);
          const sales = moduleScope(s, "sales");
          const active = await activeOrderPickLock(tx, sales, task.orderId);
          if (active?.id !== task.pickId)
            throw new DomainError("PACKTISCH_PICK_CHANGED", 409);
          await assertPickStockRetained(tx, sales, task.orderId, [position.lineId]);
          const policy = await readTrackingPolicy(tx, moduleScope(s, "inventory"), position.articleId);
          capturePackTrace(draft, positions, input, policy);
        } else {
          const position = await scanPosition(tx, s, positions, draft, input.code);
          const current = draft.pieces
            .find((piece) => piece.id === input.pieceId)
            ?.positions.find((item) => keyOf(item) === keyOf(position));
          setQuantity(
            draft,
            positions,
            input.pieceId,
            keyOf(position),
            decimal(current?.quantity ?? "0").plus(1),
          );
        }
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          ![404, 409].includes(error.status)
        )
          throw error;
        return record(tx, s, row, input.requestId, requestHash, {
          requestId: input.requestId,
          outcome: "rejected",
          reason: error.code,
        });
      }
      break;
    }
    case "remove-trace":
      removePackTrace(draft, positions, input);
      break;
    case "check":
    case "book": {
      if (draft.nextPieceNumber !== undefined && !multiParcel)
        throw new DomainError("PACKTISCH_MULTI_PARCEL_DISABLED", 409);
      if (multiParcel && input.contractVersion !== 4)
        throw new DomainError("PACKTISCH_CLIENT_UPGRADE_REQUIRED", 409);
      if (
        [...new Set(positions.map(keyOf))].some(
          (key) => !packed(draft, key).equals(expected(positions, key)),
        )
      )
        throw new DomainError("PACKTISCH_QUANTITY_INCOMPLETE", 409);
      const method = await tx.logisticsShippingMethod.findFirst({
        where: { ...packTenant(s), id: task.methodId, version: task.methodRevision, active: true },
        select: { weightRequired: true },
      });
      if (!method) throw new DomainError("PACKTISCH_SHIPPING_CHANGED", 409);
      for (const piece of draft.pieces) packPieceMeasures(piece, method.weightRequired);
      if (multiParcel) {
        const currentRoute = await tx.packPilotRoute.findFirst({
          where: {
            ...packTenant(s),
            id: task.routeId,
            warehouseId: bound.station.warehouseId,
            methodId: task.methodId,
            revision: task.routeRevision,
            enabled: true,
          },
          select: { id: true },
        });
        if (!currentRoute) throw new DomainError("PACKTISCH_SHIPPING_CHANGED", 409);
        const logistics = moduleScope(s, "logistics");
        authorize(logistics, LOGISTICS_WRITE);
        const demand = new Map<string, number>();
        for (const piece of draft.pieces) {
          const packaging = await requireCurrentPackInspection(tx, logistics, piece, task);
          await requirePackMaterial(tx, s, bound.station.warehouseId, piece, packaging, demand);
        }
      }
      const assistant = await taskAssistant(tx, s, task);
      const tracedArticles = new Set(positions.filter(requiresTrace).map(({ articleId }) => articleId));
      const inventory = moduleScope(s, "inventory");
      const policies = new Map(await Promise.all(
        [...tracedArticles].map(async (articleId) =>
          [articleId, await readTrackingPolicy(tx, inventory, articleId)] as const,
        ),
      ));
      assertPackedTraces(draft, positions, policies);
      const booking = {
        deliveredOn: assistant.deliveredOn,
        dispatchToken: assistant.dispatchToken,
        lines: assistant.lines
          .filter((line) => decimal(String(line.recommended)).greaterThan(0))
          .map(({ lineId, recommended }) => ({
            lineId,
            quantity: recommended,
          })),
      };
      const sales = moduleScope(s, "sales");
      const packPreview = multiParcel
        ? await previewPackDispatchDelivery(tx, sales, row.orderId, booking, draft.pieces)
        : null;
      if (packPreview)
        await requireParcelPlanIsolation(tx, moduleScope(s, "logistics"), packPreview.pieces);
      const preview = packPreview?.preview ?? await previewDispatchDelivery(
        tx, sales, row.orderId, booking,
      );
      const checkedToken = packPreview
        ? hash({
            approvalHash: preview.approvalHash,
            pieces: draft.pieces,
            portions: packPreview.pieces,
            pickId: task.pickId,
            methodRevision: task.methodRevision,
          })
        : preview.approvalHash;
      if (input.type === "check") {
        draft.checkedToken = checkedToken;
        status = "checked";
      } else {
        if (
          row.status !== "checked" ||
          checkedToken !== draft.checkedToken
        )
          throw new DomainError("PACKTISCH_CHECK_REQUIRED", 409);
        authorize(moduleScope(s, "inventory"), INVENTORY_WRITE);
        const receipt = await withPackDelivery(tx, task, () =>
          bookDispatchDelivery(tx, sales, row.orderId, {
            ...booking,
            externalKey: row.id,
            confirmed: true,
            approvalHash: preview.approvalHash,
          }),
        );
        deliveryId = receipt.id;
        for (const portion of packPreview?.pieces ?? []) {
          const piece = draft.pieces.find(({ id }) => id === portion.pieceId)!;
          piece.shipmentLines = portion.lines;
        }
        status = "booked";
        await tx.packTask.update({
          where: { id: task.id },
          data: { status, deliveryId },
        });
      }
      break;
    }
  }
  for (const piece of draft.pieces) {
    if (piece.inspection && !inspectionIsCurrent(piece)) delete piece.inspection;
  }
  const changed = await tx.packSession.update({
    where: { id },
    data: {
      status,
      leaseUntil,
      draft,
      revision: { increment: 1 },
      hasEvidence:
        row.hasEvidence ||
        draft.pieces.some((piece) => piece.positions.length > 0),
      ...(deliveryId ? { deliveryId } : {}),
    },
  });
  if (input.type !== "renew")
    await audit(tx, s, `packtisch.session.${input.type}`, id, {
      revision: changed.revision,
    });
  return record(
    tx,
    s,
    changed,
    input.requestId,
    requestHash,
    input.type === "scan" || input.type === "trace" || input.type === "move"
      ? { requestId: input.requestId, outcome: "accepted" }
      : undefined,
  );
}

export async function resolvePackSession(
  tx: DbTx,
  s: Scope,
  bound: StationBinding,
  id: string,
  input: PackResolve,
) {
  if (input.action !== "resume" && bound.role !== "supervisor")
    throw new DomainError("FORBIDDEN", 403);
  const { row, task } = await sessionForStation(
    tx,
    s,
    bound,
    id,
    input.action !== "resume",
  );
  if (
    input.action === "resume" &&
    (row.deviceId !== bound.deviceId || row.userId !== s.userId)
  )
    throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  if (row.status === "cancelled")
    throw new DomainError("PACKTISCH_CANCEL_UNAVAILABLE", 409);
  const requestHash = hash({
    ...input,
    actor: s.userId,
    station: bound.station.id,
    device: bound.deviceId,
  });
  const previous = await previousReceipt(
    tx,
    s,
    id,
    input.requestId,
    requestHash,
  );
  if (previous) return previous;
  fence(row, input);
  if (
    row.status !== "paused" &&
    !(open.includes(row.status) && row.leaseUntil <= new Date())
  )
    throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  const draft = packDraftSchema.parse(row.draft);
  draft.checkedToken = null;
  const release = input.action === "release";
  if (!release) {
    await taskAssistant(tx, s, task);
    const busy = await tx.packSession.findFirst({
      where: {
        ...packTenant(s),
        id: { not: id },
        stationId: bound.station.id,
        status: { in: open },
      },
    });
    if (busy) throw new DomainError("PACKTISCH_CLAIM_CONFLICT", 409);
  }
  const changed = await tx.packSession.update({
    where: { id },
    data: {
      stationId: bound.station.id,
      userId: s.userId,
      deviceId: bound.deviceId,
      draft,
      revision: { increment: 1 },
      generation: { increment: 1 },
      status: release ? "released" : "active",
      leaseUntil: release ? new Date() : leaseEnd(),
    },
  });
  if (release)
    await tx.packTask.update({
      where: { id: task.id },
      data: { status: "released" },
    });
  await audit(tx, s, `packtisch.session.${input.action}`, id, {
    reason: input.reason,
    priorStation: row.stationId,
  });
  return record(tx, s, changed, input.requestId, requestHash);
}

export async function releasePackTaskForWeb(
  tx: DbTx,
  s: Scope,
  id: string,
  reason: string,
) {
  const tenant = packTenant(s);
  const task = await tx.packTask.findFirst({ where: { ...tenant, id } });
  if (!task) throw new DomainError("NOT_FOUND", 404);
  if (task.status === "released") return { id };
  if (task.status === "booked")
    throw new DomainError("PACKTISCH_BOOKING_ALREADY_EXISTS", 409);
  const row = await tx.packSession.findFirst({
    where: { ...tenant, taskId: id, status: retainedSession },
  });
  if (row && open.includes(row.status) && row.leaseUntil > new Date())
    throw new DomainError("PACKTISCH_LEASE_STILL_ACTIVE", 409);
  if (row)
    await tx.packSession.update({
      where: { id: row.id },
      data: {
        status: "released",
        revision: { increment: 1 },
        generation: { increment: 1 },
        leaseUntil: new Date(),
      },
    });
  await tx.packTask.update({ where: { id }, data: { status: "released" } });
  await audit(tx, s, "packtisch.task.released_to_web", id, { reason });
  return { id };
}
