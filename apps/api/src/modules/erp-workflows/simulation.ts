import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  erpWorkflowDiagnostics,
  isErpWorkflowGuided,
  type ErpWorkflowAction,
  type ErpWorkflowSimulationView,
  type erpWorkflowSimulationInput,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../platform/shared.ts";
import { simulateErpWorkflowAction } from "./actions.ts";
import { requireWorkflowDesigner } from "./definitions.ts";
import { guidedTrace, pinGuidedPath, planGuidedPath } from "./guided.ts";
import { printActions } from "./runs.ts";
import { matchesConditions, resolveWorkflowStart } from "./subjects.ts";

// A predecessor may plan the missing record, while its native prerequisites
// and the actual waiting reason still need to remain visible in simulation.
const supplyingAction: Partial<Record<string, ErpWorkflowAction>> = {
  ERP_WORKFLOW_DELIVERY_REQUIRED: "book_delivery",
  ERP_WORKFLOW_PARCEL_INPUT_REQUIRED: "prepare_shipment",
  ERP_WORKFLOW_MANUAL_LABEL_REQUIRED: "acquire_label",
  ERP_WORKFLOW_CARRIER_LABEL_REQUIRED: "acquire_label",
  ERP_WORKFLOW_INVOICE_DRAFT_REQUIRED: "draft_invoice",
  ERP_WORKFLOW_ISSUED_INVOICE_REQUIRED: "issue_invoice",
};

export async function simulateWorkflow(
  tx: DbTx,
  s: Scope,
  { config, orderId, deliveryId }: z.infer<typeof erpWorkflowSimulationInput>,
): Promise<ErpWorkflowSimulationView> {
  const guided = isErpWorkflowGuided(config);
  if (guided) requireWorkflowDesigner();
  const subject = orderId
    ? await resolveWorkflowStart(tx, s, config, { orderId, deliveryId })
    : null;
  if (orderId && !subject) throw new DomainError("NOT_FOUND", 404);
  const refs = subject?.refs ?? {};
  const matches = await matchesConditions(tx, s, config, refs);
  const path = guided
    ? (subject?.guidedPath ??
      (await planGuidedPath(tx, s, config, refs, false)))
    : undefined;
  const planned = guided
    ? (path?.steps ?? [])
    : config.steps.map((step) => ({ nodeId: undefined, step }));
  const steps: ErpWorkflowSimulationView["steps"] = [];
  const predecessors = new Map<ErpWorkflowAction, string>();
  for (const { nodeId, step } of planned) {
    const { action } = step;
    let state: ErpWorkflowSimulationView["steps"][number]["state"];
    let errorCode: string | null;
    let output: Record<string, unknown> | undefined;
    try {
      const outcome = await simulateErpWorkflowAction(tx, s, {
        action,
        config: step,
        refs,
        effectKey: "00000000-0000-8000-8000-000000000000",
        trigger: config.trigger === "manual" ? "manual" : "event",
        allowAutomaticBooking: config.allowAutomaticBooking,
      });
      errorCode = outcome.code ?? null;
      if (step.print || step.outputRuleId) output = outcome.result;
      if (outcome.state === "succeeded") state = "ready";
      else if (outcome.state === "reconcile") state = "reconcile_required";
      else if (
        outcome.approvalHash ||
        errorCode?.startsWith("ERP_WORKFLOW_FINANCE_APPROVER") ||
        (guided &&
          printActions.has(action) &&
          errorCode === "ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE")
      )
        state = "approval_required";
      else state = "waiting";
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      state = "waiting";
      errorCode = error.code;
    }
    const predecessor = errorCode ? supplyingAction[errorCode] : undefined;
    steps.push({
      nodeId,
      action,
      state,
      errorCode,
      ...(output && { output }),
      plannedPrerequisiteNodeId: predecessor && predecessors.get(predecessor),
    });
    if (nodeId) predecessors.set(action, nodeId);
  }
  return {
    matches,
    steps,
    ...(path && {
      guided: guidedTrace(pinGuidedPath(path)),
      diagnostics: erpWorkflowDiagnostics(config),
    }),
  };
}
