import {assertModuleEnabled} from "../../platform/modules/enforcement.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { DomainError } from "../../shared.ts";

// Finance is opt-in twice, like support: ORBIT_FINANCE must be on for the
// installation, and the project's owner must have enabled the module. The
// explicit row matters because, while ORBIT_MODULES is off, the platform
// counts every module as enabled.

/** True while finance is switched on for this installation (ORBIT_FINANCE). */
export const financeSwitchedOn = () => loadConfig().ORBIT_FINANCE === "true";

/** True when finance may run in the project. */
export async function financeActive(tx: DbTx, scope: Scope) {
 try{await assertModuleEnabled(tx,scope,"finance");return true;}
 catch(e){if(e instanceof DomainError&&[403,404].includes(e.status))return false;throw e;}
}
/** Authoritative installation, entitlement and activation guard. */
export async function requireFinance(tx:DbTx,scope:Scope){
 try{await assertModuleEnabled(tx,scope,"finance");}
 catch(e){if(e instanceof DomainError&&e.code==="MODULE_DISABLED")throw new DomainError("FINANCE_DISABLED",404);throw e;}
}
