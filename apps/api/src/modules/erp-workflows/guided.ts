import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  resolveErpWorkflowPath,
  type ErpWorkflowGuidedConfig,
  type ErpWorkflowGuidedCondition,
  type ErpWorkflowGuidedFacts,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions.ts";
import { commerceSalesOrderImportReceipt } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { orderReviewSourceKind } from "../../../../../packages/schemas/src/sales-order-review.ts";
import { DomainError } from "../../platform/shared.ts";
import { orderSource } from "../sales/operations-context.ts";
import { tenant } from "./definitions.ts";
import type { ErpWorkflowRefs } from "./actions.ts";

export type GuidedPath = ReturnType<typeof resolveErpWorkflowPath>;
export type PinnedGuidedPath = Omit<GuidedPath, "steps"> & {
  actionNodeIds: string[];
  resolvedSubjectKey?: string;
};

type GuidedNodes = ErpWorkflowGuidedConfig["nodes"];

export function* guidedNodes(
  nodes: GuidedNodes,
): Generator<GuidedNodes[number]> {
  for (const node of nodes) {
    yield node;
    if (node.kind === "branch") {
      yield* guidedNodes(node.yes);
      yield* guidedNodes(node.no);
    }
  }
}

export function pinGuidedPath(path: GuidedPath): PinnedGuidedPath {
  const { steps, ...trace } = path;
  return {
    ...trace,
    actionNodeIds: path.blockedNodeId ? [] : steps.map(({ nodeId }) => nodeId),
  };
}

export function guidedTrace({
  actionNodeIds: _actionNodeIds,
  resolvedSubjectKey: _resolvedSubjectKey,
  ...trace
}: PinnedGuidedPath) {
  return trace;
}

const sourceKind = z.object({ kind: orderReviewSourceKind });
const legacyImport = z.object({
  commerceImport: commerceSalesOrderImportReceipt,
});
const orderPayment = z.object({
  paymentConditions: selectedPaymentConditions.optional(),
});
const unavailableCommercialSource = new Set([
  "NOT_FOUND",
  "ORDER_REVISION_NOT_FOUND",
  "ORDER_REVISION_DOCUMENT_INVALID",
  "SALES_ORDER_DRAFT_NOT_RELEASED",
]);

async function branchFacts(
  tx: DbTx,
  s: Scope,
  refs: ErpWorkflowRefs,
  fields: ReadonlySet<ErpWorkflowGuidedCondition["field"]>,
): Promise<ErpWorkflowGuidedFacts> {
  const commercialFacts =
    fields.has("shippingMethod") || fields.has("paymentMethod");
  const [delivery, order, review] = await Promise.all([
    commercialFacts &&
      refs.deliveryId &&
      tx.financeDelivery.findFirst({
        where: { ...tenant(s), id: refs.deliveryId },
        select: { shippingMethod: true, orderRevision: true },
      }),
    (commercialFacts || fields.has("salesChannel")) &&
      refs.orderId &&
      tx.financeSaleOrder.findFirst({
        where: { ...tenant(s), id: refs.orderId },
        select: {
          id: true,
          offerId: true,
          draftSnapshot: true,
          releaseSnapshot: true,
          releaseCompanyId: true,
          releaseVersion: true,
        },
      }),
    fields.has("salesChannel") &&
      (refs.reviewId || refs.orderId) &&
      tx.salesOrderReview.findFirst({
        where: {
          ...tenant(s),
          ...(refs.reviewId
            ? { id: refs.reviewId }
            : { orderId: refs.orderId }),
        },
        select: { source: true },
      }),
  ]);
  const salesChannel = review
    ? sourceKind.safeParse(review.source).data?.kind
    : order && fields.has("salesChannel")
      ? legacyImport.safeParse(order.releaseSnapshot).success
        ? "import"
        : "orbit"
      : null;
  const deliveryShipping =
    delivery && salesShippingMethod.safeParse(delivery.shippingMethod).data;
  const needsCommercial =
    fields.has("paymentMethod") ||
    (fields.has("shippingMethod") && !deliveryShipping);
  const released = order && (order.offerId || order.releaseSnapshot);
  const commercial =
    order && released && needsCommercial
      ? await orderSource(
          tx,
          s,
          order,
          delivery ? delivery.orderRevision : undefined,
        ).catch((error: unknown) => {
          if (
            error instanceof DomainError &&
            unavailableCommercialSource.has(error.code)
          )
            return null;
          throw error;
        })
      : null;
  const draft =
    order && !released && needsCommercial
      ? salesOrderDraftSnapshot.safeParse(order.draftSnapshot).data
      : null;
  const shipping =
    deliveryShipping ||
    commercial?.deliveryDetails?.shippingMethod ||
    draft?.terms?.deliveryDetails?.shippingMethod;
  const payment = commercial
    ? orderPayment.safeParse(commercial.snapshot).data?.paymentConditions
    : draft?.terms?.paymentConditions;
  return {
    salesChannel: salesChannel ?? null,
    shippingMethod: shipping?.id.toLowerCase() ?? null,
    paymentMethod: payment?.method?.id.toLowerCase() ?? null,
  };
}

export async function planGuidedPath(
  tx: DbTx,
  s: Scope,
  config: ErpWorkflowGuidedConfig,
  refs: ErpWorkflowRefs,
  orderEvidence = true,
) {
  const fields = new Set<ErpWorkflowGuidedCondition["field"]>();
  if (orderEvidence) {
    for (const node of guidedNodes(config.nodes)) {
      if (node.kind === "branch") fields.add(node.condition.field);
    }
  }
  return resolveErpWorkflowPath(
    config,
    fields.size ? await branchFacts(tx, s, refs, fields) : {},
  );
}
