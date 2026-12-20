import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import {
  datasetSchema,
  delimiterSchema,
  mapRecords,
  mappingSchema,
  parseCsv,
  sourceSystemSchema,
} from "./csv.ts";
import type {
  Dataset,
  Field,
  PreparedRow,
  TransferAdapter,
  TransferRow,
} from "./types.ts";

export const optionsSchema = z
  .object({
    dataset: datasetSchema,
    delimiter: delimiterSchema.optional(),
    mapping: mappingSchema,
    clearEmpty: z.boolean().default(false),
    sourceSystem: sourceSystemSchema,
    spreadsheetEscaped: z.boolean().default(false),
  })
  .strict();
export type Options = z.infer<typeof optionsSchema>;

export function fieldsFor(adapter: TransferAdapter): readonly Field[] {
  return adapter.identityField
    ? [
        ...adapter.fields,
        { key: "sourceId", label: "External record ID", identity: true },
      ]
    : adapter.fields;
}
export function normalizeOptions(options: Options, adapter: TransferAdapter) {
  const keys = new Set(fieldsFor(adapter).map(({ key }) => key));
  for (const key of Object.keys(options.mapping)) {
    if (!keys.has(key)) throw new DomainError("ERP_CSV_INVALID_MAPPING", 422);
  }
  if (
    Boolean(options.sourceSystem) !== Object.hasOwn(options.mapping, "sourceId")
  )
    throw new DomainError("ERP_CSV_SOURCE_ID_MAPPING_REQUIRED", 422);
  // A new database row is created rather than guessed from descriptive names.
  return options;
}

type Status = "new" | "update" | "unchanged" | "book" | "error";
type Issue = { field?: string; message: string; severity: "error" | "warning" };
type Change = { field: string; before: string | null; after: string | null };
export type PreviewRow = {
  line: number;
  key: string;
  status: Status;
  changes: Change[];
  issues: Issue[];
};
type Entry = {
  row: PreviewRow;
  prepared?: PreparedRow;
  newSourceId?: string;
  domainChange?: boolean;
};

export const digest = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
export const countsOf = (entries: readonly Entry[]) => {
  const counts = { new: 0, update: 0, unchanged: 0, book: 0, error: 0 };
  for (const { row } of entries) counts[row.status]++;
  return counts;
};
function differences(before: TransferRow | null, after: TransferRow): Change[] {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])]
    .sort()
    .flatMap((field) => {
      const old = before?.[field] ?? null;
      const value = after[field] ?? null;
      return old === value ? [] : [{ field, before: old, after: value }];
    });
}
function issuesFor(error: unknown): Issue[] {
  if (error instanceof z.ZodError)
    return error.issues.map(({ path, code }) => ({
      ...(path.length ? { field: path.join(".") } : {}),
      severity: "error",
      message: code,
    }));
  if (error instanceof DomainError && error.status < 500)
    return [{ message: error.code, severity: "error" }];
  throw error;
}
function identityWhere(
  projectId: string,
  dataset: Dataset,
  sourceSystem: string,
  sourceId: string,
) {
  return { projectId, dataset, sourceSystem, sourceId };
}

