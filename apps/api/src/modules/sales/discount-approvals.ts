import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDiscountApprovalLine,
  salesDiscountApprovalView,
  salesDiscountRuleInput,
  salesDiscountRuleSettings,
  salesDiscountSource,
  type SalesDiscountApproval,
  type SalesDiscountSource,
} from "../../../../../packages/schemas/src/sales-discount-approval.ts";
import {
  cancelActionRequest,
  consumeActionRequest,
  createActionRequest,
  type ActionDefinition,
  type ActionRequestRow,
} from "../../platform/governance/action-requests.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, data, DomainError, hash } from "../../shared.ts";
import {
  readSalesDiscountSource,
  type SalesDiscountSourceBinding,
} from "./discount-approval-sources.ts";
import { requireModule } from "./gate.ts";
import { SETTINGS, WRITE } from "./permissions.ts";

export const SALES_DISCOUNT_APPROVAL_ACTION = "sales.discount_approval";
const actionKind = "action_requests";
const maxVersion = 2_147_483_647;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const required = () => new DomainError("SALES_DISCOUNT_APPROVAL_REQUIRED", 409);
const stale = () => new DomainError("SALES_DISCOUNT_APPROVAL_STALE", 409);

const discountPayload = z.strictObject({
  workspaceId: z.uuid(),
  projectId: z.uuid(),
  source: salesDiscountSource,
  commercialHash: z.string().regex(/^[0-9a-f]{64}$/),
  reference: z.string().min(1),
  customerName: z.string().min(1).optional(),
  ruleVersion: z.int().positive(),
  thresholdBasisPoints: z.int().min(0).max(10_000),
  lines: z.array(salesDiscountApprovalLine).min(1).max(100),
  requesterUserId: z.string().min(1),
});
type Payload = z.output<typeof discountPayload>;
type Terms = Omit<Payload, "requesterUserId">;
type SourceKey = Pick<SalesDiscountSource, "kind" | "id">;

async function currentRule(tx: DbTx, scope: Scope) {
  return (
    (await tx.salesDiscountApprovalRule.findFirst({
      where: tenant(scope),
      orderBy: { version: "desc" },
      select: { version: true, thresholdBasisPoints: true },
    })) ?? { version: 0, thresholdBasisPoints: null }
  );
}

export async function readSalesDiscountRule(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  return salesDiscountRuleSettings.parse({
    ...(await currentRule(tx, scope)),
    canManage: can(scope, SETTINGS),
  });
}

