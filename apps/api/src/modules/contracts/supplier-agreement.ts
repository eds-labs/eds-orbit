import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { companyIdentityForPartner } from "../crm/contract.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { contractReaderScope } from "./service.ts";

async function supplierContractScope(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
) {
  const actor = moduleScope(scope, "contracts");
  authorize(actor, READ);
  await requireModule(tx, actor);
  const company = await companyIdentityForPartner(tx, actor, partnerId);
  return {
    ...contractReaderScope(actor),
    companyId: company.id,
    kind: "supplier",
  };
}

const selectedContract = {
  id: true,
  title: true,
  activeRevisionId: true,
} as const;
const selectedRevision = { id: true, number: true, createdAt: true } as const;
type Contract = { title: string; activeRevisionId: string | null };
type Revision = { id: string; number: number; createdAt: Date };

function agreement(contract: Contract, revision: Revision) {
  return {
    revisionId: revision.id,
    title: contract.title,
    number: revision.number,
    approvedAt: revision.createdAt.toISOString(),
    active: contract.activeRevisionId === revision.id,
  };
}

export async function resolveSupplierAgreement(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  revisionId: string,
) {
  const where = await supplierContractScope(tx, scope, partnerId);
  const revision = await tx.financeContractRevision.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: revisionId,
    },
    select: { ...selectedRevision, contractId: true },
  });
  const contract =
    revision &&
    (await tx.financeContract.findFirst({
      where: { ...where, id: revision.contractId },
      select: selectedContract,
    }));
  if (!revision || !contract) throw new DomainError("NOT_FOUND", 404);
  return agreement(contract, revision);
}

const pageSize = 25;

export async function supplierAgreementChoices(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  q: string,
) {
  const where = await supplierContractScope(tx, scope, partnerId);
  const rows = await tx.financeContract.findMany({
    where: {
      ...where,
      activeRevisionId: { not: null },
      ...(q && { title: { contains: q, mode: "insensitive" } }),
    },
    select: selectedContract,
    orderBy: [{ title: "asc" }, { id: "asc" }],
    take: pageSize + 1,
  });
  const page = rows.slice(0, pageSize);
  if (!page.length) return { choices: [], hasMore: false };
  const revisions = await tx.financeContractRevision.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      OR: page.map(({ id, activeRevisionId }) => ({
        contractId: id,
        id: activeRevisionId!,
      })),
    },
    select: { ...selectedRevision, contractId: true },
  });
  const byContract = new Map(
    revisions.map((revision) => [revision.contractId, revision]),
  );
  return {
    choices: page.flatMap((contract) => {
      const revision = byContract.get(contract.id);
      return revision ? [agreement(contract, revision)] : [];
    }),
    hasMore: rows.length > pageSize,
  };
}
