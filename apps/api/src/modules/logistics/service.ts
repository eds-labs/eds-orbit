import { assertLegacyShipmentAllowed } from "./commerce-channel.ts";
import { assertBoundShipmentChannel } from "./shipment-tariff.ts";
import { publishParcelWorkflowEvent } from "./erp-events.ts";
import { managedParcel } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import { actualShippingCostInput } from "../../../../../packages/schemas/src/logistics-actual-cost.ts";
import { shipmentViewForOperator, visibleActualShippingCost } from "./shipping-cost-access.ts";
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
import {
  assessProductOperation,
  assertProductOperation,
  requireProductOperationAllowed,
} from "../inventory/contract.ts";
import {
  fulfilmentReference,
  listFulfilments,
  listReservedBundlePicks,
  shipmentRegulatoryItems,
  saleDestination,
} from "../sales/contract.ts";
import {
  availableCarriers,
  shippingCarrier,
  type CarrierBooking,
} from "./carrier.ts";

import { shippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { assessShipmentArticleLogistics } from "./shipment-article-logistics.ts";
import {
  assignedParcelQuantities,
  requireParcelIsolation,
} from "./parcel-lines.ts";
import { storedParcelPositions } from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import {
  managedDispatched,
  managedPending,
  manualShipment,
  pickupShipment,
  returnOriginEligible,
} from "./shipment-modes.ts";

export const SUPPLIER_DISPATCHED = "supplier_dispatched";

const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
const conflict = (code: string): never => {
  throw new DomainError(code, 409);
};
async function shipmentRecord(tx: DbTx, s: Scope, id: string) {
  return (
    (await tx.financeShipment.findFirst({
      where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    })) ?? missing()
  );
}
export async function shipment(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return shipmentRecord(tx, s, id);
}

export const shipmentPositions = storedParcelPositions;
type OutboundRecipient = ShipmentInput["parcel"]["recipient"];
type ConsolidatedRecipient = Awaited<
  ReturnType<typeof fulfilmentReference>
>["recipient"];

function matchesRecordedRecipient(
  recipient: NonNullable<ConsolidatedRecipient>,
  actual: OutboundRecipient,
) {
  const normalized = (text: string) =>
    text.trim().normalize("NFC").replace(/\s+/gu, " ");
  if (
    recipient.country !== actual.country ||
    normalized(recipient.name) !== normalized(actual.name)
  )
    return false;
  if ("street" in recipient)
    return (
      normalized(recipient.street) === normalized(actual.street) &&
      normalized(recipient.postalCode) === normalized(actual.postalCode) &&
      normalized(recipient.city) === normalized(actual.city)
    );

  const address = normalized(recipient.rawAddress);
  const city = normalized(`${actual.postalCode} ${actual.city}`);
  const street = normalized(actual.street);
  return [
    `${street} ${city}`,
    `${street}, ${city}`,
    `${street}; ${city}`,
  ].includes(address);
}

export function assertShipmentDestination(
  recorded: unknown,
  actual: OutboundRecipient,
  recipient: ConsolidatedRecipient,
  pickupCountry?: string,
) {
  const destination = saleDestination.nullish().parse(recorded);
  if (pickupCountry) {
    if (destination?.kind !== "pickup" || destination.country !== pickupCountry)
      conflict("SHIPMENT_PICKUP_LOCATION_MISMATCH");
  } else if (
    destination &&
    (destination.kind !== "delivery" || destination.country !== actual.country)
  ) {
    conflict("SHIPMENT_DESTINATION_MISMATCH");
  }
  if (recipient && !matchesRecordedRecipient(recipient, actual))
    conflict("SHIPMENT_DESTINATION_MISMATCH");
}

export async function createShipment(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const i = shipmentInput.parse(raw);
  return insertShipment(tx, s, i, null);
}
export async function validateOutboundShipment(
  tx: DbTx,
  s: Scope,
  i: Pick<ConfiguredShipmentInput, "deliveryId" | "lines" | "parcel">,
  pickupCountry?: string,
  excludedShipmentId?: string,
) {
  const reference = await fulfilmentReference(tx, s, i.deliveryId);
  const { delivery, shippable, recipient } = reference;
  assertShipmentDestination(
    delivery.destination,
    i.parcel.recipient,
    recipient,
    pickupCountry,
  );
  const positions = shipmentPositions.parse(i.lines);
  if (new Set(positions.map(({ lineId }) => lineId)).size !== positions.length)
    throw new DomainError("SHIPMENT_DUPLICATE_POSITIONS", 422);
  const assigned = await assignedParcelQuantities(
    tx,
    s,
    delivery.id,
    excludedShipmentId,
  );
  for (const { lineId, quantity } of positions) {
    const capacity = shippable.find(
      (position) => position.lineId === lineId,
    )?.quantity;
    if (capacity === undefined)
      throw new DomainError("SHIPMENT_LINE_NOT_PHYSICAL", 409);
    if (quantity + (assigned.get(lineId) ?? 0) > capacity)
      conflict("SHIPMENT_QUANTITY_EXCEEDED");
  }
  await requireParcelIsolation(tx, s, delivery.id, positions);
  return reference.companyId;
}

type ConfiguredShipmentInput = Omit<ShipmentInput, "parcel"> & {
  parcel: z.output<typeof managedParcel>;
};

export function createConfiguredShipment(
  tx: DbTx,
  scope: Scope,
  input: ConfiguredShipmentInput,
  configuration: {
    bookingState: string;
    creationKey: string;
    replacesShipmentId?: string;
  },
) {
  return insertShipment(tx, scope, input, null, configuration);
}

async function insertShipment(
  tx: DbTx,
  s: Scope,
  i: ConfiguredShipmentInput,
  originShipmentId: string | null,
  configuration?: {
    bookingState: string;
    creationKey: string;
    replacesShipmentId?: string;
  },
) {
  const requestHash = configuration
    ? hash({ managedShipment: configuration.creationKey })
    : hash({ ...i, originShipmentId });
  const old = await tx.financeShipment.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) conflict("RETRY_CONFLICT");
    return old;
  }
  let companyId: string;
  if (!originShipmentId) {
    if (!configuration) await assertLegacyShipmentAllowed(tx, s, i.deliveryId, i.lines);
    companyId = await validateOutboundShipment(
      tx,
      s,
      i,
      configuration && pickupShipment(configuration.bookingState)
        ? i.parcel.sender.country
        : undefined,
    );
  } else {
    const origin = await shipmentRecord(tx, s, originShipmentId);
    const originPositions = new Map(
      shipmentPositions
        .parse(origin.lines)
        .map(({ lineId, quantity }) => [lineId, quantity]),
    );
    if (
      !returnOriginEligible(origin) ||
      origin.deliveryId !== i.deliveryId ||
      !i.lines.length ||
      new Set(i.lines.map(({ lineId }) => lineId)).size !== i.lines.length ||
      i.lines.some(
        ({ lineId, quantity }) => quantity > (originPositions.get(lineId) ?? 0),
      )
    )
      conflict("RETURN_ORIGIN_INVALID");
    companyId = origin.companyId;
  }
  const id = randomUUID();
  const row = await tx.financeShipment.create({
    data: {
      ...ids(s),
      id,
      ...i,
      parcel: json(i.parcel),
      lines: json(i.lines),
      companyId,
      requestHash,
      originShipmentId,
      ...(configuration && {
        bookingState: configuration.bookingState,
        workflowReplacesId: configuration.replacesShipmentId,
      }),
      providerReference: `orbit:${s.projectId}:${id}`,
    },
  });
  await audit(tx, s, "shipping.created", row.id, {
    deliveryId: i.deliveryId,
    originShipmentId,
  });
  return row;
}
type BookingRecord = Awaited<ReturnType<typeof shipmentRecord>>;

