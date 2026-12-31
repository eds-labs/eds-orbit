import { Prisma, type DbTx } from "@orbit/db";
import { randomUUID } from "node:crypto";
import { hash, servesConsumer, validateVector } from "./algorithms.js";
import {
  scoreEvaluationCase,
  summarizeEvaluationCases,
  type EvaluationCaseScore,
} from "./evaluation-metrics.js";
import { exactCosinePassages, rankPassages } from "./passages.js";
import {
  EMBEDDING_PROFILE,
  RETRIEVER_VERSION,
  CHUNK_VERSION,
  HYBRID_EVALUATION_RANKING,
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

/** Fingerprint effective rights at a cutoff. A refetch within the same eligibility window is a no-op. */
async function indexEligibility(tx: DbTx, s: Scope, at: Date) {
  const versions = await tx.$queryRaw<
    {
      id: string;
      authority: string;
      audiences: unknown;
      usable: boolean;
      public: boolean;
    }[]
  >`
    SELECT v.id,src.data->>'authority' AS authority,src.data->'audiences' AS audiences,
      (v."validFrom"<=${at} AND (v."validUntil" IS NULL OR v."validUntil">${at})
        AND v."fetchedAt"+((src.data->>'maxAgeHours')::double precision*interval '1 hour')>${at}) AS usable,
      (src.data->>'publicUse'='true' AND (src.data->>'embargoUntil' IS NULL
        OR (src.data->>'embargoUntil')::timestamptz<=${at})) AS public
    FROM "DocumentVersion" v
    JOIN "KnowledgeDocument" d ON d.id=v."documentId" AND d."workspaceId"=v."workspaceId" AND d."projectId"=v."projectId"
    JOIN "Entity" src ON src.id=d."sourceId" AND src."workspaceId"=d."workspaceId" AND src."projectId"=d."projectId"
    WHERE v."workspaceId"=${s.workspaceId}::uuid AND v."projectId"=${s.projectId}::uuid
      AND v.state='active' AND d."activeVersionId"=v.id AND src.kind='sources' AND src.data->>'status'='active'
      AND src.data->>'modelUse'='true' AND src.data->>'authority' IN ('official','website','research')
      AND v."sourceGeneration"=(src.data->>'generation')::int
      AND EXISTS (SELECT 1 FROM "KnowledgeChunk" c WHERE c."workspaceId"=v."workspaceId" AND c."projectId"=v."projectId" AND c."documentVersionId"=v.id)
    ORDER BY v.id
  `;
  return hash(
    JSON.stringify(
      versions.map((v) => [
        v.id,
        v.authority,
        v.usable,
        v.usable && v.public,
        servesConsumer(v.audiences as string[] | null, "marketing"),
      ]),
    ),
  );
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
  const evaluation = input.evaluation as {
    passed?: unknown;
    provenance?: unknown;
    rankingMode?: unknown;
  } | null;
  const legacyLive =
    evaluation?.provenance === "live" &&
    evaluation.rankingMode !== HYBRID_EVALUATION_RANKING;
  const phase: IndexPhase =
    input.state === "active"
      ? "active"
      : input.state === "retired"
        ? "retired"
        : !input.corpusCurrent
          ? "corpus_changed"
          : input.state === "evaluated"
            ? legacyLive
              ? "ready_for_evaluation"
              : "evaluated"
            : input.embeddedChunks < input.chunks
              ? "embedding"
              : evaluation && evaluation.passed !== true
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
  >`SELECT i.id, count(e.id)::int AS embedded FROM "KnowledgeIndex" i CROSS JOIN LATERAL jsonb_array_elements(i.manifest) m JOIN "ChunkEmbedding" e ON e."chunkId"=(m->>'chunkId')::uuid AND e.profile=i.profile AND e.model=i.model AND e.dimensions=i.dimensions AND e."indexGeneration"=i.generation AND e."workspaceId"=i."workspaceId" AND e."projectId"=i."projectId" WHERE i."workspaceId"=${s.workspaceId}::uuid AND i."projectId"=${s.projectId}::uuid AND jsonb_typeof(i.manifest)='array' GROUP BY i.id`;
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
/** Find an already-paid candidate that can be reevaluated without rebuilding it. */
export async function failedIndexForReevaluation(
  tx: DbTx,
  s: Scope,
  profile: string,
) {
  const corpus = await manifest(tx, s);
  const target = await tx.knowledgeIndex.findFirst({
    where: {
      ...where(s),
      profile,
      state: "building",
      manifestHash: hash(JSON.stringify(corpus)),
      evaluation: { path: ["passed"], equals: false },
    },
    orderBy: { generation: "desc" },
  });
  return target && (await hasCompleteEmbeddings(tx, s, target, corpus))
    ? target
    : null;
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
  options: { forEvaluation?: boolean } = {},
) {
  const index = await selectedIndex(tx, s, indexId);
  if (
    index.state !== "building" &&
    !(options.forEvaluation && index.state === "evaluated")
  )
    throw new KnowledgeError(
      options.forEvaluation ? "INDEX_NOT_EVALUATABLE" : "INDEX_NOT_BUILDING",
    );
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
  index: {
    profile: string;
    model: string;
    dimensions: number;
    generation: number;
  },
  rows: ManifestItem[],
) {
  const count = await tx.chunkEmbedding.count({
    where: {
      ...where(s),
      profile: index.profile,
      model: index.model,
      dimensions: index.dimensions,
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
  receiptId?: string,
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
  const written: string[] = [];
  for (const item of vectors) {
    if (!ids.has(item.chunkId)) throw new KnowledgeError("CHUNK_UNAVAILABLE");
    const vector = validateVector(item.vector, index.dimensions);
    const inserted =
      await tx.$executeRaw`INSERT INTO "ChunkEmbedding" (id,"workspaceId","projectId","chunkId",profile,model,dimensions,"indexGeneration",vector) VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${item.chunkId}::uuid,${index.profile},${index.model},${index.dimensions},${index.generation},${vector}::vector) ON CONFLICT ("chunkId",profile,"indexGeneration") DO NOTHING`;
    if (inserted) written.push(item.chunkId);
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
    ...(receiptId && written.length > 0 && { receiptId, chunkIds: written }),
  });
  return { indexId, stored, total: corpus.length };
}
/**
 * Copy previously paid embeddings for exactly the same provider input, from
 * the same source and document. Check the target manifest under the project
 * lock and only read rows tied to an original settled build batch.
 */
export async function reuseIndexEmbeddings(
  tx: DbTx,
  s: Scope,
  indexId: string,
  chunkIds: readonly string[],
) {
  if (!chunkIds.length || chunkIds.length > 32)
    throw new KnowledgeError("INVALID_INDEX_BATCH");
  const index = await assertIndexCorpusCurrent(tx, s, indexId);
  const reused = await tx.$queryRaw<{ receiptId: string }[]>`
    WITH target AS (
      SELECT c.id,c.text,c."chunkHash",v."documentId"
      FROM "KnowledgeChunk" c JOIN "DocumentVersion" v ON v.id=c."documentVersionId"
        AND v."workspaceId"=c."workspaceId" AND v."projectId"=c."projectId"
      WHERE c."workspaceId"=${s.workspaceId}::uuid AND c."projectId"=${s.projectId}::uuid
        AND c.id=ANY(${(index.manifest as unknown as ManifestItem[]).filter((m) => chunkIds.includes(m.chunkId)).map((m) => m.chunkId)}::uuid[])
    ), paid AS (
      SELECT b.id AS "receiptId",prior.generation,prior.profile,prior.model,prior.dimensions,member.id AS "chunkId"
      FROM "AuditEvent" a
      JOIN "KnowledgeIndex" prior ON prior.id::text=a."resourceId"
        AND prior."workspaceId"=a."workspaceId" AND prior."projectId"=a."projectId"
      JOIN "BudgetReservation" b ON b.id::text=a.metadata->>'receiptId'
        AND b."workspaceId"=a."workspaceId" AND b."projectId"=a."projectId"
        AND b.category='reindex' AND b.state='settled' AND b."settledMicros">0
        AND starts_with(b.key,b."projectId"::text||':index:'||prior.id::text||':build:')
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.metadata->'chunkIds','[]')) member(id)
      WHERE a."workspaceId"=${s.workspaceId}::uuid AND a."projectId"=${s.projectId}::uuid
        AND a.action='knowledge.index_batch_attached' AND prior.generation<${index.generation}
        AND prior.profile=${index.profile} AND prior.model=${index.model} AND prior.dimensions=${index.dimensions}
        AND prior."transformVersion"=${index.transformVersion}
    ), matching AS (
      SELECT DISTINCT ON (t.id) t.id,p."receiptId",e.vector
      FROM target t
      JOIN "DocumentVersion" v ON v."documentId"=t."documentId"
        AND v."workspaceId"=${s.workspaceId}::uuid AND v."projectId"=${s.projectId}::uuid
      JOIN "KnowledgeChunk" c ON c."documentVersionId"=v.id
        AND c."workspaceId"=v."workspaceId" AND c."projectId"=v."projectId"
        AND c."chunkHash"=t."chunkHash" AND c.text=t.text
      JOIN paid p ON p."chunkId"=c.id::text
      JOIN "ChunkEmbedding" e ON e."chunkId"=c.id
        AND e."workspaceId"=c."workspaceId" AND e."projectId"=c."projectId"
        AND e."indexGeneration"=p.generation AND e.profile=p.profile AND e.model=p.model AND e.dimensions=p.dimensions
      ORDER BY t.id,p.generation DESC,p."receiptId"
    ), inserted AS (
      INSERT INTO "ChunkEmbedding" (id,"workspaceId","projectId","chunkId",profile,model,dimensions,"indexGeneration",vector)
      SELECT gen_random_uuid(),${s.workspaceId}::uuid,${s.projectId}::uuid,id,${index.profile},${index.model},${index.dimensions},${index.generation},vector
      FROM matching ON CONFLICT ("chunkId",profile,"indexGeneration") DO NOTHING
      RETURNING "chunkId"
    )
    SELECT m."receiptId" FROM inserted i JOIN matching m ON m.id=i."chunkId"
  `;
  if (reused.length)
    await auditIndex(tx, s, "knowledge.index_embeddings_reused", index.id, {
      chunks: reused.length,
      receipts: [...new Set(reused.map((r) => r.receiptId))],
    });
  return reused.length;
}

async function reuseReceipts(tx: DbTx, s: Scope, indexId: string) {
  const events = await tx.auditEvent.findMany({
    where: {
      ...where(s),
      resourceId: indexId,
      action: "knowledge.index_embeddings_reused",
    },
    select: { metadata: true },
  });
  const ids = [
    ...new Set(
      events.flatMap(
        ({ metadata }) => (metadata as { receipts: string[] }).receipts,
      ),
    ),
  ];
  if (!ids.length) return [];
  const receipts = await tx.budgetReservation.findMany({
    where: {
      ...where(s),
      id: { in: ids },
      category: "reindex",
      state: "settled",
      settledMicros: { gt: 0n },
    },
    select: { id: true },
  });
  if (receipts.length !== ids.length)
    throw new KnowledgeError("INDEX_EVALUATION_RECEIPTS_UNAVAILABLE");
  return ids.sort();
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
    /** Query text is required for every live evaluation. */
    query?: string;
    queryVector: number[];
    expectedChunkIds: string[];
    forbiddenChunkIds?: string[];
    language?: string;
    purpose?: "public" | "internal";
    at?: Date;
  }[];
};
/** Evaluate the production passage ranker and both baselines at a common cutoff. */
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
    (input.datasetFingerprint !== undefined &&
      !/^[a-f0-9]{64}$/.test(input.datasetFingerprint)) ||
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
  let embeddingCost = 0n,
    evaluationCost = 0n;
  const reusedEmbeddingReceipts =
    input.provenance === "live" ? await reuseReceipts(tx, s, index.id) : [];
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
      (!reusedEmbeddingReceipts.length &&
        !receipts.some(
          (r) =>
            r.category === "reindex" &&
            r.key.startsWith(s.projectId + ":index:" + index.id + ":build:"),
        )) ||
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
      if (receipt.category === "reindex")
        embeddingCost += receipt.settledMicros!;
      else evaluationCost += receipt.settledMicros!;
    }
    if (embeddingCost + evaluationCost <= 0n)
      throw new KnowledgeError("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
  }
  const hybrid = input.cases.every(
    (c) => c.query?.trim() && c.query.length <= 2000,
  );
  if (
    !hybrid &&
    (input.provenance === "live" ||
      input.cases.some((c) => c.query !== undefined))
  )
    throw new KnowledgeError("EVALUATION_QUERY_TEXT_REQUIRED");
  const results: (EvaluationCaseScore & {
    candidateRanks?: { lexical: number; semantic: number; fused: number };
  })[] = [];
  const lexicalResults: EvaluationCaseScore[] = [];
  const vectorResults: EvaluationCaseScore[] = [];
  for (const c of input.cases) {
    const at = c.at ?? evaluationAt;
    if (!Number.isFinite(at.getTime()))
      throw new KnowledgeError("INVALID_INDEX_EVALUATION");
    const rules = {
      at,
      language: c.language ?? "en",
      purpose: c.purpose ?? ("public" as const),
      forModel: true,
      consumer: "marketing",
    };
    if (!hybrid) {
      const vector = validateVector(c.queryVector, index.dimensions);
      const trace = await exactCosinePassages(tx, s, index, rules, vector);
      results.push(scoreEvaluationCase(c, trace.rows, trace.latencyMs));
      continue;
    }
    const trace = (
      await rankPassages(tx, s, index, {
        ...rules,
        query: c.query!,
        queryVector: c.queryVector,
        topK: 10,
        benchmark: true,
      })
    ).benchmark!;
    const expected = new Set(c.expectedChunkIds);
    const rank = (rows: readonly { id: string }[]) =>
      rows.findIndex(({ id }) => expected.has(id)) + 1;
    results.push({
      ...scoreEvaluationCase(c, trace.hybrid.rows, trace.hybrid.latencyMs),
      ...(expected.size > 0 && {
        candidateRanks: {
          lexical: rank(trace.candidates.lexical),
          semantic: rank(trace.candidates.semantic),
          fused: rank(trace.candidates.fused),
        },
      }),
    });
    lexicalResults.push(
      scoreEvaluationCase(c, trace.lexical.rows, trace.lexical.latencyMs),
    );
    vectorResults.push(
      scoreEvaluationCase(c, trace.vector.rows, trace.vector.latencyMs),
    );
  }
  const metrics = summarizeEvaluationCases(results);
  const benchmark = hybrid
    ? {
        cosine: summarizeEvaluationCases(vectorResults),
        lexical: summarizeEvaluationCases(lexicalResults),
        hybrid: metrics,
      }
    : undefined;
  const { answered, recallAt10, forbiddenHits } = metrics;
  const lastBuildBatch = await tx.auditEvent.findFirst({
    where: {
      ...where(s),
      resourceId: index.id,
      action: "knowledge.index_batch_attached",
    },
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
    forbiddenHits === 0 &&
    metrics.negativePassed === metrics.negativeCases &&
    (!benchmark ||
      (benchmark.cosine.forbiddenHits === 0 &&
        benchmark.lexical.forbiddenHits === 0));
  const evaluation = {
    datasetVersion: input.datasetVersion,
    datasetHash: input.datasetFingerprint ?? hash(JSON.stringify(input.cases)),
    datasetFingerprint: input.datasetFingerprint ?? null,
    eligibilityFingerprint: input.eligibilityFingerprint ?? null,
    datasetRole,
    evaluationAt: evaluationAt.toISOString(),
    rankingMode: hybrid
      ? HYBRID_EVALUATION_RANKING
      : "semantic_exact_cosine_v1",
    retrieverVersion: hybrid ? RETRIEVER_VERSION : "semantic_exact_cosine_v1",
    ...(benchmark && {
      benchmark,
      releaseEligibility: await indexEligibility(tx, s, evaluationAt),
    }),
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
      ? Math.max(
          0,
          lastBuildBatch.createdAt.getTime() - index.createdAt.getTime(),
        )
      : null,
    storedVectorBytes: bytes.toString(),
    embeddingCostMicros: embeddingCost.toString(),
    evaluationCostMicros: evaluationCost.toString(),
    providerCostMicros: (embeddingCost + evaluationCost).toString(),
    budgetReservationIds: input.budgetReservationIds ?? [],
    ...(reusedEmbeddingReceipts.length && { reusedEmbeddingReceipts }),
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
    (e.retrieverVersion === RETRIEVER_VERSION ||
      e.retrieverVersion === "hybrid-rrf-v1" ||
      (e.provenance === "synthetic_test" &&
        e.retrieverVersion === "semantic_exact_cosine_v1")) &&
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
  let reused: string[];
  try {
    reused = await reuseReceipts(tx, s, indexId);
  } catch (error) {
    if (
      error instanceof KnowledgeError &&
      error.code === "INDEX_EVALUATION_RECEIPTS_UNAVAILABLE"
    )
      return false;
    throw error;
  }
  if (
    (reused.length || evaluation.reusedEmbeddingReceipts !== undefined) &&
    JSON.stringify(reused) !==
      JSON.stringify(evaluation.reusedEmbeddingReceipts)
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
    (reused.length > 0 ||
      receipts.some(
        (r) => r.category === "reindex" && r.key.startsWith(prefix + "build:"),
      )) &&
    receipts.some(
      (r) =>
        r.category === "reindex_evaluation" &&
        r.key.startsWith(
          prefix + "evaluation:" + evaluation.datasetVersion + ":",
        ),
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
      if (
        e.rankingMode === HYBRID_EVALUATION_RANKING &&
        e.releaseEligibility !== (await indexEligibility(tx, s, at))
      )
        reasons.push("INDEX_EVALUATION_ELIGIBILITY_CHANGED");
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
  if (e.provenance === "live") {
    if (
      e.rankingMode !== HYBRID_EVALUATION_RANKING ||
      e.retrieverVersion !== RETRIEVER_VERSION
    )
      throw new KnowledgeError("INDEX_HYBRID_EVALUATION_REQUIRED");
    if (e.releaseEligibility !== (await indexEligibility(tx, s, new Date())))
      throw new KnowledgeError("INDEX_EVALUATION_ELIGIBILITY_CHANGED");
  }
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
        ? checkpoint.rankingMode !== HYBRID_EVALUATION_RANKING ||
          checkpoint.releaseEligibility !==
            (await indexEligibility(tx, s, new Date())) ||
          !(await hasLiveEvaluationReceipts(tx, s, current.id, checkpoint))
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
