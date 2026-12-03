import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { createWorkTask, workTaskAvailable } from "./contract.ts";

/** The Inventory workflow already owns the scoped project transaction. */
export async function productRecallTask(
  tx: DbTx,
  scope: Scope,
  originPath: string,
) {
  if (!(await workTaskAvailable(tx, scope)))
    throw new DomainError("RECALL_WORK_UNAVAILABLE", 404);
  const previous = await tx.workTask.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      originPath,
      source: "import",
    },
    select: { id: true },
  });
  if (previous) return previous;
  const task = await createWorkTask(
    tx,
    scope,
    { title: "Product safety follow-up" },
    originPath,
  );
  return { id: task.id };
}
