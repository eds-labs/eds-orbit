import { packDeliveryHeld } from "../../platform/packtisch/assignments.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  Prisma,
  scoped,
  withSavepoint,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { eventView } from "../../platform/events/events.ts";
import {
  erpWorkflowsEnabled,
  withErpWorkflowCause,
} from "../../platform/events/erp-workflow-events.ts";
import type { JobContext, JobDef } from "../../platform/jobs/types.ts";
import { data, DomainError } from "../../platform/shared.ts";
import {
  executeErpWorkflowAction,
  executeErpWorkflowExternalAction,
  type ErpWorkflowActionResult,
  type ErpWorkflowExternalInstruction,
} from "./actions.ts";
import {
  findDefinition,
  json,
  requireRunningProject,
  tenant,
  workflowActor,
} from "./definitions.ts";
import {
  actionInput,
  advanceQueue,
  currentStep,
  printActions,
  terminalStates,
  queueClass,
  queueRun,
  workflowRefs,
} from "./runs.ts";

type Run = NonNullable<
  Awaited<ReturnType<DbTx["erpWorkflowRun"]["findFirst"]>>
>;
type Step = Awaited<ReturnType<typeof currentStep>>;
type Outcome =
  | Exclude<ErpWorkflowActionResult, { state: "external" }>
  | { state: "failed"; code: string };
const financeApprovalCodes = new Set([
  "ERP_WORKFLOW_FINANCE_APPROVER_REQUIRED",
  "ERP_WORKFLOW_FINANCE_ISSUE_CONFIRMATION_REQUIRED",
  "ERP_WORKFLOW_FINANCE_MAIL_CONFIRMATION_REQUIRED",
]);
const dependencyCodes = new Set([
  packDeliveryHeld,
  "ERP_WORKFLOW_DISABLED",
  "ERP_WORKFLOW_PAUSED",
  "PROJECT_PAUSED",
  "SALES_DISABLED",
]);

async function pendingRun(
  tx: DbTx,
  s: Scope,
  job: Record<string, unknown>,
  id?: string,
) {
  if (typeof job.resourceId !== "string" || typeof job.revision !== "string")
    return null;
  const revision = Number(job.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) return null;
  return tx.erpWorkflowRun.findFirst({
    where: {
      ...tenant(s),
      id: job.resourceId,
      revision,
      ...(id && { jobId: id }),
      state: { in: ["queued", "running"] },
    },
  });
}

async function currentLease(tx: DbTx, { scope, job, jobId }: JobContext) {
  if (
    typeof job.leaseUntil !== "string" ||
    Date.parse(job.leaseUntil) <= Date.now()
  )
    return false;
  const claim = data(
    await tx.entity.findFirst({
      where: { ...tenant(scope), id: jobId, kind: "jobs" },
    }),
  );
  return (
    claim.status === "running" &&
    claim.worker === job.worker &&
    claim.attempts === job.attempts &&
    claim.leaseUntil === job.leaseUntil
  );
}

async function finishStep(
  tx: DbTx,
  s: Scope,
  run: Run,
  step: Step,
  outcome: Outcome,
  attempt = step.attempt + 1,
) {
  const { state, code } = outcome;
  const approval =
    state === "waiting" &&
    (outcome.approvalHash ||
      financeApprovalCodes.has(code ?? "") ||
      (printActions.has(step.action) &&
        code === "ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE"));
  const status = approval
    ? "approval_required"
    : state === "reconcile"
      ? "reconcile_required"
      : state;
  const references = state === "failed" ? undefined : outcome.refs;
  const result =
    state !== "failed" && outcome.result ? json(outcome.result) : Prisma.DbNull;
  await tx.erpWorkflowStep.update({
    where: { id: step.id },
    data: {
      state: status,
      attempt,
      errorCode: code ?? null,
      result,
      approvalHash: null,
      approvedBy: null,
      approvedAt: null,
    },
  });
  await tx.erpWorkflowAttempt.create({
    data: {
      ...tenant(s),
      id: randomUUID(),
      stepId: step.id,
      number: attempt,
      outcome: status,
      errorCode: code ?? null,
      result,
    },
  });
  const next =
    state === "succeeded" &&
    (await tx.erpWorkflowStep.findFirst({
      where: { ...tenant(s), runId: run.id, index: run.cursor + 1 },
      select: { id: true },
    }));
  const updated = await tx.erpWorkflowRun.update({
    where: { id: run.id },
    data: {
      state: next ? "queued" : status,
      cursor: state === "succeeded" ? run.cursor + 1 : run.cursor,
      revision: { increment: 1 },
      jobId: null,
      errorCode: code ?? null,
      ...(references && {
        refs: json({ ...workflowRefs(run), ...references }),
      }),
      finishedAt: state === "succeeded" && !next ? new Date() : null,
    },
  });
  if (next) await queueRun(tx, s, updated);
}

