import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  storedParcelPositions,
  type ShipmentParcelLines,
} from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import { shipmentArticleLogistics } from "../inventory/contract.ts";
import {
  fulfilmentReference,
  shipmentRegulatoryItems,
} from "../sales/contract.ts";
import { DomainError } from "../../shared.ts";

type Evidence = Awaited<ReturnType<typeof shipmentRegulatoryItems>>;
type Line = Evidence["lineArticles"][number];

function separateComponent(line: Line, flagged: ReadonlySet<string>) {
  return line.physicalArticleIds.length > 1
    ? line.physicalArticleIds.find((articleId) => flagged.has(articleId))
    : undefined;
}

export function parcelIsolationIssue(
  lines: readonly Line[],
  flagged: ReadonlySet<string>,
) {
  for (const line of lines) {
    const component = separateComponent(line, flagged);
    if (component)
      return { code: "PARCEL_SEPARATE_SET_COMPONENT", articleId: component };
    if (lines.length > 1) {
      const articleId = line.articleIds.find((id) => flagged.has(id));
      if (articleId)
        return { code: "PARCEL_SEPARATE_ARTICLE_REQUIRED", articleId };
    }
  }
  return null;
}

async function flaggedArticles(tx: DbTx, scope: Scope, lines: readonly Line[]) {
  const ids = [...new Set(lines.flatMap(({ articleIds }) => articleIds))];
  const profiles = await shipmentArticleLogistics(tx, scope, ids);
  return new Set(ids.filter((id) => profiles.get(id)?.separatelyShipped));
}

export async function requireParcelIsolation(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  const { lineArticles } = await shipmentRegulatoryItems(
    tx,
    scope,
    deliveryId,
    positions,
  );
  await requireParcelPlanIsolation(tx, scope, [{ articles: lineArticles }]);
}

export async function requireParcelPlanIsolation(
  tx: DbTx,
  scope: Scope,
  pieces: readonly { pieceId?: string; articles: readonly Line[] }[],
) {
  const flagged = await flaggedArticles(tx, scope, pieces.flatMap(({ articles }) => articles));
  for (const { pieceId, articles } of pieces) {
    const issue = parcelIsolationIssue(articles, flagged);
    if (issue)
      throw Object.assign(new DomainError(issue.code, 409), { detail: { ...issue, pieceId } });
  }
}

export async function assignedParcelQuantities(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  excludedShipmentId?: string,
) {
  const rows = await tx.financeShipment.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      deliveryId,
      originShipmentId: null,
      cancellationState: { not: "cancelled" },
      ...(excludedShipmentId && { id: { not: excludedShipmentId } }),
    },
    select: { lines: true },
  });
  const result = new Map<string, number>();
  for (const row of rows) {
    for (const { lineId, quantity } of storedParcelPositions.parse(row.lines)) {
      result.set(lineId, (result.get(lineId) ?? 0) + quantity);
    }
  }
  return result;
}

export async function parcelLinesForDelivery(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
): Promise<ShipmentParcelLines> {
  const { shippable } = await fulfilmentReference(tx, scope, deliveryId);
  const [assigned, { lineArticles }] = await Promise.all([
    assignedParcelQuantities(tx, scope, deliveryId),
    shipmentRegulatoryItems(tx, scope, deliveryId, shippable),
  ]);
  const flagged = await flaggedArticles(tx, scope, lineArticles);
  const byId = new Map(lineArticles.map((line) => [line.lineId, line]));
  return {
    items: shippable.map(({ lineId, quantity }) => {
      const line = byId.get(lineId)!;
      const assignedQuantity = assigned.get(lineId) ?? 0;
      return {
        lineId,
        description: line.description,
        unitCode: line.unitCode,
        deliveredQuantity: quantity,
        assignedQuantity,
        remainingQuantity: Math.max(0, quantity - assignedQuantity),
        separatelyShipped: line.articleIds.some((id) => flagged.has(id)),
        separateSetConflict: Boolean(separateComponent(line, flagged)),
      };
    }),
  };
}
