import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceDraftSnapshot,
  type SalesInvoiceDraftContext,
} from "../../../../../packages/schemas/src/sales-invoice-draft.ts";
import { salesOutputSendPreviewInput } from "../../../../../packages/schemas/src/sales-document-output.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { assertFinanceWorkflowConfirmation } from "../finance/contract.ts";
import {
  readDispatchTransport,
  readShipmentWorkflow,
} from "../logistics/contract.ts";
import {
  planSalesOutputSend,
  previewSalesOutputSend,
  readSalesOutput,
  reconcileSalesOutputSend,
} from "../sales/document-dispatch.ts";
import {
  createInvoiceDraft,
  previewInvoiceDraft,
  readInvoiceDraft,
  readInvoiceDraftContext,
} from "../sales/invoice-drafts.ts";
import {
  issueInvoiceDraft,
  previewInvoiceIssue,
  readInvoiceIssueOptions,
} from "../sales/invoice-issuance.ts";
import { WRITE as SALES_WRITE } from "../sales/permissions.ts";
import {
  succeeded,
  tenant,
  waiting,
  type ErpWorkflowActionInput,
  type ErpWorkflowActionResult,
} from "./action-contract.ts";

import { hasCompleteHandover } from "./handover-coverage.ts";

type Delivery = { id: string; orderId: string };
type DraftRecord = Awaited<ReturnType<typeof draftCandidates>>[number];

function boundToDelivery(draft: DraftRecord, delivery: Delivery) {
  const parsed = salesInvoiceDraftSnapshot.safeParse(draft.snapshot);
  return (
    parsed.success &&
    parsed.data.deliveryId === delivery.id &&
    !parsed.data.deliverySources?.length &&
    parsed.data.lines.every(
      (line) =>
        line.orderId === delivery.orderId &&
        (line.deliveryId ?? delivery.id) === delivery.id,
    )
  );
}

async function draftCandidates(tx: DbTx, scope: Scope, delivery: Delivery) {
  return tx.salesInvoiceDraft.findMany({
    where: {
      ...tenant(scope),
      status: { in: ["draft", "issued"] },
      OR: [
        { deliveryId: delivery.id },
        {
          snapshot: {
            path: ["deliverySources"],
            array_contains: [{ deliveryId: delivery.id }],
          },
        },
      ],
    },
    select: { id: true, snapshot: true, status: true, issuedInvoiceId: true },
    take: 2,
  });
}

function deliveredLines(context: SalesInvoiceDraftContext) {
  return context.lines.filter(
    ({ delivered }) => compareSalesQuantities(delivered, 0) > 0,
  );
}

function exactDraftDelivery(
  draft: DraftRecord,
  delivery: Delivery,
  context: SalesInvoiceDraftContext,
) {
  if (!boundToDelivery(draft, delivery)) return false;
  const outstanding = deliveredLines(context);
  const frozen = salesInvoiceDraftSnapshot.parse(draft.snapshot);
  return (
    outstanding.length === frozen.lines.length &&
    outstanding.every((line) =>
      frozen.lines.some(
        (saved) =>
          saved.lineId === line.lineId &&
          compareSalesQuantities(saved.quantity, line.delivered) === 0,
      ),
    )
  );
}

async function draftInvoice(
  tx: DbTx,
  scope: Scope,
  delivery: Delivery,
  input: ErpWorkflowActionInput,
  simulate: boolean,
) {
  const candidates = await draftCandidates(tx, scope, delivery);
  if (candidates.length > 1)
    return waiting("ERP_WORKFLOW_INVOICE_SOURCE_CONFLICT");
  const existing = candidates[0];
  if (input.refs.invoiceDraftId && input.refs.invoiceDraftId !== existing?.id) {
    return waiting("ERP_WORKFLOW_SUBJECT_CHANGED");
  }
  const context = await readInvoiceDraftContext(tx, scope, delivery.id);
  if (
    context.sourceStatus !== "ready" ||
    context.lines.some(({ orderId }) => orderId !== delivery.orderId)
  ) {
    return waiting("ERP_WORKFLOW_INVOICE_SOURCE_UNAVAILABLE");
  }
  const outstanding = deliveredLines(context);
  if (existing) {
    if (!exactDraftDelivery(existing, delivery, context))
      return waiting("ERP_WORKFLOW_INVOICE_SOURCE_CONFLICT");
    return succeeded({
      invoiceDraftId: existing.id,
      invoiceId: existing.issuedInvoiceId ?? undefined,
    });
  }
  const lines = outstanding.map(({ lineId, available }) => ({
    lineId,
    quantity: available,
  }));
  if (
    !lines.length ||
    outstanding.some(
      ({ available, delivered }) =>
        compareSalesQuantities(available, delivered) !== 0,
    )
  ) {
    return waiting("ERP_WORKFLOW_INVOICE_SOURCE_UNAVAILABLE");
  }
  if (simulate) {
    await previewInvoiceDraft(tx, scope, delivery.id, {
      currency: context.currency,
      lines,
    });
    return succeeded(undefined, { lineCount: lines.length });
  }
  const created = await createInvoiceDraft(tx, scope, {
    requestId: input.effectKey,
    deliveryId: delivery.id,
    currency: context.currency,
    lines,
  });
  return succeeded({ invoiceDraftId: created.id });
}

