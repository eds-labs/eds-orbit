import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { assertModuleEnabled } from "../modules/enforcement.ts";
import { data, DomainError } from "../shared.ts";
import { actorScope } from "../tenancy/member-scope.ts";

export const INDEX_REFRESH_RUNS = "knowledge_index_refresh_runs";

export const refreshRunWhere = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
  kind: INDEX_REFRESH_RUNS,
});

export async function requireRefreshOwner(tx: DbTx, s: Scope, userId: string) {
  await assertModuleEnabled(tx, s, "knowledge");
  const actor = await actorScope(s.workspaceId, s.projectId, userId);
  if (actor?.role !== "owner") throw new DomainError("OWNER_REQUIRED", 403);
  return actor;
}

/** All management batches require Knowledge; only managed batches require a refresh run. */
export async function assertManagedIndexRefresh(
  tx: DbTx,
  s: Scope,
  indexId: string,
  evaluationId?: string,
) {
  // This guard is also called immediately before a paid batch transmits. A
  // manually initiated job has no refresh run but must not bypass revocation.
  // Evaluation jobs belong to their exact refresh record. An independently
  // approved evaluation may use a complete generation from a terminal run.
  await assertModuleEnabled(tx, s, "knowledge");
  const run = await tx.entity.findFirst({
    where: {
      ...refreshRunWhere(s),
      AND: [
        { data: { path: ["indexId"], equals: indexId } },
        ...(evaluationId
          ? [{ data: { path: ["evaluationId"], equals: evaluationId } }]
          : []),
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!run) return;
  const value = data(run);
  if (value.status !== "running")
    throw new DomainError("INDEX_REFRESH_STOPPED", 409);
  await requireRefreshOwner(tx, s, value.ownerId);
}
