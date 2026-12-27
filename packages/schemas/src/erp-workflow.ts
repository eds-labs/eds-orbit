import { z } from "zod";
import { parcelInput } from "./customer-shipping";
import { orderReviewSourceKind } from "./sales-order-review";

export const erpWorkflowId = z.uuid().toLowerCase();
export const erpWorkflowBatchLimit = 25;
const revision = z.int().positive();
const name = z.string().trim().min(1).max(120);
const approvalHash = z.string().regex(/^[a-f0-9]{64}$/u);
const facts = z.record(z.string(), z.unknown());

export const erpWorkflowTrigger = z.enum([
  "manual",
  "order_created",
  "order_imported",
  "order_released",
  "order_ready",
  "package_packed",
  "delivery_booked",
  "shipment_confirmed",
]);

export const erpWorkflowAction = z.enum([
  "review_order",
  "book_delivery",
  "print_delivery",
  "prepare_shipment",
  "acquire_label",
  "print_label",
  "draft_invoice",
  "issue_invoice",
  "email_invoice",
  "push_tracking",
]);

export type ErpWorkflowAction = z.infer<typeof erpWorkflowAction>;

export const erpWorkflowConditions = z.strictObject({
  sourceKind: orderReviewSourceKind.optional(),
  sourceId: erpWorkflowId.optional(),
  shopId: erpWorkflowId.optional(),
  marketplaceId: erpWorkflowId.optional(),
  ready: z.boolean().optional(),
});

export const erpWorkflowStepConfig = z
  .strictObject({
    action: erpWorkflowAction,
    parcel: parcelInput.omit({ sender: true, recipient: true }).optional(),
  })
  .refine(({ action, parcel }) => !parcel || action === "prepare_shipment", {
    path: ["parcel"],
    message: "ERP_WORKFLOW_PARCEL_STEP_INVALID",
  });

const requiredOrder: Partial<Record<ErpWorkflowAction, ErpWorkflowAction[]>> = {
  book_delivery: ["review_order"],
  print_delivery: ["book_delivery"],
  prepare_shipment: ["book_delivery"],
  acquire_label: ["prepare_shipment"],
  print_label: ["prepare_shipment", "acquire_label"],
  draft_invoice: ["book_delivery"],
  issue_invoice: ["prepare_shipment", "acquire_label", "draft_invoice"],
  email_invoice: [
    "prepare_shipment",
    "acquire_label",
    "draft_invoice",
    "issue_invoice",
  ],
  push_tracking: ["prepare_shipment", "acquire_label"],
};

// A predecessor may already exist on the trigger target. When both steps
// are included in a definition, however, their order must be explicit.
export const erpWorkflowConfig = z
  .strictObject({
    trigger: erpWorkflowTrigger,
    priority: z.int().min(-1000).max(1000),
    allowAutomaticBooking: z.boolean(),
    conditions: erpWorkflowConditions,
    steps: z
      .array(erpWorkflowStepConfig)
      .min(1)
      .max(erpWorkflowAction.options.length),
  })
  .superRefine(({ steps }, ctx) => {
    const actions = steps.map(({ action }) => action);
    for (const [index, action] of actions.entries()) {
      if (actions.indexOf(action) !== index) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", index, "action"],
          message: "ERP_WORKFLOW_DUPLICATE_STEP",
        });
        continue;
      }
      const predecessor = requiredOrder[action]?.find(
        (needed) => actions.indexOf(needed) > index,
      );
      if (predecessor) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", index, "action"],
          message: "ERP_WORKFLOW_STEP_ORDER_INVALID",
        });
      }
    }
  });

export const erpWorkflowDefinitionInput = z.strictObject({
  name,
  config: erpWorkflowConfig,
});
export const erpWorkflowVersionInput = z.strictObject({
  expectedVersion: revision,
});
export const erpWorkflowDefinitionUpdateInput =
  erpWorkflowDefinitionInput.extend(erpWorkflowVersionInput.shape);
export const erpWorkflowDefinitionView = erpWorkflowDefinitionInput.extend({
  id: erpWorkflowId,
  version: revision,
  activeVersionId: erpWorkflowId.nullable(),
  updatedAt: z.iso.datetime(),
});
export const erpWorkflowDefinitionList = z.strictObject({
  items: z.array(erpWorkflowDefinitionView),
});

export const erpWorkflowSimulationInput = z
  .strictObject({
    config: erpWorkflowConfig,
    orderId: erpWorkflowId.optional(),
    deliveryId: erpWorkflowId.optional(),
  })
  .refine(({ orderId, deliveryId }) => !deliveryId || !!orderId, {
    path: ["orderId"],
    message: "ERP_WORKFLOW_ORDER_REQUIRED",
  });

export const erpWorkflowSimulationView = z.strictObject({
  matches: z.boolean(),
  steps: z.array(
    z.strictObject({
      action: erpWorkflowAction,
      state: z.enum([
        "ready",
        "waiting",
        "approval_required",
        "reconcile_required",
      ]),
      errorCode: z.string().nullable(),
    }),
  ),
});

