import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ApplySupplierImportBatch,
  SupplierImportApplication,
} from "../../../../../packages/schemas/src/supplier-import-batches.ts";
import {
  purchasingArticleReferences,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { PRICE_WRITE } from "./permissions.ts";
import { appendPrice, flatImportPreviousPrice } from "./prices.ts";
import {
  requireSupplierImportActor,
  supplierImportBatchDetail,
} from "./supplier-import-batches.ts";
import { assertActiveImportSupplier } from "./supplier-import-preview.ts";

/** Applies one owner's exact approved diff inside the project transaction. */
export async function applySupplierImport(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  batchId: string,
  input: ApplySupplierImportBatch,
): Promise<SupplierImportApplication> {
  const actor = await requireSupplierImportActor(tx, scope, PRICE_WRITE);
  const where = {
    workspaceId: actor.workspaceId,
    projectId: actor.projectId,
  };
  const batch = await supplierImportBatchDetail(tx, actor, supplierId, batchId);
  // A replay still requires live Inventory read authority. Detail GET can
  // recover the immutable receipt even when Inventory has been deactivated.
  await purchasingArticleReferences(
    tx,
    actor,
    batch.rows.map(({ article }) => article.id),
  );
  const { requestId, packageHash } = input;
  const requestHash = hash({ supplierId, batchId, packageHash });
  const prior = await tx.purchasingImportApplication.findFirst({
    where: { ...where, requestId },
    select: { supplierId: true, batchId: true, requestHash: true },
  });
  if (prior) {
    if (
      prior.supplierId !== supplierId ||
      prior.batchId !== batchId ||
      prior.requestHash !== requestHash
    ) {
      throw new DomainError("RETRY_CONFLICT", 409);
    }
    if (!batch.application)
      throw new DomainError("SUPPLIER_IMPORT_PACKAGE_CHANGED", 409);
    return batch.application;
  }
  if (batch.packageHash !== packageHash)
    throw new DomainError("SUPPLIER_IMPORT_PACKAGE_CHANGED", 409);
  if (batch.application)
    throw new DomainError("SUPPLIER_IMPORT_ALREADY_APPLIED", 409);
  const decision = batch.decision;
  if (decision?.decision !== "approve")
    throw new DomainError("SUPPLIER_IMPORT_NOT_APPROVED", 409);

  await assertActiveImportSupplier(tx, actor, supplierId);
  const sources = await tx.purchasingSupplierSource.findMany({
    where: {
      ...where,
      supplierId,
      id: { in: batch.rows.map(({ sourceId }) => sourceId) },
    },
    select: { id: true, active: true, articleId: true, version: true },
  });
  const bySource = new Map(sources.map((source) => [source.id, source]));
  for (const row of batch.rows) {
    const source = bySource.get(row.sourceId);
    if (
      !source?.active ||
      source.articleId !== row.article.id ||
      source.version !== row.expectedSourceVersion
    ) {
      throw new DomainError("SUPPLIER_IMPORT_STALE", 409);
    }
    const { currency, unitCode, validFrom } = row.next;
    const price = await flatImportPreviousPrice(
      tx,
      actor,
      supplierId,
      source.id,
      {
        currency,
        unitCode,
        asOf: validFrom,
      },
    );
    const units = await purchasingPriceUnits(tx, actor, source.articleId);
    if (
      price?.id !== row.previous?.id ||
      !units.some(
        (unit) =>
          unit.unitCode === unitCode &&
          unit.baseUnitCode === row.next.baseUnitCode &&
          unit.numerator === row.next.numerator &&
          unit.denominator === row.next.denominator,
      )
    ) {
      throw new DomainError("SUPPLIER_IMPORT_STALE", 409);
    }
  }

  const rows: SupplierImportApplication["rows"] = [];
  for (const candidate of batch.rows) {
    const { currency, unitCode, net, validFrom } = candidate.next;
    const price = await appendPrice(tx, actor, supplierId, candidate.sourceId, {
      version: candidate.expectedSourceVersion,
      currency,
      unitCode,
      net,
      validFrom,
    });
    rows.push({
      row: candidate.row,
      sourceId: candidate.sourceId,
      priceId: price.id,
      sourceVersion: price.sourceVersion,
    });
  }

  const id = randomUUID();
  const appliedAt = new Date();
  const result = { id, requestId, appliedAt: appliedAt.toISOString(), rows };
  await tx.purchasingImportApplication.create({
    data: {
      ...where,
      id,
      supplierId,
      batchId,
      packageHash,
      decisionId: decision.id,
      decision: decision.decision,
      requestId,
      requestHash,
      appliedBy: actor.userId,
      appliedAt,
      result: rows,
    },
  });
  await audit(tx, actor, "purchasing.import.applied", id, {
    supplierId,
    batchId,
    decisionId: decision.id,
    rowCount: rows.length,
  });
  return result;
}
