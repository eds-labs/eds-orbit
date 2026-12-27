import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  salesOutputSendPreviewInput,
  type SalesOutputSend,
} from "../../../../../../packages/schemas/src/sales-document-output.ts";
import { DomainError } from "../../../platform/shared.ts";
import {
  findSalesOutputSend,
  planSalesOutputSend,
  prepareWorkflowDocumentMail,
  previewSalesOutputSend,
} from "../../sales/document-dispatch.ts";
import { readOrderSource } from "../../sales/operations-context.ts";
import {
  succeeded,
  tenant,
  waiting,
  type ErpWorkflowActionInput,
  type ErpWorkflowActionResult,
} from "../action-contract.ts";
import { documentOutputEnabled } from "./access.ts";
import {
  printPdfHash,
  resolvePrintArtifact,
  type PrintSource,
} from "./artifacts.ts";
import { queuePrint, resolvePrintRoute } from "./print.ts";
import { approvedOutputRule } from "./rules.ts";

export async function currentConfirmation(
  tx: DbTx,
  scope: Scope,
  orderId?: string,
) {
  if (!orderId) return null;
  const source = await readOrderSource(tx, scope, orderId);
  return tx.salesOrderConfirmation.findFirst({
    where: { ...tenant(scope), orderId, orderRevision: source.orderRevision },
    select: { id: true },
  });
}

export async function workflowPrint(
  tx: DbTx,
  scope: Scope,
  input: ErpWorkflowActionInput,
  simulate: boolean,
  sources: PrintSource[],
): Promise<ErpWorkflowActionResult> {
  const operationKey = `workflow:${input.effectKey}`;
  if (!documentOutputEnabled()) return waiting("ERP_WORKFLOW_OUTPUT_DISABLED");
  const location = input.config?.print;
  if (!location) return waiting("ERP_WORKFLOW_OUTPUT_LOCATION_REQUIRED");
  if (simulate) {
    const plannedDocuments = [];
    for (const source of sources) {
      const routing = await resolvePrintRoute(tx, scope, source.kind, location);
      if (routing.errorCode) return waiting(routing.errorCode);
      const artifact = await resolvePrintArtifact(
        tx,
        scope,
        source,
        routing.routing?.template ?? "native",
      );
      printPdfHash(artifact.bytes);
      plannedDocuments.push({
        reference: artifact.reference,
        printer: routing.routing!.printer,
        paper: routing.routing!.paper,
        copies: routing.routing!.copies,
      });
    }
    return succeeded(undefined, { plannedDocuments });
  }
  const queued = await queuePrint(
    tx,
    scope,
    operationKey,
    location,
    sources,
    input.workflowRunId,
  );
  const result = {
    printJobs: queued.map(({ id, state, reference, errorCode }) => ({
      id,
      state,
      reference,
      errorCode,
    })),
  };
  if (queued.some(({ state }) => state === "unknown"))
    return { state: "reconcile", code: "ERP_PRINT_RESULT_UNKNOWN", result };
  const error = queued.find(({ errorCode }) => errorCode)?.errorCode;
  if (error) return waiting(error, { result });
  if (queued.every(({ state }) => state === "accepted" || state === "printed"))
    return succeeded(undefined, result);
  return waiting("ERP_WORKFLOW_OUTPUT_PRINT_PENDING", { result });
}

function outputMailResult(receipt: SalesOutputSend): ErpWorkflowActionResult {
  const result = {
    status: receipt.status,
    resultRef: receipt.resultRef,
    receiptCode: receipt.code ?? null,
  };
  if (receipt.status === "sent" || receipt.status === "test")
    return succeeded(undefined, result);
  if (receipt.status === "unknown" || receipt.status === "failed")
    return {
      state: "reconcile",
      code: "ERP_WORKFLOW_INVOICE_MAIL_NEEDS_RECONCILIATION",
      result,
    };
  return waiting("ERP_WORKFLOW_INVOICE_MAIL_QUEUED", { result });
}

export async function workflowMail(
  tx: DbTx,
  scope: Scope,
  input: ErpWorkflowActionInput,
  simulate: boolean,
  kind: "invoice" | "confirmation" | "delivery",
  id: string,
  binding: { orderId?: string; deliveryId?: string },
): Promise<ErpWorkflowActionResult> {
  if (!documentOutputEnabled()) return waiting("ERP_WORKFLOW_OUTPUT_DISABLED");
  if (!simulate) {
    const prior = await findSalesOutputSend(
      tx,
      scope,
      kind,
      id,
      input.effectKey,
    );
    if (prior) return outputMailResult(prior);
  }
  const ruleId = input.config?.outputRuleId;
  if (!ruleId) return waiting("ERP_OUTPUT_RULE_REQUIRED");
  const preparation = await prepareMail(
    tx,
    scope,
    input,
    kind,
    id,
    ruleId,
    binding,
  );
  if (preparation.code !== undefined) return waiting(preparation.code);
  const { actor, parsed, options, preview, ruleName } = preparation;
  if (simulate)
    return succeeded(undefined, {
      templateVersion: preview.templateVersion,
      attachment: options.settings.attachment,
      language: options.settings.language,
      ruleName,
    });
  const receipt = await planSalesOutputSend(
    tx,
    actor,
    kind,
    id,
    {
      ...parsed,
      idempotencyKey: input.effectKey,
      confirmed: true,
      approvalHash: preview.approvalHash,
    },
    options,
  );
  return outputMailResult(receipt);
}

async function prepareMail(
  tx: DbTx,
  scope: Scope,
  input: ErpWorkflowActionInput,
  kind: "invoice" | "confirmation" | "delivery",
  id: string,
  ruleId: string,
  binding: { orderId?: string; deliveryId?: string },
) {
  try {
    const rule = await approvedOutputRule(
      tx,
      scope,
      ruleId,
      input.action,
      binding,
    );
    if (!("mail" in rule.rule))
      return { code: "ERP_OUTPUT_RULE_ACTION_MISMATCH" } as const;
    const { payload, xmlSha } = await prepareWorkflowDocumentMail(
      tx,
      rule.actor,
      kind,
      id,
      rule.rule.mail,
    );
    const parsed = salesOutputSendPreviewInput.parse(payload);
    const options = {
      settings: rule.rule.mail,
      xmlSha,
      automation: {
        ruleId: rule.id,
        workflowRunId: input.workflowRunId,
        revision: rule.revision,
        recipient: payload.recipient,
        ...binding,
      },
    };
    const preview = await previewSalesOutputSend(
      tx,
      rule.actor,
      kind,
      id,
      parsed,
      options,
    );
    return {
      actor: rule.actor,
      parsed,
      options,
      preview,
      ruleName: rule.rule.name,
    };
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return { code: error.code } as const;
    throw error;
  }
}
