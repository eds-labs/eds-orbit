import { authDb } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleRolesEnabled } from "./module-roles.ts";
import { DomainError } from "../shared.ts";

/** Project members filtered by the requested module, never another business module. */
export async function moduleMembers(scope: Scope, moduleId: string) {
  const [owners, members] = await Promise.all([
    authDb.workspaceMember.findMany({
      where: { workspaceId: scope.workspaceId, role: "owner" },
    }),
    authDb.projectMember.findMany({
      where: { projectId: scope.projectId },
      ...(moduleRolesEnabled()
        ? { include: { moduleRoles: { where: { moduleId } } } }
        : {}),
    }),
  ]);
  const roles = new Map<string, "owner" | "editor" | "viewer">(
    owners.map((o) => [o.userId, "owner"]),
  );
  for (const member of members) {
    if (roles.get(member.userId) === "owner") continue;
    const override = (member as { moduleRoles?: Array<{ role: string }> })
      .moduleRoles?.[0]?.role;
    const role = member.role === "owner" ? "owner" : (override ?? member.role);
    if (role === "owner" || role === "editor" || role === "viewer")
      roles.set(member.userId, role);
  }
  const users = await authDb.user.findMany({
    where: { id: { in: [...roles.keys()] }, banned: false },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return users.map((u) => ({
    userId: u.id,
    name: u.name,
    role: roles.get(u.id)!,
  }));
}

export async function validateModuleMembers(
  scope: Scope,
  moduleId: string,
  ids: string[],
) {
  const allowed = new Set(
    (await moduleMembers(scope, moduleId)).map((m) => m.userId),
  );
  if (ids.some((id) => !allowed.has(id)))
    throw new DomainError("MODULE_MEMBER_INVALID", 422);
}
