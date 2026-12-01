import { registeredDocumentReference } from "../../platform/modules/contributions.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  createWorkTask,
  workTaskAvailable,
  workTaskEvidence,
} from "../work/contract.ts";
import { validateModuleMembers } from "../../platform/tenancy/module-members.ts";
const text = z.string().trim().min(1).max(2000);
const ids = (s: Scope) => ({
  id: randomUUID(),
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const json = (v: unknown) => v as Prisma.InputJsonValue;
const steps = z
  .array(
    z
      .object({
        key: z
          .string()
          .regex(/^[a-z0-9_-]+$/)
          .max(100),
        label: text,
      })
      .strict(),
  )
  .min(1)
  .max(100)
  .refine((x) => new Set(x.map((s) => s.key)).size === x.length);
export async function releaseInstruction(tx: DbTx, s: Scope, raw: unknown) {
  const i = z
    .object({
      instructionKey: text,
      title: text,
      text,
      steps,
      documentId: z.uuid(),
      documentNumber: z.number().int().positive(),
      validFrom: z.iso.datetime({ offset: true }),
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  const resolver = registeredDocumentReference("crm");
  if (!resolver) throw new DomainError("DOCUMENT_SERVICE_UNAVAILABLE", 409);
  const source = await resolver(tx, s, i.documentId, i.documentNumber);
  const number =
    1 +
    (await tx.workInstructionRevision.count({
      where: { projectId: s.projectId, instructionKey: i.instructionKey },
    }));
  const { confirmed, ...fields } = i;
  const row = await tx.workInstructionRevision.create({
    data: {
      ...ids(s),
      ...fields,
      number,
      fileSha256: source.sha256,
      validFrom: new Date(i.validFrom),
      steps: json(i.steps),
      releasedBy: s.userId,
    },
  });
  await audit(tx, s, "quality.instruction.released", row.id, { number });
  return row;
}
export async function startCheck(tx: DbTx, s: Scope, raw: unknown) {
  const { instructionKey } = z
    .object({ instructionKey: text })
    .strict()
    .parse(raw);
  const revision = await tx.workInstructionRevision.findFirst({
    where: {
      projectId: s.projectId,
      instructionKey,
      validFrom: { lte: new Date() },
    },
    orderBy: { number: "desc" },
  });
  if (!revision) throw new DomainError("RELEASED_INSTRUCTION_REQUIRED", 409);
  return tx.workQualityCheck.create({
    data: {
      ...ids(s),
      revisionId: revision.id,
      inspectorId: s.userId,
      results: json([]),
    },
  });
}
export async function qualityView(tx: DbTx, s: Scope, id: string) {
  const check = await tx.workQualityCheck.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!check) throw new DomainError("NOT_FOUND", 404);
  return {
    ...check,
    revision: await tx.workInstructionRevision.findFirst({
      where: { projectId: s.projectId, id: check.revisionId },
    }),
    measures: await tx.workQualityMeasure.findMany({
      where: { projectId: s.projectId, checkId: id },
    }),
  };
}
export async function submitCheck(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const i = z
    .object({
      expectedVersion: z.number().int().positive(),
      results: z
        .array(
          z
            .object({
              stepKey: text,
              passed: z.boolean(),
              evidence: text,
              cause: z.string().max(2000),
              actionTitle: z.string().max(500),
              assigneeUserId: text,
              dueDate: z.iso.date(),
            })
            .strict(),
        )
        .min(1)
        .max(100),
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  const check = await qualityView(tx, s, id);
  if (check.completedAt) return check;
  if (check.inspectorId !== s.userId)
    throw new DomainError("INSPECTOR_REQUIRED", 403);
  if (check.version !== i.expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  const expected = steps.parse(check.revision!.steps).map((s) => s.key);
  if (
    i.results.length !== expected.length ||
    new Set(i.results.map((r) => r.stepKey)).size !== expected.length ||
    i.results.some((r) => !expected.includes(r.stepKey))
  )
    throw new DomainError("CHECK_STEPS_INVALID", 422);
  for (const r of i.results.filter((r) => !r.passed)) {
    if (!r.cause.trim() || !r.actionTitle.trim())
      throw new DomainError("CAUSE_ACTION_REQUIRED", 422);
    await validateModuleMembers(s, "quality", [r.assigneeUserId]);
    const task = (await workTaskAvailable(tx, s, r.assigneeUserId))
      ? await createWorkTask(tx, s, {
          title: r.actionTitle,
          assigneeUserId: r.assigneeUserId,
          dueDate: r.dueDate,
        })
      : null;
    await tx.workQualityMeasure.create({
      data: {
        ...ids(s),
        checkId: id,
        stepKey: r.stepKey,
        taskId: task?.id ?? null,
        title: r.actionTitle,
        assigneeUserId: r.assigneeUserId,
        dueDate: new Date(r.dueDate),
        cause: r.cause,
      },
    });
  }
  await tx.workQualityCheck.update({
    where: { id },
    data: {
      results: json(i.results),
      completedAt: new Date(),
      version: { increment: 1 },
    },
  });
  await audit(tx, s, "quality.check.completed", id);
  return qualityView(tx, s, id);
}
export async function completeMeasure(tx: DbTx, s: Scope, id: string) {
  const row = await tx.workQualityMeasure.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.taskId && !(await workTaskEvidence(tx, s, row.taskId)).complete)
    throw new DomainError("WORK_MEASURE_NOT_DONE", 409);
  if (!row.taskId && row.assigneeUserId !== s.userId && s.role !== "owner")
    throw new DomainError("MEASURE_ASSIGNEE_REQUIRED", 403);
  const next = await tx.workQualityMeasure.update({
    where: { id },
    data: {
      completedAt: row.completedAt ?? new Date(),
      completedBy: row.completedBy ?? s.userId,
    },
  });
  await audit(tx, s, "quality.measure.completed", id);
  return next;
}
export async function confirmEffectiveness(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { evidence, confirmed } = z
    .object({ evidence: text, confirmed: z.literal(true) })
    .strict()
    .parse(raw);
  const row = await tx.workQualityMeasure.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (!row.completedAt) throw new DomainError("MEASURE_NOT_COMPLETED", 409);
  if (row.effectivenessAt) return row;
  if (row.completedBy === s.userId)
    throw new DomainError("INDEPENDENT_REVIEWER_REQUIRED", 403);
  const next = await tx.workQualityMeasure.update({
    where: { id },
    data: {
      effectivenessAt: new Date(),
      effectivenessBy: s.userId,
      effectivenessEvidence: evidence,
    },
  });
  await audit(tx, s, "quality.effectiveness.confirmed", id);
  return next;
}

export async function qualityExport(tx: DbTx, s: Scope, id: string) {
  const check = await qualityView(tx, s, id);
  const changes = [];
  for (const measure of check.measures) {
    if (!measure.taskId) continue;
    try {
      changes.push(...(await workTaskEvidence(tx, s, measure.taskId)).changes);
    } catch (error) {
      if (!(error instanceof DomainError && [403, 404].includes(error.status)))
        throw error;
    }
  }
  await audit(tx, s, "quality.audit.exported", id);
  return { schemaVersion: 1, check, changes };
}