export async function planTransfer(
  tx: DbTx,
  scope: Scope,
  adapter: TransferAdapter,
  options: Options,
  csv: string,
) {
  normalizeOptions(options, adapter);
  const parsed = parseCsv(csv, options.delimiter);
  const rows = mapRecords(
    parsed,
    fieldsFor(adapter),
    options.mapping,
    options.clearEmpty,
    options.spreadsheetEscaped,
  );
  if (!rows.length) throw new DomainError("ERP_CSV_NO_DATA", 422);
  const entries: Entry[] = [];
  const sourceIds = new Set<string>();
  const targets = new Map<string, Entry>();
  for (const { row: data, line } of rows) {
    try {
      const { sourceId, ...values } = data;
      if (options.sourceSystem && (!sourceId?.trim() || sourceId.length > 200))
        throw new DomainError("ERP_CSV_SOURCE_ID_REQUIRED", 422);
      const sourceKey = sourceId?.trim();
      if (sourceKey && sourceIds.has(sourceKey))
        throw new DomainError("ERP_CSV_DUPLICATE_SOURCE_ID", 422);
      if (sourceKey) sourceIds.add(sourceKey);
      const match =
        sourceKey && options.sourceSystem
          ? await tx.erpTransferIdentity.findUnique({
              where: {
                projectId_dataset_sourceSystem_sourceId: identityWhere(
                  scope.projectId,
                  options.dataset,
                  options.sourceSystem,
                  sourceKey,
                ),
              },
            })
          : undefined;
      const prepared = await adapter.prepare(
        tx,
        scope,
        values,
        match?.recordId,
      );
      if (match && prepared.recordId !== match.recordId)
        throw new DomainError("ERP_CSV_SOURCE_ID_CONFLICT", 409);
      const changes = differences(prepared.before, prepared.after);
      const newSourceId = sourceKey && !match ? sourceKey : undefined;
      const domainChange = changes.length > 0;
      if (newSourceId)
        changes.push({ field: "sourceId", before: null, after: newSourceId });
      const status = !changes.length
        ? "unchanged"
        : (prepared.kind ?? (prepared.before ? "update" : "new"));
      const entry: Entry = {
        row: {
          key: prepared.key,
          line,
          status,
          changes,
          issues: prepared.warning
            ? [{ message: prepared.warning, severity: "warning" }]
            : [],
        },
        prepared,
        newSourceId,
        domainChange,
      };
      const target = prepared.recordId ?? prepared.key;
      const other = targets.get(target);
      if (other) {
        const issue: Issue = {
          message: "ERP_CSV_DUPLICATE_TARGET",
          severity: "error",
        };
        if (other.row.status !== "error") {
          other.row.status = "error";
          other.row.issues.push(issue);
        }
        entry.row.status = "error";
        entry.row.issues.push(issue);
      } else {
        targets.set(target, entry);
      }
      entries.push(entry);
    } catch (error) {
      entries.push({
        row: {
          line,
          key: "",
          status: "error",
          changes: [],
          issues: issuesFor(error),
        },
      });
    }
  }
  if (adapter.validateBatch) {
    const eligible = entries.filter(
      ({ row, prepared }) => row.status !== "error" && prepared,
    );
    const errors = await adapter.validateBatch(
      tx,
      scope,
      eligible.map(({ prepared }) => prepared!),
    );
    for (const { row, prepared } of eligible) {
      const message = errors.get(prepared!.key);
      if (!message) continue;
      row.status = "error";
      row.issues.push({ message, severity: "error" });
    }
  }
  const counts = countsOf(entries);
  const fingerprint = digest(
    JSON.stringify(
      entries.map(({ row, prepared, newSourceId }) => [
        row,
        prepared?.recordId,
        prepared?.revision,
        newSourceId,
      ]),
    ),
  );
  return { entries, counts, fingerprint, delimiter: parsed.delimiter };
}

export type TransferPlan = Awaited<ReturnType<typeof planTransfer>>;

export async function applyTransfer(
  tx: DbTx,
  scope: Scope,
  adapter: TransferAdapter,
  options: Options,
  runId: string,
  plan: TransferPlan,
) {
  if (plan.counts.error) throw new DomainError("ERP_CSV_PREVIEW_CHANGED", 409);
  const writes = plan.entries.filter(({ domainChange }) => domainChange);
  if (adapter.applyBatch && writes.length)
    await adapter.applyBatch(
      tx,
      scope,
      writes.map(({ prepared }) => prepared!),
      runId,
    );
  for (const entry of plan.entries) {
    const { prepared, row, newSourceId, domainChange } = entry;
    if (!prepared) throw new DomainError("ERP_CSV_PREVIEW_CHANGED", 409);
    // Keep the native idempotency key distinct for each row in the same run.
    const appliedId =
      !adapter.applyBatch && domainChange
        ? await prepared.apply(`${runId}:${row.line}`)
        : undefined;
    if (newSourceId && options.sourceSystem) {
      const recordId = appliedId ?? prepared.recordId;
      if (!recordId)
        throw new DomainError("ERP_CSV_SOURCE_ID_UNAVAILABLE", 409);
      await tx.erpTransferIdentity.create({
        data: {
          ...identityWhere(
            scope.projectId,
            options.dataset,
            options.sourceSystem,
            newSourceId,
          ),
          workspaceId: scope.workspaceId,
          recordId,
        },
      });
    }
  }
  return {
    counts: plan.counts,
    applied: plan.entries.length - plan.counts.unchanged,
  };
}
