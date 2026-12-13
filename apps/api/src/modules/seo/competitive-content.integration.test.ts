import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { CMS_SCOPE, SEO_READ_SCOPE } from "../../platform/mcp/scopes.ts";
import { buildServer } from "../../server.ts";
import {
  applyAgentClusterProposal,
  applyClusterSuggestion,
  listClusterSuggestions,
} from "./competitive-content-clusters.ts";
import { contentPageListQuery } from "./competitive-content-contract.ts";
import {
  getContentInventoryPage,
  listContentInventory,
  prepareInventoryEvidence,
  saveManualContentPage,
} from "./competitive-content-inventory.ts";
import { listContentRecommendations } from "./competitive-content-recommendations.ts";
import { competitiveContentReadTools } from "./competitive-content-tools.ts";
import { keywordEntry } from "./keyword-contract.ts";
import {
  getKeyword,
  patchKeyword,
  saveKeyword,
  saveKeywordCluster,
} from "./keyword-store.ts";

const property = vi.hoisted(() => ({
  active: true,
  credential: "seo-ap02-fixture",
}));
vi.mock("./providers.ts", async (original) => {
  const real = await original<typeof import("./providers.ts")>();
  return {
    ...real,
    requireSeoProvider(id: string) {
      return {
        ...real.requireSeoProvider(id),
        preparePropertyListing: async () => async () =>
          property.active
            ? [
                {
                  externalId: "sc-domain:content.example.org",
                  label: "Fixture property",
                },
              ]
            : [],
        preparePerformance: async () =>
          Object.assign(
            async () => {
              throw new Error(
                "Inventory read unexpectedly requested provider metrics",
              );
            },
            { cacheKey: property.credential },
          ),
      };
    },
  };
});

