import { describe, expect, it } from "vitest";
import {
  defaultOutputTokens,
  escalationEligible,
  legacyTier,
  modelRouteSchema,
  taskRoutesSchema,
  resolveRoute,
  taskClasses,
} from "./routing.ts";
import { anthropicCatalog } from "./provider.ts";

const all = ["gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-6-astra"];

describe("resolveRoute", () => {
  it("falls back to default tiers with default output ceilings and no effort", () => {
    const blog = resolveRoute("draft_blog", {
      verifiedModels: ["gpt-5.6-sol"],
    });
    expect(blog).toEqual({ model: "gpt-5.6-sol", maxOutputTokens: 1800 });
    expect("reasoningEffort" in blog).toBe(false);
    expect(resolveRoute("chat_operator", { verifiedModels: all })).toEqual({
      model: "gpt-5.6-terra",
      maxOutputTokens: 3000,
    });
    expect(resolveRoute("draft_social", { verifiedModels: all })).toEqual({
      model: "gpt-5.6-terra",
      maxOutputTokens: 1800,
    });
  });
  it("maps task classes onto configured legacy tiers", () => {
    const runtime = {
      verifiedModels: ["f", "s", "q", "e"],
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
    };
    expect(resolveRoute("draft_social", runtime).model).toBe("s");
    expect(resolveRoute("draft_blog", runtime).model).toBe("q");
    expect(resolveRoute("chat_operator", runtime).model).toBe("s");
  });
  it("lets a task route override tiers and carry effort and ceiling verbatim", () => {
    const runtime = {
      verifiedModels: all,
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
      taskRoutes: {
        draft_blog: {
          model: "gpt-6-astra",
          reasoningEffort: "high" as const,
          maxOutputTokens: 9000,
        },
      },
    };
    expect(resolveRoute("draft_blog", runtime)).toEqual({
      model: "gpt-6-astra",
      reasoningEffort: "high",
      maxOutputTokens: 9000,
    });
  });
  it("resolves the agent task classes", () => {
    const runtime = {
      verifiedModels: ["f", "s", "q", "e"],
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
    };
    // Strategy and research plan or list whole posts and need more room.
    for (const taskClass of ["agent_strategy", "agent_research"] as const)
      expect(resolveRoute(taskClass, runtime)).toEqual({
        model: "s",
        maxOutputTokens: 3000,
      });
    expect(resolveRoute("agent_analytics", runtime)).toEqual({
      model: "s",
      maxOutputTokens: 1800,
    });
    expect(resolveRoute("agent_review", runtime)).toEqual({
      model: "q",
      maxOutputTokens: 1800,
    });
    expect(
      resolveRoute("agent_research", {
        ...runtime,
        taskRoutes: {
          agent_research: {
            model: "e",
            reasoningEffort: "low" as const,
            maxOutputTokens: 4000,
          },
        },
      }),
    ).toEqual({ model: "e", reasoningEffort: "low", maxOutputTokens: 4000 });
    expect(taskClasses).toEqual([
      "chat_operator",
      "draft_social",
      "draft_blog",
      "agent_strategy",
      "agent_research",
      "agent_analytics",
      "agent_review",
      "support_triage",
      "support_draft",
      "finance_extraction",
      "pm_plan",
      "pm_analysis",
      "knowledge_evaluation",
      "knowledge_analysis",
      "erp_transfer_mapping",
      "issue_triage",
      "creative_review",
      "agent_custom",
    ]);
  });
  it("knowledge_analysis defaults to 12000 tokens", () => {
    const runtime = {
      verifiedModels: ["f", "s", "q", "e"],
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
    };
    expect(defaultOutputTokens.knowledge_analysis).toBe(12000);
    expect(legacyTier.knowledge_analysis).toBe("standard");
    expect(resolveRoute("knowledge_analysis", runtime)).toEqual({
      model: "s",
      maxOutputTokens: 12000,
    });
    expect(anthropicCatalog.suggestedRoutes.knowledge_analysis).toBe(
      "claude-sonnet-5-5",
    );
  });
  it("starts knowledge_analysis on its default model despite a saved agent_research route", () => {
    expect(
      resolveRoute("knowledge_analysis", {
        verifiedModels: ["s", "e"],
        modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
        taskRoutes: { agent_research: { model: "e", maxOutputTokens: 4000 } },
      }),
    ).toEqual({ model: "s", maxOutputTokens: 12000 });
  });
  it("rejects unverified models", () => {
    expect(() =>
      resolveRoute("draft_blog", { verifiedModels: ["gpt-5.6-terra"] }),
    ).toThrow("MODEL_CAPABILITY_NOT_VERIFIED");
    expect(() =>
      resolveRoute("draft_social", {
        verifiedModels: ["gpt-5.6-terra"],
        taskRoutes: { draft_social: { model: "x", maxOutputTokens: 1000 } },
      }),
    ).toThrow("MODEL_CAPABILITY_NOT_VERIFIED");
  });
});

