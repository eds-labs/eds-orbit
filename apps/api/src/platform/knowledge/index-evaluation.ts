import { assertManagedIndexRefresh } from "./index-refresh-authority.ts";
import { z } from "zod";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  languageCode,
  type Scope,
} from "../../../../../packages/schemas/src/index.ts";
import {
  assertIndexCorpusCurrent,
  evaluateIndexGeneration,
} from "../../../../../packages/knowledge/src/index.ts";
import { embed, estimateCost } from "../../../../../packages/ai/src/index.ts";
import { create, data, entity, update, DomainError } from "../../shared.ts";
import {
  activeSpendMandateRef,
  requireSpendMandate,
} from "../ai/spend-mandate.ts";
import { reserve, markTransmitted, settle } from "../../modules/budget.ts";
import { enqueue } from "../jobs/enqueue.ts";
import { runtimeOpenAiConfiguration } from "../../modules/openai-configuration.ts";
import { recordSpan, startRun, tracedRun } from "../../modules/telemetry.ts";
import {
  evaluationDatasetFingerprint,
  evaluationEligibilityFingerprint,
  rebindDevelopmentDataset,
  sealEvaluationDataset,
  type DatasetCase,
} from "./evaluation-dataset.ts";
export const indexEvaluationRequest = z
  .object({
    indexId: z.uuid(),
    datasetVersion: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9._-]+$/),
    datasetRole: z.enum(["acceptance", "development"]).default("acceptance"),
    evaluationAt: z.iso.datetime({ offset: true }).optional(),
    rebindFromRunId: z.uuid().optional(),
    expectedCorpusFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    confirmQueriesMayBeSentToOpenAI: z.literal(true),
    cases: z
      .array(
        z
          .object({
            id: z.string().min(1).max(120),
            query: z.string().min(1).max(2000),
            expectedChunkIds: z.array(z.string()).max(100),
            forbiddenChunkIds: z.array(z.string()).max(100).default([]),
            language: languageCode.default("en"),
            purpose: z.enum(["public", "internal"]).default("public"),
            at: z.iso.datetime({ offset: true }).optional(),
          })
          .strict(),
      )
      .min(60)
      .max(120),
  })
  .strict()
  .refine(
    (value) =>
      value.evaluationAt === undefined ||
      (value.datasetRole === "development" &&
        value.expectedCorpusFingerprint !== undefined),
    "A pinned cutoff requires a development dataset and an expected corpus fingerprint.",
  )
  .refine(
    (value) =>
      value.rebindFromRunId === undefined || value.evaluationAt !== undefined,
    "Rebinding a development dataset requires a pinned cutoff and corpus fingerprint.",
  );
