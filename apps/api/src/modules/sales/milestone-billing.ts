import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesMilestoneBillingItem,
  salesMilestoneBillingLinkInput,
  workMilestoneBillingAcceptance,
  type SalesMilestoneBillingItem,
  type WorkMilestoneBillingAcceptance,
} from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, create, DomainError, hash, update } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { registeredWorkMilestoneBilling } from "../../platform/modules/contributions.ts";
import { milestoneBillingPilotEnabled } from "../../platform/modules/milestone-billing-pilot.ts";
import { requireModule } from "./gate.ts";
import { salesLineNet } from "./line-amounts.ts";
import { SALES_MILESTONE_BILLING_KIND } from "./manifest.ts";
import { readOrderSource } from "./operations-context.ts";
import { READ, WRITE } from "./permissions.ts";
import { readSalesOrderProcess } from "./process-profiles.ts";
import { readServiceProofs, recordServiceProof } from "./service-proofs.ts";
import { offerSnapshot } from "./service.ts";

const bindData = z.strictObject({
  milestoneId: z.uuid(),
  orderId: z.uuid(),
  serviceProofId: z.uuid(),
  acceptance: workMilestoneBillingAcceptance,
});
type Binding = z.output<typeof bindData>;
type Status = SalesMilestoneBillingItem["status"];
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

const changed = () =>
  new DomainError("SALES_MILESTONE_BILLING_SOURCE_CHANGED", 409);
const ineligible = () =>
  new DomainError("SALES_MILESTONE_BILLING_ORDER_INELIGIBLE", 409);
const unavailable = () =>
  new DomainError("SALES_MILESTONE_BILLING_PILOT_UNAVAILABLE", 404);

function workBilling() {
  const contribution = registeredWorkMilestoneBilling();
  if (!contribution) throw new DomainError("WORK_DISABLED", 404);
  return contribution;
}

function requirePilot(scope: Scope) {
  if (!milestoneBillingPilotEnabled(scope)) throw unavailable();
}

function bindingBy(
  tx: DbTx,
  scope: Scope,
  key: "milestoneId" | "serviceProofId",
  id: string,
) {
  return tx.entity.findFirst({
    where: {
      ...tenant(scope),
      kind: SALES_MILESTONE_BILLING_KIND,
      data: { path: [key], equals: id },
    },
    select: { id: true, version: true, data: true },
  });
}

function projection(
  acceptance: WorkMilestoneBillingAcceptance,
  status: Status,
  serviceProofId?: string,
) {
  return salesMilestoneBillingItem.parse({
    acceptance,
    status,
    ...(serviceProofId && { serviceProofId }),
  });
}

async function consumed(tx: DbTx, scope: Scope, serviceProofId: string) {
  return !!(await tx.salesInvoiceAllocation.findFirst({
    where: { ...tenant(scope), serviceProofId },
    select: { id: true },
  }));
}

async function sourceOrder(tx: DbTx, s: Scope, id: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(s), id },
    select: {
      id: true,
      status: true,
      directFulfillment: true,
      noChargeReplacement: true,
      immediateSale: true,
      releaseVersion: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return order;
}

async function eligibleSource(
  tx: DbTx,
  s: Scope,
  order: Awaited<ReturnType<typeof sourceOrder>>,
) {
  if (
    !order.releaseVersion ||
    order.status !== "open" ||
    order.directFulfillment ||
    order.immediateSale ||
    order.noChargeReplacement ||
    (await readSalesOrderProcess(tx, s, order.id))?.kind !== "service"
  )
    return null;
  const source = await readOrderSource(tx, s, order.id);
  const original = offerSnapshot.parse(source.snapshot);
  if (original.currency !== "EUR" || original.lines.length !== 1) return null;
  const { lines, canRecord } = await readServiceProofs(tx, s, order.id);
  const [sole] = lines;
  if (
    !canRecord ||
    lines.length !== 1 ||
    !sole ||
    compareSalesQuantities(sole.availableToPerform, sole.ordered) !== 0
  )
    return null;
  const sold = await tx.financeSaleLine.findFirst({
    where: { ...tenant(s), id: sole.lineId, orderId: order.id },
    select: { unitNet: true },
  });
  if (!sold) return null;
  const net = salesLineNet(
    "EUR",
    parseAmount(sold.unitNet, "EUR"),
    sole.ordered,
  );
  if (net <= 0n) return null;
  return {
    lineId: sole.lineId,
    quantity: normalizeSalesQuantity(sole.ordered),
    netAmount: formatMicros(net, "EUR"),
  };
}