describe("project manager task classes", () => {
  it("routes pm_plan and pm_analysis", () => {
    expect(
      taskRoutesSchema.parse({
        pm_plan: { model: "m", maxOutputTokens: 12000 },
        pm_analysis: { model: "n", maxOutputTokens: 3000 },
      }),
    ).toEqual({
      pm_plan: { model: "m", maxOutputTokens: 12000 },
      pm_analysis: { model: "n", maxOutputTokens: 3000 },
    });
    expect(defaultOutputTokens.pm_plan).toBe(12000);
    expect(legacyTier.pm_plan).toBe("quality");
    expect(legacyTier.pm_analysis).toBe("standard");
  });
});

describe("finance_extraction", () => {
  it("routes finance_extraction", () => {
    expect(
      taskRoutesSchema.parse({
        finance_extraction: { model: "m", maxOutputTokens: 4000 },
      }),
    ).toEqual({ finance_extraction: { model: "m", maxOutputTokens: 4000 } });
    expect(defaultOutputTokens.finance_extraction).toBe(4000);
    expect(legacyTier.finance_extraction).toBe(legacyTier.support_triage);
  });
});

describe("creative_review", () => {
  it("routing: creative_review resolves a route", () => {
    const runtime = {
      verifiedModels: ["f", "s", "q", "e", "v"],
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
    };
    // The vision review of a creative: standard tier, 1,500 output tokens.
    expect(resolveRoute("creative_review", runtime)).toEqual({
      model: "s",
      maxOutputTokens: 1500,
    });
    expect(
      resolveRoute("creative_review", {
        ...runtime,
        taskRoutes: taskRoutesSchema.parse({
          creative_review: { model: "v", maxOutputTokens: 2000 },
        }),
      }),
    ).toEqual({ model: "v", maxOutputTokens: 2000 });
    expect(defaultOutputTokens.creative_review).toBe(1500);
    expect(legacyTier.creative_review).toBe("standard");
  });
});

describe("agent_custom", () => {
  it("routes the work orders of configured agents", () => {
    const runtime = {
      verifiedModels: ["f", "s", "q", "e", "c"],
      modelRoutes: { fast: "f", standard: "s", quality: "q", escalation: "e" },
    };
    // Standard tier and 3,000 output tokens without a saved route.
    expect(resolveRoute("agent_custom", runtime)).toEqual({
      model: "s",
      maxOutputTokens: 3000,
    });
    expect(
      resolveRoute("agent_custom", {
        ...runtime,
        taskRoutes: taskRoutesSchema.parse({
          agent_custom: { model: "c", maxOutputTokens: 4000 },
        }),
      }),
    ).toEqual({ model: "c", maxOutputTokens: 4000 });
    expect(legacyTier.agent_custom).toBe("standard");
  });
});

describe("modelRouteSchema", () => {
  it("enforces ceilings, strict keys and known efforts", () => {
    const ok = { model: "m", maxOutputTokens: 256 };
    expect(modelRouteSchema.safeParse(ok).success).toBe(true);
    expect(
      modelRouteSchema.safeParse({ ...ok, maxOutputTokens: 255 }).success,
    ).toBe(false);
    expect(
      modelRouteSchema.safeParse({ ...ok, maxOutputTokens: 16001 }).success,
    ).toBe(false);
    expect(modelRouteSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(
      modelRouteSchema.safeParse({ ...ok, reasoningEffort: "turbo" }).success,
    ).toBe(false);
  });
});

describe("escalationEligible", () => {
  it("allows one escalation after two failed corrections", () => {
    expect(escalationEligible(2, 0)).toBe(true);
    expect(escalationEligible(1, 0)).toBe(false);
    expect(escalationEligible(2, 1)).toBe(false);
    expect(() => escalationEligible(3, 0)).toThrow("RETRY_LIMIT");
  });
});
