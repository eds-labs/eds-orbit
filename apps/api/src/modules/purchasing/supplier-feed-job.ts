import { z } from "zod";
import { type DbTx, scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { prepareSupplierImportBatch } from "../../../../../packages/schemas/src/supplier-import-batches.ts";
import {
  supplierFeedKind,
  type SupplierFeedFormat,
  supplierStockFeedConfig,
} from "../../../../../packages/schemas/src/supplier-feed-profiles.ts";
import { recordSupplierStockInput } from "../../../../../packages/schemas/src/supplier-stock.ts";
import { readMemberFile } from "../../platform/files/routes.ts";
import type {
  JobDef,
  SchedulerContribution,
} from "../../platform/jobs/types.ts";
import { DomainError } from "../../shared.ts";
import {
  assertSupplierFeedAvailable,
  assertSupplierFeedNotPaused,
  enqueueSupplierFeed,
  parseSupplierFeedConfig,
  supplierFeedActor,
  supplierFeedFile,
  supplierFeedScope,
  supplierFeedsAvailable,
  SUPPLIER_FEED_TOPIC,
} from "./supplier-feed-profiles.ts";
import { readSupplierFeedFixture } from "./supplier-feed-transports.ts";
import {
  stageSupplierImportBatch,
  supplierImportProvenance,
} from "./supplier-import-batches.ts";
import {
  assertActiveImportSupplier,
  matchSupplierImport,
  readSupplierDocument,
  supplierImportColumn,
} from "./supplier-import-preview.ts";
import { recordSupplierStock } from "./supplier-stock.ts";

const SWEEP_LIMIT = 25;
const MINUTE_MS = 60_000;
const queuedSupplierFeed = z.object({
  topic: z.literal(SUPPLIER_FEED_TOPIC),
  resourceId: z.uuid(),
  actorId: z.string().min(1).max(128),
  profileVersion: z.string().regex(/^[1-9]\d{0,9}$/),
  trigger: z.enum(["manual", "scheduled"]),
  scheduledAt: z.iso.datetime(),
});

type QueuedSupplierFeed = z.output<typeof queuedSupplierFeed>;

async function resolveFeed(tx: DbTx, scope: Scope, job: QueuedSupplierFeed) {
  assertSupplierFeedAvailable();
  await assertSupplierFeedNotPaused(tx, scope);
  const actor = await supplierFeedActor(tx, { ...scope, userId: job.actorId });
  const profile = await tx.purchasingSupplierFeedProfile.findFirst({
    where: { ...supplierFeedScope(scope), id: job.resourceId },
  });
  if (
    !profile ||
    String(profile.version) !== job.profileVersion ||
    (job.trigger === "scheduled" &&
      (!profile.enabled || profile.configuredBy !== job.actorId))
  )
    throw new DomainError("SUPPLIER_FEED_PROFILE_STALE", 409);
  await assertActiveImportSupplier(tx, actor, profile.supplierId);
  const kind = supplierFeedKind.safeParse(profile.kind);
  if (!kind.success) throw new DomainError("SUPPLIER_FEED_CONFIG_INVALID", 422);
  const config = parseSupplierFeedConfig(kind.data, profile.config);
  const file = await supplierFeedFile(tx, actor, profile.fileId, config);
  return { actor, profile, file, config };
}

function documentInput(
  format: SupplierFeedFormat,
  base64: string,
  delimiter: "," | ";" | "\t",
) {
  return format === "xml" ? { xml: base64 } : { base64, delimiter };
}

async function ingestStockFixture(
  tx: DbTx,
  actor: Scope,
  supplierId: string,
  config: z.output<typeof supplierStockFeedConfig>,
  base64: string,
  requestId: string,
) {
  const document = {
    ...documentInput(config.format ?? "csv", base64, config.delimiter),
    columns: config.columns,
  };
  const table = readSupplierDocument(document);
  const quantityColumn = supplierImportColumn(
    document,
    table.columns,
    config.columns.quantity,
  );
  const unitColumn = supplierImportColumn(
    document,
    table.columns,
    config.columns.unitCode,
  );
  const match = await matchSupplierImport(
    tx,
    actor,
    supplierId,
    document,
    table,
  );
  const rows = match.rows.map((row) => {
    if (row.status !== "matched")
      throw new DomainError("SUPPLIER_FEED_ROWS_INVALID", 422);
    const cells = table.data[row.row - 2];
    return {
      sourceId: row.sourceId,
      quantity: cells?.[quantityColumn]?.trim().replace(",", "."),
      unitCode: cells?.[unitColumn]?.trim(),
    };
  });
  const input = recordSupplierStockInput.safeParse({
    requestId,
    observedAt: config.observedAt,
    rows,
  });
  if (!input.success) throw new DomainError("SUPPLIER_FEED_ROWS_INVALID", 422);
  await recordSupplierStock(tx, actor, supplierId, input.data);
}

export const supplierFeedJob: JobDef = {
  queueClass: SUPPLIER_FEED_TOPIC,
  retryDelayMs: 2000,
  reportRetryExceptions: false,
  async handler({ scope, job, jobId, executionMode }) {
    if (executionMode !== "test" || !supplierFeedsAvailable())
      return {
        status: "blocked_dependency",
        errorCode: "SUPPLIER_FEED_UNAVAILABLE",
      };
    const envelope = queuedSupplierFeed.safeParse(job);
    if (!envelope.success)
      return {
        status: "blocked_dependency",
        errorCode: "SUPPLIER_FEED_JOB_INVALID",
      };
    try {
      const expected = await scoped(scope.workspaceId, scope.projectId, (tx) =>
        resolveFeed(tx, scope, envelope.data),
      );
      // readMemberFile takes its own scoped transaction. Fetch outside the
      // project lock, then verify the exact profile and the file again before ingesting.
      const content = await readMemberFile(expected.actor, expected.file.id);
      if (
        content.moduleId !== "purchasing" ||
        content.file.sha256 !== expected.file.sha256
      )
        throw new DomainError("SUPPLIER_FEED_FILE_INVALID", 409);
      const base64 = expected.config.transport
        ? await readSupplierFeedFixture(
            content.bytes,
            expected.config.transport,
            expected.config.format ?? "csv",
          )
        : Buffer.from(content.bytes).toString("base64");
      await scoped(scope.workspaceId, scope.projectId, async (tx) => {
        const { actor, profile, file, config } = await resolveFeed(
          tx,
          scope,
          envelope.data,
        );
        if (
          file.id !== expected.file.id ||
          file.sha256 !== expected.file.sha256
        )
          throw new DomainError("SUPPLIER_FEED_PROFILE_STALE", 409);
        if ("observedAt" in config)
          return ingestStockFixture(
            tx,
            actor,
            profile.supplierId,
            config,
            base64,
            jobId,
          );
        const input = prepareSupplierImportBatch.safeParse({
          ...documentInput(config.format ?? "csv", base64, config.delimiter),
          columns: config.columns,
          requestId: jobId,
        });
        if (!input.success)
          throw new DomainError("SUPPLIER_FEED_CONFIG_INVALID", 422);
        // Different envelopes can deliver the same document while its
        // proposal is still waiting for a Purchasing owner.
        const { fileHash, mapping } = supplierImportProvenance(input.data);
        const existing = await tx.purchasingImportBatch.findFirst({
          where: {
            ...supplierFeedScope(scope),
            supplierId: profile.supplierId,
            fileHash,
            mapping: { equals: mapping },
          },
          select: { id: true },
        });
        if (!existing)
          await stageSupplierImportBatch(
            tx,
            actor,
            profile.supplierId,
            input.data,
          );
      });
    } catch (error) {
      if (error instanceof DomainError) {
        if (error.code === "SUPPLIER_IMPORT_NO_CHANGES") return;
        if (error.code === "SUPPLIER_FEED_FETCH_TIMEOUT")
          throw new Error(error.code);
        if (
          error.code !== "FILE_CONTENT_MISSING" &&
          (error.status < 500 || error.code === "FILE_INTEGRITY")
        )
          return { status: "blocked_dependency", errorCode: error.code };
      }
      // Never pass storage/driver diagnostics or supplier bytes to the worker log.
      throw new Error("SUPPLIER_FEED_FETCH_TEMPORARY");
    }
  },
};

export const supplierFeedScheduler: SchedulerContribution = {
  async sweep(tx, scope, at) {
    if (!supplierFeedsAvailable()) return { queued: 0 };
    const where = supplierFeedScope(scope);
    const due = await tx.purchasingSupplierFeedProfile.findMany({
      where: { ...where, enabled: true, nextFetchAt: { lte: at } },
      take: SWEEP_LIMIT,
      orderBy: [{ nextFetchAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        version: true,
        intervalMinutes: true,
        configuredBy: true,
        nextFetchAt: true,
      },
    });
    let queued = 0;
    for (const profile of due) {
      if (!profile.nextFetchAt) continue;
      const interval = profile.intervalMinutes * MINUTE_MS;
      const first = profile.nextFetchAt.getTime();
      // One current slot after downtime, not a series of stale catch-up runs.
      const slot = new Date(
        first + Math.floor((at.getTime() - first) / interval) * interval,
      );
      const key = `purchasing-supplier-feed:scheduled:${profile.id}:${profile.version}:${slot.toISOString()}`;
      await enqueueSupplierFeed(
        tx,
        { ...scope, userId: profile.configuredBy },
        profile,
        key,
        "scheduled",
        slot,
      );
      await tx.purchasingSupplierFeedProfile.updateMany({
        where: { ...where, id: profile.id, version: profile.version },
        data: { nextFetchAt: new Date(slot.getTime() + interval) },
      });
      queued++;
    }
    return { queued };
  },
  async nextDueAt(tx, scope) {
    if (!supplierFeedsAvailable()) return null;
    const profile = await tx.purchasingSupplierFeedProfile.findFirst({
      where: {
        ...supplierFeedScope(scope),
        enabled: true,
        nextFetchAt: { not: null },
      },
      orderBy: { nextFetchAt: "asc" },
      select: { nextFetchAt: true },
    });
    return profile?.nextFetchAt ?? null;
  },
};
