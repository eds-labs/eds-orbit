import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  logisticsReturnDisposition,
  logisticsReturnDispositionInput,
  type LogisticsReturnDisposition,
  type LogisticsReturnInspection,
} from "../../../../../packages/schemas/src/logistics-return.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import {
  effectiveRole,
  moduleScope,
} from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertCustomerReturnStockAuthority,
  canBookCustomerReturnStock,
  postCustomerReturnStockDisposition,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";

const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const receiptLineKey = (receiptId: string, returnLineId: string) =>
  `${receiptId}:${returnLineId}`;

export const returnStockComponents = z
  .array(
    z.strictObject({
      itemId: z.uuid(),
      quantityPerUnit: z.int().positive().max(2_147_483_647),
    }),
  )
  .min(1);

export const returnReceiptStockOrigin = (
  receiptId: string,
  lineId: string,
  itemId: string,
) => `${receiptId}:${lineId}:${itemId}`;

type Claim = { id: string; lineId: string };
type ReceiptLine = Prisma.LogisticsReturnReceiptLineGetPayload<
  Record<never, never>
>;
type Decision = Prisma.LogisticsReturnDispositionGetPayload<
  Record<never, never>
>;
type DecisionLine = Prisma.LogisticsReturnDispositionLineGetPayload<
  Record<never, never>
>;
type WireLine = LogisticsReturnDisposition["lines"][number];

export async function assertReturnLogisticsWrite(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "logistics"), WRITE);
}

