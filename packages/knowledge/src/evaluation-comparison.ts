import type { summarizeEvaluationCases } from "./evaluation-metrics.js";

export type EvaluationBenchmarkRun = ReturnType<
  typeof summarizeEvaluationCases
> & {
  manifestHash: string;
  datasetFingerprint: string;
  eligibilityFingerprint: string;
  evaluationAt: string;
  /** Identifies both the suite's intended use and the evidence actually available. */
  datasetRole: "development" | "acceptance";
  provenance: "synthetic_test" | "live";
  rankingMode: string;
  profile: string;
};

/** Compare named runs only when their labels, corpus, and temporal rules are directly comparable. */
export function compareEvaluationRuns(
  baseline: EvaluationBenchmarkRun,
  candidate: EvaluationBenchmarkRun,
) {
  const identity = [
    "manifestHash",
    "datasetFingerprint",
    "eligibilityFingerprint",
    "evaluationAt",
    "datasetRole",
    "provenance",
    "answered",
    "negativeCases",
  ] as const;
  if (
    !baseline.manifestHash ||
    !baseline.datasetFingerprint ||
    !baseline.eligibilityFingerprint ||
    !baseline.evaluationAt
  )
    throw new Error("EVALUATION_COMPARISON_PROVENANCE_REQUIRED");
  const mismatches = identity.filter(
    (field) => baseline[field] !== candidate[field],
  );
  if (mismatches.length)
    throw new Error(`EVALUATION_RUNS_INCOMPARABLE: ${mismatches.join(", ")}`);

  return {
    baseline,
    candidate,
    delta: {
      recallAt5: candidate.recallAt5 - baseline.recallAt5,
      recallAt10: candidate.recallAt10 - baseline.recallAt10,
      mrr: candidate.mrr - baseline.mrr,
      ndcgAt10: candidate.ndcgAt10 - baseline.ndcgAt10,
      negativePassed: candidate.negativePassed - baseline.negativePassed,
      forbiddenHits: candidate.forbiddenHits - baseline.forbiddenHits,
    },
  };
}
