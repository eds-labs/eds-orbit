import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RecallTrace } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import {
  type RecallImpactItem,
  matchRecordedLine,
} from "../../../../../packages/schemas/src/inventory-recall-trace.ts";
import {
  offerSetSnapshot,
  setSnapshot,
} from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { offerSnapshot } from "./service.ts";
import { shipmentLineQuantity } from "./set-fulfilment.ts";
import {
  deliveriesLinkedToOrders,
  readDeliveryPositionBindings,
} from "./delivery-sources.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";

const CAP = 300;
type Line = Prisma.FinanceSaleLineGetPayload<object> & {
  stockArticleId: string | null;
};
async function authorized(tx: DbTx, scope: Scope) {
  try {
    await requireModule(tx, scope);
    const actor = await actorScope(
      scope.workspaceId,
      scope.projectId,
      scope.userId,
    );
    if (!actor) return false;
    authorize(moduleScope(actor, "sales"), READ);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

export async function productRecallTrace(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
): Promise<RecallTrace> {
  if (!(await authorized(tx, scope)))
    return {
      status: "unavailable",
      items: [],
      unresolved: 0,
      truncated: false,
    };
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const [lines, positions, recentOffers, unresolvedLines] = await Promise.all([
    tx.$queryRaw<Line[]>`
      SELECT l.*, stock."articleId" AS "stockArticleId" FROM "FinanceSaleLine" l
      LEFT JOIN "FinanceStockItem" stock ON (stock."projectId",stock.id) = (l."projectId",l."itemId")
      WHERE (l."workspaceId",l."projectId") = (${scope.workspaceId}::uuid,${scope.projectId}::uuid)
        AND (coalesce(l."articleId",stock."articleId") = ANY(${articleIds}::uuid[])
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l."setSnapshot"->'components') = 'array'
            THEN l."setSnapshot"->'components' ELSE '[]'::jsonb END) AS component
          WHERE component->>'articleId' = ANY(${articleIds}::text[])
        ))
      ORDER BY l."createdAt" DESC, l.id LIMIT ${CAP + 1}
    `,
    tx.financeStockItem.findMany({
      where: { ...tenant, articleId: { in: articleIds } },
      select: { id: true, articleId: true },
    }),
    tx.financeSaleOffer.findMany({
      where: tenant,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: CAP + 1,
      select: {
        id: true,
        externalKey: true,
        acceptedAt: true,
        snapshot: true,
        setSnapshots: true,
        revision: true,
      },
    }),
    tx.financeSaleLine.count({
      where: {
        ...tenant,
        OR: [
          { articleId: null, itemId: null },
          {
            setVersionId: { not: null },
            setSnapshot: { equals: Prisma.DbNull },
          },
        ],
      },
    }),
  ]);
  let unresolved = unresolvedLines;
  const items: RecallImpactItem[] = [];
  const selected = new Set(articleIds);
  const positionMap = new Map(positions.map((row) => [row.id, row.articleId]));
  for (const row of recentOffers.slice(0, CAP)) {
    const offer = offerSnapshot.safeParse(row.snapshot);
    if (!offer.success) {
      unresolved++;
      continue;
    }
    const sets = Array.isArray(row.setSnapshots) ? row.setSnapshots : [];
    const affected = offer.data.lines.flatMap((line, index) => {
      const articleId =
        line.articleId?.toLowerCase() ??
        (line.itemId
          ? (positionMap.get(line.itemId.toLowerCase()) ?? null)
          : null);
      const storedSet = sets[index];
      const set =
        storedSet == null ? null : offerSetSnapshot.safeParse(storedSet);
      const matchingSet =
        set?.success && !line.itemId && set.data.articleId === articleId
          ? set.data
          : null;
      if (
        (!line.articleId && !line.itemId) ||
        (storedSet != null && !matchingSet)
      )
        unresolved++;
      const physicalStock =
        line.itemId ||
        (storedSet == null &&
          line.articleId &&
          line.unitSnapshot?.baseQuantity != null);
      return matchRecordedLine(
        selected,
        articleId,
        row.id,
        physicalStock
          ? shipmentLineQuantity(
              {
                id: line.id ?? row.id,
                itemId: line.itemId ?? null,
                setSnapshot: null,
                unitSnapshot: line.unitSnapshot,
              },
              line.quantity,
            )
          : line.quantity,
        matchingSet,
        index + 1,
        "offer",
      );
    });
    if (affected.length)
      items.push({
        kind: "offer",
        id: row.id,
        reference: row.externalKey,
        state: row.acceptedAt ? "accepted" : "draft",
        relatedId: null,
        affected,
      });
  }

  const orderIds = [
    ...new Set(lines.slice(0, CAP).map(({ orderId }) => orderId)),
  ];
  const deliveryScope = await deliveriesLinkedToOrders(tx, scope, orderIds);
  const [orders, deliveries] = await Promise.all([
    tx.financeSaleOrder.findMany({
      where: { ...tenant, id: { in: orderIds } },
      select: { id: true, externalKey: true, status: true, offerId: true },
    }),
    tx.financeDelivery.findMany({
      where: deliveryScope,
      select: { orderId: true, id: true, externalKey: true, lines: true },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: CAP + 1,
    }),
  ]);
  const lineMap = new Map(lines.slice(0, CAP).map((line) => [line.id, line]));
  const byOrder = new Map<string, Line[]>();
  for (const row of lineMap.values()) {
    const orderLines = byOrder.get(row.orderId) ?? [];
    orderLines.push(row);
    byOrder.set(row.orderId, orderLines);
    if (
      row.setVersionId &&
      row.setSnapshot != null &&
      !setSnapshot.safeParse(row.setSnapshot).success
    )
      unresolved++;
  }
  const matches = (
    line: Line,
    quantity: Parameters<typeof normalizeSalesQuantity>[0],
  ) =>
    matchRecordedLine(
      selected,
      line.articleId ?? line.stockArticleId,
      line.id,
      line.itemId
        ? shipmentLineQuantity(line, quantity)
        : normalizeSalesQuantity(quantity),
      line.setSnapshot,
      line.position + 1,
    );
  for (const order of orders) {
    const orderLines = byOrder.get(order.id) ?? [];
    const affected = orderLines.flatMap((line) => matches(line, line.quantity));
    if (affected.length)
      items.push({
        kind: "order",
        id: order.id,
        reference: order.externalKey,
        state: order.status,
        relatedId: order.offerId,
        affected,
      });
    const reserved = orderLines
      .filter((line) => compareSalesQuantities(line.reserved, 0) > 0)
      .flatMap((line) => matches(line, line.reserved));
    if (reserved.length)
      items.push({
        kind: "reservation",
        id: order.id,
        reference: order.externalKey,
        state: "reserved",
        relatedId: order.id,
        affected: reserved,
      });
  }
  const deliveryPositions = await readDeliveryPositionBindings(
    tx,
    scope,
    deliveries.slice(0, CAP),
  );
  for (const delivery of deliveries.slice(0, CAP)) {
    const lines = deliveryPositions.get(delivery.id);
    if (!lines) {
      unresolved++;
      continue;
    }
    const affected = [...lines].flatMap(([lineId, { quantity, orderId }]) => {
      const line = lineMap.get(lineId);
      return line && line.orderId === orderId ? matches(line, quantity) : [];
    });
    if (affected.length)
      items.push({
        kind: "delivery",
        id: delivery.id,
        reference: delivery.externalKey,
        state: "booked",
        relatedId: delivery.orderId,
        affected,
      });
  }
  return {
    status: "available",
    items,
    unresolved,
    truncated: [lines, recentOffers, deliveries].some(
      (rows) => rows.length > CAP,
    ),
  };
}
