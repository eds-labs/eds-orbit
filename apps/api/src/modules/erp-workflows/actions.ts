import { packDeliveryForWave } from "../../platform/packtisch/assignments.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ShipmentWorkflowParcel } from "../../../../../packages/schemas/src/logistics-shipment-workflow.ts";
import { createManagedShipmentInput } from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import {
  LOGISTICS_WRITE,
  bookWorkflowShipment,
  managedShippingOptions,
  prepareManagedShipment,
  previewShipmentTariffs,
  readShipmentWorkflow,
  reconcileWorkflowBooking,
} from "../logistics/contract.ts";
import {
  bookDispatchDelivery,
  previewDispatchDelivery,
  readDispatchDeliveryAssistant,
} from "../sales/delivery-assistant.ts";
import { readSalesDocumentOutput } from "../sales/document-output.ts";
import { requireModule as requireSales } from "../sales/gate.ts";
import { orderReviewEnabled } from "../sales/order-review-access.ts";
import {
  readOrderReview,
  submitOrderReview,
} from "../sales/order-review-processing.ts";
import { WRITE as SALES_WRITE } from "../sales/permissions.ts";
import { coversShippableLines } from "./handover-coverage.ts";
import {
  currentConfirmation,
  workflowMail,
  workflowPrint,
} from "./output/actions.ts";
import { runInvoiceAction } from "./invoice-actions.ts";

export type {
  ErpWorkflowActionInput,
  ErpWorkflowActionResult,
  ErpWorkflowExternalInstruction,
  ErpWorkflowRefs,
} from "./action-contract.ts";
import {
  succeeded,
  tenant,
  waiting,
  type ErpWorkflowActionInput,
  type ErpWorkflowActionResult,
  type ErpWorkflowExternalInstruction,
  type ErpWorkflowRefs,
} from "./action-contract.ts";

async function orderState(tx: DbTx, scope: Scope, id: string) {
  return tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id },
    select: { id: true, version: true, status: true },
  });
}

async function reviewOrder(
  tx: DbTx,
  scope: Scope,
  input: ErpWorkflowActionInput,
  simulate: boolean,
) {
  let { reviewId, orderId } = input.refs;
  if (!orderReviewEnabled())
    return waiting("ERP_WORKFLOW_ORDER_REVIEW_UNAVAILABLE");
  const existingId =
    reviewId ??
    (orderId
      ? (
          await tx.salesOrderReview.findFirst({
            where: { ...tenant(scope), orderId },
            select: { id: true },
          })
        )?.id
      : undefined);
  if (existingId) {
    const review = await readOrderReview(tx, scope, existingId);
    if (orderId && review.orderId !== orderId)
      return waiting("ERP_WORKFLOW_SUBJECT_CHANGED");
    orderId = review.orderId ?? undefined;
    reviewId = review.id;
    if (!orderId)
      return waiting("ERP_WORKFLOW_ORDER_MAPPING_REQUIRED", {
        refs: { reviewId },
      });
  }
  if (!orderId) return waiting("ERP_WORKFLOW_ORDER_REQUIRED");
  const order = await orderState(tx, scope, orderId);
  if (!order) return waiting("ERP_WORKFLOW_ORDER_REQUIRED");
  const refs = { orderId, reviewId, orderVersion: order.version };
  if (
    order.status === "open" ||
    order.status === "delivered" ||
    order.status === "closed"
  ) {
    return succeeded(refs, { status: order.status });
  }
  if (order.status !== "draft")
    return waiting("ERP_WORKFLOW_ORDER_NOT_RELEASABLE", { refs });
  if (
    input.refs.orderVersion !== undefined &&
    order.version !== input.refs.orderVersion
  ) {
    return waiting("ERP_WORKFLOW_ORDER_CHANGED", {
      refs: { orderId, reviewId },
    });
  }
  if (simulate) return waiting("ERP_WORKFLOW_NATIVE_ORDER_REVIEW", { refs });
  const review = await submitOrderReview(tx, scope, {
    orderId,
    expectedVersion: order.version,
  });
  return waiting("ERP_WORKFLOW_NATIVE_ORDER_REVIEW", {
    refs: { ...refs, reviewId: review.id },
    result: { status: review.status },
  });
}

