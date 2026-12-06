import { Prisma, type DbTx } from "@orbit/db";
import { randomUUID } from "node:crypto";
import { hash, validateVector } from "./algorithms.js";
import {
  scoreEvaluationCase,
  summarizeEvaluationCases,
  type EvaluationCaseScore,
  type RankedChunk,
} from "./evaluation-metrics.js";
import {
  EMBEDDING_PROFILE,
  RETRIEVER_VERSION,
  CHUNK_VERSION,
  KnowledgeError,
  type Scope,
} from "./types.js";

export const EMBEDDING_PROFILES = {
  [EMBEDDING_PROFILE]: { model: "text-embedding-3-small", dimensions: 1536 },
  "openai:text-embedding-3-large:1536:chunk-v1": {
    model: "text-embedding-3-large",
    dimensions: 1536,
  },
  "openai:text-embedding-3-large:3072:chunk-v1": {
    model: "text-embedding-3-large",
    dimensions: 3072,
  },
} as const;
const where = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
function profileConfig(profile: string) {
  const config = EMBEDDING_PROFILES[profile as keyof typeof EMBEDDING_PROFILES];
  if (!config) throw new KnowledgeError("UNSUPPORTED_EMBEDDING_PROFILE");
  return config;
}
type ManifestItem = {
  chunkId: string;
  versionId: string;
  sourceId: string;
  sourceGeneration: number;
  chunkHash: string;
};
async function manifest(tx: DbTx, s: Scope) {
  return tx.$queryRaw<
    ManifestItem[]
  >`SELECT c.id AS "chunkId",v.id AS "versionId",d."sourceId",v."sourceGeneration",c."chunkHash" FROM "KnowledgeChunk" c JOIN "DocumentVersion" v ON v.id=c."documentVersionId" JOIN "KnowledgeDocument" d ON d.id=v."documentId" JOIN "Entity" s ON s.id=d."sourceId" WHERE c."workspaceId"=${s.workspaceId}::uuid AND c."projectId"=${s.projectId}::uuid AND v.state='active' AND d."activeVersionId"=v.id AND s.kind='sources' AND s.data->>'status'='active' AND s.data->>'modelUse'='true' AND s.data->>'authority' IN ('official','website','research') AND v."sourceGeneration"=(s.data->>'generation')::int ORDER BY c.id`;
}
export async function currentIndexCorpus(tx: DbTx, s: Scope) {
  const rows = await manifest(tx, s);
  return { hash: hash(JSON.stringify(rows)), chunks: rows.length };
}

async function auditIndex(
  tx: DbTx,
  s: Scope,
  action: string,
  id: string,
  metadata: unknown,
) {
  await tx.auditEvent.create({
    data: {
      ...where(s),
      actorId: s.userId,
      action,
      resourceId: id,
      metadata: json(metadata),
    },
  });
}
/** Baseline is lazily created for new projects; existing vector rows are backfilled by migration 002. */
export async function getActiveIndex(tx: DbTx, s: Scope) {
  let active = await tx.knowledgeIndex.findFirst({
    where: { ...where(s), state: "active" },
  });
  if (!active) {
    const any = await tx.knowledgeIndex.count({ where: where(s) });
    if (any) throw new KnowledgeError("NO_ACTIVE_EMBEDDING_INDEX");
    active = await tx.knowledgeIndex.create({
      data: {
        ...where(s),
        generation: 1,
        profile: EMBEDDING_PROFILE,
        ...profileConfig(EMBEDDING_PROFILE),
        state: "active",
        manifest: [],
        manifestHash: "legacy-baseline",
        activatedAt: new Date(),
      },
    });
  }
  if (
    (active.evaluation as { provenance?: string } | null)?.provenance ===
      "synthetic_test" &&
    process.env.NODE_ENV !== "test"
  )
    throw new KnowledgeError("SYNTHETIC_INDEX_UNAVAILABLE");
  return active;
}
export async function assertActiveEmbeddingProfile(
  tx: DbTx,
  s: Scope,
  expected = EMBEDDING_PROFILE,
) {
  profileConfig(expected);
  const active = await getActiveIndex(tx, s);
  if (active.profile !== expected)
    throw new KnowledgeError("ACTIVE_EMBEDDING_PROFILE_MISMATCH");
  return active;
}
export async function listIndexGenerations(tx: DbTx, s: Scope) {
  await getActiveIndex(tx, s);
  return tx.knowledgeIndex.findMany({
    where: where(s),
    orderBy: { generation: "desc" },
  });
}
/**
 * Where a generation stands. `building` alone covers both "embeddings
 * missing" and "embedded, waiting for its live evaluation"; the phase tells
 * them apart, and `corpus_changed` marks a snapshot that can no longer be
 * evaluated or activated because the indexed knowledge changed.
 */
