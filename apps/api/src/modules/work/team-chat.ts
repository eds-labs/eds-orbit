import { z } from "zod";
import {
  afterCommit,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { publishChange } from "../../platform/realtime/fanout.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import {
  membersInput,
  notFound,
  recordId,
  validateMembers,
  userActor,
} from "./common.ts";
import { createTask } from "./tasks.ts";

export const roomStream = (id: string) => "work-room:" + id;
export async function roomFor(tx: DbTx, s: Scope, id: string) {
  const room = await tx.workChatRoom.findFirst({
    where: { id, projectId: s.projectId, memberIds: { has: s.userId } },
  });
  if (!room) throw notFound();
  if (
    room.parentId &&
    !(await tx.workChatRoom.count({
      where: { id: room.parentId, memberIds: { has: s.userId } },
    }))
  )
    throw notFound();
  return room;
}
export async function listRooms(tx: DbTx, s: Scope) {
  const rows = await tx.workChatRoom.findMany({
    where: { projectId: s.projectId, memberIds: { has: s.userId } },
    orderBy: { title: "asc" },
  });
  const visible = new Set(rows.map((r) => r.id));
  return rows.filter((r) => !r.parentId || visible.has(r.parentId));
}
export async function createRoom(tx: DbTx, s: Scope, raw: unknown) {
  const input = z
    .object({
      kind: z.enum(["channel", "direct", "thread"]),
      title: z.string().trim().min(1).max(200),
      memberIds: membersInput,
      parentMessageId: z.uuid().optional(),
    })
    .strict()
    .parse(raw);
  const memberIds = [...new Set([s.userId, ...input.memberIds])];
  await validateMembers(s, memberIds);
  if (
    (input.kind === "thread") !== Boolean(input.parentMessageId) ||
    (input.kind === "direct" && memberIds.length !== 2)
  )
    throw new DomainError("WORK_CHAT_MEMBERS_INVALID", 422);
  let parentId = null;
  if (input.parentMessageId) {
    const message = await tx.workChatMessage.findFirst({
      where: { id: input.parentMessageId, projectId: s.projectId },
    });
    if (!message) throw notFound();
    const parent = await roomFor(tx, s, message.roomId);
    if (
      parent.parentId ||
      memberIds.some((id) => !parent.memberIds.includes(id))
    )
      throw notFound();
    parentId = parent.id;
  }
  return tx.workChatRoom.create({
    data: {
      ...recordId(s),
      ...input,
      creatorId: s.userId,
      memberIds,
      parentId,
    },
  });
}
export async function leaveRoom(tx: DbTx, s: Scope, id: string) {
  const room = await roomFor(tx, s, id);
  const rooms = await tx.workChatRoom.findMany({
    where: { OR: [{ id }, { parentId: id }], memberIds: { has: s.userId } },
  });
  for (const child of rooms) {
    await tx.workChatRoom.update({
      where: { id: child.id },
      data: { memberIds: child.memberIds.filter((u) => u !== s.userId) },
    });
    afterCommit(tx, () => {
      void publishChange(s.projectId, roomStream(child.id));
    });
  }
  return { id: room.id };
}
export async function messages(
  tx: DbTx,
  s: Scope,
  id: string,
  after = 0,
  query = "",
) {
  await roomFor(tx, s, id);
  return tx.workChatMessage.findMany({
    where: {
      roomId: id,
      sequence: { gt: after },
      body: { contains: query, mode: "insensitive" },
    },
    orderBy: { sequence: "asc" },
    take: 100,
  });
}
export async function postMessage(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const room = await roomFor(tx, s, id);
  const input = z
    .object({
      body: z.string().trim().min(1).max(8000),
      mentionIds: membersInput.default([]),
    })
    .strict()
    .parse(raw);
  if (input.mentionIds.some((u) => !room.memberIds.includes(u)))
    throw notFound();
  const latest = await tx.workChatMessage.aggregate({
    where: { roomId: id },
    _max: { sequence: true },
  });
  const row = await tx.workChatMessage.create({
    data: {
      ...recordId(s),
      ...input,
      roomId: id,
      authorId: s.userId,
      sequence: (latest._max.sequence ?? 0) + 1,
    },
  });
  if (input.mentionIds.length)
    await notifyMembers(tx, s, {
      kind: "work_chat_mentioned",
      userIds: input.mentionIds,
      title: "Team chat",
      link: "/p/" + s.projectId + "/work/collaboration?room=" + id,
    });
  afterCommit(tx, () => {
    void publishChange(s.projectId, roomStream(id), row.sequence);
  });
  return row;
}
export async function messageTask(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { title } = z
    .object({
      confirmed: z.literal(true),
      title: z.string().trim().min(1).max(300),
    })
    .strict()
    .parse(raw);
  const message = await tx.workChatMessage.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!message) throw notFound();
  await roomFor(tx, s, message.roomId);
  if (message.taskId) return { taskId: message.taskId };
  const task = await createTask(tx, s, { title }, userActor(s), "import", {
    originPath:
      "/p/" +
      s.projectId +
      "/work/collaboration?room=" +
      message.roomId +
      "#message-" +
      id,
  });
  await tx.workChatMessage.update({ where: { id }, data: { taskId: task.id } });
  return { taskId: task.id };
}
