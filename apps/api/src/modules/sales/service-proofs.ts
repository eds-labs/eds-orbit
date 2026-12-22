import { randomUUID } from "node:crypto";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
  subtractSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesLineUnit,
  salesQuantitySnapshot,
} from "../../../../../packages/schemas/src/sales-line.ts";
import {
  salesServiceProofInput,
  salesServiceProofsView,
  salesServiceProofView,
} from "../../../../../packages/schemas/src/sales-service-proof.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { orderSource } from "./operations-context.ts";
import { assertNoOrderAdvanceForAlternateFulfillment } from "./order-advances.ts";
import { offerSnapshot } from "./service.ts";
import { readSalesOrderProcess } from "./process-profiles.ts";

type Quantity = SalesQuantity | { toString(): string };
type ServiceLine = {
  itemId: string | null;
  setSnapshot: unknown;
  unitSnapshot?: unknown;
};

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const lineSelect = {
  id: true,
  itemId: true,
  setSnapshot: true,
  unitSnapshot: true,
  description: true,
  articleName: true,
  quantity: true,
  reserved: true,
  delivered: true,
  performed: true,
  canceled: true,
  sourceDraftLineId: true,
  sourceOfferLineId: true,
} as const satisfies Prisma.FinanceSaleLineSelect;

export const serviceProofTimeUnitCodes = [
  "h",
  "hr",
  "hour",
  "hours",
  "std",
  "stunde",
  "stunden",
  "min",
  "minute",
  "minutes",
  "minuten",
  "day",
  "days",
  "tag",
  "tage",
];

export function requiresServiceProof(
  performed: Quantity,
  unitCode: string | undefined,
  serviceDestination: boolean,
) {
  return (
    compareSalesQuantities(performed, 0) > 0 ||
    Boolean(
      unitCode &&
      (serviceDestination ||
        serviceProofTimeUnitCodes.includes(unitCode.toLowerCase())),
    )
  );
}

export function serviceProofReference(id: string) {
  return `SVC-${id.toUpperCase()}`;
}

export function serviceProofUnitCode(line: ServiceLine, frozenUnit?: string) {
  if (line.itemId || line.setSnapshot) return undefined;
  if (line.unitSnapshot == null)
    return salesLineUnit.safeParse(frozenUnit).data;
  const unit = salesQuantitySnapshot.safeParse(line.unitSnapshot).data;
  return unit?.baseQuantity === null ? unit.unitCode : undefined;
}

export function canRecordServiceLine(
  line: ServiceLine & { reserved: Quantity; delivered: Quantity },
  frozenUnit?: string,
) {
  return compareSalesQuantities(line.reserved, 0) === 0 &&
    compareSalesQuantities(line.delivered, 0) === 0
    ? serviceProofUnitCode(line, frozenUnit)
    : undefined;
}

async function orderForProofs(tx: DbTx, s: Scope, orderId: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(s), id: orderId },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseVersion: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      status: true,
      version: true,
      directFulfillment: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (order.status === "draft" || (!order.offerId && !order.releaseVersion))
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);
  return order;
}

/** Work passes a scoped reference only; Sales exposes no commercial order data here. */
export async function assertSalesMilestoneOrderReference(
  tx: DbTx,
  s: Scope,
  orderId: string,
) {
  await requireModule(tx, s);
  const order = await orderForProofs(tx, s, orderId);
  if (
    !order.releaseVersion ||
    order.directFulfillment ||
    (await readSalesOrderProcess(tx, s, orderId))?.kind !== "service"
  )
    throw new DomainError("SALES_MILESTONE_BILLING_ORDER_INELIGIBLE", 409);
}

export function releasedLineUnit(
  source: Awaited<ReturnType<typeof orderSource>>,
  frozen: ReturnType<typeof offerSnapshot.parse> | undefined,
  line: {
    id: string;
    sourceOfferLineId: string | null;
    sourceDraftLineId: string | null;
  },
) {
  const position = source.lineIds
    ? frozen?.lines[source.lineIds.indexOf(line.id)]
    : frozen?.lines.find(
        ({ id }) =>
          id &&
          (id === line.sourceOfferLineId || id === line.sourceDraftLineId),
      );
  return (
    position?.unitCode ?? position?.unitSnapshot?.unitCode ?? position?.unit
  );
}

function view(
  proof: {
    id: string;
    orderId: string;
    orderLineId: string;
    orderRevision: number;
    quantity: Quantity;
    unitCode: string;
    performedOn: Date;
  },
  orderReference: string,
  invoiced: Quantity,
) {
  return salesServiceProofView.parse({
    id: proof.id,
    reference: serviceProofReference(proof.id),
    orderId: proof.orderId,
    orderReference,
    orderLineId: proof.orderLineId,
    orderRevision: proof.orderRevision,
    quantity: normalizeSalesQuantity(proof.quantity),
    unitCode: proof.unitCode,
    performedOn: proof.performedOn.toISOString().slice(0, 10),
    invoiced: normalizeSalesQuantity(invoiced),
    availableToInvoice: subtractSalesQuantities(proof.quantity, invoiced),
  });
}

function available(line: {
  quantity: Quantity;
  performed: Quantity;
  canceled: Quantity;
}) {
  return subtractSalesQuantities(
    subtractSalesQuantities(line.quantity, line.performed),
    line.canceled,
  );
}

