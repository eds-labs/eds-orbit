import { createHash, randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  erpWorkflowAction,
  erpWorkflowConfig,
  erpWorkflowRunMode,
  isErpWorkflowGuided,
  type ErpWorkflowAction,
  type ErpWorkflowConfig,
  type ErpWorkflowRunMode,
  type ErpWorkflowStepConfig,
  type ErpWorkflowTrigger,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import {
  simulateErpWorkflowAction,
  type ErpWorkflowActionInput,
  type ErpWorkflowRefs,
} from "./actions.ts";
import {
  activeVersion,
  findDefinition,
  json,
  requireRunningProject,
  tenant,
  workflowActor,
} from "./definitions.ts";
import { matchesConditions, resolveWorkflowStart } from "./subjects.ts";
import {
  guidedNodes,
  guidedTrace,
  pinGuidedPath,
  type GuidedPath,
  type PinnedGuidedPath,
} from "./guided.ts";

export const queueClass = "erp-workflow-step";
const branchFactRequired = "ERP_WORKFLOW_BRANCH_FACT_REQUIRED";
export const terminalStates = ["succeeded", "cancelled"];
type Run = NonNullable<
  Awaited<ReturnType<DbTx["erpWorkflowRun"]["findFirst"]>>
>;
type Step = NonNullable<
  Awaited<ReturnType<DbTx["erpWorkflowStep"]["findFirst"]>>
>;
type Version = NonNullable<
  Awaited<ReturnType<DbTx["erpWorkflowVersion"]["findFirst"]>>
>;

type StoredRefs = ErpWorkflowRefs & { _guided?: PinnedGuidedPath };

export function workflowRefs(run: { refs: unknown }): StoredRefs {
  return run.refs as StoredRefs;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function effectKey(
  s: Scope,
  run: Run,
  action: ErpWorkflowAction,
  refs: ErpWorkflowRefs,
) {
  const subject =
    action === "book_delivery" || action === "review_order"
      ? refs.orderId
        ? `order:${refs.orderId}:${refs.deliveryCount ?? 0}`
        : run.subjectKey
      : refs.deliveryId
        ? `delivery:${refs.deliveryId}`
        : run.subjectKey;
  const hex = digest([s.workspaceId, s.projectId, subject, action]);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function queueRun(tx: DbTx, s: Scope, run: Run) {
  const job = await enqueue(
    tx,
    { ...s, userId: run.actorId },
    queueClass,
    run.id,
    `erp-workflow:${run.id}:${run.revision}`,
    new Date(),
    { revision: String(run.revision) },
  );
  return tx.erpWorkflowRun.update({
    where: { id: run.id },
    data: { jobId: job.id },
  });
}

async function currentRunForActions(
  tx: DbTx,
  s: Scope,
  input: {
    subjectKey: string;
    refs: ErpWorkflowRefs;
    actions: ErpWorkflowAction[];
  },
) {
  const related = await tx.erpWorkflowRun.findMany({
    where: {
      ...tenant(s),
      state: { notIn: terminalStates },
      OR: [
        { subjectKey: input.subjectKey },
        {
          refs: {
            path: ["_guided", "resolvedSubjectKey"],
            equals: input.subjectKey,
          },
        },
        ...(input.refs.deliveryId
          ? [{ refs: { path: ["deliveryId"], equals: input.refs.deliveryId } }]
          : []),
        ...(input.refs.reviewId
          ? [{ refs: { path: ["reviewId"], equals: input.refs.reviewId } }]
          : []),
      ],
    },
    select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const steps = await tx.erpWorkflowStep.findMany({
    where: {
      ...tenant(s),
      runId: { in: related.map(({ id }) => id) },
      action: { in: input.actions },
      state: { notIn: ["succeeded", "skipped"] },
    },
    select: { runId: true },
  });
  const blockingIds = new Set(steps.map(({ runId }) => runId));
  return related.find(({ id }) => blockingIds.has(id))?.id;
}

async function addRunSteps(
  tx: DbTx,
  s: Scope,
  runId: string,
  steps: ErpWorkflowStepConfig[],
) {
  if (steps.length)
    await tx.erpWorkflowStep.createMany({
      data: steps.map(({ action }, index) => ({
        ...tenant(s),
        id: randomUUID(),
        runId,
        index,
        state: "pending",
        action,
      })),
    });
}

export async function createRun(
  tx: DbTx,
  s: Scope,
  input: {
    version: Version;
    subjectKey: string;
    startKey: string;
    refs: ErpWorkflowRefs;
    actorId: string;
    mode: ErpWorkflowRunMode;
    trigger: ErpWorkflowTrigger;
    sourceEventId?: string;
    guidedPath?: GuidedPath;
  },
) {
  const old = await tx.erpWorkflowRun.findFirst({
    where: { ...tenant(s), startKey: input.startKey },
  });
  if (old) return old;
  const config = erpWorkflowConfig.parse(input.version.config);
  const path = input.guidedPath;
  if (isErpWorkflowGuided(config) !== !!path)
    throw new DomainError("ERP_WORKFLOW_PATH_REQUIRED", 409);
  const held = !!path?.blockedNodeId;
  const steps = isErpWorkflowGuided(config)
    ? held
      ? []
      : path!.steps.map(({ step }) => step)
    : config.steps;
  const related = steps.length
    ? await currentRunForActions(tx, s, {
        subjectKey: input.subjectKey,
        refs: input.refs,
        actions: steps.map(({ action }) => action),
      })
    : undefined;
  const errorCode = held
    ? branchFactRequired
    : related
      ? "ERP_WORKFLOW_SUBJECT_BUSY"
      : null;
  const state = errorCode ? "waiting" : steps.length ? "queued" : "succeeded";
  if (related && input.mode !== "event")
    throw new DomainError("ERP_WORKFLOW_SUBJECT_BUSY", 409);
  const run = await tx.erpWorkflowRun.create({
    data: {
      ...tenant(s),
      id: randomUUID(),
      definitionId: input.version.definitionId,
      versionId: input.version.id,
      subjectKey: input.subjectKey,
      startKey: input.startKey,
      refs: json({
        ...input.refs,
        ...(path && { _guided: pinGuidedPath(path) }),
        ...(related && { blockingRunId: related }),
      }),
      actorId: input.actorId,
      mode: input.mode,
      trigger: input.trigger,
      sourceEventId: input.sourceEventId,
      state,
      errorCode,
      ...(state === "succeeded" && { finishedAt: new Date() }),
    },
  });
  await addRunSteps(tx, s, run.id, steps);
  await audit(
    tx,
    { ...s, userId: input.actorId },
    "sales.erp_workflow.started",
    run.id,
    {
      definitionId: run.definitionId,
      versionId: run.versionId,
      trigger: run.trigger,
      mode: run.mode,
    },
  );
  return state === "queued" ? queueRun(tx, s, run) : run;
}

async function eligibleStart(
  tx: DbTx, s: Scope, config: ErpWorkflowConfig,
  orderId: string, deliveryId?: string,
) {
  const subject = await resolveWorkflowStart(tx, s, config, { orderId, deliveryId });
  if (!subject) throw new DomainError("NOT_FOUND", 404);
  if (!(await matchesConditions(tx, s, config, subject.refs)))
    throw new DomainError("ERP_WORKFLOW_CONDITIONS_NOT_MET", 409);
  return subject;
}

export async function previewStartRuns(
  tx: DbTx, s: Scope, input: { definitionId: string; orderIds: string[]; deliveryId?: string },
) {
  await requireRunningProject(tx, s);
  const definition = await findDefinition(tx, s, input.definitionId);
  if (!definition.activeVersionId) throw new DomainError("ERP_WORKFLOW_PAUSED", 409);
  const version = await activeVersion(tx, s, definition);
  const config = erpWorkflowConfig.parse(version.config);
  const items = [];
  for (const orderId of input.orderIds) {
    try {
      await eligibleStart(tx, s, config, orderId, input.deliveryId);
      items.push({ orderId, errorCode: null });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      items.push({ orderId, errorCode: error.code });
    }
  }
  return { versionId: version.id, items };
}

export async function startRuns(
  tx: DbTx,
  s: Scope,
  input: {
    definitionId: string;
    orderIds: string[];
    requestId: string;
    deliveryId?: string;
    expectedVersionId?: string;
  },
) {
  await requireRunningProject(tx, s);
  const prefix = `request:${input.requestId}:`;
  const hash = digest([
    s.userId,
    input.definitionId,
    [...input.orderIds].sort(),
    input.deliveryId ?? null,
    ...(input.expectedVersionId ? [input.expectedVersionId] : []),
  ]);
  const prior = await tx.erpWorkflowRun.findFirst({
    where: { ...tenant(s), startKey: { startsWith: prefix } },
    select: { startKey: true },
  });
  if (prior && !prior.startKey.startsWith(`${prefix}${hash}:`)) {
    throw new DomainError("ERP_WORKFLOW_REQUEST_CONFLICT", 409);
  }
  const definition = await findDefinition(tx, s, input.definitionId);
  const version = definition.activeVersionId
    ? await activeVersion(tx, s, definition)
    : null;
  const config = version && erpWorkflowConfig.parse(version.config);
  const items = [];
  for (const orderId of input.orderIds) {
    const startKey = `${prefix}${hash}:${orderId}`;
    const old = await tx.erpWorkflowRun.findFirst({
      where: { ...tenant(s), startKey },
    });
    if (old) {
      items.push({ orderId, runId: old.id, errorCode: null });
      continue;
    }
    try {
      if (!version || !config)
        throw new DomainError("ERP_WORKFLOW_PAUSED", 409);
      if (input.expectedVersionId && version.id !== input.expectedVersionId)
        throw new DomainError("ERP_WORKFLOW_START_VERSION_CHANGED", 409);
      const subject = await eligibleStart(tx, s, config, orderId, input.deliveryId);
      const run = await createRun(tx, s, {
        ...subject,
        startKey,
        version,
        actorId: s.userId,
        mode: input.orderIds.length > 1 ? "batch" : "manual",
        trigger: "manual",
      });
      items.push({ orderId, runId: run.id, errorCode: null });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      items.push({ orderId, runId: null, errorCode: error.code });
    }
  }
  return { items };
}

function runView(run: Run) {
  const {
    id,
    definitionId,
    versionId,
    subjectKey,
    trigger,
    mode,
    state,
    cursor,
    revision,
    errorCode,
  } = run;
  const { _guided: _path, ...refs } = workflowRefs(run);
  return {
    id,
    definitionId,
    versionId,
    subjectKey,
    trigger,
    mode,
    state,
    refs,
    cursor,
    revision,
    errorCode,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

export async function findRun(tx: DbTx, s: Scope, id: string) {
  const run = await tx.erpWorkflowRun.findFirst({
    where: { ...tenant(s), id },
  });
  if (!run) throw new DomainError("NOT_FOUND", 404);
  return run;
}

export async function runDetail(tx: DbTx, s: Scope, id: string) {
  const run = await findRun(tx, s, id);
  const path = workflowRefs(run)._guided;
  const config = path ? await runConfig(tx, s, run) : undefined;
  const steps = await tx.erpWorkflowStep.findMany({
    where: { ...tenant(s), runId: id },
    orderBy: { index: "asc" },
  });
  const attempts = await tx.erpWorkflowAttempt.findMany({
    where: { ...tenant(s), stepId: { in: steps.map(({ id }) => id) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  return {
    ...runView(run),
    ...(path &&
      config &&
      isErpWorkflowGuided(config) && {
        guided: { config, ...guidedTrace(path) },
      }),
    attempts: attempts.map(
      ({ stepId, number, outcome, errorCode, result, createdAt }) => ({
        stepId,
        number,
        outcome,
        errorCode,
        result,
        createdAt: createdAt.toISOString(),
      }),
    ),
    steps: steps.map(
      ({
        id,
        index,
        action,
        state,
        attempt,
        errorCode,
        result,
        updatedAt,
      }) => ({
        id,
        index,
        nodeId: path?.actionNodeIds[index],
        action,
        state,
        attempt,
        errorCode,
        result,
        updatedAt: updatedAt.toISOString(),
      }),
    ),
  };
}

export async function listRuns(tx: DbTx, s: Scope, orderId?: string) {
  const items = await tx.erpWorkflowRun.findMany({
    where: {
      ...tenant(s),
      ...(orderId && { refs: { path: ["orderId"], equals: orderId } }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  const conflicts = await tx.erpWorkflowConflict.findMany({
    where: {
      ...tenant(s),
      ...(orderId && {
        OR: [
          { subjectKey: { startsWith: `order:${orderId}:` } },
          {
            subjectKey: {
              in: (
                await tx.financeDelivery.findMany({
                  where: { ...tenant(s), orderId },
                  select: { id: true },
                })
              ).map(({ id }) => `delivery:${id}`),
            },
          },
        ],
      }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 25,
  });
  return {
    items: items.map(runView),
    conflicts: conflicts.map(
      ({ id, trigger, subjectKey, candidateVersionIds, createdAt }) => ({
        id,
        trigger,
        subjectKey,
        candidateVersionIds,
        createdAt: createdAt.toISOString(),
      }),
    ),
  };
}

export async function currentStep(tx: DbTx, s: Scope, run: Run) {
  return tx.erpWorkflowStep.findFirstOrThrow({
    where: { ...tenant(s), runId: run.id, index: run.cursor },
  });
}

async function runConfig(tx: DbTx, s: Scope, run: Run) {
  const version = await tx.erpWorkflowVersion.findFirstOrThrow({
    where: { ...tenant(s), id: run.versionId, definitionId: run.definitionId },
  });
  return erpWorkflowConfig.parse(version.config);
}

export async function actionInput(
  tx: DbTx,
  s: Scope,
  run: Run,
  step: Step,
): Promise<ErpWorkflowActionInput> {
  const config = await runConfig(tx, s, run);
  const action = erpWorkflowAction.parse(step.action);
  const { _guided: path, ...refs } = workflowRefs(run);
  let stepConfig: ErpWorkflowStepConfig | undefined;
  if (isErpWorkflowGuided(config)) {
    const nodeId = path?.actionNodeIds[step.index];
    for (const node of guidedNodes(config.nodes)) {
      if (node.kind === "action" && node.id === nodeId) {
        stepConfig = node.step;
        break;
      }
    }
  } else {
    stepConfig = config.steps[step.index];
  }
  if (!stepConfig || stepConfig.action !== action)
    throw new DomainError("ERP_WORKFLOW_STEP_CONFIG_INVALID", 409);
  return {
    action,
    config: stepConfig,
    refs,
    effectKey: step.effectKey ?? effectKey(s, run, action, refs),
    workflowRunId: run.id,
    trigger: erpWorkflowRunMode.parse(run.mode),
    allowAutomaticBooking: config.allowAutomaticBooking,
    ...(step.approvedBy &&
      step.approvalHash && {
        approval: { actorId: step.approvedBy, approvalHash: step.approvalHash },
      }),
  };
}

export const printActions = new Set(["print_delivery", "print_label"]);
const approvalActions = new Set([
  "issue_invoice",
  "email_invoice",
  ...printActions,
]);

export async function approvalPreview(tx: DbTx, s: Scope, id: string) {
  const run = await findRun(tx, s, id);
  if (run.state !== "approval_required")
    throw new DomainError("ERP_WORKFLOW_APPROVAL_NOT_PENDING", 409);
  const step = await currentStep(tx, s, run);
  if (!approvalActions.has(step.action))
    throw new DomainError("ERP_WORKFLOW_APPROVAL_NOT_PENDING", 409);
  const actor = await workflowActor(tx, s, run.actorId);
  const preview = await simulateErpWorkflowAction(
    tx,
    printActions.has(step.action) ? s : actor,
    {
      ...(await actionInput(tx, s, run, step)),
      includeConfirmationDetails: true,
      confirmationActorId: s.userId,
    },
  );
  const result = preview.result ?? null;
  const printEvidence =
    printActions.has(step.action) &&
    preview.code === "ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE" &&
    result;
  return {
    result,
    approvalHash:
      preview.approvalHash ??
      (printEvidence ? digest([s.userId, step.id, result]) : null),
    errorCode: preview.code ?? null,
  };
}

export async function changeRun(
  tx: DbTx,
  s: Scope,
  id: string,
  revision: number,
  operation: "resume" | "approve" | "cancel",
  approvalHash?: string,
) {
  const run = await findRun(tx, s, id);
  if (revision !== run.revision)
    throw new DomainError("ERP_WORKFLOW_RUN_CONFLICT", 409);
  if (operation === "cancel") {
    if (
      !["failed", "waiting", "approval_required"].includes(run.state) ||
      (workflowRefs(run).mailIntentKey &&
        (await currentStep(tx, s, run)).action === "email_invoice")
    ) {
      throw new DomainError("ERP_WORKFLOW_CANNOT_CANCEL", 409);
    }
    await tx.erpWorkflowRun.update({
      where: { id },
      data: {
        state: "cancelled",
        finishedAt: new Date(),
        jobId: null,
        revision: { increment: 1 },
      },
    });
  } else {
    await requireRunningProject(tx, s);
    await activeVersion(tx, s, await findDefinition(tx, s, run.definitionId));
    const actor = await workflowActor(tx, s, run.actorId);
    if (operation === "approve") {
      const current = await approvalPreview(tx, s, id);
      if (!approvalHash || approvalHash !== current.approvalHash) {
        throw new DomainError("ERP_WORKFLOW_APPROVAL_CHANGED", 409);
      }
      const step = await currentStep(tx, s, run);
      await tx.erpWorkflowStep.update({
        where: { id: step.id },
        data: { approvalHash, approvedBy: s.userId, approvedAt: new Date() },
      });
      await advanceQueue(tx, s, run);
    } else {
      if (!["failed", "waiting", "reconcile_required"].includes(run.state))
        throw new DomainError("ERP_WORKFLOW_CANNOT_RESUME", 409);
      if (workflowRefs(run)._guided?.blockedNodeId) {
        await resumeGuidedPath(tx, actor, run);
      } else {
        await advanceQueue(tx, s, run);
      }
    }
  }
  await audit(tx, s, `sales.erp_workflow.${operation}`, id, {
    cursor: run.cursor,
    revision,
  });
  return runDetail(tx, s, id);
}

async function resumeGuidedPath(tx: DbTx, s: Scope, run: Run) {
  const config = await runConfig(tx, s, run);
  if (!isErpWorkflowGuided(config))
    throw new DomainError("ERP_WORKFLOW_PATH_REQUIRED", 409);
  const old = workflowRefs(run);
  const subject = await resolveWorkflowStart(
    tx,
    s,
    config,
    old,
    run.mode !== "event",
  );
  if (!subject?.guidedPath)
    throw new DomainError("ERP_WORKFLOW_SUBJECT_CHANGED", 409);
  if (
    old.orderId &&
    old.deliveryCount !== subject.refs.deliveryCount &&
    !old.deliveryId
  )
    throw new DomainError("ERP_WORKFLOW_DELIVERY_WAVE_CHANGED", 409);
  const { guidedPath: path, refs, subjectKey } = subject;
  const steps = path.blockedNodeId ? [] : path.steps.map(({ step }) => step);
  const related = steps.length
    ? await currentRunForActions(tx, s, {
        subjectKey,
        refs,
        actions: steps.map(({ action }) => action),
      })
    : undefined;
  const errorCode = path.blockedNodeId
    ? branchFactRequired
    : related
      ? "ERP_WORKFLOW_SUBJECT_BUSY"
      : null;
  const state = errorCode ? "waiting" : steps.length ? "queued" : "succeeded";
  const updated = await tx.erpWorkflowRun.update({
    where: { id: run.id },
    data: {
      refs: json({
        ...refs,
        // The enrollment subject is immutable. Keep the resolved business
        // subject for duplicate checks if an imported review acquired an order.
        _guided: {
          ...pinGuidedPath(path),
          ...(subjectKey !== run.subjectKey && {
            resolvedSubjectKey: subjectKey,
          }),
        },
        ...(related && { blockingRunId: related }),
      }),
      revision: { increment: 1 },
      errorCode,
      state,
      ...(state === "succeeded" && { finishedAt: new Date() }),
    },
  });
  await addRunSteps(tx, s, run.id, steps);
  if (state === "queued") await queueRun(tx, s, updated);
}

export async function advanceQueue(tx: DbTx, s: Scope, run: Run) {
  return queueRun(
    tx,
    s,
    await tx.erpWorkflowRun.update({
      where: { id: run.id },
      data: {
        revision: { increment: 1 },
        state: "queued",
        errorCode: null,
        finishedAt: null,
      },
    }),
  );
}