function canonicalLines(lines: WireLine[]) {
  const key = ({
    receiptId,
    lineId,
    quantity,
    result,
    decision,
    reason,
  }: WireLine) =>
    JSON.stringify([receiptId, lineId, result, decision, reason, quantity]);
  return [...lines].sort((a, b) => {
    const left = key(a);
    const right = key(b);
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
}

function dispositionView(
  row: Decision,
  rows: DecisionLine[],
  claims: ReadonlyMap<string, Claim>,
): LogisticsReturnDisposition {
  const result = logisticsReturnDisposition.parse({
    id: row.id,
    returnCaseId: row.returnCaseId,
    decidedAt: row.decidedAt.toISOString(),
    lines: rows.map((line) => ({
      receiptId: line.receiptId,
      lineId: claims.get(line.returnLineId)?.lineId,
      quantity: line.quantity,
      result: line.result,
      decision: line.decision,
      reason: line.reason,
    })),
  });
  return { ...result, lines: canonicalLines(result.lines) };
}

function decisionTotals(lines: DecisionLine[]) {
  const totals = new Map<string, number>();
  for (const { receiptId, returnLineId, quantity } of lines) {
    const key = receiptLineKey(receiptId, returnLineId);
    totals.set(key, (totals.get(key) ?? 0) + quantity);
  }
  return totals;
}

export async function readReturnInspection(
  tx: DbTx,
  scope: Scope,
  returnCaseId: string,
  claims: ReadonlyMap<string, Claim>,
  managedReceiptIds: ReadonlySet<string>,
  receiptLines: ReceiptLine[],
): Promise<LogisticsReturnInspection> {
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  const canBook =
    !!actor &&
    WRITE.defaultRoles.some(
      (role) => role === effectiveRole(actor, "logistics"),
    ) &&
    (await canBookCustomerReturnStock(tx, scope));
  if (!managedReceiptIds.size) return { canBook, lines: [], dispositions: [] };

  const where = { ...scopedTo(scope), returnCaseId };
  const [dispositions, decisions] = await Promise.all([
    tx.logisticsReturnDisposition.findMany({
      where,
      orderBy: [{ decidedAt: "asc" }, { id: "asc" }],
    }),
    tx.logisticsReturnDispositionLine.findMany({ where }),
  ]);
  const totals = decisionTotals(decisions);
  const byDisposition = new Map<string, DecisionLine[]>();
  for (const line of decisions) {
    const matching = byDisposition.get(line.dispositionId);
    if (matching) matching.push(line);
    else byDisposition.set(line.dispositionId, [line]);
  }

  return {
    canBook,
    lines: receiptLines.flatMap(({ receiptId, returnLineId, quantity }) => {
      const claim = claims.get(returnLineId);
      if (!claim || !managedReceiptIds.has(receiptId)) return [];
      const decidedQuantity =
        totals.get(receiptLineKey(receiptId, returnLineId)) ?? 0;
      return [
        {
          receiptId,
          lineId: claim.lineId,
          quantity,
          decidedQuantity,
          availableQuantity: quantity - decidedQuantity,
        },
      ];
    }),
    dispositions: dispositions.map((entry) =>
      dispositionView(entry, byDisposition.get(entry.id) ?? [], claims),
    ),
  };
}

/** Book inspected quantities against a retained physical receipt and its exact original stock positions. */
export async function recordReturnDisposition(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  await assertReturnLogisticsWrite(tx, scope);
  const returnCaseId = id.toLowerCase();
  const input = logisticsReturnDispositionInput.parse(raw);
  const request = canonicalLines(input.lines);
  const tenant = scopedTo(scope);
  const where = { ...tenant, returnCaseId };
  const requestHash = hash({
    operation: "logistics.return.disposition",
    ...where,
    actor: scope.userId,
    lines: request,
  });

  const previous = await tx.logisticsReturnDisposition.findFirst({
    where: { ...tenant, requestId: input.requestId },
  });
  if (
    previous &&
    (previous.returnCaseId !== returnCaseId ||
      previous.requestHash !== requestHash)
  )
    throw new DomainError("RETRY_CONFLICT", 409);
  const header = await tx.financeReturnCase.findFirst({
    where: { ...tenant, id: returnCaseId },
    select: { id: true },
  });
  if (!header) throw new DomainError("NOT_FOUND", 404);

  if (!previous) await assertCustomerReturnStockAuthority(tx, scope);
  const claims = await tx.logisticsReturnLine.findMany({
    where,
    select: { id: true, lineId: true },
  });
  const claimsById = new Map(claims.map((line) => [line.id, line]));
  if (previous) {
    const lines = await tx.logisticsReturnDispositionLine.findMany({
      where: { ...where, dispositionId: previous.id },
    });
    return dispositionView(previous, lines, claimsById);
  }

  const claimed = new Map(claims.map((line) => [line.lineId, line]));
  const [receipts, receiptLines, decisions] = await Promise.all([
    tx.logisticsReturnReceipt.findMany({
      where: { ...where, inspectionManaged: true },
      select: { id: true },
    }),
    tx.logisticsReturnReceiptLine.findMany({ where }),
    tx.logisticsReturnDispositionLine.findMany({ where }),
  ]);
  const managed = new Set(receipts.map(({ id }) => id));
  const sources = new Map(
    receiptLines.map((line) => [
      receiptLineKey(line.receiptId, line.returnLineId),
      line,
    ]),
  );
  const totals = decisionTotals(decisions);
  const selected = request.map(({ lineId, ...entry }) => {
    const claim = claimed.get(lineId);
    if (!claim || !managed.has(entry.receiptId))
      throw new DomainError("RETURN_INSPECTION_RECEIPT_REQUIRED", 409);
    const key = receiptLineKey(entry.receiptId, claim.id);
    const source = sources.get(key);
    if (!source)
      throw new DomainError("RETURN_INSPECTION_RECEIPT_REQUIRED", 409);
    const next = (totals.get(key) ?? 0) + entry.quantity;
    if (next > source.quantity)
      throw new DomainError("RETURN_DISPOSITION_QUANTITY_EXCEEDED", 409);
    totals.set(key, next);
    return {
      line: { ...ids(scope), ...entry, returnCaseId, returnLineId: claim.id },
      lineId,
      stockComponents: returnStockComponents.parse(source.stockComponents),
    };
  });

  const row = await tx.logisticsReturnDisposition.create({
    data: {
      ...ids(scope),
      returnCaseId,
      requestId: input.requestId,
      requestHash,
      decidedBy: scope.userId,
    },
  });
  const lines = selected.map(({ line }) => ({
    ...line,
    dispositionId: row.id,
  }));
  await tx.logisticsReturnDispositionLine.createMany({ data: lines });
  for (const { line, lineId, stockComponents } of selected) {
    if (line.decision === "keep_blocked") continue;
    for (const { itemId, quantityPerUnit } of stockComponents) {
      await postCustomerReturnStockDisposition(tx, scope, {
        originId: `${line.id}:${itemId}`,
        receiptOriginId: returnReceiptStockOrigin(
          line.receiptId,
          lineId,
          itemId,
        ),
        itemId,
        quantity: line.quantity * quantityPerUnit,
        disposition: line.decision,
      });
    }
  }
  await audit(tx, scope, "shipping.return_disposition_recorded", row.id, {
    returnCaseId,
    lines: request.map(({ receiptId, lineId, quantity, result, decision }) => ({
      receiptId,
      lineId,
      quantity,
      result,
      decision,
    })),
  });
  return dispositionView(row, lines, claimsById);
}
