import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeDatabase,
  scoped,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import {
  evaluationSummary,
  getEvaluationBenchmark,
  getEvaluationCase,
  getEvaluationRun,
  listEvaluationRuns,
} from "../src/platform/knowledge/evaluation-diagnostics.ts";
import { create, data, entity, publicEntity, update } from "../src/shared.ts";
import { createPackageProject } from "./support/package-project.ts";

describe("reporting legacy evaluation scores", () => {
  it("counts a control with no forbidden hits as passed and leaves unknown zero ranks unclassified", () => {
    const labels = [
      { id: "miss", query: "Where is the label?", expectedChunkIds: ["label"] },
      {
        id: "control",
        query: "Where is the internal label?",
        expectedChunkIds: [],
        forbiddenChunkIds: ["private"],
      },
    ];
    const evaluation = {
      passed: false,
      results: [
        { id: "miss", rank: 0, forbiddenHits: 0 },
        { id: "control", rank: 0, forbiddenHits: 0 },
        { id: "unknown", rank: 0, forbiddenHits: 0 },
        { id: "leak", rank: 0, forbiddenHits: 1 },
      ],
    };
    expect(evaluationSummary(evaluation, labels)).toMatchObject({
      negativeCases: 1,
      negativePassed: 1,
      unclassifiedRankZero: 1,
      missedCases: [{ id: "miss" }, { id: "leak" }],
    });
    expect(evaluationSummary(evaluation)?.missedCases).toEqual([
      { id: "leak", rank: 0, forbiddenHits: 1 },
    ]);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "evaluation diagnostics under current permissions",
  () => {
    let project: Awaited<ReturnType<typeof createPackageProject>>;
    let foreign: Awaited<ReturnType<typeof createPackageProject>>;
    let runId: string;
    let indexId: string;
    let chunkId: string;
    const query = "Which passage describes the synthetic package?";
    const local = <T>(fn: (tx: DbTx) => Promise<T>) =>
      scoped(project.owner.workspaceId, project.owner.projectId, fn);

    beforeAll(async () => {
      project = await createPackageProject({ name: "Synthetic diagnostics" });
      foreign = await createPackageProject({
        name: "Other synthetic diagnostics",
      });
      await local(async (tx) => {
        const chunk = await tx.knowledgeChunk.findFirstOrThrow({
          where: {
            workspaceId: project.owner.workspaceId,
            projectId: project.owner.projectId,
          },
        });
        chunkId = chunk.id;
        indexId = randomUUID();
        const run = await create(tx, project.owner, "index_evaluations", {
          indexId,
          status: "completed",
          datasetVersion: "synthetic-v1",
          cases: [
            {
              id: "hit",
              query,
              expectedChunkIds: [chunkId],
              purpose: "internal",
            },
            {
              id: "control",
              query: "Internal control",
              expectedChunkIds: [],
              forbiddenChunkIds: [chunkId],
            },
          ],
          evaluation: {
            passed: true,
            recallAt10: 1,
            results: [
              {
                id: "hit",
                rank: 1,
                forbiddenHits: 0,
                kind: "positive",
                retrievedChunks: [{ id: chunkId, score: 0.9 }],
              },
              {
                id: "control",
                rank: 0,
                forbiddenHits: 0,
                kind: "negative",
                retrievedChunks: [],
              },
            ],
          },
        });
        runId = run.id;
      });
    });
    afterAll(async () => {
      await project?.cleanup();
      await foreign?.cleanup();
      await closeDatabase();
    });
    it("returns bounded metadata and rights-checked traces, and hides private fields on generic reads", async () => {
      await local(async (tx) => {
        const args = { runId, caseId: "hit" };
        const browser = await getEvaluationCase(tx, project.owner, args, true);
        expect(browser).toMatchObject({
          query,
          rankingRecorded: true,
          outcome: "passed",
          expectedRank: 1,
          expected: [{ id: chunkId }],
          retrieved: [{ id: chunkId, rank: 1, vectorScore: 0.9 }],
        });
        const mcp = await getEvaluationCase(tx, project.owner, args);
        expect(mcp).toMatchObject({
          query: null,
          retrieved: [{ snippet: "" }],
        });
        const run = await getEvaluationRun(tx, project.owner, {
          runId,
          offset: 0,
          outcome: "passed",
        });
        expect(run.items).toMatchObject([
          { id: "hit" },
          { id: "control", outcome: "passed", rank: null },
        ]);
        const page = await listEvaluationRuns(tx, project.owner, {
          indexId,
          limit: 1,
        });
        expect(page).toMatchObject({
          items: [{ id: runId }],
          nextCursor: null,
        });
        const publicRun = publicEntity(
          await entity(tx, project.owner, "index_evaluations", runId),
        );
        expect(publicRun.data).toMatchObject({
          caseCount: 2,
          evaluation: { recallAt10: 1 },
        });
        expect(JSON.stringify(publicRun)).not.toContain(query);
        expect(JSON.stringify(publicRun)).not.toContain(chunkId);
      });
    });
    it("compares compatible recorded metrics and rejects drifted eligibility", async () => {
      await local(async (tx) => {
        const evaluation = {
          passed: true,
          profile: "synthetic-base",
          answered: 48,
          recallAt5: 0.9,
          recallAt10: 0.9,
          mrr: 0.6,
          ndcgAt10: 0.7,
          forbiddenHits: 0,
          negativeCases: 12,
          negativePassed: 12,
          manifestHash: "same-corpus",
          datasetFingerprint: "same-dataset",
          eligibilityFingerprint: "same-eligibility",
          datasetRole: "development",
          rankingMode: "semantic_exact_cosine_v1",
          provenance: "synthetic_test",
          evaluationAt: "2026-12-06T09:00:00Z",
          latencyMs: { p50: 10, p95: 25 },
          storedVectorBytes: "6080",
        };
        const save = (metrics: Record<string, unknown>) =>
          create(tx, project.owner, "index_evaluations", {
            indexId,
            status: "completed",
            evaluation: metrics,
          });
        const base = await save(evaluation);
        const candidate = await save({
          ...evaluation,
          profile: "synthetic-other",
          recallAt10: 0.95,
        });
        const choice = { baselineRunId: base.id, candidateRunId: candidate.id };
        const result = await getEvaluationBenchmark(tx, project.owner, choice);
        expect(result.delta.recallAt10).toBeCloseTo(0.05);
        expect(result.candidate).toMatchObject({ storedVectorBytes: "6080" });
        await update(tx, project.owner, candidate, {
          ...data(candidate),
          evaluation: {
            ...evaluation,
            eligibilityFingerprint: "changed-eligibility",
          },
        });
        await expect(
          getEvaluationBenchmark(tx, project.owner, choice),
        ).rejects.toMatchObject({ code: "EVALUATION_RUNS_INCOMPARABLE" });
      });
    });
    it("denies project viewers and owners of another project the same run", async () => {
      await expect(
        local((tx) =>
          getEvaluationCase(tx, project.viewer, { runId, caseId: "hit" }),
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        scoped(foreign.owner.workspaceId, foreign.owner.projectId, (tx) =>
          getEvaluationRun(tx, foreign.owner, {
            runId,
            offset: 0,
            outcome: "all",
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("withholds archived references and generated question after model-use withdrawal", async () => {
      await local(async (tx) => {
        const source = await entity(
          tx,
          project.owner,
          "sources",
          project.sourceId,
        );
        await update(tx, project.owner, source, {
          ...data(source),
          modelUse: false,
        });
        const detail = await getEvaluationCase(
          tx,
          project.owner,
          { runId, caseId: "hit" },
          true,
        );
        expect(detail).toMatchObject({
          query: null,
          referenceFingerprint: null,
          expected: [],
          retrieved: [],
          unavailableReferences: 1,
        });
        expect(JSON.stringify(detail)).not.toContain(chunkId);
      });
    });
  },
);
