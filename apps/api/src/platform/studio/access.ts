import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { StudioView } from "../../../../../packages/studio/src/layout.ts";
import {
  entitled,
  entitlementMode,
  entitlementsFor,
} from "../entitlements/entitlements.ts";
import { effectiveRole } from "../tenancy/module-roles.ts";
import {
  can,
  STUDIO_ADMIN,
  STUDIO_EDIT,
  STUDIO_PUBLISH,
  STUDIO_RESTORE,
  STUDIO_VIEW,
} from "../tenancy/permissions.ts";

export type StudioAccessRegistration = {
  view: Pick<StudioView, "module">;
  runtimeRead: PermissionDef;
  runtimeWrite: PermissionDef;
};

export type StudioViewRegistration = StudioAccessRegistration & {
  view: StudioView;
};

export async function studioDesignerEntitled(
  workspaceId: string,
): Promise<boolean> {
  return (
    entitlementMode() === "internal" ||
    entitled(await entitlementsFor(workspaceId), { feature: "studioDesigner" })
  );
}

export function studioPermissions(
  scope: Scope,
  registration: StudioAccessRegistration,
) {
  const project = { role: scope.projectRole ?? scope.role };
  const role = effectiveRole(scope, registration.view.module);
  const view =
    role !== "none" &&
    can({ role }, registration.runtimeRead) &&
    can(project, STUDIO_VIEW);
  const write = role !== "none" && can({ role }, registration.runtimeWrite);
  return {
    view,
    edit: view && write && can(project, STUDIO_EDIT),
    publish: view && write && can(project, STUDIO_PUBLISH),
    restore: view && write && can(project, STUDIO_RESTORE),
    admin: view && write && can(project, STUDIO_ADMIN),
  };
}
