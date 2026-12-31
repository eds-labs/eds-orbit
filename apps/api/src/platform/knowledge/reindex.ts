import { assertManagedIndexRefresh } from "./index-refresh-authority.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  attachIndexBatch,
  reuseIndexEmbeddings,
  sourceData,
  assertIndexCorpusCurrent,
} from "../../../../../packages/knowledge/src/index.ts";
import { embed, estimateCost } from "../../../../../packages/ai/src/index.ts";
import { reserve, markTransmitted, settle } from "../../modules/budget.ts";
import {
  activeSpendMandateRef,
  requireSpendMandate,
} from "../ai/spend-mandate.ts";
import { runtimeOpenAiConfiguration } from "../../modules/openai-configuration.ts";
import { enqueue } from "../jobs/enqueue.ts";
import { recordSpan, startRun, tracedRun } from "../../modules/telemetry.ts";
import { data, entity, DomainError } from "../../shared.ts";
/** One bounded batch per durable job. It never activates its own index. */
export async function buildIndexBatch(
  scope: Scope,
  indexId: string,
  jobId: string,
) {
  const agentRunId = await startRun(scope, {
    kind: "reindex",
    agentName: "orbit_reindex",
    taskClass: "index_build",
    subjectType: "index_generation",
    subjectId: indexId,
  });
  return tracedRun(scope, agentRunId, () =>
    buildIndexBatchTraced(scope, indexId, jobId, agentRunId),
  );
}
async function buildIndexBatchTraced(
  scope: Scope,
  indexId: string,
  jobId: string,
  agentRunId: string | null,
) {
  const prepared = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await assertManagedIndexRefresh(tx, scope, indexId);
      const index = await assertIndexCorpusCurrent(tx, scope, indexId);
      const project = await tx.project.findUniqueOrThrow({
        where: { id: scope.projectId },
      });
      if (project.paused) throw new DomainError("PROJECT_PAUSED");
      const existing = await tx.chunkEmbedding.findMany({
        where: {
          projectId: scope.projectId,
          profile: index.profile,
          indexGeneration: index.generation,
        },
        select: { chunkId: true },
      });
      const stored = new Set(existing.map((c) => c.chunkId));
      const manifest = index.manifest as unknown as {
        chunkId: string;
        versionId: string;
        sourceId: string;
        sourceGeneration: number;
        chunkHash: string;
      }[];
      const batch = manifest.filter((c) => !stored.has(c.chunkId)).slice(0, 32);
      if (!batch.length) return null;
      // The next job was enqueued in the same transaction that stored this
      // batch. A redelivery after that commit must leave the next job in charge.
      const next = await tx.entity.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          kind: "jobs",
          AND: [
            { data: { path: ["topic"], equals: "reindex" } },
            { data: { path: ["resourceId"], equals: index.id } },
            { data: { path: ["previousBatchJobId"], equals: jobId } },
          ],
        },
        select: { id: true },
      });
      if (next) return { checkpointed: true } as const;

      const reused = await reuseIndexEmbeddings(
        tx,
        scope,
        indexId,
        batch.map((item) => item.chunkId),
      );
      if (reused) {
        const total = manifest.length;
        const count = stored.size + reused;
        if (count < total)
          await enqueue(
            tx,
            scope,
            "reindex",
            indexId,
            "reindex:" + indexId + ":" + count,
            new Date(),
            { previousBatchJobId: jobId },
          );
        return { reused, stored: count, total } as const;
      }
      const texts: string[] = [];
      for (const item of batch) {
        const source = await entity(tx, scope, "sources", item.sourceId),
          s = sourceData(source.data);
        if (!s.modelUse || s.generation !== item.sourceGeneration)
          throw new DomainError("INDEX_SOURCE_RIGHTS_CHANGED");
        const chunk = await tx.knowledgeChunk.findFirst({
          where: {
            id: item.chunkId,
            projectId: scope.projectId,
            documentVersionId: item.versionId,
            chunkHash: item.chunkHash,
          },
        });
        if (!chunk) throw new DomainError("INDEX_CORPUS_CHANGED");
        texts.push(chunk.text);
      }
      const p = await requireSpendMandate(tx, scope);
      const approved = p.limits;
      const ai = await runtimeOpenAiConfiguration(tx, scope);
      // Refused before any reservation without an embedding key (E-8).
      if (!ai.apiKey) throw new DomainError("EMBEDDING_KEY_REQUIRED", 409);
      const amount = estimateCost(
        index.model,
        texts.reduce((n, t) => n + Buffer.byteLength(t), 0),
        0,
        ai,
      );
      const reservation = await reserve(
        tx,
        scope,
        `index:${indexId}:build:${jobId}`,
        "reindex",
        amount,
        approved,
        new Date(),
        `index:${indexId}:build`,
        { agentRunId, taskClass: "index_build", model: index.model },
      );
      return {
        index,
        batch,
        texts,
        projectGeneration: project.generation,
        reservationId: reservation.id,
        policyId: p.id,
        policyVersion: p.version,
        ai,
      };
    },
  );
  if (!prepared) return { complete: true };
  if ("checkpointed" in prepared || "reused" in prepared) return prepared;
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
        where: { id: scope.projectId },
      }),
      p = await activeSpendMandateRef(tx, scope);
    if (
      project.paused ||
      project.generation !== prepared.projectGeneration ||
      p?.id !== prepared.policyId ||
      p.version !== prepared.policyVersion ||
      Date.now() < Date.parse(data(p).startAt) ||
      Date.now() >= Date.parse(data(p).endAt)
    )
      throw new DomainError("PAID_MANDATE_CHANGED");
    await assertManagedIndexRefresh(tx, scope, indexId);
    await assertIndexCorpusCurrent(tx, scope, indexId);
    for (const item of prepared.batch) {
      const source = sourceData(
        (await entity(tx, scope, "sources", item.sourceId)).data,
      );
      if (!source.modelUse || source.generation !== item.sourceGeneration)
        throw new DomainError("INDEX_SOURCE_RIGHTS_CHANGED");
    }
    await markTransmitted(tx, scope, prepared.reservationId);
  });
  let output: Awaited<ReturnType<typeof embed>>;
  const callStartedAt = new Date();
  try {
    output = await embed(
      prepared.texts,
      prepared.reservationId,
      true,
      {
        model: prepared.index.model,
        dimensions: prepared.index.dimensions,
      },
      prepared.ai,
    );
  } catch (error) {
    const rejected =
      error instanceof Error && "status" in error && error.status === 429;
    const code = rejected
      ? "INDEX_RATE_LIMIT_RETRY_REQUIRED"
      : "REINDEX_COST_UNKNOWN";
    await scoped(scope.workspaceId, scope.projectId, (tx) =>
      settle(tx, scope, prepared.reservationId, rejected ? 0 : null),
    );
    // Telemetry only after the settlement committed.
    await recordSpan(scope, agentRunId, {
      type: "embedding",
      name: "embeddings.create",
      model: prepared.index.model,
      status: rejected ? "failed" : "unknown",
      errorCode: code,
      startedAt: callStartedAt,
      durationMs: Date.now() - callStartedAt.valueOf(),
      budgetReservationId: prepared.reservationId,
    });
    throw new DomainError(code);
  }
  await scoped(scope.workspaceId, scope.projectId, (tx) =>
    settle(tx, scope, prepared.reservationId, output.usage.costMicros),
  );
  await recordSpan(scope, agentRunId, {
    type: "embedding",
    name: "embeddings.create",
    model: output.usage.model,
    status: "succeeded",
    startedAt: callStartedAt,
    durationMs: Date.now() - callStartedAt.valueOf(),
    usage: output.usage,
    costMicros: output.usage.costMicros,
    budgetReservationId: prepared.reservationId,
  });
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
        where: { id: scope.projectId },
      }),
      p = await activeSpendMandateRef(tx, scope);
    if (
      project.paused ||
      project.generation !== prepared.projectGeneration ||
      p?.id !== prepared.policyId ||
      p.version !== prepared.policyVersion ||
      Date.now() < Date.parse(data(p).startAt) ||
      Date.now() >= Date.parse(data(p).endAt)
    )
      throw new DomainError("PAID_MANDATE_CHANGED");
    await assertManagedIndexRefresh(tx, scope, indexId);
    const result = await attachIndexBatch(
      tx,
      scope,
      indexId,
      prepared.batch.map((c, i) => ({
        chunkId: c.chunkId,
        vector: output.vectors[i]!,
      })),
      prepared.reservationId,
    );
    if (result.stored < result.total)
      await enqueue(
        tx,
        scope,
        "reindex",
        indexId,
        `reindex:${indexId}:${result.stored}`,
        new Date(),
        { previousBatchJobId: jobId },
      );
    return result;
  });
}
