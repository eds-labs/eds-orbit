import {
  scoped,
  jsonSafe,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { scopeFor, type Auth } from "../../platform/tenancy/auth.ts";
import { requireModule } from "./gate.ts";
type Params = { projectId: string; id?: string; number?: string };
export async function inModule<T>(
  auth: Auth,
  req: Parameters<typeof scopeFor>[1],
  permission: PermissionDef,
  fn: (tx: DbTx, s: Scope, params: Params) => Promise<T>,
) {
  const p = req.params as Params;
  const s = await scopeFor(auth, req, p.projectId, permission);
  return jsonSafe(
    await scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireModule(tx, s);
      return fn(tx, s, p);
    }),
  );
}
