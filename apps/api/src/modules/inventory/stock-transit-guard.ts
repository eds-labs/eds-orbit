import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

export const stockTenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
export const activeTransitStatuses = ["dispatched", "partially_received"];
export function stockOperationError(code: string, status = 409): never {
  throw new DomainError(code, status);
}
export async function assertNoOpenStockTransit(
  tx: DbTx,
  scope: Scope,
  filter: { articleId: string } | { positionIds: string[] },
) {
  const match =
    "articleId" in filter
      ? filter
      : {
          OR: [
            { sourceItemId: { in: filter.positionIds } },
            { destinationItemId: { in: filter.positionIds } },
          ],
        };
  if (
    await tx.inventoryStockTransfer.findFirst({
      where: {
        ...stockTenant(scope),
        status: { in: activeTransitStatuses },
        ...match,
      },
      select: { id: true },
    })
  )
    stockOperationError("STOCK_TRANSFER_IN_TRANSIT");
}

export async function assertSerialStockVacant(
  tx: DbTx,
  scope: Scope,
  serial: string,
) {
  const tenant = stockTenant(scope);
  const traces = await tx.inventoryStockTrace.findMany({
    where: { ...tenant, serial },
    select: { id: true, onHand: true, inspectionOnHand: true },
  });
  if (
    traces.some(
      ({ onHand, inspectionOnHand }) => onHand + inspectionOnHand > 0,
    ) ||
    (await tx.inventoryStockTransfer.findFirst({
      where: {
        ...tenant,
        sourceTraceId: { in: traces.map(({ id }) => id) },
        status: { in: activeTransitStatuses },
      },
      select: { id: true },
    }))
  )
    stockOperationError("STOCK_SERIAL_ALREADY_PHYSICAL");
}