export async function updateSalesDiscountRule(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  await requireModule(tx, scope);
  authorize(scope, SETTINGS);
  const input = salesDiscountRuleInput.parse(raw);
  const current = await currentRule(tx, scope);
  if (
    input.expectedVersion !== current.version ||
    current.version >= maxVersion
  )
    throw new DomainError("SALES_DISCOUNT_RULE_VERSION_CONFLICT", 409);

  const next = await tx.salesDiscountApprovalRule.create({
    data: {
      id: randomUUID(),
      ...tenant(scope),
      version: current.version + 1,
      thresholdBasisPoints: input.thresholdBasisPoints,
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.discount_rule.changed", next.id, {
    version: next.version,
    thresholdBasisPoints: next.thresholdBasisPoints,
  });
  return salesDiscountRuleSettings.parse({
    version: next.version,
    thresholdBasisPoints: next.thresholdBasisPoints,
    canManage: true,
  });
}

function termsFor(
  scope: Scope,
  binding: SalesDiscountSourceBinding,
  rule: Awaited<ReturnType<typeof currentRule>>,
): Terms | undefined {
  const { thresholdBasisPoints, version } = rule;
  if (thresholdBasisPoints === null) return;
  const lines = binding.lines
    .filter((line) => line.discountBasisPoints > thresholdBasisPoints)
    .map((line) => salesDiscountApprovalLine.parse(line));
  if (!lines.length) return;
  return {
    ...tenant(scope),
    source: salesDiscountSource.parse(binding.source),
    commercialHash: binding.commercialHash,
    reference: binding.reference,
    ...(binding.customerName && { customerName: binding.customerName }),
    ruleVersion: version,
    thresholdBasisPoints,
    lines,
  };
}

function requestPayload(row: ActionRequestRow): Payload | undefined {
  const request = data(row);
  const parsed = discountPayload.safeParse(request.payload);
  if (
    request.actionType !== SALES_DISCOUNT_APPROVAL_ACTION ||
    !parsed.success ||
    request.packageHash !==
      hash({
        actionType: SALES_DISCOUNT_APPROVAL_ACTION,
        payload: parsed.data,
      }) ||
    request.requestedBy?.kind !== "user" ||
    request.requestedBy.userId !== parsed.data.requesterUserId
  )
    return;
  return parsed.data;
}

function identicalTerms(
  { requesterUserId: _actor, ...original }: Payload,
  current: Terms,
) {
  return hash(original) === hash(current);
}

async function memberWithSales(scope: Scope, userId: string) {
  const member = await actorScope(scope.workspaceId, scope.projectId, userId);
  if (!member) return undefined;
  try {
    return moduleScope(member, "sales");
  } catch (error) {
    if (error instanceof DomainError && error.status === 404) return undefined;
    throw error;
  }
}

async function mayUseRequestedApproval(
  scope: Scope,
  row: ActionRequestRow,
  payload: Payload,
) {
  const request = data(row);
  const requester = await memberWithSales(scope, payload.requesterUserId);
  if (!requester || !can(requester, WRITE)) return false;
  if (request.status !== "approved") return true;
  const author = request.decision;
  if (
    author?.channel !== "web" ||
    author.decision !== "approve" ||
    typeof author.userId !== "string" ||
    typeof author.reason !== "string" ||
    !author.reason.trim()
  )
    return false;
  const approver =
    author.userId === requester.userId
      ? requester
      : await memberWithSales(scope, author.userId);
  return Boolean(approver && can(approver, SETTINGS));
}

function matchingSource(payload: Payload, scope: Scope) {
  return (
    payload.workspaceId === scope.workspaceId &&
    payload.projectId === scope.projectId
  );
}

async function revalidateDiscountRequest(
  tx: DbTx,
  scope: Scope,
  payload: Payload,
) {
  await requireModule(tx, scope);
  authorize(scope, SETTINGS);
  if (!matchingSource(payload, scope)) throw stale();
  const requester = await memberWithSales(scope, payload.requesterUserId);
  if (!requester || !can(requester, WRITE)) throw stale();
  await assertCurrentTerms(tx, requester, payload);
}

async function assertCurrentTerms(tx: DbTx, scope: Scope, payload: Payload) {
  const rule = await currentRule(tx, scope);
  if (
    rule.version !== payload.ruleVersion ||
    rule.thresholdBasisPoints !== payload.thresholdBasisPoints
  )
    throw stale();
  let facts: SalesDiscountSourceBinding;
  try {
    facts = await readSalesDiscountSource(tx, scope, payload.source);
  } catch (error) {
    if (
      error instanceof DomainError &&
      [400, 403, 404, 409, 422].includes(error.status)
    )
      throw stale();
    throw error;
  }
  const terms = termsFor(scope, facts, rule);
  if (!terms || !identicalTerms(payload, terms)) throw stale();
}

export const salesDiscountApprovalAction: ActionDefinition<Payload> = {
  riskClass: "W0",
  approvalMode: "approval_required",
  deciderRole: "owner",
  humanOnly: true,
  requiresDecisionReason: true,
  authorizationOnly: true,
  verifyCurrentInInbox: true,
  requires: [],
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  costCeilingMicros: () => 0,
  payload: discountPayload,
  summary: ({
    source,
    reference,
    customerName,
    thresholdBasisPoints,
    lines,
  }) => ({
    operation: {
      kind: "sales_discount_approval",
      sourceKind: source.kind,
      sourceId: source.id,
      sourceVersion: source.version,
      ...(source.kind === "draft_release" &&
        source.destinationKind && {
          destinationKind: source.destinationKind,
        }),
      ...(source.kind === "immediate_sale" && { soldOn: source.soldOn }),
      ...(source.kind === "offer_order" &&
        source.processProfileKind && {
          processProfileKind: source.processProfileKind,
        }),
      reference,
      ...(customerName && { customerName }),
      thresholdBasisPoints,
      lines,
    },
  }),
  revalidate: revalidateDiscountRequest,
  // Only the native release transaction can consume this authorization.
  onApproved: async () => {},
};

function sourceRows(tx: DbTx, scope: Scope, source: SourceKey) {
  return tx.entity.findMany({
    where: {
      ...tenant(scope),
      kind: actionKind,
      AND: [
        {
          data: {
            path: ["actionType"],
            equals: SALES_DISCOUNT_APPROVAL_ACTION,
          },
        },
        { data: { path: ["payload", "source", "kind"], equals: source.kind } },
        { data: { path: ["payload", "source", "id"], equals: source.id } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

const isLive = (request: ReturnType<typeof data>) =>
  Date.parse(String(request.expiresAt)) > Date.now();
const reusable = (request: ReturnType<typeof data>) =>
  request.status === "rejected" ||
  (["pending", "approved"].includes(request.status) && isLive(request));

async function matchedRequest(
  scope: Scope,
  rows: ActionRequestRow[],
  terms: Terms,
) {
  for (const row of rows) {
    const payload = requestPayload(row);
    if (!payload || !identicalTerms(payload, terms)) continue;
    if (
      reusable(data(row)) &&
      (await mayUseRequestedApproval(scope, row, payload))
    )
      return row;
  }
  return undefined;
}

function approvalView(
  scope: Scope,
  terms: Terms,
  status: SalesDiscountApproval["status"],
  row?: ActionRequestRow,
) {
  const pending = status === "pending";
  const request = row && data(row);
  return salesDiscountApprovalView.parse({
    status,
    selector: terms.source,
    thresholdBasisPoints: terms.thresholdBasisPoints,
    ruleVersion: terms.ruleVersion,
    lines: terms.lines,
    canRequest:
      (status === "required" || status === "stale") && can(scope, WRITE),
    request:
      row && request
        ? {
            id: row.id,
            version: row.version,
            packageHash: request.packageHash,
            expiresAt: request.expiresAt,
            canDecide: pending && can(scope, SETTINGS),
            ...(typeof request.decision?.reason === "string" && {
              reason: request.decision.reason,
            }),
          }
        : null,
  });
}

export async function readSalesDiscountApproval(
  tx: DbTx,
  scope: Scope,
  binding: SalesDiscountSourceBinding,
) {
  if (!binding.lines.length) return;
  const terms = termsFor(scope, binding, await currentRule(tx, scope));
  if (!terms) return;
  const rows = await sourceRows(tx, scope, terms.source);
  const matching = await matchedRequest(scope, rows, terms);
  if (matching)
    return approvalView(scope, terms, data(matching).status, matching);
  return rows.length
    ? approvalView(scope, terms, "stale", rows[0])
    : approvalView(scope, terms, "required");
}

async function currentNativeBinding(tx: DbTx, scope: Scope, raw: unknown) {
  await requireModule(tx, scope);
  authorize(scope, WRITE);
  const selector = salesDiscountSource.parse(raw);
  const binding = await readSalesDiscountSource(tx, scope, selector);
  if (binding.source.version !== selector.version) throw stale();
  return binding;
}

export async function previewSalesDiscountApproval(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  const binding = await currentNativeBinding(tx, scope, raw);
  return {
    approval: (await readSalesDiscountApproval(tx, scope, binding)) ?? null,
  };
}

export async function requestSalesDiscountApproval(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  const binding = await currentNativeBinding(tx, scope, raw);
  const terms = termsFor(scope, binding, await currentRule(tx, scope));
  if (!terms)
    throw new DomainError("SALES_DISCOUNT_APPROVAL_NOT_REQUIRED", 409);
  const rows = await sourceRows(tx, scope, terms.source);
  const matching = await matchedRequest(scope, rows, terms);
  if (matching)
    return approvalView(scope, terms, data(matching).status, matching);

  for (const row of rows)
    if (
      requestPayload(row) &&
      ["pending", "approved"].includes(data(row).status)
    )
      await cancelActionRequest(tx, scope, row.id, "sales_discount_superseded");

  const row = await createActionRequest(tx, scope, {
    actionType: SALES_DISCOUNT_APPROVAL_ACTION,
    payload: { ...terms, requesterUserId: scope.userId },
    requestedBy: { kind: "user", userId: scope.userId },
  });
  await audit(tx, scope, "sales.discount_approval.requested", terms.source.id, {
    requestId: row.id,
    sourceKind: terms.source.kind,
    sourceVersion: terms.source.version,
    ruleVersion: terms.ruleVersion,
    lineCount: terms.lines.length,
  });
  return approvalView(scope, terms, "pending", row);
}

/** Only an already validated native release can claim this approval's single use. */
export async function requireSalesDiscountApproval(
  tx: DbTx,
  scope: Scope,
  binding: SalesDiscountSourceBinding,
) {
  if (!binding.lines.length) return;
  const terms = termsFor(scope, binding, await currentRule(tx, scope));
  if (!terms) return;
  const rows = await sourceRows(tx, scope, terms.source);
  const row = await matchedRequest(scope, rows, terms);
  if (!row || data(row).status !== "approved") throw required();
  const { kind, id, version } = terms.source;
  await consumeActionRequest(
    tx,
    scope,
    row.id,
    `sales-discount:${kind}:${id}:${version}`,
    data(row).packageHash,
  );
  await audit(tx, scope, "sales.discount_approval.used", id, {
    requestId: row.id,
    sourceKind: kind,
    sourceVersion: version,
    ruleVersion: terms.ruleVersion,
  });
}

async function revalidatedRequest(
  tx: DbTx,
  scope: Scope,
  row: ActionRequestRow,
) {
  const payload = requestPayload(row);
  if (!payload || !matchingSource(payload, scope)) return;
  const requester = await memberWithSales(scope, payload.requesterUserId);
  if (!requester || !can(requester, WRITE)) return;
  try {
    await assertCurrentTerms(tx, requester, payload);
  } catch (error) {
    if (
      error instanceof DomainError &&
      error.code === "SALES_DISCOUNT_APPROVAL_STALE"
    )
      return;
    throw error;
  }
  return payload;
}

/** One source can have an authored destination different from the order record's default preview. */
export async function readSalesDiscountApprovalForSource(
  tx: DbTx,
  scope: Scope,
  source: SourceKey & { version?: number },
) {
  const rows = await sourceRows(tx, scope, source);
  for (const row of rows) {
    const payload = requestPayload(row);
    if (!payload || !matchingSource(payload, scope)) continue;
    if (data(row).status === "consumed")
      return approvalView(scope, payload, "approved", row);
    if (payload.source.version !== (source.version ?? payload.source.version))
      continue;
    const current = await revalidatedRequest(tx, scope, row);
    if (
      current &&
      reusable(data(row)) &&
      (await mayUseRequestedApproval(scope, row, current))
    )
      return approvalView(scope, current, data(row).status, row);
  }
  return undefined;
}

/** Open and still actionable commercial approvals in the authorized Sales cockpit. */
export async function listOpenSalesDiscountApprovals(tx: DbTx, scope: Scope) {
  const rows = await tx.entity.findMany({
    where: {
      ...tenant(scope),
      kind: actionKind,
      AND: [
        {
          data: {
            path: ["actionType"],
            equals: SALES_DISCOUNT_APPROVAL_ACTION,
          },
        },
        { data: { path: ["status"], equals: "pending" } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const result = [];
  for (const row of rows) {
    if (!isLive(data(row))) continue;
    const payload = await revalidatedRequest(tx, scope, row);
    if (!payload) continue;
    result.push({
      ...approvalView(scope, payload, "pending", row),
      reference: payload.reference,
      ...(payload.customerName && { customerName: payload.customerName }),
    });
  }
  return result;
}
