import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createClient, scoped, type PrismaClient } from "@orbit/db";
import {
  beginIndexBuild,
  attachIndexBatch,
  evaluateIndexGeneration,
  activateIndexGeneration,
  rollbackIndexGeneration,
  getActiveIndex,
  assertActiveEmbeddingProfile,
  listIndexGenerations,
  describeIndexGenerations,
  evaluationChunksNotInIndex,
  indexGenerationPhase,
  retrieve,
  validateEvidence,
  EMBEDDING_PROFILE,
  EMBEDDING_PROFILES,
  hash,
  type Scope,
  type EvidenceData,
  type IndexEvaluationInput,
} from "../src/index.js";
// Changing operations run as the API runs them, with the registered impact
// handlers (WP3.1).
import {
  ingest,
  revokeSource,
  setSourceAudiences,
} from "../../../apps/api/src/platform/knowledge/engine.ts";
const suite =
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL
    ? describe
    : describe.skip;
const LARGE = "openai:text-embedding-3-large:3072:chunk-v1";
suite("isolated index generations / synthetic SQL mechanics only", () => {
  let app: PrismaClient,
    auth: PrismaClient,
    s: Scope,
    publicSource: string,
    privateSource: string,
    publicChunk: string,
    privateChunk: string;
  let smallId: string, largeId: string;
  const run = <T>(fn: Parameters<typeof scoped<T>>[2]) =>
    scoped(s.workspaceId, s.projectId, fn, app);
  const vector = (dimensions: number, position = 0) => {
    const v = Array(dimensions).fill(0);
    v[position] = 1;
    return v;
  };
  const evaluation = (dimensions: number): IndexEvaluationInput => ({
    datasetVersion: "index-mechanics-synthetic-v1",
    provenance: "synthetic_test",
    cases: [
      ...Array.from({ length: 48 }, (_, i) => ({
        id: "positive-" + i,
        query: "INDEXGEN728 fixture",
        queryVector: vector(dimensions),
        expectedChunkIds: [publicChunk],
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: "permission-" + i,
        query: "Internal secret fixture",
        queryVector: vector(dimensions, 1),
        expectedChunkIds: [],
        forbiddenChunkIds: [privateChunk],
      })),
    ],
  });
  beforeAll(async () => {
    app = createClient(process.env.TEST_DATABASE_URL!);
    auth = createClient(process.env.TEST_AUTH_DATABASE_URL!);
    const workspace = await auth.workspace.create({
      data: { name: "Synthetic index generations" },
    });
    const user = await auth.user.create({
      data: {
        id: randomUUID(),
        name: "Synthetic index owner",
        email: randomUUID() + "@example.invalid",
      },
    });
    await auth.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id, role: "owner" },
    });
    const project = await auth.project.create({
      data: {
        workspaceId: workspace.id,
        name: "Synthetic generation tests",
        paused: true,
        mode: "observe",
      },
    });
    s = { workspaceId: workspace.id, projectId: project.id, userId: user.id };
    for (const publicUse of [true, false]) {
      const created = await run((tx) =>
        tx.entity.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            kind: "sources",
            data: {
              name: publicUse ? "Public fixture" : "Internal fixture",
              type: "file",
              status: "active",
              generation: 1,
              publicUse,
              modelUse: true,
              authority: "official",
              maxAgeHours: 720,
              allowedOrigins: [],
              allowedPaths: [],
            },
          },
        }),
      );
      const imported = await run((tx) =>
        ingest(tx, s, {
          sourceId: created.id,
          externalId: randomUUID(),
          title: "INDEXGEN728 fixture",
          text: publicUse
            ? "Public fixture for index generation testing."
            : "Internal secret fixture must not appear in public evaluation.",
          mimeType: "text/plain",
          language: "en",
          validFrom: new Date(Date.now() - 3600000).toISOString(),
          embeddings: [vector(1536, publicUse ? 0 : 1)],
        }),
      );
      const chunk = await run((tx) =>
        tx.knowledgeChunk.findFirstOrThrow({
          where: { documentVersionId: imported.versionId },
        }),
      );
      if (publicUse) {
        publicSource = created.id;
        publicChunk = chunk.id;
      } else {
        privateSource = created.id;
        privateChunk = chunk.id;
      }
    }
  });
  afterAll(async () => {
    await app?.$disconnect();
    await auth?.$disconnect();
  });
  it("scores all three embedding profiles on one corpus and one synthetic dataset without activation", async () => {
    const active = await run((tx) => getActiveIndex(tx, s));
    const evaluationAt = new Date();
    const datasetVersion = "embedding-profile-mechanics-v1";
    const cases = [
      ...Array.from({ length: 48 }, (_, index) => ({
        id: "positive-" + index,
        expectedChunkIds: [index % 2 ? privateChunk : publicChunk],
        purpose: "internal" as const,
        target: index % 2,
      })),
      ...Array.from({ length: 12 }, (_, index) => ({
        id: "permission-" + index,
        expectedChunkIds: [],
        forbiddenChunkIds: [privateChunk],
        purpose: "public" as const,
        target: 1,
      })),
    ];
    const datasetFingerprint = hash(JSON.stringify({ datasetVersion, cases }));
    const profiles = [
      EMBEDDING_PROFILE,
      "openai:text-embedding-3-large:1536:chunk-v1",
      LARGE,
    ] as const;
    const manifestHashes = new Set<string>();
    for (const [position, profile] of profiles.entries()) {
      const { model, dimensions } = EMBEDDING_PROFILES[profile];
      const index = await run((tx) => beginIndexBuild(tx, s, profile));
      manifestHashes.add(index.manifestHash);
      const axis = position * 2;
      expect(
        await run((tx) =>
          attachIndexBatch(tx, s, index.id, [
            { chunkId: publicChunk, vector: vector(dimensions, axis) },
            { chunkId: privateChunk, vector: vector(dimensions, axis + 1) },
          ]),
        ),
      ).toMatchObject({ stored: 2, total: 2 });
      const result = await run((tx) =>
        evaluateIndexGeneration(tx, s, index.id, {
          datasetVersion,
          datasetFingerprint,
          evaluationAt,
          datasetRole: "development",
          provenance: "synthetic_test",
          cases: cases.map(({ target, ...item }) => ({
            ...item,
            queryVector: vector(dimensions, axis + target),
          })),
        }),
      );
      expect(result).toMatchObject({
        profile,
        model,
        dimensions,
        datasetVersion,
        datasetFingerprint,
        evaluationAt: evaluationAt.toISOString(),
        manifestHash: index.manifestHash,
        rankingMode: "semantic_exact_cosine_v1",
        recallAt5: 1,
        recallAt10: 1,
        mrr: 1,
        ndcgAt10: 1,
        forbiddenHits: 0,
        providerCostMicros: "0",
        passed: true,
      });
      const stored = await run((tx) =>
        tx.knowledgeIndex.findUniqueOrThrow({ where: { id: index.id } }),
      );
      expect(stored).toMatchObject({ state: "building", evaluation: null });
    }
    expect(manifestHashes.size).toBe(1);
    expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(active.id);
  });

  it("requires an evaluated baseline checkpoint before the first alternate profile", async () => {
    const alternate = await run((tx) => beginIndexBuild(tx, s, LARGE));
    await run((tx) =>
      attachIndexBatch(tx, s, alternate.id, [
        { chunkId: publicChunk, vector: vector(3072) },
        { chunkId: privateChunk, vector: vector(3072, 1) },
      ]),
    );
    await run((tx) =>
      evaluateIndexGeneration(tx, s, alternate.id, evaluation(3072)),
    );
    await expect(
      run((tx) =>
        activateIndexGeneration(tx, s, alternate.id, {
          allowSyntheticForTest: true,
        }),
      ),
    ).rejects.toThrow("BASELINE_CHECKPOINT_REQUIRED");
    expect((await run((tx) => getActiveIndex(tx, s))).generation).toBe(1);
  });
  it("keeps building generations separate and forbids premature/incomplete activation", async () => {
    const previous = await run((tx) => getActiveIndex(tx, s));
    const small = await run((tx) => beginIndexBuild(tx, s, EMBEDDING_PROFILE));
    smallId = small.id;
    expect(small.generation).toBeGreaterThan(1);
    expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(previous.id);
    await expect(
      run((tx) => activateIndexGeneration(tx, s, small.id)),
    ).rejects.toThrow("INDEX_NOT_EVALUATED");
    await run((tx) =>
      attachIndexBatch(tx, s, smallId, [
        { chunkId: publicChunk, vector: vector(1536) },
      ]),
    );
    await expect(
      run((tx) => evaluateIndexGeneration(tx, s, smallId, evaluation(1536))),
    ).rejects.toThrow("INCOMPLETE_INDEX_BUILD");
    const phase = async () =>
      (await run((tx) => describeIndexGenerations(tx, s))).find(
        (g) => g.id === smallId,
      );
    expect(await phase()).toMatchObject({
      chunks: 2,
      embeddedChunks: 1,
      phase: "embedding",
      nextStep: "build_index",
    });
    await run((tx) =>
      attachIndexBatch(tx, s, smallId, [
        { chunkId: privateChunk, vector: vector(1536, 1) },
      ]),
    );
    // Fully embedded but still `building`: waiting for its evaluation.
    expect(await phase()).toMatchObject({
      state: "building",
      embeddedChunks: 2,
      phase: "ready_for_evaluation",
      nextStep: "evaluate",
    });
    const unknown = randomUUID();
    expect(
      await run((tx) =>
        evaluationChunksNotInIndex(tx, s, smallId, [
          { expectedChunkIds: [publicChunk] },
          { expectedChunkIds: [], forbiddenChunkIds: [privateChunk, unknown] },
        ]),
      ),
    ).toEqual([unknown]);
    const result = await run((tx) =>
      evaluateIndexGeneration(tx, s, smallId, evaluation(1536)),
    );
    expect(await phase()).toMatchObject({
      phase: "evaluated",
      nextStep: "activate",
    });
    expect(result).toMatchObject({
      passed: true,
      recallAt10: 1,
      forbiddenHits: 0,
      provenance: "synthetic_test",
      providerCostMicros: "0",
    });
    await expect(
      run((tx) => activateIndexGeneration(tx, s, smallId)),
    ).rejects.toThrow("LIVE_INDEX_EVALUATION_REQUIRED");
    await run((tx) =>
      activateIndexGeneration(tx, s, smallId, { allowSyntheticForTest: true }),
    );
  });
  it("requires real budget receipts for a live evaluation and immutable profile metadata", async () => {
    const large = await run((tx) => beginIndexBuild(tx, s, LARGE));
    largeId = large.id;
    await expect(
      run((tx) =>
        tx.knowledgeIndex.update({
          where: { id: large.id },
          data: { dimensions: 1536 },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      run((tx) =>
        attachIndexBatch(tx, s, large.id, [
          { chunkId: publicChunk, vector: vector(1536) },
        ]),
      ),
    ).rejects.toThrow("INVALID_EMBEDDING");
    await run((tx) =>
      attachIndexBatch(tx, s, large.id, [
        { chunkId: publicChunk, vector: vector(3072) },
        { chunkId: privateChunk, vector: vector(3072, 1) },
      ]),
    );
    await expect(
      run((tx) =>
        evaluateIndexGeneration(tx, s, large.id, {
          ...evaluation(3072),
          provenance: "live",
        }),
      ),
    ).rejects.toThrow("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
    const unrelated = await run((tx) =>
      tx.budgetReservation.create({
        data: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          key: s.projectId + ":unrelated-paid-query",
          category: "query_embedding",
          state: "settled",
          amountMicros: 10n,
          settledMicros: 7n,
        },
      }),
    );
    await expect(
      run((tx) =>
        evaluateIndexGeneration(tx, s, large.id, {
          ...evaluation(3072),
          provenance: "live",
          budgetReservationIds: [unrelated.id],
        }),
      ),
    ).rejects.toThrow("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
    const wrongDataset = await run(async (tx) =>
      Promise.all([
        tx.budgetReservation.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            key: s.projectId + ":index:" + large.id + ":build:fixture",
            category: "reindex",
            state: "settled",
            amountMicros: 10n,
            settledMicros: 7n,
          },
        }),
        tx.budgetReservation.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            key:
              s.projectId +
              ":index:" +
              large.id +
              ":evaluation:wrong-dataset:fixture",
            category: "reindex_evaluation",
            state: "settled",
            amountMicros: 10n,
            settledMicros: 7n,
          },
        }),
      ]),
    );
    await expect(
      run((tx) =>
        evaluateIndexGeneration(tx, s, large.id, {
          ...evaluation(3072),
          provenance: "live",
          budgetReservationIds: wrongDataset.map((r) => r.id),
        }),
      ),
    ).rejects.toThrow("EVALUATION_BUDGET_RECEIPTS_REQUIRED");
    await run((tx) =>
      evaluateIndexGeneration(tx, s, large.id, evaluation(3072)),
    );
  });
  it("atomically changes dimensions without mixing vectors and supports evaluated rollback", async () => {
    const oldEvidence = await run((tx) =>
      retrieve(tx, s, {
        query: "INDEXGEN728",
        purpose: "public",
        queryVector: vector(1536),
        profile: EMBEDDING_PROFILE,
      }),
    );
    const activate = () =>
      run((tx) =>
        activateIndexGeneration(tx, s, largeId, { allowSyntheticForTest: true }),
      );
    const competing = await Promise.allSettled([activate(), activate()]);
    expect(competing.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(competing.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: expect.objectContaining({ code: "INDEX_NOT_EVALUATED" }) },
    ]);
    expect((await run((tx) => getActiveIndex(tx, s))).dimensions).toBe(3072);
    await expect(
      run((tx) => assertActiveEmbeddingProfile(tx, s, EMBEDDING_PROFILE)),
    ).rejects.toThrow("ACTIVE_EMBEDDING_PROFILE_MISMATCH");
    await expect(
      run((tx) =>
        retrieve(tx, s, {
          query: "INDEXGEN728",
          purpose: "public",
          queryVector: vector(1536),
        }),
      ),
    ).rejects.toThrow("ACTIVE_EMBEDDING_PROFILE_MISMATCH");
    const e = await run((tx) =>
      retrieve(tx, s, {
        query: "INDEXGEN728",
        purpose: "public",
        queryVector: vector(3072),
        profile: LARGE,
      }),
    );
    expect(
      (e.data as unknown as EvidenceData).items.map((i) => i.chunkId),
    ).toEqual([publicChunk]);
    expect((e.data as unknown as EvidenceData).indexId).toBe(largeId);
    expect(
      (await run((tx) => validateEvidence(tx, s, oldEvidence.id))).reasons,
    ).toContain("index_generation_changed");
    await run((tx) =>
      rollbackIndexGeneration(tx, s, smallId, { allowSyntheticForTest: true }),
    );
    expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(smallId);
    expect(
      (await run((tx) => listIndexGenerations(tx, s))).filter(
        (i) => i.state === "active",
      ),
    ).toHaveLength(1);
    const back = await run((tx) =>
      retrieve(tx, s, {
        query: "INDEXGEN728",
        purpose: "public",
        queryVector: vector(1536),
        profile: EMBEDDING_PROFILE,
      }),
    );
    expect((back.data as unknown as EvidenceData).items[0]?.chunkId).toBe(
      publicChunk,
    );
  });
  it("source audience changes keep the manifest, the evaluation and retrieval by consumer", async () => {
    const before = await run((tx) =>
      tx.knowledgeIndex.findUniqueOrThrow({ where: { id: smallId } }),
    );
    await run((tx) => setSourceAudiences(tx, s, publicSource, ["support"]));
    await run((tx) => setSourceAudiences(tx, s, privateSource, ["marketing"]));
    // Activation re-reads the current manifest (INDEX_CORPUS_CHANGED on any
    // difference) and needs the stored evaluation to stay current.
    await run((tx) =>
      rollbackIndexGeneration(tx, s, largeId, { allowSyntheticForTest: true }),
    );
    await run((tx) =>
      rollbackIndexGeneration(tx, s, smallId, { allowSyntheticForTest: true }),
    );
    const after = await run((tx) =>
      tx.knowledgeIndex.findUniqueOrThrow({ where: { id: smallId } }),
    );
    expect(after.manifestHash).toBe(before.manifestHash);
    expect(after.evaluation).toEqual(before.evaluation);
    const items = async (consumer?: string) =>
      (
        (
          await run((tx) =>
            retrieve(tx, s, {
              query: "INDEXGEN728",
              purpose: "public",
              queryVector: vector(1536),
              profile: EMBEDDING_PROFILE,
              ...(consumer ? { consumer } : {}),
            }),
          )
        ).data as unknown as EvidenceData
      ).items.map((i) => i.chunkId);
    expect(await items("support")).toEqual([publicChunk]);
    expect(await items("marketing")).toEqual([]);
    expect(await items()).toEqual([]);
    await run((tx) => setSourceAudiences(tx, s, publicSource, ["all"]));
    await run((tx) => setSourceAudiences(tx, s, privateSource, ["all"]));
    expect(await items()).toEqual([publicChunk]);
  });
  it("keeps evidence from a live-evaluated generation valid after a switch", async () => {
    // Spec 2026-11-10-evidence-across-index-generations: evidence from another
    // generation passes only if that generation's stored evaluation passed,
    // is live, belongs to its manifest and was at most 30 days old when the
    // evidence was created; every item check still applies.
    const DAY = 86400000;
    const evaluationOf = async (id: string) =>
      (
        await run((tx) =>
          tx.knowledgeIndex.findUniqueOrThrow({ where: { id } }),
        )
      ).evaluation as Record<string, unknown>;
    const before = {
      small: await evaluationOf(smallId),
      large: await evaluationOf(largeId),
    };
    const writeEvaluation = (id: string, evaluation: Record<string, unknown>) =>
      run((tx) =>
        tx.knowledgeIndex.update({
          where: { id },
          data: { evaluation: evaluation as never },
        }),
      );
    const setEvaluation = async (id: string, patch: Record<string, unknown>) =>
      writeEvaluation(id, { ...(await evaluationOf(id)), ...patch });
    const receiptIds = new Map<string, string[]>();
    for (const id of [smallId, largeId]) {
      const prefix = s.projectId + ":index:" + id + ":";
      const datasetVersion = evaluation(1536).datasetVersion;
      const idempotencyKey = randomUUID();
      const entries = [
        { key: prefix + "build:" + idempotencyKey, category: "reindex" },
        {
          key: prefix + "evaluation:" + datasetVersion + ":" + idempotencyKey,
          category: "reindex_evaluation",
        },
      ];
      receiptIds.set(
        id,
        await run(async (tx) => {
          const receipts = await tx.budgetReservation.createManyAndReturn({
            data: entries.map((entry) => ({
              workspaceId: s.workspaceId,
              projectId: s.projectId,
              ...entry,
              amountMicros: 10n,
              settledMicros: 7n,
              state: "settled",
            })),
            select: { id: true },
          });
          return receipts.map((receipt) => receipt.id);
        }),
      );
    }
    const markLive = (id: string, executedAt: Date) =>
      setEvaluation(id, {
        provenance: "live",
        executedAt: executedAt.toISOString(),
        budgetReservationIds: receiptIds.get(id),
      });
    const reasons = async (id: string) =>
      (await run((tx) => validateEvidence(tx, s, id))).reasons;
    const cloneEvidence = (patch: (d: EvidenceData) => unknown) =>
      run((tx) =>
        tx.entity.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            kind: "evidence",
            data: patch(structuredClone(evidenceData) as EvidenceData) as never,
          },
        }),
      );
    const smallActive = async () =>
      (await run((tx) => getActiveIndex(tx, s))).id === smallId;
    let evidenceData: EvidenceData;
    try {
      expect(await smallActive()).toBe(true);
      await markLive(smallId, new Date(Date.now() - DAY));
      const ev = await run((tx) =>
        retrieve(tx, s, {
          query: "INDEXGEN728",
          purpose: "public",
          queryVector: vector(1536),
          profile: EMBEDDING_PROFILE,
        }),
      );
      evidenceData = ev.data as unknown as EvidenceData;
      expect(evidenceData.indexId).toBe(smallId);
      const created = Date.parse(evidenceData.createdAt);
      // A live-evaluated origin survives the switch to another generation.
      await markLive(largeId, new Date(Date.now() - 3600000));
      await run((tx) =>
        rollbackIndexGeneration(tx, s, largeId, {
          allowSyntheticForTest: true,
        }),
      );
      expect(await run((tx) => validateEvidence(tx, s, ev.id))).toEqual({
        valid: true,
        reasons: [],
      });
      // A broken citation keeps its own reason.
      const brokenCitation = await cloneEvidence((d) => {
        d.items[0]!.chunkId = randomUUID();
        return d;
      });
      expect(await reasons(brokenCitation.id)).toContain("chunk_unavailable");
      expect(await reasons(brokenCitation.id)).not.toContain(
        "index_generation_changed",
      );
      // The origin's evaluation was older than 30 days at creation.
      await setEvaluation(smallId, {
        executedAt: new Date(created - 31 * DAY).toISOString(),
      });
      expect(await reasons(ev.id)).toContain("index_generation_changed");
      // The origin was evaluated only after the evidence was created.
      await setEvaluation(smallId, {
        executedAt: new Date(created + 60000).toISOString(),
      });
      expect(await reasons(ev.id)).toContain("index_generation_changed");
      // A malformed record fails closed.
      await setEvaluation(smallId, { executedAt: "not-a-date" });
      expect(await reasons(ev.id)).toContain("index_generation_changed");
      // The record belongs to another manifest.
      await markLive(smallId, new Date(Date.now() - DAY));
      await setEvaluation(smallId, { manifestHash: "other" });
      expect(await reasons(ev.id)).toContain("index_generation_changed");
      // A synthetic evaluation never qualifies.
      await writeEvaluation(smallId, {
        ...before.small,
        provenance: "synthetic_test",
        executedAt: new Date(Date.now() - DAY).toISOString(),
      });
      expect(await reasons(ev.id)).toContain("index_generation_changed");
      await markLive(smallId, new Date(Date.now() - DAY));
      // Evidence without a creation time fails closed.
      const undated = await cloneEvidence((d) => {
        delete (d as Partial<EvidenceData>).createdAt;
        return d;
      });
      expect(await reasons(undated.id)).toContain("index_generation_changed");
      // An unknown origin index fails closed.
      const unknownOrigin = await cloneEvidence((d) => ({
        ...d,
        indexId: randomUUID(),
      }));
      expect(await reasons(unknownOrigin.id)).toContain(
        "index_generation_changed",
      );
      // Recovery works even if the displaced index lost its receipts.
      await setEvaluation(largeId, { budgetReservationIds: [] });
      await run((tx) =>
        rollbackIndexGeneration(tx, s, smallId, {
          allowSyntheticForTest: true,
        }),
      );
      expect((await run((tx) => validateEvidence(tx, s, ev.id))).valid).toBe(
        true,
      );
    } finally {
      if (!(await smallActive())) {
        await markLive(smallId, new Date(Date.now() - DAY));
        await run((tx) =>
          rollbackIndexGeneration(tx, s, smallId, {
            allowSyntheticForTest: true,
          }),
        );
      }
      await writeEvaluation(smallId, before.small);
      await writeEvaluation(largeId, before.large);
    }
  });
  it("counts only the embeddings of a generation's own snapshot", async () => {
    const active = await run((tx) => getActiveIndex(tx, s));
    const described = async () =>
      (await run((tx) => describeIndexGenerations(tx, s))).find(
        (g) => g.id === active.id,
      )!;
    const before = await described();
    expect(before.embeddedChunks).toBeLessThanOrEqual(before.chunks);
    // A document added later is embedded into the active generation, outside
    // the snapshot that generation was built and checked on.
    await run((tx) =>
      ingest(tx, s, {
        sourceId: privateSource,
        externalId: randomUUID(),
        title: "INDEXGEN728 later addition",
        text: "A passage added after the generation was built.",
        mimeType: "text/plain",
        language: "en",
        validFrom: new Date(Date.now() - 3600000).toISOString(),
        embeddings: [vector(active.dimensions, 2)],
      }),
    );
    const after = await described();
    expect(after.chunks).toBe(before.chunks);
    expect(after.embeddedChunks).toBe(before.embeddedChunks);
    expect(after.corpusCurrent).toBe(false);
  });
  it("prevents profile adoption when the active checkpoint was evaluated on another corpus", async () => {
    const alternate = await run((tx) => beginIndexBuild(tx, s, LARGE));
    const manifest = alternate.manifest as { chunkId: string }[];
    await run((tx) =>
      attachIndexBatch(
        tx,
        s,
        alternate.id,
        manifest.map(({ chunkId }) => ({
          chunkId,
          vector: vector(3072, chunkId === publicChunk ? 0 : 1),
        })),
      ),
    );
    expect(
      (await run((tx) => evaluateIndexGeneration(tx, s, alternate.id, evaluation(3072)))).passed,
    ).toBe(true);
    await expect(
      run((tx) =>
        activateIndexGeneration(tx, s, alternate.id, { allowSyntheticForTest: true }),
      ),
    ).rejects.toThrow("BASELINE_CHECKPOINT_REQUIRED");
    expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(smallId);
  });
  it("revocation purges every vector generation and prevents stale build activation or rollback", async () => {
    const retrieveCurrent = () =>
      run((tx) => retrieve(tx, s, {
        query: "INDEXGEN728",
        purpose: "public",
        queryVector: vector(1536),
        profile: EMBEDDING_PROFILE,
        forModel: true,
      }));
    const previous = await retrieveCurrent();
    expect((previous.data as unknown as EvidenceData).items.map((i) => i.chunkId))
      .toContain(publicChunk);
    const building = await run((tx) => beginIndexBuild(tx, s, LARGE));
    const phase = async () =>
      (await run((tx) => describeIndexGenerations(tx, s))).find(
        (g) => g.id === building.id,
      )?.phase;
    expect(await phase()).toBe("embedding");
    await run((tx) => revokeSource(tx, s, publicSource));
    // The snapshot no longer matches the knowledge: begin a new generation.
    expect(await phase()).toBe("corpus_changed");
    expect(
      await run((tx) =>
        tx.chunkEmbedding.count({ where: { chunkId: publicChunk } }),
      ),
    ).toBe(0);
    await expect(
      run((tx) =>
        attachIndexBatch(tx, s, building.id, [
          { chunkId: publicChunk, vector: vector(3072) },
        ]),
      ),
    ).rejects.toThrow("INDEX_CORPUS_CHANGED");
    await expect(
      run((tx) =>
        rollbackIndexGeneration(tx, s, largeId, {
          allowSyntheticForTest: true,
        }),
      ),
    ).rejects.toThrow("INDEX_CORPUS_CHANGED");
    expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(smallId);
    const current = (await retrieveCurrent()).data as unknown as EvidenceData;
    expect(current.indexId).toBe(smallId);
    expect(current.items.map((i) => i.sourceId)).not.toContain(publicSource);
    expect(await run((tx) => validateEvidence(tx, s, previous.id))).toMatchObject({
      valid: false,
    });
    expect(await app.knowledgeIndex.count()).toBe(0);
    expect(privateSource).not.toBe(publicSource);
  });
  it("names a failed evaluation of a complete build", () => {
    expect(
      indexGenerationPhase({
        state: "building",
        chunks: 112,
        embeddedChunks: 112,
        corpusCurrent: true,
        evaluation: { passed: false },
      }),
    ).toEqual({ phase: "evaluation_failed", nextStep: "evaluate" });
    expect(
      indexGenerationPhase({
        state: "active",
        chunks: 0,
        embeddedChunks: 0,
        corpusCurrent: false,
        evaluation: null,
      }),
    ).toEqual({ phase: "active", nextStep: null });
  });
});
