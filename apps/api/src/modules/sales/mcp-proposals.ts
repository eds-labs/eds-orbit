import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesDeliveryPreviewInput } from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  salesMcpDeliveryApproval,
  salesMcpDraftApproval,
  salesMcpProposalLimit,
} from "../../../../../packages/schemas/src/sales-mcp-approval.ts";
import { salesMcpPricingReceipt } from "../../../../../packages/schemas/src/sales-mcp-pricing.ts";
import {
  salesOrderDraftInput,
  salesOrderDraftLine,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { SALES_PROPOSE_SCOPE } from "../../platform/mcp/scopes.ts";
import { data, DomainError, entity } from "../../platform/shared.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { delegatedExecution } from "../../platform/tasks/delegation.ts";
import {
  approvedOperation,
  type ApprovedRequest,
} from "../../platform/tasks/operation-tools.ts";
import {
  bookDelivery,
  normalizeDeliveryPreview,
  prepareDeliveryPlan,
} from "./delivery-assistant.ts";
import { createOrderDraft, prepareOrderDraftProposal } from "./order-drafts.ts";
import { requireModule } from "./gate.ts";
import { salesPricingRevision } from "./mcp-pricing-proposal.ts";
import { READ, WRITE } from "./permissions.ts";

const uuid = z.uuid().toLowerCase();
const draftFields = salesOrderDraftLine.shape;
const draftLine = z.strictObject({
  id: uuid,
  description: draftFields.description,
  unit: draftFields.unit,
  unitCode: draftFields.unitCode,
  quantity: draftFields.quantity,
  unitNet: draftFields.unitNet,
  taxBasisPoints: draftFields.taxBasisPoints,
  discountBasisPoints: draftFields.discountBasisPoints,
  itemId: uuid.nullable().optional(),
  articleId: uuid.nullable().optional(),
  setLocation: draftFields.setLocation,
});
const nativeDraft = salesOrderDraftInput.omit({
  id: true,
  immediateSale: true,
  terms: true,
});
const draftInput = nativeDraft.extend({
  customerId: uuid,
  lines: z.array(draftLine).min(1).max(salesMcpProposalLimit),
});
const deliveryInput = salesDeliveryPreviewInput.extend({
  orderId: uuid,
  lines: salesDeliveryPreviewInput.shape.lines.max(salesMcpProposalLimit),
});

const saleReceipt = z.strictObject({
  kind: z.enum(["order_draft", "delivery"]),
  id: uuid,
  reference: z.string(),
  orderId: uuid,
});

const draftToolName = "sales_order_draft_propose";
const deliveryToolName = "sales_delivery_propose";

function proposalsEnabled() {
  const config = loadConfig();
  return (
    config.ORBIT_MCP_OAUTH === "true" &&
    config.ORBIT_MCP_GATEWAY === "true" &&
    config.ORBIT_MCP_TASKS === "true" &&
    config.ORBIT_MCP_PROPOSALS === "true"
  );
}

const shared = {
  module: "sales",
  feature: "sales",
  permission: WRITE,
  assistant: false,
  policyRequired: false,
  mcpProjectRequired: true,
  mcpScopes: [SALES_PROPOSE_SCOPE],
  riskClass: "W0",
} as const;

// The approved action UUID is a server-owned, project-scoped native write key.
// A different ActionRequest cannot replay it, and the action and record commit together.
async function approvedSalesContext<T extends z.ZodType>(
  tx: DbTx,
  scope: Scope,
  request: ApprovedRequest | undefined,
  name: string,
  schema: T,
) {
  if (!request || request.mandate || !proposalsEnabled())
    throw new DomainError("ACTION_REQUEST_NOT_APPROVED", 409);
  const row = await entity(
    tx,
    scope,
    "action_requests",
    request.actionRequestId,
  );
  const { actionType, status, payload, requestedBy, decision } = data(row);
  if (
    status !== "approved" ||
    actionType !== `sales.mcp.${name}` ||
    payload?.actorId !== scope.userId ||
    requestedBy?.kind !== "mcp" ||
    requestedBy.userId !== scope.userId ||
    requestedBy.taskId ||
    requestedBy.agentId ||
    decision?.channel !== "web" ||
    decision?.decision !== "approve"
  )
    throw new DomainError("ACTION_REQUEST_NOT_APPROVED", 409);
  return { requestId: row.id, context: schema.parse(payload.approvalContext) };
}

async function checkReceipt(tx: DbTx, scope: Scope, saved: unknown) {
  authorize(scope, READ);
  await requireModule(tx, scope);
  const result = saleReceipt.parse(saved);
  const where = {
    id: result.id,
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
  };
  const found =
    result.kind === "order_draft"
      ? await tx.financeSaleOrder.findFirst({ where, select: { id: true } })
      : await tx.financeDelivery.findFirst({
          where: { ...where, orderId: result.orderId },
          select: { id: true },
        });
  if (!found) throw new DomainError("NOT_FOUND", 404);
  return result;
}

function salesProposal(
  op: Parameters<typeof approvedOperation>[0],
  receipt: z.ZodType = saleReceipt,
) {
  const operation = approvedOperation({ ...op, proposable: proposalsEnabled });
  const { tool } = operation;
  if (!(tool.outputSchema instanceof z.ZodObject))
    throw new Error("Sales proposal output must be an object");
  return {
    ...operation,
    tool: {
      ...tool,
      outputSchema: tool.outputSchema.extend({
        result: receipt.optional(),
      }),
      mcpParameters: op.input.extend({
        idempotencyKey: z.string().min(1).max(128),
      }),
      async execute(
        context: Parameters<typeof tool.execute>[0],
        args: unknown,
      ) {
        if (
          context.channel?.kind !== "mcp" ||
          context.principal ||
          context.agentTask ||
          delegatedExecution.getStore() ||
          !proposalsEnabled()
        )
          throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
        return tool.execute(context, args);
      },
    },
  };
}

const orderDraft = salesProposal({
  ...shared,
  name: draftToolName,
  description:
    "Proposes one unreleased Sales order draft with exact customer, address, currency, quantities, prices and tax. An owner approves the exact draft in Orbit before creation.",
  input: draftInput,
  async approvalContext(tx, scope, raw) {
    const { approvalHash, snapshot, amounts, processProfile } =
      await prepareOrderDraftProposal(tx, scope, nativeDraft.parse(raw));
    return salesMcpDraftApproval.parse({
      kind: "order_draft",
      schemaVersion: 1,
      approvalHash,
      draftVersion: 1,
      processProfile,
      customerId: snapshot.customerId,
      customerName: snapshot.customerName,
      address: snapshot.address,
      currency: snapshot.currency,
      promisedDeliveryOn: snapshot.promisedDeliveryOn ?? null,
      totals: amounts.totals,
      lines: snapshot.lines.map((line, position) => ({
        lineId: line.id,
        description: line.description,
        quantity: line.quantity,
        unit: line.unitSnapshot?.unitCode ?? line.unit,
        unitNet: line.unitNet,
        effectiveUnitNet: amounts.lines[position]!.effectiveUnitNet,
        taxBasisPoints: line.taxBasisPoints,
        discountBasisPoints: line.discountBasisPoints ?? 0,
        itemId: line.itemId ?? null,
        articleId: line.articleId ?? null,
        setLocation: line.setLocation ?? null,
        setVersionId: line.setSnapshot?.versionId ?? null,
        unitConversion: line.unitSnapshot ?? null,
      })),
    });
  },
  summary(_args, context) {
    const parsed = salesMcpDraftApproval.safeParse(context);
    return parsed.success ? { sales: parsed.data } : {};
  },
  async run(tx, scope, args, _requester, request) {
    const { requestId, context } = await approvedSalesContext(
      tx,
      scope,
      request,
      draftToolName,
      salesMcpDraftApproval,
    );
    const draft = await createOrderDraft(
      tx,
      scope,
      { ...args, id: requestId },
      context.approvalHash,
    );
    return saleReceipt.parse({
      kind: "order_draft",
      id: draft.id,
      orderId: draft.id,
      reference: draft.reference,
    });
  },
  executionResult: checkReceipt,
});

const delivery = salesProposal({
  ...shared,
  name: deliveryToolName,
  description:
    "Proposes one partial or remaining delivery for an open order with exact positions, quantities and date. Proposal performs no stock movement. An owner approves the booking in Orbit.",
  input: deliveryInput,
  async approvalContext(tx, scope, raw) {
    const { orderId, ...args } = deliveryInput.parse(raw);
    const input = normalizeDeliveryPreview(args);
    const { order, preview } = await prepareDeliveryPlan(
      tx,
      scope,
      orderId,
      input,
    );
    return salesMcpDeliveryApproval.parse({
      kind: "delivery",
      schemaVersion: 1,
      approvalHash: preview.approvalHash,
      orderId,
      orderReference: preview.orderReference,
      orderVersion: order.version,
      orderRevision: order.orderRevision,
      deliveredOn: preview.deliveredOn,
      destination: preview.destination,
      transport: input.transport ?? null,
      lines: preview.lines.map(
        ({
          lineId,
          description,
          quantity,
          unit,
          additionalReservation,
          remaining,
          physical,
        }) => ({
          lineId,
          description,
          quantity,
          unit: unit ?? null,
          additionalReservation,
          remaining,
          physical,
        }),
      ),
    });
  },
  summary(_args, context) {
    const parsed = salesMcpDeliveryApproval.safeParse(context);
    return parsed.success ? { sales: parsed.data } : {};
  },
  async run(tx, scope, raw, _requester, request) {
    const { requestId, context } = await approvedSalesContext(
      tx,
      scope,
      request,
      deliveryToolName,
      salesMcpDeliveryApproval,
    );
    const { orderId, ...input } = deliveryInput.parse(raw);
    const result = await bookDelivery(
      tx,
      scope,
      orderId,
      {
        ...input,
        externalKey: requestId,
        approvalHash: context.approvalHash,
        confirmed: true,
      },
      { requireNewBooking: true },
    );
    return saleReceipt.parse({
      kind: "delivery",
      id: result.id,
      orderId: result.orderId,
      reference: result.reference,
    });
  },
  executionResult: checkReceipt,
});

const pricingRevision = salesProposal(
  salesPricingRevision,
  salesMcpPricingReceipt,
);
pricingRevision.action.verifyCurrentInInbox = true;

export const salesMcpProposals = [orderDraft, delivery, pricingRevision];