async function shipmentOperation(
  tx: DbTx,
  s: Scope,
  row: BookingRecord,
  dispatch = false,
) {
  if (row.bookingState === SUPPLIER_DISPATCHED)
    conflict("SUPPLIER_DISPATCH_EXTERNAL");
  const pickup = pickupShipment(row.bookingState);
  const parcel = manualShipment(row.bookingState)
    ? managedParcel.parse(row.parcel)
    : shipmentInput.shape.parcel.parse(row.parcel);
  const shipmentItems = await shipmentRegulatoryItems(
    tx,
    s,
    row.deliveryId,
    shipmentPositions.parse(row.lines),
  );
  const { items, destination, recipient } = shipmentItems;
  if (!row.originShipmentId)
    assertShipmentDestination(
      destination,
      parcel.recipient,
      recipient,
      pickup ? parcel.sender.country : undefined,
    );
  const operation = {
    action: row.originShipmentId
      ? ("return_transport" as const)
      : dispatch || manualShipment(row.bookingState)
        ? ("dispatch" as const)
        : ("label" as const),
    items,
    destinationCountry: pickup
      ? parcel.sender.country
      : parcel.recipient.country,
    shipment:
      !pickup && parcel.transport && parcel.weightGrams !== null
        ? {
            ...parcel.transport,
            carrier: row.carrier,
            service: row.service,
            weightGrams: parcel.weightGrams,
            lengthMm: parcel.lengthMm,
            widthMm: parcel.widthMm,
            heightMm: parcel.heightMm,
          }
        : null,
    reference: { kind: "shipment", id: row.id },
  };
  return { operation, shipmentItems };
}