function safeCode(error: unknown, fallback: string) {
  return error instanceof DomainError && /^[A-Z0-9_]{1,120}$/u.test(error.code)
    ? error.code
    : fallback;
}

async function blocked(
  tx: DbTx,
  s: Scope,
  job: Record<string, unknown>,
  code: string,
) {
  const run = await pendingRun(tx, s, job);
  if (!run) return;
  const step = await currentStep(tx, s, run);
  await finishStep(
    tx,
    s,
    run,
    step,
    run.state === "running"
      ? { state: "reconcile", code: "ERP_WORKFLOW_EXTERNAL_RESULT_UNKNOWN" }
      : { state: "waiting", code },
  );
}

export const erpWorkflowJob: JobDef = {
  queueClass,
  finalizeOnlyCurrentClaim: true,
  reportRetryExceptions: false,
  leaseMs: 120_000,
  onLeaseExpired: (tx, s, job) =>
    blocked(tx, s, job, "ERP_WORKFLOW_INTERRUPTED"),
  onBlockedByPause: (tx, job, s) => blocked(tx, s, job, "PROJECT_PAUSED"),
  onBlockedByModule: (tx, job, s) => blocked(tx, s, job, "SALES_DISABLED"),
  async handler(ctx) {
    const { scope: s, job, jobId } = ctx;
    const external = await scoped(s.workspaceId, s.projectId, async (tx) => {
      const run = await pendingRun(tx, s, job, jobId);
      if (!run || !(await currentLease(tx, ctx))) return;
      const step = await currentStep(tx, s, run);
      if (run.state === "running") {
        await finishStep(tx, s, run, step, {
          state: "reconcile",
          code: "ERP_WORKFLOW_EXTERNAL_RESULT_UNKNOWN",
        });
        return;
      }
      const input = await actionInput(tx, s, run, step);
      await tx.erpWorkflowStep.update({
        where: { id: step.id },
        data: { effectKey: input.effectKey },
      });
      const cause =
        run.sourceEventId &&
        (await tx.domainEvent.findFirst({
          where: { ...tenant(s), id: run.sourceEventId },
        }));
      const prepared = await withSavepoint<{
        outcome: Outcome | ErpWorkflowActionResult;
        actor?: Scope;
      }>(
        tx,
        async () => {
          if (!erpWorkflowsEnabled())
            throw new DomainError("ERP_WORKFLOW_DISABLED", 409);
          await requireRunningProject(tx, s);
          if (
            !(await findDefinition(tx, s, run.definitionId)).activeVersionId
          ) {
            throw new DomainError("ERP_WORKFLOW_PAUSED", 409);
          }
          const blockingRunId = workflowRefs(run).blockingRunId;
          if (blockingRunId) {
            const blocker = await tx.erpWorkflowRun.findFirst({
              where: {
                ...tenant(s),
                id: blockingRunId,
                state: { notIn: terminalStates },
              },
              select: { id: true },
            });
            if (blocker)
              return {
                outcome: {
                  state: "waiting",
                  code: "ERP_WORKFLOW_SUBJECT_BUSY",
                },
              };
          }
          const actor = await workflowActor(tx, s, run.actorId);
          const outcome = await withErpWorkflowCause(
            run.id,
            cause ? eventView(cause) : undefined,
            () => executeErpWorkflowAction(tx, actor, input),
          );
          if (
            input.approval &&
            printActions.has(input.action) &&
            outcome.code === "ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE" &&
            outcome.result
          ) {
            const hash = createHash("sha256")
              .update(
                JSON.stringify([
                  input.approval.actorId,
                  step.id,
                  outcome.result,
                ]),
              )
              .digest("hex");
            if (hash === input.approval.approvalHash) {
              await workflowActor(tx, s, input.approval.actorId);
              return {
                outcome: {
                  state: "succeeded",
                  result: { ...outcome.result, operatorConfirmed: true },
                },
                actor,
              };
            }
          }
          return { outcome, actor };
        },
        (error) => {
          const code = safeCode(error, "ERP_WORKFLOW_ACTION_FAILED");
          return {
            outcome: {
              state: dependencyCodes.has(code) ? "waiting" : "failed",
              code,
            },
          };
        },
      );
      if (prepared.outcome.state !== "external") {
        await finishStep(tx, s, run, step, prepared.outcome);
        return;
      }
      if (!prepared.actor) throw new Error("Missing workflow actor");
      const instruction = prepared.outcome.external;
      await tx.erpWorkflowStep.update({
        where: { id: step.id },
        data: {
          state: "running",
          result: {
            parcelId: instruction.parcelId,
            providerReconciliation: instruction.reconcile,
          },
        },
      });
      await tx.erpWorkflowRun.update({
        where: { id: run.id },
        data: {
          state: "running",
          refs: json({ ...workflowRefs(run), ...prepared.outcome.refs }),
        },
      });
      return { instruction, actor: prepared.actor };
    });
    if (external)
      await performExternal(ctx, external.actor, external.instruction);
  },
};

