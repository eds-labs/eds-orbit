import { randomUUID } from "node:crypto";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  customerReplacement,
  customerReplacementApproval,
  customerReplacementContext,
  customerReplacementPreview,
  customerReplacementProposal,
} from "../../../../../packages/schemas/src/customer-return-replacement.ts";
import { z } from "zod";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertCustomerReplacementSalesWrite,
  canApproveCustomerReplacement,
  canCombineCustomerReplacement,
  createCustomerReplacement,
  prepareCustomerReplacement,
  readCustomerReplacementFinancialState,
  readCustomerReplacementOrder,
  readCustomerReplacementOrderReferences,
} from "../sales/contract.ts";
import { requireModule } from "./gate.ts";
import { READ, WRITE } from "./permissions.ts";
import { assertReturnLogisticsWrite } from "./return-inspection.ts";
import { shipment } from "./service.ts";
import { managedDispatched } from "./shipment-modes.ts";

const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const invalidSource = () =>
  new DomainError("RETURN_REPLACEMENT_INSPECTION_REQUIRED", 409);
const exceedsInspected = () =>
  new DomainError("RETURN_REPLACEMENT_QUANTITY_EXCEEDED", 409);
const incompatibleResolution = () =>
  new DomainError("RETURN_REPLACEMENT_RESOLUTION_CONFLICT", 409);

type Proposal = z.output<typeof customerReplacementProposal>;
type Replacement = Prisma.LogisticsReturnReplacementGetPayload<
  Record<never, never>
>;
type ReturnCase = { id: string; externalKey: string; originShipmentId: string };

