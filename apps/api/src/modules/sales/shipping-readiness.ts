import { commerceShipmentEnabled, readShipmentOrderChannel } from "../commerce/contract.ts";
import { ZodError } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesPickListPreview } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import {
  salesShippingReadinessPickInput,
  salesShippingReadinessQueueQuery,
  type SalesShippingReadiness,
  type SalesShippingReadinessQueue,
  type SalesShippingReadinessReason,
} from "../../../../../packages/schemas/src/sales-shipping-readiness.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { assertSalesPickStockAccess } from "../inventory/contract.ts";
import { readSalesShipmentMethodReadiness } from "../logistics/contract.ts";
import { requireModule } from "./gate.ts";
import { assertOrderAdvanceDelivery } from "./order-advances.ts";
import { READ, WRITE } from "./permissions.ts";
import { activeOrderPickLock } from "./pick-lock.ts";
import {
  confirmPickWithShippingReadiness,
  previewShippingReadyPick,
} from "./pick-list.ts";
import { assertDeliveryShippingMethodTax, orderView } from "./service.ts";
import { physicalLine } from "./set-fulfilment.ts";
import { readShippingReadinessPolicy } from "./shipping-readiness-policy.ts";
import { MAX_STOCK_SALES_QUANTITY } from "./stock-availability.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const orderHeader = {
  id: true,
  externalKey: true,
  version: true,
  status: true,
  offerId: true,
  releaseVersion: true,
} as const;

type Order = Awaited<ReturnType<typeof orderView>>;
type OrderHeader = Pick<Order, keyof typeof orderHeader>;
type ReadinessHeader = Pick<
  SalesShippingReadiness,
  | "orderId"
  | "orderReference"
  | "orderVersion"
  | "orderRevision"
  | "partialDeliveryAllowed"
  | "policyVersion"
>;
type Evaluation = { view: SalesShippingReadiness; plan?: SalesPickListPreview };
type Reason = SalesShippingReadinessReason;
type PickSelection = { lineId: string; quantity: SalesQuantity }[];
const lineBlockers = new Set<Reason>([
  "TRANSPORT_CONTEXT_REQUIRED",
  "PRODUCT_RESTRICTED",
  "RESERVATION_UNAVAILABLE",
]);
const maxPartialProbes = 16;

const positive = (quantity: SalesQuantity) =>
  compareSalesQuantities(quantity, 0) > 0;
const minimum = (a: SalesQuantity, b: SalesQuantity) =>
  compareSalesQuantities(a, b) <= 0 ? a : b;

const recoverableCheck = (error: unknown) =>
  error instanceof ZodError ||
  (error instanceof DomainError && [403, 404, 409, 422].includes(error.status));

function paymentReason(error: unknown): Reason {
  if (!recoverableCheck(error)) throw error;
  if (error instanceof DomainError) {
    if (error.code === "SALES_ADVANCE_REVISION_CHANGED")
      return "PAYMENT_REVISION_CHANGED";
    if (error.code === "SALES_ADVANCE_HELD") return "PAYMENT_REQUIRED";
  }
  return "PAYMENT_CHECK_UNAVAILABLE";
}

function pickReason(error: unknown): Reason {
  if (!recoverableCheck(error)) throw error;
  if (error instanceof DomainError) {
    if (error.code === "TRANSPORT_CONTEXT_REQUIRED")
      return "TRANSPORT_CONTEXT_REQUIRED";
    if (error.code.startsWith("PRODUCT_OPERATION_"))
      return "PRODUCT_RESTRICTED";
    if (
      error.status === 403 ||
      error.code.startsWith("MODULE_") ||
      error.code === "INVENTORY_DISABLED" ||
      error.code === "ORGANIZATION_MODULE_DISABLED"
    )
      return "INVENTORY_UNAVAILABLE";
    if (
      error.code === "PICK_STOCK_UNAVAILABLE" ||
      error.code.startsWith("STOCK_TRACE_") ||
      error.code === "QUANTITY_NOT_RESERVED" ||
      error.code === "PICK_LINE_NOT_RESERVED"
    )
      return "RESERVATION_UNAVAILABLE";
  }
  return "SHIPMENT_REVIEW_REQUIRED";
}

