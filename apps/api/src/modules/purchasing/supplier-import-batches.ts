import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createSourcePrice,
  type SourcePrice,
} from "../../../../../packages/schemas/src/purchasing.ts";
import {
  type DecideSupplierImportBatch,
  type PrepareSupplierImportBatch,
  type SupplierImportBatch,
  type SupplierImportBatchPage,
  type SupplierImportBatchRow,
  supplierImportBatch,
  type supplierImportBatchIssue,
  type supplierImportBatchQuery,
} from "../../../../../packages/schemas/src/supplier-import-batches.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { IMPORT_DECIDE, PRICE_WRITE } from "./permissions.ts";
import { flatImportPreviousPrice, priceOptions } from "./prices.ts";
import {
  assertActiveImportSupplier,
  matchSupplierImport,
  readSupplierDocument,
  supplierImportColumn,
} from "./supplier-import-preview.ts";

type RowIssue = {
  row: number;
  issue: z.output<typeof supplierImportBatchIssue>;
};
type BatchQuery = z.output<typeof supplierImportBatchQuery>;
type Summary = SupplierImportBatchPage["items"][number];
type BatchSummaryRecord = Pick<
  Summary,
  | "id"
  | "supplierId"
  | "requestId"
  | "packageHash"
  | "rowCount"
  | "unchangedCount"
> & {
  preparedAt: Date;
};
type DecisionRecord = {
  id: string;
  requestId: string;
  decision: string;
  decidedAt: Date;
};

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

/** Recheck the actor after entering the same project transaction as the import write. */
export async function requireSupplierImportActor(
  tx: DbTx,
  scope: Scope,
  permission: PermissionDef,
) {
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const effective = moduleScope(actor, "purchasing");
  authorize(effective, permission);
  await assertModuleEnabled(tx, effective, "purchasing");
  return effective;
}

function summary(
  batch: BatchSummaryRecord,
  decision?: string,
  applied = false,
): Summary {
  const {
    id,
    supplierId,
    requestId,
    packageHash,
    preparedAt,
    rowCount,
    unchangedCount,
  } = batch;
  const status = applied
    ? "applied"
    : decision === "approve"
      ? "approved"
      : decision === "reject"
        ? "rejected"
        : "prepared";
  return {
    id,
    supplierId,
    requestId,
    packageHash,
    preparedAt: preparedAt.toISOString(),
    rowCount,
    unchangedCount,
    status,
  };
}

function packageDigest(
  batch: {
    id: string;
    supplierId: string;
    fileHash: string;
    mapping: Prisma.JsonValue;
  },
  rows: SupplierImportBatchRow[],
) {
  return hash({
    batchId: batch.id,
    supplierId: batch.supplierId,
    fileHash: batch.fileHash,
    mapping: batch.mapping,
    rows,
  });
}

export async function supplierImportBatchDetail(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  batchId: string,
): Promise<SupplierImportBatch> {
  const where = { ...scopeWhere(scope), supplierId };
  const batch = await tx.purchasingImportBatch.findFirst({
    where: { ...where, id: batchId },
  });
  if (!batch) throw new DomainError("NOT_FOUND", 404);
  const records = await tx.purchasingImportBatchRow.findMany({
    where: { ...where, batchId },
    orderBy: { row: "asc" },
    select: {
      row: true,
      sourceId: true,
      expectedSourceVersion: true,
      article: true,
      previous: true,
      next: true,
    },
  });
  const decision: DecisionRecord | null =
    await tx.purchasingImportDecision.findFirst({
      where: { ...where, batchId },
      select: { id: true, requestId: true, decision: true, decidedAt: true },
    });
  const application = await tx.purchasingImportApplication.findFirst({
    where: { ...where, batchId },
    select: { id: true, requestId: true, appliedAt: true, result: true },
  });
  const detail = supplierImportBatch.safeParse({
    ...summary(batch, decision?.decision, application !== null),
    rows: records,
    application: application && {
      id: application.id,
      requestId: application.requestId,
      appliedAt: application.appliedAt.toISOString(),
      rows: application.result,
    },
    decision: decision && {
      ...decision,
      decidedAt: decision.decidedAt.toISOString(),
    },
  });
  if (
    !detail.success ||
    records.length !== batch.rowCount ||
    packageDigest(batch, detail.data.rows) !== batch.packageHash ||
    (detail.data.application !== null &&
      detail.data.application.rows.length !== batch.rowCount)
  ) {
    throw new DomainError("SUPPLIER_IMPORT_PACKAGE_CHANGED", 409);
  }
  return detail.data;
}

