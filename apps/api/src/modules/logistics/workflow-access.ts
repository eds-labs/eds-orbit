import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

export function shipmentWorkflowEnabled() {
  return loadConfig().ORBIT_LOGISTICS_SHIPMENT_WORKFLOW === "true";
}

export async function requireShipmentWorkflow(tx: DbTx, scope: Scope) {
  if (!shipmentWorkflowEnabled()) throw new DomainError("NOT_FOUND", 404);
  await requireModule(tx, scope);
  authorize(scope, READ);
}