function matchesCommercialValue(
  acceptance: WorkMilestoneBillingAcceptance,
  netAmount: string,
) {
  return (
    parseAmount(acceptance.netAmount, "EUR") === parseAmount(netAmount, "EUR")
  );
}

function stageRequestId(s: Scope, milestoneId: string) {
  const digest = hash({
    operation: "sales.milestone_billing.link",
    ...tenant(s),
    milestoneId,
  });
  const variant = ((Number.parseInt(digest[16]!, 16) & 3) | 8).toString(16);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${variant}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function pinned(binding: Binding, acceptance: WorkMilestoneBillingAcceptance) {
  return hash(binding.acceptance) === hash(acceptance);
}

function canRebind(
  binding: Binding,
  acceptance: WorkMilestoneBillingAcceptance,
) {
  const prior = binding.acceptance;
  return (
    acceptance.version > prior.version &&
    acceptance.orderId === prior.orderId &&
    acceptance.currency === prior.currency &&
    matchesCommercialValue(acceptance, prior.netAmount) &&
    acceptance.serviceFrom === prior.serviceFrom &&
    acceptance.serviceTo === prior.serviceTo
  );
}

async function currentApproval(tx: DbTx, s: Scope, milestoneId: string) {
  try {
    return await workBilling().read(tx, s, milestoneId);
  } catch (issue) {
    if (
      issue instanceof DomainError &&
      issue.code === "WORK_MILESTONE_BILLING_UNAVAILABLE"
    )
      return null;
    throw issue;
  }
}

export async function readOrderMilestoneBilling(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  authorize(s, READ);
  await requireModule(tx, s);
  const order = await sourceOrder(tx, s, id);
  if (!milestoneBillingPilotEnabled(s)) return { active: false, items: [] };
  const approvals = await workBilling().list(tx, s, id);
  const links = await tx.entity.findMany({
    where: {
      ...tenant(s),
      kind: SALES_MILESTONE_BILLING_KIND,
      data: { path: ["orderId"], equals: id },
    },
    select: { data: true },
  });
  const distinct = new Map(
    links.map(({ data }) => {
      const link = bindData.parse(data);
      return [link.milestoneId, link];
    }),
  );
  const source = approvals.length && (await eligibleSource(tx, s, order));
  const items = await Promise.all(
    approvals.map(async (acceptance) => {
      const binding = distinct.get(acceptance.milestoneId);
      if (!binding) {
        // A prior link to a different order stays reserved to that order.
        const linkedElsewhere = await bindingBy(
          tx,
          s,
          "milestoneId",
          acceptance.milestoneId,
        );
        const eligible =
          !linkedElsewhere &&
          source &&
          matchesCommercialValue(acceptance, source.netAmount) &&
          acceptance.serviceTo <= new Date().toISOString().slice(0, 10);
        return projection(acceptance, eligible ? "available" : "unavailable");
      }
      distinct.delete(acceptance.milestoneId);
      if (await consumed(tx, s, binding.serviceProofId))
        return projection(
          binding.acceptance,
          "invoiced",
          binding.serviceProofId,
        );
      if (pinned(binding, acceptance))
        return projection(acceptance, "linked", binding.serviceProofId);
      return projection(
        acceptance,
        canRebind(binding, acceptance) ? "available" : "unavailable",
      );
    }),
  );
  for (const binding of distinct.values()) {
    // Recheck the Work source before exposing a historic binding.
    let current: WorkMilestoneBillingAcceptance | null;
    try {
      current = await currentApproval(tx, s, binding.milestoneId);
    } catch (issue) {
      if (issue instanceof DomainError && [403, 404].includes(issue.status))
        continue;
      throw issue;
    }
    if (current && current.orderId !== id) continue;
    items.push(
      projection(
        binding.acceptance,
        (await consumed(tx, s, binding.serviceProofId))
          ? "invoiced"
          : "unavailable",
        binding.serviceProofId,
      ),
    );
  }
  return { active: true, items };
}

export async function linkOrderMilestoneBilling(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  authorize(s, WRITE);
  await requireModule(tx, s);
  requirePilot(s);
  const input = salesMilestoneBillingLinkInput.parse(raw);
  const acceptance = await workBilling().read(tx, s, input.milestoneId, {
    lock: true,
  });
  if (acceptance.orderId !== id || acceptance.milestoneId !== input.milestoneId)
    throw new DomainError("NOT_FOUND", 404);
  if (acceptance.version !== input.acceptanceVersion) throw changed();
  const key = `sales:milestone-billing:${s.workspaceId}:${s.projectId}:${input.milestoneId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const order = await sourceOrder(tx, s, id);
  const existing = await bindingBy(tx, s, "milestoneId", input.milestoneId);
  if (existing) {
    const binding = bindData.parse(existing.data);
    if (binding.orderId !== id) throw changed();
    const used = await consumed(tx, s, binding.serviceProofId);
    if (pinned(binding, acceptance))
      return projection(
        acceptance,
        used ? "invoiced" : "linked",
        binding.serviceProofId,
      );
    if (used || !canRebind(binding, acceptance)) throw changed();
    await update(tx, s, existing, { ...binding, acceptance });
    await audit(tx, s, "sales.milestone_billing.rebound", id, {
      milestoneId: input.milestoneId,
      acceptanceId: acceptance.id,
      acceptanceVersion: acceptance.version,
      serviceProofId: binding.serviceProofId,
    });
    return projection(acceptance, "linked", binding.serviceProofId);
  }
  const eligible = await eligibleSource(tx, s, order);
  if (!eligible) throw ineligible();
  if (!matchesCommercialValue(acceptance, eligible.netAmount))
    throw new DomainError("SALES_MILESTONE_BILLING_AMOUNT_MISMATCH", 409);

  const proof = await recordServiceProof(tx, s, id, {
    requestId: stageRequestId(s, input.milestoneId),
    lineId: eligible.lineId,
    quantity: eligible.quantity,
    performedOn: acceptance.serviceTo,
  });
  const binding = bindData.parse({
    milestoneId: acceptance.milestoneId,
    orderId: id,
    serviceProofId: proof.id,
    acceptance,
  });
  await create(tx, s, SALES_MILESTONE_BILLING_KIND, binding);
  await audit(tx, s, "sales.milestone_billing.linked", id, {
    milestoneId: acceptance.milestoneId,
    acceptanceId: acceptance.id,
    acceptanceVersion: acceptance.version,
    serviceProofId: proof.id,
  });
  return projection(acceptance, "linked", proof.id);
}

/** Native invoice draft and issuance source guard. Historical issued invoices retain their own copy. */
export async function verifiedMilestoneInvoiceSource(
  tx: DbTx,
  s: Scope,
  proof: { id: string; orderId: string; performedOn: Date },
  options?: { lock?: true },
) {
  const row = await bindingBy(tx, s, "serviceProofId", proof.id);
  if (!row) return undefined;
  requirePilot(s);
  const binding = bindData.parse(row.data);
  const current = await workBilling().read(tx, s, binding.milestoneId, options);
  if (
    !pinned(binding, current) ||
    binding.orderId !== proof.orderId ||
    current.serviceTo !== proof.performedOn.toISOString().slice(0, 10)
  )
    throw changed();
  return binding.acceptance;
}

export async function readDraftMilestoneBilling(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  authorize(s, READ);
  await requireModule(tx, s);
  const draft = await tx.salesInvoiceDraft.findFirst({
    where: { ...tenant(s), id },
    select: { serviceProofId: true, issuedInvoiceId: true, snapshot: true },
  });
  if (!draft) throw new DomainError("NOT_FOUND", 404);
  if (!milestoneBillingPilotEnabled(s)) return { active: false, item: null };
  if (!draft.serviceProofId) return { active: true, item: null };
  const row = await bindingBy(tx, s, "serviceProofId", draft.serviceProofId);
  if (!row) return { active: true, item: null };
  const binding = bindData.parse(row.data);
  const current = await currentApproval(tx, s, binding.milestoneId);
  const document = z
    .object({ milestoneBilling: workMilestoneBillingAcceptance.optional() })
    .parse(draft.snapshot);
  const accepted = document.milestoneBilling ?? binding.acceptance;
  const status =
    draft.issuedInvoiceId || (await consumed(tx, s, binding.serviceProofId))
      ? "invoiced"
      : current && pinned(binding, current) && hash(accepted) === hash(current)
        ? "linked"
        : "unavailable";
  return {
    active: true,
    item: projection(accepted, status, binding.serviceProofId),
  };
}
