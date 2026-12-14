import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import {
  executeCapability,
  resolveCapabilities,
} from "../../platform/agents/capabilities.ts";
import type { OrbitTool } from "../../platform/agents/tools/registry.ts";
import {
  decideActionRequest,
  listActionRequests,
} from "../../platform/governance/action-requests.ts";
import { data, entity } from "../../shared.ts";
import { keywordEntry } from "./keyword-contract.ts";
import { saveKeywordProvider } from "./keyword-provider-settings.ts";
import { recordKeywordObservation, saveKeyword } from "./keyword-store.ts";
import { seoKeywordOperations, seoKeywordReadTools } from "./keyword-tools.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const run = (tool: OrbitTool, scope: Scope, args: unknown) =>
  executeCapability(
    tool,
    {
      scope,
      runId: "local-keyword-tool-test",
      conversationId: "local-keyword-tool-test",
      callIndex: 1,
    },
    args,
  );
const read = (name: string) =>
  seoKeywordReadTools.find((tool) => tool.name === name)!;
const write = (name: string) =>
  seoKeywordOperations.find(({ tool }) => tool.name === name)!.tool;
const proposalId = (result: { output: unknown }) =>
  (result.output as { actionRequestId: string }).actionRequestId;

describe.skipIf(!enabled)(
  "keyword intelligence through Orbit capabilities",
  () => {
    let project: Awaited<ReturnType<typeof createIssuesProject>>;
    let foreign: Awaited<ReturnType<typeof createIssuesProject>>;
    let websiteId: string;
    let foreignWebsiteId: string;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "false");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("ORBIT_CONNECTIONS", "true");
      project = await createIssuesProject({
        name: "Synthetic keywords",
        modules: ["seo"],
      });
      foreign = await createIssuesProject({
        name: "Independent synthetic keywords",
        modules: ["seo"],
      });
      async function website(tenant: typeof project) {
        const row = await tenant.run((tx) =>
          tx.seoWebsite.create({
            data: {
              workspaceId: tenant.owner.workspaceId,
              projectId: tenant.owner.projectId,
              name: "Synthetic keyword website",
              url: "https://keyword.example.invalid/",
            },
          }),
        );
        return row.id;
      }
      [websiteId, foreignWebsiteId] = await Promise.all([
        website(project),
        website(foreign),
      ]);
    });

    afterAll(async () => {
      await foreign?.cleanup();
      await project?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("keeps raw provider values out of agent results and rejects a different tenant's website", async () => {
      const saved = await project.run((tx) =>
        recordKeywordObservation(
          tx,
          project.owner,
          websiteId,
          keywordEntry.parse({
            keyword: "chosen synthetic term",
            country: "DE",
            language: "de",
          }),
          {
            keyword: "chosen synthetic term",
            searchVolume: 884271,
            cpcUsd: 12.31,
            adsCompetition: 0.41,
            organicDifficulty: 21,
            intent: "commercial",
            monthlySearchVolumes: [
              { month: "2026-03", searchVolume: 12 },
              { month: "2026-04", searchVolume: 12 },
              { month: "2026-05", searchVolume: 12 },
              { month: "2026-06", searchVolume: 18 },
              { month: "2026-07", searchVolume: 18 },
              { month: "2026-08", searchVolume: 18 },
            ],
            sourceUpdatedAt: null,
          },
          {
            researchId: randomUUID(),
            provider: "dataforseo",
            capability: "keywordResearch",
            observedAt: new Date(),
          },
        ),
      );
      const tool = read("seo_keyword_record_get");
      const result = await run(tool, project.viewer, {
        websiteId,
        id: saved.id,
      });
      expect(result.output).toMatchObject({
        result: {
          id: saved.id,
          keyword: "chosen synthetic term",
          opportunity: {
            trend: { direction: "growing", change: 0.5 },
            marketObservation: { provider: "dataforseo" },
            quickWin: null,
          },
        },
      });
      const serialized = JSON.stringify(result.output);
      expect(serialized).not.toContain("884271");
      expect(serialized).not.toContain("monthlySearchVolumes");
      expect(serialized).not.toContain("cpcUsd");
      expect(serialized).not.toContain("adsCompetition");
      await expect(
        run(tool, project.viewer, {
          websiteId: foreignWebsiteId,
          id: saved.id,
        }),
      ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
    });

    it("deduplicates concurrent approved-operation retries and mutates only after owner approval", async () => {
      const saved = await project.run((tx) =>
        saveKeyword(
          tx,
          project.owner,
          websiteId,
          keywordEntry.parse({
            keyword: "synthetic strategy",
            country: "DE",
            language: "de",
            businessRelevance: 4,
            priority: 2,
          }),
        ),
      );
      const name = "seo_keyword_update_propose";
      const tool = write(name);
      const args = {
        websiteId,
        id: saved.id,
        fields: ["priority"],
        patch: { priority: 3, businessRelevance: null },
        idempotencyKey: "strategy-one",
      };
      const byAgent = (scope: Scope) =>
        resolveCapabilities(scope, {
          channel: "agent",
          enabled: new Set(["seo"]),
          features: ["seo"],
        });
      expect(byAgent(project.owner)).toContain(tool);
      expect(byAgent(project.viewer)).not.toContain(tool);
      await expect(
        run(tool, project.owner, {
          ...args,
          idempotencyKey: "mismatched-fields",
          patch: { priority: 3, businessRelevance: 1 },
        }),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_PATCH_FIELDS_INVALID" });

      const results = await Promise.all([
        run(tool, project.owner, args),
        run(tool, project.owner, args),
      ]);
      expect(proposalId(results[0]!)).toBe(proposalId(results[1]!));
      expect(
        results
          .map(
            ({ output }) => (output as { deduplicated: boolean }).deduplicated,
          )
          .sort(),
      ).toEqual([false, true]);
      const id = proposalId(results[0]!);
      await expect(
        run(tool, project.owner, {
          ...args,
          patch: { priority: 5 },
        }),
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });

      const before = await project.run((tx) =>
        tx.seoKeyword.findUnique({ where: { id: saved.id } }),
      );
      expect(before).toMatchObject({ priority: 2, businessRelevance: 4 });
      const operation = await project.run(async (tx) => {
        const listed = (await listActionRequests(tx, project.owner)).find(
          (item) => item.id === id,
        );
        expect(listed?.summary.operation).toMatchObject({
          keywordId: saved.id,
          priority: 3,
        });
        expect(listed?.summary.operation).not.toHaveProperty(
          "businessRelevance",
        );
        const row = await entity(tx, project.owner, "action_requests", id);
        return {
          version: row.version,
          packageHash: data(row).packageHash,
          decision: "approve",
        };
      });
      await expect(
        project.run((tx) =>
          decideActionRequest(tx, project.editor, id, operation),
        ),
      ).rejects.toMatchObject({ code: "OWNER_REQUIRED" });
      await project.run((tx) =>
        decideActionRequest(tx, project.owner, id, operation),
      );
      const after = await project.run((tx) =>
        tx.seoKeyword.findUnique({ where: { id: saved.id } }),
      );
      expect(after).toMatchObject({ priority: 3, businessRelevance: 4 });
    });

    it("binds paid research approval to the quote and rechecks the credential version", async () => {
      const configure = (version: number) =>
        project.run((tx) =>
          saveKeywordProvider(tx, project.owner, websiteId, {
            enabled: true,
            login: "test@example.invalid",
            password: `synthetic-value-${version}`,
          }),
        );
      const providerFetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(
          new Error("A proposal or approval must not make a provider request"),
        );
      try {
        await configure(1);
        const args = {
          websiteId,
          country: "DE",
          language: "de",
          limit: 3,
          source: { type: "keywords", keywords: ["synthetic term"] },
        };
        const start = write("seo_keyword_research_propose");
        const estimate = await run(
          read("seo_keyword_research_estimate"),
          project.owner,
          args,
        );
        expect(estimate.output).toMatchObject({
          result: { provider: "dataforseo" },
        });
        expect(estimate.output).not.toHaveProperty("result.quoteBinding");

        const propose = (idempotencyKey: string) =>
          run(start, project.owner, { ...args, idempotencyKey });
        const stale = proposalId(await propose("test-with-stale-connection"));
        expect(await project.run((tx) => tx.seoKeywordResearch.count())).toBe(
          0,
        );
        async function approve(id: string) {
          return project.run(async (tx) => {
            const listed = (await listActionRequests(tx, project.owner)).find(
              (item) => item.id === id,
            );
            expect(listed?.summary.operation).toMatchObject({
              provider: "dataforseo",
              keywords: ["synthetic term"],
              country: "DE",
            });
            const row = await entity(tx, project.owner, "action_requests", id);
            return decideActionRequest(tx, project.owner, row.id, {
              version: row.version,
              packageHash: data(row).packageHash,
              decision: "approve",
            });
          });
        }
        await configure(2);
        await expect(approve(stale)).rejects.toMatchObject({
          code: "SEO_APPROVAL_SOURCE_CHANGED",
        });
        expect(await project.run((tx) => tx.seoKeywordResearch.count())).toBe(
          0,
        );

        const current = proposalId(
          await propose("test-with-current-connection"),
        );
        await approve(current);
        const rows = await project.run((tx) =>
          tx.seoKeywordResearch.findMany(),
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          status: "queued",
          credentialVersion: 2,
          idempotencyKey: current,
        });
        expect(estimate.output).toMatchObject({
          result: { estimatedCostMicros: rows[0]!.estimatedCostMicros },
        });

        const status = await run(
          read("seo_keyword_research_status"),
          project.owner,
          { websiteId, id: rows[0]!.id },
        );
        expect(status.output).toMatchObject({
          result: { resultCount: 0, status: "queued", actualCostMicros: null },
        });
        expect(status.output).not.toHaveProperty("result.items");
        expect(status.output).not.toHaveProperty("result.connectionId");
        expect(providerFetch).not.toHaveBeenCalled();
      } finally {
        providerFetch.mockRestore();
      }
    });

    it("lists stored research with scoped Orbit links and keeps vendor rows inside Orbit", async () => {
      const { id: websiteId } = await project.run((tx) =>
        tx.seoWebsite.create({
          data: {
            workspaceId: project.owner.workspaceId,
            projectId: project.owner.projectId,
            name: "Synthetic history website",
            url: "https://keyword-history.example.invalid/",
          },
        }),
      );
      const requestBase = {
        workspaceId: project.owner.workspaceId,
        projectId: project.owner.projectId,
        websiteId,
        capability: "keywordResearch",
        provider: "dataforseo",
        pricingVersion: "synthetic",
        actorId: project.owner.userId,
        status: "succeeded",
        estimatedCostMicros: 24_000,
        actualCostMicros: 24_000,
        input: {
          country: "DE",
          language: "de",
          limit: 1,
          source: { type: "keywords", keywords: ["internal research seed"] },
        },
        result: [{ keyword: "retained vendor keyword", searchVolume: 884271 }],
        observedAt: new Date(),
      };
      const firstId = randomUUID();
      const secondId = randomUUID();
      await project.run((tx) =>
        tx.seoKeywordResearch.createMany({
          data: [
            {
              ...requestBase,
              id: firstId,
              requestHash: randomUUID(),
              createdAt: new Date(Date.now() - 10_000),
            },
            {
              ...requestBase,
              id: secondId,
              requestHash: randomUUID(),
              createdAt: new Date(Date.now() - 20_000),
            },
          ],
        }),
      );
      const history = read("seo_keyword_research_history");
      const status = read("seo_keyword_research_status");
      const detailUrl = new URL(
        `/p/${project.owner.projectId}/seo/keyword-research`,
        loadConfig().APP_ORIGIN,
      );
      detailUrl.search = new URLSearchParams({
        website: websiteId,
        research: firstId,
      }).toString();
      const providerFetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(
          new Error("Reading saved data must not call a provider"),
        );
      try {
        const page = await run(history, project.owner, { websiteId, limit: 1 });
        expect(page.output).toMatchObject({
          result: {
            websiteId,
            nextOffset: 1,
            items: [
              {
                researchId: firstId,
                status: "succeeded",
                country: "DE",
                language: "de",
                resultCount: 1,
                hasRetainedResults: true,
                url: detailUrl.href,
              },
            ],
          },
        });
        const following = await run(history, project.owner, {
          websiteId,
          limit: 1,
          offset: 1,
        });
        expect(following.output).toMatchObject({
          result: { items: [{ researchId: secondId }] },
        });
        const detail = await run(status, project.owner, {
          websiteId,
          id: firstId,
        });
        expect(detail.output).toMatchObject({
          result: {
            researchId: firstId,
            actualCostMicros: 24_000,
            url: detailUrl.href,
          },
        });
        for (const result of [page, following, detail]) {
          const serialized = JSON.stringify(result.output);
          expect(serialized).not.toContain("retained vendor keyword");
          expect(serialized).not.toContain("internal research seed");
          expect(serialized).not.toContain("884271");
        }
        await expect(
          run(history, project.viewer, { websiteId }),
        ).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        await expect(
          run(history, project.owner, { websiteId: foreignWebsiteId }),
        ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
        await expect(
          run(status, foreign.owner, {
            websiteId: foreignWebsiteId,
            id: firstId,
          }),
        ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_NOT_FOUND" });
        expect(providerFetch).not.toHaveBeenCalled();
      } finally {
        providerFetch.mockRestore();
      }
    });
  },
);