async function performExternal(
  ctx: JobContext,
  actor: Scope,
  instruction: ErpWorkflowExternalInstruction,
) {
  const { scope: s, job, jobId } = ctx;
  let completed = false;
  let code = "ERP_WORKFLOW_EXTERNAL_RESULT_UNKNOWN";
  try {
    completed = (
      await executeErpWorkflowExternalAction(actor, instruction, async (tx) => {
        const current = await pendingRun(tx, s, job, jobId);
        if (
          !current ||
          current.state !== "running" ||
          !(await currentLease(tx, ctx))
        ) {
          throw new DomainError("ERP_WORKFLOW_INTERRUPTED", 409);
        }
        if (
          !erpWorkflowsEnabled() ||
          !(await findDefinition(tx, s, current.definitionId)).activeVersionId
        ) {
          throw new DomainError("ERP_WORKFLOW_PAUSED", 409);
        }
        await requireRunningProject(tx, s);
      })
    ).resolved;
    if (!completed && instruction.reconcile)
      code = "ERP_WORKFLOW_EXTERNAL_RETRY_REQUIRES_CONFIRMATION";
  } catch (error) {
    code = safeCode(error, code);
  }
  await scoped(s.workspaceId, s.projectId, async (tx) => {
    const run = await pendingRun(tx, s, job, jobId);
    if (!run || run.state !== "running" || !(await currentLease(tx, ctx)))
      return;
    const step = await currentStep(tx, s, run);
    if (!completed) {
      await finishStep(tx, s, run, step, {
        state: "reconcile",
        code,
        result: {
          parcelId: instruction.parcelId,
          providerReconciliation: instruction.reconcile,
        },
      });
      return;
    }
    const number = step.attempt + 1;
    await tx.erpWorkflowAttempt.create({
      data: {
        ...tenant(s),
        id: randomUUID(),
        stepId: step.id,
        number,
        outcome: "waiting",
        result: { parcelId: instruction.parcelId, providerReceipt: true },
      },
    });
    await tx.erpWorkflowStep.update({
      where: { id: step.id },
      data: { state: "pending", attempt: number },
    });
    await advanceQueue(tx, s, run);
  });
}
