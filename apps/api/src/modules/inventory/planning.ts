import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  planningPolicy,
  planningProposal,
  type CreatePlanningProposal,
  type PlanningPolicyInput,
  type PlanningView,
} from "../../../../../packages/schemas/src/inventory-planning.ts";
import { DomainError, audit, hash } from "../../shared.ts";
import {
  registeredInventoryPlanningPurchasing,
  registeredInventoryPlanningSales,
} from "../../platform/modules/contributions.ts";
import { projectDay } from "./article-master.ts";
import { articleOperations } from "./article-policy.ts";
import { calculateInventoryPlan } from "./planning-calculation.ts";
import { requireInventoryAccess } from "./service.ts";
import { eligibleStockSql } from "./stock-balances.ts";
import { effectiveBaseUnit } from "./units.ts";

type Target = { articleId: string; warehouseId: string };
type Proposal = Awaited<
  ReturnType<DbTx["inventoryReplenishmentProposal"]["findFirstOrThrow"]>
>;
const dayMs = 86_400_000;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const targetOf = ({ articleId, warehouseId }: Target) => ({
  articleId,
  warehouseId,
});
function fail(code: string, status = 409): never {
  throw new DomainError(code, status);
}

async function resolveTarget(tx: DbTx, scope: Scope, target: Target) {
  const where = tenant(scope);
  const [article, warehouse] = await Promise.all([
    tx.inventoryArticle.findFirst({
      where: { ...where, id: target.articleId },
    }),
    tx.inventoryWarehouse.findFirst({
      where: {
        ...where,
        id: target.warehouseId,
        active: true,
        type: "standard",
      },
      select: { id: true },
    }),
  ]);
  if (!article || !warehouse) fail("NOT_FOUND", 404);
  const blocker = articleOperations(article).stock;
  if (blocker) fail(blocker);
  const unitCode = effectiveBaseUnit(article);
  if (!unitCode) fail("PLANNING_BASE_UNIT_REQUIRED");
  return unitCode;
}

async function freeStock(tx: DbTx, scope: Scope, target: Target) {
  const [row] = await tx.$queryRaw<{ quantity: bigint }[]>(Prisma.sql`
    SELECT COALESCE(SUM(${eligibleStockSql("stock")}), 0)::bigint AS quantity
    FROM "FinanceStockItem" stock
    JOIN "InventoryStockLocation" bin
      ON (bin."workspaceId", bin."projectId", bin.id)
        = (stock."workspaceId", stock."projectId", stock."stockLocationId")
    WHERE stock."workspaceId" = ${scope.workspaceId}::uuid
      AND stock."projectId" = ${scope.projectId}::uuid
      AND stock."articleId" = ${target.articleId}::uuid
      AND bin."warehouseId" = ${target.warehouseId}::uuid
  `);
  return Number(row!.quantity);
}

function showProposal(row: Proposal, status = row.status) {
  return planningProposal.parse({
    ...row,
    status,
    createdAt: row.createdAt.toISOString(),
  });
}

async function planningSnapshot(tx: DbTx, scope: Scope, target: Target) {
  const unitCode = await resolveTarget(tx, scope, target);
  const where = { ...tenant(scope), ...target };
  const purchasing = registeredInventoryPlanningPurchasing();
  const salesProvider = registeredInventoryPlanningSales();
  const last = await tx.inventoryReplenishmentProposal.findFirst({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const open = await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...where, status: "open" },
  });
  const accepted = open ? null : await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...where, status: "accepted" },
    orderBy: [{ closedAt: "desc" }, { id: "desc" }],
  });
  const acceptedPending = accepted?.purchasingDraftId
    ? (await purchasing?.draftPending(tx, scope, accepted.purchasingDraftId)) !== false
    : false;
  const proposal = open ?? (acceptedPending ? accepted : null);
  const row = await tx.inventoryStockPolicy.findFirst({ where });
  const policy = row?.unitCode === unitCode ? planningPolicy.parse(row) : null;
  const day = await projectDay(tx, scope);
  const until = new Date(`${day}T00:00:00.000Z`);
  const from = new Date(
    until.getTime() - (policy?.salesWindowDays ?? 30) * dayMs,
  );
  const [free, inbound, sales] = await Promise.all([
    freeStock(tx, scope, target),
    purchasing?.inbound(tx, scope, target) ?? null,
    salesProvider?.(tx, scope, { ...target, from, until }) ?? null,
  ]);
  const projection = calculateInventoryPlan({ policy, free, inbound, sales });
  const fingerprint = hash({
    where,
    unitCode,
    policy,
    day,
    free,
    inbound,
    sales,
    suggested: projection.suggested,
  });
  const previewToken =
    projection.suggested !== null && !proposal
      ? hash({ fingerprint, previousId: last?.id ?? null })
      : null;
  const view: PlanningView = {
    ...target,
    unitCode,
    policy,
    free,
    inbound,
    sales,
    ...projection,
    proposal: proposal ? showProposal(proposal) : null,
    purchaseCost: null,
    previewToken,
  };
  return { view, fingerprint, open, policyId: row?.id };
}

