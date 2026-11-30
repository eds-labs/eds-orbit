import { readOrganicGoalRates } from "./matomo-organic-goals.ts";
import { takeMatomoSlot } from "./matomo-rate.ts";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { enqueue } from "../../../platform/jobs/enqueue.ts";
import type { JobContext, JobDef } from "../../../platform/jobs/types.ts";
import { assertModuleEnabled } from "../../../platform/modules/enforcement.ts";
import {
  connectionAccess,
  connectionVerified,
} from "../../../platform/connections/connections.ts";
import { actorScope } from "../../../platform/tenancy/member-scope.ts";
import {
  authorize,
  PROJECT_OWN,
  PROJECT_READ,
} from "../../../platform/tenancy/permissions.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  exception,
  hash,
  update,
} from "../../../shared.ts";
import {
  MATOMO_INTERVAL_MS,
  matomoSchedule,
  matomoScheduleSettings,
  type MatomoScheduleSettings,
} from "./matomo-schedule.ts";
import {
  coveredMatomoSteps,
  matomoDateWindow,
  matomoDayOffset,
  matomoStepKey,
  matomoSyncInput,
  matomoSyncMode,
  matomoSyncSteps,
  matomoSyncWindow,
  matomoWindowDates,
  observedMatomoDays,
  type MatomoSyncInput,
} from "./matomo-sync-data.ts";
import { importMatomoReport } from "./matomo.ts";

const QUEUE = "matomo_sync";
const KIND = "matomo_sync_runs";
const BATCH_SIZE = 4;
const ACTIVE = ["queued", "running", "retry_scheduled"];
const jobProgress = z.strictObject({
  binding: z.string(),
  connectorVersion: z.int().positive(),
  initialSchedule: z.boolean(),
  ownerId: z.string(),
  mode: matomoSyncMode,
  window: matomoSyncWindow,
  totalReports: z.int().nonnegative(),
  processedReports: z.int().nonnegative(),
  importedReports: z.int().nonnegative(),
  skippedReports: z.int().nonnegative(),
  failedReports: z.int().nonnegative(),
  missingVisitReports: z.int().nonnegative(),
  status: z.enum([
    "queued",
    "running",
    "retry_scheduled",
    "succeeded",
    "partial",
    "failed",
  ]),
  error: z.string().nullable(),
  currentJobId: z.uuid().nullable(),
  currentJobKey: z.string().nullable(),
  attempt: z.int().nonnegative(),
  finishedAt: z.iso.datetime().nullable(),
});
type Run = z.infer<typeof jobProgress>;
type RunRow = Awaited<ReturnType<typeof entity>>;
const tenant = (scope: Scope) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
  kind: KIND,
});

function bindingKey(settings: MatomoScheduleSettings) {
  return hash({
    ...settings,
    organicSearch: !!settings.organicSearch,
    methods: [...settings.methods].sort(),
  });
}

async function siteConnector(
  tx: DbTx,
  scope: Scope,
  site: MatomoScheduleSettings,
) {
  const row = await entity(tx, scope, "connectors", site.connectorId);
  const config = data(row);
  if (
    config.provider !== "matomo" ||
    !connectionVerified(config.status) ||
    Number(config.siteId) !== site.siteId
  )
    throw new DomainError("MATOMO_CONNECTOR_SCOPE", 403);
  await connectionAccess(tx, scope, config).catch(() => {
    throw new DomainError("MATOMO_CONNECTION_REQUIRED", 403);
  });
  return row;
}

async function currentSite(tx: DbTx, scope: Scope) {
  await assertModuleEnabled(tx, scope, "marketing");
  const row = await matomoSchedule(tx, scope);
  if (!row) throw new DomainError("MATOMO_SCHEDULE_REQUIRED", 409);
  return { row, settings: matomoScheduleSettings(row) };
}

async function activeSync(tx: DbTx, scope: Scope) {
  return tx.entity.findFirst({
    where: {
      ...tenant(scope),
      OR: ACTIVE.map((status) => ({
        data: { path: ["status"], equals: status },
      })),
    },
  });
}

const publicRun = (row: RunRow, run = jobProgress.parse(row.data)) => ({
  id: row.id,
  mode: run.mode,
  window: run.window,
  status: run.status,
  totalReports: run.totalReports,
  processedReports: run.processedReports,
  importedReports: run.importedReports,
  skippedReports: run.skippedReports,
  failedReports: run.failedReports,
  missingVisitReports: run.missingVisitReports,
  error: run.error,
  createdAt: row.createdAt.toISOString(),
  finishedAt: run.finishedAt,
});

async function queueBatch(tx: DbTx, scope: Scope, row: RunRow, run: Run) {
  const key = `matomo-sync:${row.id}:${run.processedReports}`;
  const job = await enqueue(tx, scope, QUEUE, row.id, key);
  await update(tx, scope, row, {
    ...run,
    status: "queued",
    currentJobId: job.id,
    currentJobKey: key,
    attempt: 0,
  });
}

