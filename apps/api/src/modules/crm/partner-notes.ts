import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  crmPartnerNoteCreate,
  crmPartnerNotesQuery,
  type CrmPartnerNote,
  type CrmPartnerNoteKind,
  type CrmPartnerNotes,
} from "../../../../../packages/schemas/src/crm-partner-notes.ts";
import { audit, DomainError } from "../../shared.ts";

const scopedFields = (scope: Scope) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
});

const canonicalDate = (date: Date | null) =>
  date?.toISOString().slice(0, 10) ?? null;

const noteFields = {
  id: true,
  kind: true,
  body: true,
  occurredOn: true,
  createdAt: true,
  createdBy: true,
  redactedAt: true,
} as const;

async function partnerAccess(
  tx: DbTx,
  scope: Scope,
  id: string,
  kind: CrmPartnerNoteKind,
) {
  const role = kind === "supplier_internal" ? "supplier" : "customer";
  const partner = await tx.financeCounterparty.findFirst({
    where: { ...scopedFields(scope), id, roles: { has: role } },
    select: { blockedAt: true },
  });
  if (!partner) throw new DomainError("PARTNER_NOT_FOUND", 404);
  return partner;
}

function view(
  row: {
    id: string;
    kind: string;
    body: string | null;
    occurredOn: Date | null;
    createdAt: Date;
    createdBy: string;
    redactedAt: Date | null;
  },
  scope: Scope,
): CrmPartnerNote {
  return {
    id: row.id,
    kind: row.kind as CrmPartnerNoteKind,
    body: row.body,
    occurredOn: canonicalDate(row.occurredOn),
    createdAt: row.createdAt.toISOString(),
    redactedAt: row.redactedAt?.toISOString() ?? null,
    canRedact:
      !row.redactedAt &&
      (scope.role === "owner" || row.createdBy === scope.userId),
  };
}

export async function listPartnerNotes(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  query: unknown,
): Promise<CrmPartnerNotes> {
  const { kind, limit, afterId, afterCreatedAt } =
    crmPartnerNotesQuery.parse(query);
  await partnerAccess(tx, scope, partnerId, kind);
  const createdAt = afterCreatedAt ? new Date(afterCreatedAt) : undefined;
  const rows = await tx.crmPartnerNote.findMany({
    where: {
      ...scopedFields(scope),
      partnerId,
      kind,
      ...(afterId && createdAt
        ? {
            OR: [
              { createdAt: { lt: createdAt } },
              { createdAt, id: { lt: afterId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: noteFields,
    take: limit + 1,
  });
  const items = rows.slice(0, limit).map((row) => view(row, scope));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > limit && last
        ? { id: last.id, createdAt: last.createdAt }
        : null,
  };
}

export async function createPartnerNote(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  raw: unknown,
): Promise<CrmPartnerNote> {
  const input = crmPartnerNoteCreate.parse(raw);
  const { requestId, kind, body } = input;
  const occurredOn = input.kind === "conversation" ? input.occurredOn : null;
  const partner = await partnerAccess(tx, scope, partnerId, kind);
  const tenant = scopedFields(scope);
  const previous = await tx.crmPartnerNote.findFirst({
    where: { ...tenant, requestId },
    select: { ...noteFields, partnerId: true },
  });
  if (previous) {
    if (
      previous.partnerId !== partnerId ||
      previous.createdBy !== scope.userId ||
      previous.kind !== kind ||
      (!previous.redactedAt &&
        (previous.body !== body ||
          canonicalDate(previous.occurredOn) !== occurredOn))
    ) {
      throw new DomainError("NOTE_REQUEST_CONFLICT", 409);
    }
    return view(previous, scope);
  }
  if (partner.blockedAt) throw new DomainError("PARTNER_BLOCKED", 409);
  const row = await tx.crmPartnerNote.create({
    data: {
      id: randomUUID(),
      ...tenant,
      partnerId,
      requestId,
      kind,
      body,
      occurredOn: occurredOn ? new Date(`${occurredOn}T00:00:00.000Z`) : null,
      createdBy: scope.userId,
    },
    select: noteFields,
  });
  await audit(tx, scope, "crm.partner_note.created", row.id);
  return view(row, scope);
}

export async function redactPartnerNote(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  noteId: string,
): Promise<CrmPartnerNote> {
  const where = { ...scopedFields(scope), partnerId, id: noteId };
  const existing = await tx.crmPartnerNote.findFirst({
    where,
    select: noteFields,
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  await partnerAccess(
    tx,
    scope,
    partnerId,
    existing.kind as CrmPartnerNoteKind,
  );
  if (scope.role !== "owner" && existing.createdBy !== scope.userId)
    throw new DomainError("FORBIDDEN", 403);
  if (existing.redactedAt) return view(existing, scope);
  const redactedAt = new Date();
  const result = await tx.crmPartnerNote.updateMany({
    where: { ...where, redactedAt: null },
    data: { body: null, redactedAt },
  });
  if (result.count !== 1) throw new DomainError("NOTE_STATE_CHANGED", 409);
  await audit(tx, scope, "crm.partner_note.redacted", noteId);
  return view({ ...existing, body: null, redactedAt }, scope);
}