export type IndexPhase =
  | "embedding"
  | "ready_for_evaluation"
  | "evaluation_failed"
  | "evaluated"
  | "active"
  | "retired"
  | "corpus_changed";
const NEXT_STEP: Record<IndexPhase, string | null> = {
  embedding: "build_index",
  ready_for_evaluation: "evaluate",
  evaluation_failed: "evaluate",
  evaluated: "activate",
  active: null,
  retired: null,
  corpus_changed: "begin_index",
};
export function indexGenerationPhase(input: {
  state: string;
  chunks: number;
  embeddedChunks: number;
  corpusCurrent: boolean;
  evaluation: unknown;
}): { phase: IndexPhase; nextStep: string | null } {
  const passed =
    (input.evaluation as { passed?: unknown } | null)?.passed === true;
  const phase: IndexPhase =
    input.state === "active"
      ? "active"
      : input.state === "retired"
        ? "retired"
        : !input.corpusCurrent
          ? "corpus_changed"
          : input.state === "evaluated"
            ? "evaluated"
            : input.embeddedChunks < input.chunks
              ? "embedding"
              : input.evaluation && !passed
                ? "evaluation_failed"
                : "ready_for_evaluation";
  return { phase, nextStep: NEXT_STEP[phase] };
}
/**
 * Every generation, newest first, with its embedding coverage and phase.
 * Coverage counts only the chunks of the generation's own snapshot: documents
 * added later are embedded into the active generation too, but they are not
 * part of what it was built and checked on.
 */
