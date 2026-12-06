import { describe, expect, it } from "vitest";
import {
  scoreEvaluationCase,
  summarizeEvaluationCases,
} from "../src/evaluation-metrics.js";
import {
  compareEvaluationRuns,
  type EvaluationBenchmarkRun,
} from "../src/evaluation-comparison.js";

const ranked = (...ids: string[]) =>
  ids.map((id, rank) => ({ id, score: 1 - rank / 10 }));

describe("retrieval evaluation metrics", () => {
  it("counts alternative answers, excludes negative controls from recall, and reports leaks", () => {
    const results = [
      scoreEvaluationCase(
        { id: "positive", expectedChunkIds: ["a", "b"] },
        ranked("x", "b", "a"),
        10,
      ),
      scoreEvaluationCase(
        { id: "late", expectedChunkIds: ["c"] },
        ranked("x", "y", "u", "v", "w", "c"),
        28,
      ),
      scoreEvaluationCase(
        { id: "miss", expectedChunkIds: ["d"] },
        ranked("x"),
        11,
      ),
      scoreEvaluationCase(
        {
          id: "negative",
          expectedChunkIds: [],
          forbiddenChunkIds: ["internal"],
        },
        [],
        4,
      ),
      scoreEvaluationCase(
        { id: "leak", expectedChunkIds: [], forbiddenChunkIds: ["foreign"] },
        ranked("foreign"),
        12,
      ),
    ];
    expect(
      results.map((result) => [result.kind, result.outcome, result.rank]),
    ).toEqual([
      ["positive", "passed", 2],
      ["positive", "passed", 6],
      ["positive", "missed", 0],
      ["negative", "passed", 0],
      ["negative", "forbidden_hit", 0],
    ]);
    const metrics = summarizeEvaluationCases(results);
    expect(metrics).toMatchObject({
      answered: 3,
      recallAt5: 1 / 3,
      recallAt10: 2 / 3,
      negativeCases: 2,
      negativePassed: 1,
      forbiddenHits: 1,
      latencyMs: { p50: 11, p95: 28 },
    });
    expect(metrics.mrr).toBeCloseTo((1 / 2 + 1 / 6) / 3);
    const dualGain =
      (1 / Math.log2(3) + 1 / Math.log2(4)) / (1 + 1 / Math.log2(3));
    expect(metrics.ndcgAt10).toBeCloseTo((dualGain + 1 / Math.log2(7)) / 3);
  });

  it("compares changed rankers only on exactly matching benchmark inputs", () => {
    const baseline: EvaluationBenchmarkRun = {
      ...summarizeEvaluationCases([]),
      rankingMode: "lexical",
      provenance: "synthetic_test",
      datasetRole: "development",
      profile: "same-corpus-small",
      manifestHash: "corpus-a",
      datasetFingerprint: "dataset-a",
      eligibilityFingerprint: "eligibility-a",
      evaluationAt: "2026-12-06T00:00:00.000Z",
    };
    expect(
      compareEvaluationRuns(baseline, { ...baseline, rankingMode: "hybrid" })
        .delta,
    ).toMatchObject({
      recallAt10: 0,
      forbiddenHits: 0,
    });
    for (const [field, value] of [
      ["manifestHash", "corpus-b"],
      ["datasetFingerprint", "dataset-b"],
      ["eligibilityFingerprint", "eligibility-b"],
      ["datasetRole", "acceptance"],
      ["provenance", "live"],
      ["evaluationAt", "2026-12-07T00:00:00.000Z"],
    ] as const)
      expect(() =>
        compareEvaluationRuns(baseline, { ...baseline, [field]: value }),
      ).toThrow(`EVALUATION_RUNS_INCOMPARABLE: ${field}`);
  });
});
