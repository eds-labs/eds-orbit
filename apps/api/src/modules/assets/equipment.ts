import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { validateModuleMembers } from "../../platform/tenancy/module-members.ts";
const validateMembers = (s: Scope, ids: string[]) =>
  validateModuleMembers(s, "assets", ids);
const text = z.string().trim().min(1).max(200);
const ids = (s: Scope) => ({
  id: randomUUID(),
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
export async function createEquipment(tx: DbTx, s: Scope, raw: unknown) {
  const i = z
    .object({
      inventoryNumber: text,
      serialNumber: text,
      assetType: text,
      location: text,
      maintenanceAt: z.iso.datetime({ offset: true }).optional(),
    })
    .strict()
    .parse(raw);
  const old = await tx.workEquipment.findFirst({
    where: { projectId: s.projectId, inventoryNumber: i.inventoryNumber },
  });
  if (old) {
    if (old.serialNumber !== i.serialNumber || old.assetType !== i.assetType)
      throw new DomainError("INVENTORY_CONFLICT", 409);
    return old;
  }
  const row = await tx.workEquipment.create({
    data: {
      ...ids(s),
      ...i,
      maintenanceAt: i.maintenanceAt ? new Date(i.maintenanceAt) : null,
    },
  });
  if (row.maintenanceAt)
    await tx.$executeRaw`UPDATE "Project" SET "workDueAt"=${row.maintenanceAt}
    WHERE id=${s.projectId}::uuid AND "workDueAt" > ${row.maintenanceAt}`;
  await tx.workEquipmentEvent.create({
    data: {
      ...ids(s),
      equipmentId: row.id,
      externalKey: `register:${row.id}`,
      requestHash: hash(i),
      kind: "registered",
      at: new Date(),
      holderId: null,
      location: i.location,
      actorId: s.userId,
    },
  });
  return row;
}
export async function equipmentView(
  tx: DbTx,
  s: Scope,
  id: string,
  at?: string,
) {
  const row = await tx.workEquipment.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const events = await tx.workEquipmentEvent.findMany({
    where: {
      projectId: s.projectId,
      equipmentId: id,
      ...(at ? { at: { lte: new Date(at) } } : {}),
    },
    orderBy: [{ at: "asc" }, { createdAt: "asc" }],
  });
  return { ...row, asOf: events.at(-1) ?? null, events };
}
export async function equipmentEvent(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const i = z
    .object({
      externalKey: text,
      expectedVersion: z.number().int().positive(),
      kind: z.enum(["issue", "transfer", "return", "move", "retire"]),
      holderId: text.nullable(),
      location: text,
      at: z.iso.datetime({ offset: true }),
    })
    .strict()
    .parse(raw);
  const requestHash = hash({ id, ...i });
  const old = await tx.workEquipmentEvent.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return equipmentView(tx, s, id);
  }
  const row = await equipmentView(tx, s, id);
  if (new Date(i.at).getTime() > Date.now())
    throw new DomainError("EQUIPMENT_FUTURE_EVENT", 422);
  if (row.version !== i.expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (row.status === "retired" || (row.asOf && new Date(i.at) <= row.asOf.at))
    throw new DomainError("EQUIPMENT_EVENT_INVALID", 409);
  if (i.holderId) await validateMembers(s, [i.holderId]);
  if (
    (i.kind === "issue" && row.holderId) ||
    (i.kind === "transfer" && !row.holderId) ||
    (["issue", "transfer"].includes(i.kind) && !i.holderId) ||
    (i.kind === "return" && (!row.holderId || i.holderId)) ||
    (i.kind === "retire" && (row.holderId || i.holderId)) ||
    (i.kind === "move" && i.holderId !== row.holderId)
  )
    throw new DomainError("EQUIPMENT_EVENT_INVALID", 409);
  await tx.workEquipment.update({
    where: { id },
    data: {
      holderId: i.holderId,
      location: i.location,
      status:
        i.kind === "retire" ? "retired" : i.holderId ? "assigned" : "available",
      version: { increment: 1 },
    },
  });
  const event = await tx.workEquipmentEvent.create({
    data: {
      ...ids(s),
      equipmentId: id,
      externalKey: i.externalKey,
      requestHash,
      kind: i.kind,
      holderId: i.holderId,
      location: i.location,
      at: new Date(i.at),
      actorId: s.userId,
    },
  });
  await audit(tx, s, "equipment.event", event.id, {
    equipmentId: id,
    kind: i.kind,
  });
  return equipmentView(tx, s, id);
}