export async function assessShipment(
  tx: DbTx,
  scope: Scope,
  row: BookingRecord,
  dispatch = false,
) {
  const { operation, shipmentItems } = await shipmentOperation(tx, scope, row, dispatch);
  const assessment = await assessProductOperation(tx, scope, operation);
  return assessShipmentArticleLogistics(tx, scope, assessment, shipmentItems);
}

export async function previewShipmentOperation(
  tx: DbTx,
  s: Scope,
  id: string,
  dispatch = false,
) {
  return assessShipment(tx, s, await shipment(tx, s, id), dispatch);
}

export async function assertShipmentHandoff(
  tx: DbTx,
  scope: Scope,
  row: BookingRecord,
  dispatch = false,
) {
  assertShipmentActive(row);
  const { operation, shipmentItems } = await shipmentOperation(
    tx,
    scope,
    row,
    dispatch,
  );
  const regulatory = await assertProductOperation(tx, scope, operation);
  const assessment = await assessShipmentArticleLogistics(
    tx,
    scope,
    regulatory,
    shipmentItems,
  );
  requireProductOperationAllowed(assessment);
  await assertBoundShipmentChannel(tx, scope, row);
  return assessment;
}

async function requirePackagingNotReturned(
  tx: DbTx,
  scope: Scope,
  shipmentId: string,
) {
  const returned = await tx.logisticsShipmentPackaging.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      shipmentId,
      returnedAt: { not: null },
    },
    select: { id: true },
  });
  if (returned) conflict("PACKAGING_MATERIAL_ALREADY_RETURNED");
}

export async function shipmentLabel(tx: DbTx, s: Scope, id: string) {
  const row = await shipment(tx, s, id);
  if (row.bookingState === SUPPLIER_DISPATCHED) return missing();
  assertShipmentActive(row);
  if (!row.labelFileId) return row;
  // A label in use or delivered remains a historical document. A prepared
  // label for a yet-to-be-dispatched parcel requires a fresh decision.
  if (row.status === "label_created" || row.bookingState === managedPending) {
    await requirePackagingNotReturned(tx, s, id);
    requireProductOperationAllowed(await assessShipment(tx, s, row));
  }
  return row;
}

export function assertShipmentActive(row: BookingRecord) {
  if (row.cancellationState !== "active")
    conflict("SHIPMENT_CANCELLED_OR_PENDING");
}

function assertCarrierShipment(row: BookingRecord) {
  assertShipmentActive(row);
  if (row.bookingState === SUPPLIER_DISPATCHED)
    conflict("SUPPLIER_DISPATCH_EXTERNAL");
  if (manualShipment(row.bookingState))
    conflict("SHIPMENT_EXTERNAL_HANDOFF_ONLY");
}

async function requireConfiguredCarrierMode(
  tx: DbTx,
  scope: Scope,
  row: BookingRecord,
  forLabelBooking = false,
) {
  const binding = await tx.logisticsShipmentMethod.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      shipmentId: row.id,
    },
    select: { snapshot: true },
  });
  if (!binding) return;
  const snapshot = shippingMethodSnapshot.parse(binding.snapshot);
  if (
    snapshot.environment !== "test" ||
    loadConfig().EXECUTION_MODE !== "test" ||
    snapshot.carrierCode?.toLowerCase() !== row.carrier
  ) {
    conflict("SHIPPING_TEST_ACCOUNT_DISABLED");
  }
  if (
    forLabelBooking &&
    (snapshot.labelFormat !== "pdf" || !snapshot.capabilities.pdfLabel)
  ) {
    conflict("SHIPPING_LABEL_FORMAT_UNSUPPORTED");
  }
}

