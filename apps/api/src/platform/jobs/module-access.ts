import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../shared.ts";
import { assertModuleEnabled } from "../modules/enforcement.ts";
import type { JobDef } from "./types.ts";

export type JobModuleDecision = { mode: "operate" | "reconcile" } | { mode: "blocked"; reason: string };

/** A blocked normal handler never doubles as the recovery handler. */
export async function jobModuleDecision(tx: DbTx, scope: Scope, owner: string | undefined, definition: JobDef, job: Record<string, unknown>): Promise<JobModuleDecision> {
  try {
    await assertModuleEnabled(tx, scope, owner);
    return { mode: "operate" };
  } catch (error) {
    if (!(error instanceof DomainError) || ![403, 404, 409].includes(error.status)) throw error;
    if (error.code !== "MODULE_NOT_FOUND" && definition.reconciliation && await definition.reconciliation.eligible(tx, scope, job)) {
      return { mode: "reconcile" };
    }
    return { mode: "blocked", reason: error.code };
  }
}
