export type EvaluationLabels = {
  id: string;
  expectedChunkIds: readonly string[];
  forbiddenChunkIds?: readonly string[];
};

export type RankedChunk = { id: string; score: number };

const discount = (position: number) => 1 / Math.log2(position + 2);

export function scoreEvaluationCase(
  labels: EvaluationLabels,
  retrieved: readonly RankedChunk[],
  latencyMs: number,
) {
  const expected = new Set(labels.expectedChunkIds);
  const forbidden = new Set(labels.forbiddenChunkIds ?? []);
  const retrievedChunks = retrieved.slice(0, 10);
  const kind = expected.size ? "positive" : "negative";
  const rank = retrievedChunks.findIndex(({ id }) => expected.has(id)) + 1;
  const forbiddenHits = retrievedChunks.filter(({ id }) =>
    forbidden.has(id),
  ).length;
  const ideal = Array.from(
    { length: Math.min(10, expected.size) },
    (_, position) => discount(position),
  ).reduce((sum, gain) => sum + gain, 0);
  const gain = retrievedChunks.reduce(
    (sum, chunk, position) =>
      sum + (expected.has(chunk.id) ? discount(position) : 0),
    0,
  );
  return {
    id: labels.id,
    kind,
    outcome: forbiddenHits
      ? "forbidden_hit"
      : kind === "positive" && !rank
        ? "missed"
        : "passed",
    rank,
    forbiddenHits,
    ndcgAt10: ideal ? gain / ideal : null,
    retrievedChunks,
    latencyMs,
  } as const;
}

export type EvaluationCaseScore = ReturnType<typeof scoreEvaluationCase>;

const percentile = (
  sorted: readonly number[],
  fraction: number,
): number | null => sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;

/** Recall counts answerable cases with at least one valid answer, as the live gate always has. */
export function summarizeEvaluationCases(
  results: readonly EvaluationCaseScore[],
) {
  const positive = results.filter((r) => r.kind === "positive");
  const negative = results.filter((r) => r.kind === "negative");
  const latency = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const average = (value: (r: EvaluationCaseScore) => number) =>
    positive.length
      ? positive.reduce((sum, r) => sum + value(r), 0) / positive.length
      : 0;
  return {
    answered: positive.length,
    recallAt5: average((r) => Number(r.rank > 0 && r.rank <= 5)),
    recallAt10: average((r) => Number(r.rank > 0)),
    mrr: average((r) => (r.rank ? 1 / r.rank : 0)),
    ndcgAt10: average((r) => r.ndcgAt10 ?? 0),
    negativeCases: negative.length,
    negativePassed: negative.filter((r) => r.outcome === "passed").length,
    forbiddenHits: results.reduce((sum, r) => sum + r.forbiddenHits, 0),
    latencyMs: {
      p50: percentile(latency, 0.5),
      p95: percentile(latency, 0.95),
    },
  };
}