export async function inventoryPlanning(
  tx: DbTx,
  scope: Scope,
  target: Target,
) {
  return (await planningSnapshot(tx, scope, target)).view;
}

export async function updatePlanningPolicy(
  tx: DbTx,
  scope: Scope,
  target: Target,
  { version, orderLot, ...fields }: PlanningPolicyInput,
) {
  const unitCode = await resolveTarget(tx, scope, target);
  const where = { ...tenant(scope), ...target };
  const prior = await tx.inventoryStockPolicy.findFirst({ where });
  const currentVersion = prior?.unitCode === unitCode ? prior.version : 0;
  if (currentVersion !== version) fail("PLANNING_POLICY_STALE");
  const data = {
    ...fields,
    orderLot: orderLot ?? null,
    unitCode,
    updatedBy: scope.userId,
  };
  const row = prior
    ? await tx.inventoryStockPolicy.update({
        where: { id: prior.id },
        data: { ...data, version: { increment: 1 } },
      })
    : await tx.inventoryStockPolicy.create({
        data: { ...ids(scope), ...target, ...data },
      });
  await audit(tx, scope, "inventory.planning.policy_saved", row.id, {
    ...target,
    version: row.version,
  });
  return inventoryPlanning(tx, scope, target);
}

export async function createReplenishment(
  tx: DbTx,
  scope: Scope,
  target: Target,
  input: CreatePlanningProposal,
) {
  const where = tenant(scope);
  const requestHash = hash({
    actorId: scope.userId,
    target,
    previewToken: input.previewToken,
  });
  const previous = await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...where, requestId: input.requestId },
  });
  if (previous) {
    if (previous.requestHash !== requestHash) fail("RETRY_CONFLICT");
    return showProposal({ ...previous, purchasingDraftId: null }, "open");
  }
  const { view, fingerprint, open, policyId } = await planningSnapshot(
    tx,
    scope,
    target,
  );
  if (open) {
    const original = open.snapshot as { previewToken?: string };
    if (original.previewToken === input.previewToken) return showProposal(open);
    fail("PLANNING_PROPOSAL_ALREADY_OPEN");
  }
  if (
    !view.previewToken ||
    view.previewToken !== input.previewToken ||
    !view.policy ||
    !policyId ||
    view.suggested === null
  )
    fail("PLANNING_PREVIEW_STALE");
  const row = await tx.inventoryReplenishmentProposal.create({
    data: {
      ...ids(scope),
      ...target,
      policyId,
      policyVersion: view.policy.version,
      quantity: view.suggested,
      unitCode: view.unitCode,
      requestId: input.requestId,
      requestHash,
      snapshot: json({ ...view, fingerprint }),
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.planning.proposal_opened", row.id, target);
  return showProposal(row);
}

export async function dismissReplenishment(
  tx: DbTx,
  scope: Scope,
  target: Target,
  id: string,
) {
  const row = await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...tenant(scope), ...target, id },
  });
  if (!row) fail("NOT_FOUND", 404);
  if (row.status === "dismissed") return showProposal(row);
  if (row.status !== "open") fail("PLANNING_PROPOSAL_CLOSED");
  const closed = await tx.inventoryReplenishmentProposal.update({
    where: { id },
    data: { status: "dismissed", closedAt: new Date(), closedBy: scope.userId },
  });
  await audit(tx, scope, "inventory.planning.proposal_dismissed", id, target);
  return showProposal(closed);
}

/** Purchasing calls this under its project transaction after authorizing the native command. */
export async function readOpenReplenishmentForPurchasing(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await requireInventoryAccess(tx, scope, true);
  const row = await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...tenant(scope), id },
  });
  if (!row) fail("NOT_FOUND", 404);
  if (row.status !== "open") fail("PLANNING_PROPOSAL_CLOSED");
  const target = targetOf(row);
  const { view, fingerprint } = await planningSnapshot(tx, scope, target);
  const snapshot = row.snapshot as { fingerprint?: string };
  if (snapshot.fingerprint !== fingerprint || view.suggested !== row.quantity)
    fail("PLANNING_PREVIEW_STALE");
  return row;
}

export async function adoptReplenishmentToDraft(
  tx: DbTx,
  scope: Scope,
  id: string,
  purchasingDraftId: string,
) {
  const row = await readOpenReplenishmentForPurchasing(tx, scope, id);
  const updated = await tx.inventoryReplenishmentProposal.update({
    where: { id: row.id },
    data: {
      status: "accepted",
      purchasingDraftId,
      closedAt: new Date(),
      closedBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.planning.proposal_accepted", row.id, {
    purchasingDraftId,
  });
  return showProposal(updated);
}

export async function readAcceptedReplenishmentDraft(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await requireInventoryAccess(tx, scope, true);
  const row = await tx.inventoryReplenishmentProposal.findFirst({
    where: { ...tenant(scope), id, status: "accepted" },
    select: { purchasingDraftId: true },
  });
  return row?.purchasingDraftId ?? null;
}
