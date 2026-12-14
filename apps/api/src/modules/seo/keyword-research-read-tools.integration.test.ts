import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import { executeCapability } from "../../platform/agents/capabilities.ts";
import type { ToolContext } from "../../platform/agents/tools/registry.ts";
import { authorizeMcpCall } from "../../platform/mcp/visibility.ts";
import { keywordEntry } from "./keyword-contract.ts";
import { seoKeywordReadTools } from "./keyword-tools.ts";
import { saveKeyword } from "./keyword-store.ts";
import type { SeoKeywordObservation } from "./provider/index.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const RESULTS = "seo_keyword_research_results";
const RECOMMENDATIONS = "seo_keyword_research_recommendations";

describe.skipIf(!enabled)("stored SEO research MCP analysis", () => {
  let project: Awaited<ReturnType<typeof createIssuesProject>>;
  let foreign: Awaited<ReturnType<typeof createIssuesProject>>;
  let websiteId: string;
  let foreignWebsiteId: string;
  let researchIds: string[];
  let foreignRun: string;
  const duplicate = "internal family calendar shared vendor candidate";
  const strategyKeyword = "Internal Family Calendar Shared Vendor Candidate";

  function item(keyword: string): SeoKeywordObservation {
    return {
      keyword,
      intent: "commercial",
      searchVolume: 884271,
      organicDifficulty: 8,
      cpcUsd: 567.89,
      adsCompetition: 0.97,
      sourceUpdatedAt: "2026-10-19T13:12:00.000Z",
      monthlySearchVolumes: [1, 2, 3, 4, 5, 6].map((month) => ({
        month: `2026-0${month}`,
        searchVolume: month < 4 ? 1_200 : 1_600,
      })),
    };
  }

  async function website(tenant: typeof project) {
    return tenant.run(
      async (tx) =>
        (
          await tx.seoWebsite.create({
            data: {
              workspaceId: tenant.owner.workspaceId,
              projectId: tenant.owner.projectId,
              name: "Synthetic analysis website",
              url: "https://keyword-analysis.example.invalid",
            },
          })
        ).id,
    );
  }

  async function run(
    tenant: typeof project,
    site: string,
    items: SeoKeywordObservation[],
    offsetMs = 0,
    seedKeywords = ["private benchmark seed"],
  ) {
    return tenant.run(
      async (tx) =>
        (
          await tx.seoKeywordResearch.create({
            data: {
              workspaceId: tenant.owner.workspaceId,
              projectId: tenant.owner.projectId,
              websiteId: site,
              provider: "dataforseo",
              capability: "keywordResearch",
              pricingVersion: "fixture",
              actorId: tenant.owner.userId,
              input: {
                country: "DE",
                language: "de",
                limit: 100,
                source: {
                  type: "keywords",
                  keywords: seedKeywords,
                },
              },
              requestHash: randomUUID(),
              estimatedCostMicros: 24000,
              actualCostMicros: 24000,
              status: "succeeded",
              result: items,
              observedAt: new Date(Date.now() - offsetMs),
            },
          })
        ).id,
    );
  }

  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_MODULES", "false");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    project = await createIssuesProject({ modules: ["seo"] });
    foreign = await createIssuesProject({ modules: ["seo"] });
    websiteId = await website(project);
    foreignWebsiteId = await website(foreign);
    researchIds = [];
    for (let index = 0; index < 4; index++) {
      researchIds.push(
        await run(
          project,
          websiteId,
          [
            item(duplicate),
            ...Array.from({ length: 99 }, (_, entry) =>
              item(`family calendar option ${index}-${entry}`),
            ),
          ],
          (3 - index) * 1000,
        ),
      );
    }
    foreignRun = await run(foreign, foreignWebsiteId, [
      item("foreign vendor term"),
    ]);
    await project.run((tx) =>
      saveKeyword(
        tx,
        project.owner,
        websiteId,
        keywordEntry.parse({
          keyword: strategyKeyword,
          country: "DE",
          language: "de",
          stage: "tracked",
        }),
      ),
    );
  });

  afterAll(async () => {
    await foreign?.cleanup();
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  async function call(
    name: string,
    scope: Scope,
    args: Record<string, unknown> = {},
    channel?: ToolContext["channel"],
  ) {
    const tool = seoKeywordReadTools.find((tool) => tool.name === name)!;
    const result = await executeCapability(
      tool,
      {
        scope,
        runId: "saved-research-read-test",
        conversationId: "saved-research-read-test",
        callIndex: 1,
        channel,
      },
      { websiteId, researchIds, ...args },
      { validate: "host" },
    );
    return (
      result.output as {
        result: {
          total: number;
          nextOffset: number | null;
          items: {
            candidateId: string;
            researchId: string;
            keyword: string | null;
            keywordSource: string | null;
            alreadySaved: boolean;
            duplicateCount: number;
            trend: string;
            reasons: string[];
          }[];
          runs: unknown[];
        };
      }
    ).result;
  }

  it("pages and filters derived analysis of four saved runs without vendor data or network calls", async () => {
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network disabled"));
    try {
      const first = await call(RESULTS, project.owner, {
        limit: 4,
        sort: "observedAt",
      });
      const second = await call(RESULTS, project.owner, {
        limit: 4,
        offset: first.nextOffset,
        sort: "observedAt",
      });
      const previous = await call(RESULTS, project.owner, {
        limit: 4,
        sort: "observedAt",
        direction: "asc",
      });
      expect(first).toMatchObject({
        dataMode: "orbit_derived",
        total: 397,
        nextOffset: 4,
      });
      expect(first.runs).toHaveLength(4);
      expect(
        first.items.every(
          (candidate) => candidate.researchId === researchIds[3],
        ),
      ).toBe(true);
      expect(
        previous.items.every(
          (candidate) => candidate.researchId === researchIds[0],
        ),
      ).toBe(true);
      expect(first.items.map((row) => row.candidateId)).not.toEqual(
        second.items.map((row) => row.candidateId),
      );
      expect(
        second.items.every(
          (row) => !first.items.some((a) => a.candidateId === row.candidateId),
        ),
      ).toBe(true);

      const saved = await call(RESULTS, project.owner, {
        availability: "saved",
        intentGroup: "commercial",
        trend: "growing",
      });
      expect(saved.items).toMatchObject([
        {
          alreadySaved: true,
          duplicateCount: 3,
          trend: "growing",
          keyword: strategyKeyword,
          keywordSource: "strategy",
          monthlySearchVolumeBand: "10000_or_more",
          keywordDifficultyBand: "low",
        },
      ]);
      const rejectedMarket = await call(RESULTS, project.owner, {
        country: "AT",
      });
      expect(rejectedMarket.total).toBe(0);
      const recommended = await call(RECOMMENDATIONS, project.owner, {
        focusTerms: ["family calendar"],
        limit: 4,
      });
      expect(recommended.total).toBe(396);
      expect(
        recommended.items.every(
          (row) => !row.alreadySaved && row.reasons.length > 0,
        ),
      ).toBe(true);

      const payload = JSON.stringify({ first, second, saved, recommended });
      for (const privateValue of [
        duplicate,
        "family calendar option",
        "private benchmark seed",
        "884271",
        "567.89",
        "monthlySearchVolumes",
        "sourceUpdatedAt",
        "adsCompetition",
        "organicDifficulty",
      ]) {
        expect(payload).not.toContain(privateValue);
      }
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it("labels only matching Orbit-owned input and buckets available provider measurements", async () => {
    const authoredSeed = "Family Calendar for Parents";
    const vendorOnly = "family calendar additional candidate";
    const id = await run(
      project,
      websiteId,
      [
        {
          ...item(authoredSeed.toLowerCase()),
          searchVolume: 720,
          organicDifficulty: 30,
        },
        { ...item(vendorOnly), searchVolume: null, organicDifficulty: null },
        {
          ...item("provider-only different result"),
          searchVolume: 1000,
          organicDifficulty: 60,
        },
        {
          ...item("other provider result"),
          searchVolume: 0,
          organicDifficulty: 0,
        },
      ],
      0,
      [authoredSeed],
    );
    for (const tool of [RESULTS, RECOMMENDATIONS]) {
      const result = await call(tool, project.owner, {
        researchIds: [id],
        focusTerms: [vendorOnly],
      });
      expect(result.items).toHaveLength(4);
      expect(result.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            keyword: authoredSeed,
            keywordSource: "research_seed",
            monthlySearchVolumeBand: "100_to_999",
            keywordDifficultyBand: "moderate",
          }),
          expect.objectContaining({
            keyword: null,
            keywordSource: null,
            monthlySearchVolumeBand: null,
            keywordDifficultyBand: null,
          }),
          expect.objectContaining({
            keyword: null,
            monthlySearchVolumeBand: "1000_to_9999",
            keywordDifficultyBand: "high",
          }),
          expect.objectContaining({
            keyword: null,
            monthlySearchVolumeBand: "under_100",
            keywordDifficultyBand: "low",
          }),
        ]),
      );
      const serialized = JSON.stringify(result);
      for (const privateValue of [
        authoredSeed.toLowerCase(),
        vendorOnly,
        '"searchVolume"',
        '"organicDifficulty"',
      ]) {
        expect(serialized).not.toContain(privateValue);
      }
    }
  });

  it("gates saved provider text to four licensed runs and one OAuth grant", async () => {
    const channel = {
      kind: "mcp",
      clientId: "synthetic-client",
      grantId: randomUUID(),
      requestId: randomUUID(),
    } as const;
    const grant = {
      grantId: channel.grantId,
      projectId: project.owner.projectId,
      websiteId,
      researchIds,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      rightsReference: "synthetic fixture only",
    };
    const flag = "ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT";
    const grantEnv = "ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT_GRANT";
    const args = { includeProviderKeywordText: true, limit: 3 };
    const providerText = (result: Awaited<ReturnType<typeof call>>) =>
      result.items.filter((item) => item.keywordSource === "provider");
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network disabled"));
    try {
      vi.stubEnv(flag, "false");
      vi.stubEnv(grantEnv, JSON.stringify(grant));
      expect(
        providerText(await call(RESULTS, project.owner, args, channel)),
      ).toEqual([]);

      vi.stubEnv(flag, "true");
      for (const name of [RESULTS, RECOMMENDATIONS]) {
        for (const researchId of researchIds) {
          const result = await call(
            name,
            project.owner,
            { ...args, researchIds: [researchId] },
            channel,
          );
          expect(providerText(result)).not.toHaveLength(0);
          expect(
            providerText(result).every(
              (item) =>
                item.researchId === researchId &&
                item.keyword?.startsWith("family calendar option"),
            ),
          ).toBe(true);
          expect(JSON.stringify(result)).not.toContain("884271");
        }
      }

      const extraRun = await run(project, websiteId, [
        item("unlicensed fixture"),
      ]);
      expect(
        providerText(
          await call(
            RESULTS,
            project.owner,
            { ...args, researchIds: [extraRun] },
            channel,
          ),
        ),
      ).toEqual([]);
      expect(
        providerText(
          await call(RESULTS, project.owner, args, {
            ...channel,
            grantId: randomUUID(),
          }),
        ),
      ).toEqual([]);
      expect(providerText(await call(RESULTS, project.owner, args))).toEqual(
        [],
      );
      expect(
        providerText(await call(RESULTS, project.owner, { limit: 3 }, channel)),
      ).toEqual([]);

      for (const invalidGrant of [
        "",
        "{",
        JSON.stringify({ ...grant, rightsReference: "" }),
        JSON.stringify({ ...grant, expiresAt: new Date(0).toISOString() }),
        JSON.stringify({ ...grant, projectId: foreign.owner.projectId }),
        JSON.stringify({ ...grant, websiteId: foreignWebsiteId }),
      ]) {
        vi.stubEnv(grantEnv, invalidGrant);
        expect(
          providerText(await call(RESULTS, project.owner, args, channel)),
        ).toEqual([]);
      }

      vi.stubEnv(grantEnv, JSON.stringify(grant));
      vi.stubEnv(flag, "false");
      expect(
        providerText(await call(RESULTS, project.owner, args, channel)),
      ).toEqual([]);
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.stubEnv(flag, "false");
      vi.stubEnv(grantEnv, "");
      network.mockRestore();
    }
  });

  it("requires the SEO read consent and rejects viewer and cross-project requests", async () => {
    const principal = {
      userId: project.owner.userId,
      clientId: "synthetic-client",
      grantId: randomUUID(),
      workspaceId: project.owner.workspaceId,
      projectIds: [project.owner.projectId],
      modules: ["seo"],
      scopes: new Set(["orbit:read"]),
    };
    for (const name of [RESULTS, RECOMMENDATIONS]) {
      await expect(
        authorizeMcpCall(principal, name, project.owner.projectId),
      ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
      await expect(
        authorizeMcpCall(
          { ...principal, scopes: new Set(["orbit:read", "orbit:seo.read"]) },
          name,
          project.owner.projectId,
        ),
      ).resolves.toMatchObject({ tool: { name } });
      await expect(call(name, project.viewer)).rejects.toBeDefined();
      await expect(
        call(name, project.owner, { researchIds: [foreignRun] }),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_NOT_FOUND" });
      await expect(
        call(name, project.owner, {
          researchIds: [foreignRun],
          websiteId: foreignWebsiteId,
        }),
      ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
    }
  });
});
