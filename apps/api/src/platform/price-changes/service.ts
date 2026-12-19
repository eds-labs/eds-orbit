import { randomUUID } from "node:crypto";
import { z } from "zod";
import { withSavepoint, type DbTx, type Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  priceChangeChunk, priceChangeDetail, priceChangeLimit, priceChangePreview, priceChangeReview,
  priceChangeSummary, type PriceChangeSummary,
} from "../../../../../packages/schemas/src/price-changes.ts";
import {
  consumeActionRequest, createActionRequest, decideActionRequest, executableActionRequest,
  type ActionDefinition, type ActionRequestRow,
} from "../governance/action-requests.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { audit, data, DomainError, entity, hash } from "../shared.ts";
import { PriceChangeLineError, type PriceChangeAdapter, type PriceChangeReview } from "./contracts.ts";

type Row = Awaited<ReturnType<DbTx["pricingChangeSet"]["create"]>>;
type StageInput = { input: unknown; fingerprint: string; requestId: string; reason: string };
type RunInput = { fingerprint: string; expectedVersion: number; requestId: string; acceptWarnings?: boolean };
type ChunkResult = { key: string; id: string; version: number } | { error: string };
type ChunkOutcome = { cursor: number; phase: string; results: ChunkResult[] };
type RunReceipt = { id: string; hash: string; response: PriceChangeSummary };
const actionKind = "action_requests";
const scopeOf = ({ workspaceId, projectId }: Scope, adapter: PriceChangeAdapter) =>
  ({ workspaceId, projectId, owner: adapter.owner });
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value ?? null));
const stale = () => new DomainError("PRICE_CHANGE_STALE", 409);
const notFound = () => new DomainError("NOT_FOUND", 404);

export const priceChangeActionType = (owner: PriceChangeAdapter["owner"]) => `${owner}.price_changes`;

const actionPayload = z.strictObject({
  id: z.uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  count: z.int().positive().max(priceChangeLimit),
});

function rows(row: Pick<Row, "reviews">): PriceChangeReview[] {
  return z.array(priceChangeReview).parse(row.reviews);
}

function count(row: Pick<Row, "commands">) {
  return (row.commands as unknown[]).length;
}

type SummaryRow = Pick<Row, "id" | "fingerprint" | "version" | "phase" | "reason" | "createdBy" | "createdAt" | "cursor" | "commands" | "results">;

function view(row: SummaryRow, approval: ActionRequestRow, visible = true) {
  const request = data(approval);
  const phase = row.phase === "staged"
    ? (request.status === "pending" || request.status === "approved") && Date.parse(request.expiresAt) <= Date.now()
      ? "expired"
      : request.status
    : row.phase;
  const results = row.results as { error?: string }[];
  const error = results.at(-1)?.error;
  return priceChangeSummary.parse({
    id: row.id, fingerprint: row.fingerprint, version: row.version, phase,
    reason: visible ? row.reason : "", createdBy: row.createdBy, createdAt: row.createdAt.toISOString(),
    total: count(row), cursor: row.cursor, ...(visible && error && { error }),
    ...(visible && request.decision && {
      decision: { actor: request.decision.userId, reason: request.decision.reason ?? "", at: request.decision.decidedAt },
    }),
  });
}

function visible(scope: Scope) {
  return scope.role === "owner" ? {} : { createdBy: scope.userId };
}

async function change(
  tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, id: string, restricted = true,
) {
  const row = await tx.pricingChangeSet.findFirst({
    where: { ...scopeOf(scope, adapter), id, ...(restricted && visible(scope)) },
  });
  if (!row) throw notFound();
  return row;
}

export async function listPriceChanges(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, page: number, pageSize: number) {
  await adapter.authorizeRead(tx, scope);
  const where = { ...scopeOf(scope, adapter), ...visible(scope) };
  const [total, items] = await Promise.all([
    tx.pricingChangeSet.count({ where }),
    tx.pricingChangeSet.findMany({
      where, skip: (page - 1) * pageSize, take: pageSize,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true, fingerprint: true, version: true, phase: true, reason: true, createdBy: true,
        createdAt: true, cursor: true, commands: true, reviews: true, results: true, actionId: true,
      },
    }),
  ]);
  const actions = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId, projectId: scope.projectId, kind: actionKind,
      id: { in: items.map(({ actionId }) => actionId) },
    },
  });
  const approvals = new Map(actions.map((row) => [row.id, row]));
  const output = [];
  for (const row of items) {
    const approval = approvals.get(row.actionId);
    if (!approval) continue;
    let visible = true;
    try {
      await adapter.authorizeEvidence?.(tx, scope, row.commands as unknown[], rows(row));
    } catch (error) {
      if (!(error instanceof DomainError) || ![403, 404].includes(error.status)) throw error;
      visible = false;
    }
    output.push(view(row, approval, visible));
  }
  return { items: output, total, page, pageSize };
}

