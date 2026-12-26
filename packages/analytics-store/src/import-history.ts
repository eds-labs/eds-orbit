import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { AnalyticsScope } from "./index.ts";
import {
  importSpecSchema,
  importBatchSchema,
  importedHistoryInputSchema,
  type ImportSpec,
  type ImportBatchResult,
  type ImportStatus,
  type ImportBatchInput,
  type ImportedHistoryInput,
  type ImportedHistoryResult,
  type ImportedHistoryRow,
} from "./import-contract.ts";
type Scoped = <T>(
  scope: AnalyticsScope,
  fn: (c: PoolClient) => Promise<T>,
) => Promise<T>;
const values = (s: AnalyticsScope) => [s.workspaceId, s.projectId, s.siteId];
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => JSON.stringify(k) + ":" + canonical(x))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
const hash = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex");
function status(r: Record<string, any>): ImportStatus {
  return {
    id: r.import_id,
    spec: r.spec,
    checkpoint: r.checkpoint,
    cursor: r.cursor,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    source: "matomo-import",
  };
}
async function lockSite(c: PoolClient, version: number) {
  if (
    !(await c.query("SELECT analytics.lock_import_site($1) ok", [version]))
      .rows[0].ok
  )
    throw new Error("ANALYTICS_IMPORT_TARGET_CHANGED");
}
export function analyticsImports(scoped: Scoped, readScoped: Scoped) {
  async function readImportStatus(scope: AnalyticsScope, id: string) {
    z.uuid().parse(id);
    return readScoped(scope, async (c) => {
      const r = (
        await c.query(
          "SELECT * FROM analytics.historical_imports WHERE import_id=$1",
          [id],
        )
      ).rows[0];
      return r ? status(r) : null;
    });
  }
  async function readHistory(
    scope: AnalyticsScope,
    raw: ImportedHistoryInput,
  ): Promise<ImportedHistoryResult> {
    const input = importedHistoryInputSchema.parse(raw);
    return readScoped(scope, async (c) => {
      const params: unknown[] = [
        input.connectionId,
        input.externalSiteId,
        input.startDate,
        input.endDate,
      ];
      let where =
        "connection_id=$1 AND external_site_id=$2 AND source_date>=$3 AND source_date<=$4 AND NOT deleted";
      for (const [key, column] of [
        ["report", "report"],
        ["reportMethod", "report_method"],
        ["metricDefinition", "metric_definition"],
        ["timezone", "timezone"],
        ["segment", "segment"],
      ] as const) {
        if (input[key] !== undefined) {
          params.push(input[key]);
          where += ` AND ${column}=$${params.length}`;
        }
      }
      const summary = (
        await c.query(
          `SELECT count(*) n,max(source_received_at) through,max((payload->>'sourceUpdatedAt')::timestamptz) source_through,count(DISTINCT timezone) timezones,count(DISTINCT metric_definition) definitions,count(*) FILTER(WHERE NOT (payload->>'complete')::boolean) incomplete,count(*) FILTER(WHERE jsonb_array_length(payload->'limitations')>0) limited FROM analytics.historical_rows WHERE ${where}`,
          params,
        )
      ).rows[0];
      const days = (
        await c.query(
          `SELECT DISTINCT to_char(source_date,'YYYY-MM-DD') AS day_label FROM analytics.historical_rows WHERE ${where}`,
          params,
        )
      ).rows.map((r) => r.day_label);
      const rows = (
        await c.query(
          `SELECT * FROM analytics.historical_rows WHERE ${where} ORDER BY source_date,report,source_key LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, input.limit, input.offset],
        )
      ).rows.map(
        (r) =>
          ({
            ...r.payload,
            source: "matomo-import",
            correctionVersion: r.correction_version,
            contentHash: r.content_hash,
            importId: r.import_id,
            importedAt: new Date(r.imported_at).toISOString(),
          }) as ImportedHistoryRow,
      );
      const missingDays: string[] = [];
      for (
        let time = Date.parse(input.startDate);
        time <= Date.parse(input.endDate);
        time += 86400000
      ) {
        const day = new Date(time).toISOString().slice(0, 10);
        if (!days.includes(day)) missingDays.push(day);
      }
      const reasons = [
        "IMPORTED_AGGREGATES_NOT_NATIVE_EVENTS",
        "SOURCE_DEFINITIONS_PRESERVED",
        "DAILY_UNIQUES_NOT_ADDITIVE",
      ];
      if (!Number(summary.n)) reasons.push("NO_IMPORTED_OBSERVATIONS");
      if (missingDays.length) reasons.push("IMPORT_DAYS_MISSING");
      if (Number(summary.limited)) reasons.push("SOURCE_LIMITATIONS_PRESENT");
      if (Number(summary.incomplete)) reasons.push("SOURCE_COVERAGE_PARTIAL");
      if (Number(summary.timezones) > 1) reasons.push("MIXED_SOURCE_TIMEZONES");
      if (Number(summary.definitions) > 1)
        reasons.push("MIXED_SOURCE_DEFINITIONS");
      return {
        source: "matomo-import",
        metricDefinition: "matomo-import-history-v1",
        rows,
        totalRows: Number(summary.n),
        dataThrough: summary.through
          ? new Date(summary.through).toISOString()
          : null,
        sourceDataThrough: summary.source_through
          ? new Date(summary.source_through).toISOString()
          : null,
        quality: {
          status: !Number(summary.n)
            ? "empty"
            : missingDays.length ||
                Number(summary.incomplete) ||
                Number(summary.timezones) > 1 ||
                Number(summary.definitions) > 1
              ? "partial"
              : "observed",
          reasons,
          missingDays,
        },
        period: { startDate: input.startDate, endDate: input.endDate },
      };
    });
  }
  return {
    readImportStatus,
    readHistory,
    readImportedHistory: readHistory,
    async listImports(scope: AnalyticsScope, limit = 100, offset = 0) {
      const input = z
        .object({
          limit: z.number().int().min(1).max(200),
          offset: z.number().int().min(0).max(100000),
        })
        .parse({ limit, offset });
      return readScoped(scope, async (c) =>
        (
          await c.query(
            "SELECT * FROM analytics.historical_imports ORDER BY created_at DESC,import_id LIMIT $1 OFFSET $2",
            [input.limit, input.offset],
          )
        ).rows.map(status),
      );
    },
    async createImport(scope: AnalyticsScope, raw: ImportSpec) {
      const spec = importSpecSchema.parse(raw);
      return scoped(scope, async (c) => {
        await lockSite(c, spec.targetConfigVersion);
        for (const mapping of spec.goalMappings) {
          if (
            !(
              await c.query(
                "SELECT 1 FROM analytics.goal_definitions WHERE goal_id=$1 AND revision=$2",
                [mapping.nativeGoalId, mapping.nativeGoalRevision],
              )
            ).rowCount
          )
            throw new Error("ANALYTICS_IMPORT_GOAL_UNMAPPED");
        }
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          values(scope).join(":") + ":import:" + spec.id,
        ]);
        const existing = (
          await c.query(
            "SELECT * FROM analytics.historical_imports WHERE import_id=$1",
            [spec.id],
          )
        ).rows[0];
        if (existing) {
          if (existing.spec_hash !== hash(spec))
            throw new Error("ANALYTICS_IMPORT_SPEC_CONFLICT");
          return status(existing);
        }
        const r = (
          await c.query(
            "INSERT INTO analytics.historical_imports(workspace_id,project_id,site_id,import_id,spec,spec_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
            [...values(scope), spec.id, spec, hash(spec)],
          )
        ).rows[0];
        return status(r);
      });
    },
    async applyImportBatch(
      scope: AnalyticsScope,
      raw: ImportBatchInput,
    ): Promise<ImportBatchResult> {
      const batch = importBatchSchema.parse(raw);
      return scoped(scope, async (c) => {
        const run = (
          await c.query(
            "SELECT * FROM analytics.historical_imports WHERE import_id=$1 FOR UPDATE",
            [batch.importId],
          )
        ).rows[0];
        if (!run) throw new Error("ANALYTICS_IMPORT_NOT_FOUND");
        const spec = importSpecSchema.parse(run.spec);
        await lockSite(c, spec.targetConfigVersion);
        const batchHash = hash({ ...batch, dryRun: false });
        const replay = (
          await c.query(
            "SELECT * FROM analytics.historical_batches WHERE import_id=$1 AND batch_id=$2",
            [batch.importId, batch.batchId],
          )
        ).rows[0];
        if (replay) {
          if (replay.content_hash !== batchHash)
            throw new Error("ANALYTICS_IMPORT_BATCH_CONFLICT");
          return { ...replay.result, replayed: true, dryRun: batch.dryRun };
        }
        if (run.checkpoint !== batch.expectedCheckpoint)
          throw new Error("ANALYTICS_IMPORT_CHECKPOINT_CONFLICT");
        if (run.status === "complete")
          throw new Error("ANALYTICS_IMPORT_COMPLETE");
        if (
          batch.cursor.date < spec.startDate ||
          batch.cursor.date > spec.endDate ||
          !spec.reports.includes(batch.cursor.report)
        )
          throw new Error("ANALYTICS_IMPORT_CURSOR_INVALID");
        let applied = 0,
          unchanged = 0,
          stale = 0;
        const keys = new Set<string>();
        const identity = (row: (typeof batch.rows)[number]) =>
          hash([
            spec.connectionId,
            spec.externalSiteId,
            spec.metricDefinition,
            spec.timezone,
            row.report,
            row.reportMethod,
            row.date,
            row.segment,
            row.rowKey,
            row.externalGoalId ?? null,
          ]);
        // All concurrent imports acquire shared source-row locks in the same order.
        for (const row of [...batch.rows].sort((a, b) =>
          identity(a).localeCompare(identity(b)),
        )) {
          if (
            row.date < spec.startDate ||
            row.date > spec.endDate ||
            !spec.reports.includes(row.report)
          )
            throw new Error("ANALYTICS_IMPORT_ROW_OUTSIDE_SPEC");
          const goalMapping =
            spec.goalMappings.find(
              (g) => g.externalGoalId === row.externalGoalId,
            ) ?? null;
          if (row.externalGoalId && !goalMapping)
            throw new Error("ANALYTICS_IMPORT_GOAL_UNMAPPED");
          const key = identity(row);
          if (keys.has(key))
            throw new Error("ANALYTICS_IMPORT_DUPLICATE_SOURCE_ROW");
          keys.add(key);
          const revision = row.correctionVersion ?? batch.correctionVersion;
          const { correctionVersion: _revision, ...data } = row;
          const payload = {
            ...data,
            source: "matomo-import",
            connectionId: spec.connectionId,
            externalSiteId: spec.externalSiteId,
            metricDefinition: spec.metricDefinition,
            timezone: spec.timezone,
            goalMapping,
          };
          const contentHash = hash(payload);
          await c.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [values(scope).join(":") + ":source:" + key],
          );
          const old = (
            await c.query(
              "SELECT correction_version,content_hash FROM analytics.historical_rows WHERE source_key=$1",
              [key],
            )
          ).rows[0];
          if (old && old.correction_version > revision) {
            stale++;
            continue;
          }
          if (old && old.correction_version === revision) {
            if (old.content_hash !== contentHash)
              throw new Error("ANALYTICS_IMPORT_REVISION_CONFLICT");
            unchanged++;
            continue;
          }
          applied++;
          if (batch.dryRun) continue;
          await c.query(
            "INSERT INTO analytics.historical_row_versions(workspace_id,project_id,site_id,source_key,correction_version,content_hash,payload,import_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
            [...values(scope), key, revision, contentHash, payload, spec.id],
          );
          await c.query(
            `INSERT INTO analytics.historical_rows(workspace_id,project_id,site_id,source_key,connection_id,external_site_id,source_date,report,report_method,timezone,metric_definition,segment,correction_version,content_hash,payload,import_id,source_received_at,deleted) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) ON CONFLICT(workspace_id,project_id,site_id,source_key) DO UPDATE SET correction_version=excluded.correction_version,content_hash=excluded.content_hash,payload=excluded.payload,import_id=excluded.import_id,source_received_at=excluded.source_received_at,deleted=excluded.deleted,imported_at=now()`,
            [
              ...values(scope),
              key,
              spec.connectionId,
              spec.externalSiteId,
              row.date,
              row.report,
              row.reportMethod,
              spec.timezone,
              spec.metricDefinition,
              row.segment,
              revision,
              contentHash,
              payload,
              spec.id,
              row.sourceReceivedAt,
              row.deleted,
            ],
          );
        }
        const result: ImportBatchResult = {
          applied,
          unchanged,
          stale,
          checkpoint: batch.dryRun ? run.checkpoint : run.checkpoint + 1,
          status: batch.complete ? "complete" : "running",
          replayed: false,
          dryRun: batch.dryRun,
        };
        if (!batch.dryRun) {
          await c.query(
            "INSERT INTO analytics.historical_batches(workspace_id,project_id,site_id,import_id,batch_id,content_hash,result) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [...values(scope), spec.id, batch.batchId, batchHash, result],
          );
          await c.query(
            "UPDATE analytics.historical_imports SET checkpoint=checkpoint+1,cursor=$2,status=$3,updated_at=now() WHERE import_id=$1",
            [spec.id, batch.cursor, result.status],
          );
        }
        return result;
      });
    },
  };
}
