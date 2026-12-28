import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesPickListPreview } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { DomainError } from "../shared.ts";

export const packTenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
export const packDeliveryHeld = "PACKTISCH_BOOKING_HELD";
const heldStates = ["ready", "claimed", "review"];

const wave = z.object({ orderVersion: z.number(), deliveryCount: z.number() });

// The permit lives only for the native Sales booking transaction.
const permitted = new WeakMap<DbTx, { taskId: string; orderId: string }>();

export async function withPackDelivery<T>(
  tx: DbTx,
  task: { id: string; orderId: string },
  write: () => Promise<T>,
): Promise<T> {
  if (permitted.has(tx))
    throw new DomainError("PACKTISCH_BOOKING_CONFLICT", 409);
  permitted.set(tx, { taskId: task.id, orderId: task.orderId });
  try {
    return await write();
  } finally {
    permitted.delete(tx);
  }
}

export async function assertPackDelivery(tx: DbTx, s: Scope, orderId: string) {
  const grant = permitted.get(tx);
  const held = await tx.packTask.findFirst({
    where: { ...packTenant(s), orderId, status: { in: heldStates } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (held && (grant?.orderId !== orderId || grant.taskId !== held.id))
    throw new DomainError(packDeliveryHeld, 409);
}

export async function packDeliveryForWave(
  tx: DbTx,
  s: Scope,
  orderId: string,
  orderVersion?: number,
  deliveryCount?: number,
) {
  if (orderVersion === undefined || deliveryCount === undefined) return null;
  const matches = await tx.packTask.findMany({
    where: {
      ...packTenant(s),
      orderId,
      status: "booked",
      deliveryId: { not: null },
      AND: [
        { snapshot: { path: ["orderVersion"], equals: orderVersion } },
        { snapshot: { path: ["deliveryCount"], equals: deliveryCount } },
      ],
    },
    select: { deliveryId: true, snapshot: true },
    take: 2,
  });
  if (matches.length !== 1 || !wave.safeParse(matches[0]?.snapshot).success)
    return null;
  return matches[0]?.deliveryId ?? null;
}

type TaskPublisher = (
  tx: DbTx,
  scope: Scope,
  order: {
    id: string;
    version: number;
    methodId?: string;
    promisedDeliveryOn?: string;
  },
  pickId: string,
  plan: SalesPickListPreview,
) => Promise<void>;
let publish: TaskPublisher | undefined;
export function bindPackTaskPublisher(handler: TaskPublisher) {
  publish = handler;
}
export async function publishPackTaskOnConfirmedPick(
  ...args: Parameters<TaskPublisher>
) {
  await publish?.(...args);
}