export async function describeIndexGenerations(tx: DbTx, s: Scope) {
  const generations = await listIndexGenerations(tx, s);
  const embedded = await tx.$queryRaw<
    { id: string; embedded: number }[]
  >`SELECT i.id, count(e.id)::int AS embedded FROM "KnowledgeIndex" i CROSS JOIN LATERAL jsonb_array_elements(i.manifest) m JOIN "ChunkEmbedding" e ON e."chunkId"=(m->>'chunkId')::uuid AND e.profile=i.profile AND e."indexGeneration"=i.generation AND e."workspaceId"=i."workspaceId" AND e."projectId"=i."projectId" WHERE i."workspaceId"=${s.workspaceId}::uuid AND i."projectId"=${s.projectId}::uuid AND jsonb_typeof(i.manifest)='array' GROUP BY i.id`;
  const corpusHash = hash(JSON.stringify(await manifest(tx, s)));
  return generations.map((g) => {
    const chunks = Array.isArray(g.manifest) ? g.manifest.length : 0;
    const embeddedChunks = embedded.find((e) => e.id === g.id)?.embedded ?? 0;
    const corpusCurrent = g.manifestHash === corpusHash;
    return {
      ...g,
      chunks,
      embeddedChunks,
      corpusCurrent,
      ...indexGenerationPhase({
        state: g.state,
        chunks,
        embeddedChunks,
        corpusCurrent,
        evaluation: g.evaluation,
      }),
    };
  });
}
/** The chunk ids of an evaluation dataset that are not in the generation's corpus snapshot. */
export async function evaluationChunksNotInIndex(
  tx: DbTx,
  s: Scope,
  indexId: string,
  cases: { expectedChunkIds: string[]; forbiddenChunkIds?: string[] }[],
) {
  const index = await selectedIndex(tx, s, indexId);
  const ids = new Set(
    (index.manifest as unknown as ManifestItem[]).map((m) => m.chunkId),
  );
  return [
    ...new Set(
      cases.flatMap((c) => [
        ...c.expectedChunkIds,
        ...(c.forbiddenChunkIds ?? []),
      ]),
    ),
  ].filter((id) => !ids.has(id));
}
export async function beginIndexBuild(tx: DbTx, s: Scope, profile: string) {
  const config = profileConfig(profile);
  await getActiveIndex(tx, s);
  const rows = await manifest(tx, s);
  if (!rows.length) throw new KnowledgeError("EMPTY_INDEX_CORPUS");
  if (rows.length > 100000) throw new KnowledgeError("INDEX_CORPUS_LIMIT");
  const previous = await tx.knowledgeIndex.aggregate({
    where: where(s),
    _max: { generation: true },
  });
  const index = await tx.knowledgeIndex.create({
    data: {
      ...where(s),
      generation: previous._max.generation! + 1,
      profile,
      ...config,
      state: "building",
      manifest: json(rows),
      manifestHash: hash(JSON.stringify(rows)),
    },
  });
  await auditIndex(tx, s, "knowledge.index_build_started", index.id, {
    profile,
    generation: index.generation,
    chunks: rows.length,
  });
  return index;
}
async function selectedIndex(tx: DbTx, s: Scope, id: string) {
  const index = await tx.knowledgeIndex.findFirst({
    where: { ...where(s), id },
  });
  if (!index) throw new KnowledgeError("INDEX_UNAVAILABLE");
  return index;
}
async function currentManifest(
  tx: DbTx,
  s: Scope,
  index: Awaited<ReturnType<typeof selectedIndex>>,
) {
  const current = await manifest(tx, s);
  if (hash(JSON.stringify(current)) !== index.manifestHash)
    throw new KnowledgeError("INDEX_CORPUS_CHANGED");
  return current;
}
export async function assertIndexCorpusCurrent(
  tx: DbTx,
  s: Scope,
  indexId: string,
) {
  const index = await selectedIndex(tx, s, indexId);
  if (index.state !== "building")
    throw new KnowledgeError("INDEX_NOT_BUILDING");
  await currentManifest(tx, s, index);
  return index;
}
async function completeIndex(
  tx: DbTx,
  s: Scope,
  index: Awaited<ReturnType<typeof selectedIndex>>,
) {
  const rows = await currentManifest(tx, s, index);
  if (!(await hasCompleteEmbeddings(tx, s, index, rows)))
    throw new KnowledgeError("INCOMPLETE_INDEX_BUILD");
  return rows;
}
async function hasCompleteEmbeddings(
  tx: DbTx,
  s: Scope,
  index: { profile: string; generation: number },
  rows: ManifestItem[],
) {
  const count = await tx.chunkEmbedding.count({
    where: {
      ...where(s),
      profile: index.profile,
      indexGeneration: index.generation,
      chunkId: { in: rows.map((r) => r.chunkId) },
    },
  });
  return count === rows.length;
}
export async function attachIndexBatch(
  tx: DbTx,
  s: Scope,
  indexId: string,
  vectors: { chunkId: string; vector: number[] }[],
) {
  const index = await selectedIndex(tx, s, indexId);
  if (index.state !== "building")
    throw new KnowledgeError("INDEX_NOT_BUILDING");
  if (
    !vectors.length ||
    vectors.length > 500 ||
    new Set(vectors.map((v) => v.chunkId)).size !== vectors.length
  )
    throw new KnowledgeError("INVALID_INDEX_BATCH");
  const corpus = await currentManifest(tx, s, index);
  const ids = new Set(corpus.map((c) => c.chunkId));
  for (const item of vectors) {
    if (!ids.has(item.chunkId)) throw new KnowledgeError("CHUNK_UNAVAILABLE");
    const vector = validateVector(item.vector, index.dimensions);
    await tx.$executeRaw`INSERT INTO "ChunkEmbedding" (id,"workspaceId","projectId","chunkId",profile,model,dimensions,"indexGeneration",vector) VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${item.chunkId}::uuid,${index.profile},${index.model},${index.dimensions},${index.generation},${vector}::vector) ON CONFLICT ("chunkId",profile,"indexGeneration") DO NOTHING`;
  }
  const stored = await tx.chunkEmbedding.count({
    where: {
      ...where(s),
      profile: index.profile,
      indexGeneration: index.generation,
    },
  });
  await auditIndex(tx, s, "knowledge.index_batch_attached", index.id, {
    chunks: vectors.length,
    stored,
  });
  return { indexId, stored, total: corpus.length };
}
export type IndexEvaluationInput = {
  datasetVersion: string;
  provenance: "live" | "synthetic_test";
  datasetRole?: "development" | "acceptance";
  /** A trusted fingerprint of the query text, labels and case rules, without provider vectors. */
  datasetFingerprint?: string;
  eligibilityFingerprint?: string;
  /** One shared cutoff for all cases without an explicit historical scenario. */
  evaluationAt?: Date;
  /** Trusted provider adapter receipts; never accept a client assertion that fake vectors are live. */
  budgetReservationIds?: string[];
  cases: {
    id: string;
    queryVector: number[];
    expectedChunkIds: string[];
    forbiddenChunkIds?: string[];
    language?: string;
    purpose?: "public" | "internal";
    at?: Date;
  }[];
};
/** Execute an exact, filtered SQL evaluation. Callers own provider authorization and budget settlement. */
export async function evaluateIndexGeneration(
  tx: DbTx,
  s: Scope,
  indexId: string,
  input: IndexEvaluationInput,
) {
  const index = await selectedIndex(tx, s, indexId);
  if (!["building", "evaluated"].includes(index.state))
    throw new KnowledgeError("INDEX_NOT_EVALUATABLE");
  const executionStart = performance.now();
  await completeIndex(tx, s, index);
  const datasetRole = input.datasetRole ?? "acceptance";
  const evaluationAt = input.evaluationAt ?? new Date();
  if (
    !Number.isFinite(evaluationAt.getTime()) ||
    (input.datasetFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(input.datasetFingerprint)) ||
    !input.datasetVersion.trim() ||
    input.datasetVersion.length > 120 ||
    input.cases.length < 60 ||
    input.cases.length > 1000 ||
    new Set(input.cases.map((c) => c.id)).size !== input.cases.length
  )
    throw new KnowledgeError("INVALID_INDEX_EVALUATION");
  if (
    input.cases.some(
      (c) =>
        !c.id.trim() ||
        c.expectedChunkIds.length > 100 ||
        (!c.expectedChunkIds.length && !c.forbiddenChunkIds?.length),
    )
  )
    throw new KnowledgeError("INVALID_INDEX_EVALUATION");
  if (input.provenance === "synthetic_test" && process.env.NODE_ENV !== "test")
    throw new KnowledgeError("SYNTHETIC_EVALUATION_TEST_ONLY");
  let embeddingCost = 0n, evaluationCost = 0n;
  if (input.provenance === "live") {
    const ids = [...new Set(input.budgetReservationIds ?? [])];
    const receipts = await tx.budgetReservation.findMany({
      where: {
        ...where(s),
        id: { in: ids },
        state: "settled",
        key: { startsWith: s.projectId + ":index:" + index.id + ":" },
        category: { in: ["reindex", "reindex_evaluation"] },
      },
    });
    if (
      !ids.length ||
      receipts.length !== ids.length ||
      receipts.some((r) => r.settledMicros === null || r.settledMicros <= 0n) ||
      !receipts.some(
        (r) =>
          r.category === "reindex" &&
          r.key.startsWith(s.projectId + ":index:" + index.id + ":build:"),
      ) ||
      !receipts.some(
        (r) =>
          r.category === "reindex_evaluation" &&
          r.key.startsWith(
            s.projectId +
              ":index:" +
              index.id +
              ":evaluation:" +
              input.datasetVersion +
              ":",
          ),
      )
    )
      throw new KnowledgeError("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
    for (const receipt of receipts) {
      if (receipt.category === "reindex") embeddingCost += receipt.settledMicros!;
      else evaluationCost += receipt.settledMicros!;
    }
    if (embeddingCost + evaluationCost <= 0n)
      throw new KnowledgeError("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
  }
  const results: EvaluationCaseScore[] = [];
  for (const c of input.cases) {
    const v = validateVector(c.queryVector, index.dimensions),
      at = c.at ?? evaluationAt;
    if (!Number.isFinite(at.getTime()))
      throw new KnowledgeError("INVALID_INDEX_EVALUATION");
    const started = performance.now();
    const rows = await tx.$queryRaw<RankedChunk[]>`WITH eligible AS MATERIALIZED (SELECT e.vector,c.id FROM "ChunkEmbedding" e JOIN "KnowledgeChunk" c ON c.id=e."chunkId" JOIN "DocumentVersion" v ON v.id=c."documentVersionId" JOIN "KnowledgeDocument" d ON d.id=v."documentId" JOIN "Entity" s ON s.id=d."sourceId" WHERE e."workspaceId"=${s.workspaceId}::uuid AND e."projectId"=${s.projectId}::uuid AND e.profile=${index.profile} AND e."indexGeneration"=${index.generation} AND e.dimensions=${index.dimensions} AND v.state='active' AND d."activeVersionId"=v.id AND s.data->>'status'='active' AND s.data->>'modelUse'='true' AND s.data->>'authority' IN ('official','website','research') AND v."sourceGeneration"=(s.data->>'generation')::int AND c.language=${c.language ?? "en"} AND v."validFrom"<=${at} AND (v."validUntil" IS NULL OR v."validUntil">${at}) AND v."fetchedAt"+((s.data->>'maxAgeHours')::double precision*interval '1 hour')>${at} AND (${c.purpose === "internal"} OR (s.data->>'publicUse'='true' AND (s.data->>'embargoUntil' IS NULL OR (s.data->>'embargoUntil')::timestamptz<=${at})))) SELECT id,1-(vector <=> ${v}::vector) AS score FROM eligible ORDER BY vector <=> ${v}::vector,id LIMIT 10`;
    results.push(scoreEvaluationCase(c, rows, performance.now() - started));
  }
  const metrics = summarizeEvaluationCases(results);
  const { answered, recallAt10, forbiddenHits } = metrics;
  const lastBuildBatch = await tx.auditEvent.findFirst({
    where: { ...where(s), resourceId: index.id, action: "knowledge.index_batch_attached" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const [{ bytes } = { bytes: 0n }] = await tx.$queryRaw<{ bytes: bigint }[]>`
    SELECT COALESCE(sum(pg_column_size(vector)),0)::bigint AS bytes
    FROM "ChunkEmbedding"
    WHERE "workspaceId"=${s.workspaceId}::uuid AND "projectId"=${s.projectId}::uuid
      AND profile=${index.profile} AND "indexGeneration"=${index.generation}
      AND "chunkId" IN (
        SELECT (entry->>'chunkId')::uuid
        FROM "KnowledgeIndex" i CROSS JOIN LATERAL jsonb_array_elements(i.manifest) entry
        WHERE i.id=${index.id}::uuid AND i."workspaceId"=${s.workspaceId}::uuid AND i."projectId"=${s.projectId}::uuid
      )`;
  const passed =
    answered >= 48 &&
    input.cases.length - answered >= 12 &&
    recallAt10 >= 0.9 &&
    forbiddenHits === 0;
  const evaluation = {
    datasetVersion: input.datasetVersion,
    datasetHash: input.datasetFingerprint ?? hash(JSON.stringify(input.cases)),
    datasetFingerprint: input.datasetFingerprint ?? null,
    eligibilityFingerprint: input.eligibilityFingerprint ?? null,
    datasetRole,
    evaluationAt: evaluationAt.toISOString(),
    rankingMode: "semantic_exact_cosine_v1",
    retrieverVersion: RETRIEVER_VERSION,
    chunkingVersion: CHUNK_VERSION,
    model: index.model,
    dimensions: index.dimensions,
    metric: index.metric,
    provenance: input.provenance,
    executedAt: new Date().toISOString(),
    manifestHash: index.manifestHash,
    profile: index.profile,
    generation: index.generation,
    cases: input.cases.length,
    ...metrics,
    passed,
    durationMs: Math.round(performance.now() - executionStart),
    indexBuildDurationMs: lastBuildBatch
      ? Math.max(0, lastBuildBatch.createdAt.getTime() - index.createdAt.getTime())
      : null,
    storedVectorBytes: bytes.toString(),
    embeddingCostMicros: embeddingCost.toString(),
    evaluationCostMicros: evaluationCost.toString(),
    providerCostMicros: (embeddingCost + evaluationCost).toString(),
    budgetReservationIds: input.budgetReservationIds ?? [],
    results,
  };
  if (datasetRole === "acceptance")
    await tx.knowledgeIndex.update({
      where: { id: index.id },
      data: {
        state: passed ? "evaluated" : "building",
        evaluation: json(evaluation),
      },
    });
  await auditIndex(tx, s, "knowledge.index_evaluated", index.id, {
    passed,
    recallAt10,
    forbiddenHits,
    provenance: input.provenance,
    datasetRole,
  });
  return evaluation;
}
const EVALUATION_MAX_AGE_MS = 30 * 86400000;
function currentEvaluationConfig(
  index: {
    profile: string;
    model: string;
    dimensions: number;
    metric: string;
    manifestHash: string;
    evaluation: unknown;
  },
  at = new Date(),
) {
  const e = index.evaluation as Record<string, unknown> | null;
  const when =
    typeof e?.executedAt === "string" ? Date.parse(e.executedAt) : NaN;
  return Boolean(
    e?.passed === true &&
    e.profile === index.profile &&
    e.model === index.model &&
    e.dimensions === index.dimensions &&
    e.metric === index.metric &&
    e.manifestHash === index.manifestHash &&
    e.retrieverVersion === RETRIEVER_VERSION &&
    e.chunkingVersion === CHUNK_VERSION &&
    typeof e.datasetHash === "string" &&
    /^[a-f0-9]{64}$/.test(e.datasetHash) &&
    Number.isFinite(when) &&
    when <= at.getTime() + 300000 &&
    at.getTime() - when <= EVALUATION_MAX_AGE_MS,
  );
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Whether evidence retrieved from `indexId`, which is no longer the active
 * generation, still came from a quality-gated retriever: that generation's
 * stored evaluation passed, is live, belongs to its manifest and was at most
 * 30 days old when the evidence was created. Malformed or missing records
 * fail closed. `activatedAt` is not checked because a rollback overwrites it.
 * Spec: docs/superpowers/specs/2026-11-10-evidence-across-index-generations-design.md
 */
export async function evidenceOriginEvaluated(
  tx: DbTx,
  s: Scope,
  indexId: string,
  evidenceCreatedAt: string,
): Promise<boolean> {
  if (!UUID.test(indexId)) return false;
  const origin = await tx.knowledgeIndex.findFirst({
    where: { ...where(s), id: indexId },
  });
  const e = origin?.evaluation as Record<string, unknown> | null | undefined;
  const created =
    typeof evidenceCreatedAt === "string" ? Date.parse(evidenceCreatedAt) : NaN;
  const executed =
    typeof e?.executedAt === "string" ? Date.parse(e.executedAt) : NaN;
  return Boolean(
    origin &&
    e?.passed === true &&
    e.provenance === "live" &&
    e.manifestHash === origin.manifestHash &&
    Number.isFinite(created) &&
    Number.isFinite(executed) &&
    executed <= created &&
    created - executed <= EVALUATION_MAX_AGE_MS,
  );
}
async function hasLiveEvaluationReceipts(
  tx: DbTx,
  s: Scope,
  indexId: string,
  evaluation: Record<string, unknown>,
) {
  const ids = evaluation.budgetReservationIds;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    !ids.every((id): id is string => typeof id === "string" && UUID.test(id)) ||
    typeof evaluation.datasetVersion !== "string"
  )
    return false;
  const prefix = s.projectId + ":index:" + indexId + ":";
  const receipts = await tx.budgetReservation.findMany({
    where: {
      ...where(s),
      id: { in: ids },
      state: "settled",
      key: { startsWith: prefix },
      category: { in: ["reindex", "reindex_evaluation"] },
    },
  });
  return (
    receipts.length === ids.length &&
    receipts.every((r) => r.settledMicros !== null && r.settledMicros > 0n) &&
    receipts.some(
      (r) => r.category === "reindex" && r.key.startsWith(prefix + "build:"),
    ) &&
    receipts.some(
      (r) =>
        r.category === "reindex_evaluation" &&
        r.key.startsWith(prefix + "evaluation:" + evaluation.datasetVersion + ":"),
    )
  );
}
/** Runtime release gate: actual current corpus/config/receipts, never an environment assertion. */
export async function validateActiveIndexEvaluation(
  tx: DbTx,
  s: Scope,
  at = new Date(),
) {
  const index = await getActiveIndex(tx, s),
    e = index.evaluation as Record<string, unknown> | null;
  const reasons: string[] = [];
  if (!currentEvaluationConfig(index, at) || e?.provenance !== "live")
    reasons.push("LIVE_INDEX_EVALUATION_REQUIRED");
  else {
    try {
      const corpus = await currentManifest(tx, s, index);
      if (!(await hasCompleteEmbeddings(tx, s, index, corpus)))
        reasons.push("INCOMPLETE_INDEX_BUILD");
    } catch (error) {
      if (
        !(error instanceof KnowledgeError) ||
        error.code !== "INDEX_CORPUS_CHANGED"
      )
        throw error;
      reasons.push("INDEX_EVALUATION_CORPUS_CHANGED");
    }
    if (!(await hasLiveEvaluationReceipts(tx, s, index.id, e)))
      reasons.push("INDEX_EVALUATION_RECEIPTS_UNAVAILABLE");
  }
  return { valid: reasons.length === 0, reasons, indexId: index.id };
}
export async function activateIndexGeneration(
  tx: DbTx,
  s: Scope,
  indexId: string,
  options: { allowSyntheticForTest?: boolean } = {},
) {
  const target = await selectedIndex(tx, s, indexId);
  if (!["evaluated", "retired"].includes(target.state))
    throw new KnowledgeError("INDEX_NOT_EVALUATED");
  const e = target.evaluation as Record<string, unknown> | null;
  if (
    !e?.passed ||
    e.manifestHash !== target.manifestHash ||
    !currentEvaluationConfig(target)
  )
    throw new KnowledgeError("INDEX_EVALUATION_REQUIRED");
  if (e.provenance !== "live") {
    const project = await tx.project.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, id: s.projectId },
    });
    if (
      !options.allowSyntheticForTest ||
      process.env.NODE_ENV !== "test" ||
      !process.env.TEST_DATABASE_URL ||
      project.mode !== "observe" ||
      !project.paused
    )
      throw new KnowledgeError("LIVE_INDEX_EVALUATION_REQUIRED");
  }
  const corpus = await completeIndex(tx, s, target);
  if (
    e.provenance === "live" &&
    !(await hasLiveEvaluationReceipts(tx, s, target.id, e))
  )
    throw new KnowledgeError("INDEX_EVALUATION_RECEIPTS_UNAVAILABLE");
  const current = await getActiveIndex(tx, s);
  if (target.state === "evaluated" && current.profile !== target.profile) {
    // A profile adoption needs a usable rollback checkpoint. Recovery to an
    // already evaluated retired target must also work from a damaged active index.
    const checkpoint = current.evaluation as Record<string, unknown> | null;
    if (
      current.manifestHash !== target.manifestHash ||
      !currentEvaluationConfig(current) ||
      !(await hasCompleteEmbeddings(tx, s, current, corpus)) ||
      (checkpoint?.provenance === "live"
        ? !(await hasLiveEvaluationReceipts(tx, s, current.id, checkpoint))
        : !(options.allowSyntheticForTest && e.provenance === "synthetic_test"))
    )
      throw new KnowledgeError("BASELINE_CHECKPOINT_REQUIRED");
  }
  await tx.knowledgeIndex.update({
    where: { id: current.id },
    data: { state: "retired" },
  });
  const active = await tx.knowledgeIndex.update({
    where: { id: target.id },
    data: { state: "active", activatedAt: new Date() },
  });
  await auditIndex(tx, s, "knowledge.index_activated", target.id, {
    previousIndexId: current.id,
    profile: target.profile,
    generation: target.generation,
  });
  return active;
}
export async function rollbackIndexGeneration(
  tx: DbTx,
  s: Scope,
  indexId: string,
  options: { allowSyntheticForTest?: boolean } = {},
) {
  const target = await selectedIndex(tx, s, indexId);
  if (target.state !== "retired") throw new KnowledgeError("INDEX_NOT_RETIRED");
  return activateIndexGeneration(tx, s, indexId, options);
}