async function shippingPickPlan(
  tx: DbTx,
  scope: Scope,
  order: Order,
  selection: PickSelection,
  partialDeliveryAllowed: boolean,
): Promise<{ plan?: SalesPickListPreview; reasons: Reason[] }> {
  async function check(lines: PickSelection) {
    try {
      return { plan: await previewShippingReadyPick(tx, scope, order, lines) };
    } catch (error) {
      return { reason: pickReason(error) };
    }
  }

  const full = await check(selection);
  if (full.plan) return { plan: full.plan, reasons: [] };
  if (
    selection.length < 2 ||
    !partialDeliveryAllowed ||
    !lineBlockers.has(full.reason)
  )
    return { reasons: [full.reason] };

  const probes: PickSelection[] = [];
  function split(lines: PickSelection) {
    const middle = Math.floor(lines.length / 2);
    probes.push(lines.slice(0, middle), lines.slice(middle));
  }

  // Isolate failing lines in groups to bound native previews for a large
  // order with a small number of unavailable lines.
  split(selection);
  const eligible: PickSelection = [];
  const reasons = new Set<Reason>();
  for (const [index, lines] of probes.entries()) {
    if (index >= maxPartialProbes)
      return { reasons: [full.reason, "SHIPMENT_REVIEW_REQUIRED"] };
    const subset = await check(lines);
    if (subset.plan) eligible.push(...lines);
    else if (!lineBlockers.has(subset.reason)) return { reasons: [subset.reason] };
    else if (lines.length === 1) reasons.add(subset.reason);
    else split(lines);
  }
  if (!eligible.length) return { reasons: [...reasons] };

  // Inventory validates shared physical stock across the selection, and
  // regulation may depend on the complete group. Use only a combined plan.
  const combined = await check(eligible);
  return combined.plan
    ? { plan: combined.plan, reasons: [...reasons] }
    : { reasons: [...new Set([...reasons, combined.reason])] };
}

/** Shared address and method checks for both draft assessment and warehouse delivery. */
export async function shippingHeaderPrerequisites(
  tx: DbTx,
  scope: Scope,
  order: Pick<Order, "documentAddresses" | "destination">,
  methodId: string | null | undefined,
) {
  const reasons: Reason[] = [];
  const address = order.documentAddresses?.shipping;
  if (
    !order.destination ||
    !address ||
    ![address.name, address.street, address.postalCode, address.city].every(
      (field) => field.trim(),
    )
  )
    reasons.push("SHIPPING_ADDRESS_REQUIRED");
  else if (address.countryCode !== order.destination.country)
    reasons.push("SHIPPING_ADDRESS_MISMATCH");

  const method = methodId
    ? await readSalesShipmentMethodReadiness(tx, scope, methodId)
    : null;
  if (!methodId) reasons.push("SHIPPING_METHOD_REQUIRED");
  else if (!method) reasons.push("SHIPPING_METHOD_UNAVAILABLE");
  return { method, reasons };
}

/** Recheck the warehouse shipping header for a selected or overridden method. */
export async function shippingPrerequisites(
  tx: DbTx,
  scope: Scope,
  order: Order,
  methodId: string | null | undefined,
) {
  const { method, reasons } = await shippingHeaderPrerequisites(tx, scope, order, methodId);
  const channel = commerceShipmentEnabled() && methodId
    ? await readShipmentOrderChannel(tx, scope, {
        orderIds: [order.id], orderRevision: order.orderRevision ?? null, methodId,
      })
    : null;
  if (channel?.status === "blocked") reasons.push("SHIPMENT_REVIEW_REQUIRED");

  if (methodId && method && order.destination) {
    try {
      await assertDeliveryShippingMethodTax(
        tx,
        scope,
        order,
        methodId,
        order.destination,
      );
    } catch (error) {
      if (!recoverableCheck(error)) throw error;
      reasons.push("SHIPPING_TAX_REVIEW_REQUIRED");
    }
  }

  try {
    await assertOrderAdvanceDelivery(tx, scope, order, order.destination, true);
  } catch (error) {
    reasons.push(paymentReason(error));
  }

  return { method, reasons, channelRevision: channel?.status === "mapped" ? channel.revision : undefined };
}

