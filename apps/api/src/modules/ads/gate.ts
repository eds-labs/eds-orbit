import { moduleActive } from "../../platform/modules/enforcement.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { DomainError } from "../../shared.ts";

// The ads module is opt-in twice: ORBIT_ADS must be on for the installation,
// and the project's owner must have enabled the module (an explicit
// ProjectModule row).

/** True while the module is switched on for this installation (ORBIT_ADS). */
export const adsSwitchedOn = () => loadConfig().ORBIT_ADS === "true";

/** True when the module may run in the project. */
export async function adsActive(tx: DbTx, scope: Scope) {
  return moduleActive(tx, scope, "ads");
}

/** Throws 404 ADS_DISABLED unless the module may run in the project. */
export async function requireAds(tx: DbTx, scope: Scope) {
  if (!(await adsActive(tx, scope))) throw new DomainError("ADS_DISABLED", 404);
}
