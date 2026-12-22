import { ZodError } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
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

/** The Sales owner has authorized the order and resolves its pinned method.
 * This internal projection exposes configuration validity and revisions only. */
export async function readSalesShipmentMethodReadiness(
  tx: DbTx,
  scope: Scope,
  methodId: string,
) {
  if (!(await moduleActive(tx, scope, "logistics"))) return null;
  const method = await tx.logisticsShippingMethod.findFirst({
    where: {
      ...tenant(scope),
      id: methodId,
      active: true,
      type: { not: "pickup" },
    },
    select: { version: true },
  });
  if (!method) return null;
  try {
    const { methodVersion, senderProfileVersion, accountVersion } =
      await resolveShippingMethodForShipment(
        tx,
        scope,
        methodId,
        method.version,
      );
    return { methodId, methodVersion, senderProfileVersion, accountVersion };
  } catch (error) {
    if (
      error instanceof ZodError ||
      (error instanceof DomainError &&
        [403, 404, 409, 422].includes(error.status))
    )
      return null;
    throw error;
  }
}