async function checkHandover(tx: DbTx, actor: Scope, deliveryId: string) {
  const scope = moduleScope(actor, "logistics");
  const workflow = await readShipmentWorkflow(tx, scope, deliveryId);
  const evidence = await readDispatchTransport(tx, scope, [deliveryId]);
  return hasCompleteHandover(workflow, evidence.get(deliveryId));
}

async function confirmationActor(
  tx: DbTx,
  actor: Scope,
  input: ErpWorkflowActionInput,
) {
  const confirmer = input.approval?.actorId ?? input.confirmationActorId;
  const current = confirmer
    ? await actorScope(actor.workspaceId, actor.projectId, confirmer)
    : actor;
  if (!current)
    throw new DomainError("ERP_WORKFLOW_FINANCE_APPROVER_UNAVAILABLE", 403);
  await assertFinanceWorkflowConfirmation(tx, current);
  const sales = moduleScope(current, "sales");
  authorize(sales, SALES_WRITE);
  return sales;
}

async function issueInvoice(
  tx: DbTx,
  scope: Scope,
  draft: DraftRecord,
  input: ErpWorkflowActionInput,
) {
  if (draft.status !== "draft")
    return waiting("ERP_WORKFLOW_INVOICE_DRAFT_REQUIRED");
  const view = await readInvoiceDraft(tx, scope, draft.id);
  const options = await readInvoiceIssueOptions(tx, scope, draft.id);
  const issuer = options.issuers.length === 1 ? options.issuers[0] : undefined;
  if (!issuer) return waiting("ERP_WORKFLOW_FINANCE_ISSUER_REQUIRED");
  if (!options.dueDate)
    return waiting("ERP_WORKFLOW_FINANCE_DUE_DATE_REQUIRED");
  const selection = {
    expectedVersion: view.version,
    issuerReleaseId: issuer.id,
    issueDate: options.issueDate,
    dueDate: options.dueDate,
  };
  const preview = await previewInvoiceIssue(tx, scope, draft.id, selection);
  if (input.approval?.approvalHash !== preview.approvalHash) {
    return waiting("ERP_WORKFLOW_FINANCE_ISSUE_CONFIRMATION_REQUIRED", {
      approvalHash: preview.approvalHash,
      result: {
        issueDate: preview.issueDate,
        dueDate: preview.dueDate,
        issuer: preview.issuer.name,
        currency: preview.currency,
        gross: preview.totals.gross,
        ...(input.includeConfirmationDetails && {
          customerName: preview.customerName,
        }),
      },
    });
  }
  const invoice = await issueInvoiceDraft(tx, scope, draft.id, {
    ...selection,
    requestId: input.effectKey,
    confirmed: true,
    approvalHash: preview.approvalHash,
  });
  return succeeded({ invoiceId: invoice.id }, { reference: invoice.number });
}

function mailResult(
  status: "planned" | "sent" | "failed" | "unknown" | "test",
  key: string,
  resultRef: string,
): ErpWorkflowActionResult {
  const refs = { mailIntentKey: key };
  const result = { status, resultRef };
  if (status === "sent" || status === "test") return succeeded(refs, result);
  if (status === "unknown" || status === "failed") {
    return {
      state: "reconcile",
      code: "ERP_WORKFLOW_INVOICE_MAIL_NEEDS_RECONCILIATION",
      refs,
      result,
    };
  }
  return waiting("ERP_WORKFLOW_INVOICE_MAIL_QUEUED", { refs, result });
}

