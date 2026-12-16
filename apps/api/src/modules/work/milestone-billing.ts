import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  formatMicros,
  parseAmount,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  workMilestoneBillingAcceptance,
  workMilestoneBillingApproveInput,
  workMilestoneBillingRevokeInput,
  type WorkMilestoneBillingAcceptance,
  type WorkMilestoneBillingView,
} from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, create, DomainError, hash, update } from "../../shared.ts";
import { registeredSalesMilestoneOrderReference } from "../../platform/modules/contributions.ts";
import { milestoneBillingPilotEnabled } from "../../platform/modules/milestone-billing-pilot.ts";
import { requireWork } from "./gate.ts";
import { WORK_MILESTONE_BILLING_KIND } from "./manifest.ts";
import { WORK_MILESTONE_BILLING_APPROVE, WORK_READ } from "./permissions.ts";
import { workAudience } from "./personal-tasks.ts";

const stored = workMilestoneBillingAcceptance
  .omit({ id: true, version: true })
  .extend({
    requestHash: z.string().regex(/^[a-f0-9]{64}$/u),
  });

type AcceptanceRow = { id: string; version: number; data: unknown };
const select = { id: true, version: true, data: true } as const;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
function requirePilot(s: Scope) {
  if (!milestoneBillingPilotEnabled(s))
    throw new DomainError("WORK_MILESTONE_BILLING_PILOT_UNAVAILABLE", 404);
}

async function sourceAccess(tx: DbTx, caller: Scope) {
  requirePilot(caller);
  const scope = await actorScope(
    caller.workspaceId,
    caller.projectId,
    caller.userId,
  );
  if (!scope) throw new DomainError("NOT_FOUND", 404);
  const work = moduleScope(scope, "work");
  authorize(work, WORK_READ);
  await requireWork(tx, work);
  await workAudience(tx, work);
  return work;
}

const acceptanceWhere = (s: Scope) => ({
  ...tenant(s),
  kind: WORK_MILESTONE_BILLING_KIND,
});
async function acceptanceRow(tx: DbTx, s: Scope, milestoneId: string) {
  return tx.entity.findFirst({
    where: {
      ...acceptanceWhere(s),
      data: { path: ["milestoneId"], equals: milestoneId },
    },
    select,
  });
}

function view(row: AcceptanceRow) {
  const { requestHash: _hash, ...fields } = stored.parse(row.data);
  return workMilestoneBillingAcceptance.parse({
    id: row.id,
    version: row.version,
    ...fields,
  });
}

const milestoneSelect = {
  id: true,
  version: true,
  title: true,
  status: true,
  archivedAt: true,
} as const;
async function milestone(tx: DbTx, s: Scope, id: string) {
  return tx.workMilestone.findFirst({
    where: { ...tenant(s), id },
    select: milestoneSelect,
  });
}

