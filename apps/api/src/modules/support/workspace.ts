import { previewCustomerReply } from "../../platform/templates/customer-reply.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { SUPPORT_NOTES_READ } from "./permissions.ts";
import { inboxRulesSchema } from "./settings.ts";
import { audit, DomainError } from "../../shared.ts";
import { supportAgents } from "./agents.ts";
import { deliverMessage } from "./channels/deliver.ts";
import { notifyAssigned, notifyMentions } from "./automations.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { SUPPORT_DRAFT, ticketAiCost, type SupportActor } from "./ai.ts";
import { SUPPORT_TICKET_SUBJECT } from "./agent-events.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import {
  attachFiles,
  dueTimes,
  OPEN_STATUSES,
  SLA_ACTIVE_STATUSES,
  SLA_AT_RISK_MINUTES,
  SLA_DUE_AT_SQL,
  slaDueAt,
  slaWhere,
  supportFiles,
  supportSettings,
  ticketEvent,
} from "./common.ts";

// The agent workspace (WP5.2): lists, the timeline, replies and notes, field
// changes, merges and contacts. Audits and events carry ids and field
// values only (Q-12a).

/** Every ticket status (the DB check SupportTicket_status_check allows these). */
export const TICKET_STATUSES = [
  "new",
  "open",
  "pending_customer",
  "pending_internal",
  "resolved",
  "closed",
] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const STATUSES = TICKET_STATUSES;
const PRIORITIES = TICKET_PRIORITIES;