const cmsFixture = vi.hoisted(() => ({ enabled: false }));
vi.mock("./content-mapping.ts", async (original) => {
  const real = await original<typeof import("./content-mapping.ts")>();
  return {
    ...real,
    async readSeoContentFacts(
      ...args: Parameters<typeof real.readSeoContentFacts>
    ) {
      if (!cmsFixture.enabled) return real.readSeoContentFacts(...args);
      return [
        {
          entryId: "synthetic-entry",
          siteId: "synthetic-cms-site",
          url: "https://content.example.org/guides/cms-only",
          title: "Synthetic CMS title with separate consent",
          locale: "en",
          revision: 1,
          lastPublishedAt: "2026-12-01T10:00:00Z",
          metaTitle: null,
          metaDescription: null,
        },
      ];
    },
  };
});

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO AP02 content inventory and clusters",
  () => {
    let membership: AdsProject;
    let independent: AdsProject;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const websiteId = randomUUID();
    const otherWebsiteId = randomUUID();
    const bindingId = randomUUID();
    const website = "https://content.example.org/guides/";
    const observedUrl = website + "observed";
    const manualUrl = website + "manual";
    const time = new Date();
    const date = (days: number) =>
      new Date(+time - days * 86_400_000).toISOString().slice(0, 10);
    const periodKey = date(30) + ":" + date(2);
    const api = "/seo/websites/" + websiteId + "/competitive-intelligence";

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      app = await buildServer();
      membership = await createAdsProject({
        app,
        name: "Synthetic SEO AP02 content",
        enabled: false,
      });
      independent = await createAdsProject({
        app,
        name: "Independent SEO AP02 content",
        enabled: false,
      });
      const { workspaceId, projectId, userId } = membership.owner;
      const enable = (project: AdsProject) =>
        project.run((tx) =>
          tx.projectModule.upsert({
            where: {
              workspaceId_projectId_moduleId: {
                workspaceId: project.workspaceId,
                projectId: project.projectId,
                moduleId: "seo",
              },
            },
            create: {
              workspaceId: project.workspaceId,
              projectId: project.projectId,
              moduleId: "seo",
              enabled: true,
              moduleVersion: "0.1.0",
              changedBy: project.owner.userId,
            },
            update: { enabled: true },
          }),
        );
      await Promise.all([enable(membership), enable(independent)]);
      await membership.run(async (tx) => {
        await tx.seoWebsite.createMany({
          data: [
            {
              workspaceId,
              projectId,
              id: websiteId,
              name: "Content inventory",
              url: website,
            },
            {
              workspaceId,
              projectId,
              id: otherWebsiteId,
              name: "Other website",
              url: website + "other/",
            },
          ],
        });
        await tx.seoWebsiteIntelligence.create({
          data: {
            workspaceId,
            projectId,
            websiteId,
            settings: { keywordRetentionDays: 0 },
            updatedBy: userId,
          },
        });
        await tx.seoWebsiteProperty.create({
          data: {
            workspaceId,
            projectId,
            websiteId,
            bindingId,
            provider: "google-search-console",
            propertyId: "sc-domain:content.example.org",
            connectionId: randomUUID(),
          },
        });
        const identity = {
          workspaceId,
          projectId,
          websiteId,
          bindingId,
          provider: "google-search-console",
          fetchedAt: time,
        };
        await tx.seoSnapshot.createMany({
          data: [
            {
              ...identity,
              kind: "inventory_audit",
              key: "latest",
              value: {
                auditRunId: randomUUID(),
                sitemapUrls: [observedUrl],
                truncated: false,
                pages: [
                  {
                    url: observedUrl,
                    httpStatus: 200,
                    redirectUrl: null,
                    canonicalUrl: observedUrl,
                    language: "de",
                    pageType: "article",
                    hreflang: [],
                    title: "Crawled title",
                    description: "Observed description",
                    headings: [{ level: 1, text: "Heading" }],
                    internalLinks: [manualUrl],
                    noindex: false,
                    htmlAnalyzed: true,
                  },
                ],
              },
            },
            {
              ...identity,
              kind: "page",
              key: periodKey,
              value: [
                {
                  keys: [observedUrl],
                  clicks: 1,
                  impressions: 200,
                  ctr: 0.005,
                  position: 20,
                },
                {
                  keys: ["https://out-of-property.example/"],
                  clicks: 5,
                  impressions: 100,
                  ctr: 0.05,
                  position: 8,
                },
              ],
            },
            {
              ...identity,
              kind: "inspection",
              key: observedUrl,
              value: { verdict: "PASS", indexingState: "INDEXING_ALLOWED" },
            },
            {
              ...identity,
              kind: "query",
              key: periodKey,
              value: [
                {
                  keys: ["private source string"],
                  clicks: 1,
                  impressions: 200,
                  position: 20,
                },
              ],
            },
          ],
        });
      });
    });

    afterAll(async () => {
      if (membership) await membership.cleanup();
      if (independent) await independent.cleanup();
      if (app) await app.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("keeps manual entries durable, scopes sources to the website and separates aggregate observables", async () => {
      const owner = membership.owner;
      const input = {
        url: manualUrl,
        present: true as const,
        language: "en",
        pageType: "guide",
      };
      await expect(
        membership.run((tx) =>
          saveManualContentPage(tx, membership.viewer, websiteId, input),
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        membership.run((tx) =>
          saveManualContentPage(tx, owner, websiteId, {
            ...input,
            url: "https://outside.example/",
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_CONTENT_PAGE_OUTSIDE_SITE" });
      await expect(
        independent.run((tx) =>
          saveManualContentPage(tx, independent.owner, websiteId, input),
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        membership.run((tx) =>
          saveManualContentPage(tx, owner, websiteId, input),
        ),
      ).resolves.toEqual({ url: manualUrl, present: true });
      const visible = await prepareInventoryEvidence(owner, websiteId);
      expect(visible).not.toBeNull();
      const { item, history, coverage } = await membership.run((tx) =>
        getContentInventoryPage(tx, owner, websiteId, observedUrl, visible),
      );
      expect(item).toMatchObject({
        title: "Crawled title",
        httpStatus: 200,
        indexStatus: "INDEXING_ALLOWED",
        searchConsole: { clicks: 1, impressions: 200, averagePosition: 20 },
        sources: expect.arrayContaining([
          expect.objectContaining({ source: "search_console" }),
        ]),
      });
      expect(coverage.propertyAuthorized).toBe(true);
      expect(history).toEqual({ items: [], total: 0 });
      const query = contentPageListQuery.parse({});
      expect(
        JSON.stringify(
          await membership.run((tx) =>
            listContentInventory(tx, owner, websiteId, query, visible),
          ),
        ),
      ).not.toMatch(
        /outside\.example|out-of-property\.example|private source string/,
      );
      expect(
        (
          await membership.run((tx) =>
            listContentInventory(tx, owner, otherWebsiteId, query, visible),
          )
        ).items.map(({ url }) => url),
      ).toEqual([website + "other/"]);

      property.credential = "new-synthetic-credential";
      expect(
        (
          await membership.run((tx) =>
            listContentInventory(tx, owner, websiteId, query, visible),
          )
        ).items.map(({ url }) => url),
      ).toEqual([website, manualUrl]);
      property.active = false;
      expect(await prepareInventoryEvidence(owner, websiteId)).toBeNull();
      property.active = true;

      const response = await membership.call(
        "viewer",
        "GET",
        api + "/inventory",
      );
      expect(response.statusCode).toBe(200);
      expect(
        response.json().items.map(({ url }: { url: string }) => url),
      ).toContain(manualUrl);
      const rejected = await membership.call(
        "viewer",
        "PUT",
        api + "/inventory/manual",
        input,
      );
      expect(rejected.statusCode).toBe(403);
    });

    it("requires explicit application, preserves manually moved keywords and rejects stale suggestions", async () => {
      const { owner, run } = membership;
      const matching = keywordEntry.parse({
        keyword: "Familien Kalender",
        country: "DE",
        language: "de",
        market: "DACH",
      });
      const a = await run((tx) => saveKeyword(tx, owner, websiteId, matching));
      const b = await run((tx) =>
        saveKeyword(
          tx,
          owner,
          websiteId,
          keywordEntry.parse({
            ...matching,
            keyword: "Familien Kalender App",
          }),
        ),
      );
      const c = await run((tx) =>
        saveKeyword(
          tx,
          owner,
          websiteId,
          keywordEntry.parse({
            ...matching,
            keyword: "Familien Kalender Vorlage",
          }),
        ),
      );
      const x = await run((tx) =>
        saveKeywordCluster(tx, owner, websiteId, { name: "Manual cluster" }),
      );
      const y = await run((tx) =>
        saveKeywordCluster(tx, owner, websiteId, { name: "Alternative" }),
      );
      const options = await run((tx) =>
        listClusterSuggestions(tx, owner, websiteId, { offset: 0, limit: 20 }),
      );
      const option = options.items.find(
        (row) => row.keywordIds.includes(a.id) && row.keywordIds.includes(b.id),
      )!;
      expect(option).toBeDefined();
      expect(
        (await run((tx) => getKeyword(tx, owner, websiteId, a.id))).clusterId,
      ).toBeNull();

      // A manual change after preview remains authoritative.
      await run((tx) =>
        patchKeyword(tx, owner, websiteId, a.id, { clusterId: x.id }),
      );
      await expect(
        run((tx) =>
          applyClusterSuggestion(tx, owner, websiteId, {
            suggestionId: option.id,
            clusterId: y.id,
            keywordIds: [a.id, b.id],
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_CLUSTER_SUGGESTION_STALE" });
      const updated = await run((tx) =>
        listClusterSuggestions(tx, owner, websiteId, { offset: 0, limit: 20 }),
      );
      const candidate = updated.items.find((row) =>
        row.keywordIds.includes(b.id),
      )!;
      await expect(
        run((tx) =>
          applyClusterSuggestion(tx, owner, websiteId, {
            suggestionId: candidate.id,
            clusterId: x.id,
            keywordIds: [b.id],
          }),
        ),
      ).resolves.toEqual({ clusterId: x.id, updated: 1 });
      await expect(
        run((tx) =>
          applyAgentClusterProposal(tx, owner, websiteId, {
            clusterId: y.id,
            keywordIds: [a.id, c.id],
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_CLUSTER_SUGGESTION_STALE" });
      await expect(
        run((tx) =>
          applyAgentClusterProposal(tx, owner, websiteId, {
            clusterId: x.id,
            keywordIds: [b.id, c.id],
          }),
        ),
      ).resolves.toEqual({ clusterId: x.id, updated: 1 });
    });

    it("reuses trusted page-level evidence without treating an absent keyword mapping as a fact about search rankings", async () => {
      const owner = membership.owner;
      const proof = await prepareInventoryEvidence(owner, websiteId);
      const rec = await membership.run((tx) =>
        listContentRecommendations(
          tx,
          owner,
          websiteId,
          { offset: 0, limit: 30 },
          proof,
        ),
      );
      expect(rec.items).toContainEqual(
        expect.objectContaining({
          url: observedUrl,
          source: "content_inventory",
          confidence: "low",
          evidence: expect.objectContaining({
            rule: "inventory_keyword_mapping_gap",
            current: expect.objectContaining({ impressions: 200 }),
          }),
        }),
      );
      expect(
        rec.items.some(
          (item) => item.evidence.rule === "cannibalization_hypothesis",
        ),
      ).toBe(false);
    });

    it("keeps CMS metadata out of the SEO-only MCP result", async () => {
      cmsFixture.enabled = true;
      try {
        const tool = competitiveContentReadTools.find(
          ({ name }) => name === "seo_content_inventory_list",
        )!;
        const withCms = competitiveContentReadTools.find(
          ({ name }) => name === "seo_content_inventory_cms_list",
        )!;
        expect(tool.mcpScopes).toEqual([SEO_READ_SCOPE]);
        expect(withCms.mcpScopes).toEqual([SEO_READ_SCOPE, CMS_SCOPE]);
        const context = {
          scope: membership.owner,
          runId: randomUUID(),
          conversationId: randomUUID(),
          callIndex: 1,
        };
        const args = { websiteId, offset: 0, limit: 8, query: null };
        expect(
          JSON.stringify((await tool.execute(context, args)).output),
        ).not.toContain("cms-only");
        expect(
          JSON.stringify((await withCms.execute(context, args)).output),
        ).toContain("cms-only");
      } finally {
        cmsFixture.enabled = false;
      }
    });
  },
);