/** The cases meet the evaluation's coverage rules against a complete, current build. */
export async function assertEvaluationCases(
  tx: DbTx,
  s: Scope,
  input: Pick<z.output<typeof indexEvaluationRequest>, "indexId" | "cases">,
) {
  if (
    new Set(input.cases.map((c) => c.id)).size !== input.cases.length ||
    input.cases.length < 60 ||
    input.cases.length > 120 ||
    input.cases.filter((c) => c.expectedChunkIds.length).length < 48 ||
    input.cases.filter(
      (c) => !c.expectedChunkIds.length && c.forbiddenChunkIds.length,
    ).length < 12
  )
    throw new DomainError("EVALUATION_CASE_COVERAGE_REQUIRED");
  const index = await assertIndexCorpusCurrent(tx, s, input.indexId, {
    forEvaluation: true,
  });
  const manifest = index.manifest as unknown as { chunkId: string }[];
  const memberIds = new Set(manifest.map((row) => row.chunkId));
  const [{ count } = { count: 0 }] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(e.id)::int AS count
    FROM "KnowledgeIndex" i
    CROSS JOIN LATERAL jsonb_array_elements(i.manifest) m
    JOIN "ChunkEmbedding" e ON e."chunkId"=(m->>'chunkId')::uuid
      AND e."workspaceId"=i."workspaceId" AND e."projectId"=i."projectId"
      AND e.profile=i.profile AND e.dimensions=i.dimensions AND e."indexGeneration"=i.generation
    WHERE i."workspaceId"=${s.workspaceId}::uuid AND i."projectId"=${s.projectId}::uuid AND i.id=${index.id}::uuid
  `;
  if (count !== manifest.length)
    throw new DomainError("INDEX_BUILD_INCOMPLETE");
  for (const c of input.cases)
    for (const id of c.expectedChunkIds)
      if (!memberIds.has(id))
        throw new DomainError("EXPECTED_CHUNK_NOT_IN_INDEX");
  return index;
}
export async function queueIndexEvaluation(
  tx: DbTx,
  s: Scope,
  raw: z.input<typeof indexEvaluationRequest>,
) {
  authorize(s, PROJECT_OWN, "OWNER_REQUIRED");
  const input = indexEvaluationRequest.parse(raw);
  const originFingerprint = input.rebindFromRunId
    ? evaluationDatasetFingerprint(input.cases)
    : undefined;
  if (input.rebindFromRunId) {
    const target = await assertIndexCorpusCurrent(tx, s, input.indexId, {
      forEvaluation: true,
    });
    if (input.expectedCorpusFingerprint !== target.manifestHash)
      throw new DomainError("INDEX_EVALUATION_CORPUS_MISMATCH", 409);
    input.cases = await rebindDevelopmentDataset(tx, s, {
      runId: input.rebindFromRunId,
      indexId: target.id,
      datasetVersion: input.datasetVersion,
      evaluationAt: new Date(input.evaluationAt!).toISOString(),
      cases: input.cases,
      manifest: target.manifest as unknown as { chunkId: string }[],
    });
  }
  const index = await assertEvaluationCases(tx, s, input);
  if (
    input.expectedCorpusFingerprint &&
    input.expectedCorpusFingerprint !== index.manifestHash
  )
    throw new DomainError("INDEX_EVALUATION_CORPUS_MISMATCH", 409);
  const at = input.evaluationAt ? new Date(input.evaluationAt) : new Date();
  if (at.getTime() > Date.now())
    throw new DomainError("INVALID_INDEX_EVALUATION_CUTOFF", 400);
  const dataset = await sealEvaluationDataset(tx, s, {
    ...input,
    manifest: index.manifest as unknown as { chunkId: string }[],
  });
  const evaluationAt = at.toISOString();
  const eligibilityFingerprint = await evaluationEligibilityFingerprint(
    tx,
    s,
    evaluationAt,
    input.cases,
  );
  const request = await create(tx, s, "index_evaluations", {
    ...input,
    ...dataset,
    ...(originFingerprint && { originDatasetFingerprint: originFingerprint }),
    corpusFingerprint: index.manifestHash,
    evaluationAt,
    eligibilityFingerprint,
    status: "queued",
    batch: 0,
    budgetReservationIds: [],
    results: [],
    createdBy: s.userId,
  });
  return enqueue(
    tx,
    s,
    "index_evaluation",
    request.id,
    "index-evaluation:" + request.id + ":0",
  );
}
/** At most 32 authorized queries per durable job; retries reuse results, never a paid reservation. */
export async function runIndexEvaluation(
  s: Scope,
  requestId: string,
  jobId: string,
) {
  // Subject lookup is best effort: telemetry must not change the job outcome.
  const indexId = await scoped(s.workspaceId, s.projectId, (tx) =>
    entity(tx, s, "index_evaluations", requestId),
  )
    .then((request) => String(data(request).indexId))
    .catch(() => undefined);
  const agentRunId = await startRun(s, {
    kind: "evaluation",
    agentName: "orbit_evaluation",
    taskClass: "index_evaluation",
    subjectType: "index_generation",
    subjectId: indexId,
  });
  return tracedRun(s, agentRunId, () =>
    runIndexEvaluationBatch(s, requestId, jobId, agentRunId),
  );
}
async function runIndexEvaluationBatch(
  s: Scope,
  requestId: string,
  jobId: string,
  agentRunId: string | null,
) {
  const run = <T>(f: (tx: DbTx) => Promise<T>) =>
    scoped(s.workspaceId, s.projectId, f);
  const prepared = await run(async (tx) => {
    const request = await entity(tx, s, "index_evaluations", requestId),
      r = data(request);
    if (r.status === "completed") return null;
    if (!["queued", "running"].includes(r.status))
      throw new DomainError("EVALUATION_REQUEST_CHANGED", 409);
    await assertManagedIndexRefresh(tx, s, r.indexId, requestId);
    const index = await assertIndexCorpusCurrent(tx, s, r.indexId, {
      forEvaluation: true,
    });
    if (r.corpusFingerprint && r.corpusFingerprint !== index.manifestHash)
      throw new DomainError("INDEX_EVALUATION_CORPUS_MISMATCH", 409);
    const datasetFingerprint = evaluationDatasetFingerprint(
      r.cases as DatasetCase[],
    );
    if (r.datasetFingerprint && r.datasetFingerprint !== datasetFingerprint)
      throw new DomainError("EVALUATION_DATASET_VERSION_CONFLICT", 409);
    const evaluationAt = r.evaluationAt ?? new Date().toISOString();
    const eligibilityFingerprint = await evaluationEligibilityFingerprint(
      tx,
      s,
      evaluationAt,
      r.cases,
      r.datasetRole !== "development",
    );
    if (
      r.eligibilityFingerprint &&
      r.eligibilityFingerprint !== eligibilityFingerprint
    )
      throw new DomainError("INDEX_EVALUATION_ELIGIBILITY_CHANGED", 409);
    const project = await tx.project.findUniqueOrThrow({
      where: { id: s.projectId },
    });
    if (project.paused) throw new DomainError("PROJECT_PAUSED");
    const p = await requireSpendMandate(tx, s);
    const approved = p.limits;
    const cases = r.cases.slice(r.batch * 32, (r.batch + 1) * 32);
    if (!cases.length) throw new DomainError("EVALUATION_BATCH_INVALID");
    const ai = await runtimeOpenAiConfiguration(tx, s);
    // Refused before any reservation without an embedding key (E-8).
    if (!ai.apiKey) throw new DomainError("EMBEDDING_KEY_REQUIRED", 409);
    const amount = estimateCost(
      index.model,
      cases.reduce((n: number, c: any) => n + Buffer.byteLength(c.query), 0),
      0,
      ai,
    );
    const reservation = await reserve(
      tx,
      s,
      `index:${index.id}:evaluation:${r.datasetVersion}:${jobId}`,
      "reindex_evaluation",
      amount,
      approved,
      new Date(),
      `index-evaluation:${requestId}`,
      { agentRunId, taskClass: "index_evaluation", model: index.model },
    );
    // License/activation may change while budget or provider configuration is awaited.
    await assertManagedIndexRefresh(tx, s, index.id, requestId);
    await markTransmitted(tx, s, reservation.id);
    return {
      request,
      index,
      datasetFingerprint,
      evaluationAt,
      eligibilityFingerprint,
      cases,
      projectGeneration: project.generation,
      policyId: p.id,
      policyVersion: p.version,
      reservationId: reservation.id,
      ai,
    };
  });
  if (!prepared) return { unchanged: true };
  let response: Awaited<ReturnType<typeof embed>>;
  const callStartedAt = new Date();
  try {
    response = await embed(
      prepared.cases.map((c: any) => c.query),
      prepared.reservationId,
      true,
      { model: prepared.index.model, dimensions: prepared.index.dimensions },
      prepared.ai,
    );
  } catch (error) {
    const rejected =
      error instanceof Error && "status" in error && error.status === 429;
    const code = rejected
      ? "INDEX_RATE_LIMIT_RETRY_REQUIRED"
      : "INDEX_EVALUATION_COST_UNKNOWN";
    await run((tx) =>
      settle(tx, s, prepared.reservationId, rejected ? 0 : null),
    );
    // Telemetry only after the settlement committed.
    await recordSpan(s, agentRunId, {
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
  await run((tx) =>
    settle(tx, s, prepared.reservationId, response.usage.costMicros),
  );
  await recordSpan(s, agentRunId, {
    type: "embedding",
    name: "embeddings.create",
    model: response.usage.model,
    status: "succeeded",
    startedAt: callStartedAt,
    durationMs: Date.now() - callStartedAt.valueOf(),
    usage: response.usage,
    costMicros: response.usage.costMicros,
    budgetReservationId: prepared.reservationId,
  });
  return run(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
        where: { id: s.projectId },
      }),
      p = await activeSpendMandateRef(tx, s);
    if (
      project.paused ||
      project.generation !== prepared.projectGeneration ||
      p?.id !== prepared.policyId ||
      p.version !== prepared.policyVersion ||
      Date.now() < Date.parse(data(p).startAt) ||
      Date.now() >= Date.parse(data(p).endAt)
    )
      throw new DomainError("INDEX_EVALUATION_POLICY_CHANGED");
    await assertManagedIndexRefresh(tx, s, prepared.index.id, requestId);
    await assertIndexCorpusCurrent(tx, s, prepared.index.id, {
      forEvaluation: true,
    });
    const request = await entity(tx, s, "index_evaluations", requestId);
    if (request.version !== prepared.request.version)
      throw new DomainError("EVALUATION_REQUEST_CHANGED");
    const r = data(request);
    if (
      (await evaluationEligibilityFingerprint(
        tx,
        s,
        prepared.evaluationAt,
        r.cases,
        r.datasetRole !== "development",
      )) !== prepared.eligibilityFingerprint
    )
      throw new DomainError("INDEX_EVALUATION_ELIGIBILITY_CHANGED", 409);
    const results = [
        ...r.results,
        ...prepared.cases.map((c: any, i: number) => ({
          id: c.id,
          expectedChunkIds: c.expectedChunkIds,
          forbiddenChunkIds: c.forbiddenChunkIds,
          language: c.language,
          purpose: c.purpose,
          at: c.at,
          queryVector: response.vectors[i],
        })),
      ],
      budgetReservationIds = [
        ...r.budgetReservationIds,
        prepared.reservationId,
      ];
    if (results.length < r.cases.length) {
      await update(tx, s, request, {
        ...r,
        batch: r.batch + 1,
        evaluationAt: prepared.evaluationAt,
        eligibilityFingerprint: prepared.eligibilityFingerprint,
        results,
        budgetReservationIds,
        status: "running",
      });
      return enqueue(
        tx,
        s,
        "index_evaluation",
        request.id,
        `index-evaluation:${request.id}:${r.batch + 1}`,
      );
    }
    const cases = r.cases as DatasetCase[];
    if (
      results.length !== cases.length ||
      cases.some((c, i) => results[i]?.id !== c.id)
    )
      throw new DomainError("EVALUATION_REQUEST_CHANGED", 409);
    const builds = await tx.budgetReservation.findMany({
      where: {
        projectId: s.projectId,
        state: "settled",
        category: "reindex",
        key: {
          startsWith: s.projectId + ":index:" + prepared.index.id + ":build:",
        },
      },
      select: { id: true },
    });
    const evaluation = await evaluateIndexGeneration(tx, s, prepared.index.id, {
      datasetVersion: r.datasetVersion,
      datasetFingerprint: prepared.datasetFingerprint,
      datasetRole: r.datasetRole ?? "acceptance",
      evaluationAt: new Date(prepared.evaluationAt),
      eligibilityFingerprint: prepared.eligibilityFingerprint,
      provenance: "live",
      budgetReservationIds: [
        ...budgetReservationIds,
        ...builds.map((b) => b.id),
      ],
      cases: cases.map((c, i) => ({
        ...c,
        expectedChunkIds: [...c.expectedChunkIds],
        forbiddenChunkIds: [...(c.forbiddenChunkIds ?? [])],
        queryVector: results[i].queryVector,
        at: c.at ? new Date(c.at) : undefined,
      })),
    });
    return update(tx, s, request, {
      ...r,
      status: "completed",
      evaluationAt: prepared.evaluationAt,
      eligibilityFingerprint: prepared.eligibilityFingerprint,
      durationMs: Date.now() - request.createdAt.getTime(),
      results: [],
      budgetReservationIds,
      evaluation,
      completedAt: new Date().toISOString(),
    });
  });
}
