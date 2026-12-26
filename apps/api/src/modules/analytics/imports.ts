import { randomUUID } from "node:crypto";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  importSpecSchema,
  importBatchSchema,
  type ImportSpec,
} from "../../../../../packages/analytics-store/src/import-contract.ts";
import { conversionConfigSchema } from "../../../../../packages/analytics-store/src/conversion-contract.ts";
import { registeredAnalyticsHistorySource } from "../../platform/modules/contributions.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import {
  audit,
  create,
  data,
  entity,
  hash,
  update,
  DomainError,
} from "../../shared.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import { SITE_KIND } from "./service.ts";
import { siteInput } from "./contract.ts";
import { analyticsImportStore, analyticsReportStore } from "./store.ts";
import {
  analyticsImportInput,
  analyticsImportCreate,
  analyticsImportRetry,
  analyticsHistoryQuery,
  type AnalyticsImportInput,
} from "./import-contract.ts";
export const IMPORT_KIND = "analytics_imports";
export const IMPORT_QUEUE = "analytics_history_import";
const PAGE_SIZE = 200;
const source = () => {
  const adapter = registeredAnalyticsHistorySource("matomo");
  if (!adapter)
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_UNAVAILABLE", 503);
  return adapter;
};
async function target(tx: DbTx, scope: Scope, siteId: string, manage = false) {
  await requireAnalyticsAccess(
    tx,
    scope,
    manage ? ANALYTICS_MANAGE : ANALYTICS_READ,
  );
  const current = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!current) throw new DomainError("ANALYTICS_IMPORT_ACTOR_REVOKED", 403);
  await requireAnalyticsAccess(
    tx,
    current,
    manage ? ANALYTICS_MANAGE : ANALYTICS_READ,
  );
  const row = await entity(tx, current, SITE_KIND, siteId),
    state = data(row);
  const config = siteInput.parse(state.config);
  if (manage && config.trafficClass === "test")
    throw new DomainError("ANALYTICS_TEST_SITE_REPORT_ONLY", 409);
  return {
    id: row.id,
    ...config,
    configVersion: state.configVersion as number,
    goals: conversionConfigSchema.parse(state.conversionConfig ?? {}).goals,
  };
}
function sourceBinding(input: AnalyticsImportInput) {
  return { connectionId: input.connectionId, siteId: input.matomoSiteId };
}
function inputFromSpec(spec: ImportSpec): AnalyticsImportInput {
  return {
    connectionId: spec.connectionId,
    matomoSiteId: spec.externalSiteId,
    timezone: spec.timezone,
    startDate: spec.startDate,
    endDate: spec.endDate,
    reports: spec.reports,
    goalMappings: spec.goalMappings,
  };
}
async function preview(
  tx: DbTx,
  scope: Scope,
  siteId: string,
  input: AnalyticsImportInput,
) {
  const site = await target(tx, scope, siteId, true),
    adapter = source();
  const description = await adapter.describe(tx, scope, sourceBinding(input));
  if (!description.timezones.includes(input.timezone))
    throw new DomainError("ANALYTICS_IMPORT_SOURCE_TIMEZONE_UNAVAILABLE", 409);
  for (const mapping of input.goalMappings) {
    if (
      !description.goals.some(
        (g) => g.externalGoalId === mapping.externalGoalId,
      )
    )
      throw new DomainError("ANALYTICS_IMPORT_SOURCE_GOAL_UNAVAILABLE", 409);
    if (
      !site.goals.some(
        (g) =>
          g.id === mapping.nativeGoalId &&
          g.revision === mapping.nativeGoalRevision &&
          g.kind !== "business",
      )
    )
      throw new DomainError("ANALYTICS_IMPORT_TARGET_GOAL_UNAVAILABLE", 409);
  }
  const page = await adapter.page(tx, scope, sourceBinding(input), {
    ...input,
    limit: PAGE_SIZE,
  });
  const fingerprint = hash([
    site.id,
    site.configVersion,
    input,
    description.version,
    description.goals,
  ]);
  return {
    fingerprint,
    input,
    source: description,
    target: { id: site.id, name: site.name, configVersion: site.configVersion },
    coverage: {
      totalRows: page.totalRows,
      previewRows: page.records.length,
      missingDays: page.missingDays,
    },
    warnings: [
      ...description.warnings,
      "IMPORTED_HISTORY_REMAINS_SEPARATE_FROM_NATIVE_EVENTS",
      ...(page.missingDays.length ? ["SOURCE_DAYS_MISSING"] : []),
    ],
  };
}
export async function previewAnalyticsImport(
  scope: Scope,
  siteId: string,
  raw: unknown,
) {
  const input = analyticsImportInput.parse(raw);
  return scoped(scope.workspaceId, scope.projectId, (tx) =>
    preview(tx, scope, siteId, input),
  );
}
export async function listAnalyticsImportSources(scope: Scope, siteId: string) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await target(tx, scope, siteId, true);
    return { sources: await source().list(tx, scope) };
  });
}
export function publicImport(row: Awaited<ReturnType<typeof entity>>) {
  const d = data(row);
  return {
    id: row.id,
    version: row.version,
    siteId: d.siteId,
    status: d.status,
    spec: importSpecSchema.parse(d.spec),
    progress: {
      checkpoint: d.checkpoint ?? 0,
      processedRows: d.processedRows ?? 0,
      appliedRows: d.appliedRows ?? 0,
      unchangedRows: d.unchangedRows ?? 0,
      staleRows: d.staleRows ?? 0,
      totalRows: d.totalRows ?? 0,
    },
    error: d.error ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    canRetry: d.status === "failed",
  };
}
async function queueImport(
  tx: DbTx,
  scope: Scope,
  row: Awaited<ReturnType<typeof entity>>,
  suffix: string,
) {
  const job = await enqueue(
    tx,
    scope,
    IMPORT_QUEUE,
    row.id,
    `analytics:history:${row.id}:${suffix}`,
  );
  await tx.entity.update({
    where: { id: row.id },
    data: { data: { ...data(row), currentJobId: job.id } },
  });
}
export async function createAnalyticsImport(
  scope: Scope,
  siteId: string,
  raw: unknown,
) {
  const { fingerprint, ...input } = analyticsImportCreate.parse(raw);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const checked = await preview(tx, scope, siteId, input);
    if (checked.fingerprint !== fingerprint)
      throw new DomainError("ANALYTICS_IMPORT_PREVIEW_CHANGED", 409);
    const active = await tx.entity.count({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: IMPORT_KIND,
        AND: [
          { data: { path: ["siteId"], equals: siteId } },
          {
            OR: ["queued", "running", "retry_scheduled"].map((status) => ({
              data: { path: ["status"], equals: status },
            })),
          },
        ],
      },
    });
    if (active) throw new DomainError("ANALYTICS_IMPORT_ALREADY_ACTIVE", 409);
    const spec = importSpecSchema.parse({
      id: randomUUID(),
      connectionId: input.connectionId,
      externalSiteId: input.matomoSiteId,
      metricDefinition: "matomo-import-v1",
      timezone: input.timezone,
      startDate: input.startDate,
      endDate: input.endDate,
      targetConfigVersion: checked.target.configVersion,
      reports: input.reports,
      goalMappings: input.goalMappings,
    });
    const row = await create(tx, scope, IMPORT_KIND, {
      siteId,
      spec,
      sourceVersion: checked.source.version,
      requestedBy: scope.userId,
      status: "queued",
      checkpoint: 0,
      afterId: null,
      totalRows: checked.coverage.totalRows,
      missingDays: checked.coverage.missingDays,
      processedRows: 0,
      appliedRows: 0,
      unchangedRows: 0,
      staleRows: 0,
      incompleteRows: 0,
      error: null,
      pending: null,
    });
    await queueImport(tx, scope, row, "start");
    await audit(tx, scope, "analytics.history_import_requested", row.id, {
      siteId,
    });
    return publicImport(row);
  });
}
async function authorizedRun(
  tx: DbTx,
  scope: Scope,
  siteId: string,
  importId: string,
  manage = false,
) {
  const site = await target(tx, scope, siteId, manage),
    row = await entity(tx, scope, IMPORT_KIND, importId),
    d = data(row);
  if (d.siteId !== siteId)
    throw new DomainError("ANALYTICS_IMPORT_NOT_FOUND", 404);
  const spec = importSpecSchema.parse(d.spec),
    description = await source().describe(tx, scope, {
      connectionId: spec.connectionId,
      siteId: spec.externalSiteId,
    });
  return { row, state: d, site, spec, description };
}
export async function authorizedImportBinding(
  scope: Scope,
  siteId: string,
  importId: string,
) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const r = await authorizedRun(tx, scope, siteId, importId);
    return {
      spec: r.spec,
      revision: r.row.version,
      sourceVersion: r.description.version,
      targetConfigVersion: r.site.configVersion,
      fingerprint: hash([
        r.row.version,
        r.spec,
        r.description.version,
        r.site.configVersion,
      ]),
    };
  });
}
export async function readAnalyticsImport(
  scope: Scope,
  siteId: string,
  importId: string,
) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) =>
    publicImport((await authorizedRun(tx, scope, siteId, importId)).row),
  );
}
export async function listAnalyticsImports(scope: Scope, siteId: string) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await target(tx, scope, siteId);
    const rows = await tx.entity.findMany({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: IMPORT_KIND,
        data: { path: ["siteId"], equals: siteId },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const imports = [];
    for (const row of rows) {
      try {
        await authorizedRun(tx, scope, siteId, row.id);
        imports.push(publicImport(row));
      } catch (e) {
        if (!(e instanceof DomainError) || ![403, 404].includes(e.status))
          throw e;
      }
    }
    let canManage = true;
    try {
      await target(tx, scope, siteId, true);
    } catch {
      canManage = false;
    }
    return { imports, canManage };
  });
}
function assertWriteBinding(r: Awaited<ReturnType<typeof authorizedRun>>) {
  if (
    r.description.version !== r.state.sourceVersion ||
    r.site.configVersion !== r.spec.targetConfigVersion
  )
    throw new DomainError("ANALYTICS_IMPORT_BINDING_CHANGED", 409);
}
export async function retryAnalyticsImport(
  scope: Scope,
  siteId: string,
  importId: string,
  raw: unknown,
) {
  const { version } = analyticsImportRetry.parse(raw);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const r = await authorizedRun(tx, scope, siteId, importId, true);
    assertWriteBinding(r);
    if (r.row.version !== version)
      throw new DomainError("VERSION_CONFLICT", 409);
    if (r.state.status !== "failed")
      throw new DomainError("ANALYTICS_IMPORT_RETRY_NOT_ALLOWED", 409);
    const active = await tx.entity.count({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: IMPORT_KIND,
        id: { not: importId },
        AND: [
          { data: { path: ["siteId"], equals: siteId } },
          {
            OR: ["queued", "running", "retry_scheduled"].map((status) => ({
              data: { path: ["status"], equals: status },
            })),
          },
        ],
      },
    });
    if (active) throw new DomainError("ANALYTICS_IMPORT_ALREADY_ACTIVE", 409);
    const row = await update(tx, scope, r.row, {
      ...r.state,
      status: "queued",
      error: null,
    });
    await queueImport(tx, scope, row, `retry:${row.version}`);
    await audit(tx, scope, "analytics.history_import_retried", row.id);
    return publicImport(row);
  });
}
export async function readAnalyticsHistory(
  scope: Scope,
  siteId: string,
  raw: unknown,
) {
  const { importId, ...query } = analyticsHistoryQuery.parse(raw),
    before = await authorizedImportBinding(scope, siteId, importId),
    store = analyticsReportStore();
  try {
    const result = await store.readHistory(
      { workspaceId: scope.workspaceId, projectId: scope.projectId, siteId },
      {
        ...query,
        connectionId: before.spec.connectionId,
        externalSiteId: before.spec.externalSiteId,
        metricDefinition: before.spec.metricDefinition,
        timezone: before.spec.timezone,
      },
    );
    const after = await authorizedImportBinding(scope, siteId, importId);
    if (before.fingerprint !== after.fingerprint)
      throw new DomainError("ANALYTICS_IMPORT_BINDING_CHANGED", 409);
    return result;
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError("ANALYTICS_HISTORY_UNAVAILABLE", 503);
  } finally {
    await store.close();
  }
}
/** Stage an exact durable batch before crossing database boundaries. Replay never reconstructs changed source payloads. */
async function stage(worker: Scope, runId: string, jobId?: string) {
  const initial = await scoped(worker.workspaceId, worker.projectId, (tx) =>
    entity(tx, worker, IMPORT_KIND, runId),
  );
  const actor = await actorScope(
    worker.workspaceId,
    worker.projectId,
    data(initial).requestedBy,
  );
  if (!actor) throw new DomainError("ANALYTICS_IMPORT_ACTOR_REVOKED", 403);
  return scoped(worker.workspaceId, worker.projectId, async (tx) => {
    const r = await authorizedRun(tx, actor, data(initial).siteId, runId, true);
    assertWriteBinding(r);
    if (jobId && r.state.currentJobId !== jobId) return null;
    if (["completed", "partial", "failed"].includes(r.state.status))
      return null;
    if (r.state.pending)
      return {
        actor,
        siteId: r.site.id,
        spec: r.spec,
        pending: r.state.pending,
      };
    const page = await source().page(
      tx,
      actor,
      { connectionId: r.spec.connectionId, siteId: r.spec.externalSiteId },
      { ...inputFromSpec(r.spec), afterId: r.state.afterId, limit: PAGE_SIZE },
    );
    const last = page.records.at(-1)?.row;
    const batch = importBatchSchema.parse({
      importId: r.spec.id,
      batchId: randomUUID(),
      expectedCheckpoint: r.state.checkpoint ?? 0,
      correctionVersion: 1,
      rows: page.records.map((x) => x.row),
      cursor: {
        date: last?.date ?? r.spec.endDate,
        report: last?.report ?? r.spec.reports[0],
        offset: (r.state.processedRows ?? 0) + page.records.length,
      },
      complete: !page.hasMore,
    });
    const pending = {
      batch,
      afterId: page.afterId,
      totalRows: page.totalRows,
      missingDays: page.missingDays,
    };
    await update(tx, actor, r.row, {
      ...r.state,
      status: "running",
      error: null,
      pending,
    });
    return { actor, siteId: r.site.id, spec: r.spec, pending };
  });
}
export async function executeAnalyticsImport(
  worker: Scope,
  runId: string,
  jobId?: string,
) {
  const staged = await stage(worker, runId, jobId);
  if (!staged) return;
  const { actor, siteId, spec, pending } = staged,
    tenant = {
      workspaceId: worker.workspaceId,
      projectId: worker.projectId,
      siteId,
    },
    store = analyticsImportStore();
  try {
    await scoped(worker.workspaceId, worker.projectId, async (tx) =>
      assertWriteBinding(await authorizedRun(tx, actor, siteId, runId, true)),
    );
    await store.createImport(tenant, spec);
    const applied = await store.applyImportBatch(tenant, pending.batch);
    await scoped(worker.workspaceId, worker.projectId, async (tx) => {
      const r = await authorizedRun(tx, actor, siteId, runId, true);
      assertWriteBinding(r);
      if (
        r.state.pending?.batch.batchId !== pending.batch.batchId ||
        (jobId && r.state.currentJobId !== jobId)
      )
        return;
      const incompleteRows =
        (r.state.incompleteRows ?? 0) +
        pending.batch.rows.filter((x: { complete: boolean }) => !x.complete)
          .length;
      const done = pending.batch.complete;
      const row = await update(tx, actor, r.row, {
        ...r.state,
        status: done
          ? pending.missingDays.length || incompleteRows
            ? "partial"
            : "completed"
          : "queued",
        checkpoint: applied.checkpoint,
        afterId: pending.afterId,
        pending: null,
        totalRows: pending.totalRows,
        missingDays: pending.missingDays,
        incompleteRows,
        processedRows: (r.state.processedRows ?? 0) + pending.batch.rows.length,
        appliedRows: (r.state.appliedRows ?? 0) + applied.applied,
        unchangedRows: (r.state.unchangedRows ?? 0) + applied.unchanged,
        staleRows: (r.state.staleRows ?? 0) + applied.stale,
        error: null,
      });
      if (!done)
        await queueImport(tx, actor, row, `page:${applied.checkpoint}`);
      else
        await audit(tx, actor, "analytics.history_import_completed", runId, {
          siteId,
          checkpoint: applied.checkpoint,
        });
    });
  } finally {
    await store.close();
  }
}
export async function failAnalyticsImport(
  tx: DbTx,
  scope: Scope,
  runId: string,
  code: string,
  retry = false,
  expectedJobId?: string,
) {
  const row = await entity(tx, scope, IMPORT_KIND, runId),
    d = data(row);
  if (
    ["completed", "partial"].includes(d.status) ||
    (expectedJobId && d.currentJobId !== expectedJobId)
  )
    return;
  await update(tx, scope, row, {
    ...d,
    status: retry ? "retry_scheduled" : "failed",
    error: code,
  });
}