async function readDelivery(tx: DbTx, scope: Scope, refs: ErpWorkflowRefs) {
  if (!refs.deliveryId) return null;
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...tenant(scope), id: refs.deliveryId },
    select: { id: true, orderId: true, externalKey: true },
  });
  if (!delivery || (refs.orderId && delivery.orderId !== refs.orderId))
    return null;
  return delivery;
}

async function bookDelivery(
  tx: DbTx,
  scope: Scope,
  input: ErpWorkflowActionInput,
  simulate: boolean,
) {
  const { orderId, deliveryId, orderVersion, deliveryCount } = input.refs;
  if (!orderId) return waiting("ERP_WORKFLOW_ORDER_REQUIRED");
  const order = await orderState(tx, scope, orderId);
  if (!order) return waiting("ERP_WORKFLOW_ORDER_REQUIRED");
  const packDeliveryId = deliveryId ?? await packDeliveryForWave(
    tx, scope, orderId, orderVersion, deliveryCount,
  );
  const prior = packDeliveryId
    ? await readDelivery(tx, scope, { ...input.refs, deliveryId: packDeliveryId })
    : await tx.financeDelivery.findFirst({
        where: {
          ...tenant(scope),
          orderId,
          externalKey: `DLV-${input.effectKey.toUpperCase()}`,
        },
        select: { id: true, externalKey: true },
      });
  if (prior)
    return succeeded(
      { orderVersion: order.version, deliveryId: prior.id },
      { reference: prior.externalKey },
    );
  if (
    deliveryId ||
    (orderVersion !== undefined && order.version !== orderVersion)
  ) {
    return waiting("ERP_WORKFLOW_ORDER_CHANGED");
  }
  if (deliveryCount !== undefined) {
    const count = await tx.financeDelivery.count({
      where: { ...tenant(scope), orderId },
    });
    if (count !== deliveryCount)
      return waiting("ERP_WORKFLOW_DELIVERY_WAVE_CHANGED");
  }
  const automatic = input.trigger !== "manual" && input.trigger !== "batch";
  if (automatic && !input.allowAutomaticBooking)
    return waiting("ERP_WORKFLOW_AUTOMATIC_BOOKING_DISABLED");
  const assistant = await readDispatchDeliveryAssistant(tx, scope, orderId).catch((error: unknown) => {
    if (automatic && error instanceof DomainError && [
      "NO_RESERVATIONS", "RESERVATION_UNAVAILABLE", "PARTIAL_DELIVERY_DISABLED", "PAYMENT_REQUIRED", "PAYMENT_REVISION_CHANGED",
    ].includes(error.code)) return null;
    throw error;
  });
  if (!assistant) return waiting("ERP_WORKFLOW_SHIPPING_PREREQUISITES");
  if (automatic && !assistant.activePick)
    return waiting("ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED");
  const lines = assistant.lines
    .filter(({ recommended }) => compareSalesQuantities(recommended, 0) > 0)
    .map(({ lineId, recommended }) => ({ lineId, quantity: recommended }));
  const selection = {
    deliveredOn: assistant.deliveredOn,
    dispatchToken: assistant.dispatchToken,
    lines,
  };
  const preview = await previewDispatchDelivery(tx, scope, orderId, selection);
  if (simulate)
    return succeeded(undefined, {
      lineCount: lines.length,
      confirmedPick: assistant.activePick,
    });
  const delivery = await bookDispatchDelivery(tx, scope, orderId, {
    ...selection,
    externalKey: input.effectKey,
    approvalHash: preview.approvalHash,
    confirmed: true,
  });
  const bookedOrder = await orderState(tx, scope, orderId);
  return succeeded(
    { orderVersion: bookedOrder?.version, deliveryId: delivery.id },
    { reference: delivery.reference },
  );
}

async function printDelivery(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  operationKey: string,
) {
  const { sha256 } = await readSalesDocumentOutput(
    tx,
    scope,
    "delivery",
    deliveryId,
  );
  return waiting("ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE", {
    result: {
      operationKey,
      documentUrl: `/api/projects/${scope.projectId}/finance/sales/output/delivery/${deliveryId}/pdf?sha256=${sha256}`,
    },
  });
}

function parcelReference(parcels: ShipmentWorkflowParcel[]) {
  return { parcelIds: parcels.map(({ id }) => id) };
}