export async function readServiceProofs(tx: DbTx, s: Scope, orderId: string) {
  await requireModule(tx, s);
  const scope = tenant(s);
  const order = await orderForProofs(tx, s, orderId);
  const current = await orderSource(tx, s, order);
  const frozen = offerSnapshot.safeParse(current.snapshot).data;
  const [lines, rows, allocations] = await Promise.all([
    tx.financeSaleLine.findMany({
      where: { ...scope, orderId },
      select: lineSelect,
      orderBy: { position: "asc" },
    }),
    tx.salesServiceProof.findMany({
      where: { ...scope, orderId },
      orderBy: [{ performedOn: "desc" }, { id: "asc" }],
    }),
    tx.salesInvoiceAllocation.groupBy({
      by: ["serviceProofId", "orderLineId"],
      where: { ...scope, orderId, serviceProofId: { not: null } },
      _sum: { quantity: true },
    }),
  ]);
  const byProof = new Map(
    allocations.map((row) => [row.serviceProofId, row._sum.quantity ?? 0]),
  );
  const byLine = new Map<string, SalesQuantity>();
  for (const { orderLineId, _sum } of allocations) {
    byLine.set(
      orderLineId,
      addSalesQuantities(byLine.get(orderLineId) ?? 0, _sum.quantity ?? 0),
    );
  }
  const eligible = lines.flatMap((line) => {
    const unitCode = canRecordServiceLine(
      line,
      releasedLineUnit(current, frozen, line),
    );
    return unitCode
      ? [
          {
            lineId: line.id,
            description: line.articleName ?? line.description,
            unitCode,
            ordered: normalizeSalesQuantity(line.quantity),
            performed: normalizeSalesQuantity(line.performed),
            availableToPerform: available(line),
            invoiced: byLine.get(line.id) ?? 0,
            canceled: normalizeSalesQuantity(line.canceled),
          },
        ]
      : [];
  });
  return salesServiceProofsView.parse({
    lines: eligible,
    proofs: rows.map((row) =>
      view(row, order.externalKey, byProof.get(row.id) ?? 0),
    ),
    canRecord:
      order.status === "open" &&
      !order.directFulfillment &&
      eligible.some(
        ({ availableToPerform }) =>
          compareSalesQuantities(availableToPerform, 0) > 0,
      ),
  });
}

export async function recordServiceProof(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { requestId, lineId, quantity, performedOn } =
    salesServiceProofInput.parse(raw);
  const scope = tenant(s);
  const request = { ...scope, requestId };
  const requestHash = hash({
    actor: s.userId,
    orderId,
    lineId,
    quantity: normalizeSalesQuantity(quantity),
    performedOn,
  });
  const previous = await tx.salesServiceProof.findFirst({ where: request });
  if (previous) {
    if (previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    const order = await orderForProofs(tx, s, orderId);
    const allocations = await tx.salesInvoiceAllocation.aggregate({
      where: { ...scope, serviceProofId: previous.id },
      _sum: { quantity: true },
    });
    return view(previous, order.externalKey, allocations._sum.quantity ?? 0);
  }
  await assertNoOrderAdvanceForAlternateFulfillment(tx, s, orderId);

  if (performedOn > new Date().toISOString().slice(0, 10))
    throw new DomainError("SALES_SERVICE_PROOF_DATE_IN_FUTURE", 422);
  const order = await orderForProofs(tx, s, orderId);
  if (order.directFulfillment || order.status !== "open")
    throw new DomainError("SALES_SERVICE_PROOF_ORDER_UNAVAILABLE", 409);
  const line = await tx.financeSaleLine.findFirst({
    where: { ...scope, orderId, id: lineId },
    select: lineSelect,
  });
  if (!line) throw new DomainError("NOT_FOUND", 404);
  const current = await orderSource(tx, s, order);
  const frozen = offerSnapshot.safeParse(current.snapshot).data;
  const unitCode = canRecordServiceLine(
    line,
    releasedLineUnit(current, frozen, line),
  );
  if (!unitCode)
    throw new DomainError("SALES_SERVICE_PROOF_LINE_UNAVAILABLE", 409);
  if (compareSalesQuantities(quantity, available(line)) > 0)
    throw new DomainError("SALES_SERVICE_PROOF_QUANTITY_UNAVAILABLE", 409);

  const proof = await tx.salesServiceProof.create({
    data: {
      ...request,
      id: randomUUID(),
      orderId,
      orderLineId: lineId,
      orderRevision: current.orderRevision,
      quantity: salesQuantityDecimal(quantity),
      unitCode,
      performedOn: new Date(performedOn),
      requestHash,
      createdBy: s.userId,
    },
  });
  const [remaining] = await tx.$queryRaw<{ open: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "FinanceSaleLine"
      WHERE "workspaceId" = ${s.workspaceId}::uuid
        AND "projectId" = ${s.projectId}::uuid AND "orderId" = ${orderId}::uuid
        AND quantity > delivered + performed + canceled
    ) AS open
  `;
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...scope,
      id: orderId,
      version: { equals: order.version, lt: 2_147_483_647 },
      status: "open",
    },
    data: {
      version: { increment: 1 },
      ...(!remaining?.open && { status: "closed" }),
    },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  await audit(tx, s, "sales.service_proof.recorded", proof.id, {
    orderId,
    lineId,
    orderRevision: proof.orderRevision,
    unitCode,
    quantity: normalizeSalesQuantity(quantity),
    performedOn,
  });
  return view(proof, order.externalKey, 0);
}
