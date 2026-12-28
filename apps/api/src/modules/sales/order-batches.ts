import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  scoped,
  withSavepoint,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PrintDocumentKind } from "../../../../../packages/schemas/src/erp-document-output.ts";
import {
  orderBatchCreate,
  orderBatchEntry,
  type OrderBatchCreate,
  type OrderBatchView,
} from "../../../../../packages/schemas/src/sales-order-batch.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, create, DomainError, hash, update } from "../../shared.ts";
import { requireRunningProject } from "../erp-workflows/definitions.ts";
import { requireDocumentOutput } from "../erp-workflows/output/access.ts";
import {
  printPdfHash,
  resolvePrintArtifact,
} from "../erp-workflows/output/artifacts.ts";
import {
  queuePrint,
  resolvePrintRoute,
} from "../erp-workflows/output/print.ts";
import { assertDispatchTransportRead } from "../logistics/contract.ts";
import { requireModule } from "./gate.ts";
import {
  createInvoiceDraft,
  previewInvoiceDraft,
  previewServiceInvoiceDraft,
  readInvoiceDraftContext,
  readServiceInvoiceDraftContext,
} from "./invoice-drafts.ts";
import {
  previewRegularOrderReviewRelease,
  releaseOrderReview,
} from "./order-review-processing.ts";
import { SALES_ORDER_BATCH_KIND } from "./manifest.ts";
import { WRITE } from "./permissions.ts";
import { previewOrderRelease, releaseOrderDraft } from "./release-order.ts";

const queue = "sales-order-batch";
const id = z.uuid();
const entryData = orderBatchEntry.extend({
  fingerprint: z.string().optional(),
  jobId: id.optional(),
});
const batchData = z.object({
  input: orderBatchCreate,
  actorId: z.string(),
  entries: z.array(entryData),
});
type Entry = z.infer<typeof entryData>;
type Batch = z.infer<typeof batchData>;
type Target = Pick<Entry, "id" | "orderId" | "sourceId" | "reference">;
const maxEntries = 25;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const terminalFailure = new Set(["failed", "blocked_dependency", "canceled"]);

function entryError(error: unknown) {
  if (
    !(error instanceof DomainError) ||
    ![403, 404, 409, 422].includes(error.status)
  )
    throw error;
  return error.code;
}

async function getBatch(tx: DbTx, s: Scope, id: string) {
  const row = await tx.entity.findFirst({
    where: { ...tenant(s), id, kind: SALES_ORDER_BATCH_KIND },
  });
  const batch = row && batchData.parse(row.data);
  if (!row || !batch || batch.actorId !== s.userId)
    throw new DomainError("NOT_FOUND", 404);
  return { row, batch };
}

function view(
  row: { id: string; version: number },
  batch: Batch,
): OrderBatchView {
  return {
    id: row.id,
    revision: row.version,
    action: batch.input.action,
    entries: batch.entries.map(
      ({ fingerprint: _fingerprint, jobId: _jobId, ...entry }) => entry,
    ),
  };
}

async function fillFailedJobs(tx: DbTx, s: Scope, batch: Batch) {
  const jobIds = batch.entries.flatMap((entry) =>
    entry.state === "queued" && entry.jobId ? [entry.jobId] : [],
  );
  if (!jobIds.length) return batch;
  const jobs = await tx.entity.findMany({
    where: { ...tenant(s), kind: "jobs", id: { in: jobIds } },
    select: { id: true, data: true },
  });
  const state = z.object({ status: z.string(), error: z.string().optional() });
  const failed = new Map(
    jobs.flatMap((job) => {
      const data = state.safeParse(job.data).data;
      return data && terminalFailure.has(data.status)
        ? [[job.id, data.error ?? "SALES_ORDER_BATCH_INTERRUPTED"] as const]
        : [];
    }),
  );
  return {
    ...batch,
    entries: batch.entries.map((entry): Entry => {
      const code = entry.jobId && failed.get(entry.jobId);
      // Native writes and the entry receipt share a transaction. A terminal queue
      // failure with a still queued entry therefore has no committed write.
      return entry.state === "queued" && code
        ? { ...entry, state: "failed", code }
        : entry;
    }),
  };
}

export async function readOrderBatch(tx: DbTx, s: Scope, id: string) {
  const { row, batch } = await getBatch(tx, s, id);
  return view(row, await fillFailedJobs(tx, s, batch));
}

async function deliveries(tx: DbTx, s: Scope, orderId: string) {
  return tx.financeDelivery.findMany({
    where: { ...tenant(s), orderId },
    select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: maxEntries + 1,
  });
}

