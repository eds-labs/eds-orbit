import {
  authDb,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { systemAudit } from "../administration/audit.ts";
import { audit, DomainError } from "../shared.ts";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";
import { projectObjectStorageTarget } from "../files/deleted-project-objects.ts";
import { pauseProject } from "./pause.ts";

function projectWhere(scope: Scope) {
  return {
    id: scope.projectId,
    workspaceId: scope.workspaceId,
    kind: "project",
  };
}

async function deletionBlocker(tx: DbTx) {
  const [result] = await tx.$queryRaw<{ blocker: string | null }[]>`
    SELECT public.orbit_project_deletion_blocker() AS blocker
  `;
  return result!.blocker;
}

export function projectLifecycle(scope: Scope) {
  authorize(scope, PROJECT_OWN);
  return scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      const project = await tx.project.findFirst({
        where: projectWhere(scope),
        select: { archivedAt: true },
      });
      if (!project) throw new DomainError("NOT_FOUND", 404);
      return { ...project, deletionBlocker: await deletionBlocker(tx) };
    },
    authDb,
  );
}

export function setProjectArchived(scope: Scope, archived: boolean) {
  authorize(scope, PROJECT_OWN);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const project = await tx.project.findFirst({ where: projectWhere(scope) });
    if (!project) throw new DomainError("NOT_FOUND", 404);
    if (Boolean(project.archivedAt) === archived)
      return { archivedAt: project.archivedAt };
    if (archived && !project.paused)
      await pauseProject(tx, scope, true, { notify: false });
    const updated = await tx.project.update({
      where: { id: scope.projectId },
      data: { archivedAt: archived ? new Date() : null, workDueAt: new Date() },
      select: { archivedAt: true },
    });
    await audit(
      tx,
      scope,
      archived ? "project.archive" : "project.restore",
      scope.projectId,
      {},
    );
    return updated;
  });
}

export function deleteProject(scope: Scope, confirmation: string) {
  authorize(scope, PROJECT_OWN);
  return scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      const where = projectWhere(scope);
      // FOR UPDATE also excludes inserts that take a foreign-key lock on Project.
      await tx.$queryRaw`
      SELECT id FROM public."Project"
      WHERE id = ${where.id}::uuid AND "workspaceId" = ${where.workspaceId}::uuid
        AND kind = ${where.kind}
      FOR UPDATE
    `;
      const project = await tx.project.findFirst({
        where: {
          ...where,
          OR: [
            {
              members: {
                some: {
                  userId: scope.userId,
                  role: "owner",
                  user: { banned: false },
                },
              },
            },
            {
              workspace: {
                members: {
                  some: {
                    userId: scope.userId,
                    role: "owner",
                    user: { banned: false },
                  },
                },
              },
            },
          ],
        },
        select: { name: true },
      });
      if (!project) throw new DomainError("NOT_FOUND", 404);
      if (confirmation !== project.name)
        throw new DomainError("PROJECT_DELETE_CONFIRMATION_MISMATCH", 400);
      const blocker = await deletionBlocker(tx);
      if (blocker) throw new DomainError(blocker, 409);
      const [cleanup] = await tx.$queryRaw<{ ready: boolean }[]>`
      SELECT public.orbit_queue_deleted_project_objects(${projectObjectStorageTarget()}::text) AS ready
    `;
      if (!cleanup?.ready)
        throw new DomainError("PROJECT_FILE_STORAGE_UNAVAILABLE", 409);
      await tx.project.delete({ where });
      // The system audit is independent of the project and survives the cascade.
      await systemAudit(
        {
          action: "project.delete",
          actorId: scope.userId,
          targetType: "project",
          targetId: scope.projectId,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        },
        tx,
      );
      return { deleted: true };
    },
    authDb,
  );
}