async function emailInvoice(
  tx: DbTx,
  scope: Scope,
  invoiceId: string,
  input: ErpWorkflowActionInput,
  simulate: boolean,
) {
  if (input.refs.mailIntentKey) {
    if (input.refs.mailIntentKey !== input.effectKey)
      return waiting("ERP_WORKFLOW_SUBJECT_CHANGED");
    if (simulate) return waiting("ERP_WORKFLOW_INVOICE_MAIL_QUEUED");
    const receipt = await reconcileSalesOutputSend(
      tx,
      scope,
      "invoice",
      invoiceId,
      input.effectKey,
    );
    return mailResult(receipt.status, input.effectKey, receipt.resultRef);
  }
  const output = await readSalesOutput(tx, scope, "invoice", invoiceId);
  const composer = output.composer;
  if (!composer?.senders.length)
    return waiting("ERP_WORKFLOW_FINANCE_MAIL_COMPOSER_REQUIRED");
  const sender = composer.senders[0]!;
  const parsed = salesOutputSendPreviewInput.safeParse({
    senderId: sender?.id,
    recipient: composer.recipient,
    subject: composer.subject,
    text: composer.text,
    sha256: output.document.sha256,
  });
  if (!parsed.success)
    return waiting("ERP_WORKFLOW_FINANCE_MAIL_COMPOSER_REQUIRED");
  const preview = await previewSalesOutputSend(
    tx,
    scope,
    "invoice",
    invoiceId,
    parsed.data,
  );
  if (input.approval?.approvalHash !== preview.approvalHash) {
    return waiting("ERP_WORKFLOW_FINANCE_MAIL_CONFIRMATION_REQUIRED", {
      approvalHash: preview.approvalHash,
      result: {
        sha256: preview.document.sha256,
        templateVersion: preview.templateVersion,
        ...(input.includeConfirmationDetails && {
          recipient: preview.recipient,
          senderEmail: preview.sender.address,
          subject: preview.subject,
          text: preview.text,
        }),
      },
    });
  }
  const receipt = await planSalesOutputSend(tx, scope, "invoice", invoiceId, {
    ...parsed.data,
    idempotencyKey: input.effectKey,
    confirmed: true,
    approvalHash: preview.approvalHash,
  });
  return mailResult(receipt.status, input.effectKey, receipt.resultRef);
}

export async function runInvoiceAction(
  tx: DbTx,
  actor: Scope,
  delivery: Delivery,
  input: ErpWorkflowActionInput,
  simulate: boolean,
): Promise<ErpWorkflowActionResult> {
  const scope = moduleScope(actor, "sales");
  if (input.action === "draft_invoice")
    return draftInvoice(tx, scope, delivery, input, simulate);
  const candidates = await draftCandidates(tx, scope, delivery);
  if (!candidates.length) return waiting("ERP_WORKFLOW_INVOICE_DRAFT_REQUIRED");
  const draft = candidates[0]!;
  if (
    candidates.length > 1 ||
    (input.refs.invoiceDraftId && input.refs.invoiceDraftId !== draft.id)
  ) {
    return waiting("ERP_WORKFLOW_INVOICE_SOURCE_CONFLICT");
  }
  const refs = {
    invoiceDraftId: draft.id,
    invoiceId: draft.issuedInvoiceId ?? undefined,
  };
  if (input.action === "email_invoice" && input.refs.mailIntentKey) {
    if (
      !draft.issuedInvoiceId ||
      draft.issuedInvoiceId !== input.refs.invoiceId ||
      !boundToDelivery(draft, delivery)
    ) {
      return {
        state: "reconcile",
        code: "ERP_WORKFLOW_INVOICE_MAIL_NEEDS_RECONCILIATION",
      };
    }
    const receipt = await emailInvoice(
      tx,
      scope,
      draft.issuedInvoiceId,
      input,
      simulate,
    );
    return { ...receipt, refs: { ...refs, ...receipt.refs } };
  }
  const context = await readInvoiceDraftContext(tx, scope, delivery.id);
  if (
    context.sourceStatus !== "ready" ||
    !exactDraftDelivery(draft, delivery, context)
  ) {
    return waiting("ERP_WORKFLOW_INVOICE_SOURCE_CONFLICT");
  }
  if (!(await checkHandover(tx, actor, delivery.id))) {
    return waiting("ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED", { refs });
  }
  if (input.action === "issue_invoice" && draft.issuedInvoiceId)
    return succeeded(refs);
  // Without a confirmer no external side effect or Finance write may occur.
  // The execution actor can be a Sales/Logistics member without Finance access.
  let confirmer: Scope;
  try {
    confirmer = await confirmationActor(tx, actor, input);
  } catch (error) {
    if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
      throw error;
    return waiting("ERP_WORKFLOW_FINANCE_APPROVER_REQUIRED", { refs });
  }
  if (
    input.action === "email_invoice" &&
    (!draft.issuedInvoiceId ||
      (input.refs.invoiceId && draft.issuedInvoiceId !== input.refs.invoiceId))
  ) {
    return waiting("ERP_WORKFLOW_ISSUED_INVOICE_REQUIRED", { refs });
  }
  const outcome =
    input.action === "issue_invoice"
      ? await issueInvoice(tx, confirmer, draft, input)
      : await emailInvoice(
          tx,
          confirmer,
          draft.issuedInvoiceId!,
          input,
          simulate,
        );
  return { ...outcome, refs: { ...refs, ...outcome.refs } };
}