async function invoiceTargets(tx: DbTx, s: Scope, orderId: string) {
  const [deliveryRows, proofs] = await Promise.all([
    deliveries(tx, s, orderId),
    tx.salesServiceProof.findMany({
      where: { ...tenant(s), orderId },
      select: { id: true },
      orderBy: [{ performedOn: "desc" }, { id: "desc" }],
      take: maxEntries + 1,
    }),
  ]);
  return [...deliveryRows, ...proofs];
}

async function printTargets(
  tx: DbTx,
  s: Scope,
  orderId: string,
  kind: PrintDocumentKind,
) {
  const scope = tenant(s);
  if (kind === "pick_list") return [{ id: orderId }];
  if (kind === "confirmation") {
    return tx.salesOrderConfirmation.findMany({
      where: { ...scope, orderId },
      select: { id: true },
      orderBy: { orderRevision: "desc" },
      take: 1,
    });
  }
  if (kind === "invoice") {
    const rows = await tx.salesInvoiceAllocation.findMany({
      where: { ...scope, orderId },
      distinct: ["invoiceId"],
      select: { invoiceId: true },
      orderBy: { invoiceId: "asc" },
      take: maxEntries + 1,
    });
    return rows.map(({ invoiceId }) => ({ id: invoiceId }));
  }
  const documents = await deliveries(tx, s, orderId);
  if (kind === "delivery") return documents;
  await assertDispatchTransportRead(tx, moduleScope(s, "logistics"));
  return tx.financeShipment.findMany({
    where: {
      ...scope,
      deliveryId: { in: documents.map(({ id }) => id) },
      labelFileId: { not: null },
      cancellationState: "active",
      originShipmentId: null,
    },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: maxEntries + 1,
  });
}

async function preparedInvoice(
  tx: DbTx,
  s: Scope,
  orderId: string,
  sourceId: string,
) {
  const scope = tenant(s);
  const proof = await tx.salesServiceProof.findFirst({
    where: { ...scope, orderId, id: sourceId },
    select: { id: true },
  });
  const deliveryId = sourceId;
  const anchor = proof ? { serviceProofId: sourceId } : { deliveryId };
  const existing = await tx.salesInvoiceDraft.findFirst({
    where: {
      ...scope,
      status: "draft",
      ...(proof
        ? anchor
        : {
            OR: [
              { deliveryId },
              {
                snapshot: {
                  path: ["deliverySources"],
                  array_contains: [{ deliveryId }],
                },
              },
            ],
          }),
    },
    select: { id: true },
  });
  if (existing) throw new DomainError("SALES_ORDER_BATCH_INVOICE_EXISTS", 409);
  const context = proof
    ? await readServiceInvoiceDraftContext(tx, s, sourceId)
    : await readInvoiceDraftContext(tx, s, deliveryId);
  if (
    context.sourceStatus !== "ready" ||
    context.lines.some((line) => line.orderId !== orderId)
  )
    throw new DomainError("SALES_ORDER_BATCH_INVOICE_UNAVAILABLE", 409);
  const lines = context.lines
    .filter(({ available }) => compareSalesQuantities(available, 0) > 0)
    .map(({ lineId, available }) => ({ lineId, quantity: available }));
  if (!lines.length)
    throw new DomainError("SALES_ORDER_BATCH_INVOICE_UNAVAILABLE", 409);
  const proposal = { currency: context.currency, lines };
  const preview = proof
    ? await previewServiceInvoiceDraft(tx, s, sourceId, proposal)
    : await previewInvoiceDraft(tx, s, deliveryId, proposal);
  return { anchor, proposal, preview };
}

