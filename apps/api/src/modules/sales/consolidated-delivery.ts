import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  consolidatedDeliveryBookingInput,
  consolidatedDeliveryBookingView,
  consolidatedDeliveryOverviewInput,
  consolidatedDeliveryPreviewInput,
  type ConsolidatedDeliveryBooking,
  type ConsolidatedDeliveryOverview,
  type ConsolidatedDeliveryPreview,
  type ConsolidatedDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-consolidated-delivery.ts";
import { salesOrderDraftAddress } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  requireProductOperationAllowed,
  reservationReceiptKeys,
} from "../inventory/contract.ts";
import {
  completeDeliveryOrder,
  deliveryAssessmentState,
  normalizeDeliveryPreview,
  prepareDeliveryPlan,
  readDeliveryAssistant,
} from "./delivery-assistant.ts";
import {
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { assertDocumentShippingDestination } from "./document-addresses.ts";
import { physicalLine } from "./set-fulfilment.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { requireModule } from "./gate.ts";
import { assertOrderAdvanceDelivery } from "./order-advances.ts";
import {
  readOrderSource,
  regulatoryItems,
  saleDestination,
} from "./operations-context.ts";
import {
  applyDeliveredPositions,
  assertDeliveryDispatch,
  bookOrderReservations,
  offerSnapshot,
  orderView,
  planReservedDeliveryPositions,
} from "./service.ts";

type Order = Awaited<ReturnType<typeof orderView>>;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

const sourceAddress = z.object({ address: salesOrderDraftAddress.optional() });
const unavailableCodes = new Set([
  "NOT_FOUND",
  "SALES_ORDER_DRAFT_NOT_RELEASED",
  "ORDER_DIRECT_FULFILLMENT",
  "DELIVERY_ORDER_CLOSED",
  "CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED",
  "CUSTOMER_SHIPPING_DESTINATION_MISMATCH",
]);

async function compatibility(tx: DbTx, s: Scope, order: Order) {
  const source = await readOrderSource(tx, s, order.id, order.orderRevision);
  const snapshot = offerSnapshot.parse(source.snapshot);
  const shipping = snapshot.documentAddresses?.shipping;
  const manual = sourceAddress.safeParse(source.snapshot).data?.address;
  const destination = saleDestination.safeParse(
    order.destination ?? {
      kind: "delivery",
      country:
        shipping?.countryCode ??
        manual?.countryCode ??
        snapshot.recipient.country,
    },
  );
  if (!destination.success)
    throw new DomainError("CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED", 409);
  assertDocumentShippingDestination(shipping, destination.data);
  const shipsPhysicalGoods =
    destination.data.kind === "delivery" &&
    order.lines.some(
      (line) =>
        physicalLine(line) && compareSalesQuantities(line.outstanding, 0) > 0,
    );
  // A raw legacy address must disclose a postal locality as well as a street.
  // Shipping validates the parcel against the full frozen string.
  const completeLegacyAddress =
    /[\r\n,;]\s*[\p{Letter}\p{Number} -]*\p{Number}[\p{Letter}\p{Number} -]*\s+\p{Letter}/u.test(
      snapshot.recipient.address,
    );
  if (shipsPhysicalGoods && !shipping && !manual && !completeLegacyAddress)
    throw new DomainError("CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED", 409);
  if (
    destination.data.kind === "delivery" &&
    manual &&
    !shipping &&
    manual.countryCode !== destination.data.country
  )
    throw new DomainError("CUSTOMER_SHIPPING_DESTINATION_MISMATCH", 409);

  const confirmation = await tx.salesOrderConfirmation.findFirst({
    where: {
      ...tenant(s),
      orderId: order.id,
      orderRevision: source.orderRevision,
    },
    select: { issuerReleaseId: true },
  });
  const criteria = {
    customer: source.companyId,
    recipient: snapshot.recipient,
    address: {
      target: shipping ?? manual ?? snapshot.recipient.address,
      billing: snapshot.documentAddresses?.billing ?? null,
    },
    destination: destination.data,
    issuer: confirmation?.issuerReleaseId ?? null,
    currency: snapshot.currency,
    taxProfile: {
      businessType: snapshot.businessType,
      rates: [
        ...new Set(order.lines.map(({ taxBasisPoints }) => taxBasisPoints)),
      ].sort((a, b) => a - b),
    },
    accountingProfile: order.noChargeReplacement
      ? { kind: "noChargeReplacement" }
      : [...new Set(order.lines.map(({ categoryId }) => categoryId ?? ""))].sort(),
    paymentConditions: snapshot.paymentConditions ?? null,
    deliveryTerms: source.deliveryDetails,
  };
  return { criteria, source, snapshot, destination: destination.data };
}

type Criteria = Awaited<ReturnType<typeof compatibility>>["criteria"];
type Group = {
  id: string;
  orderIds: string[];
  criteria: Criteria;
  free: Map<string, number>;
};

function differences(left: Criteria, right: Criteria) {
  return (Object.keys(left) as (keyof Criteria)[]).filter(
    (field) => hash(left[field]) !== hash(right[field]),
  );
}

export async function readConsolidatedDelivery(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<ConsolidatedDeliveryOverview> {
  const { orderIds } = consolidatedDeliveryOverviewInput.parse(raw);
  const groups = new Map<string, Group>();
  const orders: ConsolidatedDeliveryOverview["orders"] = [];
  for (const orderId of orderIds) {
    let orderReference: string | undefined;
    try {
      const order = await orderView(tx, s, orderId);
      orderReference = order.externalKey;
      const { criteria, destination } = await compatibility(tx, s, order);
      const id = hash(criteria);
      const group: Group = groups.get(id) ?? {
        id,
        criteria,
        orderIds: [],
        free: new Map(),
      };
      const assistant = await readDeliveryAssistant(tx, s, orderId, group.free);
      group.orderIds.push(orderId);
      groups.set(id, group);
      orders.push({
        orderId,
        orderReference,
        assistant: { ...assistant, destination },
      });
    } catch (error) {
      if (!(error instanceof DomainError) || !unavailableCodes.has(error.code))
        throw error;
      orders.push({
        orderId,
        ...(orderReference && { orderReference }),
        unavailableCode: error.code,
      });
    }
  }
  const eligible = [...groups.values()];
  return {
    orders,
    groups: eligible.map(({ id, orderIds, criteria }) => ({
      id,
      orderIds,
      reasons: [
        ...new Set(
          eligible.flatMap((other) =>
            other.id === id ? [] : differences(criteria, other.criteria),
          ),
        ),
      ],
    })),
  };
}

function normalized(input: ConsolidatedDeliveryPreviewInput) {
  return {
    deliveredOn: input.deliveredOn,
    ...(input.transport && { transport: input.transport }),
    sources: input.sources
      .map(({ orderId, lines }) => ({
        orderId,
        lines: normalizeDeliveryPreview({
          deliveredOn: input.deliveredOn,
          lines,
        }).lines,
      }))
      .sort((a, b) => a.orderId.localeCompare(b.orderId)),
  };
}

type Plan = Awaited<ReturnType<typeof prepareDeliveryPlan>>;

function requireCombinedAvailability(plans: readonly Plan[]) {
  const free = new Map(plans.flatMap((plan) => [...plan.free]));
  for (const { reservations } of plans) {
    for (const { components } of reservations) {
      for (const { itemId, quantity } of components) {
        const remaining = (free.get(itemId) ?? 0) - quantity;
        if (remaining < 0)
          throw new DomainError("DELIVERY_STOCK_UNAVAILABLE", 409);
        free.set(itemId, remaining);
      }
    }
  }
}

async function prepare(
  tx: DbTx,
  s: Scope,
  input: ConsolidatedDeliveryPreviewInput,
) {
  const project = await tx.project.findUnique({
    where: { id: s.projectId },
    select: { timezone: true },
  });
  const inProjectDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: project?.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const orders = [];
  for (const selection of input.sources) {
    const order = await orderView(tx, s, selection.orderId);
    if (
      input.deliveredOn <
      inProjectDay.format(order.releasedAt ?? order.createdAt)
    )
      throw new DomainError("CONSOLIDATED_DELIVERY_DATE_INVALID", 409);
    orders.push({
      order,
      selection,
      context: await compatibility(tx, s, order),
    });
  }
  const anchor = orders[0]!;
  const criteriaHash = hash(anchor.context.criteria);
  if (orders.some(({ context }) => hash(context.criteria) !== criteriaHash))
    throw new DomainError("CONSOLIDATED_DELIVERY_INCOMPATIBLE", 409);
  const { destination } = anchor.context;
  const plans = [];
  for (const { order, selection, context } of orders) {
    const plan = await prepareDeliveryPlan(
      tx,
      s,
      order.id,
      {
        deliveredOn: input.deliveredOn,
        destination,
        transport: input.transport,
        lines: selection.lines,
      },
      { assessDispatch: false },
    );
    const units = new Map(
      plan.preview.lines.map(({ lineId, unit }) => [lineId, unit]),
    );
    for (const { line } of plan.selected) {
      const position =
        context.source.lineIds?.indexOf(line.id) ?? line.position;
      const frozen = context.snapshot.lines[position];
      const unit = units.get(line.id) ?? frozen?.unitCode ?? frozen?.unit;
      if (!unit)
        throw new DomainError("CONSOLIDATED_DELIVERY_UNIT_REQUIRED", 409);
      units.set(line.id, unit);
    }
    plans.push({
      ...plan,
      preview: {
        ...plan.preview,
        lines: plan.preview.lines.map((line) => ({
          ...line,
          unit: units.get(line.lineId)!,
        })),
      },
    });
  }
  requireCombinedAvailability(plans);

  const items = await regulatoryItems(
    tx,
    s,
    plans.flatMap(({ selected }) => selected),
  );
  const assessments = [];
  if (items.length) {
    const assessment = await assessProductOperation(tx, s, {
      action: "dispatch",
      items,
      destinationCountry: destination.country,
      reference: { kind: "order", id: anchor.order.id },
      shipment: input.transport ?? null,
    });
    requireProductOperationAllowed(assessment);
    assessments.push(assessment);
  }
  const approvalHash = hash({
    scope: tenant(s),
    actorId: s.userId,
    input,
    criteriaHash,
    plans: plans.map(({ preview, order }) => ({
      orderId: order.id,
      approvalHash: preview.approvalHash,
      units: preview.lines.map(({ lineId, unit }) => ({ lineId, unit })),
    })),
    assessments: deliveryAssessmentState(assessments),
  });
  return { plans, destination, approvalHash };
}

export async function previewConsolidatedDelivery(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<ConsolidatedDeliveryPreview> {
  const input = normalized(consolidatedDeliveryPreviewInput.parse(raw));
  const { plans, destination, approvalHash } = await prepare(tx, s, input);
  return {
    deliveredOn: input.deliveredOn,
    destination,
    approvalHash,
    orders: plans.map(({ preview }) => preview),
  };
}

async function bookingView(
  tx: DbTx,
  s: Scope,
  delivery: {
    id: string;
    externalKey: string;
    deliveredOn: Date;
    lines: unknown;
  },
): Promise<ConsolidatedDeliveryBooking> {
  const groups = await readDeliverySourceGroups(tx, s, [delivery]);
  const sources = groups
    .get(delivery.id)
    ?.sort((a, b) => a.orderId.localeCompare(b.orderId));
  const positions = recordedDeliveryPositions.parse(delivery.lines);
  return consolidatedDeliveryBookingView.parse({
    id: delivery.id,
    reference: delivery.externalKey,
    deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
    orders: sources?.map(({ orderId, orderReference, orderRevision }) => ({
      orderId,
      reference: orderReference,
      revision: orderRevision ?? undefined,
      lines: positions
        .filter((line) => line.orderId === orderId)
        .map(({ lineId, quantity, unit }) => ({ lineId, quantity, unit })),
    })),
  });
}

export async function bookConsolidatedDelivery(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<ConsolidatedDeliveryBooking> {
  await requireModule(tx, s);
  const { externalKey, approvalHash, confirmed, ...fields } =
    consolidatedDeliveryBookingInput.parse(raw);
  const input = normalized(fields);
  const reference = `DLV-${externalKey.toUpperCase()}`;
  const requestHash = hash({
    operation: "consolidated-delivery",
    scope: tenant(s),
    actorId: s.userId,
    input,
    externalKey,
    approvalHash,
    confirmed,
  });
  const replay = await tx.financeDelivery.findFirst({
    where: { ...tenant(s), externalKey: reference },
  });
  if (replay) {
    if (replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return bookingView(tx, s, replay);
  }
  const {
    plans,
    destination,
    approvalHash: currentHash,
  } = await prepare(tx, s, input);
  if (currentHash !== approvalHash)
    throw new DomainError("DELIVERY_PREVIEW_CHANGED", 409);
  if (plans.some(({ order }) => order.version >= 2_147_483_647))
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);

  for (const { order, selected } of plans)
    await assertOrderAdvanceDelivery(
      tx,
      s,
      order,
      destination,
      selected.every(({ line }) => physicalLine(line)),
    );

  const prefix = reservationReceiptKeys(externalKey).prefix + "consolidated:";
  for (const { order, reservations } of plans)
    await bookOrderReservations(
      tx,
      s,
      { id: order.id, destination },
      reservations,
      {
        prefix,
        requestHash,
      },
    );

  const deliveryId = randomUUID();
  const reserved = [];
  for (const { order, preview } of plans)
    reserved.push(
      await planReservedDeliveryPositions(tx, s, order.id, {
        destination,
        lines: preview.lines.map(({ lineId, quantity }) => ({
          lineId,
          quantity,
        })),
      }),
    );
  await assertDeliveryDispatch(
    tx,
    s,
    reserved.flatMap(({ selected }) => selected),
    deliveryId,
    destination,
    input.transport,
  );
  for (const { order, selected } of reserved)
    await applyDeliveredPositions(tx, s, order.id, selected, {
      externalKey: reference,
      requestHash,
    });
  for (const { order, preview } of plans)
    await completeDeliveryOrder(tx, s, order, preview.lines);

  const { order: anchor, preview: anchorPreview } = plans[0]!;
  const row = await tx.financeDelivery.create({
    data: {
      ...tenant(s),
      id: deliveryId,
      ...(anchorPreview.shippingMethod && { shippingMethod: anchorPreview.shippingMethod }),
      orderId: anchor.id,
      orderRevision: anchor.orderRevision,
      externalKey: reference,
      requestHash,
      deliveredOn: new Date(input.deliveredOn),
      destination: json(destination),
      lines: json(
        reserved.flatMap(({ order, selected }, index) =>
          selected.map(({ line, quantity }) => ({
            lineId: line.id,
            quantity,
            orderId: order.id,
            orderRevision: order.orderRevision,
            unit: plans[index]?.preview.lines.find(({ lineId }) => lineId === line.id)?.unit ?? line.unitSnapshot?.unitCode ?? "C62",
          })),
        ),
      ),
    },
  });
  await tx.salesDeliverySource.createMany({
    data: plans.map(({ order }) => ({
      ...tenant(s),
      deliveryId,
      orderId: order.id,
      orderRevision: order.orderRevision,
      orderReference: order.externalKey,
    })),
  });
  await audit(tx, s, "sales.delivered", row.id, {
    orderId: anchor.id,
    orderIds: plans.map(({ order }) => order.id),
  });
  await publishErpWorkflowEvent(tx, s, "delivery_booked", "sales.delivery", row.id, {
    orderId: anchor.id, deliveryId: row.id,
  });
  return bookingView(tx, s, row);
}