export async function supplierImportBatchByRequest(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  requestId: string,
) {
  const batch = await tx.purchasingImportBatch.findFirst({
    where: { ...scopeWhere(scope), supplierId, requestId },
    select: { id: true },
  });
  if (!batch) throw new DomainError("NOT_FOUND", 404);
  return supplierImportBatchDetail(tx, scope, supplierId, batch.id);
}

export async function listSupplierImportBatches(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { page, pageSize }: BatchQuery,
): Promise<SupplierImportBatchPage> {
  const where = { ...scopeWhere(scope), supplierId };
  if (
    !(await tx.purchasingSupplier.findFirst({
      where: { ...scopeWhere(scope), id: supplierId },
      select: { id: true },
    }))
  ) {
    throw new DomainError("NOT_FOUND", 404);
  }
  const batches = await tx.purchasingImportBatch.findMany({
    where,
    orderBy: [{ preparedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const decisions = await tx.purchasingImportDecision.findMany({
    where: { ...where, batchId: { in: batches.map(({ id }) => id) } },
    select: { batchId: true, decision: true },
  });
  const byBatch = new Map(
    decisions.map(({ batchId, decision }) => [batchId, decision]),
  );
  const applications = await tx.purchasingImportApplication.findMany({
    where: { ...where, batchId: { in: batches.map(({ id }) => id) } },
    select: { batchId: true },
  });
  const applied = new Set(applications.map(({ batchId }) => batchId));
  return {
    items: batches.map((batch) =>
      summary(batch, byBatch.get(batch.id), applied.has(batch.id)),
    ),
    page,
    pageSize,
    total: await tx.purchasingImportBatch.count({ where }),
  };
}

function unchanged(
  previous: SourcePrice | null,
  next: SupplierImportBatchRow["next"],
) {
  return (
    previous !== null &&
    previous.currency === next.currency &&
    previous.unitCode === next.unitCode &&
    previous.baseUnitCode === next.baseUnitCode &&
    previous.numerator === next.numerator &&
    previous.denominator === next.denominator &&
    previous.net === next.net &&
    previous.validFrom === next.validFrom
  );
}

async function candidateRows(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: PrepareSupplierImportBatch,
) {
  const table = readSupplierDocument(input);
  const net = supplierImportColumn(input, table.columns, input.columns.net);
  const currency = supplierImportColumn(
    input,
    table.columns,
    input.columns.currency,
  );
  const unitCode = supplierImportColumn(
    input,
    table.columns,
    input.columns.unitCode,
  );
  const validFrom = supplierImportColumn(
    input,
    table.columns,
    input.columns.validFrom,
  );
  const matched = await matchSupplierImport(
    tx,
    scope,
    supplierId,
    input,
    table,
  );
  const rows: SupplierImportBatchRow[] = [];
  const invalid: RowIssue[] = [];
  let unchangedCount = 0;
  for (const match of matched.rows) {
    if (match.status === "error") {
      invalid.push({ row: match.row, issue: match.issue });
      continue;
    }
    const cells = table.data[match.row - 2];
    const proposed = createSourcePrice.safeParse({
      version: match.sourceVersion,
      net: cells?.[net]?.trim().replace(",", "."),
      currency: cells?.[currency],
      unitCode: cells?.[unitCode]?.trim(),
      validFrom: cells?.[validFrom]?.trim(),
    });
    if (!proposed.success) {
      invalid.push({ row: match.row, issue: "PRICE_FIELDS_INVALID" });
      continue;
    }
    const options = await priceOptions(
      tx,
      scope,
      supplierId,
      match.sourceId,
    ).catch((error: unknown) => {
      if (
        error instanceof DomainError &&
        error.code === "INVENTORY_UNIT_INCOMPATIBLE"
      )
        return null;
      throw error;
    });
    if (!options) {
      invalid.push({ row: match.row, issue: "INVENTORY_UNIT_INCOMPATIBLE" });
      continue;
    }
    if (!options.currencies.includes(proposed.data.currency)) {
      invalid.push({ row: match.row, issue: "CURRENCY_UNSUPPORTED" });
      continue;
    }
    const unit = options.units.find(
      (option) => option.unitCode === proposed.data.unitCode,
    );
    if (!unit) {
      invalid.push({ row: match.row, issue: "INVENTORY_UNIT_INCOMPATIBLE" });
      continue;
    }
    let previous: SourcePrice | null;
    try {
      previous = await flatImportPreviousPrice(
        tx,
        scope,
        supplierId,
        match.sourceId,
        {
          currency: proposed.data.currency,
          unitCode: unit.unitCode,
          asOf: proposed.data.validFrom,
        },
      );
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        error.code !== "SUPPLIER_IMPORT_PRICE_CONDITIONS_UNSUPPORTED"
      )
        throw error;
      invalid.push({ row: match.row, issue: "PRICE_CONDITIONS_UNSUPPORTED" });
      continue;
    }
    const next = {
      ...unit,
      currency: proposed.data.currency,
      net: formatMicros(decimalToMicros(proposed.data.net), 6),
      validFrom: proposed.data.validFrom,
    };
    if (unchanged(previous, next)) {
      unchangedCount += 1;
      continue;
    }
    rows.push({
      row: match.row,
      sourceId: match.sourceId,
      expectedSourceVersion: match.sourceVersion,
      article: match.article,
      previous,
      next,
    });
  }
  if (invalid.length) {
    throw Object.assign(new DomainError("SUPPLIER_IMPORT_ROWS_INVALID", 422), {
      detail: { rows: invalid },
    });
  }
  if (!rows.length) throw new DomainError("SUPPLIER_IMPORT_NO_CHANGES", 409);
  return { rows, unchangedCount };
}

export function supplierImportProvenance(input: PrepareSupplierImportBatch) {
  const fileHash = createHash("sha256")
    .update(Buffer.from("xml" in input ? input.xml : input.base64, "base64"))
    .digest("hex");
  // Preserve the digest of batches prepared with the original CSV mapping.
  const mapping =
    "xml" in input
      ? { format: "xml", version: 1, columns: input.columns }
      : { delimiter: input.delimiter, columns: input.columns };
  return { fileHash, mapping };
}

export async function stageSupplierImportBatch(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: PrepareSupplierImportBatch,
) {
  const actor = await requireSupplierImportActor(tx, scope, PRICE_WRITE);
  const where = scopeWhere(actor);
  const { fileHash, mapping } = supplierImportProvenance(input);
  const requestHash = hash({ supplierId, fileHash, mapping });
  const previous = await tx.purchasingImportBatch.findFirst({
    where: { ...where, requestId: input.requestId },
    select: { id: true, supplierId: true, requestHash: true },
  });
  if (previous) {
    if (
      previous.supplierId !== supplierId ||
      previous.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return supplierImportBatchDetail(tx, actor, supplierId, previous.id);
  }

  await assertActiveImportSupplier(tx, actor, supplierId);
  const { rows, unchangedCount } = await candidateRows(
    tx,
    actor,
    supplierId,
    input,
  );
  const id = randomUUID();
  const packageHash = packageDigest(
    { id, supplierId, fileHash, mapping },
    rows,
  );
  await tx.purchasingImportBatch.create({
    data: {
      ...where,
      id,
      supplierId,
      requestId: input.requestId,
      requestHash,
      packageHash,
      fileHash,
      mapping,
      preparedBy: actor.userId,
      rowCount: rows.length,
      unchangedCount,
    },
  });
  await tx.purchasingImportBatchRow.createMany({
    data: rows.map(({ previous, ...row }) => ({
      ...where,
      ...row,
      supplierId,
      batchId: id,
      ...(previous ? { previous } : {}),
    })),
  });
  await audit(tx, actor, "purchasing.import.prepared", id, {
    supplierId,
    rowCount: rows.length,
    unchangedCount,
  });
  return supplierImportBatchDetail(tx, actor, supplierId, id);
}

export async function recordSupplierImportDecision(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  batchId: string,
  input: DecideSupplierImportBatch,
) {
  const actor = await requireSupplierImportActor(tx, scope, IMPORT_DECIDE);
  const where = scopeWhere(actor);
  const { requestId, packageHash, decision } = input;
  const requestHash = hash({ supplierId, batchId, packageHash, decision });
  const previous = await tx.purchasingImportDecision.findFirst({
    where: { ...where, requestId },
    select: { supplierId: true, batchId: true, requestHash: true },
  });
  if (previous) {
    if (
      previous.supplierId !== supplierId ||
      previous.batchId !== batchId ||
      previous.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return supplierImportBatchDetail(tx, actor, supplierId, batchId);
  }

  const batch = await supplierImportBatchDetail(tx, actor, supplierId, batchId);
  if (batch.packageHash !== packageHash)
    throw new DomainError("SUPPLIER_IMPORT_PACKAGE_CHANGED", 409);
  if (batch.status !== "prepared")
    throw new DomainError("SUPPLIER_IMPORT_ALREADY_DECIDED", 409);

  const id = randomUUID();
  await tx.purchasingImportDecision.create({
    data: {
      ...where,
      id,
      supplierId,
      batchId,
      packageHash,
      requestId,
      requestHash,
      decision,
      decidedBy: actor.userId,
    },
  });
  await audit(
    tx,
    actor,
    decision === "approve"
      ? "purchasing.import.approved"
      : "purchasing.import.rejected",
    id,
    {
      supplierId,
      batchId,
      rowCount: batch.rowCount,
    },
  );
  return supplierImportBatchDetail(tx, actor, supplierId, batchId);
}