async function shipmentAction(
  tx: DbTx,
  actor: Scope,
  deliveryId: string,
  input: ErpWorkflowActionInput,
  simulate: boolean,
): Promise<ErpWorkflowActionResult> {
  const logistics = moduleScope(actor, "logistics");
  const workflow = await readShipmentWorkflow(tx, logistics, deliveryId);
  const active = workflow.items.filter(
    ({ cancellationState }) => cancellationState === "active",
  );
  if (
    workflow.items.some(
      ({ cancellationState }) => cancellationState === "void_pending",
    )
  ) {
    return {
      state: "reconcile",
      code: "ERP_WORKFLOW_SHIPMENT_CANCELLATION_UNCERTAIN",
    };
  }
  if (input.action === "prepare_shipment") {
    if (coversShippableLines(workflow.parcelLines, active)) {
      return succeeded(parcelReference(active));
    }
    const preset = input.config?.parcel;
    if (
      active.length ||
      !preset ||
      !workflow.defaults.recipient ||
      !workflow.defaults.methodId
    ) {
      return waiting("ERP_WORKFLOW_PARCEL_INPUT_REQUIRED", {
        refs: parcelReference(active),
      });
    }
    authorize(logistics, LOGISTICS_WRITE);
    const methods = await managedShippingOptions(tx, logistics);
    const method = methods.items.find(
      ({ methodId }) => methodId === workflow.defaults.methodId,
    );
    const payload = createManagedShipmentInput.safeParse({
      externalKey: `erp-workflow:${input.effectKey}`,
      deliveryId,
      methodId: method?.methodId,
      methodVersion: method?.methodVersion,
      parcel: { ...preset, recipient: workflow.defaults.recipient },
      lines: workflow.parcelLines
        .filter(({ remainingQuantity }) => remainingQuantity > 0)
        .map(({ lineId, remainingQuantity }) => ({
          lineId,
          quantity: remainingQuantity,
        })),
    });
    if (!payload.success || !method)
      return waiting("ERP_WORKFLOW_PARCEL_INPUT_REQUIRED");
    if (simulate) {
      const { options } = await previewShipmentTariffs(
        tx,
        logistics,
        payload.data,
      );
      if (
        !options.some(
          ({ method: candidate, decision }) =>
            candidate.methodId === method.methodId &&
            decision.eligibility === "eligible",
        )
      ) {
        return waiting("SHIPPING_TARIFF_NOT_ELIGIBLE");
      }
      return succeeded(undefined, { parcelCount: 1 });
    }
    const shipment = await prepareManagedShipment(tx, logistics, payload.data);
    return succeeded({ parcelIds: [shipment.shipmentId] });
  }
  if (!coversShippableLines(workflow.parcelLines, active)) {
    return waiting("ERP_WORKFLOW_PARCEL_INPUT_REQUIRED");
  }
  const parcels = active;
  const refs = parcelReference(parcels);
  if (input.action === "push_tracking") {
    if (parcels.some((parcel) => !parcel.trackingNumber)) {
      return waiting("ERP_WORKFLOW_TRACKING_REQUIRED", { refs });
    }
    return waiting("ERP_WORKFLOW_CONNECT_UNAVAILABLE", {
      refs,
      result: {
        operationKey: input.effectKey,
        deliveryId,
        parcelIds: parcels.map(({ id }) => id),
      },
    });
  }
  const labelParcels = parcels.filter(
    ({ method }) => method?.type !== "pickup",
  );
  if (!labelParcels.length)
    return succeeded(refs, { parcelCount: 0, labelRequired: false });
  const unresolved = labelParcels.find(({ bookingState }) =>
    ["booking", "uncertain"].includes(bookingState),
  );
  const booking = unresolved ?? labelParcels.find(({ canBook }) => canBook);
  const missingLabel = labelParcels.some(({ labelFileId }) => !labelFileId);
  if (input.action === "acquire_label") {
    if (!missingLabel)
      return succeeded(refs, { parcelCount: labelParcels.length });
    if (booking) {
      if (simulate)
        return waiting("ERP_WORKFLOW_CARRIER_LABEL_REQUIRED", { refs });
      return {
        state: "external",
        refs,
        external: {
          kind: "carrier_label",
          parcelId: booking.id,
          expectedVersion: booking.version,
          reconcile: !!unresolved,
        },
      };
    }
    return waiting("ERP_WORKFLOW_MANUAL_LABEL_REQUIRED", { refs });
  }
  if (missingLabel)
    return waiting("ERP_WORKFLOW_MANUAL_LABEL_REQUIRED", { refs });
  if (input.config?.print) {
    const outcome = await workflowPrint(
      tx,
      moduleScope(actor, "sales"),
      input,
      simulate,
      labelParcels.map(({ id, labelFileId }) => ({
        kind: "label",
        sourceId: id,
        expectedLabelId: labelFileId ?? undefined,
      })),
    );
    return { ...outcome, refs };
  }
  const labelUrls = labelParcels.map(
    ({ id, labelFileId }) =>
      `/api/projects/${actor.projectId}/finance/shipping/${id}/label?labelFileId=${labelFileId}`,
  );
  return waiting("ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE", {
    refs,
    result: { operationKey: input.effectKey, labelUrls },
  });
}