async function lockMilestone(tx: DbTx, s: Scope, id: string) {
  const key = `work:milestone-billing:${s.workspaceId}:${s.projectId}:${id}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  await tx.$queryRaw`
    SELECT id FROM "WorkMilestone"
    WHERE "workspaceId" = ${s.workspaceId}::uuid
      AND "projectId" = ${s.projectId}::uuid AND id = ${id}::uuid
    FOR SHARE
  `;
}

function matches(
  row: Awaited<ReturnType<typeof milestone>>,
  acceptance: WorkMilestoneBillingAcceptance,
) {
  return (
    row?.status === "reached" &&
    !row.archivedAt &&
    row.version === acceptance.milestoneVersion
  );
}

const unavailable = () =>
  new DomainError("WORK_MILESTONE_BILLING_UNAVAILABLE", 409);
const conflict = () => new DomainError("WORK_MILESTONE_BILLING_CONFLICT", 409);

export async function readMilestoneBillingView(
  tx: DbTx,
  s: Scope,
  id: string,
): Promise<WorkMilestoneBillingView> {
  if (!milestoneBillingPilotEnabled(s))
    return {
      active: false,
      canManage: false,
      state: "missing",
      acceptance: null,
    };
  const work = await sourceAccess(tx, s);
  const row = await milestone(tx, work, id);
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const found = await acceptanceRow(tx, work, id);
  const acceptance = found ? view(found) : null;
  let state: WorkMilestoneBillingView["state"] = "missing";
  if (acceptance)
    state =
      acceptance.status === "revoked"
        ? "revoked"
        : matches(row, acceptance)
          ? "approved"
          : "stale";
  return {
    active: true,
    canManage: can(work, WORK_MILESTONE_BILLING_APPROVE),
    state,
    acceptance,
  };
}

export async function readWorkMilestoneBilling(
  tx: DbTx,
  caller: Scope,
  id: string,
  options?: { lock?: true },
) {
  const work = await sourceAccess(tx, caller);
  if (options?.lock) await lockMilestone(tx, work, id);
  const row = await acceptanceRow(tx, work, id);
  if (!row) throw unavailable();
  const acceptance = view(row);
  if (
    acceptance.status !== "approved" ||
    !matches(await milestone(tx, work, id), acceptance)
  )
    throw unavailable();
  return acceptance;
}

export async function listWorkMilestoneBilling(
  tx: DbTx,
  caller: Scope,
  orderId: string,
) {
  const work = await sourceAccess(tx, caller);
  const approved = (
    await tx.entity.findMany({
      where: {
        ...acceptanceWhere(work),
        AND: [
          { data: { path: ["orderId"], equals: orderId } },
          { data: { path: ["status"], equals: "approved" } },
        ],
      },
      select,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 100,
    })
  ).map(view);
  if (!approved.length) return approved;
  const milestones = await tx.workMilestone.findMany({
    where: {
      ...tenant(work),
      id: { in: approved.map(({ milestoneId }) => milestoneId) },
    },
    select: milestoneSelect,
  });
  const byId = new Map(milestones.map((row) => [row.id, row]));
  return approved.filter((item) =>
    matches(byId.get(item.milestoneId) ?? null, item),
  );
}

function versionMatches(current: AcceptanceRow | null, expected: number) {
  if ((current?.version ?? 0) !== expected || expected >= 2_147_483_647)
    throw conflict();
}

export async function approveMilestoneBilling(
  tx: DbTx,
  caller: Scope,
  id: string,
  raw: unknown,
) {
  const work = await sourceAccess(tx, caller);
  authorize(work, WORK_MILESTONE_BILLING_APPROVE);
  const {
    expectedVersion,
    confirmed: _confirmed,
    ...input
  } = workMilestoneBillingApproveInput.parse(raw);
  const micros = parseAmount(input.netAmount, 2);
  if (
    micros <= 0n ||
    input.serviceFrom > input.serviceTo ||
    input.serviceTo > new Date().toISOString().slice(0, 10)
  )
    throw new DomainError("WORK_MILESTONE_BILLING_TERMS_INVALID", 422);
  const netAmount = formatMicros(micros, 2);
  await lockMilestone(tx, work, id);
  const current = await acceptanceRow(tx, work, id);
  const requestHash = hash({
    operation: "approve",
    id,
    expectedVersion,
    actor: work.userId,
    ...input,
    netAmount,
  });
  if (current && stored.parse(current.data).requestHash === requestHash)
    return view(current);

  versionMatches(current, expectedVersion);
  const row = await milestone(tx, work, id);
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== input.milestoneVersion) throw conflict();
  if (row.status !== "reached" || row.archivedAt) throw unavailable();
  const validateOrder = registeredSalesMilestoneOrderReference();
  if (!validateOrder) throw new DomainError("SALES_DISABLED", 404);
  await validateOrder(tx, work, input.orderId);
  const payload = stored.parse({
    ...input,
    milestoneId: id,
    title: row.title,
    netAmount,
    status: "approved",
    approvedBy: work.userId,
    approvedAt: new Date().toISOString(),
    requestHash,
  });
  const saved = current
    ? await update(tx, work, current, payload)
    : await create(tx, work, WORK_MILESTONE_BILLING_KIND, payload);
  await audit(tx, work, "work.milestone_billing.approved", id, {
    acceptanceId: saved.id,
    version: saved.version,
    milestoneVersion: row.version,
    orderId: input.orderId,
  });
  return view(saved);
}

export async function revokeMilestoneBilling(
  tx: DbTx,
  caller: Scope,
  id: string,
  raw: unknown,
) {
  const work = await sourceAccess(tx, caller);
  authorize(work, WORK_MILESTONE_BILLING_APPROVE);
  const input = workMilestoneBillingRevokeInput.parse(raw);
  await lockMilestone(tx, work, id);
  const current = await acceptanceRow(tx, work, id);
  if (!current) throw unavailable();
  const previous = stored.parse(current.data);
  const requestHash = hash({
    operation: "revoke",
    id,
    actor: work.userId,
    ...input,
  });
  if (previous.requestHash === requestHash) return view(current);
  versionMatches(current, input.expectedVersion);
  if (previous.status === "revoked") throw unavailable();
  const saved = await update(tx, work, current, {
    ...previous,
    status: "revoked",
    revokeReason: input.reason,
    requestHash,
  });
  await audit(tx, work, "work.milestone_billing.revoked", id, {
    acceptanceId: saved.id,
    version: saved.version,
  });
  return view(saved);
}