async function caseReference(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<ReturnCase> {
  const row = await tx.financeReturnCase.findFirst({
    where: { ...scopedTo(scope), id: id.toLowerCase() },
    select: { id: true, externalKey: true, originShipmentId: true },
  });
  if (!row) throw missing();
  return row;
}

const replacementSource = (row: Replacement) => ({
  id: row.id,
  returnCaseId: row.returnCaseId,
  dispositionLineId: row.dispositionLineId,
  originalDeliveryId: row.originalDeliveryId,
  originalOrderId: row.originalOrderId,
  originalOrderLineId: row.originalOrderLineId,
  originalOrderRevision: row.originalOrderRevision,
  quantity: row.quantity,
  unitCode: row.unitCode,
  replacementOrderId: row.replacementOrderId,
  replacementOrderLineId: row.replacementOrderLineId,
  resolution: row.resolution,
  reason: row.reason,
  approvedAt: row.approvedAt.toISOString(),
});

async function replacementView(
  tx: DbTx,
  scope: Scope,
  row: Replacement,
  returnReference: string,
  originalOrderReference: string,
  currentFulfillment: boolean,
) {
  return customerReplacement.parse({
    ...replacementSource(row),
    returnReference,
    originalOrderReference,
    fulfillment: currentFulfillment
      ? await readCustomerReplacementOrder(
          tx,
          scope,
          row.replacementOrderId,
          row.replacementOrderLineId,
        )
      : null,
  });
}

function totalsByDisposition(approvals: readonly Replacement[]) {
  const totals = new Map<string, number>();
  for (const { dispositionLineId, quantity } of approvals)
    totals.set(
      dispositionLineId,
      (totals.get(dispositionLineId) ?? 0) + quantity,
    );
  return totals;
}

/** Physical eligibility is a Logistics read; commercial references require Sales access. */
export async function readReturnReplacementContext(
  tx: DbTx,
  scope: Scope,
  value: string | ReturnCase,
) {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw missing();
  const effective = moduleScope(actor, "logistics");
  authorize(effective, READ);
  const record =
    typeof value === "string" ? await caseReference(tx, scope, value) : value;
  const where = { ...scopedTo(scope), returnCaseId: record.id };
  const [claims, inspections, decisions, replacements, salesWrite] =
    await Promise.all([
      tx.logisticsReturnLine.findMany({
        where,
        select: { id: true, lineId: true, description: true, unitCode: true },
      }),
      tx.logisticsReturnDisposition.findMany({
        where,
        select: { id: true, decidedAt: true },
      }),
      tx.logisticsReturnDispositionLine.findMany({
        where,
        orderBy: [{ dispositionId: "asc" }, { id: "asc" }],
        select: {
          id: true,
          dispositionId: true,
          returnLineId: true,
          quantity: true,
          result: true,
        },
      }),
      tx.logisticsReturnReplacement.findMany({
        where,
        orderBy: [{ approvedAt: "desc" }, { id: "desc" }],
      }),
      can(effective, WRITE) ? canApproveCustomerReplacement(tx, scope) : false,
    ]);
  const totals = totalsByDisposition(replacements);
  const inspectedAt = new Map(
    inspections.map(({ id, decidedAt }) => [id, decidedAt.toISOString()]),
  );
  const claimed = new Map(claims.map((line) => [line.id, line]));
  const references = await readCustomerReplacementOrderReferences(
    tx,
    scope,
    replacements.map(({ originalOrderId }) => originalOrderId),
  );
  const approvals = await Promise.all(
    replacements.flatMap((row) => {
      const originalOrderReference = references.get(row.originalOrderId);
      return originalOrderReference
        ? [
            replacementView(
              tx,
              scope,
              row,
              record.externalKey,
              originalOrderReference,
              true,
            ),
          ]
        : [];
    }),
  );
  return customerReplacementContext.parse({
    canApprove: salesWrite,
    canCombine: salesWrite && (await canCombineCustomerReplacement(tx, scope)),
    eligible: decisions.flatMap(
      ({ id, dispositionId, returnLineId, quantity, result }) => {
        const claim = claimed.get(returnLineId);
        if (!claim) return [];
        return [
          {
            dispositionLineId: id,
            lineId: claim.lineId,
            description: claim.description,
            unitCode: claim.unitCode,
            inspectedQuantity: quantity,
            availableQuantity: quantity - (totals.get(id) ?? 0),
            inspectionResult: result,
            inspectedAt: inspectedAt.get(dispositionId),
          },
        ];
      },
    ),
    approvals,
  });
}

/** Sales may query immutable owner approvals for one of its scoped order records. */
export async function readSalesCustomerReplacementLinks(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  try {
    await requireModule(tx, scope);
    const actor = await actorScope(
      scope.workspaceId,
      scope.projectId,
      scope.userId,
    );
    if (!actor) throw missing();
    authorize(moduleScope(actor, "logistics"), READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return [];
    throw error;
  }
  const tenant = scopedTo(scope);
  const approvals = await tx.logisticsReturnReplacement.findMany({
    where: {
      ...tenant,
      OR: [{ originalOrderId: orderId }, { replacementOrderId: orderId }],
    },
    orderBy: [{ approvedAt: "desc" }, { id: "desc" }],
  });
  if (!approvals.length) return [];
  const returnCases = await tx.financeReturnCase.findMany({
    where: {
      ...tenant,
      id: { in: approvals.map(({ returnCaseId }) => returnCaseId) },
    },
    select: { id: true, externalKey: true },
  });
  const references = new Map(
    returnCases.map(({ id, externalKey }) => [id, externalKey]),
  );
  return approvals.flatMap((row) => {
    const returnReference = references.get(row.returnCaseId);
    return returnReference
      ? [{ ...replacementSource(row), returnReference }]
      : [];
  });
}

/** A durable replacement-only policy still applies if Logistics is later disabled. */
export async function hasExclusiveCustomerReplacement(
  tx: DbTx,
  scope: Scope,
  lines: readonly { deliveryId: string; lineId: string }[],
) {
  if (!lines.length) return [];
  return tx.logisticsReturnReplacement.findMany({
    where: {
      ...scopedTo(scope),
      resolution: "replacement_only",
      OR: lines.map(({ deliveryId, lineId }) => ({
        originalDeliveryId: deliveryId,
        originalOrderLineId: lineId,
      })),
    },
    distinct: ["originalDeliveryId", "originalOrderLineId"],
    select: { originalDeliveryId: true, originalOrderLineId: true },
  });
}

async function prepare(
  tx: DbTx,
  scope: Scope,
  record: ReturnCase,
  proposal: Proposal,
) {
  const tenant = scopedTo(scope);
  const where = { ...tenant, returnCaseId: record.id };
  const [disposition, approvals] = await Promise.all([
    tx.logisticsReturnDispositionLine.findFirst({
      where: { ...where, id: proposal.dispositionLineId },
      select: { returnLineId: true, quantity: true },
    }),
    tx.logisticsReturnReplacement.aggregate({
      where: { ...where, dispositionLineId: proposal.dispositionLineId },
      _sum: { quantity: true },
    }),
  ]);
  if (!disposition) throw invalidSource();
  const remaining = disposition.quantity - (approvals._sum.quantity ?? 0);
  if (proposal.quantity > remaining) throw exceedsInspected();

  const [claim, origin] = await Promise.all([
    tx.logisticsReturnLine.findFirst({
      where: { ...where, id: disposition.returnLineId },
      select: { lineId: true, unitCode: true, originShipmentId: true },
    }),
    shipment(tx, scope, record.originShipmentId),
  ]);
  const handedOverManagedParcel =
    origin.bookingState === managedDispatched &&
    origin.cancellationState === "active" &&
    origin.handedOverAt !== null;
  if (
    !claim ||
    claim.originShipmentId !== origin.id ||
    origin.originShipmentId ||
    (origin.bookingState !== "booked" && !handedOverManagedParcel)
  )
    throw invalidSource();

  const [prepared, financialConflict, incompatible] = await Promise.all([
    prepareCustomerReplacement(tx, scope, {
      deliveryId: origin.deliveryId,
      lineId: claim.lineId,
      quantity: proposal.quantity,
    }),
    readCustomerReplacementFinancialState(tx, scope, {
      deliveryId: origin.deliveryId,
      lineId: claim.lineId,
      resolution: proposal.resolution,
    }),
    tx.logisticsReturnReplacement.findFirst({
      where: {
        ...tenant,
        originalDeliveryId: origin.deliveryId,
        originalOrderLineId: claim.lineId,
        resolution: { not: proposal.resolution },
      },
      select: { id: true },
    }),
  ]);
  if (incompatible) throw incompatibleResolution();

  const approvalHash = hash({
    operation: "logistics.customer_replacement.preview",
    ...where,
    actor: scope.userId,
    proposal,
    remaining,
    financialConflict,
    originalDeliveryId: origin.deliveryId,
    shipmentId: origin.id,
    originalOrderId: prepared.originalOrderId,
    originalOrderLineId: prepared.originalOrderLineId,
    originalOrderRevision: prepared.originalOrderRevision,
    commercialQuantity: prepared.commercialQuantity,
    commercialUnitCode: prepared.commercialUnitCode,
  });
  return {
    preview: customerReplacementPreview.parse({
      ...proposal,
      approvalHash,
      originalOrderId: prepared.originalOrderId,
      originalOrderReference: prepared.originalOrderReference,
      financialConflict,
    }),
    prepared,
    originalDeliveryId: origin.deliveryId,
    unitCode: claim.unitCode ?? prepared.commercialUnitCode,
  };
}

export async function previewReturnReplacement(
  tx: DbTx,
  scope: Scope,
  returnCaseId: string,
  raw: unknown,
) {
  await assertReturnLogisticsWrite(tx, scope);
  await assertCustomerReplacementSalesWrite(tx, scope);
  const record = await caseReference(tx, scope, returnCaseId);
  return (
    await prepare(tx, scope, record, customerReplacementProposal.parse(raw))
  ).preview;
}

/** Approval and native order creation share the scoped project transaction. */
export async function approveReturnReplacement(
  tx: DbTx,
  scope: Scope,
  returnCaseId: string,
  raw: unknown,
) {
  await assertReturnLogisticsWrite(tx, scope);
  const salesScope = await assertCustomerReplacementSalesWrite(tx, scope);
  const record = await caseReference(tx, scope, returnCaseId);
  const { requestId, approvalHash, confirmed, ...proposal } =
    customerReplacementApproval.parse(raw);
  if (
    proposal.resolution === "replacement_and_correction" &&
    !(await canCombineCustomerReplacement(tx, scope))
  )
    throw new DomainError("FORBIDDEN", 403);
  const tenant = scopedTo(scope);
  const requestHash = hash({
    operation: "logistics.customer_replacement.approve",
    ...tenant,
    actor: scope.userId,
    returnCaseId: record.id,
    proposal,
    approvalHash,
    confirmed,
  });
  const replay = await tx.logisticsReturnReplacement.findFirst({
    where: { ...tenant, requestId },
  });
  if (replay) {
    if (replay.returnCaseId !== record.id || replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    const references = await readCustomerReplacementOrderReferences(tx, scope, [
      replay.originalOrderId,
    ]);
    const reference = references.get(replay.originalOrderId);
    if (!reference) throw missing();
    return replacementView(
      tx,
      scope,
      replay,
      record.externalKey,
      reference,
      false,
    );
  }

  const prepared = await prepare(tx, scope, record, proposal);
  if (prepared.preview.approvalHash !== approvalHash)
    throw new DomainError("RETURN_REPLACEMENT_APPROVAL_CONFLICT", 409);
  if (
    proposal.resolution === "replacement_only" &&
    prepared.preview.financialConflict
  )
    throw new DomainError("RETURN_REPLACEMENT_CORRECTION_CONFLICT", 409);

  const id = randomUUID();
  const order = await createCustomerReplacement(tx, salesScope, {
    replacementId: id,
    prepared: prepared.prepared,
  });
  const replacement = await tx.logisticsReturnReplacement.create({
    data: {
      ...tenant,
      id,
      returnCaseId: record.id,
      requestId,
      requestHash,
      dispositionLineId: proposal.dispositionLineId,
      originalDeliveryId: prepared.originalDeliveryId,
      originalOrderId: prepared.prepared.originalOrderId,
      originalOrderLineId: prepared.prepared.originalOrderLineId,
      originalOrderRevision: prepared.prepared.originalOrderRevision,
      replacementOrderId: order.replacementOrderId,
      replacementOrderLineId: order.replacementOrderLineId,
      unitCode: prepared.unitCode,
      quantity: proposal.quantity,
      reason: proposal.reason,
      resolution: proposal.resolution,
      approvedBy: scope.userId,
    },
  });
  await audit(tx, scope, "shipping.return_replacement_approved", record.id, {
    replacementId: replacement.id,
    replacementOrderId: replacement.replacementOrderId,
    quantity: replacement.quantity,
    resolution: replacement.resolution,
  });
  return replacementView(
    tx,
    scope,
    replacement,
    record.externalKey,
    prepared.preview.originalOrderReference,
    false,
  );
}
