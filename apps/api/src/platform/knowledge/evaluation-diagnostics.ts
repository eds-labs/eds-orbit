import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { compareEvaluationRuns } from "../../../../../packages/knowledge/src/evaluation-comparison.ts";
import {
  eligiblePassages,
  HYBRID_EVALUATION_RANKING,
} from "../../../../../packages/knowledge/src/index.ts";
import {
  languageCode,
  type Scope,
} from "../../../../../packages/schemas/src/index.ts";
import { data, DomainError, entity, hash } from "../shared.ts";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";

const casesSchema = z.object({
  id: z.string().min(1).max(120),
  query: z.string().min(1).max(2000),
  language: languageCode.default("en"),
  purpose: z.enum(["public", "internal"]).default("public"),
  at: z.iso.datetime({ offset: true }).optional(),
  expectedChunkIds: z.array(z.string()).max(100),
  forbiddenChunkIds: z.array(z.string()).max(100).default([]),
});
const rankingSchema = z.object({
  id: z.string().max(120),
  rank: z.int().min(0),
  forbiddenHits: z.int().min(0),
  kind: z.enum(["positive", "negative"]).optional(),
  retrievedChunks: z
    .array(z.object({ id: z.uuid(), score: z.number() }))
    .max(10)
    .optional(),
  latencyMs: z.number().nonnegative().optional(),
  candidateRanks: z
    .object({
      lexical: z.int().min(0),
      semantic: z.int().min(0),
      fused: z.int().min(0),
    })
    .optional(),
});
type Ranking = z.infer<typeof rankingSchema>;
type EvaluationCase = z.infer<typeof casesSchema>;

const rankingMetricsSchema = z.object({
  answered: z.int(),
  recallAt5: z.number(),
  recallAt10: z.number(),
  mrr: z.number(),
  ndcgAt10: z.number(),
  negativeCases: z.int(),
  negativePassed: z.int(),
  forbiddenHits: z.int(),
  latencyMs: z.object({
    p50: z.number().nullable(),
    p95: z.number().nullable(),
  }),
});

const metricsSchema = z.object({
  passed: z.boolean(),
  provenance: z.string().max(40).optional(),
  datasetVersion: z.string().max(120).optional(),
  executedAt: z.string().max(40).optional(),
  cases: z.int().optional(),
  answered: z.int().optional(),
  recallAt5: z.number().optional(),
  recallAt10: z.number().optional(),
  mrr: z.number().optional(),
  ndcgAt10: z.number().optional(),
  forbiddenHits: z.int().optional(),
  negativeCases: z.int().optional(),
  negativePassed: z.int().optional(),
  providerCostMicros: z.string().max(30).optional(),
  embeddingCostMicros: z.string().max(30).optional(),
  evaluationCostMicros: z.string().max(30).optional(),
  manifestHash: z.string().max(128).optional(),
  eligibilityFingerprint: z.string().max(128).nullish(),
  datasetHash: z.string().max(128).optional(),
  datasetFingerprint: z.string().max(128).nullish(),
  datasetRole: z.enum(["acceptance", "development"]).optional(),
  rankingMode: z.string().max(80).optional(),
  benchmark: z
    .object({
      cosine: rankingMetricsSchema,
      lexical: rankingMetricsSchema,
      hybrid: rankingMetricsSchema,
    })
    .optional(),
  evaluationAt: z.string().max(40).optional(),
  profile: z.string().max(120).optional(),
  model: z.string().max(100).optional(),
  dimensions: z.int().optional(),
  retrieverVersion: z.string().max(120).optional(),
  latencyMs: z
    .object({ p50: z.number().nullable(), p95: z.number().nullable() })
    .optional(),
  durationMs: z.number().optional(),
  indexBuildDurationMs: z.number().nullish(),
  storedVectorBytes: z.string().max(30).optional(),
});

