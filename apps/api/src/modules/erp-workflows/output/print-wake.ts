import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { tenant } from "../definitions.ts";
import { advanceQueue } from "../runs.ts";
import { ERP_PRINT_JOB_KIND } from "./kinds.ts";

/** Requeue only active runs whose current print step has all its receipts.
 * Called in the same project-locked transaction as the print acknowledgment.
 * The worker still validates the pinned run and its original actor. */
export async function wakePrintedRuns(tx: DbTx, scope: Scope, jobId: string) {
  const match = JSON.stringify({ printJobs: [{ id: jobId }] });
  const ready = await tx.$queryRaw<{ id: string }[]>`
    SELECT run.id
    FROM "ErpWorkflowRun" AS run
    JOIN "ErpWorkflowStep" AS step ON step."workspaceId" = run."workspaceId"
      AND step."projectId" = run."projectId" AND step."runId" = run.id
      AND step."index" = run.cursor
    JOIN "ErpWorkflowDefinition" AS definition
      ON definition."workspaceId" = run."workspaceId" AND definition."projectId" = run."projectId"
      AND definition.id = run."definitionId"
    JOIN "Project" AS project ON project."workspaceId" = run."workspaceId"
      AND project.id = run."projectId"
    WHERE run."workspaceId" = ${scope.workspaceId}::uuid
      AND run."projectId" = ${scope.projectId}::uuid
      AND run.state = 'waiting' AND run."errorCode" = 'ERP_WORKFLOW_OUTPUT_PRINT_PENDING'
      AND definition."activeVersionId" IS NOT NULL AND NOT project.paused
      AND step.result @> ${match}::jsonb
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(step.result->'printJobs') AS receipt
        WHERE NOT EXISTS (
          SELECT 1 FROM "Entity" AS print
          WHERE print."workspaceId" = run."workspaceId" AND print."projectId" = run."projectId"
            AND print.id = (receipt->>'id')::uuid AND print.kind = ${ERP_PRINT_JOB_KIND}
            AND print.data->>'state' IN ('accepted', 'printed')
        )
      )
    ORDER BY run."updatedAt", run.id
    LIMIT 25
  `;
  if (!ready.length) return;
  const runs = await tx.erpWorkflowRun.findMany({
    where: { ...tenant(scope), id: { in: ready.map(({ id }) => id) } },
  });
  for (const run of runs) await advanceQueue(tx, scope, run);
}
