import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../../../packages/db/src/index.ts";
import { createIssuesProject } from "../../../tests/support/issues-project.ts";
import {
  decideActionRequest,
  listActionRequests,
} from "../../platform/governance/action-requests.ts";
import { actionResult } from "../../platform/mcp/native/action-result.ts";
import type { NativeToolContext } from "../../platform/mcp/native-tools.ts";
import type { McpPrincipal } from "../../platform/mcp/principal.ts";
import { authorizeMcpCall } from "../../platform/mcp/visibility.ts";
import { data, entity } from "../../shared.ts";
import { keywordEntry } from "./keyword-contract.ts";
import { loadResearchCandidates } from "./keyword-research-analysis.ts";
import { saveKeyword, saveKeywordCluster } from "./keyword-store.ts";
import type { SeoKeywordObservation } from "./provider/index.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const action = "seo_keyword_research_adopt_propose";
const day = 86_400_000;

function observation(
  keyword: string,
  searchVolume = 200,
): SeoKeywordObservation {
  return {
    keyword,
    searchVolume,
    organicDifficulty: 17,
    cpcUsd: null,
    adsCompetition: null,
    intent: "commercial",
    sourceUpdatedAt: null,
    monthlySearchVolumes: [],
  };
}

describe.skipIf(!enabled)("bundled saved keyword research adoption", () => {
  let project: Awaited<ReturnType<typeof createIssuesProject>>;
  let foreign: Awaited<ReturnType<typeof createIssuesProject>>;
  let principal: McpPrincipal;
  let websiteId: string;
  let foreignSite: string;

  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_MODULES", "false");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_CONNECTIONS", "true");
    vi.stubEnv("ORBIT_MCP_TASKS", "true");
    vi.stubEnv("ORBIT_MCP_PROPOSALS", "true");
    project = await createIssuesProject({ modules: ["seo"] });
    foreign = await createIssuesProject({ modules: ["seo"] });
    async function website(tenant: typeof project) {
      return (
        await tenant.run((tx) =>
          tx.seoWebsite.create({
            data: {
              workspaceId: tenant.owner.workspaceId,
              projectId: tenant.owner.projectId,
              url: "https://family.example.invalid/",
              name: "Synthetic household planner",
            },
          }),
        )
      ).id;
    }
    [websiteId, foreignSite] = await Promise.all([
      website(project),
      website(foreign),
    ]);
    const scopes = [
      "orbit:read",
      "orbit:propose",
      "orbit:seo.read",
      "orbit:seo.write",
    ];
    const grant = await authDb.mcpGrant.create({
      data: {
        workspaceId: project.owner.workspaceId,
        userId: project.owner.userId,
        clientId: "https://client.test/seo-research-adoption.json",
        projectIds: [project.owner.projectId],
        scopes,
        modules: ["seo"],
        status: "active",
        activatedAt: new Date(),
      },
    });
    principal = {
      workspaceId: project.owner.workspaceId,
      userId: project.owner.userId,
      clientId: grant.clientId,
      grantId: grant.id,
      projectIds: [project.owner.projectId],
      modules: ["seo"],
      scopes: new Set(scopes),
    };
  });

  afterAll(async () => {
    await foreign?.cleanup();
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  async function research(
    items: SeoKeywordObservation[],
    options: { country?: string; age?: number; outside?: boolean } = {},
  ) {
    const tenant = options.outside ? foreign : project;
    return (
      await tenant.run((tx) =>
        tx.seoKeywordResearch.create({
          data: {
            workspaceId: tenant.owner.workspaceId,
            projectId: tenant.owner.projectId,
            websiteId: options.outside ? foreignSite : websiteId,
            capability: "keywordResearch",
            provider: "dataforseo",
            pricingVersion: "synthetic",
            actorId: tenant.owner.userId,
            requestHash: randomUUID(),
            status: "succeeded",
            estimatedCostMicros: 1,
            actualCostMicros: 1,
            input: { country: options.country ?? "DE", language: "de" },
            result: items,
            observedAt: new Date(Date.now() - (options.age ?? 0)),
          },
        }),
      )
    ).id;
  }

  async function selections(ids: string[]) {
    const { candidates } = await project.run((tx) =>
      loadResearchCandidates(tx, project.owner, websiteId, ids),
    );
    return ids.map((researchId) => ({
      researchId,
      candidateIds: candidates
        .filter((candidate) => candidate.researchId === researchId)
        .map((candidate) => candidate.candidateId),
    }));
  }

  async function propose(
    args: Record<string, unknown>,
    key: string = randomUUID(),
  ) {
    const allowed = await authorizeMcpCall(
      principal,
      action,
      project.owner.projectId,
    );
    return allowed.tool.execute(
      {
        scope: allowed.scope,
        runId: "keyword-adoption-test",
        conversationId: "keyword-adoption-test",
        callIndex: 1,
        channel: {
          kind: "mcp",
          clientId: principal.clientId,
          grantId: principal.grantId,
          requestId: "keyword-adoption-test",
        },
      },
      { websiteId, idempotencyKey: key, ...args },
    );
  }

  function approvalId(result: { output: unknown }) {
    return (result.output as { actionRequestId: string }).actionRequestId;
  }

  function decide(id: string, member = project.owner) {
    return project.run(async (tx) => {
      const row = await entity(tx, member, "action_requests", id);
      return decideActionRequest(tx, member, id, {
        version: row.version,
        packageHash: data(row).packageHash,
        decision: "approve",
      });
    });
  }

  function inbox(id: string, member = project.owner) {
    return project.run(async (tx) =>
      (await listActionRequests(tx, member)).find((item) => item.id === id),
    );
  }

  it("pins one exact owner approval, deduplicates by market and preserves manual strategy", async () => {
    const outbound = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(
        new Error("Stored research adoption must never call a provider"),
      );
    try {
      const manual = await project.run(async (tx) => {
        const cluster = await saveKeywordCluster(tx, project.owner, websiteId, {
          name: "Manually assigned calendar",
        });
        return saveKeyword(
          tx,
          project.owner,
          websiteId,
          keywordEntry.parse({
            keyword: "Household  planner",
            country: "DE",
            language: "de",
            clusterId: cluster.id,
            stage: "discovered",
            tags: ["keep"],
            priority: 4,
            landingPages: [
              {
                url: "https://family.example.invalid/planner",
                role: "primary",
              },
            ],
          }),
        );
      });
      const old = await research([observation("household planner")], {
        age: day,
      });
      const recent = await research([
        observation("Household planner", 712),
        observation("retained private provider term"),
      ]);
      const austria = await research([observation("household planner")], {
        country: "AT",
      });
      const selected = await selections([old, recent, austria]);
      const first = await propose(
        { selections: selected, stage: "selected" },
        "bundle",
      );
      const second = await propose(
        { selections: selected, stage: "selected" },
        "bundle",
      );
      const id = approvalId(first);
      expect(approvalId(second)).toBe(id);
      expect(first.output).toMatchObject({
        requiresApproval: true,
        status: "pending",
      });
      expect(JSON.stringify(first.output)).not.toContain(
        "retained private provider term",
      );
      const pending = await project.run((tx) =>
        entity(tx, project.owner, "action_requests", id),
      );
      expect(JSON.stringify(data(pending))).not.toContain(
        "retained private provider term",
      );
      expect(
        await project.run((tx) =>
          tx.seoKeyword.count({ where: { websiteId } }),
        ),
      ).toBe(1);

      const reviewed = await inbox(id);
      expect(reviewed).toMatchObject({
        costCeilingMicros: 0,
        summary: {
          operation: {
            researchCount: 3,
            stage: "selected",
            reviewKeywords: expect.arrayContaining([
              {
                keyword: "Household planner",
                country: "DE",
                language: "de",
                researchId: recent,
              },
              {
                keyword: "retained private provider term",
                country: "DE",
                language: "de",
                researchId: recent,
              },
              {
                keyword: "household planner",
                country: "AT",
                language: "de",
                researchId: austria,
              },
            ]),
          },
        },
      });
      expect(reviewed?.summary.operation).not.toHaveProperty("approvalContext");
      expect(
        (reviewed?.summary.operation as { reviewKeywords: unknown[] })
          .reviewKeywords,
      ).toHaveLength(3);
      expect(await inbox(id, project.editor)).toBeUndefined();
      await expect(decide(id, project.editor)).rejects.toMatchObject({
        code: "OWNER_REQUIRED",
      });
      await decide(id);
      await decide(id);

      const rows = await project.run((tx) =>
        tx.seoKeyword.findMany({
          where: { websiteId },
          include: { measurements: true },
        }),
      );
      expect(rows).toHaveLength(3);
      const de = rows.find(({ id }) => id === manual.id);
      expect(de).toMatchObject({
        keyword: "Household  planner",
        stage: "discovered",
        clusterId: manual.clusterId,
        tags: ["keep"],
        priority: 4,
        landingPages: [
          { url: "https://family.example.invalid/planner", role: "primary" },
        ],
        measurements: [{ researchId: recent, searchVolume: 712 }],
      });
      expect(
        rows.find(({ country }) => country === "AT")?.measurements,
      ).toMatchObject([{ researchId: austria }]);

      const receipt = await actionResult.run(
        principal,
        { projectId: project.owner.projectId, actionRequestId: id },
        {
          setAuditProject() {},
          withProjectSlot: (
            _project: string,
            callback: () => Promise<unknown>,
          ) => callback(),
        } as unknown as NativeToolContext,
      );
      expect(receipt).toMatchObject({
        status: "consumed",
        result: { status: "adopted", count: 3 },
      });
      expect(JSON.stringify(receipt)).not.toContain(
        "retained private provider term",
      );
      expect(JSON.stringify(receipt)).not.toContain("searchVolume");
      expect(outbound).not.toHaveBeenCalled();
    } finally {
      outbound.mockRestore();
    }
  });

  it("rejects mixed, foreign and stale selections without applying part of a batch", async () => {
    const local = await research([observation("term for stale proposal")]);
    const unrelated = await research([observation("foreign candidate")], {
      outside: true,
    });
    const [selection] = await selections([local]);
    await expect(
      propose({
        id: local,
        keywords: ["term for stale proposal"],
        selections: [selection],
      }),
    ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_SELECTION_INVALID" });
    await expect(
      propose({ selections: [{ ...selection!, researchId: unrelated }] }),
    ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_NOT_FOUND" });
    await expect(
      propose({
        selections: [{ ...selection!, candidateIds: ["0".repeat(64)] }],
      }),
    ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_SELECTION_STALE" });
    const { candidateIds } = selection!;
    const many = await research([observation("other local keyword")]);
    await expect(
      propose({
        selections: [
          { researchId: local, candidateIds: Array(20).fill(candidateIds[0]) },
          { researchId: many, candidateIds },
        ],
      }),
    ).rejects.toMatchObject({ code: "SEO_KEYWORD_RESEARCH_SELECTION_INVALID" });

    const intact = await research([
      observation("term that must not be partially applied"),
    ]);
    const id = approvalId(
      await propose({ selections: await selections([local, intact]) }),
    );
    await project.run((tx) =>
      tx.seoKeywordResearch.update({
        where: { id: local },
        data: { observedAt: new Date(Date.now() - 70 * day) },
      }),
    );
    expect((await inbox(id))?.summary.operation).toMatchObject({
      selectionUnavailable: true,
    });
    expect(JSON.stringify(await inbox(id))).not.toContain(
      "term for stale proposal",
    );
    await expect(decide(id)).rejects.toMatchObject({
      code: "SEO_KEYWORD_RESEARCH_SELECTION_STALE",
    });
    expect(
      await project.run((tx) =>
        tx.seoKeyword.count({
          where: {
            websiteId,
            normalized: {
              in: [
                "term for stale proposal",
                "term that must not be partially applied",
              ],
            },
          },
        }),
      ),
    ).toBe(0);
  });

  it("retains the single-run operation input and native approval contract", async () => {
    const run = await research([
      observation("explicitly selected legacy term"),
    ]);
    const id = approvalId(
      await propose({ id: run, keywords: ["explicitly selected legacy term"] }),
    );
    expect((await inbox(id))?.summary.operation).toMatchObject({
      researchId: run,
      keywords: ["explicitly selected legacy term"],
    });
    await decide(id);
    expect(
      await project.run((tx) =>
        tx.seoKeyword.findFirst({
          where: { websiteId, normalized: "explicitly selected legacy term" },
        }),
      ),
    ).toMatchObject({ stage: "selected" });
  });
});