function ranked(raw: unknown) {
  const evaluation = raw as { results?: unknown } | null;
  return Array.isArray(evaluation?.results)
    ? evaluation.results.slice(0, 1000).flatMap((row) => {
        const parsed = rankingSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
}

function casesOf(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 120).flatMap((row) => {
    const parsed = casesSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

function resultStatus(row: Ranking, kind: Ranking["kind"]) {
  if (row.forbiddenHits > 0) return "forbidden_hit";
  if (kind === "negative") return "passed";
  if (row.rank > 0) return "passed";
  return kind === "positive" ? "missed" : "unknown";
}

/** Old runs supply kind via their saved labels. Rank zero alone proves nothing. */
export function evaluationSummary(raw: unknown, savedCases?: unknown) {
  const metrics = metricsSchema.safeParse(raw);
  if (!metrics.success) return null;
  const labels = new Map(
    casesOf(savedCases).map((test) => [
      test.id,
      test.expectedChunkIds.length
        ? ("positive" as const)
        : ("negative" as const),
    ]),
  );
  const results = ranked(raw).map((row) => {
    const kind = row.kind ?? labels.get(row.id);
    return {
      id: row.id,
      rank: row.rank,
      forbiddenHits: row.forbiddenHits,
      kind: kind ?? null,
      outcome: resultStatus(row, kind),
    };
  });
  return {
    ...metrics.data,
    negativeCases:
      metrics.data.negativeCases ??
      (labels.size
        ? [...labels.values()].filter((kind) => kind === "negative").length
        : null),
    negativePassed:
      metrics.data.negativePassed ??
      (labels.size
        ? results.filter(
            (row) => row.kind === "negative" && row.outcome === "passed",
          ).length
        : null),
    missedCases: results
      .filter(
        (row) => row.outcome === "missed" || row.outcome === "forbidden_hit",
      )
      .slice(0, 50)
      .map(({ id, rank, forbiddenHits }) => ({ id, rank, forbiddenHits })),
    unclassifiedRankZero: results.filter((row) => row.outcome === "unknown")
      .length,
  };
}

/** The generic project collection and export may be opened by viewers. */
export function publicEvaluationRun(row: RunRow) {
  const view = runView(row);
  const evaluation = view.evaluation && {
    passed: view.evaluation.passed,
    recallAt10: view.evaluation.recallAt10,
    mrr: view.evaluation.mrr,
    forbiddenHits: view.evaluation.forbiddenHits,
    executedAt: view.evaluation.executedAt,
  };
  return {
    ...row,
    data: {
      indexId: view.indexId,
      status: view.status,
      origin: view.origin,
      datasetVersion: view.datasetVersion,
      caseCount: view.cases,
      completedAt: view.completedAt,
      evaluation,
    },
  };
}

export const evaluationRunPage = z
  .object({
    cursor: z.uuid().optional(),
    indexId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

export const evaluationRunInput = z
  .object({
    runId: z.uuid(),
    offset: z.coerce.number().int().min(0).max(120).default(0),
    outcome: z.enum(["all", "passed", "failed"]).default("all"),
  })
  .strict();

export const evaluationCaseInput = z
  .object({
    runId: z.uuid(),
    caseId: z.string().min(1).max(120),
    referenceOffset: z.coerce.number().int().min(0).max(90).optional(),
  })
  .strict();

export const evaluationBenchmarkInput = z
  .object({
    baselineRunId: z.uuid(),
    candidateRunId: z.uuid(),
  })
  .strict();

const benchmarkMetrics = metricsSchema
  .required({
    manifestHash: true,
    evaluationAt: true,
    datasetRole: true,
    rankingMode: true,
    profile: true,
    answered: true,
    negativeCases: true,
    negativePassed: true,
    recallAt5: true,
    recallAt10: true,
    mrr: true,
    ndcgAt10: true,
    forbiddenHits: true,
    latencyMs: true,
  })
  .extend({
    datasetFingerprint: z.string().min(1).max(128),
    eligibilityFingerprint: z.string().min(1).max(128),
    provenance: z.enum(["synthetic_test", "live"]),
    latencyMs: z.object({ p50: z.number(), p95: z.number() }),
  });

export async function getEvaluationBenchmark(
  tx: DbTx,
  scope: Scope,
  input: z.output<typeof evaluationBenchmarkInput>,
) {
  authorize(scope, PROJECT_OWN);
  const runs = await Promise.all([
    entity(tx, scope, "index_evaluations", input.baselineRunId),
    entity(tx, scope, "index_evaluations", input.candidateRunId),
  ]);
  const [baseline, candidate] = runs.map((run) =>
    benchmarkMetrics.safeParse(data(run).evaluation),
  );
  if (!baseline?.success || !candidate?.success)
    throw new DomainError("EVALUATION_COMPARISON_PROVENANCE_REQUIRED", 409);
  try {
    return compareEvaluationRuns(baseline.data, candidate.data);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith("EVALUATION_RUNS_INCOMPARABLE:")
    )
      throw new DomainError("EVALUATION_RUNS_INCOMPARABLE", 409);
    throw error;
  }
}

function runMetrics({
  missedCases: _legacyMisses,
  ...metrics
}: NonNullable<ReturnType<typeof evaluationSummary>>) {
  return metrics;
}

type RunRow = Awaited<ReturnType<typeof entity>>;
function evaluationSearchMode(rankingMode: unknown) {
  return rankingMode === HYBRID_EVALUATION_RANKING
    ? "hybrid_rrf"
    : "vector_cosine_exact";
}

function runView(row: RunRow) {
  const value = data(row);
  const summary = evaluationSummary(value.evaluation, value.cases);
  return {
    id: row.id,
    indexId: String(value.indexId),
    createdAt: row.createdAt,
    completedAt:
      typeof value.completedAt === "string" ? value.completedAt : null,
    status: String(value.status),
    origin: value.origin === "generated" ? "generated" : "supplied",
    datasetRole: value.datasetRole ?? null,
    datasetVersion: String(value.datasetVersion),
    cases: Array.isArray(value.cases) ? value.cases.length : 0,
    searchMode: evaluationSearchMode(summary?.rankingMode),
    evaluation: summary && runMetrics(summary),
  };
}

export async function listEvaluationRuns(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof evaluationRunPage>,
) {
  authorize(scope, PROJECT_OWN);
  const scopeFilter = {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    kind: "index_evaluations",
    ...(args.indexId && { data: { path: ["indexId"], equals: args.indexId } }),
  };
  if (
    args.cursor &&
    !(await tx.entity.findFirst({
      where: { ...scopeFilter, id: args.cursor },
      select: { id: true },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);
  const rows = await tx.entity.findMany({
    where: scopeFilter,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(args.cursor && { cursor: { id: args.cursor }, skip: 1 }),
    take: args.limit + 1,
  });
  return {
    items: rows.slice(0, args.limit).map(runView),
    nextCursor: rows.length > args.limit ? rows[args.limit - 1]!.id : null,
  };
}

function caseKind(test: EvaluationCase) {
  return test.expectedChunkIds.length ? "positive" : "negative";
}

export async function getEvaluationRun(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof evaluationRunInput>,
) {
  authorize(scope, PROJECT_OWN);
  const row = await entity(tx, scope, "index_evaluations", args.runId);
  const value = data(row);
  const results = new Map(
    ranked(value.evaluation).map((result) => [result.id, result]),
  );
  const cases = casesOf(value.cases)
    .map((test) => {
      const result = results.get(test.id);
      const kind = caseKind(test);
      return {
        id: test.id,
        language: test.language,
        purpose: test.purpose,
        kind,
        rank: result?.rank || null,
        forbiddenHits: result?.forbiddenHits ?? null,
        outcome: result ? resultStatus(result, kind) : "not_recorded",
      };
    })
    .filter(
      (test) =>
        args.outcome === "all" ||
        (args.outcome === "passed"
          ? test.outcome === "passed"
          : test.outcome === "missed" || test.outcome === "forbidden_hit"),
    );
  const next = args.offset + 20;
  return {
    ...runView(row),
    items: cases.slice(args.offset, next),
    nextOffset: next < cases.length ? next : null,
  };
}

type Reference = {
  id: string;
  sourceId: string;
  sourceName: string | null;
  documentId: string;
  documentVersionId: string;
  language: string;
  title: string;
  heading: string;
  snippet: string;
};

async function currentReferences(
  tx: DbTx,
  scope: Scope,
  ids: string[],
  at: Date,
  purpose: "internal" | "public",
  includeText: boolean,
  consumer?: string,
) {
  const safeIds = [
    ...new Set(ids.filter((id) => z.uuid().safeParse(id).success)),
  ];
  if (!safeIds.length) return new Map<string, Reference>();
  const chunks = await tx.knowledgeChunk.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      id: { in: safeIds },
    },
    select: { id: true, language: true },
  });
  const byLanguage = new Map<string, string[]>();
  for (const chunk of chunks) {
    const group = byLanguage.get(chunk.language) ?? [];
    group.push(chunk.id);
    byLanguage.set(chunk.language, group);
  }
  if (!byLanguage.size) return new Map<string, Reference>();
  const queries = [...byLanguage].map(
    ([language, chunkIds]) => Prisma.sql`
    SELECT c.id, d."sourceId", d.id AS "documentId", v.id AS "documentVersionId", c.language,
           LEFT(v.title, ${includeText ? 160 : 60}::int) AS title,
           LEFT(c.heading, ${includeText ? 120 : 40}::int) AS heading,
           LEFT(s.data->>'name', ${includeText ? 160 : 60}::int) AS "sourceName",
           LEFT(c.text, ${includeText ? 320 : 0}::int) AS snippet
    ${eligiblePassages(scope, { at, language, purpose, forModel: true, consumer })}
    AND c.id IN (${Prisma.join(chunkIds.map((id) => Prisma.sql`${id}::uuid`))})
  `,
  );
  const references = await tx.$queryRaw<Reference[]>(
    Prisma.join(queries, " UNION ALL "),
  );
  return new Map(references.map((result) => [result.id, result]));
}

export async function getEvaluationCase(
  tx: DbTx,
  scope: Scope,
  args: z.output<typeof evaluationCaseInput>,
  includeText = false,
) {
  authorize(scope, PROJECT_OWN);
  const value = data(await entity(tx, scope, "index_evaluations", args.runId));
  const test = casesOf(value.cases).find(
    (candidate) => candidate.id === args.caseId,
  );
  if (!test) throw new DomainError("NOT_FOUND", 404);
  const trace = ranked(value.evaluation).find(
    (candidate) => candidate.id === test.id,
  );
  const retrieved = trace?.retrievedChunks;
  const targets = [...test.expectedChunkIds, ...test.forbiddenChunkIds];
  const ids = [...targets, ...(retrieved?.map((row) => row.id) ?? [])];
  const now = new Date();
  const consumer =
    value.evaluation?.rankingMode === HYBRID_EVALUATION_RANKING
      ? "marketing"
      : undefined;
  const readable = await currentReferences(
    tx,
    scope,
    ids,
    now,
    "internal",
    includeText,
    consumer,
  );
  const availableForPurpose =
    test.purpose === "public"
      ? await currentReferences(tx, scope, ids, now, "public", false, consumer)
      : readable;
  const canShowQuestion =
    targets.length > 0 && targets.every((id) => readable.has(id));
  const kind = caseKind(test);
  const reference = (id: string) => {
    const current = readable.get(id);
    return (
      current && {
        ...current,
        eligibleForCaseNow:
          current.language === test.language && availableForPurpose.has(id),
      }
    );
  };
  const expected = test.expectedChunkIds.flatMap((id) => {
    const item = reference(id);
    return item ? [item] : [];
  });
  const forbidden = test.forbiddenChunkIds.flatMap((id) => {
    const item = reference(id);
    return item ? [{ ...item, snippet: "" }] : [];
  });
  const matches = (retrieved ?? []).flatMap((row, i) => {
    const item = reference(row.id);
    return item
      ? [
          {
            ...item,
            rank: i + 1,
            ...(value.evaluation?.rankingMode === HYBRID_EVALUATION_RANKING
              ? { rankingScore: row.score }
              : { vectorScore: row.score }),
          },
        ]
      : [];
  });
  const offset = args.referenceOffset ?? 0;
  const next = offset + 10;
  return {
    id: test.id,
    kind,
    language: test.language,
    purpose: test.purpose,
    searchMode: evaluationSearchMode(value.evaluation?.rankingMode),
    evaluationAt: test.at ?? value.evaluation?.evaluationAt ?? null,
    query: includeText && canShowQuestion ? test.query : null,
    referenceFingerprint: canShowQuestion
      ? hash(
          JSON.stringify([
            test.query,
            test.language,
            test.purpose,
            test.at ?? null,
            [...test.expectedChunkIds].sort(),
            [...test.forbiddenChunkIds].sort(),
          ]),
        )
      : null,
    outcome: trace ? resultStatus(trace, kind) : "not_recorded",
    expectedRank: trace?.rank || null,
    ...(trace?.candidateRanks &&
      canShowQuestion && { candidateRanks: trace.candidateRanks }),
    expectedCount: test.expectedChunkIds.length,
    forbiddenCount: test.forbiddenChunkIds.length,
    forbiddenHits: trace?.forbiddenHits ?? null,
    elapsedMs: trace?.latencyMs ?? null,
    rankingRecorded: retrieved !== undefined,
    unavailableReferences: new Set(ids.filter((id) => !readable.has(id))).size,
    expected: expected.slice(offset, next),
    forbidden: forbidden.slice(offset, next),
    nextReferenceOffset:
      next < Math.max(expected.length, forbidden.length) ? next : null,
    retrieved: matches,
  };
}
