import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  logisticsPartnerHistoryDetailQuery,
  logisticsPartnerHistoryQuery,
  type LogisticsPartnerHistory,
  type LogisticsPartnerHistoryDetail,
} from "../../../../../packages/schemas/src/logistics-partner-history.ts";
import { DomainError } from "../../shared.ts";
import { companyIdentityForPartner } from "../crm/contract.ts";

type HistoryItem = LogisticsPartnerHistory["items"][number];
type ShipmentItem = Extract<HistoryItem, { kind: "shipment" }>;
type ReturnItem = Extract<HistoryItem, { kind: "return" }>;
type TrackingItem = LogisticsPartnerHistoryDetail["tracking"][number];

const shipmentFields = {
  id: true,
  externalKey: true,
  createdAt: true,
  status: true,
  bookingState: true,
  lastEventAt: true,
} as const;
const returnFields = {
  id: true,
  externalKey: true,
  createdAt: true,
  state: true,
  receivedAt: true,
} as const;

function shipmentView(
  row: Prisma.FinanceShipmentGetPayload<{ select: typeof shipmentFields }>,
): ShipmentItem {
  return {
    id: row.id,
    reference: row.externalKey,
    createdAt: row.createdAt.toISOString(),
    kind: "shipment",
    state: row.status as ShipmentItem["state"],
    bookingState: row.bookingState as ShipmentItem["bookingState"],
    lastEventAt: row.lastEventAt?.toISOString() ?? null,
  };
}

function returnView(
  row: Prisma.FinanceReturnCaseGetPayload<{ select: typeof returnFields }>,
): ReturnItem {
  return {
    id: row.id,
    reference: row.externalKey,
    createdAt: row.createdAt.toISOString(),
    kind: "return",
    state: row.state as ReturnItem["state"],
    receivedAt: row.receivedAt?.toISOString() ?? null,
  };
}

function historyScope(scope: Scope, companyId: string) {
  return {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    companyId,
  };
}

export async function listLogisticsPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<LogisticsPartnerHistory> {
  const { kind, limit, afterCreatedAt, afterId } =
    logisticsPartnerHistoryQuery.parse(rawQuery);
  const company = await companyIdentityForPartner(tx, scope, partnerId);
  const createdAt = afterCreatedAt ? new Date(afterCreatedAt) : undefined;
  const where = {
    ...historyScope(scope, company.id),
    ...(createdAt && afterId
      ? {
          OR: [
            { createdAt: { lt: createdAt } },
            { createdAt, id: { lt: afterId } },
          ],
        }
      : {}),
  };
  const page = {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: limit + 1,
  };
  const rows =
    kind === "shipment"
      ? (
          await tx.financeShipment.findMany({
            where: { ...where, originShipmentId: null },
            select: shipmentFields,
            ...page,
          })
        ).map(shipmentView)
      : (
          await tx.financeReturnCase.findMany({
            where,
            select: returnFields,
            ...page,
          })
        ).map(returnView);
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

const TRACKING_LIMIT = 25;

async function historyDetail(
  tx: DbTx,
  scope: Scope,
  record: HistoryItem,
  origin: ShipmentItem | null,
  shipmentId?: string,
): Promise<LogisticsPartnerHistoryDetail> {
  if (!shipmentId)
    return { record, origin, tracking: [], hasEarlierTracking: false };

  const events = await tx.financeTrackingEvent.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      shipmentId,
    },
    select: { id: true, state: true, occurredAt: true },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: TRACKING_LIMIT + 1,
  });
  return {
    record,
    origin,
    tracking: events.slice(0, TRACKING_LIMIT).map((event) => ({
      id: event.id,
      state: event.state as TrackingItem["state"],
      occurredAt: event.occurredAt.toISOString(),
    })),
    hasEarlierTracking: events.length > TRACKING_LIMIT,
  };
}

export async function getLogisticsPartnerHistoryDetail(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  recordId: string,
  rawQuery: unknown,
): Promise<LogisticsPartnerHistoryDetail> {
  const { kind } = logisticsPartnerHistoryDetailQuery.parse(rawQuery);
  const company = await companyIdentityForPartner(tx, scope, partnerId);
  const where = historyScope(scope, company.id);

  if (kind === "shipment") {
    const row = await tx.financeShipment.findFirst({
      where: { ...where, id: recordId, originShipmentId: null },
      select: shipmentFields,
    });
    if (!row) throw new DomainError("NOT_FOUND", 404);
    return historyDetail(tx, scope, shipmentView(row), null, row.id);
  }

  const row = await tx.financeReturnCase.findFirst({
    where: { ...where, id: recordId },
    select: { ...returnFields, originShipmentId: true, shipmentId: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const origin = await tx.financeShipment.findFirst({
    where: { ...where, id: row.originShipmentId, originShipmentId: null },
    select: { ...shipmentFields, deliveryId: true },
  });
  // An inbound shipment is visible only through its verified return. Native
  // createReturn pairs it to the same outbound shipment and delivery.
  const inbound = origin
    ? await tx.financeShipment.findFirst({
        where: {
          ...where,
          id: row.shipmentId,
          originShipmentId: origin.id,
          deliveryId: origin.deliveryId,
        },
        select: { id: true },
      })
    : null;
  return historyDetail(
    tx,
    scope,
    returnView(row),
    origin ? shipmentView(origin) : null,
    inbound?.id,
  );
}
