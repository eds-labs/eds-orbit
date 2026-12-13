import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  executeCapability,
  resolveCapabilities,
} from "../../platform/agents/capabilities.ts";
import type { McpPrincipal } from "../../platform/mcp/principal.ts";
import {
  CMS_SCOPE,
  SEO_READ_SCOPE,
  SEO_RESEARCH_SCOPE,
  SEO_WRITE_SCOPE,
} from "../../platform/mcp/scopes.ts";
import {
  authorizeMcpCall,
  visibleMcpTools,
  visibleMcpToolsForDiscovery,
} from "../../platform/mcp/visibility.ts";
import { setMemberModuleRoles } from "../../platform/tenancy/module-roles.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import { seoTools } from "./tools.ts";

const argsForWebsite = (websiteId: string) => ({
  websiteId,
  provider: "google-search-console",
  startDate: "2026-11-01",
  endDate: "2026-11-02",
});

const names = [
  ...seoTools.map((tool) => tool.name),
  "seo_sync_status",
  "seo_audit_runs_list",
  "seo_audit_get",
  "seo_recommendation_get",
  "seo_reports_list",
  "seo_report_get",
  "seo_keyword_records_list",
  "seo_keyword_record_get",
  "seo_keyword_clusters_list",
  "seo_keyword_opportunities",
  "seo_competitive_tracking_list",
  "seo_competitive_rank_history",
  "seo_competitive_rank_summary",
  "seo_competitive_competitors",
  "seo_competitive_research_list",
  "seo_competitive_research_status",
  "seo_topic_cluster_suggestions",
  "seo_landing_page_recommendations",
  "seo_content_inventory_list",
  "seo_content_inventory_page",
  "seo_content_brief_get",
  "seo_content_briefs_list",
  "seo_content_opportunities_list",
  "seo_conversion_goal_mappings",
  "seo_organic_analytics",
  "seo_strategy_automations_list",
  "seo_strategy_dashboard",
  "seo_strategy_goal_get",
  "seo_strategy_goals_list",
  "seo_strategy_measure_get",
  "seo_strategy_measures_list",
  "seo_strategy_reports_list",
  "seo_advanced_insights",
  "seo_advanced_brief_template",
  "seo_advanced_backlink_summary",
  "seo_advanced_research_history",
  "seo_geo_platforms",
  "seo_geo_prompts",
  "seo_geo_prompt_history",
].sort();
const contentNames = [
  ...names,
  "seo_content_performance",
  "seo_content_inventory_cms_list",
  "seo_content_cms_targets_list",
].sort();
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const selectedSeoTools = (tools: readonly { name: string }[]) =>
  tools
    .map((t) => t.name)
    .filter((name) => name.startsWith("seo_"))
    .sort();

function principal(
  scope: Scope,
  scopes: string[] = ["orbit:read", SEO_READ_SCOPE],
): McpPrincipal {
  return {
    workspaceId: scope.workspaceId,
    projectIds: [scope.projectId],
    userId: scope.userId,
    grantId: "synthetic-seo-grant",
    clientId: "https://example.invalid/mcp-client.json",
    scopes: new Set(scopes),
    modules: [],
  };
}

