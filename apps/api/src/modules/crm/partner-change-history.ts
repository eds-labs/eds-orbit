import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  crmPartnerChangeQuery,
  crmMasterChangeTypes,
  type CrmPartnerChangeHistory,
} from "../../../../../packages/schemas/src/crm-partner-history.ts";
import { businessPartnerChangeSources } from "../../platform/modules/business-partner-extension.ts";
import { requirePartnerIdentity } from "./contract.ts";

const crmOperations = Object.fromEntries(
  crmMasterChangeTypes.map((type) => [`crm.partner.${type}`, type]),
);

export async function listPartnerChanges(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<CrmPartnerChangeHistory> {
  const { limit, afterCreatedAt, afterId } =
    crmPartnerChangeQuery.parse(rawQuery);
  const partner = await requirePartnerIdentity(tx, scope, partnerId);
  const sources = [
    { resourceId: partner.id, operations: crmOperations },
    ...(await businessPartnerChangeSources(tx, scope, partner.id)),
  ];
  const filters = sources.map(({ resourceId, operations }) => ({
    resourceId,
    action: { in: Object.keys(operations) },
  }));
  const operationsByAction = new Map(
    sources.flatMap(({ operations }) => Object.entries(operations)),
  );
  const before = afterCreatedAt ? new Date(afterCreatedAt) : undefined;
  const rows = await tx.auditEvent.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      OR: filters,
      ...(before && afterId
        ? {
            AND: [
              {
                OR: [
                  { createdAt: { lt: before } },
                  { createdAt: before, id: { lt: afterId } },
                ],
              },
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
    operation: operationsByAction.get(action)!,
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