function validBooking(b: CarrierBooking, reference: string) {
  if (
    b.reference !== reference ||
    !b.bookingId ||
    b.bookingId.length > 250 ||
    !b.trackingNumber ||
    b.trackingNumber.length > 250 ||
    !actualShippingCostInput.safeParse({
      minorAmount: b.costMinor,
      currency: b.currency,
    }).success ||
    !(b.labelPdf instanceof Uint8Array)
  )
    conflict("CARRIER_RESPONSE_INVALID");
  return b;
}
/** Durable intent commits before any provider IO; retry always starts with lookup. */
export async function bookShipment(
  s: Scope,
  id: string,
  workflow?: {
    expectedVersion: number;
    validate: (tx: DbTx, row: BookingRecord, phase?: "provider") => Promise<void>;
  },
) {
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(s.workspaceId, s.projectId, fn);
  const prepared = await run(async (tx) => {
    await requireFinance(tx, s);
    const row = await shipment(tx, s, id);
    assertCarrierShipment(row);
    if (workflow) await workflow.validate(tx, row);
    if (row.bookingState === "booked") return { row, token: null };
    if (workflow) {
      if (row.bookingState !== "pending")
        conflict("CARRIER_RECONCILIATION_REQUIRED");
      if (row.workflowVersion !== workflow.expectedVersion)
        conflict("SHIPMENT_VERSION_CONFLICT");
    }
    if (row.leaseUntil && row.leaseUntil > new Date())
      return { row, token: null };
    if (row.bookingState === "pending") {
      await requirePackagingNotReturned(tx, s, id);
      await assertBoundShipmentChannel(tx, s, row);
    }
    await requireConfiguredCarrierMode(
      tx,
      s,
      row,
      row.bookingState === "pending",
    );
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
        workflowVersion: { increment: 1 },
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
    const booked =
      lookup.status === "found"
        ? lookup.booking
        : await beginBooking(run, s, row, token, carrier, workflow?.validate);
    if (!booked) return run((tx) => shipmentRecord(tx, s, id));
    const booking = validBooking(booked, row.providerReference);
    return await run((tx) =>
      settleBooking(tx, s, id, token, booking, lookup.status === "found"),
    );
  } catch (error) {
    if (error instanceof BookingRefused) {
      await run(async (tx) => {
        await tx.financeShipment.updateMany({
          where: { id, projectId: s.projectId, leaseToken: token },
          data: { bookingState: "pending", leaseUntil: null, leaseToken: null },
        });
      });
      throw error.cause;
    }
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
class BookingRefused extends Error {
  constructor(public override readonly cause: unknown) {
    super("The checked shipment was not sent to the carrier", { cause });
  }
}

async function beginBooking(
  run: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>,
  scope: Scope,
  row: BookingRecord,
  token: string,
  carrier: NonNullable<ReturnType<typeof shippingCarrier>>,
  checkWorkflow?: (tx: DbTx, row: BookingRecord, phase: "provider") => Promise<void>,
) {
  const prepared = await run(async (tx) => {
    const current = await shipmentRecord(tx, scope, row.id);
    if (current.leaseToken !== token || current.bookingState === "booked")
      return null;
    try {
      assertShipmentActive(current);
      await requireFinance(tx, scope);
      await requirePackagingNotReturned(tx, scope, current.id);
      await requireConfiguredCarrierMode(tx, scope, current, true);
      if (checkWorkflow) await checkWorkflow(tx, current, "provider");
      const assessment = await assertShipmentHandoff(tx, scope, current);
      if (
        assessment.articleLogistics.articles.some(
          ({ shippingClassId, separatelyShipped }) =>
            shippingClassId || separatelyShipped,
        )
      ) {
        await audit(
          tx,
          scope,
          "logistics.shipment.article-logistics-checked",
          current.id,
          assessment.articleLogistics,
        );
      }
    } catch (error) {
      throw new BookingRefused(error);
    }
    const { transport: _privateTransport, ...parcel } =
      shipmentInput.shape.parcel.parse(current.parcel);
    // The durable intent already exists. Invoke the carrier while the scope
    // lock still orders this handoff against new rules. Settle the external
    // response separately so a database rollback never retries provider IO.
    return {
      response: carrier
        .book(current.providerReference, {
          service: current.service,
          parcel,
        })
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        ),
    };
  });
  if (!prepared) return null;
  const response = await prepared.response;
  if ("error" in response) throw response.error;
  return response.value;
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
  source: "manual" | "carrier" = "manual",
) {
  await requireModule(tx, s);
  const i = trackingInput.parse(raw),
    row = await shipment(tx, s, id),
    occurredAt = new Date(i.occurredAt);
  if (
    row.bookingState !== "booked" &&
    row.bookingState !== SUPPLIER_DISPATCHED &&
    row.bookingState !== managedDispatched
  )
    conflict("SHIPMENT_NOT_BOOKED");
  if (row.bookingState === SUPPLIER_DISPATCHED && i.state === "label_created")
    conflict("SUPPLIER_TRACKING_STATE_INVALID");
  if (
    row.bookingState === managedDispatched &&
    (i.state === "label_created" || !row.trackingNumber)
  )
    conflict("SHIPMENT_MANUAL_TRACKING_INVALID");
  return appendTrackingEvent(tx, s, row, i, occurredAt, source);
}

/** Record the real handoff in the same native timeline as existing carrier facts. */
export async function appendTrackingEvent(
  tx: DbTx,
  s: Scope,
  row: BookingRecord,
  i: Pick<z.infer<typeof trackingInput>, "state" | "externalKey">,
  occurredAt: Date,
  source: "manual" | "carrier" = "manual",
) {
  assertShipmentActive(row);
  if (occurredAt.getTime() > Date.now() + 300000)
    conflict("TRACKING_TIME_INVALID");
  const { id } = row;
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
      transportVerified: source === "carrier" && rank[i.state]! >= rank.in_transit!,
    },
  });
  if (advance) {
    await tx.financeShipment.update({
      where: { id },
      data: {
        status: i.state,
        lastEventAt: occurredAt,
        workflowVersion: { increment: 1 },
      },
    });
    await audit(tx, s, "shipping.tracking_advanced", id, { state: i.state });
    if (source === "carrier" && rank[i.state]! >= rank.in_transit! && rank[row.status]! < rank.in_transit!) {
      await publishParcelWorkflowEvent(tx, s, "shipment_confirmed", row);
    }
  }
  return event;
}
export async function syncTracking(s: Scope, id: string) {
  const row = await scoped(s.workspaceId, s.projectId, async (tx) => {
    await requireFinance(tx, s);
    const current = await shipment(tx, s, id);
    assertCarrierShipment(current);
    await requireConfiguredCarrierMode(tx, s, current);
    return current;
  });
  const carrier = shippingCarrier(row.carrier);
  if (!carrier) throw new DomainError("CARRIER_NOT_CONFIGURED", 503);
  if (!row.bookingId) conflict("SHIPMENT_NOT_BOOKED");
  const events = await carrier.track(row.bookingId!);
  if (events.length > 500) conflict("CARRIER_RESPONSE_INVALID");
  return scoped(s.workspaceId, s.projectId, async (tx) => {
    await requireFinance(tx, s);
    const current = await shipment(tx, s, id);
    assertCarrierShipment(current);
    await requireConfiguredCarrierMode(tx, s, current);
    if (
      current.bookingState !== "booked" ||
      current.bookingId !== row.bookingId ||
      current.carrier !== row.carrier ||
      current.providerReference !== row.providerReference
    )
      conflict("SHIPMENT_NOT_BOOKED");
    for (const event of events) await recordTracking(tx, s, id, event, "carrier");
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
  const { returnTransport, ...request } = i;
  const returned = await insertReturnShipment(
    tx,
    s,
    origin,
    i.externalKey,
    returnTransport,
    shipmentPositions.parse(origin.lines),
  );
  const result = await tx.financeReturnCase.create({
    data: {
      ...ids(s),
      ...request,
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
export async function insertReturnShipment(
  tx: DbTx,
  s: Scope,
  origin: BookingRecord,
  externalKey: string,
  returnTransport: z.output<typeof returnInput>["returnTransport"],
  lines: ShipmentInput["lines"],
  manual = false,
) {
  const { transport: _outboundContext, ...parcel } =
    managedParcel.parse(origin.parcel);
  const weightGrams = returnTransport?.weightGrams ?? parcel.weightGrams;
  if (weightGrams === null) throw new DomainError("SHIPPING_WEIGHT_REQUIRED", 409);
  const input = {
    externalKey: "return:" + externalKey,
    deliveryId: origin.deliveryId,
    carrier: returnTransport?.carrier ?? origin.carrier,
    service: returnTransport?.service ?? origin.service,
    lines,
    parcel: {
      ...parcel,
      sender: parcel.recipient,
      recipient: parcel.sender,
      weightGrams,
      ...(returnTransport
        ? {
            lengthMm: returnTransport.lengthMm,
            widthMm: returnTransport.widthMm,
            heightMm: returnTransport.heightMm,
            transport: {
              mode: returnTransport.mode,
              packaging: returnTransport.packaging,
              condition: returnTransport.condition,
            },
          }
        : {}),
    },
  };
  return insertShipment(
    tx,
    s,
    input,
    origin.id,
    manual
      ? {
          bookingState: managedPending,
          creationKey: hash({ input, originShipmentId: origin.id, manual }),
        }
      : undefined,
  );
}
export async function shippingOverview(tx: DbTx, s: Scope, shipmentId?: string) {
  await requireModule(tx, s);
  const where = { projectId: s.projectId };
  const [latest, returns, sales] = await Promise.all([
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
  const olderShipment = shipmentId && !latest.some(({ id }) => id === shipmentId)
    ? await tx.financeShipment.findFirst({
        where: { ...where, workspaceId: s.workspaceId, id: shipmentId },
      })
    : null;
  const shipments = olderShipment ? [olderShipment, ...latest.slice(0, 199)] : latest;
  const bindings = shipments.length
    ? await tx.logisticsShipmentMethod.findMany({
        where: {
          workspaceId: s.workspaceId,
          ...where,
          shipmentId: { in: shipments.map(({ id }) => id) },
        },
        select: { shipmentId: true, snapshot: true },
      })
    : [];
  const configured = new Map(
    bindings.map(({ shipmentId, snapshot }) => [shipmentId, snapshot]),
  );
  return {
    carriers: availableCarriers(),
    shipments: shipments.map((row) => {
      const hasMethod = configured.has(row.id);
      const method = shippingMethodSnapshot.safeParse(configured.get(row.id));
      const permitsFixtureLabel =
        !hasMethod || (method.success &&
          method.data.environment === "test" &&
          method.data.labelFormat === "pdf" &&
          method.data.capabilities.pdfLabel &&
          method.data.carrierCode?.toLowerCase() === row.carrier);
      return {
        ...shipmentViewForOperator(s, row),
        hasMethod,
        actualCost: visibleActualShippingCost(s, row),
        carrierReady:
          row.bookingState !== SUPPLIER_DISPATCHED &&
          !manualShipment(row.bookingState) &&
          permitsFixtureLabel &&
          !!shippingCarrier(row.carrier),
      };
    }),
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
  assertShipmentActive(current);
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
export async function reconcileShipment(
  s: Scope,
  id: string,
  workflow?: {
    validate: (tx: DbTx, row: BookingRecord) => Promise<void>;
  },
) {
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
        assertShipmentActive(row);
        if (workflow) await workflow.validate(tx, row);
        if (row.bookingState === "booked") return { row, token: null };
        if (!["booking", "uncertain"].includes(row.bookingState))
          throw new DomainError("RECONCILIATION_NOT_APPLICABLE", 409);
        if (row.leaseUntil && row.leaseUntil > new Date())
          throw new DomainError("RECONCILIATION_IN_PROGRESS", 409);
        await requireConfiguredCarrierMode(tx, s, row);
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
    if (lookup.status === "absent" && workflow) {
      // A definitive lookup reopens preparation. It never submits a booking.
      return run(async (tx) => {
        const current = await shipmentRecord(tx, s, id);
        assertShipmentActive(current);
        if (current.leaseToken !== token) return current;
        await audit(tx, s, "shipping.booking_confirmed_absent", id, {});
        return tx.financeShipment.update({
          where: { id },
          data: {
            bookingState: "pending",
            leaseToken: null,
            leaseUntil: null,
            workflowVersion: { increment: 1 },
          },
        });
      });
    }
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