export async function requestMatomoSync(
  tx: DbTx,
  scope: Scope,
  input: MatomoSyncInput,
  now = new Date(),
  initialSchedule = false,
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const { settings } = await currentSite(tx, scope);
  const connector = await siteConnector(tx, scope, settings);
  const binding = bindingKey(settings);
  const window = matomoDateWindow(now, settings.siteTimezone, input);
  const existing = await activeSync(tx, scope);
  if (existing) {
    const run = jobProgress.parse(existing.data);
    if (
      run.binding === binding &&
      run.connectorVersion === connector.version &&
      run.mode === input.mode &&
      run.window.startDate === window.startDate &&
      run.window.endDate === window.endDate
    )
      return publicRun(existing, run);
    throw new DomainError("MATOMO_SYNC_IN_PROGRESS", 409);
  }
  const run: Run = {
    binding,
    connectorVersion: connector.version,
    initialSchedule,
    ownerId: scope.userId,
    mode: input.mode,
    window,
    status: "queued",
    totalReports: matomoSyncSteps(settings, window, input.mode).length,
    processedReports: 0,
    importedReports: 0,
    skippedReports: 0,
    failedReports: 0,
    missingVisitReports: 0,
    currentJobId: null,
    currentJobKey: null,
    attempt: 0,
    error: null,
    finishedAt: null,
  };
  const row = await create(tx, scope, KIND, run);
  await queueBatch(tx, scope, row, run);
  await audit(tx, scope, "matomo.sync_requested", row.id, {
    mode: run.mode,
    siteId: settings.siteId,
    ...window,
  });
  return publicRun(row, run);
}

/** Reuses the saved schedule's next-due clock and queues through the project outbox. */
export async function runScheduledMatomo(scope: Scope, now = new Date()) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await matomoSchedule(tx, scope);
    if (!row) return { ran: false as const };
    const saved = data(row);
    if (
      saved.enabled !== true ||
      +now - Date.parse(String(saved.lastRunAt)) < MATOMO_INTERVAL_MS ||
      (await activeSync(tx, scope))
    )
      return { ran: false as const };
    if (
      (await tx.project.findUniqueOrThrow({ where: { id: scope.projectId } }))
        .paused
    )
      return { ran: false as const };
    const owner = await actorScope(
      scope.workspaceId,
      scope.projectId,
      String(saved.configuredBy ?? ""),
    );
    if (!owner || owner.role !== "owner") return { ran: false as const };
    const binding = bindingKey(matomoScheduleSettings(row));
    // Update the saved clock in the same transaction as the job. Only the
    // first run for a configuration uses the default historical window.
    const initial = saved.syncInitializedFor !== binding;
    try {
      const run = await requestMatomoSync(
        tx,
        owner,
        { days: 28, mode: initial ? "missing" : "incremental" },
        now,
        initial,
      );
      await update(tx, scope, row, {
        ...saved,
        lastRunAt: now.toISOString(),
      });
      return { ran: true as const, run };
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        ![
          "MATOMO_CONNECTOR_SCOPE",
          "MATOMO_CONNECTION_REQUIRED",
          "NOT_FOUND",
        ].includes(error.code)
      )
        throw error;
      // Keep a broken configuration from waking the project on every dispatch.
      await update(tx, scope, row, { ...saved, lastRunAt: now.toISOString() });
      await exception(tx, scope, "MATOMO_SCHEDULED_IMPORT_FAILED", row.id);
      return { ran: false as const };
    }
  });
}

/** The exact current configuration is also bound to the owner approval. */
export async function matomoApprovalBinding(tx: DbTx, scope: Scope) {
  const { settings } = await currentSite(tx, scope);
  const connector = await siteConnector(tx, scope, settings);
  return hash([bindingKey(settings), connector.version]);
}

