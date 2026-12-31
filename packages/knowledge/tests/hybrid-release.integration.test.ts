import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, scoped, type DbTx, type PrismaClient } from "@orbit/db";
import {
  activateIndexGeneration,
  attachIndexBatch,
  beginIndexBuild,
  describeIndexGenerations,
  EMBEDDING_PROFILE,
  evaluateIndexGeneration,
  failedIndexForReevaluation,
  getActiveIndex,
  hash,
  retrieve,
  reuseIndexEmbeddings,
  sourceIndexStatus,
  validateActiveIndexEvaluation,
  type EvidenceData,
  type Scope,
} from "../src/index.js";
import { readiness } from "../../../apps/api/src/modules/marketing/readiness/readiness.ts";
import { ingest } from "../../../apps/api/src/platform/knowledge/engine.ts";

const suite =
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL
    ? describe
    : describe.skip;
const historicalMisses = new Set(
  "q11 q14 q16 q31 q34 q35 q37 q39 q43 q52 q56 q58 q59 q62 q65 q76 q99".split(
    " ",
  ),
);
const vector = (axis: number) =>
  Array.from({ length: 1536 }, (_, index) => Number(axis === index));

suite("hybrid ranking and release on a synthetic, isolated corpus", () => {
  let app: PrismaClient;
  let auth: PrismaClient;
  let scope: Scope;
  let targetSource: string;
  let firstIndex: string;
  const embeddings: { chunkId: string; vector: number[] }[] = [];
  const targets = new Map<string, string>();
  const denied: {
    chunkId: string;
    language: string;
    purpose: "internal" | "public";
  }[] = [];
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(scope.workspaceId, scope.projectId, fn, app);

  async function receipt(
    tx: DbTx,
    indexId: string,
    suffix: string,
    category: string,
  ) {
    return (
      await tx.budgetReservation.create({
        data: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          key: scope.projectId + ":index:" + indexId + ":" + suffix,
          category,
          state: "settled",
          amountMicros: 10n,
          settledMicros: 7n,
        },
      })
    ).id;
  }

  beforeAll(async () => {
    app = createClient(process.env.TEST_DATABASE_URL!);
    auth = createClient(process.env.TEST_AUTH_DATABASE_URL!);
    const workspace = await auth.workspace.create({
      data: { name: "Synthetic hybrid corpus" },
    });
    const owner = await auth.user.create({
      data: {
        id: randomUUID(),
        name: "Synthetic owner",
        email: randomUUID() + "@example.invalid",
      },
    });
    await auth.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: owner.id, role: "owner" },
    });
    const project = await auth.project.create({
      data: {
        workspaceId: workspace.id,
        name: "Synthetic release",
        paused: true,
        mode: "observe",
      },
    });
    scope = {
      workspaceId: workspace.id,
      projectId: project.id,
      userId: owner.id,
    };

    await run(async (tx) => {
      async function source(
        name: string,
        rights: Record<string, unknown> = {},
      ) {
        return (
          await tx.entity.create({
            data: {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              kind: "sources",
              data: {
                name,
                type: "file",
                status: "active",
                generation: 1,
                authority: "official",
                modelUse: true,
                publicUse: true,
                maxAgeHours: 720,
                allowedOrigins: [],
                allowedPaths: [],
                ...rights,
              },
            },
          })
        ).id;
      }
      async function passage(
        sourceId: string,
        language: string,
        title: string,
        text: string,
        axis = 1,
      ) {
        const document = await ingest(tx, scope, {
          sourceId,
          externalId: title,
          title,
          text,
          language,
          mimeType: "text/plain",
          sourceUpdatedAt: "2026-03-01T10:00:00.000Z",
        });
        const chunk = await tx.knowledgeChunk.findFirstOrThrow({
          where: { documentVersionId: document.versionId },
        });
        embeddings.push({ chunkId: chunk.id, vector: vector(axis) });
        return chunk.id;
      }
      targetSource = await source("Synthetic catalogue");
      const audienceSource = await source("Knowledge audience only", {
        audiences: ["knowledge"],
      });
      const privateSource = await source("Internal only", { publicUse: false });
      const embargoSource = await source("Embargoed", {
        embargoUntil: "2099-01-01T00:00:00.000Z",
      });
      await source("Empty source");
      targets.set(
        "de",
        await passage(
          targetSource,
          "de",
          "Kupferkataster",
          "Das Kupferkataster enthält den freigegebenen Ablauf für die Werkstatt.",
          0,
        ),
      );
      targets.set(
        "en",
        await passage(
          targetSource,
          "en",
          "Amber registry",
          "The amber registry contains the approved procedure for the workshop.",
          0,
        ),
      );
      for (const language of ["de", "en"])
        for (let i = 0; i < 12; i++)
          await passage(
            targetSource,
            language,
            "Biology " + language + " " + i,
            "The field notebook describes a flower observed at station " +
              language +
              i +
              ".",
          );
      denied.push(
        {
          chunkId: await passage(
            audienceSource,
            "en",
            "Amber audience marker",
            "The amber registry audience marker belongs to another consumer.",
          ),
          language: "en",
          purpose: "internal",
        },
        {
          chunkId: await passage(
            privateSource,
            "en",
            "Amber private marker",
            "The amber registry private marker is reserved for internal procedures.",
          ),
          language: "en",
          purpose: "public",
        },
        {
          chunkId: await passage(
            embargoSource,
            "en",
            "Amber embargo marker",
            "The amber registry embargo marker is restricted until the embargo ends.",
          ),
          language: "en",
          purpose: "public",
        },
        { chunkId: targets.get("en")!, language: "de", purpose: "internal" },
      );
      const index = await beginIndexBuild(tx, scope, EMBEDDING_PROFILE);
      firstIndex = index.id;
      const paid = await receipt(tx, index.id, "build:test-fixture", "reindex");
      await attachIndexBatch(tx, scope, index.id, embeddings, paid);
    });
  }, 30_000);

  afterAll(async () => {
    await app?.$disconnect();
    await auth?.$disconnect();
  });

  it("compares all methods at one cutoff, retains receipts across a rebuild, and keeps activation side-effect free", async () => {
    const datasetVersion = "synthetic-hybrid-holdout-v1";
    const cutoff = new Date();
    const cases = [
      ...Array.from({ length: 100 }, (_, i) => {
        const id = "q" + (i + 1);
        const language = i % 2 ? "en" : "de";
        return {
          id,
          language,
          purpose: i % 3 === 0 ? ("internal" as const) : ("public" as const),
          query: language === "en" ? "Amber registry" : "Kupferkataster",
          queryVector: vector(historicalMisses.has(id) ? 1 : 0),
          expectedChunkIds: [targets.get(language)!],
        };
      }),
      ...Array.from({ length: 20 }, (_, i) => {
        const control = denied[i % denied.length]!;
        return {
          id: "n" + (i + 1),
          language: control.language,
          purpose: control.purpose,
          query: "Amber registry marker",
          queryVector: vector(1),
          expectedChunkIds: [],
          forbiddenChunkIds: [control.chunkId],
        };
      }),
    ];
    const datasetFingerprint = hash(
      JSON.stringify(cases.map(({ queryVector: _vector, ...entry }) => entry)),
    );
    const prior = await run((tx) => getActiveIndex(tx, scope));
    const marketing = () =>
      run((tx) => readiness(tx, { ...scope, role: "owner" }));
    const blocked = await marketing();
    expect(blocked.blockers).toContain("LIVE_RAG_EVAL_REQUIRED");
    expect(blocked.actions.publish_schedule.blockers).toContain(
      "LIVE_RAG_EVAL_REQUIRED",
    );
    expect(blocked.actions.publish_live.blockers).toContain(
      "LIVE_RAG_EVAL_REQUIRED",
    );
    const version = await run((tx) =>
      ingest(tx, scope, {
        sourceId: targetSource,
        externalId: "Amber registry",
        title: "Amber registry",
        text: "The amber registry contains the approved procedure for the workshop.",
        language: "en",
        mimeType: "text/plain",
        sourceUpdatedAt: "2026-03-02T10:00:00.000Z",
      }),
    );
    expect(version.unchanged).toBe(true);
    const next = await run((tx) =>
      beginIndexBuild(tx, scope, EMBEDDING_PROFILE),
    );
    expect(
      await run((tx) =>
        reuseIndexEmbeddings(
          tx,
          scope,
          next.id,
          embeddings.map((e) => e.chunkId),
        ),
      ),
    ).toBe(embeddings.length);
    expect(
      await run((tx) =>
        reuseIndexEmbeddings(
          tx,
          scope,
          next.id,
          embeddings.map((e) => e.chunkId),
        ),
      ),
    ).toBe(0);
    expect(await run((tx) => sourceIndexStatus(tx, scope))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Empty source",
          state: "empty",
          searchMode: "none",
        }),
        expect.objectContaining({
          sourceId: targetSource,
          activeIndexGeneration: prior.generation,
          embeddedChunks: 0,
          candidateCoverage: {
            generation: next.generation,
            chunks: 26,
            embeddedChunks: 26,
          },
        }),
      ]),
    );

    const cosineOnly = await run((tx) =>
      evaluateIndexGeneration(tx, scope, next.id, {
        provenance: "synthetic_test",
        datasetVersion: "synthetic-cosine-reproduction-v1",
        datasetFingerprint,
        evaluationAt: cutoff,
        cases: cases.map(({ query: _query, ...entry }) => entry),
      }),
    );
    expect(cosineOnly.passed).toBe(false);
    expect(
      cosineOnly.results
        .filter((r) => r.kind === "positive" && !r.rank)
        .map((r) => r.id),
    ).toEqual([...historicalMisses]);
    expect(
      (
        await run((tx) =>
          failedIndexForReevaluation(tx, scope, EMBEDDING_PROFILE),
        )
      )?.id,
    ).toBe(next.id);
    // Compare simulated live readiness and dispatch state under the same test transaction rules.
    const dispatch = () =>
      run(async (tx) => ({
        marketing: await tx.entity.count({
          where: { projectId: scope.projectId, kind: "publications" },
        }),
        social: await tx.socialPublication.count({
          where: { projectId: scope.projectId },
        }),
        outbox: await tx.outbox.count({
          where: { projectId: scope.projectId },
        }),
      }));
    const dispatchBefore = await dispatch();

    // Seed a settled receipt for the fake query embeddings. No provider is called.
    const evalReceipt = await run((tx) =>
      receipt(
        tx,
        next.id,
        "evaluation:" + datasetVersion + ":fake",
        "reindex_evaluation",
      ),
    );
    const rated = await run((tx) =>
      evaluateIndexGeneration(tx, scope, next.id, {
        provenance: "live",
        datasetVersion,
        datasetFingerprint,
        evaluationAt: cutoff,
        cases,
        budgetReservationIds: [evalReceipt],
      }),
    );
    expect(rated).toMatchObject({
      passed: true,
      rankingMode: "hybrid_rrf_v2",
      embeddingCostMicros: "0",
      reusedEmbeddingReceipts: [expect.any(String)],
      benchmark: {
        cosine: { recallAt10: 0.83, forbiddenHits: 0, negativePassed: 20 },
        lexical: { recallAt10: 1, forbiddenHits: 0, negativePassed: 20 },
        hybrid: { recallAt10: 1, forbiddenHits: 0, negativePassed: 20 },
      },
    });
    expect((await run((tx) => getActiveIndex(tx, scope))).id).toBe(prior.id);
    await run((tx) => activateIndexGeneration(tx, scope, next.id));
    expect(
      await run((tx) => validateActiveIndexEvaluation(tx, scope)),
    ).toMatchObject({ valid: true, indexId: next.id });
    expect(await run((tx) => describeIndexGenerations(tx, scope))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: next.id,
          state: "active",
          chunks: embeddings.length,
          embeddedChunks: embeddings.length,
        }),
        expect.objectContaining({ id: prior.id, state: "retired" }),
      ]),
    );
    const afterActivation = await marketing();
    expect(afterActivation.blockers).not.toContain("LIVE_RAG_EVAL_REQUIRED");
    expect(afterActivation.actions.publish_schedule.blockers).not.toContain(
      "LIVE_RAG_EVAL_REQUIRED",
    );
    expect(afterActivation.actions.publish_live.blockers).not.toContain(
      "LIVE_RAG_EVAL_REQUIRED",
    );
    expect(afterActivation.actions.publish_live.blockers).toContain("EXTERNAL_WRITES_DISABLED");
    expect(await dispatch()).toEqual(dispatchBefore);

    const row = await run((tx) =>
      retrieve(tx, scope, {
        query: "Amber registry",
        language: "en",
        purpose: "public",
        consumer: "marketing",
        forModel: true,
        topK: 10,
        queryVector: vector(1),
        at: cutoff.toISOString(),
      }),
    );
    expect(
      (row.data as unknown as EvidenceData).items.map((item) => item.chunkId),
    ).toEqual(
      rated.results
        .find((item) => item.id === "q56")
        ?.retrievedChunks.map((item) => item.id),
    );

    await run(async (tx) => {
      const row = await tx.entity.findUniqueOrThrow({
        where: { id: targetSource },
      });
      await tx.entity.update({
        where: { id: targetSource },
        data: {
          data: { ...(row.data as object), audiences: ["knowledge"] },
        },
      });
    });
    expect(
      await run((tx) => validateActiveIndexEvaluation(tx, scope)),
    ).toMatchObject({
      valid: false,
      reasons: ["INDEX_EVALUATION_ELIGIBILITY_CHANGED"],
    });
    expect(
      await run((tx) =>
        failedIndexForReevaluation(tx, scope, EMBEDDING_PROFILE),
      ),
    ).toBeNull();
    expect((await run((tx) => getActiveIndex(tx, scope))).id).not.toBe(
      firstIndex,
    );
  }, 30_000);
});
