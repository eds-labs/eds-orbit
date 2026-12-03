import { withModuleRecovery } from "../../platform/modules/recovery.ts";
import { WRITE } from "./permissions.ts";
import { requireModule } from "./gate.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  shipmentInput,
  returnInput,
  trackingInput,
  type ShipmentInput,
} from "../../../../../packages/schemas/src/customer-shipping.ts";
import { storeGeneratedPdf, requireFiles } from "../../platform/files/files.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { receiveCommittedReturn } from "../inventory/contract.ts";
import {
  fulfilmentReference,
  saleLineReference,
  fulfilmentPositions,
  listFulfilments,
  listReservedBundlePicks,
} from "../sales/contract.ts";
import {
  availableCarriers,
  shippingCarrier,
  type CarrierBooking,
} from "./carrier.ts";

const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
const conflict = (code: string): never => {
  throw new DomainError(code, 409);
};
async function shipmentRecord(tx: DbTx, s: Scope, id: string) {
  return (
    (await tx.financeShipment.findFirst({
      where: { projectId: s.projectId, id },
    })) ?? missing()
  );
}
export async function shipment(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return shipmentRecord(tx, s, id);
}

const positions = z.array(
  z.object({ lineId: z.uuid(), quantity: z.number().int().positive() }),
);
export async function createShipment(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const i = shipmentInput.parse(raw);
  return insertShipment(tx, s, i, null);
}
async function insertShipment(
  tx: DbTx,
  s: Scope,
  i: ShipmentInput,
  originShipmentId: string | null,
) {
  const requestHash = hash({ ...i, originShipmentId });
  const old = await tx.financeShipment.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) conflict("RETRY_CONFLICT");
    return old;
  }
  const { delivery, offer, shippable } = await fulfilmentReference(
    tx,
    s,
    i.deliveryId,
  );
  const delivered = positions.parse(delivery.lines);
  if (!originShipmentId) {
    const packages = await tx.financeShipment.findMany({
      where: {
        projectId: s.projectId,
        deliveryId: delivery.id,
        originShipmentId: null,
      },
    });
    for (const line of i.lines) {
      const capacity =
        delivered.find((p) => p.lineId === line.lineId)?.quantity ?? 0;
      const used = packages
        .flatMap((p) => positions.parse(p.lines))
        .filter((p) => p.lineId === line.lineId)
        .reduce((n, p) => n + p.quantity, 0);
      if (line.quantity + used > capacity)
        conflict("SHIPMENT_QUANTITY_EXCEEDED");
      if (!shippable.some((position) => position.lineId === line.lineId))
        conflict("SHIPMENT_LINE_NOT_PHYSICAL");
    }
  } else {
    const origin = await shipment(tx, s, originShipmentId);
    if (
      origin.originShipmentId ||
      origin.deliveryId !== delivery.id ||
      origin.companyId !== offer.companyId ||
      hash(origin.lines) !== hash(i.lines)
    )
      conflict("RETURN_ORIGIN_INVALID");
  }
  const id = randomUUID();
  const row = await tx.financeShipment.create({
    data: {
      ...ids(s),
      id,
      ...i,
      parcel: json(i.parcel),
      lines: json(i.lines),
      companyId: offer.companyId,
      requestHash,
      originShipmentId,
      providerReference: `orbit:${s.projectId}:${id}`,
    },
  });
  await audit(tx, s, "shipping.created", row.id, {
    deliveryId: delivery.id,
    originShipmentId,
  });
  return row;
}
function validBooking(b: CarrierBooking, reference: string) {
  if (
    b.reference !== reference ||
    !b.bookingId ||
    b.bookingId.length > 250 ||
    !b.trackingNumber ||
    b.trackingNumber.length > 250 ||
    !Number.isSafeInteger(b.costMinor) ||
    b.costMinor < 0 ||
    b.costMinor > 2147483647 ||
    !/^[A-Z]{3}$/.test(b.currency) ||
    !(b.labelPdf instanceof Uint8Array)
  )
    conflict("CARRIER_RESPONSE_INVALID");
  return b;
}
/** Durable intent commits before any provider IO; retry always starts with lookup. */
export async function bookShipment(s: Scope, id: string) {
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(s.workspaceId, s.projectId, fn);
  const prepared = await run(async (tx) => {
    await requireFinance(tx, s);
    const row = await shipment(tx, s, id);
    if (
      row.bookingState === "booked" ||
      (row.leaseUntil && row.leaseUntil > new Date())
    )
      return { row, token: null };
    const carrier = shippingCarrier(row.carrier);
    if (!carrier || !carrier.idempotentBooking)
      throw new DomainError("CARRIER_NOT_CONFIGURED", 503);
    requireFiles();
    if (loadConfig().FILES_BACKEND !== "database")
      conflict("ATOMIC_FILE_STORAGE_REQUIRED");
    const token = randomUUID();
    const claimed = await tx.financeShipment.update({
      where: { id },
      data: {
        bookingState: "booking",
        leaseToken: token,
        leaseUntil: new Date(Date.now() + 120000),
      },
    });
    await audit(tx, s, "shipping.booking_started", id, {});
    return { row: claimed, token };
  });
  if (!prepared.token) return prepared.row;
  const { row, token } = prepared;
  try {
    const carrier = shippingCarrier(row.carrier)!;
    const lookup = await carrier.lookup(row.providerReference);
    if (lookup.status === "unknown")
      conflict("CARRIER_RECONCILIATION_REQUIRED");
    const booking = validBooking(
      lookup.status === "found"
        ? lookup.booking
        : await carrier.book(row.providerReference, {
            service: row.service,
            parcel: shipmentInput.shape.parcel.parse(row.parcel),
          }),
      row.providerReference,
    );
    return await run((tx) =>
      settleBooking(tx, s, id, token, booking, lookup.status === "found"),
    );
  } catch {
    // Provider details can contain addresses or secrets. Persist only the state;
    // never roll back an already transmitted intent or retry blindly here.
    return run(async (tx) => {
      const current = await shipmentRecord(tx, s, id);
      if (current.bookingState === "booked" || current.leaseToken !== token)
        return current;
      await audit(tx, s, "shipping.booking_uncertain", id, {});
      return tx.financeShipment.update({
        where: { id },
        data: { bookingState: "uncertain", leaseUntil: null, leaseToken: null },
      });
    });
  }
}
const rank: Record<string, number> = {
  pending: 0,
  label_created: 1,
  in_transit: 2,
  out_for_delivery: 3,
  delivered: 4,
};
export async function recordTracking(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = trackingInput.parse(raw),
    row = await shipment(tx, s, id),
    occurredAt = new Date(i.occurredAt);
  if (row.bookingState !== "booked") conflict("SHIPMENT_NOT_BOOKED");
  if (occurredAt.getTime() > Date.now() + 300000)
    conflict("TRACKING_TIME_INVALID");
  const old = await tx.financeTrackingEvent.findFirst({
    where: {
      projectId: s.projectId,
      shipmentId: id,
      externalKey: i.externalKey,
    },
  });
  if (old) {
    if (
      old.state !== i.state ||
      old.occurredAt.getTime() !== occurredAt.getTime()
    )
      conflict("RETRY_CONFLICT");
    return old;
  }
  const advance =
    rank[i.state]! > rank[row.status]! &&
    (!row.lastEventAt || occurredAt >= row.lastEventAt);
  const event = await tx.financeTrackingEvent.create({
    data: {
      ...ids(s),
      shipmentId: id,
      externalKey: i.externalKey,
      state: i.state,
      occurredAt,
      notified: advance,
    },
  });
  if (advance) {
    await tx.financeShipment.update({
      where: { id },
      data: { status: i.state, lastEventAt: occurredAt },
    });
    await audit(tx, s, "shipping.tracking_advanced", id, { state: i.state });
  }
  return event;
}
export async function syncTracking(s: Scope, id: string) {
  const row = await scoped(s.workspaceId, s.projectId, async (tx) => {
    await requireFinance(tx, s);
    return shipment(tx, s, id);
  });
  const carrier = shippingCarrier(row.carrier);
  if (!carrier) throw new DomainError("CARRIER_NOT_CONFIGURED", 503);
  if (!row.bookingId) conflict("SHIPMENT_NOT_BOOKED");
  const events = await carrier.track(row.bookingId!);
  if (events.length > 500) conflict("CARRIER_RESPONSE_INVALID");
  return scoped(s.workspaceId, s.projectId, async (tx) => {
    await requireFinance(tx, s);
    for (const event of events) await recordTracking(tx, s, id, event);
    return shipment(tx, s, id);
  });
}
export async function createReturn(
  tx: DbTx,
  s: Scope,
  originId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = returnInput.parse(raw),
    requestHash = hash({ originId, ...i });
  const old = await tx.financeReturnCase.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) conflict("RETRY_CONFLICT");
    return old;
  }
  const origin = await shipment(tx, s, originId);
  if (origin.originShipmentId || origin.bookingState !== "booked")
    conflict("RETURN_ORIGIN_INVALID");
  if (
    await tx.financeReturnCase.findFirst({
      where: { projectId: s.projectId, originShipmentId: originId },
    })
  )
    conflict("RETURN_ALREADY_EXISTS");
  const parcel = shipmentInput.shape.parcel.parse(origin.parcel);
  const returned = await insertShipment(
    tx,
    s,
    {
      externalKey: `return:${i.externalKey}`,
      deliveryId: origin.deliveryId,
      carrier: origin.carrier,
      service: origin.service,
      lines: positions.parse(origin.lines),
      parcel: { ...parcel, sender: parcel.recipient, recipient: parcel.sender },
    },
    originId,
  );
  const result = await tx.financeReturnCase.create({
    data: {
      ...ids(s),
      ...i,
      requestHash,
      companyId: origin.companyId,
      originShipmentId: originId,
      shipmentId: returned.id,
      createdBy: s.userId,
    },
  });
  await audit(tx, s, "shipping.return_created", result.id, {
    originShipmentId: originId,
    shipmentId: returned.id,
  });
  return result;
}
export async function receiveReturn(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row =
    (await tx.financeReturnCase.findFirst({
      where: { projectId: s.projectId, id },
    })) ?? missing();
  if (row.receivedAt) return row;
  const original = await shipment(tx, s, row.originShipmentId);
  for (const p of positions.parse(original.lines)) {
    const line = await saleLineReference(tx, s, p.lineId);
    const returned = fulfilmentPositions(line, p.quantity);
    if (!returned.length) conflict("RETURN_STOCK_ITEM_REQUIRED");
    for (const component of returned) {
      await receiveCommittedReturn(tx, s, component.itemId, {
        externalKey: `return:${id}:${component.key}`,
        delta: component.quantity,
        reason: id,
      });
    }
  }
  await audit(tx, s, "shipping.return_received", id, {});
  return tx.financeReturnCase.update({
    where: { id },
    data: { receivedAt: new Date(), state: "received" },
  });
}
export async function shippingOverview(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const where = { projectId: s.projectId };
  const [shipments, returns, sales] = await Promise.all([
    tx.financeShipment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    tx.financeReturnCase.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    Promise.all([listFulfilments(tx, s), listReservedBundlePicks(tx, s)]).catch(
      (error) => {
        if (error instanceof DomainError && [403, 404].includes(error.status))
          return [[], []] as const;
        throw error;
      },
    ),
  ]);
  return {
    carriers: availableCarriers(),
    shipments: shipments.map((row) => ({
      ...row,
      carrierReady: !!shippingCarrier(row.carrier),
    })),
    returns,
    deliveries: sales[0],
    pendingBundlePicks: sales[1],
  };
}

