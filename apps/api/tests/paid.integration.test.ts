import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID } from "node:crypto";
import {
  createClient,
  scoped,
  closeDatabase,
  type PrismaClient,
} from "../../../packages/db/src/index.ts";
import {
  retrieve,
  beginIndexBuild,
  EMBEDDING_PROFILE,
  getActiveIndex,
  activateIndexGeneration,
  validateActiveIndexEvaluation,
} from "../../../packages/knowledge/src/index.ts";
import {
  ingest,
  setFact,
  withdrawFact,
  setSourceRights,
  revokeSource,
} from "../src/platform/knowledge/engine.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { create, data, encrypt, entity, list, update } from "../src/shared.ts";
import {
  handoffPostizDraft,
  resolvePostizDraft,
} from "../src/modules/postiz-draft.ts";
import { ConnectorError } from "../../../packages/connectors/src/index.ts";
import { checkClaims } from "../src/modules/policy.ts";
import { reviewContent } from "../src/modules/workflow.ts";
import {
  assertContentCampaignContext,
  profileGuardrailProblems,
} from "../src/modules/marketing-profile.ts";
const provider = vi.hoisted(() => ({
  generate: vi.fn(),
  embed: vi.fn(),
  // Route and cost tests switch to the real implementations.
  actualRouting: false,
  // Runs inside the reservation transaction, after a successful reserve.
  afterReserve: null as null | ((category: string) => Promise<void>),
}));
vi.mock("../src/modules/budget.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/modules/budget.ts")>();
  return {
    ...actual,
    reserve: (async (...args: Parameters<typeof actual.reserve>) => {
      const reservation = await actual.reserve(...args);
      await provider.afterReserve?.(args[3]);
      return reservation;
    }) as typeof actual.reserve,
  };
});
vi.mock("../../../packages/ai/src/index.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../packages/ai/src/index.ts")>();
  return {
    ...actual,
    generate: provider.generate,
    embed: provider.embed,
    resolveRoute: ((...args: Parameters<typeof actual.resolveRoute>) =>
      provider.actualRouting
        ? actual.resolveRoute(...args)
        : (args[1].taskRoutes?.[args[0]] ?? {
            model: "synthetic-test-model",
            maxOutputTokens: 1800,
          })) as typeof actual.resolveRoute,
    estimateCost: ((...args: Parameters<typeof actual.estimateCost>) =>
      provider.actualRouting
        ? actual.estimateCost(...args)
        : 1000) as typeof actual.estimateCost,
  };
});
import { generateMissionLive } from "../src/modules/generation.ts";
import { GenerationOutputError } from "../../../packages/ai/src/index.ts";
import { APIError } from "openai";
import { saveOpenAiConfiguration } from "../src/modules/openai-configuration.ts";
import { postingSlot } from "../src/modules/posting-slots.ts";
import { missionFactKeys } from "../src/modules/mission-evidence.ts";
import { retrieveHybrid } from "../src/platform/knowledge/retrieval.ts";
import {
  embedDocument,
  queueDocumentEmbedding,
} from "../src/platform/knowledge/ingestion.ts";
import { buildIndexBatch } from "../src/platform/knowledge/reindex.ts";
import {
  queueIndexEvaluation,
  runIndexEvaluation,
} from "../src/platform/knowledge/index-evaluation.ts";
import {
  indexRefreshScheduler,
  indexRefreshStatus,
  setIndexRefreshAutomation,
  startIndexRefresh,
} from "../src/modules/knowledge/index-refresh.ts";
import { setKnowledgeOperations } from "../src/modules/knowledge/operations.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";
import { assertManagedIndexRefresh } from "../src/platform/knowledge/index-refresh-authority.ts";
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
// Embedding work needs a key before it reserves anything (decision E-8);
// the provider is mocked above, so this key never leaves the process.
process.env.OPENAI_API_KEY ??= "synthetic-no-provider-call-key";
describe.skipIf(!enabled)(
  "Paid call races / real SQL cost journal / mocked provider only",
  () => {
    let auth: PrismaClient,
      s: Scope,
      sourceId: string,
      documentId: string,
      missionId: string;
    const run = <T>(fn: Parameters<typeof scoped<T>>[2]) =>
      scoped(s.workspaceId, s.projectId, fn);
    const embedding = () => ({
      vectors: [Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0))],
      usage: {
        model: "text-embedding-3-small",
        inputTokens: 20,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costMicros: 7,
      },
    });
    const generated = () => ({
      responseId: "resp_test",
      output: {
        title: "Synthetic output",
        body: "Approved fixture content.",
        claims: [{ text: "Fixture style", kind: "style" }],
      },
      usage: {
        model: "synthetic-test-model",
        inputTokens: 40,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 20,
        reasoningTokens: 0,
        costMicros: 77,
      },
    });
    beforeAll(() => {
      auth = createClient(process.env.TEST_AUTH_DATABASE_URL!);
    });
    beforeEach(async () => {
      provider.actualRouting = false;
      provider.generate.mockReset().mockResolvedValue(generated());
      provider.embed.mockReset().mockResolvedValue(embedding());
      const user = await auth.user.create({
        data: {
          id: randomUUID(),
          name: "Synthetic paid-race owner",
          email: randomUUID() + "@example.invalid",
        },
      });
      const workspace = await auth.workspace.create({
        data: {
          name: "Synthetic paid-race",
          members: { create: { userId: user.id, role: "owner" } },
        },
      });
      const project = await auth.project.create({
        data: {
          workspaceId: workspace.id,
          name: "Isolated mocked-provider race",
          mode: "observe",
        },
      });
      s = {
        workspaceId: workspace.id,
        projectId: project.id,
        userId: user.id,
        role: "owner",
      };
      const past = new Date(Date.now() - 3600000).toISOString(),
        future = new Date(Date.now() + 86400000).toISOString();
      await run(async (tx) => {
        sourceId = (
          await create(tx, s, "sources", {
            name: "Approved synthetic source",
            type: "manual",
            status: "active",
            generation: 1,
            publicUse: true,
            modelUse: true,
            authority: "official",
            maxAgeHours: 168,
            allowedOrigins: [],
            allowedPaths: [],
          })
        ).id;
        const doc = await ingest(tx, s, {
          sourceId,
          externalId: "paid-race-fixture",
          title: "PAIDRACE529",
          text: "PAIDRACE529 verified project guidance for a local fixture.",
          mimeType: "text/plain",
          language: "en",
          validFrom: past,
        });
        documentId = doc.documentId;
        // An embedded index: a query against it is a paid hybrid search
        // (an index without embeddings is searched full-text for free).
        await ingest(tx, s, {
          sourceId,
          externalId: "paid-race-embedded",
          title: "Embedded fixture",
          // Managed evaluation question generation requires at least 40 characters.
          text: "An already embedded fixture document for the paid retrieval tests.",
          mimeType: "text/plain",
          language: "en",
          validFrom: past,
          embeddings: [
            Array.from({ length: 1536 }, (_, index) => (index === 1 ? 1 : 0)),
          ],
        });
        await create(tx, s, "policies", {
          mode: "observe",
          channels: ["test"],
          contentTypes: ["social"],
          allowedOrigins: [],
          startAt: past,
          endAt: future,
          maxPerDay: 3,
          minIntervalMinutes: 1,
          dailyBudgetMicros: 100000,
          monthlyBudgetMicros: 1000000,
          perRunBudgetMicros: 10000,
          approvedPaidTests: true,
          active: true,
        });
        missionId = (
          await create(tx, s, "missions", {
            title: "Synthetic paid race",
            goal: "PAIDRACE529",
            audience: "Test",
            language: "en",
            channels: ["test"],
            startAt: past,
            endAt: future,
            maxContents: 10,
            targetAction: "read",
            sourceIds: [sourceId],
            contentType: "social",
            status: "ready",
          })
        ).id;
      });
    });
    afterAll(async () => {
      await auth?.$disconnect();
      await closeDatabase();
    });
    const telemetry = async () => ({
      runs: await run((tx) =>
        tx.agentRun.findMany({ orderBy: { startedAt: "asc" } }),
      ),
      spans: await run((tx) =>
        tx.agentSpan.findMany({ orderBy: { createdAt: "asc" } }),
      ),
    });
    async function settled(category: string, cost: bigint) {
      const rows = await run((tx) =>
        tx.budgetReservation.findMany({ where: { category } }),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: "settled", settledMicros: cost });
    }
    async function largeDocument(chunkCount: number) {
      return run((tx) =>
        ingest(tx, s, {
          sourceId,
          externalId: "embedding-batches-" + randomUUID(),
          title: "Bounded embedding batches",
          text: Array.from(
            { length: chunkCount },
            (_, index) =>
              `# Batch ${index + 1}\n${`passage-${index + 1} `.repeat(24)}`,
          ).join("\n\n"),
          mimeType: "text/markdown",
          language: "en",
          validFrom: new Date(Date.now() - 3600000).toISOString(),
        }),
      );
    }
    async function setCampaign(campaignType: "product" | "presale") {
      const targetUrl = "https://official.example.invalid/learn";
      await run(async (tx) => {
        const link = await create(tx, s, "facts", {
          key: "official.link",
          value: targetUrl,
          valueType: "url",
          language: "en",
          sourceId,
          validFrom: new Date(Date.now() - 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        await tx.projectMarketingProfile.create({
          data: {
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            version: 1,
            data: {
              productName: "Approved product",
              contentLanguage: "en",
              internalLanguage: "en",
              audience: "Approved audience",
              positioning: "Evidence-led explanation",
              productStrategy: "Explain the product workflow",
              presaleStrategy: "State only verified presale facts",
              voice: ["Clear and natural"],
              guardrails: ["No guaranteed returns"],
              primaryCtas: ["Learn more."],
              channelPriority: ["test"],
              notificationPreference: "none",
              officialLinks: [
                { label: "Official", url: targetUrl, factId: link.id },
              ],
              assetPolicy: "approved_only",
            },
          },
        });
        await create(tx, s, "connectors", {
          provider: "postiz",
          status: "read_verified",
          channels: [{ id: "test", name: "Synthetic X", identifier: "x" }],
          assignedIntegrationIds: ["test"],
        });
        const currentPolicy = await tx.entity.findFirstOrThrow({
          where: { projectId: s.projectId, kind: "policies" },
        });
        await update(tx, s, currentPolicy, {
          ...data(currentPolicy),
          allowedOrigins: ["https://official.example.invalid"],
        });
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          campaignType,
          profileVersion: 1,
          targetAction: "Learn more.",
          targetUrl,
        });
      });
      return targetUrl;
    }
    async function statusDraft(
      body = "The presale is live. Learn more.",
      claimText = "The presale is live.",
    ) {
      const targetUrl = await setCampaign("presale");
      return run(async (tx) => {
        const now = Date.now();
        const fact = await setFact(tx, s, {
          key: "presale.status",
          value: "live",
          valueType: "text",
          language: "en",
          sourceId,
          validFrom: new Date(now - 3600000).toISOString(),
          validUntil: new Date(now + 48 * 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        const evidence = await retrieve(tx, s, {
          query: "presale status",
          sourceIds: [sourceId],
          factKeys: ["presale.status"],
          language: "en",
          purpose: "public",
        });
        const content = await create(tx, s, "content", {
          title: "Synthetic presale status",
          body,
          type: "social",
          language: "en",
          channel: "test",
          missionId,
          campaignType: "presale",
          profileVersion: 1,
          targetUrl,
          evidenceId: evidence.id,
          claims: [
            { kind: "fact", text: claimText, factId: fact.id },
            { kind: "style", text: "Learn more." },
          ],
          status: "draft",
          risk: "routine",
          synthetic: false,
        });
        return { fact, content };
      });
    }
    it("accepts natural presale-live copy only with current linked evidence", async () => {
      const { content } = await statusDraft();
      expect(await run((tx) => checkClaims(tx, s, content.id))).toMatchObject({
        valid: true,
        problems: [],
      });
      const reviewed = await run((tx) =>
        reviewContent(tx, s, content.id, content.version),
      );
      expect(data(reviewed).status).toBe("reviewed");
    });
    it("continues to accept the literal fact rendering when evidence is current", async () => {
      const { content } = await statusDraft(
        "presale.status: live Learn more.",
        "presale.status: live",
      );
      expect((await run((tx) => checkClaims(tx, s, content.id))).valid).toBe(
        true,
      );
    });
    it("accepts a current now-live statement and blocks one without a fact", async () => {
      const current = await statusDraft(
        "The presale is now live. Learn more.",
        "The presale is now live.",
      );
      expect(
        (await run((tx) => checkClaims(tx, s, current.content.id))).valid,
      ).toBe(true);
      const unsupported = await run(async (tx) => {
        const evidence = await retrieve(tx, s, {
          query: "PAIDRACE529",
          sourceIds: [sourceId],
          language: "en",
          purpose: "public",
        });
        const row = await create(tx, s, "content", {
          ...data(current.content),
          evidenceId: evidence.id,
          claims: [{ kind: "style", text: "Learn more." }],
          status: "draft",
        });
        return row;
      });
      expect(
        (await run((tx) => checkClaims(tx, s, unsupported.id))).problems,
      ).toContain("PRESALE_LIVE_NOT_VERIFIED");
    });
    it("blocks unsupported, stale and revoked presale-live evidence", async () => {
      const { fact, content } = await statusDraft();
      const unlinked = await run((tx) =>
        update(tx, s, content, {
          ...data(content),
          claims: [{ kind: "style", text: "Learn more." }],
        }),
      );
      expect(
        (await run((tx) => checkClaims(tx, s, unlinked.id))).problems,
      ).toContain("PRESALE_LIVE_NOT_VERIFIED");
      const relinked = await run((tx) =>
        update(tx, s, unlinked, { ...data(content) }),
      );
      const future = new Date(Date.now() + 25 * 3600000);
      expect(
        (await run((tx) => checkClaims(tx, s, relinked.id, future))).problems,
      ).toContain("PRESALE_LIVE_NOT_VERIFIED");
      await run((tx) => withdrawFact(tx, s, fact.id, fact.version));
      expect(
        (await run((tx) => checkClaims(tx, s, relinked.id))).problems,
      ).toContain("PRESALE_LIVE_NOT_VERIFIED");
    });
    it("keeps feature status, wrong facts, price and profit guards closed", async () => {
      const { content } = await statusDraft();
      const feature = await run((tx) =>
        update(tx, s, content, {
          ...data(content),
          body: "The feature is live. Learn more.",
          claims: [
            {
              kind: "fact",
              text: "The feature is live.",
              factId: data(content).claims[0].factId,
            },
            { kind: "style", text: "Learn more." },
          ],
        }),
      );
      const featureProblems = (
        await run((tx) => checkClaims(tx, s, feature.id))
      ).problems;
      expect(featureProblems).toContain(
        "UNSUPPORTED_FEATURE_STATUS_VOCABULARY",
      );
      expect(featureProblems).toContain("FACT_VALUE_MISMATCH");
      const price = await run((tx) =>
        update(tx, s, feature, {
          ...data(content),
          body: "The presale is live. The price is 99 EUR. Learn more.",
        }),
      );
      expect(
        (await run((tx) => checkClaims(tx, s, price.id))).problems,
      ).toContain("UNSUPPORTED_PRICE_CLAIM");
      const profit = await run((tx) =>
        update(tx, s, price, {
          ...data(content),
          body: "The presale is live with guaranteed profit. Learn more.",
        }),
      );
      expect(
        (await run((tx) => checkClaims(tx, s, profit.id))).problems,
      ).toContain("PROFILE_GUARDRAIL_PROHIBITED_LANGUAGE");
      const riskFree = await run((tx) =>
        update(tx, s, profit, {
          ...data(content),
          body: "The presale is live and risk-free. Learn more.",
        }),
      );
      expect(
        (await run((tx) => checkClaims(tx, s, riskFree.id))).problems,
      ).toContain("PROFILE_GUARDRAIL_PROHIBITED_LANGUAGE");
    });
    it("accepts a natural price claim only for the exact current amount", async () => {
      const { content } = await statusDraft();
      const priced = await run(async (tx) => {
        const now = Date.now();
        const price = await setFact(tx, s, {
          key: "presale.price",
          value: "19",
          valueType: "decimal",
          currency: "EUR",
          language: "en",
          sourceId,
          validFrom: new Date(now - 3600000).toISOString(),
          validUntil: new Date(now + 48 * 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        const evidence = await retrieve(tx, s, {
          query: "presale status price",
          sourceIds: [sourceId],
          factKeys: ["presale.status", "presale.price"],
          language: "en",
          purpose: "public",
        });
        return update(tx, s, content, {
          ...data(content),
          body: "The presale is live. The presale price is 19 EUR. Learn more.",
          evidenceId: evidence.id,
          claims: [
            data(content).claims[0],
            {
              kind: "fact",
              text: "The presale price is 19 EUR.",
              factId: price.id,
            },
            { kind: "style", text: "Learn more." },
          ],
        });
      });
      expect((await run((tx) => checkClaims(tx, s, priced.id))).valid).toBe(
        true,
      );
      const wrong = await run((tx) =>
        update(tx, s, priced, {
          ...data(priced),
          body: "The presale is live. The presale price is 99 EUR. Learn more.",
          claims: [
            data(priced).claims[0],
            { ...data(priced).claims[1], text: "The presale price is 99 EUR." },
            data(priced).claims[2],
          ],
        }),
      );
      const problems = (await run((tx) => checkClaims(tx, s, wrong.id)))
        .problems;
      expect(problems).toContain("FACT_VALUE_MISMATCH");
      expect(problems).toContain("UNSUPPORTED_PRICE_CLAIM");
    });
    it("does not let a fact claim or owner body review certify extra assertions", async () => {
      const { content } = await statusDraft(
        "The presale is live and audited. Learn more.",
        "The presale is live and audited.",
      );
      const reviewed = await run((tx) =>
        reviewContent(tx, s, content.id, content.version, true),
      );
      expect(data(reviewed).status).toBe("needs_review");
      expect(data(reviewed).review.problems).toContain("FACT_VALUE_MISMATCH");
      expect(data(reviewed).review.problems).toContain(
        "PRESALE_LIVE_NOT_VERIFIED",
      );
    });
    describe("Postiz draft handoff", () => {
      async function reviewedDraft() {
        const { content } = await statusDraft();
        await run(async (tx) => {
          const connector = await tx.entity.findFirstOrThrow({
            where: { projectId: s.projectId, kind: "connectors" },
          });
          await update(tx, s, connector, {
            ...data(connector),
            baseUrl: "https://postiz.example.invalid",
            encryptedCredential: encrypt(
              "synthetic-token",
              process.env.CREDENTIAL_KEY!,
            ),
          });
        });
        return run((tx) => reviewContent(tx, s, content.id, content.version));
      }
      function fakeClient(createPost: (input: any) => Promise<any>) {
        const calls: any[] = [];
        return {
          calls,
          deps: {
            createClient: (() => ({
              uploadMedia: async () => {
                throw new Error("no asset expected");
              },
              createPost: async (input: any) => {
                calls.push(input);
                return createPost(input);
              },
            })) as any,
            readAsset: async () => null,
          },
        };
      }
      const accepted = async () => ({
        remotePosts: [{ postId: "remote-draft-1", integration: "test" }],
        state: "accepted",
        requestedType: "draft",
      });
      it("refuses while the draft switch is off and before owner review", async () => {
        const reviewed = await reviewedDraft();
        const client = fakeClient(accepted);
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "false");
        await expect(
          handoffPostizDraft(
            s,
            {
              contentId: reviewed.id,
              version: reviewed.version,
              confirmDraftOnly: true,
            },
            client.deps,
          ),
        ).rejects.toThrow("POSTIZ_DRAFTS_DISABLED");
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const draft = await run((tx) =>
          update(tx, s, reviewed, { ...data(reviewed), status: "draft" }),
        );
        await expect(
          handoffPostizDraft(
            s,
            {
              contentId: draft.id,
              version: draft.version,
              confirmDraftOnly: true,
            },
            client.deps,
          ),
        ).rejects.toThrow("CONTENT_REVIEW_REQUIRED");
        expect(client.calls).toHaveLength(0);
        vi.unstubAllEnvs();
      });
      it("sends exactly one draft, never a schedule or live post", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        const client = fakeClient(accepted);
        const input = {
          contentId: reviewed.id,
          version: reviewed.version,
          confirmDraftOnly: true,
        };
        const first = await handoffPostizDraft(s, input, client.deps);
        const again = await handoffPostizDraft(s, input, client.deps);
        expect(again.id).toBe(first.id);
        expect(client.calls).toHaveLength(1);
        expect(client.calls[0]).toMatchObject({
          type: "draft",
          posts: [
            {
              integration: { id: "test" },
              settings: { __type: "x" },
            },
          ],
        });
        expect(client.calls[0].posts[0].value[0].content).toContain(
          "The presale is live.",
        );
        expect(data(first)).toMatchObject({
          status: "accepted",
          remoteId: "remote-draft-1",
          remoteType: "draft",
          contentVersion: reviewed.version,
        });
        expect(
          await run((tx) =>
            tx.entity.count({
              where: { projectId: s.projectId, kind: "publications" },
            }),
          ),
        ).toBe(0);
        vi.unstubAllEnvs();
      });
      it("records an unclear outcome once and never retries it blindly", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        const client = fakeClient(async () => {
          throw new ConnectorError("TIMEOUT", "unknown");
        });
        const input = {
          contentId: reviewed.id,
          version: reviewed.version,
          confirmDraftOnly: true,
        };
        const result = await handoffPostizDraft(s, input, client.deps);
        expect(data(result)).toMatchObject({
          status: "outcome_unknown",
          error: "TIMEOUT",
        });
        await expect(handoffPostizDraft(s, input, client.deps)).rejects.toThrow(
          "POSTIZ_DRAFT_OUTCOME_UNKNOWN",
        );
        expect(client.calls).toHaveLength(1);
        expect(
          await run((tx) =>
            tx.entity.count({
              where: { projectId: s.projectId, kind: "exceptions" },
            }),
          ),
        ).toBeGreaterThan(0);
        vi.unstubAllEnvs();
      });
      it("treats a failed media upload as not created and can send without the image", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        const posts: any[] = [];
        let readAssetCalls = 0;
        const deps = {
          createClient: (() => ({
            uploadMedia: async () => {
              throw new ConnectorError(
                "PROVIDER_REJECTED",
                "unknown",
                false,
                500,
                "Storage upload failed",
              );
            },
            createPost: async (input: any) => {
              posts.push(input);
              return accepted();
            },
          })) as any,
          readAsset: async () => {
            readAssetCalls++;
            return { bytes: Buffer.from("png"), mime: "image/png" };
          },
        };
        const input = {
          contentId: reviewed.id,
          version: reviewed.version,
          confirmDraftOnly: true,
        };
        const failed = await handoffPostizDraft(s, input, deps as any);
        expect(data(failed)).toMatchObject({
          status: "failed",
          failedStep: "upload_media",
          httpStatus: 500,
          providerMessage: "Storage upload failed",
        });
        expect(posts).toHaveLength(0);
        const sent = await handoffPostizDraft(
          s,
          { ...input, withoutImage: true },
          deps as any,
        );
        expect(data(sent)).toMatchObject({
          status: "accepted",
          withoutImage: true,
        });
        expect(readAssetCalls).toBe(1);
        expect(posts[0].posts[0].value[0].image).toEqual([]);
        vi.unstubAllEnvs();
      });
      it("hands over a creative rendition only while its components stay approved (R48)", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        const sha256 = "a".repeat(64);
        const logo = await run((tx) =>
          create(tx, s, "assets", {
            type: "logo",
            mime: "image/png",
            base64: "iVBORw0KGgo=",
            sha256,
            usageApproved: true,
            assetStatus: "approved",
          }),
        );
        const rendition = await run((tx) =>
          create(tx, s, "assets", {
            type: "generated_artwork",
            mime: "image/png",
            base64: "iVBORw0KGgo=",
            usageApproved: true,
            assetStatus: "approved",
            rightsSource: {
              components: [{ role: "logo", assetId: logo.id, sha256 }],
            },
            boundTo: { creativeId: randomUUID(), contentId: reviewed.id },
          }),
        );
        const withImage = await run((tx) =>
          update(tx, s, reviewed, {
            ...data(reviewed),
            assetId: rendition.id,
          }),
        );
        const input = {
          contentId: withImage.id,
          version: withImage.version,
          confirmDraftOnly: true,
        };
        const uploaded: unknown[] = [];
        const posts: any[] = [];
        const deps = {
          createClient: (() => ({
            uploadMedia: async (media: unknown) => {
              uploaded.push(media);
              return { id: "media-1", path: "https://postiz.example.invalid/m.png" };
            },
            createPost: async (post: any) => {
              posts.push(post);
              return accepted();
            },
          })) as any,
          readAsset: async () => ({ bytes: Buffer.from("png"), mime: "image/png" }),
        };
        // The owner takes the rights back from the logo: nothing leaves Orbit.
        const revoked = await run((tx) =>
          update(tx, s, logo, {
            ...data(logo),
            usageApproved: false,
            assetStatus: "reference",
          }),
        );
        await expect(handoffPostizDraft(s, input, deps)).rejects.toThrow(
          "ASSET_NOT_APPROVED_OR_UNSUPPORTED",
        );
        expect(uploaded).toHaveLength(0);
        expect(posts).toHaveLength(0);
        // No handoff was recorded for the refusal.
        expect(
          await run((tx) =>
            tx.entity.count({
              where: { projectId: s.projectId, kind: "postiz_drafts" },
            }),
          ),
        ).toBe(0);
        // Approved again with the same bytes, the rendition goes with its image.
        await run((tx) =>
          update(tx, s, revoked, {
            ...data(revoked),
            usageApproved: true,
            assetStatus: "approved",
          }),
        );
        expect(data(await handoffPostizDraft(s, input, deps)).status).toBe(
          "accepted",
        );
        expect(uploaded).toHaveLength(1);
        expect(posts[0].posts[0].value[0].image).toHaveLength(1);
        vi.unstubAllEnvs();
      });
      it("lets the owner resolve an unclear post creation after checking Postiz", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        let unclear = true;
        const client = fakeClient(async () => {
          if (unclear) throw new ConnectorError("TIMEOUT", "unknown");
          return accepted();
        });
        const input = {
          contentId: reviewed.id,
          version: reviewed.version,
          confirmDraftOnly: true,
        };
        const unknown = await handoffPostizDraft(s, input, client.deps);
        expect(data(unknown)).toMatchObject({
          status: "outcome_unknown",
          failedStep: "create_post",
        });
        const resolved = await run((tx) =>
          resolvePostizDraft(tx, s, {
            handoffId: unknown.id,
            resolution: "not_created",
            confirmCheckedInPostiz: true,
          }),
        );
        expect(data(resolved)).toMatchObject({
          status: "failed",
          resolution: "not_created",
        });
        await expect(
          run((tx) =>
            resolvePostizDraft(tx, s, {
              handoffId: unknown.id,
              resolution: "exists",
              confirmCheckedInPostiz: true,
            }),
          ),
        ).rejects.toThrow("POSTIZ_DRAFT_NOT_UNKNOWN");
        unclear = false;
        expect(
          data(await handoffPostizDraft(s, input, client.deps)).status,
        ).toBe("accepted");
        vi.unstubAllEnvs();
      });
      it("allows a new attempt only after a clearly rejected request", async () => {
        vi.stubEnv("ENABLE_POSTIZ_DRAFTS", "true");
        const reviewed = await reviewedDraft();
        let reject = true;
        const client = fakeClient(async () => {
          if (reject) throw new ConnectorError("HTTP_400", "rejected");
          return accepted();
        });
        const input = {
          contentId: reviewed.id,
          version: reviewed.version,
          confirmDraftOnly: true,
        };
        expect(
          data(await handoffPostizDraft(s, input, client.deps)).status,
        ).toBe("failed");
        reject = false;
        expect(
          data(await handoffPostizDraft(s, input, client.deps)).status,
        ).toBe("accepted");
        expect(client.calls).toHaveLength(2);
        vi.unstubAllEnvs();
      });
    });
    it("rejects a draft that repeats the primary CTA for several posts", async () => {
      const { content } = await statusDraft(
        "The presale is live. Learn more.\n\nThe presale is live. Learn more.",
      );
      expect(
        (await run((tx) => checkClaims(tx, s, content.id))).problems,
      ).toContain("MULTIPLE_PRIMARY_CTAS");
    });
    it("requires owner review for extra marketing copy outside the claim ledger", async () => {
      const { content } = await statusDraft(
        "The presale is live. A new opportunity. Learn more.",
      );
      expect(
        (await run((tx) => checkClaims(tx, s, content.id))).problems,
      ).toContain("HUMAN_CONTENT_REVIEW_REQUIRED");
    });
    it("treats the mission CTA as approved copy when the model links it to the official URL fact", async () => {
      const { content } = await statusDraft();
      const linkFactId = await run(async (tx) => {
        const profile = await tx.projectMarketingProfile.findFirstOrThrow({
          where: { projectId: s.projectId },
        });
        return (profile.data as any).officialLinks[0].factId as string;
      });
      const linked = await run((tx) =>
        update(tx, s, content, {
          ...data(content),
          claims: [
            data(content).claims[0],
            { kind: "fact", text: "Learn more", factId: linkFactId },
          ],
        }),
      );
      expect(await run((tx) => checkClaims(tx, s, linked.id))).toMatchObject({
        valid: true,
        problems: [],
      });
      const other = await run((tx) =>
        update(tx, s, linked, {
          ...data(linked),
          body: "The presale is live. Explore the beta. Learn more.",
          claims: [
            data(content).claims[0],
            { kind: "fact", text: "Explore the beta.", factId: linkFactId },
            { kind: "style", text: "Learn more." },
          ],
        }),
      );
      const problems = (await run((tx) => checkClaims(tx, s, other.id)))
        .problems;
      expect(problems).toContain("FACT_VALUE_MISMATCH");
      expect(problems).toContain("FACT_OUTSIDE_EVIDENCE");
    });
    it.each(["product", "presale"] as const)(
      "%s generation uses the current profile, intended CTA and official link",
      async (campaignType) => {
        const targetUrl = await setCampaign(campaignType);
        const content = await generateMissionLive(s, missionId, randomUUID());
        const goal = JSON.parse(provider.generate.mock.calls[0]![0].goal);
        expect(goal.campaign).toMatchObject({
          profileVersion: 1,
          campaignType,
          product: "Approved product",
          language: "en",
          intendedPrimaryCta: "Learn more.",
          officialTargetUrl: targetUrl,
          targetChannel: "test",
          channelProvider: "x",
          voice: ["Clear and natural"],
          guardrails: ["No guaranteed returns"],
          strategy:
            campaignType === "presale"
              ? "State only verified presale facts"
              : "Explain the product workflow",
        });
        expect(goal).toMatchObject({
          missionId,
          evidenceId: data(content).evidenceId,
          channel: "test",
          contentType: "social",
          channelConstraints: {
            approvedChannels: ["test"],
            approvedContentTypes: ["social"],
            providerIdentifier: "x",
            characterLimit: 280,
            countingMethod: "conservative_x_weighted",
            appendedTargetUrl: targetUrl,
            reservedCharacters: 1 + targetUrl.length + 23,
            bodyCharacterBudget: 280 - 1 - targetUrl.length - 23,
          },
        });
        expect(data(content).targetUrl).toBe(targetUrl);
        await expect(
          run((tx) =>
            assertContentCampaignContext(tx, s, {
              ...data(content),
              targetUrl: "https://other.example.invalid",
            }),
          ),
        ).rejects.toThrow("CONTENT_TARGET_URL_MISMATCH");
        expect(
          await run((tx) => profileGuardrailProblems(tx, s, data(content))),
        ).toContain("PRIMARY_CTA_REQUIRED");
      },
    );
    it("uses an exact confirmed Mission topic to avoid unrelated Fact overflow", async () => {
      await run(async (tx) => {
        const validFrom = new Date(Date.now() - 3600000).toISOString();
        await setFact(tx, s, {
          key: "product.target",
          value: "Users remain in control of their accounts.",
          valueType: "text",
          language: "en",
          sourceId,
          validFrom,
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        for (let index = 0; index < 18; index++)
          await setFact(tx, s, {
            key: `product.noise_${index}`,
            value: `Unrelated fixture ${index} ${"filler ".repeat(90)}`,
            valueType: "text",
            language: "en",
            sourceId,
            validFrom,
            status: "verified",
            publicUse: true,
            modelUse: true,
          });
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          goal: "Explain the product target to users",
          allowedTopics: ["product.target"],
          chatProposalId: randomUUID(),
          chatCostCeilingMicros: 10_000,
        });
        const broad = await retrieve(tx, s, {
          query: "Explain the product target to users",
          sourceIds: [sourceId],
          language: "en",
          purpose: "public",
          forModel: true,
        });
        expect(data(broad).status).toBe("insufficient_evidence");
        expect(data(broad).gaps).toContain("fact_context_limit");
      });
      const content = await generateMissionLive(s, missionId, randomUUID());
      const evidence = await run((tx) =>
        tx.entity.findUniqueOrThrow({
          where: { id: data(content).evidenceId },
        }),
      );
      expect(data(evidence).status).toBe("ready");
      expect(
        data(evidence).facts.map((fact: { key: string }) => fact.key),
      ).toEqual(["product.target"]);
    });
    it("inserts the verbatim fact for a placeholder so review passes without paraphrase", async () => {
      await setCampaign("product");
      const value =
        "Users remain in control of their exchange accounts, wallets and trading decisions.";
      await run(async (tx) => {
        await setFact(tx, s, {
          key: "product.user_control",
          value,
          valueType: "text",
          language: "en",
          sourceId,
          validFrom: new Date(Date.now() - 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          factKeys: ["product.user_control"],
          chatProposalId: randomUUID(),
          chatCostCeilingMicros: 10_000,
        });
      });
      provider.generate.mockImplementation(async (params: any) => {
        const fact = params.evidence.facts.find(
          (f: any) => f.key === "product.user_control",
        );
        return {
          ...generated(),
          output: {
            title: "Control",
            body: `{{fact:${fact.id}}}`,
            claims: [
              { kind: "fact", text: `{{fact:${fact.id}}}`, factId: fact.id },
            ],
          },
        };
      });
      const content = await generateMissionLive(s, missionId, randomUUID());
      expect(data(content).body).toBe(value);
      expect(data(content).claims[0].text).toBe(value);
      const review = await run((tx) => checkClaims(tx, s, content.id));
      expect(review.problems).not.toContain("CLAIM_NOT_IN_CONTENT");
      expect(review.problems).not.toContain("FACT_PLACEHOLDER_UNRESOLVED");
      expect(review.problems).not.toContain("FACT_VALUE_MISMATCH");
      expect(review.problems).not.toContain("FACT_OUTSIDE_EVIDENCE");
    });
    it.each([
      ["telegram", 4096, "utf16_units"],
      ["linkedin", 3000, "utf16_units"],
      ["unmapped-provider", null, null],
    ] as const)(
      "%s generation contract uses the assigned provider capability",
      async (identifier, limit, countingMethod) => {
        const targetUrl = await setCampaign("product");
        await run(async (tx) => {
          const connector = await tx.entity.findFirstOrThrow({
            where: { projectId: s.projectId, kind: "connectors" },
          });
          await update(tx, s, connector, {
            ...data(connector),
            channels: [{ id: "test", name: "Assigned", identifier }],
          });
        });
        await generateMissionLive(s, missionId, randomUUID());
        const goal = JSON.parse(provider.generate.mock.calls[0]![0].goal);
        expect(goal.campaign.channelProvider).toBe(identifier);
        expect(goal.channelConstraints).toMatchObject({
          providerIdentifier: identifier,
          characterLimit: limit,
          countingMethod,
          appendedTargetUrl: targetUrl,
        });
      },
    );
    it.each([
      [false, 280],
      [true, 4_000],
    ] as const)(
      "x generation contract with long posts %s uses limit %s",
      async (longPosts, limit) => {
        await setCampaign("product");
        await run(async (tx) => {
          const connector = await tx.entity.findFirstOrThrow({
            where: { projectId: s.projectId, kind: "connectors" },
          });
          await update(tx, s, connector, {
            ...data(connector),
            channels: [{ id: "test", name: "Assigned", identifier: "x" }],
            xLongPostIntegrationIds: longPosts ? ["test"] : [],
          });
        });
        await generateMissionLive(s, missionId, randomUUID());
        const goal = JSON.parse(provider.generate.mock.calls[0]![0].goal);
        expect(goal.channelConstraints).toMatchObject({
          providerIdentifier: "x",
          characterLimit: limit,
          countingMethod: "conservative_x_weighted",
        });
      },
    );
    it("plans each generated post at the channel's daily posting time", async () => {
      await setCampaign("product");
      await run(async (tx) => {
        const connector = await tx.entity.findFirstOrThrow({
          where: { projectId: s.projectId, kind: "connectors" },
        });
        await update(tx, s, connector, {
          ...data(connector),
          channels: [{ id: "test", name: "Assigned", identifier: "telegram" }],
          postingTimes: { test: "17:00" },
        });
      });
      const content = await generateMissionLive(s, missionId, randomUUID());
      const { mission, project } = await run(async (tx) => ({
        mission: await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        }),
        project: await tx.project.findUniqueOrThrow({
          where: { id: s.projectId },
        }),
      }));
      const expected = postingSlot(
        data(mission).startAt,
        "17:00",
        project.timezone,
        0,
      )!;
      if (expected < new Date(data(mission).endAt))
        expect(data(content).scheduledAt).toBe(expected.toISOString());
      else expect(data(content).scheduledAt).toBeUndefined();
    });
    it("autopilot shows each draft the channel's recent posts so a later day does not repeat one", async () => {
      // Production uLiquid, 2026-10-06: the X drafts for 6 and 11 October were
      // identical; each day is its own mission and saw no other draft.
      await setCampaign("product");
      const day = 86_400_000;
      const second = await run(async (tx) => {
        await setFact(tx, s, {
          key: "product.user_control",
          value: "Users remain in control of their accounts.",
          valueType: "text",
          language: "en",
          sourceId,
          validFrom: new Date(Date.now() - 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        const autopilotDay = (offset: number) => ({
          ...data(mission),
          factKeys: ["product.user_control"],
          autopilot: true,
          plannedSlotAt: new Date(Date.now() + offset * day).toISOString(),
        });
        await update(tx, s, mission, autopilotDay(1));
        return create(tx, s, "missions", autopilotDay(5));
      });
      provider.generate.mockImplementation(async () => ({
        ...generated(),
        output: {
          title: "Control first",
          body:
            provider.generate.mock.calls.length > 2
              ? "A shorter user-control explanation."
              : provider.generate.mock.calls.length > 1
                ? "A distinct explanation of user control."
                : "Approved fixture content.",
          claims: [{ text: "Fixture style", kind: "style" }],
        },
      }));
      await generateMissionLive(s, missionId, randomUUID());
      const firstGoal = JSON.parse(
        provider.generate.mock.calls.at(-1)![0].goal,
      );
      expect(firstGoal.recentChannelPosts).toEqual([]);
      await generateMissionLive(s, second.id, randomUUID());
      const secondGoal = JSON.parse(
        provider.generate.mock.calls.at(-1)![0].goal,
      );
      expect(secondGoal.recentChannelPosts).toEqual([
        { title: "Control first", claims: ["Fixture style"] },
      ]);
    });
    it("shows a package draft the package's drafts for its other channels", async () => {
      // Production uLiquid, 2026-10-06: a package's X and Telegram drafts were
      // the same text; each channel is its own mission.
      await setCampaign("product");
      const packageId = randomUUID();
      const telegram = await run(async (tx) => {
        await setFact(tx, s, {
          key: "product.user_control",
          value: "Users remain in control of their accounts.",
          valueType: "text",
          language: "en",
          sourceId,
          validFrom: new Date(Date.now() - 3600000).toISOString(),
          status: "verified",
          publicUse: true,
          modelUse: true,
        });
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        const packageMission = {
          ...data(mission),
          factKeys: ["product.user_control"],
          packageId,
          chatCostCeilingMicros: 10_000,
        };
        await update(tx, s, mission, packageMission);
        return create(tx, s, "missions", packageMission);
      });
      provider.generate.mockImplementation(async () => ({
        ...generated(),
        output: {
          title: "Control on X",
          body:
            provider.generate.mock.calls.length > 2
              ? "A shorter user-control explanation."
              : provider.generate.mock.calls.length > 1
                ? "A distinct explanation of user control."
                : "Approved fixture content.",
          claims: [{ text: "Fixture style", kind: "style" }],
        },
      }));
      await generateMissionLive(s, missionId, randomUUID());
      const firstGoal = JSON.parse(
        provider.generate.mock.calls.at(-1)![0].goal,
      );
      expect(firstGoal.packageDrafts).toEqual([]);
      await generateMissionLive(s, telegram.id, randomUUID());
      const secondGoal = JSON.parse(
        provider.generate.mock.calls.at(-1)![0].goal,
      );
      expect(secondGoal.packageDrafts).toEqual([
        expect.objectContaining({
          title: "Control on X",
          body: "Approved fixture content.",
        }),
      ]);
      expect(secondGoal.recentChannelPosts).toEqual([
        { title: "Control on X", claims: ["Fixture style"] },
      ]);
      // A revision rewrites its own previous draft and sees no sibling drafts.
      const draft = (await run((tx) => list(tx, s, "content"))).find(
        (row) => data(row).missionId === missionId,
      )!;
      const revision = await run(async (tx) =>
        create(tx, s, "missions", {
          ...data(await entity(tx, s, "missions", telegram.id)),
          status: "ready",
          completedRuns: 0,
          revisionOf: {
            contentId: draft.id,
            version: draft.version,
            instruction: "Shorter",
          },
        }),
      );
      await generateMissionLive(s, revision.id, randomUUID());
      const revisionGoal = JSON.parse(
        provider.generate.mock.calls.at(-1)![0].goal,
      );
      expect(revisionGoal.packageDrafts).toBeUndefined();
    });
    it("rejects a stale profile before any paid query or text call", async () => {
      await setCampaign("product");
      await run((tx) =>
        tx.projectMarketingProfile.updateMany({
          where: { projectId: s.projectId },
          data: { version: 2 },
        }),
      );
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("MARKETING_PROFILE_VERSION_REQUIRED");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("rejects a non-official target URL before any paid call", async () => {
      await setCampaign("product");
      await run(async (tx) => {
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          targetUrl: "https://unapproved.example.invalid",
        });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("TARGET_URL_NOT_OFFICIAL");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("rejects a channel outside the policy before any paid call", async () => {
      await setCampaign("product");
      await run(async (tx) => {
        const current = await tx.entity.findFirstOrThrow({
          where: { projectId: s.projectId, kind: "policies" },
        });
        await update(tx, s, current, {
          ...data(current),
          channels: ["different"],
        });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("SCOPE_NOT_ALLOWED");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("rejects a policy-disallowed official link before any paid call", async () => {
      await setCampaign("product");
      await run(async (tx) => {
        const current = await tx.entity.findFirstOrThrow({
          where: { projectId: s.projectId, kind: "policies" },
        });
        await update(tx, s, current, {
          ...data(current),
          allowedOrigins: [],
        });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("LINK_NOT_ALLOWED");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("rejects a withdrawn official-link source before any paid call", async () => {
      await setCampaign("product");
      await run((tx) => setSourceRights(tx, s, sourceId, { modelUse: false }));
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("OFFICIAL_LINK_FACT_MODEL_USE_REQUIRED");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("settles model cost and refuses output when the profile changes in flight", async () => {
      await setCampaign("product");
      provider.generate.mockImplementation(async () => {
        await run((tx) =>
          tx.projectMarketingProfile.updateMany({
            where: { projectId: s.projectId },
            data: { version: 2 },
          }),
        );
        return generated();
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("MARKETING_PROFILE_VERSION_REQUIRED");
      await settled("text", 77n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(0);
    });
    it("rejects output when the assigned channel changes during generation", async () => {
      await setCampaign("product");
      provider.generate.mockImplementation(async () => {
        await run(async (tx) => {
          const connector = await tx.entity.findFirstOrThrow({
            where: { projectId: s.projectId, kind: "connectors" },
          });
          await update(tx, s, connector, {
            ...data(connector),
            assignedIntegrationIds: [],
          });
        });
        return generated();
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("GENERATION_DEPENDENCY_CHANGED");
      await settled("text", 77n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(0);
    });
    it("A12/SR01: source withdrawal after model response records cost, refuses content, and retry makes no paid call", async () => {
      const jobId = randomUUID();
      provider.generate.mockImplementation(async () => {
        await run((tx) =>
          setSourceRights(tx, s, sourceId, { modelUse: false }),
        );
        return generated();
      });
      await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
        "GENERATION_DEPENDENCY_CHANGED",
      );
      await settled("text", 77n);
      await settled("query_embedding", 7n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(0);
      await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
        "RESERVATION_ALREADY_USED",
      );
      expect(provider.generate).toHaveBeenCalledTimes(1);
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("pause during model response refuses output after settling actual usage", async () => {
      provider.generate.mockImplementation(async () => {
        await run((tx) =>
          tx.project.update({
            where: { id: s.projectId },
            data: { paused: true, generation: { increment: 1 } },
          }),
        );
        return generated();
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("GENERATION_DEPENDENCY_CHANGED");
      await settled("text", 77n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(0);
    });
    it("mission and paid mandate expiry during a response refuse output after settling", async () => {
      let clock: ReturnType<typeof vi.spyOn> | undefined;
      provider.generate.mockImplementation(async () => {
        clock = vi
          .spyOn(Date, "now")
          .mockReturnValue(Date.now() + 2 * 86400000);
        return generated();
      });
      try {
        await expect(
          generateMissionLive(s, missionId, randomUUID()),
        ).rejects.toThrow("GENERATION_DEPENDENCY_CHANGED");
      } finally {
        clock?.mockRestore();
      }
      await settled("text", 77n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(0);
    });
    it("query and text share the owner per-run budget instead of each spending the full cap", async () => {
      await run(async (tx) => {
        const p = await tx.entity.findFirstOrThrow({
          where: { kind: "policies" },
        });
        await update(tx, s, p, { ...data(p), perRunBudgetMicros: 1000 });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("RUN_BUDGET_EXCEEDED");
      await settled("query_embedding", 7n);
      expect(provider.embed).toHaveBeenCalledTimes(1);
      expect(provider.generate).not.toHaveBeenCalled();
      expect(
        await run((tx) =>
          tx.budgetReservation.count({ where: { category: "text" } }),
        ),
      ).toBe(0);
    });
    it("an unresolved prior work package cannot start another paid generation", async () => {
      await run(async (tx) => {
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          status: "awaiting_followup",
          completedRuns: 1,
        });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("MISSION_NOT_READY");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(provider.generate).not.toHaveBeenCalled();
    });
    it("unknown provider outcome holds reservation and cannot be silently retried", async () => {
      provider.generate.mockRejectedValue(
        new Error("Synthetic transport uncertainty"),
      );
      const jobId = randomUUID();
      await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
        "MODEL_OUTCOME_OR_COST_UNKNOWN",
      );
      const row = await run((tx) =>
        tx.budgetReservation.findFirstOrThrow({ where: { category: "text" } }),
      );
      expect(row).toMatchObject({
        state: "unknown",
        settledMicros: null,
        amountMicros: 1000n,
      });
      await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
        "RESERVATION_ALREADY_USED",
      );
      expect(provider.generate).toHaveBeenCalledTimes(1);
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("traces a successful generation: one run, query embedding span, model span, both reservations attributed", async () => {
      await generateMissionLive(s, missionId, randomUUID());
      const { runs, spans } = await telemetry();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        kind: "generation",
        agentName: "orbit_generator",
        taskClass: "draft_social",
        subjectType: "job",
        missionId,
        status: "succeeded",
        errorCode: null,
      });
      expect(spans.map((x) => [x.type, x.name, x.status]).sort()).toEqual([
        ["embedding", "embeddings.create", "succeeded"],
        ["model_call", "responses.create", "succeeded"],
      ]);
      const model = spans.find((x) => x.type === "model_call")!;
      expect(model).toMatchObject({
        runId: runs[0]!.id,
        model: "synthetic-test-model",
        costMicros: 77n,
        providerResponseId: "resp_test",
        inputTokens: 40,
      });
      const embeddingSpan = spans.find((x) => x.type === "embedding")!;
      expect(embeddingSpan).toMatchObject({
        runId: runs[0]!.id,
        costMicros: 7n,
        model: "text-embedding-3-small",
      });
      const rows = await run((tx) => tx.budgetReservation.findMany());
      expect(rows).toHaveLength(2);
      for (const row of rows)
        expect(row).toMatchObject({ agentRunId: runs[0]!.id, missionId });
      expect(rows.find((x) => x.category === "text")).toMatchObject({
        taskClass: "draft_social",
        model: "synthetic-test-model",
      });
      expect(model.budgetReservationId).toBe(
        rows.find((x) => x.category === "text")!.id,
      );
      expect(embeddingSpan.budgetReservationId).toBe(
        rows.find((x) => x.category === "query_embedding")!.id,
      );
      expect(
        await run((tx) => tx.agentRun.count({ where: { kind: "retrieval" } })),
      ).toBe(0);
    });
    it("traces a blog mission as draft_blog", async () => {
      await run(async (tx) => {
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, {
          ...data(mission),
          contentType: "blog",
        });
        const policy = await tx.entity.findFirstOrThrow({
          where: { kind: "policies" },
        });
        await update(tx, s, policy, {
          ...data(policy),
          contentTypes: ["social", "blog"],
        });
      });
      await generateMissionLive(s, missionId, randomUUID());
      expect((await telemetry()).runs[0]).toMatchObject({
        taskClass: "draft_blog",
      });
    });
    describe("task-class routes", () => {
      const rate = (
        inputMicrosPerMillion: number,
        outputMicrosPerMillion: number,
      ) => ({
        inputMicrosPerMillion,
        outputMicrosPerMillion,
        verifiedAt: new Date().toISOString(),
      });
      const configure = (taskRoutes?: Record<string, unknown>) =>
        run((tx) =>
          saveOpenAiConfiguration(tx, s, {
            apiKey: "synthetic-no-provider-call-key",
            verifiedModels: [
              "gpt-5.6-luna",
              "gpt-5.6-terra",
              "gpt-5.6-sol",
              "text-embedding-3-small",
            ],
            rateCard: {
              "gpt-5.6-terra": rate(1000, 1000000),
              "text-embedding-3-small": rate(1000, 1000),
            },
            ...(taskRoutes ? { taskRoutes } : {}),
          }),
        );
      const configurationVersion = () =>
        run(
          async (tx) =>
            (
              await tx.entity.findFirstOrThrow({
                where: { projectId: s.projectId, kind: "openai_configuration" },
              })
            ).version,
        );
      // The text reservation is the real estimate for the sent payload and ceiling.
      const expectTextReservation = async (
        call: {
          goal: string;
          evidence: unknown;
          route: { model: string };
          runtime: any;
        },
        ceiling: number,
      ) => {
        const bytes = Buffer.byteLength(
          JSON.stringify({ goal: call.goal, evidence: call.evidence }),
        );
        const actual = await vi.importActual<
          typeof import("../../../packages/ai/src/index.ts")
        >("../../../packages/ai/src/index.ts");
        const reservation = await run((tx) =>
          tx.budgetReservation.findFirstOrThrow({
            where: { category: "text" },
          }),
        );
        expect(reservation.amountMicros).toBe(
          BigInt(
            actual.estimateCost(
              call.route.model,
              bytes + 4000,
              ceiling,
              call.runtime,
            ),
          ),
        );
      };
      it("sends the stored draft_social route, reserves its ceiling and records the route version", async () => {
        const stored = {
          model: "gpt-5.6-terra",
          reasoningEffort: "low",
          maxOutputTokens: 2400,
        };
        await configure({ draft_social: stored });
        provider.actualRouting = true;
        await generateMissionLive(s, missionId, randomUUID());
        const call = provider.generate.mock.calls[0]![0];
        expect(call.route).toEqual(stored);
        expect(call).not.toHaveProperty("model");
        await expectTextReservation(call, 2400);
        const { runs } = await telemetry();
        expect(runs[0]!.routeVersion).toBe(await configurationVersion());
        expect(runs[0]!.routeVersion).toBeGreaterThan(0);
      });
      it("keeps the legacy tier route and 1800 ceiling without task routes", async () => {
        await configure();
        provider.actualRouting = true;
        await generateMissionLive(s, missionId, randomUUID());
        const call = provider.generate.mock.calls[0]![0];
        expect(call.route).toEqual({
          model: "gpt-5.6-terra",
          maxOutputTokens: 1800,
        });
        expect("reasoningEffort" in call.route).toBe(false);
        await expectTextReservation(call, 1800);
        const { runs } = await telemetry();
        expect(runs[0]!.routeVersion).toBe(await configurationVersion());
      });
      it("fails closed when the configuration changes before the text reservation", async () => {
        await configure();
        provider.actualRouting = true;
        // A new configuration version commits during the query embedding.
        provider.embed.mockImplementation(async () => {
          await configure();
          return embedding();
        });
        await expect(
          generateMissionLive(s, missionId, randomUUID()),
        ).rejects.toThrow("GENERATION_DEPENDENCY_CHANGED");
        expect(provider.generate).not.toHaveBeenCalled();
        expect(
          await run((tx) =>
            tx.budgetReservation.count({ where: { category: "text" } }),
          ),
        ).toBe(0);
      });
      it("fails closed when the configuration changes between reservation and transmission", async () => {
        await configure();
        provider.actualRouting = true;
        const observer = createClient(process.env.TEST_DATABASE_URL!);
        const lockKey = s.workspaceId + ":" + s.projectId;
        let saving: Promise<unknown> | null = null;
        provider.afterReserve = async (category) => {
          if (category !== "text" || saving) return;
          // The save queues behind this transaction's project lock, so it
          // commits before the transmit step can take the lock.
          saving = configure();
          for (let attempt = 0; attempt < 500; attempt++) {
            const [row] = await observer.$queryRaw<{ waiting: bigint }[]>`
              SELECT count(*) AS waiting FROM pg_locks
              WHERE locktype = 'advisory' AND NOT granted
                AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${lockKey}, 0)`;
            if (row!.waiting > 0n) return;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          throw new Error("SYNTHETIC_SAVE_NEVER_QUEUED");
        };
        try {
          await expect(
            generateMissionLive(s, missionId, randomUUID()),
          ).rejects.toThrow("GENERATION_DEPENDENCY_CHANGED");
          await saving;
        } finally {
          provider.afterReserve = null;
          await observer.$disconnect();
        }
        expect(provider.generate).not.toHaveBeenCalled();
        const reservation = await run((tx) =>
          tx.budgetReservation.findFirstOrThrow({
            where: { category: "text" },
          }),
        );
        expect(reservation.state).toBe("reserved");
      });
      const textReservations = () =>
        run((tx) =>
          tx.budgetReservation.count({ where: { category: "text" } }),
        );
      it("fails closed before any text reservation when the routed model has no price", async () => {
        await run((tx) =>
          saveOpenAiConfiguration(tx, s, {
            apiKey: "synthetic-no-provider-call-key",
            verifiedModels: [
              "gpt-5.6-luna",
              "gpt-5.6-terra",
              "gpt-5.6-sol",
              "text-embedding-3-small",
            ],
            rateCard: {
              "gpt-5.6-terra": rate(1000, 1000000),
              "text-embedding-3-small": rate(1000, 1000),
            },
            taskRoutes: {
              draft_social: { model: "gpt-5.6-sol", maxOutputTokens: 1800 },
            },
          }),
        );
        provider.actualRouting = true;
        await expect(
          generateMissionLive(s, missionId, randomUUID()),
        ).rejects.toThrow("CURRENT_PRICE_REQUIRED");
        expect(provider.generate).not.toHaveBeenCalled();
        expect(await textReservations()).toBe(0);
      });
      it("fails closed before any text reservation for a stored route whose model is no longer verified", async () => {
        await configure({
          draft_social: { model: "gpt-5.6-sol", maxOutputTokens: 1800 },
        });
        // A legacy or hand-edited row: saving would reject this combination.
        await run(async (tx) => {
          const row = await tx.entity.findFirstOrThrow({
            where: { projectId: s.projectId, kind: "openai_configuration" },
          });
          const stored = row.data as Record<string, unknown>;
          await tx.entity.update({
            where: { id: row.id },
            data: {
              data: {
                ...stored,
                verifiedModels: (stored.verifiedModels as string[]).filter(
                  (model) => model !== "gpt-5.6-sol",
                ),
              },
            },
          });
        });
        provider.actualRouting = true;
        await expect(
          generateMissionLive(s, missionId, randomUUID()),
        ).rejects.toThrow("MODEL_CAPABILITY_NOT_VERIFIED");
        expect(provider.generate).not.toHaveBeenCalled();
        expect(await textReservations()).toBe(0);
      });
      it("records no route version for the environment configuration", async () => {
        await generateMissionLive(s, missionId, randomUUID());
        expect((await telemetry()).runs[0]!.routeVersion).toBeNull();
      });
    });
    it.each(["MODEL_OUTPUT_NOT_VALID", "MODEL_EVIDENCE_ABSTENTION"] as const)(
      "settles the known cost of an unusable %s response and fails the run",
      async (code) => {
        provider.generate.mockRejectedValue(
          new GenerationOutputError(
            code,
            { ...generated().usage, costMicros: 55 },
            "resp_unusable",
          ),
        );
        const jobId = randomUUID();
        const failure = await generateMissionLive(s, missionId, jobId).catch(
          (error: unknown) => error,
        );
        // The worker stores error.message as the job error.
        expect((failure as Error).message).toBe(code);
        const row = await run((tx) =>
          tx.budgetReservation.findFirstOrThrow({
            where: { category: "text" },
          }),
        );
        expect(row).toMatchObject({ state: "settled", settledMicros: 55n });
        const { runs, spans } = await telemetry();
        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({
          kind: "generation",
          status: "failed",
          errorCode: code,
        });
        expect(spans.find((x) => x.type === "model_call")).toMatchObject({
          status: "failed",
          errorCode: code,
          costMicros: 55n,
          inputTokens: 40,
          outputTokens: 20,
          providerResponseId: "resp_unusable",
          budgetReservationId: row.id,
        });
        expect(
          await run((tx) =>
            tx.entity.count({
              where: { projectId: s.projectId, kind: "content" },
            }),
          ),
        ).toBe(0);
        await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
          "RESERVATION_ALREADY_USED",
        );
        expect(provider.generate).toHaveBeenCalledTimes(1);
      },
    );
    it("releases the reservation of a request the provider rejected", async () => {
      provider.generate.mockRejectedValue(
        APIError.generate(
          400,
          { error: { message: "Unsupported value: 'reasoning.effort'" } },
          "Unsupported value",
          new Headers(),
        ),
      );
      const jobId = randomUUID();
      const failure = await generateMissionLive(s, missionId, jobId).catch(
        (error: unknown) => error,
      );
      // The worker stores error.message as the job error; NOT_ keeps it from retrying.
      expect((failure as Error).message).toBe("MODEL_REQUEST_NOT_ACCEPTED");
      const row = await run((tx) =>
        tx.budgetReservation.findFirstOrThrow({ where: { category: "text" } }),
      );
      expect(row).toMatchObject({ state: "settled", settledMicros: 0n });
      const { runs, spans } = await telemetry();
      expect(runs[0]).toMatchObject({
        status: "failed",
        errorCode: "MODEL_REQUEST_NOT_ACCEPTED",
      });
      expect(spans.find((x) => x.type === "model_call")).toMatchObject({
        status: "failed",
        errorCode: "MODEL_REQUEST_NOT_ACCEPTED",
        costMicros: 0n,
        budgetReservationId: row.id,
      });
      await expect(generateMissionLive(s, missionId, jobId)).rejects.toThrow(
        "RESERVATION_ALREADY_USED",
      );
      expect(provider.generate).toHaveBeenCalledTimes(1);
    });
    it("traces an unknown generation outcome as unknown span and failed run", async () => {
      provider.generate.mockRejectedValue(
        new Error("Synthetic transport uncertainty"),
      );
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("MODEL_OUTCOME_OR_COST_UNKNOWN");
      const { runs, spans } = await telemetry();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        kind: "generation",
        status: "failed",
        errorCode: "MODEL_OUTCOME_OR_COST_UNKNOWN",
      });
      const model = spans.find((x) => x.type === "model_call")!;
      expect(model).toMatchObject({
        status: "unknown",
        errorCode: "MODEL_OUTCOME_OR_COST_UNKNOWN",
        costMicros: null,
      });
      const row = await run((tx) =>
        tx.budgetReservation.findFirstOrThrow({ where: { category: "text" } }),
      );
      expect(row.state).toBe("unknown");
      expect(model.budgetReservationId).toBe(row.id);
    });
    it("a precondition failure before any paid step creates no run", async () => {
      await run(async (tx) => {
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        await update(tx, s, mission, { ...data(mission), status: "draft" });
      });
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("MISSION_NOT_READY");
      expect((await telemetry()).runs).toHaveLength(0);
    });
    it("traces a standalone retrieval with its own run and attributed query reservation", async () => {
      await retrieveHybrid(s, {
        query: "PAIDRACE529",
        sourceIds: [sourceId],
        purpose: "public",
        forModel: true,
      });
      const { runs, spans } = await telemetry();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        kind: "retrieval",
        agentName: "orbit_retrieval",
        taskClass: "query_embedding",
        subjectType: "retrieval_key",
        status: "succeeded",
      });
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        type: "embedding",
        status: "succeeded",
        costMicros: 7n,
      });
      const row = await run((tx) => tx.budgetReservation.findFirstOrThrow());
      expect(row).toMatchObject({
        agentRunId: runs[0]!.id,
        taskClass: "query_embedding",
        model: "text-embedding-3-small",
      });
    });
    it("records an unknown embedding span and failed run when the query embedding throws", async () => {
      provider.embed.mockRejectedValue(new Error("Synthetic transport"));
      await expect(
        retrieveHybrid(s, {
          query: "PAIDRACE529",
          sourceIds: [sourceId],
          purpose: "public",
          forModel: true,
        }),
      ).rejects.toThrow("QUERY_EMBEDDING_COST_UNKNOWN");
      const { runs, spans } = await telemetry();
      expect(runs[0]).toMatchObject({
        status: "failed",
        errorCode: "QUERY_EMBEDDING_COST_UNKNOWN",
      });
      expect(spans[0]).toMatchObject({
        status: "unknown",
        errorCode: "QUERY_EMBEDDING_COST_UNKNOWN",
        costMicros: null,
      });
    });
    it("traces a document embedding batch under an ingestion run", async () => {
      await embedDocument(s, documentId, randomUUID());
      const { runs, spans } = await telemetry();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        kind: "ingestion",
        agentName: "orbit_ingestion",
        taskClass: "document_embedding",
        subjectType: "document_version",
        status: "succeeded",
      });
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        type: "embedding",
        status: "succeeded",
      });
      const row = await run((tx) => tx.budgetReservation.findFirstOrThrow());
      expect(row).toMatchObject({
        agentRunId: runs[0]!.id,
        taskClass: "document_embedding",
      });
    });
    it("traces a reindex batch under a reindex run", async () => {
      // One vector per indexed chunk (the fixture has two documents).
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      const index = await run((tx) =>
        beginIndexBuild(tx, s, EMBEDDING_PROFILE),
      );
      await buildIndexBatch(s, index.id, randomUUID());
      const { runs, spans } = await telemetry();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        kind: "reindex",
        agentName: "orbit_reindex",
        taskClass: "index_build",
        subjectType: "index_generation",
        subjectId: index.id,
        status: "succeeded",
      });
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        type: "embedding",
        status: "succeeded",
      });
    });
    it("query policy pause preserves cost and refuses the now-unapproved evidence result", async () => {
      provider.embed.mockImplementation(async () => {
        await run((tx) =>
          tx.project.update({
            where: { id: s.projectId },
            data: { paused: true },
          }),
        );
        return embedding();
      });
      await expect(
        retrieveHybrid(s, {
          query: "PAIDRACE529",
          sourceIds: [sourceId],
          purpose: "public",
          forModel: true,
        }),
      ).rejects.toThrow("QUERY_POLICY_CHANGED");
      await settled("query_embedding", 7n);
    });
    it("K17/K29: revoked source quarantines a successful document embedding result with its cost", async () => {
      provider.embed.mockImplementation(async () => {
        await run((tx) => revokeSource(tx, s, sourceId));
        return embedding();
      });
      const jobId = randomUUID();
      await expect(embedDocument(s, documentId, jobId)).rejects.toThrow(
        "SOURCE_UNAVAILABLE",
      );
      await settled("embedding", 7n);
      expect(await run((tx) => tx.chunkEmbedding.count())).toBe(0);
      await expect(embedDocument(s, documentId, jobId)).rejects.toThrow(
        "DOCUMENT_NOT_FOUND",
      );
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("K17/K29: persists and resumes a document larger than 32 chunks in bounded paid jobs", async () => {
      const document = await largeDocument(65);
      expect(document.chunks).toBe(65);
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));

      const secondJob = await embedDocument(
        s,
        document.documentId,
        randomUUID(),
      );
      expect(data(secondJob as { data: unknown })).toMatchObject({
        topic: "embedding",
        resourceId: document.documentId,
        status: "queued",
      });
      expect(
        await run((tx) =>
          tx.chunkEmbedding.count({
            where: { chunk: { documentVersionId: document.versionId } },
          }),
        ),
      ).toBe(32);

      const thirdJob = await embedDocument(
        s,
        document.documentId,
        (secondJob as { id: string }).id,
      );
      expect(data(thirdJob as { data: unknown })).toMatchObject({
        topic: "embedding",
        resourceId: document.documentId,
        status: "queued",
      });
      const completed = await embedDocument(
        s,
        document.documentId,
        (thirdJob as { id: string }).id,
      );

      expect(completed).toMatchObject({
        embedded: 1,
        stored: 65,
        total: 65,
        complete: true,
      });
      expect(provider.embed).toHaveBeenCalledTimes(3);
      expect(
        provider.embed.mock.calls.map((call) => (call[0] as string[]).length),
      ).toEqual([32, 32, 1]);
      expect(
        await run((tx) =>
          tx.chunkEmbedding.count({
            where: { chunk: { documentVersionId: document.versionId } },
          }),
        ),
      ).toBe(65);
      expect(
        await run((tx) =>
          tx.budgetReservation.findMany({
            where: { category: "embedding" },
            select: { state: true, settledMicros: true },
          }),
        ),
      ).toEqual([
        { state: "settled", settledMicros: 7n },
        { state: "settled", settledMicros: 7n },
        { state: "settled", settledMicros: 7n },
      ]);
      await embedDocument(s, document.documentId, randomUUID());
      expect(provider.embed).toHaveBeenCalledTimes(3);
    });
    it("K17: rechecks source rights before a chained embedding batch", async () => {
      const document = await largeDocument(33);
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      const nextJob = await embedDocument(s, document.documentId, randomUUID());
      expect(provider.embed).toHaveBeenCalledTimes(1);
      await run((tx) => setSourceRights(tx, s, sourceId, { modelUse: false }));
      await expect(
        embedDocument(s, document.documentId, (nextJob as { id: string }).id),
      ).rejects.toThrow(/MODEL_USE_FORBIDDEN|STALE_SOURCE_GENERATION/);
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("K17: rechecks document freshness before a chained embedding batch", async () => {
      const document = await largeDocument(33);
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      const nextJob = await embedDocument(s, document.documentId, randomUUID());
      expect(provider.embed).toHaveBeenCalledTimes(1);
      await run((tx) =>
        tx.documentVersion.update({
          where: { id: document.versionId },
          data: { validUntil: new Date(Date.now() - 1000) },
        }),
      );
      await expect(
        embedDocument(s, document.documentId, (nextJob as { id: string }).id),
      ).rejects.toThrow("DOCUMENT_NOT_FRESH");
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("resumes persisted progress after a terminal embedding batch", async () => {
      const document = await largeDocument(33);
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      const failedBatch = await embedDocument(
        s,
        document.documentId,
        randomUUID(),
      );
      await run((tx) =>
        tx.entity.update({
          where: { id: (failedBatch as { id: string }).id },
          data: {
            data: {
              ...data(failedBatch as { data: unknown }),
              status: "blocked_dependency",
              attempts: 3,
            },
          },
        }),
      );

      const resumed = await run((tx) =>
        queueDocumentEmbedding(tx, s, document.documentId),
      );
      expect((resumed as { id: string }).id).not.toBe(
        (failedBatch as { id: string }).id,
      );
      expect(data(resumed as { data: unknown })).toMatchObject({
        status: "queued",
        topic: "embedding",
      });
      const duplicateConfirmation = await run((tx) =>
        queueDocumentEmbedding(tx, s, document.documentId),
      );
      expect((duplicateConfirmation as { id: string }).id).toBe(
        (resumed as { id: string }).id,
      );
      await embedDocument(
        s,
        document.documentId,
        (resumed as { id: string }).id,
      );
      expect(provider.embed).toHaveBeenCalledTimes(2);
      expect(
        await run((tx) =>
          tx.chunkEmbedding.count({
            where: { chunk: { documentVersionId: document.versionId } },
          }),
        ),
      ).toBe(33);
    });
    it("K18/K29: changed source rights quarantine reindex response, preserve charge, and block retry", async () => {
      const index = await run((tx) =>
        beginIndexBuild(tx, s, EMBEDDING_PROFILE),
      );
      const jobId = randomUUID();
      provider.embed.mockImplementation(async () => {
        await run((tx) =>
          setSourceRights(tx, s, sourceId, { modelUse: false }),
        );
        return embedding();
      });
      await expect(buildIndexBatch(s, index.id, jobId)).rejects.toThrow(
        "INDEX_CORPUS_CHANGED",
      );
      await settled("reindex", 7n);
      expect(
        await run((tx) =>
          tx.chunkEmbedding.count({
            where: { indexGeneration: index.generation },
          }),
        ),
      ).toBe(0);
      await expect(buildIndexBatch(s, index.id, jobId)).rejects.toThrow(
        "INDEX_CORPUS_CHANGED",
      );
      expect(provider.embed).toHaveBeenCalledTimes(1);
      expect(
        data(
          await run((tx) =>
            tx.entity.findUniqueOrThrow({ where: { id: sourceId } }),
          ),
        ).modelUse,
      ).toBe(false);
    });
    it("resumes a checkpointed reindex delivery without buying another batch", async () => {
      await largeDocument(33);
      const index = await run((tx) => beginIndexBuild(tx, s, EMBEDDING_PROFILE));
      const firstJobId = randomUUID();
      const total = (index.manifest as unknown[]).length;
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      expect(await buildIndexBatch(s, index.id, firstJobId)).toMatchObject({
        stored: 32,
        total,
      });
      const successor = await run((tx) =>
        tx.entity.findFirstOrThrow({
          where: {
            kind: "jobs",
            data: { path: ["previousBatchJobId"], equals: firstJobId },
          },
        }),
      );
      expect(await buildIndexBatch(s, index.id, firstJobId)).toMatchObject({
        checkpointed: true,
      });
      expect(provider.embed).toHaveBeenCalledTimes(1);
      expect(await buildIndexBatch(s, index.id, successor.id)).toMatchObject({
        stored: total,
        total,
      });
      expect(provider.embed).toHaveBeenCalledTimes(2);
      expect(await buildIndexBatch(s, index.id, successor.id)).toMatchObject({
        complete: true,
      });
      expect(provider.embed).toHaveBeenCalledTimes(2);
    });

    it("does not return cached paid retrieval after its evidence source is revoked", async () => {
      const jobKey = "cached-retrieval:" + randomUUID();
      const input = {
        query: "PAIDRACE529",
        language: "en",
        forModel: true,
        purpose: "public" as const,
      };
      provider.embed.mockImplementation(async () => embedding());
      const evidence = await retrieveHybrid(s, input, jobKey);
      expect(data(evidence).items).toEqual(
        expect.arrayContaining([expect.objectContaining({ sourceId })]),
      );
      expect((await retrieveHybrid(s, input, jobKey)).id).toBe(evidence.id);
      await run((tx) => revokeSource(tx, s, sourceId));
      await expect(retrieveHybrid(s, input, jobKey)).rejects.toThrow(
        "RETRIEVAL_DEPENDENCY_CHANGED",
      );
      const fresh = await retrieveHybrid(s, input, jobKey + ":fresh");
      expect(data(fresh).items).toEqual([]);
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });

    async function evaluationFixture() {
      const privateDoc = await run(async (tx) => {
        const source = await create(tx, s, "sources", {
          name: "Internal evaluation fixture",
          type: "manual",
          status: "active",
          generation: 1,
          publicUse: false,
          modelUse: true,
          authority: "official",
          maxAgeHours: 168,
          allowedOrigins: [],
          allowedPaths: [],
        });
        return ingest(tx, s, {
          sourceId: source.id,
          externalId: "internal-eval",
          title: "Private evaluation",
          text: "Internal fixture document.",
          mimeType: "text/plain",
          language: "en",
          validFrom: new Date(Date.now() - 3600000).toISOString(),
        });
      });
      const ids = await run(async (tx) => ({
        public: (
          await tx.knowledgeChunk.findFirstOrThrow({
            where: { documentVersion: { documentId } },
          })
        ).id,
        private: (
          await tx.knowledgeChunk.findFirstOrThrow({
            where: { documentVersionId: privateDoc.versionId },
          })
        ).id,
      }));
      const index = await run((tx) =>
        beginIndexBuild(tx, s, EMBEDDING_PROFILE),
      );
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      await buildIndexBatch(s, index.id, randomUUID());
      provider.embed.mockClear();
      const input = {
        indexId: index.id,
        datasetVersion: "mocked-provider-evaluation-v1",
        confirmQueriesMayBeSentToOpenAI: true as const,
        cases: [
          ...Array.from({ length: 48 }, (_, i) => ({
            id: "answer-" + i,
            query: "Synthetic public query " + i,
            expectedChunkIds: [ids.public],
            forbiddenChunkIds: [],
            language: "en" as const,
            purpose: "public" as const,
          })),
          ...Array.from({ length: 16 }, (_, i) => ({
            id: "deny-" + i,
            query: "Synthetic private query " + i,
            expectedChunkIds: [],
            forbiddenChunkIds: [ids.private],
            language: "en" as const,
            purpose: "public" as const,
          })),
        ],
      };
      return { index, input };
    }
    it.each([
      ["reindex", "revoked"], ["reindex", "disabled"],
      ["evaluation", "revoked"], ["evaluation", "disabled"],
    ])("manual %s stops a %s module after reservation without a provider call", async (kind, change) => {
      let execute: () => Promise<unknown>;
      if (kind === "reindex") {
        const index = await run((tx) => beginIndexBuild(tx, s, EMBEDDING_PROFILE));
        execute = () => buildIndexBatch(s, index.id, randomUUID());
      } else {
        const { input } = await evaluationFixture();
        const job = await run((tx) => queueIndexEvaluation(tx, s, input));
        execute = () => runIndexEvaluation(s, data(job).resourceId, job.id);
      }
      provider.embed.mockClear();
      provider.afterReserve = async (category) => {
        if (category !== (kind === "reindex" ? "reindex" : "reindex_evaluation")) return;
        if (change === "revoked") {
          const grants = defaultEntitlements();
          setEntitlementsResolver(() => ({ ...grants, modulesAllowed: new Set([...grants.modulesAllowed!].filter((id) => id !== "knowledge")) }));
        } else {
          await auth.organizationModule.create({ data: { workspaceId: s.workspaceId, moduleId: "knowledge", enabled: false } });
        }
      };
      try {
        await expect(execute()).rejects.toThrow(change === "revoked" ? "MODULE_ENTITLEMENT_REQUIRED" : "ORGANIZATION_MODULE_DISABLED");
        expect(provider.embed).not.toHaveBeenCalled();
      } finally {
        provider.afterReserve = null;
        setEntitlementsResolver();
      }
    });

    async function refreshCorpus() {
      await run(async (tx) => {
        for (let i = 0; i < 16; i++)
          await ingest(tx, s, {
            sourceId,
            externalId: `refresh-${i}`,
            title: `Refresh fixture ${i}`,
            text: `Synthetic guidance for the managed index refresh fixture, passage number ${i}.`,
            mimeType: "text/plain",
            language: "en",
          });
      });
    }

    const refreshConsent = { confirmPaidProviderUse: true };
    const refreshTime = (minutes = 0) =>
      new Date(Date.now() + minutes * 60_000);
    const refreshSweep = (at = refreshTime()) =>
      run((tx) => indexRefreshScheduler.sweep(tx, s, at));
    const refreshStatus = () => run((tx) => indexRefreshStatus(tx, s));
    const jobFor = (resourceId: string, topic: string) =>
      run(async (tx) =>
        (await list(tx, s, "jobs")).find((job) => {
          const j = data(job);
          return (
            j.resourceId === resourceId &&
            j.topic === topic &&
            j.status === "queued"
          );
        }),
      );

    it.each([true, false])("refreshes once and only activates a passed live evaluation (passing=%s)", async (passing) => {
      await refreshCorpus();
      await expect(run((tx) => startIndexRefresh(tx, s, {}))).rejects.toThrow();
      expect((await refreshSweep()).queued).toBe(0);
      expect(await refreshStatus()).toEqual({ autoEnabled: false, run: null });
      const [first, second] = await Promise.all([
        run((tx) => startIndexRefresh(tx, s, refreshConsent)),
        run((tx) => startIndexRefresh(tx, s, refreshConsent)),
      ]);
      expect(first).toEqual(second);
      const indexId = first.indexId as string;
      const prior = await run((tx) => getActiveIndex(tx, s));
      const job = (await jobFor(indexId, "reindex"))!;
      provider.embed.mockImplementation(async (texts: string[]) => ({
        ...embedding(),
        vectors: texts.map(() => embedding().vectors[0]!),
      }));
      await buildIndexBatch(s, indexId, job.id);
      const beforeQuestions = await refreshSweep();
      expect(beforeQuestions.queued).toBe(0);
      expect((await refreshStatus()).run?.stage).toBe("embedding");
      await run((tx) =>
        update(tx, s, job, { ...data(job), status: "succeeded" }),
      );
      await refreshSweep();
      expect((await refreshStatus()).run?.stage).toBe("questions");

      // Use a deterministic generated set as the handoff fixture; the build,
      // live evaluation, paid receipts and activation use the real services.
      const result = await run(async (tx) => {
        const [record] = await list(tx, s, "index_evaluations");
        const index = await tx.knowledgeIndex.findUniqueOrThrow({
          where: { id: indexId },
        });
        const expected = (index.manifest as { chunkId: string }[])[passing ? 0 : 12]!.chunkId;
        return update(tx, s, record!, {
          ...data(record),
          status: "review",
          cases: Array.from({ length: 60 }, (_, i) => ({
            id: `case-${i}`,
            query: `Synthetic test question number ${i}`,
            expectedChunkIds: i < 48 ? [expected] : [],
            forbiddenChunkIds: i < 48 ? [] : [expected],
            language: i < 48 ? "en" : "de",
            purpose: "internal",
          })),
        });
      });
      await refreshSweep();
      expect((await refreshStatus()).run?.stage).toBe("evaluation");
      expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(prior.id);
      for (let i = 0; i < 2; i++) {
        const check = (await jobFor(result.id, "index_evaluation"))!;
        await runIndexEvaluation(s, result.id, check.id);
        await run((tx) =>
          update(tx, s, check, { ...data(check), status: "succeeded" }),
        );
      }
      await refreshSweep();
      if (!passing) {
        expect((await refreshStatus()).run).toMatchObject({
          status: "failed",
          errorCode: "INDEX_REFRESH_CHECK_NOT_PASSED",
        });
        expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(prior.id);
        const failed = await run((tx) => entity(tx, s, "index_evaluations", result.id));
        const retry = await run((tx) => startIndexRefresh(tx, s, refreshConsent));
        expect(retry).toEqual({ indexId, status: "running" });
        expect((await refreshStatus()).run?.stage).toBe("evaluation");
        const retried = await run(async (tx) => (await list(tx, s, "index_evaluations"))
          .find((record) => record.id !== failed.id && data(record).indexId === indexId));
        expect(data(retried)).toMatchObject({
          datasetVersion: data(failed).datasetVersion,
          datasetFingerprint: data(failed).datasetFingerprint,
          cases: data(failed).cases,
        });
        expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(prior.id);
        return;
      }
      expect((await refreshStatus()).run?.status).toBe("completed");
      expect(
        await run((tx) => validateActiveIndexEvaluation(tx, s)),
      ).toMatchObject({
        valid: true,
        indexId,
      });
      expect(
        await run((tx) => startIndexRefresh(tx, s, refreshConsent)),
      ).toEqual({ status: "current" });
    });

    it("settles a managed build response but discards it after the refresh stops", async () => {
      await refreshCorpus();
      const { indexId } = await run((tx) => startIndexRefresh(tx, s, refreshConsent));
      const job = (await jobFor(indexId!, "reindex"))!;
      provider.embed.mockImplementation(async (texts: string[]) => {
        await run(async (tx) => {
          const [refresh] = await list(tx, s, "knowledge_index_refresh_runs");
          await update(tx, s, refresh!, { ...data(refresh), status: "failed" });
        });
        return { ...embedding(), vectors: texts.map(() => embedding().vectors[0]!) };
      });
      await expect(buildIndexBatch(s, indexId!, job.id)).rejects.toThrow(
        "INDEX_REFRESH_STOPPED",
      );
      await settled("reindex", 7n);
      expect(
        await run(async (tx) => {
          const index = await tx.knowledgeIndex.findUniqueOrThrow({ where: { id: indexId } });
          return tx.chunkEmbedding.count({ where: { indexGeneration: index.generation } });
        }),
      ).toBe(0);
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });

    it("starts automatically only after opt-in, stops on failure and never retries the same corpus", async () => {
      await refreshCorpus();
      expect((await refreshSweep(refreshTime(3))).queued).toBe(0);
      await run((tx) =>
        setIndexRefreshAutomation(tx, s, { enabled: true, ...refreshConsent }),
      );
      expect((await refreshSweep(refreshTime(3))).queued).toBe(1);
      expect((await refreshSweep(refreshTime(4))).queued).toBe(0);
      const { run: activeRun } = await refreshStatus();
      const prior = await run((tx) => getActiveIndex(tx, s));
      const job = (await jobFor(activeRun!.indexId, "reindex"))!;
      await run((tx) =>
        update(tx, s, job, {
          ...data(job),
          status: "blocked_dependency",
          error: "REINDEX_COST_UNKNOWN",
        }),
      );
      await refreshSweep(refreshTime(5));
      expect((await refreshStatus()).run).toMatchObject({
        status: "failed",
        errorCode: "REINDEX_COST_UNKNOWN",
      });
      expect((await refreshSweep(refreshTime(20))).queued).toBe(0);
      await expect(
        run((tx) => assertManagedIndexRefresh(tx, s, activeRun!.indexId)),
      ).rejects.toThrow("INDEX_REFRESH_STOPPED");
      expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(prior.id);
      expect(provider.embed).not.toHaveBeenCalled();
    });

    it.each([429, null])("coalesces refresh work and automatically retries only a confirmed rejection (%s)", async (status) => {
      await refreshCorpus();
      await run(async (tx) => {
        await setKnowledgeOperations(tx, s, { automation: true });
        await setIndexRefreshAutomation(tx, s, { enabled: true, ...refreshConsent });
      });
      const observed = refreshTime(3);
      expect((await refreshSweep(observed)).queued).toBe(0);
      expect((await refreshSweep(new Date(+observed + 299_000))).queued).toBe(0);
      expect((await refreshSweep(new Date(+observed + 301_000))).queued).toBe(1);
      const first = (await refreshStatus()).run!;
      const job = (await jobFor(first.indexId, "reindex"))!;
      provider.embed.mockRejectedValueOnce(
        Object.assign(new Error("synthetic provider outcome"), { status }),
      );
      const error = status === 429 ? "INDEX_RATE_LIMIT_RETRY_REQUIRED" : "REINDEX_COST_UNKNOWN";
      await expect(buildIndexBatch(s, first.indexId, job.id)).rejects.toThrow(error);
      await run((tx) =>
        update(tx, s, job, { ...data(job), status: "blocked_dependency", error }),
      );
      const failedAt = refreshTime(9);
      expect((await refreshSweep(failedAt)).queued).toBe(0);
      const receipt = await run((tx) =>
        tx.budgetReservation.findFirstOrThrow({ where: { category: "reindex" } }),
      );
      if (status === 429) {
        expect(receipt).toMatchObject({ state: "settled", settledMicros: 0n });
        expect((await refreshStatus()).run?.status).toBe("waiting_retry");
        expect((await refreshSweep(new Date(+failedAt + 299_000))).queued).toBe(0);
        expect((await refreshSweep(new Date(+failedAt + 301_000))).queued).toBe(1);
        expect((await refreshStatus()).run!.indexId).not.toBe(first.indexId);
      } else {
        expect(receipt).toMatchObject({ state: "unknown", settledMicros: null });
        expect((await refreshStatus()).run?.status).toBe("failed");
        expect((await refreshSweep(refreshTime(30))).queued).toBe(0);
        await expect(
          run((tx) => startIndexRefresh(tx, s, refreshConsent)),
        ).rejects.toThrow("INDEX_REFRESH_RECONCILIATION_REQUIRED");
      }
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });

    it("index evaluation rejects insufficient negative coverage and denied budget before query transmission", async () => {
      const { input } = await evaluationFixture();
      await expect(
        run((tx) =>
          queueIndexEvaluation(tx, s, {
            ...input,
            cases: input.cases.map((c) => ({ ...c, forbiddenChunkIds: [] })),
          }),
        ),
      ).rejects.toThrow("EVALUATION_CASE_COVERAGE_REQUIRED");
      const job = await run((tx) => queueIndexEvaluation(tx, s, input));
      await run(async (tx) => {
        const policy = await tx.entity.findFirstOrThrow({
          where: { kind: "policies" },
        });
        await update(tx, s, policy, {
          ...data(policy),
          approvedPaidTests: false,
        });
      });
      await expect(
        runIndexEvaluation(s, data(job).resourceId, job.id),
      ).rejects.toThrow("BUDGET_NOT_APPROVED");
      expect(provider.embed).not.toHaveBeenCalled();
      expect(
        await run((tx) =>
          tx.budgetReservation.count({
            where: { category: "reindex_evaluation" },
          }),
        ),
      ).toBe(0);
    });
    it("traces an evaluation batch under an evaluation run with attributed reservation", async () => {
      const { index, input } = await evaluationFixture();
      const job = await run((tx) => queueIndexEvaluation(tx, s, input));
      await runIndexEvaluation(s, data(job).resourceId, job.id);
      const { runs, spans } = await telemetry();
      const evaluation = runs.find((x) => x.kind === "evaluation")!;
      expect(evaluation).toMatchObject({
        agentName: "orbit_evaluation",
        taskClass: "index_evaluation",
        subjectType: "index_generation",
        subjectId: index.id,
        status: "succeeded",
      });
      const span = spans.find((x) => x.runId === evaluation.id)!;
      expect(span).toMatchObject({
        type: "embedding",
        status: "succeeded",
        costMicros: 7n,
      });
      expect(
        (
          await run((tx) =>
            tx.budgetReservation.findFirstOrThrow({
              where: { category: "reindex_evaluation" },
            }),
          )
        ).agentRunId,
      ).toBe(evaluation.id);
    });
    it("64-query mocked evaluation uses two bounded paid batches, persists quality results, and never auto-activates", async () => {
      const { index, input } = await evaluationFixture();
      const active = await run((tx) => getActiveIndex(tx, s));
      const first = await run((tx) => queueIndexEvaluation(tx, s, input));
      const next = await runIndexEvaluation(
        s,
        data(first).resourceId,
        first.id,
      );
      expect(data(next as { data: unknown }).topic).toBe("index_evaluation");
      const completed = await runIndexEvaluation(
        s,
        data(first).resourceId,
        (next as { id: string }).id,
      );
      expect(data(completed as { data: unknown })).toMatchObject({
        status: "completed",
        results: [],
        evaluation: {
          passed: true,
          cases: 64,
          recallAt10: 1,
          forbiddenHits: 0,
          providerCostMicros: "21",
        },
      });
      expect(provider.embed).toHaveBeenCalledTimes(2);
      expect(
        provider.embed.mock.calls.map((c) => (c[0] as string[]).length),
      ).toEqual([32, 32]);
      expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(active.id);
      expect(
        (
          await run((tx) =>
            tx.knowledgeIndex.findUniqueOrThrow({ where: { id: index.id } }),
          )
        ).state,
      ).toBe("evaluated");
      await runIndexEvaluation(s, data(first).resourceId, first.id);
      expect(provider.embed).toHaveBeenCalledTimes(2);
      vi.stubEnv("LIVE_RAG_EVAL_PASSED", "true");
      try {
        expect(
          (await run((tx) => validateActiveIndexEvaluation(tx, s))).valid,
        ).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
      const buildReceipt = await run((tx) =>
        tx.budgetReservation.findFirstOrThrow({ where: { category: "reindex" } }),
      );
      const changeReceipt = (settledMicros: bigint | null) =>
        run((tx) =>
          tx.budgetReservation.update({
            where: { id: buildReceipt.id },
            data: { settledMicros },
          }),
        );
      await changeReceipt(0n);
      await expect(run((tx) => activateIndexGeneration(tx, s, index.id)))
        .rejects.toThrow("INDEX_EVALUATION_RECEIPTS_UNAVAILABLE");
      expect((await run((tx) => getActiveIndex(tx, s))).id).toBe(active.id);
      await changeReceipt(buildReceipt.settledMicros);
      await run((tx) => activateIndexGeneration(tx, s, index.id));
      expect(
        (await run((tx) => validateActiveIndexEvaluation(tx, s))).valid,
      ).toBe(true);
      expect(
        (
          await run((tx) =>
            validateActiveIndexEvaluation(
              tx,
              s,
              new Date(Date.now() + 31 * 86400000),
            ),
          )
        ).valid,
      ).toBe(false);
      await run((tx) =>
        tx.chunkEmbedding.deleteMany({
          where: { indexGeneration: index.generation },
        }),
      );
      expect(await run((tx) => validateActiveIndexEvaluation(tx, s)))
        .toMatchObject({ valid: false, reasons: ["INCOMPLETE_INDEX_BUILD"] });

      await run((tx) => setSourceRights(tx, s, sourceId, { publicUse: false }));
      expect(
        (await run((tx) => validateActiveIndexEvaluation(tx, s))).reasons,
      ).toContain("INDEX_EVALUATION_CORPUS_CHANGED");
    });
    it("passes an independently chosen historical cutoff through durable evaluation batches", async () => {
      const { input } = await evaluationFixture();
      const publicChunkId = input.cases[0]!.expectedChunkIds[0]!;
      const beforeSource = new Date(Date.now() - 3 * 3600000).toISOString();
      const cases = input.cases.map((c) =>
        c.expectedChunkIds.length
          ? c
          : {
              ...c,
              forbiddenChunkIds: [publicChunkId],
              at: beforeSource,
            },
      );
      const job = await run((tx) =>
        queueIndexEvaluation(tx, s, {
          ...input,
          datasetVersion: "historical-cutoff-v1",
          cases,
        }),
      );
      const next = await runIndexEvaluation(s, data(job).resourceId, job.id);
      const completed = await runIndexEvaluation(
        s,
        data(job).resourceId,
        (next as { id: string }).id,
      );
      const evaluation = data(completed as { data: unknown }).evaluation as {
        passed: boolean;
        forbiddenHits: number;
        results: { id: string; forbiddenHits: number }[];
      };
      expect(evaluation.passed).toBe(true);
      expect(evaluation.forbiddenHits).toBe(0);
      expect(
        evaluation.results.filter((r) => r.id.startsWith("deny-")),
      ).toHaveLength(16);
      expect(
        evaluation.results
          .filter((r) => r.id.startsWith("deny-"))
          .every((r) => r.forbiddenHits === 0),
      ).toBe(true);
    });
    it("index evaluation quarantines successful query responses after source rights change and preserves cost", async () => {
      const { index, input } = await evaluationFixture();
      const job = await run((tx) => queueIndexEvaluation(tx, s, input));
      provider.embed.mockImplementation(async (texts: string[]) => {
        await run((tx) =>
          setSourceRights(tx, s, sourceId, { modelUse: false }),
        );
        return {
          ...embedding(),
          vectors: texts.map(() => embedding().vectors[0]!),
        };
      });
      await expect(
        runIndexEvaluation(s, data(job).resourceId, job.id),
      ).rejects.toThrow("INDEX_CORPUS_CHANGED");
      await settled("reindex_evaluation", 7n);
      expect(
        (
          await run((tx) =>
            tx.knowledgeIndex.findUniqueOrThrow({ where: { id: index.id } }),
          )
        ).evaluation,
      ).toBeNull();
      await expect(
        runIndexEvaluation(s, data(job).resourceId, job.id),
      ).rejects.toThrow("INDEX_CORPUS_CHANGED");
      expect(provider.embed).toHaveBeenCalledTimes(1);
    });
    it("a completed generation job resumes the same content without another charge or work package", async () => {
      const jobId = randomUUID();
      const original = await generateMissionLive(s, missionId, jobId);
      const completedMission = await run((tx) =>
        tx.entity.findUniqueOrThrow({ where: { id: missionId } }),
      );
      expect(data(completedMission)).toMatchObject({
        completedRuns: 1,
        status: "awaiting_followup",
      });
      const resumed = await generateMissionLive(s, missionId, jobId);
      expect(resumed).toEqual(original);
      expect(provider.embed).toHaveBeenCalledTimes(1);
      expect(provider.generate).toHaveBeenCalledTimes(1);
      await settled("query_embedding", 7n);
      await settled("text", 77n);
      expect(
        await run((tx) => tx.entity.count({ where: { kind: "content" } })),
      ).toBe(1);
      expect(
        await run((tx) =>
          tx.entity.count({ where: { kind: "work_packages" } }),
        ),
      ).toBe(1);
      expect(
        await run((tx) =>
          tx.entity.findUniqueOrThrow({ where: { id: missionId } }),
        ),
      ).toEqual(completedMission);
    });
    it("duplicate concurrent generation job cannot pay for the query embedding twice", async () => {
      const jobId = randomUUID();
      const results = await Promise.allSettled([
        generateMissionLive(s, missionId, jobId),
        generateMissionLive(s, missionId, jobId),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(provider.embed).toHaveBeenCalledTimes(1);
      expect(provider.generate).toHaveBeenCalledTimes(1);
      await settled("query_embedding", 7n);
      await settled("text", 77n);
    });
    // A content package's drafts share one run key, so one per-run limit covers the whole package.
    const asPackageMission = (ceilingMicros: number) =>
      run(async (tx) => {
        const mission = await tx.entity.findUniqueOrThrow({
          where: { id: missionId },
        });
        const packageId = randomUUID();
        await update(tx, s, mission, {
          ...data(mission),
          packageId,
          budgetRunKey: `package:${packageId}`,
          chatCostCeilingMicros: ceilingMicros,
        });
        return packageId;
      });
    it("reserves a package draft's query and text calls under the package run key", async () => {
      const packageId = await asPackageMission(10_000);
      const jobId = randomUUID();
      await generateMissionLive(s, missionId, jobId);
      const runRow = await run((tx) =>
        tx.entity.findFirstOrThrow({
          where: {
            kind: "budget_runs",
            data: { path: ["runKey"], equals: `package:${packageId}` },
          },
        }),
      );
      const keys = (
        await run((tx) =>
          tx.budgetReservation.findMany({
            where: { id: { in: data(runRow).reservationIds } },
          }),
        )
      ).map((row) => row.key);
      expect(keys.sort()).toEqual(
        [
          `${s.projectId}:${jobId}`,
          `${s.projectId}:query:mission:${jobId}`,
        ].sort(),
      );
    });
    it("stops a package draft above its ceiling before the text call", async () => {
      await asPackageMission(1);
      await expect(
        generateMissionLive(s, missionId, randomUUID()),
      ).rejects.toThrow("CHAT_PROPOSAL_COST_EXCEEDED");
      expect(provider.generate).not.toHaveBeenCalled();
    });
  },
);
