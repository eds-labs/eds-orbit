import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredSchedulers } from "../modules/contributions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { combineSchedulers } from "./scheduler-contributions.ts";
import type { SchedulerFault } from "./types.ts";

const projectSchedulers = async (tx: DbTx, scope: Scope) =>
  combineSchedulers(
    registeredSchedulers(await enabledModules(tx, scope)).map((scheduler, index) => [
      `module-scheduler-${index}`, scheduler,
    ]),
  );

/**
 * The per-project sweep (WP1.6): nothing runs for a paused project; else
 * every registered scheduler contribution of an enabled module runs in the
 * sweep transaction.
 */
export async function sweepProject(tx: DbTx, scope: Scope, at = new Date(), fault?: SchedulerFault) {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
  });
  if (project.paused) return { queued: 0 };
  // A disabled module's sweep does not run (WP2.4).
  return (await projectSchedulers(tx, scope)).sweep(tx, scope, at, fault);
}
/**
 * Earliest future time at which sweepProject can change state without any new write.
 * Writes wake a project through database triggers; this covers purely time-based transitions.
 */
export async function nextSweepAt(tx: DbTx, scope: Scope, at = new Date(), fault?: SchedulerFault) {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
  });
  if (project.paused) return null;
  return (await projectSchedulers(tx, scope)).nextDueAt(tx, scope, at, fault);
}
