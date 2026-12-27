import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  isErpWorkflowGuided,
  type ErpWorkflowConfig,
  type ErpWorkflowStepConfig,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { reviewSourceForOrder } from "../sales/order-review-processing.ts";
import { readDispatchDeliveryAssistant } from "../sales/delivery-assistant.ts";
import { DomainError } from "../../platform/shared.ts";
import { readShippingReadiness } from "../sales/shipping-readiness.ts";
import type { ErpWorkflowRefs } from "./actions.ts";
import { tenant } from "./definitions.ts";
import { planGuidedPath } from "./guided.ts";

const sourceSchema = z.object({
  kind: z.string(),
  id: z.string().optional(),
  sourceId: z.string().optional(),
  shopId: z.string().optional(),
  marketplaceId: z.string().optional(),
});

export async function resolveWorkflowSubject(
  tx: DbTx,
  s: Scope,
  evidence: ErpWorkflowRefs,
  existingDelivery = false,
) {
  const { reviewId, parcelId } = evidence;
  const review =
    reviewId &&
    (await tx.salesOrderReview.findFirst({
      where: { ...tenant(s), id: reviewId },
    }));
  if (reviewId && !review) return null;
  const orderId =
    evidence.orderId ?? (review ? (review.orderId ?? undefined) : undefined);
  const order =
    orderId &&
    (await tx.financeSaleOrder.findFirst({
      where: { ...tenant(s), id: orderId },
      select: { id: true, version: true, status: true },
    }));
  if (
    (orderId && !order) ||
    (review && review.orderId && review.orderId !== orderId)
  )
    return null;
  if (!order)
    return review
      ? {
          subjectKey: `review:${review.id}`,
          refs: { reviewId: review.id, deliveryCount: 0 } as ErpWorkflowRefs,
        }
      : null;
  const deliveries = await tx.financeDelivery.findMany({
    where: { ...tenant(s), orderId: order.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (existingDelivery && !evidence.deliveryId && deliveries.length > 1) {
    throw new DomainError("ERP_WORKFLOW_DELIVERY_SELECTION_REQUIRED", 409);
  }
  const deliveryId =
    evidence.deliveryId ?? (existingDelivery ? deliveries[0]?.id : undefined);
  if (deliveryId && !deliveries.some(({ id }) => id === deliveryId))
    return null;
  const refs = {
    orderId: order.id,
    reviewId,
    orderVersion: order.version,
    deliveryCount: deliveries.length,
    deliveryId,
    parcelId,
  };
  return {
    subjectKey: deliveryId
      ? `delivery:${deliveryId}`
      : `order:${order.id}:${deliveries.length}`,
    refs,
  };
}

function dependsOnDelivery(steps: ErpWorkflowStepConfig[]) {
  return (
    steps.some(
      ({ action }) =>
        ![
          "review_order",
          "print_confirmation",
          "print_pick_list",
          "email_confirmation",
        ].includes(action),
    ) && !steps.some(({ action }) => action === "book_delivery")
  );
}

export async function resolveWorkflowStart(
  tx: DbTx,
  s: Scope,
  config: ErpWorkflowConfig,
  evidence: ErpWorkflowRefs,
  bindExistingDelivery = true,
) {
  if (!isErpWorkflowGuided(config)) {
    const subject = await resolveWorkflowSubject(
      tx,
      s,
      evidence,
      bindExistingDelivery && dependsOnDelivery(config.steps),
    );
    return subject && { ...subject, guidedPath: undefined };
  }
  const subject = await resolveWorkflowSubject(tx, s, evidence);
  if (!subject) return null;
  const guidedPath = await planGuidedPath(tx, s, config, subject.refs);
  // Without an explicit delivery, branch facts come from the order. The selected
  // path then determines whether it can use an existing delivery or start a wave.
  const selected =
    bindExistingDelivery &&
    !subject.refs.deliveryId &&
    !guidedPath.blockedNodeId &&
    dependsOnDelivery(guidedPath.steps.map(({ step }) => step))
      ? await resolveWorkflowSubject(tx, s, evidence, true)
      : subject;
  return selected && { ...selected, guidedPath };
}

export async function workflowReady(tx: DbTx, s: Scope, orderId: string) {
  const readiness = await readShippingReadiness(tx, s, orderId);
  if (readiness.state === "ready") return true;
  if (readiness.state !== "picking") return false;
  try {
    return (await readDispatchDeliveryAssistant(tx, s, orderId)).activePick;
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![403, 404, 409].includes(error.status)
    )
      throw error;
    return false;
  }
}

export async function matchesConditions(
  tx: DbTx,
  s: Scope,
  config: ErpWorkflowConfig,
  refs: ErpWorkflowRefs,
) {
  const { sourceKind, sourceId, shopId, marketplaceId, ready } =
    config.conditions;
  if (sourceKind || sourceId || shopId || marketplaceId) {
    const source = refs.reviewId
      ? (
          await tx.salesOrderReview.findFirst({
            where: { ...tenant(s), id: refs.reviewId },
          })
        )?.source
      : refs.orderId
        ? await reviewSourceForOrder(tx, s, refs.orderId)
        : undefined;
    const values = sourceSchema.safeParse(source).data;
    if (
      !values ||
      (sourceKind && values.kind !== sourceKind) ||
      (sourceId && (values.sourceId ?? values.id) !== sourceId) ||
      (shopId && values.shopId !== shopId) ||
      (marketplaceId && values.marketplaceId !== marketplaceId)
    )
      return false;
  }
  if (ready !== undefined) {
    const current =
      !!refs.orderId && (await workflowReady(tx, s, refs.orderId));
    if (current !== ready) return false;
  }
  return true;
}
