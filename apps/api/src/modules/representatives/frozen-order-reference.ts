import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-record.ts";
import { frozenSalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-representative-reference.ts";
import {
  entitled,
  entitlementsFor,
} from "../../platform/entitlements/entitlements.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";

/** Project Sales-owned history to an authorized Representatives reader. */
export async function projectFrozenReference(
  scope: Scope,
  snapshot: unknown,
): Promise<SalesRepresentativeReference | undefined> {
  const role = effectiveRole(scope, "representatives");
  if (role === "none" || !can({ role }, READ)) return undefined;

  const stored = frozenSalesRepresentativeReference.safeParse(snapshot);
  if (!stored.success) return undefined;
  if (stored.data.status === "unavailable") return { status: "unavailable" };

  // Retained Sales snapshots can be read after deactivation. Personal access
  // and the independent entitlement still apply to the historical projection.
  const rights = await entitlementsFor(scope.workspaceId);
  if (!entitled(rights, { module: "representatives" })) return undefined;
  if (stored.data.status === "unassigned") return { status: "unassigned" };
  const { representativeId, representativeName, ruleKey, ruleVersion } =
    stored.data;
  return {
    status: "assigned",
    representativeId,
    representativeName,
    ruleKey,
    ruleVersion,
  };
}