export async function executeErpWorkflowExternalAction(
  scope: Scope,
  instruction: ErpWorkflowExternalInstruction,
  guard: (tx: DbTx) => Promise<void>,
) {
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("ERP_WORKFLOW_ACTOR_UNAVAILABLE", 403);
  const logistics = moduleScope(actor, "logistics");
  if (instruction.reconcile) {
    const parcel = await reconcileWorkflowBooking(
      logistics,
      instruction.parcelId,
    );
    // In particular, a provider reporting no booking is not authority to
    // immediately create a new shipment. A subsequent operator retry can do so.
    return { resolved: !!parcel.labelFileId };
  }
  const parcel = await bookWorkflowShipment(
    logistics,
    instruction.parcelId,
    instruction.expectedVersion,
    guard,
  );
  return { resolved: !!parcel.labelFileId };
}

export async function executeErpWorkflowAction(
  tx: DbTx,
  actor: Scope,
  input: ErpWorkflowActionInput,
): Promise<ErpWorkflowActionResult> {
  return execute(tx, actor, input, false);
}

export async function simulateErpWorkflowAction(
  tx: DbTx,
  actor: Scope,
  input: ErpWorkflowActionInput,
): Promise<ErpWorkflowActionResult> {
  return execute(tx, actor, { ...input, approval: undefined }, true);
}

async function execute(
  tx: DbTx,
  actor: Scope,
  input: ErpWorkflowActionInput,
  simulate: boolean,
) {
  const scope = moduleScope(actor, "sales");
  authorize(scope, SALES_WRITE);
  await requireSales(tx, scope);
  switch (input.action) {
    case "review_order":
      return reviewOrder(tx, scope, input, simulate);
    case "book_delivery":
      return bookDelivery(tx, scope, input, simulate);
    case "print_pick_list":
      if (!input.refs.orderId) return waiting("ERP_WORKFLOW_ORDER_REQUIRED");
      return workflowPrint(tx, scope, input, simulate, [
        { kind: "pick_list", sourceId: input.refs.orderId },
      ]);
    case "print_confirmation":
    case "email_confirmation": {
      const confirmation = await currentConfirmation(
        tx,
        scope,
        input.refs.orderId,
      );
      if (!confirmation) return waiting("ERP_OUTPUT_CONFIRMATION_REQUIRED");
      return input.action === "print_confirmation"
        ? workflowPrint(tx, scope, input, simulate, [
            { kind: "confirmation", sourceId: confirmation.id },
          ])
        : workflowMail(
            tx,
            scope,
            input,
            simulate,
            "confirmation",
            confirmation.id,
            { orderId: input.refs.orderId },
          );
    }
  }
  const delivery = await readDelivery(tx, scope, input.refs);
  if (!delivery) return waiting("ERP_WORKFLOW_DELIVERY_REQUIRED");
  switch (input.action) {
    case "print_delivery":
      if (input.config?.print)
        return workflowPrint(tx, scope, input, simulate, [
          { kind: "delivery", sourceId: delivery.id },
        ]);
      return printDelivery(tx, scope, delivery.id, input.effectKey);
    case "prepare_shipment":
    case "acquire_label":
    case "print_label":
    case "push_tracking":
      return shipmentAction(tx, actor, delivery.id, input, simulate);
    case "email_delivery":
      return workflowMail(tx, scope, input, simulate, "delivery", delivery.id, {
        deliveryId: delivery.id,
        orderId: delivery.orderId,
      });
    case "print_invoice":
    case "draft_invoice":
    case "issue_invoice":
    case "email_invoice":
      return runInvoiceAction(tx, actor, delivery, input, simulate);
  }
}
