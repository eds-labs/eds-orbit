import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleAvailable } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
export const switchedOn = () => moduleAvailable("customer-portal");
export const requireModule = (tx: DbTx, s: Scope) =>
  assertModuleEnabled(tx, s, "customer-portal");
export async function active(tx: DbTx, s: Scope) {
  try {
    await requireModule(tx, s);
    return true;
  } catch (e) {
    if (e instanceof DomainError && [403, 404].includes(e.status)) return false;
    throw e;
  }
}
