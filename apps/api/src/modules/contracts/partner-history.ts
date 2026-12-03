import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  contractsPartnerHistoryQuery,
  type ContractsPartnerHistory,
} from "../../../../../packages/schemas/src/contracts-partner-history.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { companyIdentityForPartner } from "../crm/contract.ts";
import { contractReaderScope } from "./service.ts";

type HistoryItem = ContractsPartnerHistory["items"][number];

export async function listContractsPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<ContractsPartnerHistory> {
  const { limit, afterCreatedAt, afterId } =
    contractsPartnerHistoryQuery.parse(rawQuery);
  const company = await companyIdentityForPartner(tx, scope, partnerId);
  const createdAt = afterCreatedAt ? new Date(afterCreatedAt) : undefined;
  const rows = await tx.financeContract.findMany({
    where: {
      ...contractReaderScope(scope),
      companyId: company.id,
      ...(createdAt && afterId
        ? {
            OR: [
              { createdAt: { lt: createdAt } },
              { createdAt, id: { lt: afterId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true,
      title: true,
      kind: true,
      createdAt: true,
      activeRevisionId: true,
    },
  });

  const page = rows.slice(0, limit);
  const activeRevisions = page.flatMap((row) =>
    row.activeRevisionId
      ? [{ id: row.activeRevisionId, contractId: row.id }]
      : [],
  );
  const revisions = activeRevisions.length
    ? await tx.financeContractRevision.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          OR: activeRevisions,
        },
        select: {
          contractId: true,
          number: true,
          deadlineAt: true,
          timeZone: true,
        },
      })
    : [];
  const revisionByContract = new Map(
    revisions.map((revision) => [revision.contractId, revision]),
  );
  const items = page.map((row): HistoryItem => {
    const revision = revisionByContract.get(row.id);
    return {
      id: row.id,
      title: row.title,
      kind: row.kind as HistoryItem["kind"],
      createdAt: row.createdAt.toISOString(),
      activeRevision: revision
        ? {
            number: revision.number,
            deadlineAt: revision.deadlineAt.toISOString(),
            timeZone: revision.timeZone,
          }
        : null,
    };
  });

  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