describe.skipIf(!enabled)(
  "SEO capabilities through project and MCP policies",
  () => {
    let project: Awaited<ReturnType<typeof createIssuesProject>>;
    let other: Awaited<ReturnType<typeof createIssuesProject>>;
    let foreignWebsiteId: string;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "false");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      project = await createIssuesProject({
        name: "Synthetic SEO MCP",
        modules: ["seo"],
      });
      other = await createIssuesProject({
        name: "Other synthetic project",
        modules: [],
      });
      const website = await other.run((tx) =>
        tx.seoWebsite.create({
          data: {
            workspaceId: other.owner.workspaceId,
            projectId: other.owner.projectId,
            name: "Private website",
            url: "https://other.example.invalid/",
          },
          select: { id: true },
        }),
      );
      foreignWebsiteId = website.id;
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      await other?.cleanup();
      await project?.cleanup();
      await closeDatabase();
    });

    it("advertises schemas for consent and requires both scopes to list or run", async () => {
      const { viewer } = project;
      expect(
        selectedSeoTools(
          await visibleMcpTools(principal(viewer), viewer.projectId),
        ),
      ).toEqual(names);
      expect(
        selectedSeoTools(
          await visibleMcpToolsForDiscovery(
            principal(viewer, ["orbit:read"]),
            viewer.projectId,
          ),
        ),
      ).toEqual(contentNames);
      for (const scope of ["orbit:read", SEO_READ_SCOPE]) {
        const limited = principal(viewer, [scope]);
        expect(
          selectedSeoTools(await visibleMcpTools(limited, viewer.projectId)),
        ).toEqual([]);
        await expect(
          authorizeMcpCall(limited, "seo_websites_list", viewer.projectId),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
      }
      const restricted = { ...principal(viewer), modules: ["marketing"] };
      expect(
        selectedSeoTools(await visibleMcpTools(restricted, viewer.projectId)),
      ).toEqual([]);
    });

    it("requires new consent for proposed mutations and explicit CMS consent for content", async () => {
      const owner = project.owner;
      vi.stubEnv("ORBIT_MCP_TASKS", "true");
      vi.stubEnv("ORBIT_MCP_PROPOSALS", "true");
      try {
        const common = ["orbit:read", SEO_READ_SCOPE, "orbit:propose"];
        await expect(
          authorizeMcpCall(
            principal(owner, common),
            "seo_sync_request",
            owner.projectId,
          ),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
        const { tool } = await authorizeMcpCall(
          principal(owner, [...common, SEO_WRITE_SCOPE]),
          "seo_sync_request",
          owner.projectId,
        );
        expect(tool.risk).toBe("P_proposal");
        const writeScopes = [...common, SEO_WRITE_SCOPE];
        const research = "seo_keyword_research_propose";
        await expect(
          authorizeMcpCall(
            principal(owner, writeScopes),
            research,
            owner.projectId,
          ),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
        await expect(
          authorizeMcpCall(
            principal(owner, [...writeScopes, SEO_RESEARCH_SCOPE]),
            research,
            owner.projectId,
          ),
        ).resolves.toMatchObject({ tool: { risk: "P_proposal" } });
        await expect(
          authorizeMcpCall(
            principal(project.viewer, [...writeScopes, SEO_RESEARCH_SCOPE]),
            research,
            owner.projectId,
          ),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
        for (const name of [
          "seo_advanced_backlinks_propose",
          "seo_advanced_geo_sample_propose",
        ]) {
          await expect(
            authorizeMcpCall(
              principal(owner, writeScopes),
              name,
              owner.projectId,
            ),
          ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
          await expect(
            authorizeMcpCall(
              principal(owner, [...writeScopes, SEO_RESEARCH_SCOPE]),
              name,
              owner.projectId,
            ),
          ).resolves.toMatchObject({ tool: { risk: "P_proposal" } });
        }
        for (const name of [
          "seo_competitive_research_propose",
          "seo_competitive_track_save_propose",
          "seo_competitive_track_run_propose",
        ]) {
          await expect(
            authorizeMcpCall(
              principal(owner, writeScopes),
              name,
              owner.projectId,
            ),
          ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
          await expect(
            authorizeMcpCall(
              principal(owner, [...writeScopes, SEO_RESEARCH_SCOPE]),
              name,
              owner.projectId,
            ),
          ).resolves.toMatchObject({ tool: { risk: "P_proposal" } });
        }
        await expect(
          authorizeMcpCall(
            principal(owner, common),
            "seo_content_performance",
            owner.projectId,
          ),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
        const content = await authorizeMcpCall(
          principal(owner, [...common, CMS_SCOPE]),
          "seo_content_performance",
          owner.projectId,
        );
        expect(content.tool.risk).toBe("R0_read");
      } finally {
        vi.stubEnv("ORBIT_MCP_TASKS", "false");
        vi.stubEnv("ORBIT_MCP_PROPOSALS", "false");
      }
    });

    it("uses the registered RLS service under the viewer's authorized project scope", async () => {
      const client = principal(project.viewer);
      const { tool, scope } = await authorizeMcpCall(
        client,
        "seo_websites_list",
        project.viewer.projectId,
      );
      expect(
        await executeCapability(
          tool,
          {
            scope,
            runId: "test",
            conversationId: "test",
            callIndex: 1,
            channel: {
              kind: "mcp",
              clientId: client.clientId,
              grantId: client.grantId,
              requestId: "test",
            },
          },
          {},
        ),
      ).toEqual({ output: { websites: [] }, cards: [] });
      await expect(
        authorizeMcpCall(client, "seo_websites_list", other.owner.projectId),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        authorizeMcpCall(
          {
            ...client,
            projectIds: [...client.projectIds, other.owner.projectId],
          },
          "seo_websites_list",
          other.owner.projectId,
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      const report = await authorizeMcpCall(
        client,
        "seo_search_performance",
        project.viewer.projectId,
      );
      await expect(
        executeCapability(
          report.tool,
          {
            scope: report.scope,
            runId: "test",
            conversationId: "test",
            callIndex: 1,
          },
          argsForWebsite(foreignWebsiteId),
        ),
      ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
    });

    it("limits both internal and external capability visibility to active authorized projects", async () => {
      const byAgent = (scope: Scope) =>
        resolveCapabilities(scope, {
          channel: "agent",
          enabled: new Set(["seo"]),
          features: ["seo"],
        });
      expect(selectedSeoTools(byAgent(project.viewer))).toEqual(contentNames);
      expect(
        selectedSeoTools(
          byAgent({ ...project.viewer, moduleRoles: { seo: "none" } }),
        ),
      ).toEqual([]);
      const viewer = await project.member("viewer");
      await setMemberModuleRoles(project.owner, viewer.userId, {
        roles: { seo: "none" },
      });
      expect(
        selectedSeoTools(
          await visibleMcpTools(principal(viewer), viewer.projectId),
        ),
      ).toEqual([]);
      expect(
        selectedSeoTools(
          await visibleMcpTools(principal(other.owner), other.owner.projectId),
        ),
      ).toEqual([]);
      const query = argsForWebsite(randomUUID());
      const tool = seoTools.find((t) => t.name === "seo_search_performance")!;
      await expect(
        executeCapability(
          tool,
          {
            scope: other.owner,
            runId: "test",
            conversationId: "test",
            callIndex: 1,
          },
          query,
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  },
);
