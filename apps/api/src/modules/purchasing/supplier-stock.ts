import { randomUUID } from "node:crypto";
import { type DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type RecordSupplierStock,
  type SupplierStockPage,
  type SupplierStockPolicy,
  type SupplierStockQuery,
  type SupplierStockReceipt,
  supplierStockDefaultMaxAgeMinutes,
  supplierStockReceipt,
} from "../../../../../packages/schemas/src/supplier-stock.ts";
import {
  purchasingArticleReferences,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { STOCK_SETTINGS, STOCK_WRITE } from "./permissions.ts";
import { requireSupplierImportActor } from "./supplier-import-batches.ts";
import { assertActiveImportSupplier } from "./supplier-import-preview.ts";

type LatestStock = {
  sourceId: string;
  id: string;
  quantity: Prisma.Decimal;
  unitCode: string;
  observedAt: Date;
  recordedAt: Date;
};

const scopedTo = ({ workspaceId, projectId }: Scope, supplierId: string) => ({
  workspaceId,
  projectId,
  supplierId,
});

export const supplierStockFreshUntil = (observedAt: Date, maxAgeMinutes: number) =>
  observedAt.getTime() + maxAgeMinutes * 60_000;

async function latestSupplierStock(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  sourceIds: string[],
) {
  if (!sourceIds.length) return new Map<string, LatestStock>();
  const rows = await tx.$queryRaw<LatestStock[]>`
    SELECT stock."sourceId", stock.id, stock.quantity, stock."unitCode", stock."observedAt", stock."recordedAt"
    FROM unnest(ARRAY[${Prisma.join(sourceIds.map((id) => Prisma.sql`${id}::uuid`))}]) requested(id)
    CROSS JOIN LATERAL (
      SELECT "sourceId", id, quantity, "unitCode", "observedAt", "recordedAt"
      FROM "PurchasingStockObservation"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid
        AND "projectId" = ${scope.projectId}::uuid
        AND "supplierId" = ${supplierId}::uuid
        AND "sourceId" = requested.id
      ORDER BY "observedAt" DESC
      LIMIT 1
    ) stock
  `;
  return new Map(rows.map((row) => [row.sourceId, row]));
}

function stockReceipt(batch: {
  id: string;
  requestId: string;
  observedAt: Date;
  recordedAt: Date;
  result: Prisma.JsonValue;
}) {
  const receipt = supplierStockReceipt.safeParse({
    id: batch.id,
    requestId: batch.requestId,
    observedAt: batch.observedAt.toISOString(),
    recordedAt: batch.recordedAt.toISOString(),
    rows: batch.result,
  });
  if (!receipt.success)
    throw new DomainError("SUPPLIER_STOCK_RECEIPT_INVALID", 409);
  return receipt.data;
}

export async function readSupplierStockReceipt(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  requestId: string,
) {
  const batch = await tx.purchasingStockObservationBatch.findFirst({
    where: { ...scopedTo(scope, supplierId), requestId },
  });
  if (!batch) throw new DomainError("NOT_FOUND", 404);
  return stockReceipt(batch);
}

export async function listSupplierStock(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  { page, pageSize }: SupplierStockQuery,
): Promise<SupplierStockPage> {
  const where = scopedTo(scope, supplierId);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: {
      workspaceId: where.workspaceId,
      projectId: where.projectId,
      id: supplierId,
    },
    select: { id: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);

  const policy = await tx.purchasingStockPolicy.findFirst({ where });
  const maxAgeMinutes =
    policy?.maxAgeMinutes ?? supplierStockDefaultMaxAgeMinutes;
  const sources = await tx.purchasingSupplierSource.findMany({
    where,
    select: { id: true, supplierSku: true, active: true },
    orderBy: [{ supplierSkuNormalized: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const latest = await latestSupplierStock(
    tx,
    scope,
    supplierId,
    sources.map(({ id }) => id),
  );
  const total = await tx.purchasingSupplierSource.count({ where });
  const asOf = new Date();
  const items = sources.map<SupplierStockPage["items"][number]>(
    ({ id, supplierSku, active }) => {
      const row = latest.get(id);
      const source = { sourceId: id, supplierSku, active };
      if (!row) return { ...source, status: "missing", observation: null };
      const observed = row.observedAt.getTime();
      const freshUntil = supplierStockFreshUntil(row.observedAt, maxAgeMinutes);
      return {
        ...source,
        status: asOf.getTime() < freshUntil ? "fresh" : "stale",
        observation: {
          id: row.id,
          quantity: row.quantity.toFixed(6),
          unitCode: row.unitCode,
          observedAt: row.observedAt.toISOString(),
          recordedAt: row.recordedAt.toISOString(),
          freshUntil: new Date(freshUntil).toISOString(),
          ageSeconds: Math.max(
            0,
            Math.floor((asOf.getTime() - observed) / 1000),
          ),
        },
      };
    },
  );
  return {
    items,
    page,
    pageSize,
    total,
    asOf: asOf.toISOString(),
    maxAgeMinutes,
  };
}

export async function updateSupplierStockPolicy(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  policy: SupplierStockPolicy,
): Promise<SupplierStockPolicy> {
  const actor = await requireSupplierImportActor(tx, scope, STOCK_SETTINGS);
  await assertActiveImportSupplier(tx, actor, supplierId);
  const where = scopedTo(actor, supplierId);
  const existing = await tx.purchasingStockPolicy.findFirst({ where });
  if (existing?.maxAgeMinutes === policy.maxAgeMinutes) return policy;
  if (existing)
    await tx.purchasingStockPolicy.updateMany({ where, data: policy });
  else await tx.purchasingStockPolicy.create({ data: { ...where, ...policy } });
  await audit(
    tx,
    actor,
    "purchasing.supplier_stock.policy_updated",
    supplierId,
    policy,
  );
  return policy;
}

/** Record external availability within the native Purchasing project transaction. */
export async function recordSupplierStock(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  input: RecordSupplierStock,
): Promise<SupplierStockReceipt> {
  const actor = await requireSupplierImportActor(tx, scope, STOCK_WRITE);
  // Validate live Inventory read authority even on an exact replay or an all-outdated batch.
  await purchasingArticleReferences(tx, actor, []);
  const where = scopedTo(actor, supplierId);
  const observedAt = new Date(input.observedAt);
  const rows = input.rows
    .map((row) => ({
      ...row,
      quantity: new Prisma.Decimal(row.quantity).toFixed(6),
    }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const requestId = input.requestId;
  const requestHash = hash({
    supplierId,
    observedAt: observedAt.toISOString(),
    rows,
  });
  const prior = await tx.purchasingStockObservationBatch.findFirst({
    where: {
      workspaceId: where.workspaceId,
      projectId: where.projectId,
      requestId,
    },
  });
  if (prior) {
    if (prior.supplierId !== supplierId || prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return stockReceipt(prior);
  }

  const recordedAt = new Date();
  if (observedAt.getTime() > recordedAt.getTime())
    throw new DomainError("SUPPLIER_STOCK_OBSERVED_IN_FUTURE", 422);
  await assertActiveImportSupplier(tx, actor, supplierId);

  const sourceIds = rows.map(({ sourceId }) => sourceId);
  const sources = await tx.purchasingSupplierSource.findMany({
    where: { ...where, id: { in: sourceIds } },
    select: { id: true, articleId: true, active: true },
  });
  if (sources.length !== sourceIds.length)
    throw new DomainError("NOT_FOUND", 404);
  if (sources.some(({ active }) => !active))
    throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
  const bySource = new Map(sources.map((source) => [source.id, source]));
  const latest = await latestSupplierStock(tx, actor, supplierId, sourceIds);
  const id = randomUUID();
  const newObservations: Prisma.PurchasingStockObservationCreateManyInput[] =
    [];
  const result: SupplierStockReceipt["rows"] = [];

  for (const row of rows) {
    const previous = latest.get(row.sourceId);
    if (previous && observedAt.getTime() < previous.observedAt.getTime()) {
      result.push({
        sourceId: row.sourceId,
        status: "outdated",
        observationId: previous.id,
      });
      continue;
    }
    if (previous && observedAt.getTime() === previous.observedAt.getTime()) {
      if (
        previous.unitCode !== row.unitCode ||
        previous.quantity.toFixed(6) !== row.quantity
      )
        throw new DomainError("SUPPLIER_STOCK_OBSERVATION_CONFLICT", 409);
      result.push({
        sourceId: row.sourceId,
        status: "unchanged",
        observationId: previous.id,
      });
      continue;
    }

    const source = bySource.get(row.sourceId);
    if (!source) throw new DomainError("NOT_FOUND", 404);
    const units = await purchasingPriceUnits(tx, actor, source.articleId);
    const unit = units.find(({ unitCode }) => unitCode === row.unitCode);
    if (!unit) throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
    const observationId = randomUUID();
    newObservations.push({
      ...where,
      ...unit,
      id: observationId,
      batchId: id,
      sourceId: row.sourceId,
      quantity: row.quantity,
      observedAt,
      recordedAt,
    });
    result.push({ sourceId: row.sourceId, status: "recorded", observationId });
  }

  const batch = await tx.purchasingStockObservationBatch.create({
    data: {
      ...where,
      id,
      requestId,
      requestHash,
      observedAt,
      recordedAt,
      recordedBy: actor.userId,
      result,
    },
  });
  if (newObservations.length)
    await tx.purchasingStockObservation.createMany({ data: newObservations });
  await audit(tx, actor, "purchasing.supplier_stock.observed", id, {
    supplierId,
    rowCount: rows.length,
    recordedCount: newObservations.length,
    outdatedCount: result.filter(({ status }) => status === "outdated").length,
  });
  return stockReceipt(batch);
}
