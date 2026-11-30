import { describe, expect, it } from "vitest";
import { z } from "zod";
import { projectBoundParameters } from "../../platform/agents/project-calls.ts";
import {
  CMS_SCOPE,
  SEO_READ_SCOPE,
  SEO_WRITE_SCOPE,
  WORK_SCOPE,
} from "../../platform/mcp/scopes.ts";
import { requiredScope } from "../../platform/mcp/visibility.ts";
import {
  seoIntelligenceOperations,
  seoIntelligenceReadTools,
} from "./intelligence-tools.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoTools } from "./tools.ts";

const projectId = "00000000-0000-4000-8000-000000000001";
const websiteId = "00000000-0000-4000-8000-000000000002";
const id = "00000000-0000-4000-8000-000000000003";
const reads = {
  seo_sync_status: {},
  seo_audit_runs_list: { limit: 1 },
  seo_audit_get: { id, limit: 1, offset: 0 },
  seo_recommendation_get: { id },
  seo_reports_list: { limit: 1 },
  seo_report_get: { id },
  seo_content_performance: { entryId: id },
};
const writes = {
  seo_sync_request: { historyDays: 90 },
  seo_audit_request: {},
  seo_recommendations_refresh: {},
  seo_recommendation_update: { id, status: "accepted" },
  seo_report_generate: {},
  seo_task_propose: { id },
  seo_content_propose: {
    recommendationId: id,
    newArticle: { title: "Guide", locale: "en" },
  },
};

describe("SEO MCP V2 registry", () => {
  it("keeps nineteen reads and seven proposals with distinct grants and output contracts", () => {
    expect(seoTools).toHaveLength(12);
    expect(seoIntelligenceReadTools.map((tool) => tool.name).sort()).toEqual(
      Object.keys(reads).sort(),
    );
    expect(
      seoIntelligenceOperations.map(({ tool }) => tool.name).sort(),
    ).toEqual(Object.keys(writes).sort());
    for (const tool of [...seoTools, ...seoIntelligenceReadTools]) {
      expect(tool.risk).toBe("R0_read");
      expect(tool.permission).toBe(SEO_READ);
      expect(requiredScope(tool)).toBe("orbit:read");
      expect(tool.mcpScopes).toContain(SEO_READ_SCOPE);
      expect(tool.mcpScopes).not.toContain(SEO_WRITE_SCOPE);
      expect(tool.outputSchema).toBeInstanceOf(z.ZodObject);
    }
    for (const { tool, action } of seoIntelligenceOperations) {
      expect(tool.risk).toBe("P_proposal");
      expect(tool.permission).toBe(SEO_MANAGE);
      expect(requiredScope(tool)).toBe("orbit:propose");
      expect(tool.mcpScopes).toEqual(
        expect.arrayContaining([SEO_READ_SCOPE, SEO_WRITE_SCOPE]),
      );
      expect(action.approvalMode).toBe("approval_required");
      expect(action.deciderRole).toBe("owner");
      expect(tool.outputSchema).toBeInstanceOf(z.ZodObject);
    }
    expect(
      seoIntelligenceReadTools.find(
        (tool) => tool.name === "seo_content_performance",
      )?.mcpScopes,
    ).toContain(CMS_SCOPE);
    expect(
      seoIntelligenceOperations.find(
        ({ tool }) => tool.name === "seo_content_propose",
      )?.tool.mcpScopes,
    ).toContain(CMS_SCOPE);
    expect(
      seoIntelligenceOperations.find(
        ({ tool }) => tool.name === "seo_task_propose",
      )?.tool.mcpScopes,
    ).toContain(WORK_SCOPE);
  });

  it("advertises the accepted arguments and refuses spoofed projects and unknown parameters", () => {
    for (const tool of [
      ...seoIntelligenceReadTools,
      ...seoIntelligenceOperations.map(({ tool }) => tool),
    ]) {
      const proposals = writes[tool.name as keyof typeof writes];
      const args = proposals
        ? { ...proposals, idempotencyKey: "stable-request" }
        : reads[tool.name as keyof typeof reads];
      const schema = projectBoundParameters(tool, { optional: true });
      expect(
        schema.safeParse({ projectId, websiteId, ...args }).success,
        tool.name,
      ).toBe(true);
      expect(
        schema.safeParse({
          projectId,
          websiteId,
          ...args,
          workspaceId: projectId,
        }).success,
        tool.name,
      ).toBe(false);
      expect(schema.safeParse({ websiteId, ...args }).success, tool.name).toBe(
        false,
      );
      if (proposals) {
        expect(
          schema.safeParse({ projectId, websiteId, ...proposals }).success,
          tool.name,
        ).toBe(false);
      }
    }
  });

  it("describes saved findings and recommendations without promising live analysis on read", () => {
    for (const name of ["seo_audit", "seo_recommendations"]) {
      const tool = seoTools.find((item) => item.name === name)!;
      expect(tool.description).toMatch(/Read .*saved/i);
      expect(tool.description).toContain("nextCursor");
      expect(tool.description).not.toMatch(/no saved .* backend/);
    }
  });
});
