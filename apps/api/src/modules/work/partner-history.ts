import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  workPartnerHistoryQuery,
  type WorkPartnerHistory,
  type WorkPartnerTaskLink,
} from "../../../../../packages/schemas/src/work-partner-history.ts";
import { createLink, removeLink } from "../../platform/links/links.ts";
import { DomainError } from "../../shared.ts";
import { requirePartnerHistoryAccess } from "../crm/contract.ts";
import { userActor } from "./common.ts";
import { requireProjectTask } from "./links.ts";

const taskPartnerLink = {
  sourceType: "work.task",
  targetType: "crm.partner",
  relation: "relates_to",
} as const;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const activePartnerLinks = (scope: Scope) => ({
  ...tenant(scope),
  ...taskPartnerLink,
  createdByKind: "user",
  removedAt: null,
});

type TaskRow = Omit<
  WorkPartnerHistory["items"][number],
  "createdAt" | "updatedAt" | "archivedAt"
> & {
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
};

/** Partner references can share project tasks. Personal and team tasks retain their native audience. */
export async function listWorkPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<WorkPartnerHistory> {
  const { limit, afterCreatedAt, afterId } =
    workPartnerHistoryQuery.parse(rawQuery);
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId);

  const cursor =
    afterCreatedAt && afterId
      ? Prisma.sql`AND (t."createdAt", t.id)
        < (${afterCreatedAt}::timestamptz, ${afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<TaskRow[]>`
    SELECT t.id, l.id AS "linkId", t.number, t.title, t."statusCategory",
           t."createdAt", t."updatedAt", t."archivedAt"
    FROM "ObjectLink" l
    JOIN "WorkTask" t
      ON t."workspaceId" = l."workspaceId"
     AND t."projectId" = l."projectId"
     AND t.id = l."sourceId"
    WHERE l."workspaceId" = ${scope.workspaceId}::uuid
      AND l."projectId" = ${scope.projectId}::uuid
      AND l."sourceType" = ${taskPartnerLink.sourceType}
      AND l."targetType" = ${taskPartnerLink.targetType}
      AND l."targetId" = ${partner.id}::uuid
      AND l.relation = ${taskPartnerLink.relation}
      AND l."createdByKind" = 'user'
      AND l."removedAt" IS NULL
      AND t.visibility = 'project'
      ${cursor}
    ORDER BY t."createdAt" DESC, t.id DESC
    LIMIT ${limit + 1}
  `;
  const items = rows.slice(0, limit).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  }));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

/** The project lock serializes attachment with unlink and native Work changes. */
export async function linkWorkPartnerTask(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  taskRef: { id: string } | { number: number },
): Promise<WorkPartnerTaskLink> {
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId, true);
  const task = await requireProjectTask(tx, scope, taskRef);
  const existing = await tx.objectLink.findFirst({
    where: {
      ...activePartnerLinks(scope),
      sourceId: task.id,
      targetId: partner.id,
    },
    select: { id: true },
  });
  if (existing) return { linkId: existing.id, taskId: task.id };

  const link = await createLink(
    tx,
    scope,
    {
      source: { type: taskPartnerLink.sourceType, id: task.id },
      target: { type: taskPartnerLink.targetType, id: partner.id },
      relation: taskPartnerLink.relation,
    },
    userActor(scope),
  );
  return { linkId: link.id, taskId: task.id };
}

export async function unlinkWorkPartnerTask(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  linkId: string,
): Promise<{ linkId: string; removed: true }> {
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId, true);
  const link = await tx.objectLink.findFirst({
    where: { ...activePartnerLinks(scope), id: linkId, targetId: partner.id },
    select: { id: true, sourceId: true },
  });
  if (!link) throw new DomainError("NOT_FOUND", 404);
  await requireProjectTask(tx, scope, { id: link.sourceId });
  await removeLink(tx, scope, link.id, userActor(scope), "work");
  return { linkId: link.id, removed: true };
}

export function isWorkPartnerTaskLink(
  sourceType: string,
  targetType: string,
  relation: string,
) {
  return (
    sourceType === taskPartnerLink.sourceType &&
    targetType === taskPartnerLink.targetType &&
    relation === taskPartnerLink.relation
  );
}

/** Generic Work link deletion must respect the same task audience and partner rights. */
export async function removeWorkLink(tx: DbTx, scope: Scope, linkId: string) {
  const link = await tx.objectLink.findFirst({
    where: {
      ...tenant(scope),
      id: linkId,
      removedAt: null,
      OR: [
        { sourceType: { startsWith: "work." } },
        { targetType: { startsWith: "work." } },
      ],
    },
    select: {
      sourceType: true,
      sourceId: true,
      targetType: true,
      targetId: true,
      relation: true,
    },
  });
  if (!link) throw new DomainError("NOT_FOUND", 404);
  if (link.sourceType === "work.task")
    await requireProjectTask(tx, scope, { id: link.sourceId });
  if (link.targetType === "work.task")
    await requireProjectTask(tx, scope, { id: link.targetId });
  if (isWorkPartnerTaskLink(link.sourceType, link.targetType, link.relation))
    await requirePartnerHistoryAccess(tx, scope, link.targetId, true);
  await removeLink(tx, scope, linkId, userActor(scope), "work");
}
