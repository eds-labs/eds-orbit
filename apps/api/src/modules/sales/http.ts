import {
  scoped,
  scopedRead,
  jsonSafe,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { scopeFor, type Auth } from "../../platform/tenancy/auth.ts";
import { requireModule } from "./gate.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
type Params = { projectId: string; id?: string; number?: string };
export async function inModule<T>(
  auth: Auth,
  req: Parameters<typeof scopeFor>[1],
  permission: PermissionDef,
  fn: (tx: DbTx, s: Scope, params: Params) => Promise<T>,
  options?: { personal: true } | { readOnly: true },
) {
  const p = req.params as Params;
  const s = await scopeFor(auth, req, p.projectId.toLowerCase(), permission);
  const work = async (tx: DbTx) => {
    await requireModule(tx, s);
    return fn(tx, s, p);
  };
  return jsonSafe(
    await (options && "personal" in options
      ? userScoped(s, work)
      : options && "readOnly" in options
        ? scopedRead(s.workspaceId, s.projectId, work, undefined, {
            consistent: true,
          })
        : scoped(s.workspaceId, s.projectId, work)),
  );
}
