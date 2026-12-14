import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import { keywordEntry } from "./keyword-contract.ts";
import {
  analyzeKeywordResearch,
  loadResearchCandidates,
} from "./keyword-research-analysis.ts";
import { saveKeyword, saveKeywordCluster } from "./keyword-store.ts";
import type { SeoKeywordObservation } from "./provider/index.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);

function observation(keyword: string): SeoKeywordObservation {
  return {
    keyword,
    searchVolume: 7777,
    organicDifficulty: 21,
    cpcUsd: 2.53,
    adsCompetition: 0.75,
    intent: "commercial",
    sourceUpdatedAt: "2026-12-01",
    monthlySearchVolumes: [1, 2, 3, 4, 5, 6].map((month) => ({
      month: "2026-0" + month,
      searchVolume: month <= 3 ? 100 : 300,
    })),
  };
}

describe.skipIf(!enabled)("retained keyword research analysis", () => {
  let project: Awaited<ReturnType<typeof createIssuesProject>>;
  let websiteId: string;
  let otherWebsiteId: string;
  const tenant = () => ({
    workspaceId: project.owner.workspaceId,
    projectId: project.owner.projectId,
  });

  async function seedRun(
    items: SeoKeywordObservation[],
    options: {
      country?: string;
      language?: string;
      website?: string;
      agoMs?: number;
    } = {},
  ) {
    return project.run(
      async (tx) =>
        (
          await tx.seoKeywordResearch.create({
            data: {
              ...tenant(),
              websiteId: options.website ?? websiteId,
              actorId: project.owner.userId,
              provider: "dataforseo",
              capability: "keywordResearch",
              pricingVersion: "fixture",
              requestHash: randomUUID(),
              input: {
                country: options.country ?? "DE",
                language: options.language ?? "de",
                source: {
                  type: "keywords",
                  keywords: ["familienkalender gruppen"],
                },
              },
              result: items,
              estimatedCostMicros: 0,
              status: "succeeded",
              observedAt: new Date(Date.now() - (options.agoMs ?? 0)),
            },
          })
        ).id,
    );
  }

  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_MODULES", "false");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    project = await createIssuesProject({
      name: "Synthetic keywords",
      modules: ["seo"],
    });
    [websiteId, otherWebsiteId] = await project.run(async (tx) => {
      const first = await tx.seoWebsite.create({
        data: {
          ...tenant(),
          name: "Example",
          url: "https://keyword.example.invalid/",
        },
      });
      const second = await tx.seoWebsite.create({
        data: {
          ...tenant(),
          name: "Other",
          url: "https://other.example.invalid/",
        },
      });
      return [first.id, second.id];
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("uses saved strategy and market-aware deduplication to recommend without exposing provider rows", async () => {
    const cluster = await project.run((tx) =>
      saveKeywordCluster(tx, project.owner, websiteId, {
        name: "Familienkalender",
      }),
    );
    await project.run((tx) =>
      saveKeyword(
        tx,
        project.owner,
        websiteId,
        keywordEntry.parse({
          keyword: "familienkalender gruppen archiv",
          country: "DE",
          language: "de",
          clusterId: cluster.id,
          businessRelevance: 2,
          status: "archived",
        }),
      ),
    );
    const first = await seedRun(
      [
        observation("familienkalender gruppen"),
        observation("familienkalender gruppen archiv"),
        observation("unrelated ecommerce sentinel"),
      ],
      { agoMs: 2000 },
    );
    const latest = await seedRun([
      observation("Familienkalender  Gruppen"),
      observation("familienkalender gruppen app"),
    ]);
    const otherMarket = await seedRun(
      [observation("familienkalender gruppen")],
      {
        country: "AT",
      },
    );
    const unexpectedNetwork = vi.fn(() => {
      throw new Error("Stored research made an outbound request");
    });
    vi.stubGlobal("fetch", unexpectedNetwork);
    const result = await project.run((tx) =>
      analyzeKeywordResearch(tx, project.owner, websiteId, [
        first,
        latest,
        otherMarket,
      ]),
    );
    expect(result.candidates).toHaveLength(5);
    expect(result.runs).toHaveLength(3);
    const main = result.candidates.find(
      (row) => row.researchId === latest && row.duplicateCount === 1,
    );
    expect(main).toMatchObject({
      candidateId: expect.stringMatching(/^[a-f0-9]{64}$/),
      businessRelevance: "high",
      duplicateCount: 1,
      alreadySaved: false,
      recommended: true,
      suggestedCluster: { id: cluster.id, name: "Familienkalender" },
      theme: expect.stringMatching(/^[a-f0-9]{64}$/),
      trend: "growing",
      intentGroup: "commercial",
      reasons: expect.arrayContaining([
        "research_seed_match",
        "shared_topic",
        "paid_pressure",
      ]),
    });
    expect(result.candidates.find((row) => row.country === "AT")).toMatchObject(
      {
        duplicateCount: 0,
        alreadySaved: false,
      },
    );
    expect(result.candidates.find((row) => row.alreadySaved)).toMatchObject({
      businessRelevance: "low",
      recommended: false,
      suggestedCluster: { id: cluster.id, name: "Familienkalender" },
      reasons: expect.arrayContaining(["existing_keyword", "manual_relevance"]),
    });
    expect(
      result.candidates.some(
        (row) => !row.recommended && row.reasons.includes("weak_business_fit"),
      ),
    ).toBe(true);
    const body = JSON.stringify(result);
    for (const raw of [
      "unrelated ecommerce sentinel",
      "Familienkalender  Gruppen",
      "searchVolume",
      "organicDifficulty",
      "cpcUsd",
      "adsCompetition",
      "monthlySearchVolumes",
    ])
      expect(body).not.toContain(raw);
    expect(unexpectedNetwork).not.toHaveBeenCalled();
  });

  it("binds opaque reference IDs to retained snapshots across calls", async () => {
    const original = observation("versioned keyword candidate");
    const id = await seedRun([original]);
    const second = await seedRun([original], { agoMs: 4000 });
    const read = (ids: string[]) =>
      project.run((tx) =>
        loadResearchCandidates(tx, project.owner, websiteId, ids),
      );
    const before = await read([id, second]);
    const reordered = await read([second, id]);
    expect(before.candidates.map((row) => row.candidateId)).toEqual(
      reordered.candidates.map((row) => row.candidateId).reverse(),
    );
    expect(new Set(before.candidates.map((row) => row.candidateId)).size).toBe(
      2,
    );
    await project.run((tx) =>
      tx.seoKeywordResearch.update({
        where: { id },
        data: { result: [{ ...original, cpcUsd: 99 }] },
      }),
    );
    const changed = await read([id]);
    expect(changed.candidates[0]?.candidateId).not.toBe(
      before.candidates[0]?.candidateId,
    );

    await project.run((tx) =>
      tx.seoKeywordResearch.update({
        where: { id },
        data: { observedAt: new Date(Date.now() - 365 * 86_400_000) },
      }),
    );
    const expired = await read([id]);
    expect(expired.runs[0]?.hasRetainedResults).toBe(false);
    expect(expired.candidates).toEqual([]);
  });

  it("requires the existing role and website boundaries and tolerates old incomplete metrics", async () => {
    const id = await seedRun([observation("synthetic original candidate")]);
    const foreign = await seedRun([observation("synthetic other candidate")], {
      website: otherWebsiteId,
    });
    await expect(
      project.run((tx) =>
        analyzeKeywordResearch(tx, project.viewer, websiteId, [id]),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      project.run((tx) =>
        analyzeKeywordResearch(tx, project.owner, websiteId, [id, foreign]),
      ),
    ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_NOT_FOUND" });
    await project.run((tx) =>
      tx.seoKeywordResearch.update({
        where: { id },
        data: {
          result: [
            {
              keyword: "synthetic original candidate",
              searchVolume: "old text",
              monthlySearchVolumes: [null],
            },
          ],
        },
      }),
    );
    const legacy = await project.run((tx) =>
      analyzeKeywordResearch(tx, project.owner, websiteId, [id]),
    );
    expect(legacy.candidates[0]).toMatchObject({
      trend: null,
      opportunityScore: null,
      recommended: false,
      reasons: expect.arrayContaining(["limited_measurements"]),
    });
  });
});