export const ticketListInput = z
  .object({
    view: z.enum(["mine", "unassigned", "all"]).default("all"),
    status: z.enum(STATUSES).optional(),
    inboxId: z.uuid().optional(),
    category: z.string().max(41).optional(),
    tag: z.string().max(41).optional(),
    priority: z.enum(PRIORITIES).optional(),
    assigneeUserId: z.string().min(1).max(100).nullable().optional(),
    createdFrom: z.iso.datetime().optional(),
    createdTo: z.iso.datetime().optional(),
    updatedFrom: z.iso.datetime().optional(),
    updatedTo: z.iso.datetime().optional(),
    sort: z.enum(["updated", "sla"]).default("updated"),
    openOnly: z.enum(["true", "false"]).default("false"),
    q: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict();

const cursorOf = (row: { updatedAt: Date; id: string }) =>
  Buffer.from(`${row.updatedAt.toISOString()}|${row.id}`).toString("base64url");
function parseCursor(raw: string) {
  const [at, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const date = new Date(at ?? "");
  if (Number.isNaN(date.getTime()) || !z.uuid().safeParse(id).success)
    throw new DomainError("CURSOR_INVALID", 400);
  return { at: date, id: id! };
}

// The "sla" order has its own cursor: "sla|<due time or ->|<id>". Its first
// part keeps it apart from an "updated" cursor, which starts with a date.
const slaCursorOf = (row: Parameters<typeof slaDueAt>[0] & { id: string }) =>
  Buffer.from(`sla|${slaDueAt(row)?.toISOString() ?? "-"}|${row.id}`).toString(
    "base64url",
  );
/** Native list cursor for a bounded transport page ending at this ticket. */
export function ticketListCursor(
  row: Parameters<typeof slaCursorOf>[0] & { id: string; updatedAt: Date },
  sort: "updated" | "sla",
) {
  return sort === "sla" ? slaCursorOf(row) : cursorOf(row);
}
function parseSlaCursor(raw: string) {
  const [kind, at, id] = Buffer.from(raw, "base64url")
    .toString("utf8")
    .split("|");
  const date = at === "-" ? null : new Date(at ?? "");
  if (
    kind !== "sla" ||
    (date && Number.isNaN(date.getTime())) ||
    !z.uuid().safeParse(id).success
  )
    throw new DomainError("CURSOR_INVALID", 400);
  return { at: date, id: id! };
}

/** The contacts and message tickets a search term matches. */
async function searchMatches(tx: DbTx, scope: Scope, q: string) {
  const contacts = await tx.supportContact.findMany({
    where: {
      projectId: scope.projectId,
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
      ],
    },
    select: { id: true },
  });
  const internal = can(scope, SUPPORT_NOTES_READ);
  const messages = await tx.$queryRaw<{ ticketId: string }[]>`
    SELECT DISTINCT "ticketId" FROM "SupportMessage"
     WHERE "projectId" = ${scope.projectId}::uuid
       AND (${internal} OR ("visibleToCustomer" = true
         AND "kind" NOT IN ('internal_note', 'ai_draft')))
       AND "searchVector" @@ plainto_tsquery('simple', ${q})`;
  return {
    contactIds: contacts.map((c) => c.id),
    ticketIds: messages.map((m) => m.ticketId),
  };
}

/** A LIKE pattern matching `q` anywhere, with its wildcards taken literally. */
const likeContains = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Tickets of the project, newest change first (`sort=sla`: earliest pending
 * due time first, nulls last), with a keyset cursor.
 */
export async function listTickets(tx: DbTx, scope: Scope, raw: unknown) {
  const input = ticketListInput.parse(raw);
  for (const [from, to] of [
    [input.createdFrom, input.createdTo],
    [input.updatedFrom, input.updatedTo],
  ])
    if (from && to && Date.parse(from) > Date.parse(to))
      throw new DomainError("DATE_RANGE_INVALID", 400);
  const sla = input.sort === "sla";
  const search = input.q
    ? await searchMatches(tx, scope, input.q)
    : { contactIds: [], ticketIds: [] };
  const { rows, more } = sla
    ? await slaPage(tx, scope, input, search)
    : await updatedPage(tx, scope, input, search);
  const page = rows.slice(0, input.limit);
  const contacts = await tx.supportContact.findMany({
    where: {
      projectId: scope.projectId,
      id: { in: [...new Set(page.map((t) => t.contactId))] },
    },
    select: { id: true, name: true, email: true },
  });
  return {
    items: page.map((t) => ({
      ...t,
      contact: contacts.find((c) => c.id === t.contactId) ?? null,
    })),
    // An empty page with more behind it (all its tickets erased between the
    // reads) has no row to continue from; paging ends there.
    nextCursor:
      more && page.length
        ? sla
          ? slaCursorOf(page.at(-1)!)
          : cursorOf(page.at(-1)!)
        : null,
  };
}

type ListInput = z.infer<typeof ticketListInput>;
type Search = { contactIds: string[]; ticketIds: string[] };

/** One page of tickets, newest change first, and whether more follow. */
async function updatedPage(
  tx: DbTx,
  scope: Scope,
  input: ListInput,
  search: Search,
) {
  const and: object[] = [{ projectId: scope.projectId }];
  if (input.view === "mine") and.push({ assigneeUserId: scope.userId });
  if (input.view === "unassigned") and.push({ assigneeUserId: null });
  if (input.status) and.push({ status: input.status });
  if (input.openOnly === "true")
    and.push({ status: { in: OPEN_STATUSES }, mergedIntoTicketId: null });
  if (input.inboxId) and.push({ inboxId: input.inboxId });
  if (input.category) and.push({ category: input.category });
  if (input.tag) and.push({ tags: { has: input.tag } });
  if (input.priority) and.push({ priority: input.priority });
  if (input.assigneeUserId !== undefined)
    and.push({ assigneeUserId: input.assigneeUserId });
  for (const [field, from, to] of [
    ["createdAt", input.createdFrom, input.createdTo],
    ["updatedAt", input.updatedFrom, input.updatedTo],
  ] as const)
    if (from || to)
      and.push({
        [field]: {
          ...(from ? { gte: new Date(from) } : {}),
          ...(to ? { lte: new Date(to) } : {}),
        },
      });
  if (input.q)
    and.push({
      OR: [
        { subject: { contains: input.q, mode: "insensitive" } },
        { contactId: { in: search.contactIds } },
        { id: { in: search.ticketIds } },
      ],
    });
  if (input.cursor) {
    const c = parseCursor(input.cursor);
    and.push({
      OR: [{ updatedAt: { lt: c.at } }, { updatedAt: c.at, id: { lt: c.id } }],
    });
  }
  const rows = await tx.supportTicket.findMany({
    where: { AND: and },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: input.limit + 1,
  });
  return { rows, more: rows.length > input.limit };
}

/**
 * One page of tickets by their earliest pending due time, nulls last, then
 * id, and whether more follow. The page's ids come from SQL (the order is computed); the
 * rows are then loaded the usual way and put back in that order.
 */
async function slaPage(
  tx: DbTx,
  scope: Scope,
  input: ListInput,
  search: Search,
) {
  const where = [
    Prisma.sql`"projectId" = ${scope.projectId}::uuid`,
    Prisma.sql`"mergedIntoTicketId" IS NULL`,
    Prisma.sql`"status" = ANY(${SLA_ACTIVE_STATUSES}::text[])`,
  ];
  if (input.view === "mine")
    where.push(Prisma.sql`"assigneeUserId" = ${scope.userId}`);
  if (input.view === "unassigned")
    where.push(Prisma.sql`"assigneeUserId" IS NULL`);
  if (input.status) where.push(Prisma.sql`"status" = ${input.status}`);
  if (input.openOnly === "true")
    where.push(Prisma.sql`"status" = ANY(${OPEN_STATUSES}::text[])`);
  if (input.inboxId) where.push(Prisma.sql`"inboxId" = ${input.inboxId}::uuid`);
  if (input.category) where.push(Prisma.sql`"category" = ${input.category}`);
  if (input.tag) where.push(Prisma.sql`${input.tag} = ANY("tags")`);
  if (input.priority) where.push(Prisma.sql`"priority" = ${input.priority}`);
  if (input.assigneeUserId !== undefined)
    where.push(
      input.assigneeUserId === null
        ? Prisma.sql`"assigneeUserId" IS NULL`
        : Prisma.sql`"assigneeUserId" = ${input.assigneeUserId}`,
    );
  if (input.createdFrom)
    where.push(
      Prisma.sql`"createdAt" >= ${new Date(input.createdFrom)}::timestamptz`,
    );
  if (input.createdTo)
    where.push(
      Prisma.sql`"createdAt" <= ${new Date(input.createdTo)}::timestamptz`,
    );
  if (input.updatedFrom)
    where.push(
      Prisma.sql`"updatedAt" >= ${new Date(input.updatedFrom)}::timestamptz`,
    );
  if (input.updatedTo)
    where.push(
      Prisma.sql`"updatedAt" <= ${new Date(input.updatedTo)}::timestamptz`,
    );
  if (input.q)
    where.push(Prisma.sql`("subject" ILIKE ${likeContains(input.q)}
      OR "contactId" = ANY(${search.contactIds}::uuid[])
      OR "id" = ANY(${search.ticketIds}::uuid[]))`);
  if (input.cursor) {
    const c = parseSlaCursor(input.cursor);
    // After the cursor: a later due time, the same one with a later id, or
    // (past all dated tickets) no due time at all.
    where.push(
      c.at
        ? Prisma.sql`(${SLA_DUE_AT_SQL} > ${c.at}::timestamptz
            OR (${SLA_DUE_AT_SQL} = ${c.at}::timestamptz AND "id" > ${c.id}::uuid)
            OR ${SLA_DUE_AT_SQL} IS NULL)`
        : Prisma.sql`(${SLA_DUE_AT_SQL} IS NULL AND "id" > ${c.id}::uuid)`,
    );
  }
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "SupportTicket"
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY ${SLA_DUE_AT_SQL} ASC NULLS LAST, "id" ASC
     LIMIT ${input.limit + 1}`;
  // Whether more follow is decided by the ids found, so a ticket erased
  // before the reload does not end paging early.
  const ids = found.slice(0, input.limit).map((r) => r.id);
  const rows = await tx.supportTicket.findMany({
    where: { projectId: scope.projectId, id: { in: ids } },
  });
  // In SLA order; a ticket erased between the two reads is left out.
  const byId = new Map(rows.map((t) => [t.id, t]));
  return {
    rows: ids.flatMap((id) => byId.get(id) ?? []),
    more: found.length > input.limit,
  };
}

async function loadTicket(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.supportTicket.findFirst({
    where: { id, projectId: scope.projectId },
  });
  if (!row) throw new DomainError("TICKET_NOT_FOUND", 404);
  return row;
}

/** A ticket with its contact, inbox and timeline (messages and events). */
export async function ticketDetail(
  tx: DbTx,
  scope: Scope,
  id: string,
  page?: {
    cursor?: { at: Date; id: string };
    limit: number;
    direction?: "asc" | "desc";
    inclusive?: boolean;
    includeInternal?: boolean;
  },
) {
  const ticket = await loadTicket(tx, scope, id);
  const includeInternal =
    can(scope, SUPPORT_NOTES_READ) && page?.includeInternal !== false;
  const direction = page?.direction ?? "desc";
  const cursorWhere = page?.cursor
    ? {
        OR: [
          {
            createdAt: { [direction === "asc" ? "gt" : "lt"]: page.cursor.at },
          },
          {
            createdAt: page.cursor.at,
            id: {
              [direction === "asc"
                ? page.inclusive
                  ? "gte"
                  : "gt"
                : page.inclusive
                  ? "lte"
                  : "lt"]: page.cursor.id,
            },
          },
        ],
      }
    : {};
  const [contact, inbox, messages, events] = await Promise.all([
    tx.supportContact.findFirst({
      where: { projectId: scope.projectId, id: ticket.contactId },
    }),
    tx.supportInbox.findFirst({
      where: { projectId: scope.projectId, id: ticket.inboxId },
      select: {
        id: true,
        name: true,
        channels: true,
        aiMode: true,
        rules: true,
      },
    }),
    tx.supportMessage.findMany({
      where: {
        projectId: scope.projectId,
        ticketId: id,
        ...(!includeInternal
          ? {
              visibleToCustomer: true,
              kind: { notIn: ["internal_note", "ai_draft"] },
            }
          : {}),
        ...cursorWhere,
      },
      ...(page
        ? {
            take: page.limit,
            orderBy: [{ createdAt: direction }, { id: direction }],
          }
        : {}),
    }),
    tx.supportTicketEvent.findMany({
      where: {
        projectId: scope.projectId,
        ticketId: id,
        ...cursorWhere,
      },
      ...(page
        ? {
            take: page.limit,
            orderBy: [{ createdAt: direction }, { id: direction }],
          }
        : {}),
    }),
  ]);
  const attachments = await tx.supportAttachment.findMany({
    where: {
      projectId: scope.projectId,
      messageId: { in: messages.map((m) => m.id) },
    },
  });
  const timeline = [
    ...messages.map((m) => ({
      ...m,
      attachments: attachments.filter((a) => a.messageId === m.id),
      order: 0,
    })),
    ...events.map((e) => ({ ...e, order: 1 })),
  ]
    .sort(
      (x, y) =>
        x.createdAt.getTime() - y.createdAt.getTime() ||
        (page ? x.id.localeCompare(y.id) : x.order - y.order),
    )
    .map(({ order: _order, ...item }) => item);
  return {
    ticket,
    contact,
    inbox: inbox && {
      id: inbox.id,
      name: inbox.name,
      channels: inbox.channels,
      aiMode: inbox.aiMode,
      // Whether the inbox reads customer context (ADR 0011); no rule values.
      customerContext: Boolean(
        inboxRulesSchema.safeParse(inbox.rules ?? {}).data?.customerContext,
      ),
    },
    timeline,
    aiCostMicros: await ticketAiCost(tx, id),
    agent: await ticketAgentSummary(tx, scope, id),
  };
}

/**
 * The latest configured-agent work order about the ticket (ADR 0021 Phase
 * 2), content-free: status, code, cost, how many proposals it made and
 * whether it handed off. Null while the agent platform is off or no agent
 * worked on the ticket.
 */
async function ticketAgentSummary(tx: DbTx, scope: Scope, ticketId: string) {
  if (loadConfig().ORBIT_AGENT_PLATFORM !== "true") return null;
  const row = await tx.agentWorkOrder.findFirst({
    where: {
      projectId: scope.projectId,
      subjectType: SUPPORT_TICKET_SUBJECT,
      subjectId: ticketId,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!row) return null;
  const result = (row.result ?? {}) as { actionRequestIds?: unknown };
  const handoff = await tx.supportTicketEvent.findFirst({
    where: {
      projectId: scope.projectId,
      ticketId,
      type: "handoff",
      actorKind: "ai",
      actorId: row.id,
    },
    select: { after: true },
  });
  // A reason code from a fixed list or a check name, never text.
  const reason = (handoff?.after as { reason?: unknown } | null)?.reason;
  return {
    workOrderId: row.id,
    agentId: row.agentId,
    status: row.status,
    errorCode: row.errorCode,
    spentMicros: Number(row.spentMicros),
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    actionRequestIds: Array.isArray(result.actionRequestIds)
      ? (result.actionRequestIds as string[]).slice(0, 20)
      : [],
    handedOff: Boolean(handoff),
    handOffReason: typeof reason === "string" ? reason.slice(0, 80) : null,
  };
}

export async function ticketTemplate(tx: DbTx, scope: Scope, id: string, language: "en" | "de") {
  const ticket = await loadTicket(tx, scope, id);
  const contact = await tx.supportContact.findFirst({
    where: { projectId: scope.projectId, id: ticket.contactId, deletedAt: null },
    select: { name: true, email: true },
  });
  return previewCustomerReply(language, contact ?? { name: null, email: null });
}

const replyInput = z
  .object({
    bodyText: z.string().trim().min(1).max(20_000),
    subject: z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/).optional(),
    fileIds: z.array(z.uuid()).max(10).default([]),
  })
  .strict();

/**
 * An agent's reply to the customer. It waits as "pending" for the channel's
 * delivery job (WP5.3, WP5.4); the reply itself never sends anything.
 * `byPerson` is for a member answering in the workspace, and only there: a
 * standing rule on the MCP route has no person deciding on this mail.
 */
export async function replyToTicket(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
  options: { byPerson?: boolean } = {},
) {
  const input = replyInput.parse(raw);
  const ticket = await loadTicket(tx, scope, id);
  if (ticket.mergedIntoTicketId) throw new DomainError("TICKET_MERGED", 409);
  const files = await supportFiles(tx, scope, input.fileIds);
  const now = new Date();
  const message = await tx.supportMessage.create({
    data: {
      id: randomUUID(),
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      ticketId: id,
      kind: "agent_reply",
      authorUserId: scope.userId,
      bodyText: input.bodyText,
      channel: ticket.channel,
      deliveryState: "pending",
      visibleToCustomer: true,
      createdAt: now,
    },
  });
  const attachments = await attachFiles(tx, scope, message.id, files);
  await deliverMessage(tx, scope, ticket, message, { ...options, ...(input.subject ? { subject: input.subject } : {}) });
  const status = ["new", "open", "resolved", "closed"].includes(ticket.status)
    ? "pending_customer"
    : ticket.status;
  await tx.supportTicket.update({
    where: { id },
    data: {
      status,
      firstRespondedAt: ticket.firstRespondedAt ?? now,
      ...(status !== ticket.status ? { resolvedAt: null, closedAt: null } : {}),
    },
  });
  if (status !== ticket.status)
    await ticketEvent(tx, scope, {
      ticketId: id,
      type: "status",
      actorKind: "user",
      actorId: scope.userId,
      before: { status: ticket.status },
      after: { status },
      createdAt: now,
    });
  await audit(tx, scope, "support.ticket.replied", id, {
    ticketId: id,
    messageId: message.id,
    attachments: attachments.length,
  });
  const delivered = await tx.supportMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  return { ...delivered, attachments };
}

const noteInput = z
  .object({ bodyText: z.string().trim().min(1).max(20_000) })
  .strict();

/** An internal note: agents only, never shown to the customer. */
export async function noteOnTicket(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
  actor: SupportActor = { kind: "user", userId: scope.userId },
) {
  const input = noteInput.parse(raw);
  await loadTicket(tx, scope, id);
  const message = await tx.supportMessage.create({
    data: {
      id: randomUUID(),
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      ticketId: id,
      kind: "internal_note",
      // A configured agent's note is labelled as AI by its run, not a person.
      authorUserId: actor.kind === "user" ? actor.userId : null,
      agentRunId: actor.kind === "ai" ? actor.agentRunId : null,
      bodyText: input.bodyText,
      channel: "internal",
      visibleToCustomer: false,
    },
  });
  await tx.supportTicket.update({
    where: { id },
    data: { updatedAt: new Date() },
  });
  await notifyMentions(
    tx,
    scope,
    await loadTicket(tx, scope, id),
    input.bodyText,
  );
  await audit(tx, scope, "support.ticket.noted", id, {
    ticketId: id,
    messageId: message.id,
    ...(actor.kind === "ai"
      ? { agentId: actor.agentId, workOrderId: actor.workOrderId }
      : {}),
  });
  return { ...message, attachments: [] };
}

const updateInput = z
  .object({
    status: z.enum(STATUSES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    category: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,40}$/)
      .nullable()
      .optional(),
    tags: z
      .array(z.string().trim().min(1).max(40))
      .max(20)
      .transform((t) => [...new Set(t)])
      .optional(),
    assigneeUserId: z.string().min(1).max(100).nullable().optional(),
  })
  .strict();

/** Validate a native partial update without changing state (also used by approvals). */
export async function validateTicketUpdate(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const input = updateInput.parse(raw);
  const ticket = await loadTicket(tx, scope, id);
  // A merged ticket is immutable; changes belong on its canonical destination.
  if (ticket.mergedIntoTicketId) throw new DomainError("TICKET_MERGED", 409);
  const settings = await supportSettings(tx, scope);
  if (
    input.category &&
    !settings.categories.some((c) => c.key === input.category)
  )
    throw new DomainError("CATEGORY_UNKNOWN", 409);
  // New tags come from the project's list; ones already on the ticket may
  // stay after the list changed.
  if (
    input.tags?.some(
      (tag) =>
        !ticket.tags.includes(tag) &&
        !settings.tags.some((defined) => defined.key === tag),
    )
  )
    throw new DomainError("TAG_UNKNOWN", 409);
  if (input.assigneeUserId) {
    const agents = await supportAgents(scope);
    if (!agents.some((a) => a.userId === input.assigneeUserId))
      throw new DomainError("ASSIGNEE_NOT_AGENT", 409);
  }
  return { input, ticket, settings };
}

/** Changes ticket fields: one event per changed field, SLA on priority. */
export async function updateTicket(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
  actor: SupportActor = { kind: "user", userId: scope.userId },
) {
  const { input, ticket, settings } = await validateTicketUpdate(
    tx,
    scope,
    id,
    raw,
  );
  const data: Record<string, unknown> = {};
  const changed: string[] = [];
  const now = new Date();
  const fields = [
    ["status", "status"],
    ["priority", "priority"],
    ["category", "category"],
    ["tags", "tags"],
    ["assigneeUserId", "assignee"],
  ] as const;
  for (const [field, type] of fields) {
    const next = input[field];
    if (next === undefined) continue;
    const prev = ticket[field];
    if (JSON.stringify(prev) === JSON.stringify(next)) continue;
    data[field] = next;
    changed.push(field);
    await ticketEvent(tx, scope, {
      ticketId: id,
      type,
      actorKind: actor.kind,
      actorId: actor.kind === "user" ? actor.userId : actor.workOrderId,
      before: { [field]: prev },
      after: { [field]: next },
      createdAt: now,
    });
  }
  if (input.status && changed.includes("status")) {
    if (input.status === "resolved") data.resolvedAt = now;
    else if (input.status === "closed") {
      data.closedAt = now;
      data.resolvedAt = ticket.resolvedAt ?? now;
    } else {
      data.resolvedAt = null;
      data.closedAt = null;
    }
  }
  if (input.priority && changed.includes("priority")) {
    const due = dueTimes(settings, input.priority, ticket.createdAt);
    if (!ticket.firstRespondedAt)
      data.firstResponseDueAt = due.firstResponseDueAt;
    if (!ticket.resolvedAt) data.resolutionDueAt = due.resolutionDueAt;
  }
  if (!changed.length) return ticket;
  const updated = await tx.supportTicket.update({ where: { id }, data });
  if (changed.includes("assigneeUserId"))
    await notifyAssigned(tx, scope, updated);
  await audit(tx, scope, "support.ticket.updated", id, {
    ticketId: id,
    changed,
    ...(actor.kind === "ai"
      ? { agentId: actor.agentId, workOrderId: actor.workOrderId }
      : {}),
  });
  return updated;
}

const mergeInput = z.object({ intoTicketId: z.uuid() }).strict();

/** Moves a ticket's messages into another ticket and closes it. */
export async function mergeTicket(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const { intoTicketId } = mergeInput.parse(raw);
  if (intoTicketId === id) throw new DomainError("MERGE_INTO_SELF", 409);
  const source = await loadTicket(tx, scope, id);
  const target = await loadTicket(tx, scope, intoTicketId);
  if (source.mergedIntoTicketId || target.mergedIntoTicketId)
    throw new DomainError("TICKET_MERGED", 409);
  // Two customers' conversations never share a ticket: merge the contacts
  // first (review fix 2).
  if (source.contactId !== target.contactId)
    throw new DomainError("MERGE_CONTACT_MISMATCH", 409);
  const now = new Date();
  await tx.supportMessage.updateMany({
    where: { projectId: scope.projectId, ticketId: id },
    data: { ticketId: intoTicketId },
  });
  await tx.supportTicket.update({
    where: { id },
    data: {
      mergedIntoTicketId: intoTicketId,
      status: "closed",
      closedAt: now,
      resolvedAt: source.resolvedAt ?? now,
    },
  });
  await tx.supportTicket.update({
    where: { id: intoTicketId },
    data: { updatedAt: now },
  });
  for (const [ticketId, after] of [
    [id, { mergedInto: intoTicketId }],
    [intoTicketId, { mergedFrom: id }],
  ] as const)
    await ticketEvent(tx, scope, {
      ticketId,
      type: "merge",
      actorKind: "user",
      actorId: scope.userId,
      after,
      createdAt: now,
    });
  await audit(tx, scope, "support.ticket.merged", id, {
    ticketId: id,
    intoTicketId,
  });
  return { ticketId: intoTicketId };
}

const contactListInput = z
  .object({
    q: z.string().trim().min(1).max(200).optional(),
    cursor: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict();

export async function listContacts(tx: DbTx, scope: Scope, raw: unknown) {
  const input = contactListInput.parse(raw);
  const rows = await tx.supportContact.findMany({
    where: {
      projectId: scope.projectId,
      deletedAt: null,
      ...(input.q
        ? {
            OR: [
              { email: { contains: input.q, mode: "insensitive" } },
              { name: { contains: input.q, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(input.cursor ? { id: { lt: input.cursor } } : {}),
    },
    orderBy: { id: "desc" },
    take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  return {
    items: page,
    nextCursor: rows.length > input.limit ? page.at(-1)!.id : null,
  };
}

async function loadContact(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.supportContact.findFirst({
    where: { id, projectId: scope.projectId, deletedAt: null },
  });
  if (!row) throw new DomainError("CONTACT_NOT_FOUND", 404);
  return row;
}

export async function contactDetail(tx: DbTx, scope: Scope, id: string) {
  const contact = await loadContact(tx, scope, id);
  const tickets = await tx.supportTicket.findMany({
    where: { projectId: scope.projectId, contactId: id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      number: true,
      subject: true,
      status: true,
      createdAt: true,
    },
  });
  return { ...contact, tickets };
}

const contactInput = z
  .object({
    name: z.string().trim().max(200).nullable().optional(),
    notes: z.string().max(5000).nullable().optional(),
    locale: z.string().max(20).nullable().optional(),
  })
  .strict();

export async function updateContact(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const input = contactInput.parse(raw);
  await loadContact(tx, scope, id);
  const updated = await tx.supportContact.update({
    where: { id },
    data: input,
  });
  await audit(tx, scope, "support.contact.updated", id, {
    contactId: id,
    changed: Object.keys(input).sort(),
  });
  return updated;
}

const contactMergeInput = z.object({ intoContactId: z.uuid() }).strict();

/** Moves a duplicate contact's tickets and identities, then tombstones it. */
export async function mergeContact(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const { intoContactId } = contactMergeInput.parse(raw);
  if (intoContactId === id) throw new DomainError("MERGE_INTO_SELF", 409);
  const source = await loadContact(tx, scope, id);
  const target = await loadContact(tx, scope, intoContactId);
  const where = { projectId: scope.projectId, contactId: id };
  await tx.supportTicket.updateMany({
    where,
    data: { contactId: intoContactId },
  });
  await tx.supportContactIdentity.updateMany({
    where,
    data: { contactId: intoContactId },
  });
  await tx.supportMessage.updateMany({
    where: { projectId: scope.projectId, authorContactId: id },
    data: { authorContactId: intoContactId },
  });
  // The tombstone frees the address before the target takes it over.
  await tx.supportContact.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      email: null,
      claimedEmail: null,
      name: null,
      notes: null,
      locale: null,
    },
  });
  if (!target.email && source.email)
    await tx.supportContact.update({
      where: { id: intoContactId },
      data: { email: source.email },
    });
  await audit(tx, scope, "support.contact.merged", id, {
    contactId: id,
    intoContactId,
  });
  return contactDetail(tx, scope, intoContactId);
}

/**
 * Counts for the home tile: open and unassigned tickets, and tickets whose
 * pending first response or resolution is due within the at-risk window
 * (at risk) or already overdue (breached). `openByInbox` counts the open
 * tickets of each inbox.
 */
export async function ticketSummary(tx: DbTx, scope: Scope, now = new Date()) {
  const soon = new Date(now.getTime() + SLA_AT_RISK_MINUTES * 60_000);
  const base = { projectId: scope.projectId, mergedIntoTicketId: null };
  const active = { ...base, status: { in: SLA_ACTIVE_STATUSES } };
  const [open, unassigned, breached, atRisk, perInbox] = await Promise.all([
    tx.supportTicket.count({
      where: { ...base, status: { in: OPEN_STATUSES } },
    }),
    tx.supportTicket.count({
      where: { ...base, status: { in: OPEN_STATUSES }, assigneeUserId: null },
    }),
    tx.supportTicket.count({ where: { ...active, ...slaWhere({ lt: now }) } }),
    tx.supportTicket.count({
      where: {
        ...active,
        AND: [slaWhere({ gte: now, lt: soon }), { NOT: slaWhere({ lt: now }) }],
      },
    }),
    tx.supportTicket.groupBy({
      by: ["inboxId"],
      where: { ...base, status: { in: OPEN_STATUSES } },
      _count: { _all: true },
    }),
  ]);
  return {
    open,
    unassigned,
    atRisk,
    breached,
    openByInbox: Object.fromEntries(
      perInbox.map((row) => [row.inboxId, row._count._all]),
    ),
  };
}

/** Asks the AI for a new draft of the latest customer message (agents). */
export async function requestDraft(tx: DbTx, scope: Scope, id: string) {
  const ticket = await loadTicket(tx, scope, id);
  const inbox = await tx.supportInbox.findFirst({
    where: { id: ticket.inboxId },
  });
  // The manual draft button also works while an agent works the inbox (D-15).
  if (inbox?.aiMode !== "draft" && inbox?.aiMode !== "agent")
    throw new DomainError("AI_OFF", 409);
  const message = await tx.supportMessage.findFirst({
    where: { ticketId: id, kind: "customer" },
    orderBy: { createdAt: "desc" },
  });
  if (!message) throw new DomainError("NOTHING_TO_ANSWER", 409);
  const job = await enqueue(
    tx,
    scope,
    SUPPORT_DRAFT,
    id,
    `support-draft-manual:${message.id}:${Date.now()}`,
  );
  return { queued: true, jobId: job.id, ticketId: id };
}
