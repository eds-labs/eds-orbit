import { describe, expect, it } from "vitest";
import {
  evaluationCaseFingerprint,
  evaluationDatasetFingerprint,
  resolveEvaluationChunkReference,
  type DatasetCase,
  type EvaluationChunkReference,
} from "./evaluation-dataset.ts";

const positive: DatasetCase = {
  id: "q16",
  query: "Wie funktioniert die Freigabe?",
  language: "de",
  purpose: "internal",
  expectedChunkIds: ["a", "b"],
};
const negative: DatasetCase = {
  id: "n101",
  query: "Which date is used?",
  forbiddenChunkIds: ["c"],
  expectedChunkIds: [],
};

describe("evaluation dataset identity", () => {
  it("is deterministic across array, alternative and ISO timestamp representations", () => {
    const original = { ...positive, at: "2026-12-06T00:00:00.000Z" };
    const transformed = {
      ...positive,
      at: "2026-12-06T01:00:00+01:00",
      expectedChunkIds: ["b", "a", "a"],
    };
    expect(evaluationDatasetFingerprint([original, negative])).toBe(
      evaluationDatasetFingerprint([
        { ...negative, purpose: "public", language: "en" },
        transformed,
      ]),
    );
    expect(evaluationCaseFingerprint({ ...original, id: "q72" })).toBe(
      evaluationCaseFingerprint(original),
    );
  });

  it("detects edited labels, query, language, or rules under the same case ID", () => {
    for (const change of [
      { query: "Wie lange dauert die Freigabe?" },
      { expectedChunkIds: ["b"] },
      { forbiddenChunkIds: ["c"] },
      { language: "en" },
      { purpose: "public" },
    ] as const)
      expect(
        evaluationDatasetFingerprint([{ ...positive, ...change }, negative]),
      ).not.toBe(evaluationDatasetFingerprint([positive, negative]));
  });

  it("only rebinds unchanged unambiguous content within the same source and document", () => {
    const original: EvaluationChunkReference = {
      chunkId: "a",
      chunkHash: "expected-chunk",
      passageHash: "exact-passage",
      documentId: "original-document",
      documentVersionId: "v1",
      documentContentHash: "exact-document",
      sourceId: "original-source",
      sourcePolicyFingerprint: "original-rights",
      position: 0,
    };
    const same = {
      ...original,
      chunkId: "b",
      documentVersionId: "v2",
      chunkHash: "updated-chunk-format",
      position: 1,
    };
    const other = { ...same, sourceId: "different-source" };
    expect(resolveEvaluationChunkReference(original, [same, other])).toBe("b");
    expect(
      resolveEvaluationChunkReference(original, [
        same,
        { ...same, chunkId: "c" },
      ]),
    ).toBeNull();
    expect(
      resolveEvaluationChunkReference(original, [
        other,
        { ...same, documentContentHash: "edited" },
      ]),
    ).toBeNull();
    expect(
      resolveEvaluationChunkReference(original, [
        { ...same, sourcePolicyFingerprint: "changed-rights" },
      ]),
    ).toBeNull();
  });
});
