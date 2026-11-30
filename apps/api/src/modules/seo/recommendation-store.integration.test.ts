import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import { data } from "../../shared.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import {
  requestSeoTaskFromUi,
  seoAuditFindingId,
} from "./content-proposals.ts";
import { purgeSeoHistory, type SeoIdentity } from "./intelligence-store.ts";
import {
  changeSeoRecommendationStatus,
  persistSeoRecommendations,
} from "./recommendation-store.ts";
import type { SeoRecommendationAnalysis } from "./recommendation-rules.ts";

const propertyId = "sc-domain:seo-recommendations.example.invalid";
const websiteUrl = "https://seo-recommendations.example.invalid/";
const claims = vi.hoisted(() => ({ available: true }));
vi.mock("./providers.ts", async (original) => {
  const actual = await original<typeof import("./providers.ts")>();
  return {
    ...actual,
    requireSeoProvider(id: string) {
      return {
        ...actual.requireSeoProvider(id),
        preparePropertyListing: async () => async () =>
          claims.available
            ? [
                {
                  externalId: "sc-domain:seo-recommendations.example.invalid",
                  label: "Fixture",
                },
              ]
            : [],
      };
    },
  };
});

const analysis: SeoRecommendationAnalysis = {
  websiteUrl,
  period: { startDate: "2026-10-01", endDate: "2026-10-28" },
  pages: [
    {
      key: websiteUrl,
      impressions: 600,
      clicks: 2,
      ctr: 2 / 600,
      position: 12,
    },
  ],
  keywords: [
    {
      key: "synthetic planning guide",
      impressions: 500,
      clicks: 3,
      ctr: 3 / 500,
      position: 10,
    },
  ],
  persistKeywords: true,
};
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
describe.skipIf(!enabled)(
  "Stored SEO recommendations and task approval",
  () => {
    let project: AdsProject;
    let foreign: AdsProject;
    let identity: SeoIdentity;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_WORK", "true");
      project = await createAdsProject({
        name: "Synthetic SEO evidence",
        enabled: false,
      });
      foreign = await createAdsProject({
        name: "Unrelated SEO tenant",
        enabled: false,
      });
      const { workspaceId, projectId } = project;
      const provider = "google-search-console";
      const websiteId = randomUUID();
      const bindingId = randomUUID();
      identity = { workspaceId, projectId, websiteId, provider, bindingId };
      await project.run(async (tx) => {
        await tx.projectModule.createMany({
          data: ["seo", "work"].map((moduleId) => ({
            workspaceId,
            projectId,
            moduleId,
            enabled: true,
            moduleVersion: "1.0.0",
            changedBy: project.owner.userId,
          })),
        });
        await tx.seoWebsite.create({
          data: {
            workspaceId,
            projectId,
            id: websiteId,
            url: websiteUrl,
            name: "SEO fixture",
          },
        });
        await tx.seoWebsiteProperty.create({
          data: { ...identity, propertyId, connectionId: randomUUID() },
        });
      });
    });

    afterAll(async () => {
      await project?.cleanup();
      await foreign?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("deduplicates analyses, retains status across missing observations and respects tenant isolation", async () => {
      const first = new Date("2026-10-30T01:00:00Z");
      const second = new Date("2026-10-31T01:00:00Z");
      expect(
        await project.run((tx) =>
          persistSeoRecommendations(
            tx,
            project.owner,
            identity,
            analysis,
            first,
          ),
        ),
      ).toMatchObject({ detected: 1, created: 1 });
      expect(
        await project.run((tx) =>
          persistSeoRecommendations(
            tx,
            project.owner,
            identity,
            analysis,
            second,
          ),
        ),
      ).toMatchObject({ detected: 1, created: 0 });
      const recommendation = await project.run((tx) =>
        tx.seoRecommendation.findFirstOrThrow({ where: identity }),
      );
      expect(recommendation).toMatchObject({
        detectedAt: first,
        lastDetectedAt: second,
        containsKeyword: false,
      });
      expect(
        await foreign.run((tx) => tx.seoRecommendation.findMany()),
      ).toEqual([]);
      await project.run((tx) =>
        changeSeoRecommendationStatus(
          tx,
          project.owner,
          identity,
          recommendation.id,
          "accepted",
        ),
      );
      await project.run((tx) =>
        persistSeoRecommendations(tx, project.owner, identity, {
          ...analysis,
          pages: [],
          keywords: [],
        }),
      );
      const persisted = await project.run((tx) =>
        tx.seoRecommendation.findFirstOrThrow({ where: identity }),
      );
      expect(persisted).toMatchObject({
        status: "accepted",
        id: recommendation.id,
        lastDetectedAt: second,
      });
    });

    it("requires owner opt-in for keyword storage and purges opted-out keyword evidence", async () => {
      const { workspaceId, projectId, websiteId } = identity;
      await project.run(async (tx) => {
        await persistSeoRecommendations(tx, project.owner, identity, analysis);
        await tx.seoWebsiteIntelligence.create({
          data: {
            workspaceId,
            projectId,
            websiteId,
            settings: { keywordRetentionDays: 14 },
            updatedBy: project.owner.userId,
          },
        });
        expect(
          await persistSeoRecommendations(
            tx,
            project.owner,
            identity,
            analysis,
          ),
        ).toMatchObject({ detected: 3, created: 2 });
        expect(
          await tx.seoRecommendation.count({
            where: { ...identity, containsKeyword: true },
          }),
        ).toBe(2);
        await tx.seoWebsiteIntelligence.updateMany({
          where: { workspaceId, projectId, websiteId },
          data: { settings: {} },
        });
        await purgeSeoHistory(tx, project.owner, websiteId);
        expect(
          await tx.seoRecommendation.count({
            where: { ...identity, containsKeyword: true },
          }),
        ).toBe(0);
        expect(await tx.seoRecommendation.count({ where: identity })).toBe(1);
      });
    });

    it("keeps status changes scoped to owners with current provider access", async () => {
      await project.run((tx) =>
        persistSeoRecommendations(tx, project.owner, identity, analysis),
      );
      const recommendation = await project.run((tx) =>
        tx.seoRecommendation.findFirstOrThrow({
          where: { ...identity, containsKeyword: false },
        }),
      );
      const change = (scope = project.owner) =>
        project.run((tx) =>
          changeSeoRecommendationStatus(
            tx,
            scope,
            identity,
            recommendation.id,
            "in_progress",
          ),
        );
      await expect(change(project.viewer)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      claims.available = false;
      try {
        await expect(change()).rejects.toMatchObject({
          code: "SEO_PROPERTY_NOT_AVAILABLE",
        });
      } finally {
        claims.available = true;
      }
      expect(
        await project.run((tx) =>
          tx.seoRecommendation.findUnique({ where: { id: recommendation.id } }),
        ),
      ).toMatchObject({
        status: recommendation.status,
        statusChangedAt: recommendation.statusChangedAt,
      });
      const changed = await change();
      expect(changed).toMatchObject({
        id: recommendation.id,
        status: "in_progress",
        statusChangedAt: expect.any(Date),
      });
      expect(await change()).toEqual(changed);
    });

    it("creates one Work task only after approval and refuses a provider permission revocation", async () => {
      await project.run((tx) =>
        persistSeoRecommendations(tx, project.owner, identity, analysis),
      );
      const recommendation = await project.run((tx) =>
        tx.seoRecommendation.findFirstOrThrow({
          where: { ...identity, containsKeyword: false },
        }),
      );
      const payload = { id: recommendation.id, websiteId: identity.websiteId };
      const ask = () =>
        project.run((tx) => requestSeoTaskFromUi(tx, project.owner, payload));
      const request = await ask();
      expect(request).toEqual({ requestId: expect.any(String), taskId: null });
      expect(await ask()).toEqual(request);
      expect(await project.run((tx) => tx.workTask.count())).toBe(0);
      const accept = () =>
        project.run(async (tx) => {
          const row = await tx.entity.findFirstOrThrow({
            where: { projectId: project.projectId, id: request.requestId! },
          });
          return decideActionRequest(tx, project.owner, row.id, {
            decision: "approve",
            version: row.version,
            packageHash: data(row).packageHash,
          });
        });
      claims.available = false;
      let refusal: unknown;
      try {
        await accept();
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toMatchObject({ code: "SEO_PROPERTY_NOT_AVAILABLE" });
      expect(await project.run((tx) => tx.workTask.count())).toBe(0);
      claims.available = true;
      await accept();
      const applied = await ask();
      expect(applied).toEqual({ requestId: null, taskId: expect.any(String) });
      expect(await ask()).toEqual(applied);
      expect(await project.run((tx) => tx.workTask.count())).toBe(1);
      expect(
        await project.run((tx) =>
          tx.objectLink.findFirst({
            where: {
              projectId: project.projectId,
              sourceType: "work.task",
              targetType: "seo.recommendation",
            },
          }),
        ),
      ).toMatchObject({
        targetId: recommendation.id,
        sourceId: applied.taskId,
        relation: "implements",
      });
    });
    it("links repeat audit findings to the original task across runs", async () => {
      const observation = {
        code: "BROKEN_INTERNAL_LINK",
        url: websiteUrl,
        severity: "error",
        source: "crawl",
        evidence: { target: websiteUrl + "missing/", status: 404 },
      };
      const finding = {
        ...observation,
        id: seoAuditFindingId(identity.bindingId, observation),
      };
      const saveRun = () =>
        project.run((tx) =>
          tx.seoIntelligenceRun.create({
            data: {
              ...identity,
              kind: "audit",
              key: randomUUID(),
              actorId: project.owner.userId,
              status: "succeeded",
              finishedAt: new Date(),
              result: { findings: [finding] },
            },
          }),
        );
      const ask = (runId: string) =>
        project.run((tx) =>
          requestSeoTaskFromUi(tx, project.owner, {
            id: finding.id,
            websiteId: identity.websiteId,
            auditRunId: runId,
          }),
        );
      const firstAudit = await saveRun();
      const proposed = await ask(firstAudit.id);
      expect(proposed.requestId).toEqual(expect.any(String));
      await project.run(async (tx) => {
        const row = await tx.entity.findFirstOrThrow({
          where: { projectId: project.projectId, id: proposed.requestId! },
        });
        return decideActionRequest(tx, project.owner, row.id, {
          decision: "approve",
          version: row.version,
          packageHash: data(row).packageHash,
        });
      });
      const newAudit = await saveRun();
      const link = await project.run((tx) =>
        tx.objectLink.findFirstOrThrow({
          where: {
            projectId: project.projectId,
            sourceType: "work.task",
            targetType: "seo.audit_finding",
            targetId: finding.id,
          },
        }),
      );
      expect(await ask(newAudit.id)).toEqual({
        requestId: null,
        taskId: link.sourceId,
      });
      expect(
        await project.run((tx) =>
          tx.objectLink.count({
            where: {
              projectId: project.projectId,
              sourceType: "work.task",
              targetType: "seo.audit_finding",
              targetId: finding.id,
            },
          }),
        ),
      ).toBe(1);
    });

    it("stores one recommendation from repeated crawl observations", async () => {
      const { websiteUrl, period } = analysis;
      const finding = {
        code: "BROKEN_INTERNAL_LINK",
        url: websiteUrl,
        severity: "error" as const,
        evidence: { status: 410, target: websiteUrl + "missing/" },
      };
      const firstId = randomUUID();
      const secondId = randomUUID();
      const refresh = (auditRunId: string, observedAt: string) =>
        project.run((tx) =>
          persistSeoRecommendations(
            tx,
            project.owner,
            identity,
            {
              websiteUrl,
              period,
              persistKeywords: false,
              auditFindings: [{ ...finding, auditRunId, observedAt }],
            },
            new Date(observedAt),
          ),
        );
      expect(await refresh(firstId, "2026-11-28T08:00:00Z")).toMatchObject({
        detected: 1,
        created: 1,
      });
      const original = await project.run((tx) =>
        tx.seoRecommendation.findFirstOrThrow({
          where: { ...identity, category: "technical" },
        }),
      );
      expect(await refresh(secondId, "2026-11-29T08:00:00Z")).toMatchObject({
        detected: 1,
        created: 0,
      });
      const records = await project.run((tx) =>
        tx.seoRecommendation.findMany({
          where: { ...identity, category: "technical" },
        }),
      );
      expect(records).toMatchObject([
        {
          id: original.id,
          detectedAt: original.detectedAt,
          lastDetectedAt: new Date("2026-11-29T08:00:00Z"),
          source: "crawl",
          containsKeyword: false,
          evidence: { facts: { auditRunId: secondId, status: 410 } },
        },
      ]);
    });
  },
);
