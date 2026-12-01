import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleAvailable } from "../../platform/modules/contributions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
export const switchedOn = () => moduleAvailable("collaboration");
export const requireModule = (tx: DbTx, scope: Scope) =>
  assertModuleEnabled(tx, scope, "collaboration");
export async function active(tx: DbTx, scope: Scope) {
  try {
    await requireModule(tx, scope);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}
