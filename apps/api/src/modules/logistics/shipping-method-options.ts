import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { SETTINGS } from "./permissions.ts";
import { resolveShippingMethodForShipment } from "./shipping-master.ts";
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export function scopedSnapshot(scope: Scope, snapshot: ShippingMethodSnapshot) {
  return can(scope, SETTINGS)
    ? snapshot
    : { ...snapshot, baseAmount: null, baseCurrency: null };
}

export async function executableShippingMethods(tx: DbTx, scope: Scope) {
  const versions = await tx.logisticsShippingMethod.findMany({
    where: { ...tenant(scope), active: true },
    orderBy: { code: "asc" },
    select: { id: true, version: true },
  });
  const items = [];
  for (const { id, version } of versions) {
    try {
      const snapshot = await resolveShippingMethodForShipment(
        tx,
        scope,
        id,
        version,
      );
      items.push(snapshot);
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        ![
          "SHIPPING_METHOD_UNAVAILABLE",
          "SHIPPING_METHOD_CONFIGURATION_INVALID",
          "SHIPPING_PROVIDER_APPROVAL_REQUIRED",
          "SHIPPING_TEST_ACCOUNT_DISABLED",
        ].includes(error.code)
      )
        throw error;
    }
  }
  return items;
}
