import { describe, expect, it } from "vitest";
import {
  exposedToAgent,
  exposedToMcp,
  responsesTool,
} from "../../platform/agents/tools/registry.ts";
import { projectBoundParameters } from "../../platform/agents/project-calls.ts";
import { MCP_SCOPES } from "../../platform/mcp-auth/plugins.ts";
import {
  SEO_READ_SCOPE,
  SEO_RESEARCH_SCOPE,
  SEO_WRITE_SCOPE,
} from "../../platform/mcp/scopes.ts";
import { MCP_RESOURCE_SCOPES } from "../../platform/mcp/server.ts";
import { requiredScope } from "../../platform/mcp/visibility.ts";
import {
  keywordResearchEstimateTool,
  keywordResearchProposal,
  seoKeywordOperations,
  seoKeywordReadTools,
} from "./keyword-tools.ts";
import { SEO_MANAGE } from "./permissions.ts";

const site = "b3bec6a9-a675-4e31-b13b-182c122f6053";
const projectId = "1ccf1765-97e4-4af0-9d4c-82db6006dc2c";

describe("keyword intelligence capability contracts", () => {
  it("uses project-bound tools and keeps reads separate from approved operations", () => {
    const tools = [
      ...seoKeywordReadTools,
      ...seoKeywordOperations.map(({ tool }) => tool),
    ];
    expect(new Set(tools.map(({ name }) => name)).size).toBe(tools.length);

    for (const tool of tools) {
      expect(exposedToMcp(tool), tool.name).toBe(true);
      expect(exposedToAgent(tool), tool.name).toBe(true);
      expect(tool.exposure?.assistant, tool.name).toBe(true);
      expect(tool.mcpProjectRequired, tool.name).toBe(true);
      expect(responsesTool(tool).strict, tool.name).toBe(true);
    }

    for (const tool of seoKeywordReadTools) {
      expect(requiredScope(tool), tool.name).toBe("orbit:read");
      expect(tool.mcpScopes, tool.name).toEqual([SEO_READ_SCOPE]);
      expect(tool.catalog?.cost, tool.name).toBe("none");
    }

    for (const { tool, action } of seoKeywordOperations) {
      expect(requiredScope(tool), tool.name).toBe("orbit:propose");
      expect(tool.permission, tool.name).toBe(SEO_MANAGE);
      expect(tool.mcpScopes, tool.name).toContain(SEO_WRITE_SCOPE);
      expect(action.approvalMode, tool.name).toBe("approval_required");
      expect(action.deciderRole, tool.name).toBe("owner");
      expect(action.mandate, tool.name).toBeUndefined();
      expect(tool.mcpDirectEffect, tool.name).toBeUndefined();
    }

    expect(MCP_SCOPES).toContain(SEO_WRITE_SCOPE);
    expect(MCP_SCOPES).toContain(SEO_RESEARCH_SCOPE);
    expect(MCP_RESOURCE_SCOPES).toContain(SEO_RESEARCH_SCOPE);
    expect(keywordResearchProposal.tool.mcpScopes).toEqual([
      SEO_READ_SCOPE,
      SEO_WRITE_SCOPE,
      SEO_RESEARCH_SCOPE,
    ]);
    expect(keywordResearchProposal.tool.catalog?.cost).toBe("paid");
    expect(keywordResearchProposal.action.riskClass).toBe("W1");
  });

  it("requires a project and idempotency key and disallows GSC and privilege fields for paid proposals", () => {
    const schema = projectBoundParameters(keywordResearchProposal.tool, {
      optional: true,
    });
    const args = {
      projectId,
      websiteId: site,
      country: "DE",
      language: "de",
      idempotencyKey: "research-one",
      source: { type: "keywords", keywords: ["synthetic keyword"] },
    };
    expect(schema.safeParse(args).success).toBe(true);
    for (const altered of [
      { ...args, projectId: undefined },
      { ...args, idempotencyKey: undefined },
      { ...args, workspaceId: projectId },
      { ...args, approvedEstimateMicros: 999 },
      { ...args, connectionId: site },
      { ...args, source: { type: "searchConsole" } },
      { ...args, source: { ...args.source, domain: "example.invalid" } },
    ])
      expect(schema.safeParse(altered).success).toBe(false);

    const quote = projectBoundParameters(keywordResearchEstimateTool, {
      optional: true,
    });
    const { idempotencyKey: _, ...draft } = args;
    expect(quote.safeParse(draft).success).toBe(true);
    expect(quote.safeParse(args).success).toBe(false);
  });
});
