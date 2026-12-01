import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { describe, expect, it, vi } from "vitest";
import {
  matchingSeoCmsSite,
  seoPublicationComparison,
} from "./content-service.ts";
import {
  seoAuditFindingId,
  seoContentProposalInput,
  seoHandoffOperations,
} from "./content-proposals.ts";

// Only organization/project persistence is stubbed: matching still executes
// the real current entitlement, activation and CMS role checks.
vi.mock("../../../../../packages/db/src/index.ts", async (original) => ({
  ...await original<object>(),
  authDb: { organizationModule: { findMany: async () => [] } },
}));

const siteBase = "https://orbit.example/";
const url = siteBase + "blog/guide/";
const released = {
  url,
  previousUrl: url,
  lastPublishedAt: "2026-10-14T02:00:00Z",
  previousPublishedAt: "2026-09-11T12:00:00Z",
};
const actor = {
  role: "owner",
  workspaceId: "workspace",
  projectId: "project",
  userId: "owner",
} as Scope;

describe("SEO content and work handoffs", () => {
  it("compares equal windows in the Pacific calendar, omitting the publication day", () => {
    expect(seoPublicationComparison(released, "2026-10-23", 28)).toEqual({
      startDate: "2026-10-14",
      endDate: "2026-10-23",
      compareStartDate: "2026-10-03",
      compareEndDate: "2026-10-12",
    });
    expect(
      seoPublicationComparison(
        { ...released, previousUrl: siteBase + "old/" },
        "2026-10-23",
        28,
      ),
    ).toBeNull();
    expect(seoPublicationComparison(released, "2026-10-18", 28)).toBeNull();
  });

  it("declares separate Work and CMS scopes and preserves explicit Orbit approval", () => {
    const [task, content] = seoHandoffOperations;
    expect(task.tool.mcpScopes).toEqual([
      "orbit:seo.read",
      "orbit:seo.write",
      "orbit:work",
    ]);
    expect(content.tool.mcpScopes).toEqual([
      "orbit:seo.read",
      "orbit:seo.write",
      "orbit:cms",
    ]);
    expect(task.action.approvalMode).toBe("approval_required");
    expect(content.action.approvalMode).toBe("approval_required");
  });

  it("requires exactly one coherent CMS draft operation", () => {
    const input = {
      websiteId: crypto.randomUUID(),
      recommendationId: crypto.randomUUID(),
    };
    expect(seoContentProposalInput.safeParse(input).success).toBe(false);
    expect(
      seoContentProposalInput.safeParse({
        ...input,
        newArticle: { title: "Planning", locale: "en" },
        updateMetadata: { version: 1, seoTitle: "Planning your week" },
      }).success,
    ).toBe(false);
    expect(
      seoContentProposalInput.safeParse({
        ...input,
        updateMetadata: { version: 1 },
      }).success,
    ).toBe(false);
    expect(
      seoContentProposalInput.safeParse({
        ...input,
        updateMetadata: { version: 1, seoTitle: "Planning your week" },
      }).success,
    ).toBe(true);
  });

  it("keeps the identity of a recurring finding across runs and distinguishes broken-link targets", () => {
    const binding = crypto.randomUUID();
    const finding = {
      code: "BROKEN_INTERNAL_LINK",
      url,
      evidence: { target: siteBase + "lost/", status: 404 },
    };
    const id = seoAuditFindingId(binding, finding);
    expect(z.uuid().safeParse(id).success).toBe(true);
    expect(
      seoAuditFindingId(binding, {
        ...finding,
        evidence: { ...finding.evidence, status: 410 },
      }),
    ).toBe(id);
    expect(
      seoAuditFindingId(binding, {
        ...finding,
        evidence: { ...finding.evidence, target: siteBase + "other/" },
      }),
    ).not.toBe(id);
    expect(seoAuditFindingId(crypto.randomUUID(), finding)).not.toBe(id);
  });

  it("rejects an ambiguous inferred site, an explicit foreign origin and a CMS module override", async () => {
    const old = process.env.ORBIT_CMS;
    process.env.ORBIT_CMS = "true";
    const same = {
      id: crypto.randomUUID(),
      baseUrl: siteBase,
      locales: ["en"],
    };
    const second = {
      id: crypto.randomUUID(),
      baseUrl: siteBase,
      locales: ["de"],
    };
    const other = {
      id: crypto.randomUUID(),
      baseUrl: "https://other.example/",
      locales: ["en"],
    };
    const findMany = vi.fn(async (q: { where: { id?: string } }) =>
      [same, second, other].filter(
        (row) => !q.where.id || row.id === q.where.id,
      ),
    );
    const tx = {
      cmsSite: { findMany },
      projectModule: { findMany: async () => [{ moduleId: "cms", enabled: true, updatedAt: new Date(), changedBy: null }] },
    } as unknown as DbTx;
    try {
      expect(await matchingSeoCmsSite(tx, actor, siteBase)).toBeNull();
      expect(await matchingSeoCmsSite(tx, actor, siteBase, same.id)).toEqual(
        same,
      );
      expect(
        await matchingSeoCmsSite(tx, actor, siteBase, other.id),
      ).toBeNull();
      expect(
        await matchingSeoCmsSite(
          tx,
          { ...actor, role: "editor", moduleRoles: { cms: "none" } },
          siteBase,
          same.id,
        ),
      ).toBeNull();
      expect(
        findMany.mock.calls.every(
          ([call]) => "workspaceId" in call.where && "projectId" in call.where,
        ),
      ).toBe(true);
    } finally {
      if (old === undefined) delete process.env.ORBIT_CMS;
      else process.env.ORBIT_CMS = old;
    }
  });
});