async function planEntry(
  tx: DbTx,
  s: Scope,
  input: OrderBatchCreate,
  target: Target,
): Promise<{
  signature: string;
  details?: string;
  execute(requestId: string): Promise<{ resultId: string; code?: string }>;
}> {
  if (input.action === "release") {
    const review = await previewRegularOrderReviewRelease(
      tx,
      s,
      target.orderId,
    );
    if (review) {
      return {
        signature: hash(review),
        execute: async () => {
          await releaseOrderReview(tx, s, review.id, {
            expectedVersion: review.expectedVersion,
          });
          return { resultId: target.orderId };
        },
      };
    }
    const preview = await previewOrderRelease(
      tx,
      s,
      target.orderId,
      {},
      { regularBatch: true },
    );
    const release = {
      expectedVersion: preview.expectedVersion,
      approvalHash: preview.approvalHash,
      confirmed: true as const,
    };
    return {
      signature: hash(release),
      details: `${preview.amounts.totals.gross} ${preview.currency}`,
      execute: async () => ({
        resultId: (await releaseOrderDraft(tx, s, target.orderId, release)).id,
      }),
    };
  }
  if (!target.sourceId)
    throw new DomainError("SALES_ORDER_BATCH_DOCUMENT_UNAVAILABLE", 409);
  const sourceId = target.sourceId;
  if (input.action === "invoice_draft") {
    const { anchor, proposal, preview } = await preparedInvoice(
      tx,
      s,
      target.orderId,
      sourceId,
    );
    return {
      signature: hash(preview),
      details: `${preview.totals.gross} ${proposal.currency}`,
      execute: async (requestId) => ({
        resultId: (
          await createInvoiceDraft(tx, s, { requestId, ...anchor, ...proposal })
        ).id,
      }),
    };
  }
  requireDocumentOutput();
  if (
    !(await printTargets(tx, s, target.orderId, input.kind)).some(
      ({ id }) => id === sourceId,
    )
  )
    throw new DomainError("SALES_ORDER_BATCH_DOCUMENT_UNAVAILABLE", 409);
  const { errorCode, routing, routeRevision } = await resolvePrintRoute(
    tx,
    s,
    input.kind,
    input.location,
  );
  if (errorCode) throw new DomainError(errorCode, 409);
  const source = { kind: input.kind, sourceId };
  const artifact = await resolvePrintArtifact(
    tx,
    s,
    source,
    routing?.template ?? "native",
  );
  return {
    signature: hash({
      sourceVersion: artifact.sourceVersion,
      sha256: printPdfHash(artifact.bytes),
      routing,
      routeRevision,
    }),
    details: artifact.reference,
    execute: async (requestId) => {
      const [job] = await queuePrint(
        tx,
        s,
        `${queue}:${requestId}`,
        input.location,
        [source],
      );
      if (!job) throw new Error("Missing print job receipt");
      if (
        job.state === "failed" ||
        job.state === "blocked" ||
        job.state === "unknown"
      )
        return {
          resultId: job.id,
          code: "SALES_ORDER_BATCH_PRINT_REVIEW_REQUIRED",
        };
      return { resultId: job.id };
    },
  };
}

async function previewEntry(
  tx: DbTx,
  s: Scope,
  input: OrderBatchCreate,
  target: Target,
): Promise<Entry> {
  return withSavepoint<Entry>(
    tx,
    async () => {
      const plan = await planEntry(tx, s, input, target);
      return {
        ...target,
        state: "ready",
        fingerprint: plan.signature,
        details: plan.details,
      };
    },
    (error) => ({ ...target, state: "skipped", code: entryError(error) }),
  );
}

