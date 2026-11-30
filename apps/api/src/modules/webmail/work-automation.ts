import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { PROJECT_OWN, authorize } from "../../platform/tenancy/permissions.ts";
import {
  availableHandoffs,
  handOff,
} from "../../platform/handoffs/handoffs.ts";
import {
  triggerWorkflow,
  usableBinding,
} from "../../platform/automation/workflows.ts";
import { INBOUND_KIND } from "../../platform/email/send.ts";
import { data, DomainError } from "../../shared.ts";
import { assertMailboxUnowned } from "../../platform/email/ownership.ts";
import { requireConvertable } from "./convert.ts";
import { requireWebmail } from "./gate.ts";
import { WEBMAIL_USE } from "./permissions.ts";

const TARGET = "work.task_from_mail";
const prefix = "[Work]";
const missing = () => new DomainError("NOT_FOUND", 404);
async function permitted(tx: DbTx, s: Scope, mailboxId: string) {
  const member = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!member) throw missing();
  const source = moduleScope(member, "webmail");
  authorize(source, WEBMAIL_USE);
  await requireWebmail(tx, source);
  const { connectionId } = await requireConvertable(tx, source, mailboxId);
  await assertMailboxUnowned(tx, source, connectionId, "webmail");
  if (
    !(await availableHandoffs(tx, member, "webmail.intake")).some(
      (h) => h.key === TARGET,
    )
  )
    throw missing();
  return member;
}

export async function configureWorkRule(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const input = z
    .object({ bindingId: z.uuid().nullable() })
    .strict()
    .parse(raw);
  const member = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!member) throw missing();
  authorize(member, PROJECT_OWN);
  if (input.bindingId) {
    await permitted(tx, s, id);
    const { binding } = await usableBinding(tx, s, input.bindingId);
    if (binding.contract !== "automation.v1")
      throw new DomainError("AUTOMATION_CONTRACT_INVALID", 422);
  }
  const box = await tx.webmailMailbox.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!box) throw missing();
  if (box.workRuleBindingId === input.bindingId)
    return { version: box.workRuleVersion, bindingId: input.bindingId, prefix };
  const row = await tx.webmailMailbox.update({
    where: { id },
    data: {
      workRuleBindingId: input.bindingId,
      workRuleOwner: s.userId,
      workRuleVersion: { increment: 1 },
      workRuleSince: new Date(),
    },
  });
  return { version: row.workRuleVersion, bindingId: input.bindingId, prefix };
}
class AlreadyProcessed extends Error {}
export async function processWorkMail(worker: Scope, inboundId: string) {
  const transaction = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(worker.workspaceId, worker.projectId, fn);
  const source = await transaction(async (tx) => {
    const row = await tx.entity.findFirst({
      where: { id: inboundId, projectId: worker.projectId, kind: INBOUND_KIND },
    });
    if (!row) return null;
    const d = data(row);
    if (
      d.automatic ||
      d.ownMessage ||
      d.backlog ||
      d.bounceOf?.length ||
      !String(d.subject ?? "").startsWith(prefix)
    )
      return null;
    const box = await tx.webmailMailbox.findFirst({
      where: {
        projectId: worker.projectId,
        emailConnectionId: String(d.connectionId),
        enabled: true,
      },
    });
    if (
      !box?.workRuleBindingId ||
      !box.workRuleOwner ||
      !box.workRuleSince ||
      row.createdAt < box.workRuleSince
    )
      return null;
    const scope = await permitted(
      tx,
      { ...worker, userId: box.workRuleOwner },
      box.id,
    );
    authorize(scope, PROJECT_OWN);
    const eventKey = createHash("sha256")
      .update(String(d.messageId || d.rawSha256 || row.id))
      .digest("hex");
    const key = {
      projectId: scope.projectId,
      mailboxId: box.id,
      eventKey,
      ruleVersion: box.workRuleVersion,
    };
    if (
      await tx.workMailIntake.findUnique({
        where: { projectId_mailboxId_ruleVersion_eventKey: key },
      })
    )
      return null;
    const title = String(d.subject).slice(prefix.length).trim().slice(0, 300);
    if (!title) return null;
    return { scope, key, bindingId: box.workRuleBindingId, title };
  });
  if (!source) return;
  const { scope, key, bindingId, title } = source;
  try {
    await triggerWorkflow(
      scope,
      {
        bindingId,
        event: "webmail.work_requested",
        payload: {
          reference: key.eventKey,
          ruleVersion: key.ruleVersion,
          title,
        },
      },
      async (tx, runId) => {
        const current = await permitted(tx, scope, key.mailboxId);
        authorize(current, PROJECT_OWN);
        if (
          !(await tx.webmailMailbox.count({
            where: {
              id: key.mailboxId,
              workRuleVersion: key.ruleVersion,
              workRuleBindingId: bindingId,
              workRuleOwner: scope.userId,
            },
          }))
        )
          throw missing();
        const claim = await tx.workMailIntake.createMany({
          data: [
            {
              id: randomUUID(),
              workspaceId: scope.workspaceId,
              ...key,
              bindingId,
              title,
              requestedBy: scope.userId,
              runId,
              state: "waiting",
            },
          ],
          skipDuplicates: true,
        });
        if (!claim.count) throw new AlreadyProcessed();
      },
    );
  } catch (error) {
    if (!(error instanceof AlreadyProcessed)) throw error;
  }
}
async function intakeStatus(
  tx: DbTx,
  s: Scope,
  row: { runId: string | null; state: string },
) {
  if (row.state !== "waiting") return row.state;
  if (!row.runId) return "outcome_unknown";
  const run = await tx.entity.findFirst({
    where: { id: row.runId, projectId: s.projectId, kind: "workflow_runs" },
  });
  if (!run) return "outcome_unknown";
  const status = String(data(run).status);
  // A process that died after sending must reconcile the existing run.
  if (status === "sending" && Date.now() - run.createdAt.getTime() > 30000)
    return "outcome_unknown";
  return ["completed", "test_receipt"].includes(status) ? "proposed" : status;
}
export async function listIntake(tx: DbTx, s: Scope, id: string) {
  await permitted(tx, s, id);
  const rows = await tx.workMailIntake.findMany({
    where: { projectId: s.projectId, mailboxId: id },
    orderBy: { id: "asc" },
  });
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      title: r.title,
      state: await intakeStatus(tx, s, r),
      runId: r.runId,
      taskId: r.taskId,
    })),
  );
}
export async function reviewIntake(
  tx: DbTx,
  s: Scope,
  mailboxId: string,
  id: string,
  raw: unknown,
) {
  const input = z.object({ approve: z.boolean() }).strict().parse(raw);
  const member = await permitted(tx, s, mailboxId);
  const row = await tx.workMailIntake.findFirst({
    where: { id, mailboxId, projectId: s.projectId },
  });
  if (!row) throw missing();
  if (row.state === "approved" || row.state === "rejected")
    return { state: row.state, taskId: row.taskId };
  if ((await intakeStatus(tx, s, row)) !== "proposed")
    throw new DomainError("AUTOMATION_RESULT_PENDING", 409);
  const taskId = input.approve
    ? (
        await handOff(
          tx,
          member,
          TARGET,
          { type: "webmail.intake", id },
          { title: row.title, mailboxId },
          { kind: "user", id: s.userId },
        )
      ).target.id
    : null;
  const state = input.approve ? "approved" : "rejected";
  await tx.workMailIntake.update({ where: { id }, data: { state, taskId } });
  return { state, taskId };
}
