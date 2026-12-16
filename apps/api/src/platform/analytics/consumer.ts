import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import { authorize } from "../tenancy/permissions.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { assertModuleEnabled } from "../modules/enforcement.ts";
import { DomainError } from "../../shared.ts";
import {
  readWebsiteAnalytics,
  type WebsiteAnalyticsBinding,
  type WebsiteAnalyticsRequest,
} from "./providers.ts";

/** A data provider's permission does not confer access to a consumer module. */
export async function currentAnalyticsConsumer(
  scope: Scope,
  module: string,
  required: PermissionDef,
) {
  authorize(moduleScope(scope, module), required);
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("ANALYTICS_CONSUMER_ACCESS_REVOKED", 403);
  authorize(moduleScope(current, module), required);
  await scoped(current.workspaceId, current.projectId, (tx) =>
    assertModuleEnabled(tx, current, module),
  );
  return current;
}
export async function readModuleWebsiteAnalytics(
  scope: Scope,
  module: string,
  required: PermissionDef,
  binding: WebsiteAnalyticsBinding,
  request: WebsiteAnalyticsRequest,
) {
  const current = await currentAnalyticsConsumer(scope, module, required);
  const result = await readWebsiteAnalytics(current, binding, request);
  await currentAnalyticsConsumer(scope, module, required);
  return result;
}