export async function matomoSyncStatus(tx: DbTx, scope: Scope) {
  authorize(scope, PROJECT_READ);
  const row = await matomoSchedule(tx, scope);
  if (!row) return { configured: false, run: null, lastSuccessfulSyncAt: null };
  const settings = matomoScheduleSettings(row);
  // Status contains no credential or raw provider response. Current access
  // still gates the release of histories for the configured connection.
  const connector = await siteConnector(tx, scope, settings);
  const where = {
    ...tenant(scope),
    AND: [
      { data: { path: ["binding"], equals: bindingKey(settings) } },
      { data: { path: ["connectorVersion"], equals: connector.version } },
    ],
  };
  const [latest, success] = await Promise.all([
    tx.entity.findFirst({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    tx.entity.findFirst({
      where: { ...where, data: { path: ["status"], equals: "succeeded" } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }),
  ]);
  return {
    configured: true,
    run: latest ? publicRun(latest) : null,
    lastSuccessfulSyncAt: success
      ? jobProgress.parse(success.data).finishedAt
      : null,
  };
}

export async function matomoDataCoverage(
  tx: DbTx,
  scope: Scope,
  days: MatomoSyncInput["days"],
) {
  authorize(scope, PROJECT_READ);
  const row = await matomoSchedule(tx, scope);
  if (!row) return null;
  const settings = matomoScheduleSettings(row);
  await siteConnector(tx, scope, settings);
  const window = matomoDateWindow(new Date(), settings.siteTimezone, {
    days,
    mode: "missing",
  });
  const dates = matomoWindowDates(window);
  const visits = (await observedMatomoDays(tx, scope, settings, window)).filter(
    (item) => item.method === "VisitsSummary.get",
  );
  const stream = (segment: string | null) => {
    const rows = visits.filter((row) => row.segment === segment);
    const importedDays = rows.map((row) => row.date).sort();
    const imported = new Set(importedDays);
    return {
      importedDays,
      missingDays: dates.filter((date) => !imported.has(date)),
      dataThrough: importedDays.at(-1) ?? null,
      lastImportedAt:
        rows
          .flatMap(({ fetchedAt }) => (fetchedAt ? [fetchedAt] : []))
          .sort()
          .at(-1) ?? null,
    };
  };
  return {
    siteId: settings.siteId,
    timezone: settings.siteTimezone,
    window,
    expectedDays: days,
    all: stream(null),
    organic: settings.organicSearch ? stream("organic_search") : null,
    organicGoals: await readOrganicGoalRates(
      tx,
      scope,
      settings,
      days,
      matomoDayOffset(window.endDate, 1),
    ),
  };
}

const TERMINAL = new Set([
  "FORBIDDEN",
  "MODULE_DISABLED",
  "MODULE_NOT_AVAILABLE",
  "OWNER_REQUIRED",
  "MATOMO_ACTOR_REQUIRED",
  "MATOMO_SCHEDULE_REQUIRED",
  "MATOMO_CONNECTOR_SCOPE",
  "MATOMO_CONNECTION_REQUIRED",
  "MATOMO_SOURCE_CHANGED",
  "PROJECT_PAUSED",
  "MATOMO_AUTHENTICATION_FAILED",
  "CREDENTIAL_CONFIGURATION_REQUIRED",
  "CONNECTOR_CHANGED",
]);
function errorCode(error: unknown) {
  if (!(error instanceof DomainError)) return "MATOMO_SYNC_FAILED";
  return TERMINAL.has(error.code) || /^MATOMO_[A-Z_]{1,60}$/.test(error.code)
    ? error.code
    : "MATOMO_SYNC_FAILED";
}
async function loadSync(tx: DbTx, scope: Scope, id: string, jobId: string) {
  const row = await entity(tx, scope, KIND, id);
  const run = jobProgress.parse(row.data);
  return run.currentJobId === jobId && ACTIVE.includes(run.status)
    ? { row, run }
    : null;
}

async function executeMatomoSync({ scope: worker, job, jobId }: JobContext) {
  const id = z.uuid().parse(job.resourceId);
  const txFor = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(worker.workspaceId, worker.projectId, fn);
  const claimed = await txFor(async (tx) => {
    const current = await loadSync(tx, worker, id, jobId);
    if (
      !current ||
      (current.run.status === "running" && current.run.attempt >= job.attempts)
    )
      return null;
    await update(tx, worker, current.row, {
      ...current.run,
      attempt: job.attempts,
      status: "running",
    });
    return current.run;
  });
  if (!claimed) return;
  const verify = async (tx: DbTx) => {
    const current = await loadSync(tx, worker, id, jobId);
    if (!current || current.run.attempt !== job.attempts)
      throw new DomainError("MATOMO_STALE_CLAIM", 409);
    const actor = await actorScope(
      worker.workspaceId,
      worker.projectId,
      claimed.ownerId,
    );
    if (!actor || actor.role !== "owner")
      throw new DomainError("MATOMO_ACTOR_REQUIRED", 403);
    const project = await tx.project.findUniqueOrThrow({
      where: { id: worker.projectId },
    });
    if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
    const { row: schedule, settings } = await currentSite(tx, actor);
    const connector = await siteConnector(tx, actor, settings);
    if (
      bindingKey(settings) !== claimed.binding ||
      connector.version !== claimed.connectorVersion
    )
      throw new DomainError("MATOMO_SOURCE_CHANGED", 409);
    return { ...current, actor, schedule, settings };
  };

  const started = performance.now();
  try {
    const { actor, steps, covered } = await txFor(async (tx) => {
      const { settings, run, actor } = await verify(tx);
      const steps = matomoSyncSteps(settings, run.window, run.mode).slice(
        run.processedReports,
        run.processedReports + BATCH_SIZE,
      );
      const covered =
        run.mode === "missing" && steps.length
          ? await coveredMatomoSteps(tx, actor, settings, {
              startDate: steps[0]!.date,
              endDate: steps.at(-1)!.date,
            })
          : new Set<string>();
      return { actor, steps, covered };
    });
    for (const step of steps) {
      // Finish a bounded chunk before the platform's lease expires.
      if (performance.now() - started >= 67_000) break;
      const record = async (
        tx: DbTx,
        result: "imported" | "skipped" | "failed",
        observed = true,
        code?: string,
      ) => {
        const { row, run } = await verify(tx);
        await update(tx, actor, row, {
          ...run,
          processedReports: run.processedReports + 1,
          importedReports: run.importedReports + Number(result === "imported"),
          skippedReports: run.skippedReports + Number(result === "skipped"),
          failedReports: run.failedReports + Number(result === "failed"),
          missingVisitReports: run.missingVisitReports + Number(!observed),
          error: code ?? run.error,
        });
      };
      if (covered.has(matomoStepKey(step))) {
        await txFor((tx) => record(tx, "skipped"));
        continue;
      }
      try {
        await importMatomoReport(actor, step, {
          verify: async (tx) => {
            await verify(tx);
          },
          takeSlot: takeMatomoSlot,
          onImported: (tx, observed) => record(tx, "imported", observed),
        });
      } catch (error) {
        const code = errorCode(error);
        if (TERMINAL.has(code) || code === "MATOMO_STALE_CLAIM") throw error;
        if (
          job.attempts < job.maxAttempts &&
          ![
            "MATOMO_SEARCH_REPORT_UNAVAILABLE",
            "MATOMO_PERMISSION_DENIED",
          ].includes(code)
        )
          throw new DomainError(code, 503);
        await txFor((tx) =>
          record(tx, "failed", step.method !== "VisitsSummary.get", code),
        );
      }
    }
    await txFor(async (tx) => {
      const { row, run, schedule } = await verify(tx);
      if (run.processedReports < run.totalReports) {
        await queueBatch(tx, actor, row, run);
        return;
      }
      const status =
        run.failedReports || run.missingVisitReports ? "partial" : "succeeded";
      await update(tx, actor, row, {
        ...run,
        status,
        error: status === "succeeded" ? null : run.error,
        finishedAt: new Date().toISOString(),
      });
      if (run.initialSchedule)
        await update(tx, actor, schedule, {
          ...data(schedule),
          syncInitializedFor: run.binding,
        });
      await audit(tx, actor, "matomo.sync_finished", id, {
        status,
        mode: run.mode,
        processedReports: run.processedReports,
        failedReports: run.failedReports,
        missingVisitReports: run.missingVisitReports,
      });
    });
  } catch (error) {
    const code = errorCode(error);
    if (code === "MATOMO_STALE_CLAIM") return;
    const retry = !TERMINAL.has(code) && job.attempts < job.maxAttempts;
    await txFor(async (tx) => {
      const current = await loadSync(tx, worker, id, jobId);
      if (!current || current.run.attempt !== job.attempts) return;
      await update(tx, worker, current.row, {
        ...current.run,
        status: retry ? "retry_scheduled" : "failed",
        error: code,
        finishedAt: retry ? null : new Date().toISOString(),
      });
      if (!retry) await exception(tx, worker, code, id);
    });
    if (retry) throw new Error(code);
    return { status: "failed", errorCode: code };
  }
}

async function markStopped(
  tx: DbTx,
  scope: Scope,
  job: JobContext["job"],
  code: string,
  retry = false,
) {
  const row = await entity(tx, scope, KIND, job.resourceId);
  const run = jobProgress.parse(row.data);
  if (!ACTIVE.includes(run.status) || run.currentJobKey !== job.idempotencyKey)
    return;
  await update(tx, scope, row, {
    ...run,
    status: retry ? "retry_scheduled" : "failed",
    error: code,
    finishedAt: retry ? null : new Date().toISOString(),
  });
}

export const matomoSyncJob: JobDef = {
  queueClass: QUEUE,
  concurrency: 2,
  retryJitter: 0.4,
  handler: executeMatomoSync,
  onBlockedByModule: (tx, job, scope) =>
    markStopped(tx, scope, job, "MODULE_DISABLED"),
  onBlockedByPause: (tx, job, scope) =>
    markStopped(tx, scope, job, "PROJECT_PAUSED"),
  onLeaseExpired: (tx, scope, job) =>
    markStopped(
      tx,
      scope,
      job,
      "MATOMO_LEASE_EXPIRED",
      job.attempts < job.maxAttempts,
    ),
};