export async function readPriceChange(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, id: string) {
  await adapter.authorizeRead(tx, scope);
  const row = await change(tx, scope, adapter, id);
  await adapter.authorizeEvidence?.(tx, scope, row.commands as unknown[], rows(row));
  const approval = await entity(tx, scope, actionKind, row.actionId);
  return priceChangeDetail.parse({
    ...view(row, approval), selection: row.selection, rows: rows(row),
    results: (row.results as { error?: string }[]).filter((entry) => !entry.error),
  });
}

async function evaluate(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, input: unknown) {
  await adapter.authorizePrepare(tx, scope);
  const plan = await adapter.plan(tx, scope, input);
  if (plan.commands.length > priceChangeLimit || Buffer.byteLength(JSON.stringify(plan)) > 1_048_576)
    throw new DomainError("PRICE_CHANGE_LIMIT", 422);
  const commands = [];
  const reviewed: PriceChangeReview[] = [];
  const errors = [...plan.errors];
  const keys = new Set<string>();
  for (const [index, command] of plan.commands.entries()) {
    try {
      const review = priceChangeReview.parse(json(await adapter.review(tx, scope, command)));
      if (keys.has(review.key)) throw new DomainError("PRICE_CHANGE_DUPLICATE_TARGET", 422);
      keys.add(review.key);
      commands.push(command);
      reviewed.push(review);
    } catch (error) {
      if (!(error instanceof DomainError) || error.status >= 500) throw error;
      errors.push({ row: error instanceof PriceChangeLineError ? error.row : plan.rowNumbers?.[index] ?? index + 1, code: error.code });
    }
  }
  const stageable = !errors.length && reviewed.some(({ status }) => status !== "unchanged") &&
    reviewed.every(({ status }) => status !== "blocked");
  const fingerprint = hash({ scope: scopeOf(scope, adapter), input, selection: plan.selection, commands, reviewed, errors });
  return { commands, preview: priceChangePreview.parse({
    selection: plan.selection, fingerprint, rows: reviewed, errors, stageable,
  }) };
}

export async function previewPriceChange(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, input: unknown) {
  return (await evaluate(tx, scope, adapter, input)).preview;
}

export async function stagePriceChange(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, input: StageInput) {
  await adapter.authorizePrepare(tx, scope);
  const owner = scopeOf(scope, adapter);
  const requestHash = hash({ actor: scope.userId, input });
  const existing = await tx.pricingChangeSet.findFirst({ where: { ...owner, requestId: input.requestId } });
  if (existing) {
    if (existing.requestHash !== requestHash) throw new DomainError("RETRY_CONFLICT", 409);
    return readPriceChange(tx, scope, adapter, existing.id);
  }
  const { preview, commands } = await evaluate(tx, scope, adapter, input.input);
  if (preview.fingerprint !== input.fingerprint) throw stale();
  if (!preview.stageable) throw new DomainError("PRICE_CHANGE_NOT_STAGEABLE", 409);
  const id = randomUUID();
  const action = await createActionRequest(tx, scope, {
    actionType: priceChangeActionType(adapter.owner),
    payload: { id, fingerprint: preview.fingerprint, count: commands.length },
    requestedBy: { kind: "user", userId: scope.userId },
  });
  await tx.pricingChangeSet.create({
    data: {
      ...owner, id, actionId: action.id, reason: input.reason, createdBy: scope.userId,
      requestId: input.requestId, requestHash, fingerprint: preview.fingerprint,
      selection: json(preview.selection), commands: json(commands), reviews: json(preview.rows),
    },
  });
  await audit(tx, scope, "pricing.change_staged", id, { owner: adapter.owner, count: commands.length });
  return readPriceChange(tx, scope, adapter, id);
}

async function requesterScope(scope: Scope, adapter: PriceChangeAdapter, row: Row) {
  const requester = await actorScope(scope.workspaceId, scope.projectId, row.createdBy);
  if (!requester) throw stale();
  return moduleScope(requester, adapter.owner);
}

async function revalidate(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, row: Row, from: number, until: number) {
  const requester = await requesterScope(scope, adapter, row);
  await adapter.authorizePrepare(tx, requester);
  const commands = (row.commands as unknown[]).slice(from, until);
  const original = rows(row).slice(from, until);
  for (const [index, command] of commands.entries()) {
    const next = priceChangeReview.parse(json(await adapter.review(tx, requester, command)));
    if (hash(next) !== hash(original[index]) || next.status === "blocked") throw stale();
  }
}

export function priceChangeAction(adapter: PriceChangeAdapter): ActionDefinition<z.output<typeof actionPayload>> {
  return {
    riskClass: "G", approvalMode: "approval_required", deciderRole: "owner", humanOnly: true,
    authorizationOnly: true, requiresDecisionReason: true, requires: [], ttlMs: 7 * 24 * 60 * 60 * 1000,
    payload: actionPayload, costCeilingMicros: () => 0,
    summary: ({ id, count }) => ({ id, count }),
    async revalidate(tx, scope, payload) {
      await adapter.authorizeApprove(tx, scope);
      const row = await change(tx, scope, adapter, payload.id, false);
      if (row.fingerprint !== payload.fingerprint || count(row) !== payload.count || row.phase !== "staged") throw stale();
      await revalidate(tx, scope, adapter, row, 0, count(row));
    },
    async onApproved() {},
  };
}

