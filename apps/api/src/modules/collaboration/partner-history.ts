import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  calendarPartnerHistoryQuery,
  type CalendarPartnerHistory,
  type CalendarPartnerLink,
} from "../../../../../packages/schemas/src/calendar-partner-history.ts";
import { requirePartnerHistoryAccess } from "../crm/contract.ts";
import { createLink, removeLink } from "../../platform/links/links.ts";
import type { LinkTypeDef } from "../../platform/links/types.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { meeting } from "./meetings.ts";
import { requireModule } from "./gate.ts";
import { READ, WRITE } from "./permissions.ts";

const spec = {
  sourceType: "collaboration.session",
  targetType: "crm.partner",
  relation: "relates_to",
} as const;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

const active = (s: Scope) => ({
  ...tenant(s),
  ...spec,
  removedAt: null,
  createdByKind: "user",
});

const participantJoin = Prisma.sql`
  JOIN "WorkMeetingSeries" series
    ON series.id = session."seriesId"
   AND series."workspaceId" = session."workspaceId"
   AND series."projectId" = session."projectId"
`;

export const collaborationSessionLinkType: LinkTypeDef = {
  label: { en: "Meeting session", de: "Besprechungstermin" },
  linkPermission: READ,
  acceptsPair: ({ source, target, relation }) =>
    source.type === spec.sourceType &&
    target.type === spec.targetType &&
    relation === spec.relation,
  hideUnresolved: true,
  async resolve(tx, s, ids) {
    if (!ids.length) return new Map();
    // Pruning checks source existence and must not drop links on audience changes.
    const existenceOnly = s.userId === "worker";
    const audience = existenceOnly
      ? Prisma.empty
      : Prisma.sql`AND ${s.userId} = ANY(series."participantIds")`;
    const rows = await tx.$queryRaw<Array<{ id: string; title: string }>>`
      SELECT session.id, CASE WHEN ${existenceOnly} THEN '' ELSE series.title END AS title
      FROM "WorkMeetingSession" session
      ${participantJoin}
      WHERE session."workspaceId" = ${s.workspaceId}::uuid
        AND session."projectId" = ${s.projectId}::uuid
        AND session.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        ${audience}
    `;
    return new Map(
      rows.map(({ id, title }) => [
        id,
        {
          title,
          href: `/p/${s.projectId}/collaboration?session=${id}`,
          sensitive: true,
        },
      ]),
    );
  },
};

type Row = Omit<
  CalendarPartnerHistory["items"][number],
  "startsAt" | "endsAt"
> & {
  startsAt: Date;
  endsAt: Date;
};

/** The CRM panel only receives explicitly linked meetings the member can open. */
export async function listCalendarPartnerHistory(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  input: unknown,
): Promise<CalendarPartnerHistory> {
  const { limit, afterStartsAt, afterId } =
    calendarPartnerHistoryQuery.parse(input);
  const partner = await requirePartnerHistoryAccess(tx, s, partnerId);
  const canLink = can(s, WRITE);
  const cursor =
    afterStartsAt && afterId
      ? Prisma.sql`AND (session."startsAt", session.id) < (${afterStartsAt}::timestamptz, ${afterId}::uuid)`
      : Prisma.empty;
  const rows = await tx.$queryRaw<Row[]>`
    SELECT session.id, link.id AS "linkId", series.title, session."startsAt",
           session."startsAt" + series."durationMinutes" * interval '1 minute' AS "endsAt",
           series."timeZone", series."organizerId" = ${s.userId} AND ${canLink} AS "canUnlink"
    FROM "ObjectLink" link
    JOIN "WorkMeetingSession" session
      ON session.id = link."sourceId"
     AND session."workspaceId" = link."workspaceId"
     AND session."projectId" = link."projectId"
    ${participantJoin}
    WHERE link."workspaceId" = ${s.workspaceId}::uuid
      AND link."projectId" = ${s.projectId}::uuid
      AND link."sourceType" = ${spec.sourceType}
      AND link."targetType" = ${spec.targetType}
      AND link."targetId" = ${partner.id}::uuid
      AND link.relation = ${spec.relation}
      AND link."createdByKind" = 'user' AND link."removedAt" IS NULL
      AND ${s.userId} = ANY(series."participantIds")
      ${cursor}
    ORDER BY session."startsAt" DESC, session.id DESC
    LIMIT ${limit + 1}
  `;
  const items = rows.slice(0, limit).map((row) => ({
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  }));
  const last = items.at(-1);
  return {
    canLink,
    items,
    next:
      rows.length > limit && last
        ? { startsAt: last.startsAt, id: last.id }
        : null,
  };
}

async function organizer(tx: DbTx, s: Scope, id: string) {
  const { series, session } = await meeting(tx, s, id);
  if (series.organizerId !== s.userId) throw new DomainError("FORBIDDEN", 403);
  return session;
}

export async function linkCalendarPartnerSession(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  sessionId: string,
): Promise<CalendarPartnerLink> {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const partner = await requirePartnerHistoryAccess(tx, s, partnerId, true);
  const session = await organizer(tx, s, sessionId);
  const existing = await tx.objectLink.findFirst({
    where: { ...active(s), sourceId: session.id, targetId: partner.id },
    select: { id: true },
  });
  const link =
    existing ??
    (await createLink(
      tx,
      s,
      {
        source: { type: spec.sourceType, id: session.id },
        target: { type: spec.targetType, id: partner.id },
        relation: spec.relation,
      },
      { kind: "user", id: s.userId },
    ));
  return { linkId: link.id, sessionId: session.id };
}

export async function unlinkCalendarPartnerSession(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  linkId: string,
): Promise<{ linkId: string; removed: true }> {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const partner = await requirePartnerHistoryAccess(tx, s, partnerId, true);
  const link = await tx.objectLink.findFirst({
    where: { ...active(s), id: linkId, targetId: partner.id },
    select: { sourceId: true },
  });
  if (!link) throw new DomainError("NOT_FOUND", 404);
  await organizer(tx, s, link.sourceId);
  await removeLink(
    tx,
    s,
    linkId,
    { kind: "user", id: s.userId },
    "collaboration",
  );
  return { linkId, removed: true };
}
