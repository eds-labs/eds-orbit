import { authDb } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleRolesEnabled } from "../../platform/tenancy/module-roles.ts";
export async function contractReviewers(scope: Scope): Promise<string[]> {
  const [owners, members] = await Promise.all([
    authDb.workspaceMember.findMany({
      where: { workspaceId: scope.workspaceId, role: "owner" },
    }),
    authDb.projectMember.findMany({
      where: { projectId: scope.projectId },
      ...(moduleRolesEnabled()
        ? {
            include: {
              moduleRoles: {
                where: { moduleId: "contracts" },
              },
            },
          }
        : {}),
    }),
  ]);
  const users = new Set(owners.map((o) => o.userId));
  for (const member of members) {
    const override =
      (member as { moduleRoles?: Array<{ role: string }> }).moduleRoles?.find(
        (r: { role: string; moduleId?: string }) => r.moduleId === "contracts",
      )?.role;
    const role = member.role === "owner" ? "owner" : (override ?? member.role);
    if (role === "owner" || role === "editor") users.add(member.userId);
  }
  return [...users];
}