async function evaluateOpenOrder(
  tx: DbTx,
  scope: Scope,
  order: Order,
  header: ReadinessHeader,
): Promise<Evaluation> {
  const view = { ...header, orderRevision: order.orderRevision, lines: [] };
  if (
    order.directFulfillment ||
    order.immediateSale ||
    order.noChargeReplacement ||
    order.processProfile?.kind === "service" ||
    order.destination?.kind === "pickup" ||
    order.destination?.kind === "service"
  )
    return {
      view: {
        ...view,
        state: "not_applicable",
        reasons: ["NOT_WAREHOUSE_SHIPMENT"],
      },
    };

  const physical = order.lines.filter(
    (line) => physicalLine(line) && positive(line.outstanding),
  );
  if (!physical.length)
    return {
      view: {
        ...view,
        state: "not_applicable",
        reasons: ["NO_OPEN_PHYSICAL_LINES"],
      },
    };
  if (physical.length > 100)
    return {
      view: {
        ...view,
        state: "blocked",
        reasons: ["SHIPMENT_REVIEW_REQUIRED"],
      },
    };

  const candidates = physical.map((line) => ({
    line: {
      lineId: line.id,
      ...(line.unitSnapshot && { unit: line.unitSnapshot.unitCode }),
      outstanding: line.outstanding,
      reserved: line.reserved,
      ready: 0,
    },
    quantity: minimum(
      minimum(line.outstanding, line.reserved),
      MAX_STOCK_SALES_QUANTITY,
    ),
  }));
  const shipment = { ...view, lines: candidates.map(({ line }) => line) };
  if (await activeOrderPickLock(tx, scope, order.id))
    return {
      view: { ...shipment, state: "picking", reasons: ["PICK_IN_PROGRESS"] },
    };

  const reasons: Reason[] = [];
  if (!candidates.some(({ quantity }) => positive(quantity)))
    reasons.push("NO_RESERVATIONS");
  else if (
    !header.partialDeliveryAllowed &&
    candidates.some(
      ({ line, quantity }) =>
        compareSalesQuantities(quantity, line.outstanding) < 0,
    )
  )
    reasons.push("PARTIAL_DELIVERY_DISABLED");

  const { method, reasons: prerequisites, channelRevision } = await shippingPrerequisites(
    tx, scope, order, order.deliveryDetails?.shippingMethod?.id,
  );
  reasons.push(...prerequisites);

  if (reasons.length)
    return { view: { ...shipment, state: "blocked", reasons } };

  try {
    await assertSalesPickStockAccess(tx, scope);
  } catch (error) {
    if (!recoverableCheck(error)) throw error;
    return {
      view: {
        ...shipment,
        state: "blocked",
        reasons: ["INVENTORY_UNAVAILABLE"],
      },
    };
  }

  const selection = candidates.flatMap(({ line, quantity }) =>
    positive(quantity) ? [{ lineId: line.lineId, quantity }] : [],
  );
  const pick = await shippingPickPlan(
    tx,
    scope,
    order,
    selection,
    header.partialDeliveryAllowed,
  );
  if (!pick.plan)
    return { view: { ...shipment, state: "blocked", reasons: pick.reasons } };

  const included = new Set(pick.plan.lines.map(({ lineId }) => lineId));
  const readinessToken = hash({
    previewToken: pick.plan.previewToken,
    policyVersion: header.policyVersion,
    shippingMethod: method,
    ...(channelRevision && { channelRevision }),
  });
  return {
    plan: pick.plan,
    view: {
      ...shipment,
      state: "ready",
      reasons: pick.reasons,
      lines: candidates.map(({ line, quantity }) => ({
        ...line,
        ready: included.has(line.lineId) ? quantity : 0,
      })),
      readinessToken,
    },
  };
}

