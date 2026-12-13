import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import {
  competitiveOperations,
  competitiveReadTools,
} from "./competitive-tools.ts";
import { keywordEntry } from "./keyword-contract.ts";
import { saveKeywordProvider } from "./keyword-provider-settings.ts";
import { saveKeyword } from "./keyword-store.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const run = (tool: OrbitTool, scope: Scope, args: unknown) =>
  executeCapability(
    tool,
    {
      scope,
      runId: "competitive-tools-test",
      conversationId: "competitive-tools-test",
      callIndex: 1,
    },
    args,
  );
const proposal = (name: string) =>
  competitiveOperations.find(({ tool }) => tool.name === name)!.tool;
const read = (name: string) =>
  competitiveReadTools.find((tool) => tool.name === name)!;

describe.skipIf(!enabled)("AP02 competitive capability contracts", () => {
  let project: Awaited<ReturnType<typeof createIssuesProject>>;
  let websiteId: string;
  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_MODULES", "false");
    vi.stubEnv("ORBIT_CONNECTIONS", "true");
    project = await createIssuesProject({
      name: "Synthetic competitive capabilities",
      modules: ["seo"],
    });
    const row = await project.run((tx) =>
      tx.seoWebsite.create({
        data: {
          workspaceId: project.owner.workspaceId,
          projectId: project.owner.projectId,
          name: "Synthetic SEO",
          url: "https://example.org/",
        },
      }),
    );
    websiteId = row.id;
    await project.run((tx) =>
      saveKeywordProvider(tx, project.owner, websiteId, {
        enabled: true,
        login: "synthetic@example.invalid",
        password: "synthetic-test-password",
      }),
    );
  });
  afterAll(async () => {
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  async function approve(id: string) {
    return project.run(async (tx) => {
      const row = await entity(tx, project.owner, "action_requests", id);
      return decideActionRequest(tx, project.owner, id, {
        version: row.version,
        packageHash: data(row).packageHash,
        decision: "approve",
      });
    });
  }

  it("binds paid research previews, deduplicates parallel proposals, and queues only after owner approval", async () => {
    const tool = proposal("seo_competitive_research_propose");
    const calls = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected paid fetch"));
    try {
      const request = {
        websiteId,
        idempotencyKey: "synthetic-research",
        request: {
          capability: "serpAnalysis",
          input: {
            country: "DE",
            language: "de",
            engine: "google",
            keyword: "shared family calendar",
            device: "mobile",
            depth: 20,
            location: null,
          },
        },
      };
      const [a, b] = await Promise.all([
        run(tool, project.owner, request),
        run(tool, project.owner, request),
      ]);
      const { actionRequestId: id } = a.output as { actionRequestId: string };
      expect(b.output).toMatchObject({ actionRequestId: id });
      expect(await project.run((tx) => tx.seoKeywordResearch.count())).toBe(0);
      const summary = await project.run(async (tx) =>
        (await listActionRequests(tx, project.owner)).find(
          (item) => item.id === id,
        ),
      );
      expect(summary?.summary.operation).toMatchObject({
        websiteId,
        capability: "serpAnalysis",
        provider: "dataforseo",
        keyword: "shared family calendar",
        device: "mobile",
        country: "DE",
        depth: 20,
      });
      await approve(id);
      const result = await project.run((tx) =>
        tx.seoKeywordResearch.findFirstOrThrow(),
      );
      expect(result).toMatchObject({
        status: "queued",
        capability: "serpAnalysis",
        estimatedCostMicros: 4_000,
      });
      expect(calls).not.toHaveBeenCalled();
      const reported = await run(
        read("seo_competitive_research_status"),
        project.viewer,
        { websiteId, id: result.id },
      );
      expect(reported.output).toMatchObject({
        result: { status: "queued", evidence: null },
      });
      await expect(
        run(read("seo_competitive_research_status"), project.viewer, {
          websiteId: randomUUID(),
          id: result.id,
        }),
      ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
    } finally {
      calls.mockRestore();
    }
  });

  it("requires explicit approval for a recurring tracking configuration and keeps the owner-bound terms", async () => {
    const keyword = await project.run((tx) =>
      saveKeyword(
        tx,
        project.owner,
        websiteId,
        keywordEntry.parse({
          keyword: "project calendar",
          country: "DE",
          language: "de",
          stage: "tracked",
        }),
      ),
    );
    const tool = proposal("seo_competitive_track_save_propose");
    const terms = {
      keywordId: keyword.id,
      country: "DE",
      language: "de",
      engine: "google",
      device: "desktop",
      depth: 10,
      intervalHours: 168,
      competitorIds: [],
      maxCostMicros: 2_000,
    };
    const tools = (scope: Scope) =>
      resolveCapabilities(scope, {
        channel: "agent",
        enabled: new Set(["seo"]),
        features: ["seo"],
      });
    expect(tools(project.owner)).toContain(tool);
    expect(tools(project.viewer)).not.toContain(tool);
    const { output } = await run(tool, project.owner, {
      websiteId,
      terms,
      idempotencyKey: "weekly-rank",
    });
    const { actionRequestId: id } = output as { actionRequestId: string };
    expect(await project.run((tx) => tx.seoRankTracking.count())).toBe(0);
    const summary = await project.run(async (tx) =>
      (await listActionRequests(tx, project.owner)).find(
        (item) => item.id === id,
      ),
    );
    expect(summary?.summary.operation).toMatchObject({
      keyword: "project calendar",
      intervalHours: 168,
      maxCostMicros: 2_000,
      domain: "example.org",
    });
    await approve(id);
    expect(
      await project.run((tx) => tx.seoRankTracking.findFirstOrThrow()),
    ).toMatchObject({
      enabled: true,
      ownerId: project.owner.userId,
      maxCostMicros: 2_000,
      terms: { intervalHours: 168 },
    });
  });
});