export const erpWorkflowRunMode = z.enum(["manual", "event", "batch"]);
export const erpWorkflowRunState = z.enum([
  "queued",
  "running",
  "waiting",
  "approval_required",
  "reconcile_required",
  "failed",
  "succeeded",
  "cancelled",
]);
export const erpWorkflowStepState = z.enum([
  "pending",
  "running",
  "waiting",
  "approval_required",
  "reconcile_required",
  "failed",
  "succeeded",
  "skipped",
]);

export const erpWorkflowStartInput = z
  .strictObject({
    definitionId: erpWorkflowId,
    orderIds: z
      .array(erpWorkflowId)
      .min(1)
      .max(erpWorkflowBatchLimit)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "ERP_WORKFLOW_DUPLICATE_ORDER",
      ),
    requestId: erpWorkflowId,
    deliveryId: erpWorkflowId.optional(),
  })
  .refine(({ deliveryId, orderIds }) => !deliveryId || orderIds.length === 1, {
    path: ["deliveryId"],
    message: "ERP_WORKFLOW_DELIVERY_SELECTION_REQUIRED",
  });
export const erpWorkflowStartView = z.strictObject({
  items: z.array(
    z.strictObject({
      orderId: erpWorkflowId,
      runId: erpWorkflowId.nullable(),
      errorCode: z.string().nullable(),
    }),
  ),
});
export const erpWorkflowRunMutationInput = z.strictObject({
  expectedRevision: revision,
});
export const erpWorkflowApproveInput = erpWorkflowRunMutationInput.extend({
  approvalHash: approvalHash.optional(),
});
export const erpWorkflowApprovalPreview = z.strictObject({
  approvalHash: approvalHash.nullable(),
  result: facts.nullable(),
  errorCode: z.string().nullable(),
});
export const erpWorkflowRunView = z.strictObject({
  id: erpWorkflowId,
  definitionId: erpWorkflowId,
  versionId: erpWorkflowId,
  subjectKey: z.string(),
  trigger: erpWorkflowTrigger,
  mode: erpWorkflowRunMode,
  state: erpWorkflowRunState,
  refs: facts,
  cursor: z.int().nonnegative(),
  revision,
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

export const erpWorkflowStepView = z.strictObject({
  id: erpWorkflowId,
  index: z.int().nonnegative(),
  action: erpWorkflowAction,
  state: erpWorkflowStepState,
  attempt: z.int().nonnegative(),
  errorCode: z.string().nullable(),
  result: facts.nullable(),
  approvalHash: approvalHash.nullable().optional(),
  updatedAt: z.iso.datetime(),
});

export const erpWorkflowRunDetail = erpWorkflowRunView.extend({
  steps: z.array(erpWorkflowStepView),
  attempts: z
    .array(
      z.strictObject({
        stepId: erpWorkflowId,
        number: z.int().positive(),
        outcome: erpWorkflowStepState,
        errorCode: z.string().nullable(),
        result: facts.nullable(),
        createdAt: z.iso.datetime(),
      }),
    )
    .optional(),
});
export const erpWorkflowConflictView = z.strictObject({
  id: erpWorkflowId,
  trigger: erpWorkflowTrigger,
  subjectKey: z.string(),
  candidateVersionIds: z.array(erpWorkflowId).min(2),
  createdAt: z.iso.datetime(),
});
export const erpWorkflowRunList = z.strictObject({
  items: z.array(erpWorkflowRunView),
  conflicts: z.array(erpWorkflowConflictView),
  nextCursor: erpWorkflowId.nullable().optional(),
});

export type ErpWorkflowTrigger = z.infer<typeof erpWorkflowTrigger>;
export type ErpWorkflowConditions = z.infer<typeof erpWorkflowConditions>;
export type ErpWorkflowConfig = z.infer<typeof erpWorkflowConfig>;
export type ErpWorkflowRunMode = z.infer<typeof erpWorkflowRunMode>;
export type ErpWorkflowRunState = z.infer<typeof erpWorkflowRunState>;
export type ErpWorkflowStepState = z.infer<typeof erpWorkflowStepState>;
export type ErpWorkflowDefinitionView = z.infer<
  typeof erpWorkflowDefinitionView
>;
export type ErpWorkflowRunView = z.infer<typeof erpWorkflowRunView>;
export type ErpWorkflowStepView = z.infer<typeof erpWorkflowStepView>;
export type ErpWorkflowRunDetail = z.infer<typeof erpWorkflowRunDetail>;
export type ErpWorkflowSimulationView = z.infer<
  typeof erpWorkflowSimulationView
>;
export type ErpWorkflowStartView = z.infer<typeof erpWorkflowStartView>;
export type ErpWorkflowConflictView = z.infer<typeof erpWorkflowConflictView>;
export type ErpWorkflowApprovalPreview = z.infer<
  typeof erpWorkflowApprovalPreview
>;
export type ErpWorkflowRunList = z.infer<typeof erpWorkflowRunList>;
