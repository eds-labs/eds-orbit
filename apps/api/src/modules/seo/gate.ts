import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  entitled,
  entitlementsFor,
} from "../../platform/entitlements/entitlements.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { assertSeoTier, type SeoTier } from "./seo-licensing.ts";
import { SEO_MODULE_ID } from "./manifest.ts";

export const seoSwitchedOn = () => loadConfig().ORBIT_SEO === "true";

export async function requireSeoAccess(
  tx: DbTx,
  scope: Scope,
  permission: PermissionDef,
  tier: SeoTier = "basic",
) {
  authorize(moduleScope(scope, SEO_MODULE_ID), permission);
  try { await assertModuleEnabled(tx, scope, SEO_MODULE_ID); }
  catch (error) {
    if (error instanceof DomainError && error.code === "MODULE_ENTITLEMENT_REQUIRED")
      throw new DomainError("SEO_ENTITLEMENT_REQUIRED", 403);
    if (error instanceof DomainError && error.status === 404)
      throw new DomainError("SEO_DISABLED", 404);
    throw error;
  }
  const entitlements = await entitlementsFor(scope.workspaceId);
  if (!entitled(entitlements, { module: SEO_MODULE_ID }))
    throw new DomainError("SEO_ENTITLEMENT_REQUIRED", 403);
  assertSeoTier(entitlements, tier);
  return entitlements;
}
