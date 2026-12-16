import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

/** Minimal links to owner records after an authorized Sales delivery lookup. */
export async function readSalesReturnReferences(
  tx: DbTx,
  s: Scope,
  deliveryIds: readonly string[],
  orderLineIds?: readonly string[],
) {
  if (!deliveryIds.length || orderLineIds?.length === 0) return [];
  try {
    await requireModule(tx, s);
    const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
    if (!actor) throw new DomainError("NOT_FOUND", 404);
    authorize(moduleScope(actor, "logistics"), READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return [];
    throw error;
  }

  // One consolidated shipment can contain positions of several Sales orders.
  const matchesOrder = orderLineIds
    ? Prisma.sql`AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(inbound.lines) = 'array'
               THEN inbound.lines ELSE '[]'::jsonb END
        ) AS position
        WHERE lower(position->>'lineId') IN (${Prisma.join(orderLineIds)})
      )`
    : Prisma.empty;
  const rows = await tx.$queryRaw<
    { id: string; reference: string; createdAt: Date }[]
  >`
    SELECT request.id, request."externalKey" AS reference, request."createdAt"
    FROM "FinanceReturnCase" request
    JOIN "FinanceShipment" outbound ON
      (outbound."workspaceId", outbound."projectId", outbound.id) =
      (request."workspaceId", request."projectId", request."originShipmentId")
    JOIN "FinanceShipment" inbound ON
      (inbound."workspaceId", inbound."projectId", inbound.id, inbound."originShipmentId") =
      (request."workspaceId", request."projectId", request."shipmentId", outbound.id)
    WHERE request."workspaceId" = ${s.workspaceId}::uuid
      AND request."projectId" = ${s.projectId}::uuid
      AND outbound."deliveryId" IN (${Prisma.join(deliveryIds.map((id) => Prisma.sql`${id}::uuid`))})
      ${matchesOrder}
    ORDER BY request."createdAt" DESC, request.id
  `;
  return rows.map(({ id, reference, createdAt }) => ({
    kind: "return" as const,
    id,
    reference,
    documentDate: createdAt.toISOString().slice(0, 10),
  }));
}
