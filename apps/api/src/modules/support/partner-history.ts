import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  supportPartnerHistoryQuery,
  supportPartnerTicketLinkInput,
  type SupportPartnerHistory,
  type SupportPartnerTicketLink,
} from "../../../../../packages/schemas/src/support-partner-history.ts";
import { createLink, removeLink } from "../../platform/links/links.ts";
import { DomainError } from "../../shared.ts";
import { requirePartnerHistoryAccess } from "../crm/contract.ts";

const ticketPartnerLink = {
  sourceType: "support.ticket",
  targetType: "crm.partner",
  relation: "relates_to",
  createdByKind: "user",
} as const;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const activePartnerLinks = (scope: Scope) => ({
  ...tenant(scope),
  ...ticketPartnerLink,
  removedAt: null,
});
const userActor = ({ userId }: Scope) => ({
  kind: "user" as const,
  id: userId,
});

type TicketRow = Omit<
  SupportPartnerHistory["items"][number],
  "createdAt" | "updatedAt"
> & {
  createdAt: Date;
  updatedAt: Date;
};

/** Scope and canonical operator links are resolved before applying the cursor. */
export async function listSupportPartnerHistory(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawQuery: unknown,
): Promise<SupportPartnerHistory> {
  const { limit, afterCreatedAt, afterId } =
    supportPartnerHistoryQuery.parse(rawQuery);
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId);

  const cursor =
    afterCreatedAt && afterId
      ? Prisma.sql`AND (t."createdAt", t.id)
        < (${afterCreatedAt}::timestamptz, ${afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<TicketRow[]>`
    SELECT t.id, l.id AS "linkId", t.number, t.subject, t.status, t."createdAt", t."updatedAt"
    FROM "ObjectLink" l
    JOIN "SupportTicket" t
      ON t."workspaceId" = l."workspaceId"
     AND t."projectId" = l."projectId"
     AND t.id = l."sourceId"
    WHERE l."workspaceId" = ${scope.workspaceId}::uuid
      AND l."projectId" = ${scope.projectId}::uuid
      AND l."sourceType" = ${ticketPartnerLink.sourceType}
      AND l."targetType" = ${ticketPartnerLink.targetType}
      AND l."targetId" = ${partner.id}::uuid
      AND l.relation = ${ticketPartnerLink.relation}
      AND l."createdByKind" = ${ticketPartnerLink.createdByKind}
      AND l."removedAt" IS NULL
      ${cursor}
    ORDER BY t."createdAt" DESC, t.id DESC
    LIMIT ${limit + 1}
  `;
  const items = rows.slice(0, limit).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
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

/** This runs in the project transaction, which serializes competing links. */
export async function linkSupportPartnerTicket(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  rawBody: unknown,
): Promise<SupportPartnerTicketLink> {
  const { ticketNumber } = supportPartnerTicketLinkInput.parse(rawBody);
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId, true);
  const ticket = await tx.supportTicket.findFirst({
    where: { ...tenant(scope), number: ticketNumber },
    select: { id: true, mergedIntoTicketId: true },
  });
  if (!ticket) throw new DomainError("TICKET_NOT_FOUND", 404);

  const existing = await tx.objectLink.findFirst({
    where: { ...activePartnerLinks(scope), sourceId: ticket.id },
    select: { id: true, targetId: true },
  });
  if (existing) {
    if (existing.targetId !== partner.id)
      throw new DomainError("SUPPORT_TICKET_PARTNER_CONFLICT", 409);
    return { linkId: existing.id, ticketId: ticket.id };
  }
  if (ticket.mergedIntoTicketId) throw new DomainError("TICKET_MERGED", 409);

  const link = await createLink(
    tx,
    scope,
    {
      source: { type: ticketPartnerLink.sourceType, id: ticket.id },
      target: { type: ticketPartnerLink.targetType, id: partner.id },
      relation: ticketPartnerLink.relation,
    },
    userActor(scope),
  );
  return { linkId: link.id, ticketId: ticket.id };
}

export async function unlinkSupportPartnerTicket(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  linkId: string,
): Promise<{ linkId: string; removed: true }> {
  const partner = await requirePartnerHistoryAccess(tx, scope, partnerId, true);
  const link = await tx.objectLink.findFirst({
    where: { ...activePartnerLinks(scope), id: linkId, targetId: partner.id },
    select: { id: true },
  });
  if (!link) throw new DomainError("NOT_FOUND", 404);
  await removeLink(tx, scope, link.id, userActor(scope), "support");
  return { linkId: link.id, removed: true };
}
