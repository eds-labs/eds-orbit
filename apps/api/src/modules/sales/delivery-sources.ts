import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesLineQuantity } from "../../../../../packages/schemas/src/sales-line.ts";

export const recordedDeliveryPositions = z.array(
  z.object({
    lineId: z.uuid().toLowerCase(),
    quantity: salesLineQuantity,
    orderId: z.uuid().toLowerCase().optional(),
    orderRevision: z.int().positive().nullish(),
    unit: z.string().optional(),
  }),
);

type Delivery = {
  id: string;
  orderId: string;
  orderRevision?: number | null;
};

export type RecordedDeliveryPosition = z.output<
  typeof recordedDeliveryPositions
>[number];

type DeliverySourceGroup = Array<{
  deliveryId: string;
  orderId: string;
  orderRevision: number | null;
  orderReference: string;
}>;

/** Immutable source associations. An empty set identifies a historical or
 * single-order document whose existing header is its source. */
export async function readDeliverySourceGroups(
  tx: DbTx,
  s: Scope,
  deliveries: readonly Pick<Delivery, "id">[],
) {
  const sources = deliveries.length
    ? await tx.salesDeliverySource.findMany({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          deliveryId: { in: deliveries.map(({ id }) => id) },
        },
        select: {
          deliveryId: true,
          orderId: true,
          orderRevision: true,
          orderReference: true,
        },
        orderBy: [{ orderReference: "asc" }, { orderId: "asc" }],
      })
    : [];
  const groups = new Map<string, DeliverySourceGroup>();
  for (const source of sources) {
    const group = groups.get(source.deliveryId) ?? [];
    group.push(source);
    groups.set(source.deliveryId, group);
  }
  return groups;
}

/** An explicit line association in a consolidated document must match a
 * recorded source. Only legacy lines can inherit the header association. */
export function deliveryPositionOrderId(
  position: RecordedDeliveryPosition,
  delivery: Pick<Delivery, "orderId">,
  sources: DeliverySourceGroup | undefined,
): string | undefined {
  if (!sources?.length)
    return !position.orderId || position.orderId === delivery.orderId
      ? delivery.orderId
      : undefined;
  const source = sources.find(({ orderId }) => orderId === position.orderId);
  if (!source) return undefined;
  if (
    position.orderRevision != null &&
    position.orderRevision !== source.orderRevision
  )
    return undefined;
  return source.orderId;
}

/** Resolve only physically addressable line identities. Invalid retained rows
 * are absent so callers can fail closed or report an unresolved trace. */
export async function readDeliveryPositionBindings(
  tx: DbTx,
  s: Scope,
  deliveries: readonly (Delivery & { lines: unknown })[],
) {
  const sources = await readDeliverySourceGroups(tx, s, deliveries);
  return new Map(
    deliveries.flatMap((delivery) => {
      const parsed = recordedDeliveryPositions.safeParse(delivery.lines);
      if (!parsed.success) return [];
      const positions = parsed.data.flatMap((position) => {
        const orderId = deliveryPositionOrderId(
          position,
          delivery,
          sources.get(delivery.id),
        );
        return orderId
          ? [
              [
                position.lineId,
                { orderId, quantity: position.quantity },
              ] as const,
            ]
          : [];
      });
      return [[delivery.id, new Map(positions)] as const];
    }),
  );
}

export async function deliveriesLinkedToOrders(
  tx: DbTx,
  s: Scope,
  orderIds: readonly string[],
) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const links = orderIds.length
    ? await tx.salesDeliverySource.findMany({
        where: { ...tenant, orderId: { in: [...orderIds] } },
        select: { deliveryId: true },
        distinct: ["deliveryId"],
      })
    : [];
  return {
    ...tenant,
    OR: [
      { orderId: { in: [...orderIds] } },
      { id: { in: links.map(({ deliveryId }) => deliveryId) } },
    ],
  };
}
