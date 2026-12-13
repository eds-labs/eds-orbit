import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../../../packages/db/src/index.ts";
import { createIssuesProject } from "../../../../../tests/support/issues-project.ts";
import { executeCapability } from "../../../../platform/agents/capabilities.ts";
import type { AgentPrincipal } from "../../../../platform/agents/principal.ts";
import { create, data, entity, update } from "../../../../shared.ts";
import { assignmentHash } from "../assignments.ts";
import { marketingSeoEvidenceTool } from "./analytics-seo-tool.ts";

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("configured Marketing Analytics SEO evidence", () => {
  let project: Awaited<ReturnType<typeof createIssuesProject>>;
  let foreign: Awaited<ReturnType<typeof createIssuesProject>>;
  let assignmentId: string;
  const websiteId = randomUUID();
  const bridge = marketingSeoEvidenceTool.name;
  const underlying = "seo_organic_analytics";
  const request = () => ({
    assignmentId,
    websiteId,
    startDate: "2026-03-28",
    endDate: "2026-03-29",
  });
  const principal = (): AgentPrincipal => ({
    kind: "agent",
    userId: project.owner.userId,
    agentId: randomUUID(),
    agentVersion: 1,
    workOrderId: randomUUID(),
    depth: 0,
    ceilingMicros: 0,
    allow: {
      tools: new Set([bridge, underlying]),
      modules: new Set(["marketing", "seo"]),
      mode: "read",
      knowledge: null,
    },
  });
  const run = (authorized?: AgentPrincipal, scope = project.owner) =>
    executeCapability(
      marketingSeoEvidenceTool,
      {
        scope,
        runId: "marketing-seo",
        conversationId: "marketing-seo",
        callIndex: 1,
        ...(authorized ? { principal: authorized } : {}),
      },
      request(),
    );

  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_AGENTS", "true");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MARKETING", "true");
    project = await createIssuesProject({ modules: ["seo", "marketing"] });
    foreign = await createIssuesProject({ modules: ["seo", "marketing"] });
    await project.run(async (tx) => {
      await tx.seoWebsite.create({
        data: {
          workspaceId: project.owner.workspaceId,
          projectId: project.owner.projectId,
          id: websiteId,
          name: "Synthetic own site",
          url: "https://organic.example.invalid/",
        },
      });
      await create(tx, project.owner, "policies", { active: true });
      const content = {
        name: "Confirmed synthetic release",
        contentType: "social",
        topicFrame: "Synthetic launch and owned channel analytics",
        channels: ["fixture"],
        monthlyBudgetMicros: 0,
      };
      assignmentId = (
        await create(tx, project.owner, "assignments", {
          ...content,
          status: "active",
          confirmation: {
            userId: project.owner.userId,
            assignmentHash: assignmentHash(content),
          },
        })
      ).id;
    });
  });

  afterAll(async () => {
    await foreign?.cleanup();
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("uses the registered SEO reader transiently with the current assignment owner", async () => {
    const net = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected provider call"));
    try {
      const result = await run(principal());
      expect(result.output).toMatchObject({
        result: {
          websiteId,
          searchConsole: { state: "unconfigured", clicks: null },
          analytics: { state: "unconfigured", visits: null },
        },
      });
      expect(net).not.toHaveBeenCalled();
      await project.run(async (tx) => {
        expect(
          await tx.entity.count({
            where: {
              projectId: project.owner.projectId,
              kind: { in: ["metrics", "agent_tasks", "assignment_runs"] },
            },
          }),
        ).toBe(0);
        expect(
          await tx.budgetReservation.count({
            where: { projectId: project.owner.projectId },
          }),
        ).toBe(0);
      });
    } finally {
      net.mockRestore();
    }
  });

  it("requires a configured principal, both allowlists, and the same project", async () => {
    await expect(run()).rejects.toMatchObject({
      code: "AGENT_PRINCIPAL_FORBIDDEN",
    });
    const granted = principal();
    await expect(
      run({
        ...granted,
        allow: { ...granted.allow, tools: new Set([bridge]) },
      }),
    ).rejects.toMatchObject({ code: "AGENT_PRINCIPAL_FORBIDDEN" });
    await expect(
      run({
        ...granted,
        allow: { ...granted.allow, modules: new Set(["marketing"]) },
      }),
    ).rejects.toMatchObject({ code: "AGENT_PRINCIPAL_FORBIDDEN" });
    await expect(
      run({
        ...granted,
        requesterUserId: project.viewer.userId,
      }),
    ).rejects.toMatchObject({ code: "AGENT_PRINCIPAL_FORBIDDEN" });
    await expect(
      run(
        {
          ...granted,
          userId: foreign.owner.userId,
        },
        foreign.owner,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("blocks changed confirmations, inactive SEO, and disabled Marketing Agents", async () => {
    const changeContent = (topicFrame: string) =>
      project.run(async (tx) => {
        const row = await entity(
          tx,
          project.owner,
          "assignments",
          assignmentId,
        );
        await update(tx, project.owner, row, { ...data(row), topicFrame });
      });
    await changeContent("Unconfirmed topic change");
    await expect(run(principal())).rejects.toMatchObject({
      code: "AGENT_PRINCIPAL_FORBIDDEN",
    });
    await changeContent("Synthetic launch and owned channel analytics");
    vi.stubEnv("ORBIT_SEO", "false");
    try {
      await expect(run(principal())).rejects.toMatchObject({
        code: "AGENT_PRINCIPAL_FORBIDDEN",
      });
    } finally {
      vi.stubEnv("ORBIT_SEO", "true");
    }
    vi.stubEnv("ORBIT_AGENTS", "false");
    try {
      await expect(run(principal())).rejects.toMatchObject({
        code: "AGENT_PRINCIPAL_FORBIDDEN",
      });
    } finally {
      vi.stubEnv("ORBIT_AGENTS", "true");
    }
  });
});
