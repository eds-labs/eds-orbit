import { withSavepoint } from "../../../../../packages/db/src/index.ts";
import type { SchedulerContribution } from "./types.ts";

const SCHEDULER_RETRY_MS = 60_000;

/** One contributor cannot leave the shared PostgreSQL transaction aborted. */
export function combineSchedulers(
  all: ReadonlyArray<readonly [string, SchedulerContribution]>,
): SchedulerContribution {
  return {
    async sweep(tx, scope, at, fault) {
      let queued = 0;
      for (const [name, scheduler] of all) {
        const part = await withSavepoint(
          tx,
          () => scheduler.sweep(tx, scope, at, fault),
          () => {
            fault?.(name);
            return { queued: 0 };
          },
        );
        queued += part.queued;
      }
      return { queued };
    },
    async nextDueAt(tx, scope, at, fault) {
      let next: Date | null = null;
      for (const [name, scheduler] of all) {
        const due = await withSavepoint(
          tx,
          () => scheduler.nextDueAt(tx, scope, at, fault),
          () => {
            fault?.(name);
            return new Date(at.valueOf() + SCHEDULER_RETRY_MS);
          },
        );
        if (due && (!next || due < next)) next = due;
      }
      return next;
    },
  };
}
