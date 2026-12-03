import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  crmPartnerChangeQuery,
  crmPartnerChangeTypes,
  type CrmPartnerChangeHistory,
} from "../../../../../packages/schemas/src/crm-partner-history.ts";
import { requirePartnerIdentity } from "./contract.ts";

const operationByAction = new Map<
  string,
  (typeof crmPartnerChangeTypes)[number]
>(crmPartnerChangeTypes.map((type) => [`crm.partner.${type}`, type] as const));

export async function listPartnerChanges(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<CrmPartnerChangeHistory> {
  const { limit, afterCreatedAt, afterId } =
    crmPartnerChangeQuery.parse(rawQuery);
  const partner = await requirePartnerIdentity(tx, scope, partnerId);
  const before = afterCreatedAt ? new Date(afterCreatedAt) : undefined;
  const rows = await tx.auditEvent.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      resourceId: partner.id,
      action: { in: [...operationByAction.keys()] },
      ...(before && afterId
        ? {
            OR: [
              { createdAt: { lt: before } },
              { createdAt: before, id: { lt: afterId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, action: true, createdAt: true },
    take: limit + 1,
  });
  const items = rows.slice(0, limit).map(({ id, action, createdAt }) => ({
    id,
    operation: operationByAction.get(action)!,
    createdAt: createdAt.toISOString(),
  }));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { id: last.id, createdAt: last.createdAt }
        : null,
  };
}
