import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ErpWorkflowAction,
  ErpWorkflowStepConfig,
  ErpWorkflowRunMode,
} from "../../../../../packages/schemas/src/erp-workflow.ts";

export type ErpWorkflowRefs = {
  orderId?: string;
  orderVersion?: number;
  reviewId?: string;
  deliveryId?: string;
  deliveryCount?: number;
  parcelId?: string;
  parcelIds?: string[];
  invoiceDraftId?: string;
  invoiceId?: string;
  mailIntentKey?: string;
  blockingRunId?: string;
};

export type ErpWorkflowActionInput = {
  action: ErpWorkflowAction;
  refs: ErpWorkflowRefs;
  effectKey: string;
  workflowRunId?: string;
  trigger: ErpWorkflowRunMode;
  allowAutomaticBooking?: boolean;
  config?: ErpWorkflowStepConfig;
  includeConfirmationDetails?: boolean;
  confirmationActorId?: string;
  approval?: { actorId: string; approvalHash: string };
};

export type ErpWorkflowExternalInstruction = {
  kind: "carrier_label";
  parcelId: string;
  expectedVersion: number;
  reconcile: boolean;
};

type ResultValue =
  | string
  | number
  | boolean
  | null
  | ResultValue[]
  | { [key: string]: ResultValue };
type Result = {
  code?: string;
  refs?: ErpWorkflowRefs;
  result?: Record<string, ResultValue>;
  approvalHash?: string;
};
export type ErpWorkflowActionResult = Result &
  (
    | { state: "succeeded" | "waiting" | "reconcile" }
    | { state: "external"; external: ErpWorkflowExternalInstruction }
  );

export const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export function waiting(
  code: string,
  context?: Omit<Result, "code">,
): ErpWorkflowActionResult {
  return { state: "waiting", code, ...context };
}

export function succeeded(
  refs?: ErpWorkflowRefs,
  result?: Result["result"],
): ErpWorkflowActionResult {
  return { state: "succeeded", refs, result };
}
