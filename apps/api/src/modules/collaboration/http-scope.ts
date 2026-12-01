import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { scopeFor, type Auth } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireModule } from "./gate.ts";
export async function inModule<T>(
  auth: Auth,
  req: Parameters<typeof scopeFor>[1],
  required: PermissionDef,
  run: (tx: DbTx, s: Scope, p: Record<string, string>) => Promise<T>,
) {
  const params = req.params as Record<string, string>;
  const scope = moduleScope(
    await scopeFor(auth, req, params.projectId!),
    "collaboration",
  );
  authorize(scope, required);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireModule(tx, scope);
    return run(tx, scope, params);
  });
}
