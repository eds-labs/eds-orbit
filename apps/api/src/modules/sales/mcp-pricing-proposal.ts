import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { priceChangeReason } from "../../../../../packages/schemas/src/price-changes.ts";
import {
  salesMcpPricingApproval,
  salesMcpPricingReceipt,
} from "../../../../../packages/schemas/src/sales-mcp-pricing.ts";
import {
  salesPositiveDecimal,
  salesPriceCurrency,
  salesPriceDay,
  salesPriceListInput,
  salesPriceRuleInput,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { SALES_PRICING_PROPOSE_SCOPE } from "../../platform/mcp/scopes.ts";
import type { approvedOperation } from "../../platform/tasks/operation-tools.ts";
import { data, DomainError, entity, hash } from "../../platform/shared.ts";
import { PRICING_APPROVE } from "./permissions.ts";
import { salesPriceChangeAdapter as native } from "./price-change-adapter.ts";
import { currentRule, listAt } from "./pricing-store.ts";

const name = "sales_price_revision_propose";
const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const fixed = z.strictObject({
  ruleId: uuid,
  expectedVersion: version.nullable(),
  articleId: uuid,
  listId: uuid,
  currency: salesPriceCurrency,
  unitCode: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
  net: salesPositiveDecimal,
  validFrom: salesPriceDay,
  validUntil: salesPriceDay.nullable(),
});
const rename = z.strictObject({
  listId: uuid,
  expectedVersion: version,
  name: salesPriceListInput.shape.name,
  validFrom: salesPriceDay,
});
const inputSchema = z
  .strictObject({
    fixedPrice: fixed.optional(),
    renameList: rename.optional(),
    reason: priceChangeReason,
  })
  .refine((value) => Boolean(value.fixedPrice) !== Boolean(value.renameList), {
    message: "Supply exactly one fixed price or price list revision",
  });

const stale = () => new DomainError("PRICE_CHANGE_STALE", 409);
const unavailable = () =>
  new DomainError("MCP_PRICE_REVISION_REVIEW_REQUIRED", 409);
const tenant = (scope: Scope) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
});

async function preview(tx: DbTx, scope: Scope, raw: unknown) {
  await native.authorizePrepare(tx, scope);
  await native.authorizeApprove(tx, scope);
  const input = inputSchema.parse(raw);
  const requestId = randomUUID();
  const common = { schemaVersion: 1, reason: input.reason };
  if (input.fixedPrice) {
    const { net, ...target } = input.fixedPrice;
    const current = await currentRule(tx, scope, target.ruleId, false);
    if ((current?.version ?? null) !== target.expectedVersion) throw stale();
    if (
      current &&
      (current.archived ||
        current.value.kind !== "price" ||
        current.value.channelId ||
        current.value.campaign ||
        current.value.combinable ||
        current.value.convert ||
        current.value.tiers?.length ||
        current.value.quantityDiscounts?.length ||
        current.value.combineQuantityDiscount)
    )
      throw unavailable();
    const change = salesPriceRuleInput.parse({
      ...target,
      scope: "list",
      priority: current?.priority ?? 0,
      customerId: null,
      groupId: null,
      archived: false,
      value: {
        kind: "price",
        net,
        campaign: false,
        combinable: false,
        convert: false,
      },
      requestId,
    });
    const command = { kind: "rule", change };
    const review = await native.review(tx, scope, command);
    await native.authorizeEvidence?.(tx, scope, [command], [review]);
    if (review.status !== "ready") throw unavailable();
    const { requestId: _requestId, ...rule } = change;
    return salesMcpPricingApproval.parse({
      ...common,
      kind: "fixed_price",
      rule,
      before: current
        ? { id: current.id, version: current.version, value: review.before }
        : null,
      fingerprint: hash({
        project: tenant(scope),
        rule,
        review,
        reason: input.reason,
      }),
    });
  }
  const target = input.renameList!;
  const current = await listAt(tx, scope, target.listId);
  if (!current) throw new DomainError("NOT_FOUND", 404);
  if (current.version !== target.expectedVersion) throw stale();
  if (current.archived) throw unavailable();
  const change = salesPriceListInput.parse({
    ...target,
    code: current.code,
    currency: current.currency,
    standard: current.standard,
    validUntil: current.validUntil,
    archived: current.archived,
    requestId,
  });
  const review = await native.review(tx, scope, { kind: "list", change });
  if (review.status !== "ready") throw unavailable();
  const { requestId: _requestId, ...list } = change;
  return salesMcpPricingApproval.parse({
    ...common,
    kind: "price_list",
    list,
    before: { id: current.id, version: current.version, value: current.name },
    fingerprint: hash({
      project: tenant(scope),
      list,
      review,
      reason: input.reason,
    }),
  });
}

export const salesPricingRevision: Parameters<typeof approvedOperation>[0] = {
  module: "sales",
  feature: "sales",
  name,
  permission: PRICING_APPROVE,
  policyRequired: false,
  assistant: false,
  mcpProjectRequired: true,
  mcpScopes: [SALES_PRICING_PROPOSE_SCOPE],
  riskClass: "W0",
  description:
    "Proposes one simple fixed-price revision in a Sales price list or one price-list rename with exact target IDs, validity, expected version and reason. Complex rules, archives and policy overrides use the native editors.",
  input: inputSchema,
  approvalContext: preview,
  async revalidateContext(tx, scope, raw, saved) {
    const approved = salesMcpPricingApproval.parse(saved);
    const fresh = await preview(tx, scope, raw);
    if (fresh.fingerprint !== approved.fingerprint) throw stale();
  },
  summary(_args, context) {
    const result = salesMcpPricingApproval.safeParse(context);
    return result.success ? { pricing: result.data } : {};
  },
  async run(tx, scope, _raw, requester, request) {
    if (
      !request ||
      request.mandate ||
      requester?.kind !== "mcp" ||
      requester.userId !== scope.userId ||
      requester.taskId
    ) {
      throw new DomainError("ACTION_REQUEST_NOT_APPROVED", 409);
    }
    const row = await entity(
      tx,
      scope,
      "action_requests",
      request.actionRequestId,
    );
    const state = data(row);
    if (
      state.actionType !== `sales.mcp.${name}` ||
      state.status !== "approved" ||
      state.decision?.channel !== "web" ||
      state.decision?.decision !== "approve" ||
      state.payload.actorId !== scope.userId
    ) {
      throw new DomainError("ACTION_REQUEST_NOT_APPROVED", 409);
    }
    const approved = salesMcpPricingApproval.parse(request.approvalContext);
    const command =
      approved.kind === "fixed_price"
        ? { kind: "rule", change: { ...approved.rule, requestId: row.id } }
        : { kind: "list", change: { ...approved.list, requestId: row.id } };
    await native.authorizePublish(tx, scope);
    const revision = await native.apply(
      tx,
      scope,
      command,
      approved.reason,
      false,
    );
    return salesMcpPricingReceipt.parse({
      kind: approved.kind,
      id: revision.id,
      version: revision.version,
    });
  },
  async executionResult(tx, scope, saved) {
    await native.authorizeRead(tx, scope);
    return salesMcpPricingReceipt.parse(saved);
  },
};
