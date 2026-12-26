import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { assertDispatchTransportRead } from "../logistics/contract.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

export async function requireDispatchWorkspace(tx: DbTx, scope: Scope) {
  if (loadConfig().ORBIT_SALES_DISPATCH_WORKSPACE !== "true")
    throw new DomainError("NOT_FOUND", 404);
  await requireModule(tx, scope);
  authorize(scope, READ);
  await assertDispatchTransportRead(tx, scope);
}