async function evaluate(
  tx: DbTx,
  scope: Scope,
  row: OrderHeader,
  order?: Order,
): Promise<Evaluation> {
  const header: ReadinessHeader = {
    orderId: row.id,
    orderReference: row.externalKey,
    orderVersion: row.version,
    partialDeliveryAllowed: false,
    policyVersion: 0,
  };
  if (row.status === "draft" || (!row.offerId && !row.releaseVersion))
    return {
      view: {
        ...header,
        lines: [],
        state: "not_applicable",
        reasons: ["ORDER_NOT_RELEASED"],
      },
    };

  try {
    Object.assign(header, await readShippingReadinessPolicy(tx, scope, row.id));
    if (row.status !== "open")
      return {
        view: {
          ...header,
          lines: [],
          state: "not_applicable",
          reasons: ["ORDER_CLOSED"],
        },
      };
    return await evaluateOpenOrder(
      tx,
      scope,
      order ??
        (await orderView(tx, scope, row.id, {
          includeFollowupDocuments: false,
        })),
      header,
    );
  } catch (error) {
    if (!recoverableCheck(error)) throw error;
    return {
      view: {
        ...header,
        lines: [],
        state: "blocked",
        reasons: ["SHIPMENT_REVIEW_REQUIRED"],
      },
    };
  }
}

/** Reuse the readiness policy with an already authorized, scoped order. */
export async function shippingReadinessForOrder(
  tx: DbTx,
  scope: Scope,
  order: Order,
) {
  return (await evaluate(tx, scope, order, order)).view;
}

export async function readShippingReadiness(
  tx: DbTx,
  scope: Scope,
  orderId: string,
): Promise<SalesShippingReadiness> {
  await requireModule(tx, scope);
  authorize(scope, READ);
  const row = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: orderHeader,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return (await evaluate(tx, scope, row)).view;
}

export async function listShippingReadiness(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
): Promise<SalesShippingReadinessQueue> {
  await requireModule(tx, scope);
  authorize(scope, READ);
  const { pageSize, cursor, includeBlocked } =
    salesShippingReadinessQueueQuery.parse(raw);
  const candidates = await tx.financeSaleOrder.findMany({
    where: {
      ...tenant(scope),
      status: "open",
      directFulfillment: false,
      immediateSale: false,
      noChargeReplacement: false,
      OR: [{ offerId: { not: null } }, { releaseVersion: { not: null } }],
      ...(cursor && { id: { gt: cursor } }),
    },
    orderBy: { id: "asc" },
    take: pageSize + 1,
    select: orderHeader,
  });
  const items = [];
  let scanned = 0;
  // Leave time in the scoped read transaction for a native pick assessment.
  // Stop after a complete candidate and continue with the same keyset cursor.
  const scanUntil = performance.now() + 3_000;
  for (const candidate of candidates.slice(0, pageSize)) {
    if (scanned > 0 && performance.now() >= scanUntil) break;
    const { view } = await evaluate(tx, scope, candidate);
    scanned += 1;
    if (
      view.state === "ready" ||
      (includeBlocked && (view.state === "blocked" || view.state === "picking"))
    )
      items.push(view);
  }
  return {
    items,
    nextCursor: candidates.length > scanned ? candidates[scanned - 1]!.id : null,
  };
}

export async function confirmShippingReadyPick(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
) {
  authorize(scope, WRITE);
  const input = salesShippingReadinessPickInput.parse(raw);
  return confirmPickWithShippingReadiness(
    tx,
    scope,
    orderId,
    input,
    async (order) => {
      const { view, plan } = await evaluate(tx, scope, order, order);
      if (!plan || view.readinessToken !== input.readinessToken)
        throw new DomainError("SHIPPING_READINESS_STALE", 409);
      return plan;
    },
  );
}