export async function decidePriceChange(
  tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, id: string,
  input: { fingerprint: string; decision: "approve" | "reject"; reason: string },
) {
  await adapter.authorizeApprove(tx, scope);
  const row = await change(tx, scope, adapter, id, false);
  if (row.fingerprint !== input.fingerprint) throw stale();
  const action = await entity(tx, scope, actionKind, row.actionId);
  await decideActionRequest(tx, scope, action.id, {
    version: action.version, packageHash: data(action).packageHash, decision: input.decision, reason: input.reason,
  });
  return readPriceChange(tx, scope, adapter, id);
}

function nextChunk(row: Row, adapter: PriceChangeAdapter) {
  let total = 0;
  let end = row.cursor;
  const commands = row.commands as unknown[];
  const max = Math.min(row.cursor + (adapter.chunkSize ?? priceChangeChunk), row.cursor + priceChangeChunk, commands.length);
  for (; end < max; end++) {
    const weight = adapter.commandWeight?.(commands[end]) ?? 1;
    if (!Number.isInteger(weight) || weight < 1 || weight > 50)
      throw new DomainError("PRICE_CHANGE_LIMIT", 422);
    if (weight + total > 50) break;
    total += weight;
  }
  return end;
}

export async function runPriceChange(tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, id: string, input: RunInput) {
  await adapter.authorizePublish(tx, scope);
  const row = await change(tx, scope, adapter, id, false);
  await adapter.authorizeEvidence?.(tx, scope, row.commands as unknown[], rows(row));
  const receipts = row.runs as unknown as RunReceipt[];
  const requestHash = hash({ actor: scope.userId, input });
  const prior = receipts.find(({ id }) => id === input.requestId);
  if (prior) {
    if (prior.hash !== requestHash) throw new DomainError("RETRY_CONFLICT", 409);
    return prior.response;
  }
  if (input.fingerprint !== row.fingerprint || input.expectedVersion !== row.version) throw stale();
  if (row.phase === "completed" || row.phase === "blocked") throw new DomainError("PRICE_CHANGE_CLOSED", 409);
  const executionId = `pricing-change:${row.id}`;
  const approval = await executableActionRequest(tx, scope, row.actionId, executionId);
  const end = nextChunk(row, adapter);
  const batch = rows(row).slice(row.cursor, end);
  if (batch.some(({ status }) => status === "warning") && !input.acceptWarnings)
    throw new DomainError("PRICE_CHANGE_WARNING_CONFIRMATION_REQUIRED", 409);

  const outcome = await withSavepoint<ChunkOutcome>(tx, async () => {
    await revalidate(tx, scope, adapter, row, row.cursor, end);
    await consumeActionRequest(tx, scope, row.actionId, executionId, data(approval).packageHash);
    const results = [];
    for (const [offset, review] of batch.entries()) {
      if (review.status === "unchanged") continue;
      const { id, version } = await adapter.apply(
        tx, scope, (row.commands as unknown[])[row.cursor + offset], row.reason, input.acceptWarnings === true,
      );
      results.push({ key: review.key, id, version });
    }
    return { cursor: end, phase: end === count(row) ? "completed" : "partial", results };
  }, (error) => {
    if (!(error instanceof DomainError) || error.status >= 500) throw error;
    return { cursor: row.cursor, phase: "blocked", results: [{ error: error.code }] };
  });
  const updated = {
    ...row, cursor: outcome.cursor, phase: outcome.phase, version: row.version + 1,
    results: json([...(row.results as unknown[]), ...outcome.results]) as Prisma.JsonValue,
  };
  const response = view(updated, approval);
  await tx.pricingChangeSet.update({
    where: { id: row.id },
    data: {
      cursor: updated.cursor, phase: updated.phase, version: updated.version, results: json(updated.results),
      runs: json([...receipts, { id: input.requestId, hash: requestHash, response }]),
    },
  });
  await audit(tx, scope, "pricing.change_batch", row.id, {
    owner: adapter.owner, cursor: updated.cursor, phase: updated.phase, requestId: input.requestId,
  });
  return response;
}

export async function pausePriceChange(
  tx: DbTx, scope: Scope, adapter: PriceChangeAdapter, id: string,
  input: { expectedVersion: number; reason: string },
) {
  await adapter.authorizePublish(tx, scope);
  const row = await change(tx, scope, adapter, id, false);
  if (row.version !== input.expectedVersion) throw stale();
  if (row.phase !== "partial") throw new DomainError("PRICE_CHANGE_NOT_RUNNING", 409);
  const updated = await tx.pricingChangeSet.update({
    where: { id }, data: { phase: "paused", version: row.version + 1 },
  });
  await audit(tx, scope, "pricing.change_paused", id, { reason: input.reason, cursor: updated.cursor });
  return readPriceChange(tx, scope, adapter, id);
}