export async function listOrderBatches(tx: DbTx, s: Scope) {
  const rows = await tx.entity.findMany({
    where: {
      ...tenant(s),
      kind: SALES_ORDER_BATCH_KIND,
      data: { path: ["actorId"], equals: s.userId },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 20,
  });
  return rows.map((row) => ({
    id: row.id,
    action: batchData.parse(row.data).input.action,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createOrderBatch(
  tx: DbTx,
  s: Scope,
  input: OrderBatchCreate,
) {
  await requireRunningProject(tx, s);
  const previous = await tx.entity.findFirst({
    where: {
      ...tenant(s),
      kind: SALES_ORDER_BATCH_KIND,
      AND: [
        { data: { path: ["input", "id"], equals: input.id } },
        { data: { path: ["actorId"], equals: s.userId } },
      ],
    },
  });
  if (previous) {
    const batch = batchData.parse(previous.data);
    if (hash(batch.input) !== hash(input))
      throw new DomainError("RETRY_CONFLICT", 409);
    return view(previous, await fillFailedJobs(tx, s, batch));
  }
  if (input.action === "print") requireDocumentOutput();
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const orderId of input.orderIds) {
    const order = await tx.financeSaleOrder.findFirst({
      where: { ...tenant(s), id: orderId },
      select: { draftReference: true, externalKey: true },
    });
    const base = {
      orderId,
      reference: order?.draftReference ?? order?.externalKey,
    };
    if (!order) {
      entries.push({
        ...base,
        id: randomUUID(),
        state: "skipped",
        code: "NOT_FOUND",
      });
      continue;
    }
    if (input.action === "release") {
      entries.push(
        await previewEntry(tx, s, input, { ...base, id: randomUUID() }),
      );
      continue;
    }
    const targets = await withSavepoint<{ id: string }[] | string>(
      tx,
      async () =>
        input.action === "print"
          ? printTargets(tx, s, orderId, input.kind)
          : invoiceTargets(tx, s, orderId),
      (error) => entryError(error),
    );
    if (typeof targets === "string" || !targets.length) {
      entries.push({
        ...base,
        id: randomUUID(),
        state: "skipped",
        code:
          typeof targets === "string"
            ? targets
            : "SALES_ORDER_BATCH_DOCUMENT_UNAVAILABLE",
      });
      continue;
    }
    const newTargets = targets.filter(({ id }) => !seen.has(id));
    if (entries.length + newTargets.length > maxEntries)
      throw new DomainError("SALES_ORDER_BATCH_DOCUMENT_LIMIT", 422);
    for (const { id: sourceId } of newTargets) {
      seen.add(sourceId);
      entries.push(
        await previewEntry(tx, s, input, {
          ...base,
          id: randomUUID(),
          sourceId,
        }),
      );
    }
  }
  if (entries.length > maxEntries)
    throw new DomainError("SALES_ORDER_BATCH_DOCUMENT_LIMIT", 422);
  const batch = { input, actorId: s.userId, entries };
  const row = await create(tx, s, SALES_ORDER_BATCH_KIND, batch);
  return view(row, batch);
}

export async function confirmOrderBatch(
  tx: DbTx,
  s: Scope,
  id: string,
  revision: number,
) {
  await requireRunningProject(tx, s);
  const { row, batch } = await getBatch(tx, s, id);
  if (row.version !== revision)
    return view(row, await fillFailedJobs(tx, s, batch));
  const ready = batch.entries.filter(({ state }) => state === "ready");
  if (!ready.length) return view(row, await fillFailedJobs(tx, s, batch));
  for (const entry of ready) {
    const job = await enqueue(
      tx,
      s,
      queue,
      id,
      `${queue}:${entry.id}`,
      new Date(),
      { entryId: entry.id },
    );
    entry.jobId = job.id;
    entry.state = "queued";
  }
  const saved = await update(tx, s, row, batch);
  await audit(tx, s, "sales.order_batch.confirmed", id, {
    action: batch.input.action,
    entries: ready.map(({ id, orderId, sourceId }) => ({
      id,
      orderId,
      sourceId,
    })),
  });
  return view(saved, batch);
}

export async function retryOrderBatchEntry(
  tx: DbTx,
  s: Scope,
  id: string,
  revision: number,
  entryId: string,
) {
  const { row, batch } = await getBatch(tx, s, id);
  const current = await fillFailedJobs(tx, s, batch);
  const entry = current.entries.find((candidate) => candidate.id === entryId);
  if (row.version !== revision || entry?.state !== "failed" || entry.resultId)
    throw new DomainError("SALES_ORDER_BATCH_CHANGED", 409);
  const preview = await previewEntry(tx, s, current.input, {
    id: randomUUID(),
    orderId: entry.orderId,
    sourceId: entry.sourceId,
    reference: entry.reference,
  });
  const refreshed =
    preview.state === "skipped" ? { ...entry, code: preview.code } : preview;
  current.entries = current.entries.map((candidate) =>
    candidate.id === entryId ? refreshed : candidate,
  );
  return view(await update(tx, s, row, current), current);
}

export const salesOrderBatchJob: JobDef = {
  queueClass: queue,
  finalizeOnlyCurrentClaim: true,
  async handler({ scope: s, job, jobId }) {
    const input = z.object({ resourceId: id, entryId: id }).parse(job);
    await scoped(s.workspaceId, s.projectId, async (tx) => {
      const row = await tx.entity.findFirst({
        where: {
          ...tenant(s),
          id: input.resourceId,
          kind: SALES_ORDER_BATCH_KIND,
        },
      });
      if (!row) return;
      const batch = batchData.parse(row.data);
      const entry = batch.entries.find(({ id }) => id === input.entryId);
      if (!entry || entry.state !== "queued" || entry.jobId !== jobId) return;
      const result = await withSavepoint(
        tx,
        async (): Promise<Entry> => {
          await requireRunningProject(tx, s);
          const member = await actorScope(
            s.workspaceId,
            s.projectId,
            batch.actorId,
          );
          if (!member) throw new DomainError("NOT_FOUND", 404);
          const actor = moduleScope(member, "sales");
          await requireModule(tx, actor);
          authorize(actor, WRITE);
          const plan = await planEntry(tx, actor, batch.input, entry);
          if (plan.signature !== entry.fingerprint)
            throw new DomainError("SALES_ORDER_BATCH_APPROVAL_CHANGED", 409);
          const result = await plan.execute(entry.id);
          return {
            ...entry,
            ...result,
            state: result.code ? "failed" : "succeeded",
          };
        },
        (error): Entry => ({
          ...entry,
          state: "failed",
          code: entryError(error),
        }),
      );
      batch.entries = batch.entries.map((candidate) =>
        candidate.id === entry.id ? result : candidate,
      );
      await update(tx, s, row, batch);
      await audit(
        tx,
        { ...s, userId: batch.actorId },
        "sales.order_batch.result",
        row.id,
        {
          action: batch.input.action,
          entryId: entry.id,
          orderId: entry.orderId,
          state: result.state,
          resultId: result.resultId,
          code: result.code,
        },
      );
    });
  },
};