/** Completes an already transmitted intent even if licensing changes during provider IO. */
async function settleBooking(
  tx: DbTx,
  s: Scope,
  id: string,
  token: string,
  booking: CarrierBooking,
  reconciled: boolean,
) {
  const current = await shipmentRecord(tx, s, id);
  if (current.bookingState === "booked" || current.leaseToken !== token)
    return current;
  const label = await storeGeneratedPdf(tx, s, {
    moduleId: "logistics",
    bytes: booking.labelPdf,
    name: `shipment-${id}.pdf`,
  });
  const booked = await tx.financeShipment.update({
    where: { id },
    data: {
      bookingState: "booked",
      leaseUntil: null,
      leaseToken: null,
      labelFileId: label.id,
      bookingId: booking.bookingId,
      trackingNumber: booking.trackingNumber,
      costMinor: booking.costMinor,
      currency: booking.currency,
      status: "label_created",
    },
  });
  await audit(tx, s, "shipping.booked", id, {
    reconciled,
    labelFileId: label.id,
  });
  return booked;
}
/** Lookup-only recovery: never authorizes a new booking or repeats an external write. */
export async function reconcileShipment(s: Scope, id: string) {
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(s.workspaceId, s.projectId, fn);
  const prepared = await run((tx) =>
    withModuleRecovery(
      tx,
      s,
      {
        moduleId: "logistics",
        operation: "external.reconcile",
        objectId: id,
        permission: WRITE,
      },
      async () => {
        const row = await shipmentRecord(tx, s, id);
        if (row.bookingState === "booked") return { row, token: null };
        if (!["booking", "uncertain"].includes(row.bookingState))
          throw new DomainError("RECONCILIATION_NOT_APPLICABLE", 409);
        if (row.leaseUntil && row.leaseUntil > new Date())
          throw new DomainError("RECONCILIATION_IN_PROGRESS", 409);
        if (!shippingCarrier(row.carrier))
          throw new DomainError("CARRIER_NOT_CONFIGURED", 503);
        requireFiles();
        if (loadConfig().FILES_BACKEND !== "database")
          conflict("ATOMIC_FILE_STORAGE_REQUIRED");
        const token = randomUUID();
        await tx.financeShipment.update({
          where: { id },
          data: {
            leaseToken: token,
            leaseUntil: new Date(Date.now() + 120000),
          },
        });
        return { row, token };
      },
    ),
  );
  if (!prepared.token) return prepared.row;
  const { row, token } = prepared;
  try {
    const lookup = await shippingCarrier(row.carrier)!.lookup(
      row.providerReference,
    );
    if (lookup.status !== "found")
      throw new DomainError("CARRIER_RECONCILIATION_REQUIRED", 409);
    const booking = validBooking(lookup.booking, row.providerReference);
    return await run((tx) => settleBooking(tx, s, id, token, booking, true));
  } catch (error) {
    await run(async (tx) => {
      const current = await shipmentRecord(tx, s, id);
      if (current.bookingState !== "booked" && current.leaseToken === token)
        await tx.financeShipment.update({
          where: { id },
          data: {
            bookingState: "uncertain",
            leaseToken: null,
            leaseUntil: null,
          },
        });
    });
    if (error instanceof DomainError) throw error;
    throw new DomainError("CARRIER_RECONCILIATION_REQUIRED", 409);
  }
}
