import { z } from "zod";
import { printLocation } from "./erp-document-output";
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
  "print_confirmation",
  "print_pick_list",
  "print_invoice",
  "prepare_shipment",
  "acquire_label",
  "print_label",
  "draft_invoice",
  "issue_invoice",
  "email_invoice",
  "email_confirmation",
  "email_delivery",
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
    print: printLocation.optional(),
    outputRuleId: erpWorkflowId.optional(),
  })
  .refine(({ action, parcel }) => !parcel || action === "prepare_shipment", {
    path: ["parcel"],
    message: "ERP_WORKFLOW_PARCEL_STEP_INVALID",
  })
  .refine(({ action, print }) => !print || action.startsWith("print_"), {
    path: ["print"],
    message: "ERP_WORKFLOW_PRINT_SETTINGS_INVALID",
  })
  .refine(
    ({ action, outputRuleId }) =>
      !outputRuleId ||
      action === "issue_invoice" ||
      action.startsWith("email_"),
    {
      path: ["outputRuleId"],
      message: "ERP_WORKFLOW_OUTPUT_RULE_INVALID",
    },
  );

const requiredOrder: Partial<Record<ErpWorkflowAction, ErpWorkflowAction[]>> = {
  book_delivery: ["review_order"],
  print_delivery: ["book_delivery"],
  print_confirmation: ["review_order"],
  print_invoice: ["issue_invoice"],
  email_confirmation: ["review_order"],
  email_delivery: ["book_delivery"],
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
const definitionSettings = {
  trigger: erpWorkflowTrigger,
  priority: z.int().min(-1000).max(1000),
  allowAutomaticBooking: z.boolean(),
  conditions: erpWorkflowConditions,
};

export const erpWorkflowLinearConfig = z
  .strictObject({
    ...definitionSettings,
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

export const erpWorkflowGuidedNodeLimit = 64;
export const erpWorkflowGuidedBranchDepth = 2;
const comparison = z.enum(["is", "is_not"]);
const branchCondition = z.discriminatedUnion("field", [
  z.strictObject({
    field: z.literal("shippingMethod"),
    operator: comparison,
    value: erpWorkflowId,
  }),
  z.strictObject({
    field: z.literal("salesChannel"),
    operator: comparison,
    value: orderReviewSourceKind,
  }),
  z.strictObject({
    field: z.literal("paymentMethod"),
    operator: comparison,
    value: erpWorkflowId,
  }),
]);
const actionNode = z.strictObject({
  id: erpWorkflowId,
  kind: z.literal("action"),
  step: erpWorkflowStepConfig,
});
export type ErpWorkflowStepConfig = z.infer<typeof erpWorkflowStepConfig>;
export type ErpWorkflowGuidedCondition = z.infer<typeof branchCondition>;
export type ErpWorkflowGuidedFacts = Partial<
  Record<ErpWorkflowGuidedCondition["field"], string | null>
>;
export type ErpWorkflowGuidedNode =
  | z.infer<typeof actionNode>
  | {
      id: string;
      kind: "branch";
      condition: ErpWorkflowGuidedCondition;
      yes: ErpWorkflowGuidedNode[];
      no: ErpWorkflowGuidedNode[];
    };

function guidedNode(depth: number): z.ZodType<ErpWorkflowGuidedNode> {
  if (!depth) return actionNode;
  const children = z
    .array(guidedNode(depth - 1))
    .max(erpWorkflowGuidedNodeLimit);
  return z.discriminatedUnion("kind", [
    actionNode,
    z.strictObject({
      id: erpWorkflowId,
      kind: z.literal("branch"),
      condition: branchCondition,
      yes: children,
      no: children,
    }),
  ]);
}

export const erpWorkflowGuidedConfig = z.strictObject({
  ...definitionSettings,
  format: z.literal("guided"),
  nodes: z
    .array(guidedNode(erpWorkflowGuidedBranchDepth))
    .max(erpWorkflowGuidedNodeLimit),
  handoff: z.enum(["pickup", "digital"]).optional(),
});
export type ErpWorkflowGuidedConfig = z.infer<typeof erpWorkflowGuidedConfig>;
export type ErpWorkflowLinearConfig = z.infer<typeof erpWorkflowLinearConfig>;
export const erpWorkflowConfig = z.union([
  erpWorkflowLinearConfig,
  erpWorkflowGuidedConfig,
]);

export function isErpWorkflowGuided(
  config: ErpWorkflowConfig,
): config is ErpWorkflowGuidedConfig {
  return "format" in config;
}

const guidedDiagnostics = z.array(
  z.strictObject({
    nodeId: z.string(),
    code: z.string(),
    severity: z.enum(["error", "warning"]),
    predecessor: erpWorkflowAction.optional(),
  }),
);
export type ErpWorkflowDiagnostic = z.infer<typeof guidedDiagnostics>[number];

type PathSummary = {
  any: Set<ErpWorkflowAction>;
  every: Set<ErpWorkflowAction>;
  hasEmptyPath: boolean;
};

function triggerProvides(
  trigger: ErpWorkflowTrigger,
  predecessor: ErpWorkflowAction,
) {
  if (predecessor === "book_delivery") {
    return trigger === "delivery_booked" || trigger === "shipment_confirmed";
  }
  return predecessor === "prepare_shipment" && trigger === "shipment_confirmed";
}

const nativePrerequisite: Partial<
  Record<ErpWorkflowAction, ErpWorkflowAction>
> = {
  print_delivery: "book_delivery",
  email_delivery: "book_delivery",
  print_invoice: "issue_invoice",
  prepare_shipment: "book_delivery",
  acquire_label: "prepare_shipment",
  print_label: "acquire_label",
  draft_invoice: "book_delivery",
  issue_invoice: "draft_invoice",
  email_invoice: "issue_invoice",
  push_tracking: "prepare_shipment",
};

export function erpWorkflowDiagnostics(
  config: ErpWorkflowConfig,
): ErpWorkflowDiagnostic[] {
  if (!isErpWorkflowGuided(config)) return [];
  const diagnostics: ErpWorkflowDiagnostic[] = [];
  const seen = new Set<string>();
  let nodeCount = 0;
  const report = (
    nodeId: string,
    code: string,
    severity: ErpWorkflowDiagnostic["severity"] = "error",
    predecessor?: ErpWorkflowAction,
  ) =>
    diagnostics.push({
      nodeId,
      code,
      severity,
      ...(predecessor && { predecessor }),
    });

  function visit(
    nodes: ErpWorkflowGuidedNode[],
    before: PathSummary,
  ): PathSummary {
    let path = {
      any: new Set(before.any),
      every: new Set(before.every),
      hasEmptyPath: before.hasEmptyPath,
    };
    for (const node of nodes) {
      nodeCount++;
      if (seen.has(node.id)) report(node.id, "ERP_WORKFLOW_DUPLICATE_NODE");
      seen.add(node.id);
      if (node.kind === "branch") {
        const yes = visit(node.yes, path);
        const no = visit(node.no, path);
        path = {
          any: new Set([...yes.any, ...no.any]),
          every: new Set(
            [...yes.every].filter((action) => no.every.has(action)),
          ),
          hasEmptyPath: yes.hasEmptyPath || no.hasEmptyPath,
        };
        continue;
      }
      const { action, print, outputRuleId } = node.step;
      if (
        ["print_confirmation", "print_pick_list", "print_invoice"].includes(
          action,
        ) &&
        !print?.site.trim()
      )
        report(node.id, "ERP_WORKFLOW_OUTPUT_LOCATION_REQUIRED");
      if (
        ["email_confirmation", "email_delivery"].includes(action) &&
        !outputRuleId
      )
        report(node.id, "ERP_OUTPUT_RULE_REQUIRED");
      if (path.any.has(action)) report(node.id, "ERP_WORKFLOW_DUPLICATE_STEP");
      const outOfOrder = [...path.any].find((earlier) =>
        requiredOrder[earlier]?.includes(action),
      );
      if (outOfOrder) report(node.id, "ERP_WORKFLOW_STEP_ORDER_INVALID");
      const predecessor = nativePrerequisite[action];
      if (
        predecessor &&
        !path.every.has(predecessor) &&
        !triggerProvides(config.trigger, predecessor)
      ) {
        if (path.any.has(predecessor)) {
          report(
            node.id,
            "ERP_WORKFLOW_PREREQUISITE_MISSING_ON_PATH",
            "error",
            predecessor,
          );
        } else {
          report(
            node.id,
            "ERP_WORKFLOW_NATIVE_PREREQUISITE",
            "warning",
            predecessor,
          );
        }
      }
      path.any.add(action);
      path.every.add(action);
      path.hasEmptyPath = false;
    }
    return path;
  }

  const path = visit(config.nodes, {
    any: new Set(),
    every: new Set(),
    hasEmptyPath: true,
  });
  const rootId = config.nodes[0]?.id ?? "";
  if (nodeCount > erpWorkflowGuidedNodeLimit)
    report(rootId, "ERP_WORKFLOW_GUIDED_LIMIT");
  if (path.hasEmptyPath && !config.handoff)
    report(rootId, "ERP_WORKFLOW_GUIDED_EMPTY_PATH");
  return diagnostics;
}

const guidedPath = z.strictObject({
  nodeIds: z.array(erpWorkflowId),
  blockedNodeId: erpWorkflowId.nullable(),
  decisions: z.array(
    z.strictObject({
      nodeId: erpWorkflowId,
      field: z.enum(["shippingMethod", "salesChannel", "paymentMethod"]),
      value: z.string().nullable(),
      branch: z.enum(["yes", "no", "unknown"]),
    }),
  ),
});
export type ErpWorkflowGuidedPath = z.infer<typeof guidedPath>;

export function resolveErpWorkflowPath(
  config: ErpWorkflowGuidedConfig,
  facts: ErpWorkflowGuidedFacts,
): ErpWorkflowGuidedPath & {
  steps: { nodeId: string; step: ErpWorkflowStepConfig }[];
} {
  const path: ErpWorkflowGuidedPath = {
    nodeIds: [],
    blockedNodeId: null,
    decisions: [],
  };
  const steps: { nodeId: string; step: ErpWorkflowStepConfig }[] = [];
  function visit(nodes: ErpWorkflowGuidedNode[]): boolean {
    for (const node of nodes) {
      path.nodeIds.push(node.id);
      if (node.kind === "action") {
        steps.push({ nodeId: node.id, step: node.step });
        continue;
      }
      const { field, operator, value: expected } = node.condition;
      const value = facts[field] || null;
      const matches =
        operator === "is" ? value === expected : value !== expected;
      const branch = value === null ? "unknown" : matches ? "yes" : "no";
      path.decisions.push({ nodeId: node.id, field, value, branch });
      if (branch === "unknown") {
        path.blockedNodeId = node.id;
        return false;
      }
      if (!visit(node[branch])) return false;
    }
    return true;
  }

  return visit(config.nodes) ? { ...path, steps } : { ...path, steps: [] };
}

export const erpWorkflowCatalog = z.strictObject({
  shippingMethods: z.array(
    z.strictObject({ id: erpWorkflowId, label: z.string() }),
  ),
  paymentMethods: z.array(
    z.strictObject({ id: erpWorkflowId, label: z.string() }),
  ),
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
  guided: guidedPath.optional(),
  diagnostics: guidedDiagnostics.optional(),
  steps: z.array(
    z.strictObject({
      action: erpWorkflowAction,
      nodeId: erpWorkflowId.optional(),
      plannedPrerequisiteNodeId: erpWorkflowId.optional(),
      state: z.enum([
        "ready",
        "waiting",
        "approval_required",
        "reconcile_required",
      ]),
      errorCode: z.string().nullable(),
      output: facts.optional(),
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

const workflowStartSubject = z.strictObject({
    definitionId: erpWorkflowId,
    orderIds: z
      .array(erpWorkflowId)
      .min(1)
      .max(erpWorkflowBatchLimit)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "ERP_WORKFLOW_DUPLICATE_ORDER",
      ),
    deliveryId: erpWorkflowId.optional(),
});
const deliverySelection = {
  path: ["deliveryId"],
  message: "ERP_WORKFLOW_DELIVERY_SELECTION_REQUIRED",
};
const validDelivery = ({ deliveryId, orderIds }: z.infer<typeof workflowStartSubject>) => !deliveryId || orderIds.length === 1;
export const erpWorkflowStartPreviewInput = workflowStartSubject.refine(validDelivery, deliverySelection);
export const erpWorkflowStartInput = workflowStartSubject.extend({
  requestId: erpWorkflowId,
  expectedVersionId: erpWorkflowId.optional(),
}).refine(validDelivery, deliverySelection);
export const erpWorkflowStartPreviewView = z.strictObject({
  versionId: erpWorkflowId,
  items: z.array(z.strictObject({ orderId: erpWorkflowId, errorCode: z.string().nullable() })),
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
  nodeId: erpWorkflowId.optional(),
  state: erpWorkflowStepState,
  attempt: z.int().nonnegative(),
  errorCode: z.string().nullable(),
  result: facts.nullable(),
  approvalHash: approvalHash.nullable().optional(),
  updatedAt: z.iso.datetime(),
});

export const erpWorkflowRunDetail = erpWorkflowRunView.extend({
  guided: guidedPath.extend({ config: erpWorkflowGuidedConfig }).optional(),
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
export type ErpWorkflowStartPreviewView = z.infer<typeof erpWorkflowStartPreviewView>;
export type ErpWorkflowStartView = z.infer<typeof erpWorkflowStartView>;
export type ErpWorkflowConflictView = z.infer<typeof erpWorkflowConflictView>;
export type ErpWorkflowApprovalPreview = z.infer<
  typeof erpWorkflowApprovalPreview
>;
export type ErpWorkflowRunList = z.infer<typeof erpWorkflowRunList>;
