import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  type AdsProject,
  createAdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { buildServer } from "../../server.ts";
import {
  type BacklinkResult,
  backlinkCapability,
} from "./advanced-backlink-contract.ts";
import { advancedBacklinkProvider } from "./advanced-backlink.ts";
import { DAY_MS } from "./intelligence-store.ts";

type SiteFixture = {
  siteId: string;
  otherSiteId: string;
  competitorId: string;
  researchId: string;
  expiredId: string;
};
const observed = new Date();
const expired = new Date(+observed - 32 * DAY_MS);

async function seed(project: AdsProject, label: string): Promise<SiteFixture> {
  const tenant = {
    workspaceId: project.workspaceId,
    projectId: project.projectId,
  };
  return project.run(async (tx) => {
    await tx.projectModule.create({
      data: {
        ...tenant,
        moduleId: "seo",
        enabled: true,
        moduleVersion: "1",
        changedBy: project.owner.userId,
      },
    });
    const domain = `${label}.example.org`;
    const [site, otherSite] = await Promise.all([
      tx.seoWebsite.create({
        data: {
          ...tenant,
          name: label,
          url: `https://${domain}/guide/`,
        },
      }),
      tx.seoWebsite.create({
        data: {
          ...tenant,
          name: label + " other",
          url: `https://other.${domain}/`,
        },
      }),
    ]);
    const competitor = await tx.seoCompetitor.create({
      data: {
        ...tenant,
        websiteId: site.id,
        domain: "rival.example.org",
        country: "DE",
        language: "de",
        status: "active",
        source: "manual",
      },
    });
    const result: BacklinkResult = {
      kind: "backlinks",
      mode: "domains",
      scope: "domain",
      domain,
      target: domain,
      competitor: null,
      state: "all",
      source: "dataforseo",
      observedAt: observed.toISOString(),
      period: null,
      totalCount: 2,
      returnedCount: 1,
      droppedCount: 0,
      coverage: "bounded",
      qualityMetrics: {
        rank: "dataforseo_rank_0_1000",
        spamScore: "dataforseo_estimated_spam_0_100",
      },
      links: [],
      domains: [
        {
          domain: "publisher.example.org",
          backlinks: 3,
          rank: 450,
          spamScore: 5,
          firstSeen: null,
          lostAt: null,
        },
      ],
      history: [],
      opportunities: [],
    };
    const [fresh, old] = await Promise.all(
      [observed, expired].map((date) =>
        tx.seoKeywordResearch.create({
          data: {
            ...tenant,
            websiteId: site.id,
            provider: "dataforseo",
            capability: backlinkCapability,
            pricingVersion: advancedBacklinkProvider.pricingVersion,
            actorId: project.owner.userId,
            requestHash: randomUUID(),
            input: { mode: "domains" },
            status: "succeeded",
            estimatedCostMicros: 24_900,
            actualCostMicros: 24_036,
            finishedAt: date,
            observedAt: date,
            createdAt: date,
            result: { ...result, observedAt: date.toISOString() },
          },
        }),
      ),
    );
    return {
      siteId: site.id,
      otherSiteId: otherSite.id,
      competitorId: competitor.id,
      researchId: fresh!.id,
      expiredId: old!.id,
    };
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "native AP04 backlink research",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let alpha: AdsProject;
    let beta: AdsProject;
    let a: SiteFixture;
    let b: SiteFixture;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      app = await buildServer();
      alpha = await createAdsProject({
        app,
        name: "Synthetic backlink A",
        enabled: false,
      });
      beta = await createAdsProject({
        app,
        name: "Synthetic backlink B",
        enabled: false,
      });
      a = await seed(alpha, "backlinks-a");
      b = await seed(beta, "backlinks-b");
    });
    afterAll(async () => {
      await alpha?.cleanup();
      await beta?.cleanup();
      await app?.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("lists only the scoped website's paid receipts, applies retention and hides viewer costs", async () => {
      const path = "/seo/websites/" + a.siteId + "/backlinks?mode=domains";
      const response = await alpha.call("owner", "GET", path);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        total: 2,
        items: [
          {
            id: a.researchId,
            input: { mode: "domains" },
            actualCostMicros: 24_036,
            result: { returnedCount: 1 },
          },
          { id: a.expiredId, input: null, result: null },
        ],
      });
      const viewer = await alpha.call("viewer", "GET", path);
      expect(viewer.statusCode).toBe(200);
      expect(viewer.json().items[0]).toMatchObject({
        estimatedCostMicros: null,
        actualCostMicros: null,
      });
      expect(
        (await alpha.call("owner", "GET", path + "&offset=1&limit=1")).json(),
      ).toMatchObject({
        total: 2,
        items: [{ id: a.expiredId }],
      });
      const other = await alpha.call(
        "owner",
        "GET",
        "/seo/websites/" + a.otherSiteId + "/backlinks",
      );
      expect(other.json()).toEqual({ items: [], total: 0 });
      expect(
        (
          await alpha.call(
            "owner",
            "GET",
            "/seo/websites/" + b.siteId + "/backlinks",
          )
        ).statusCode,
      ).toBe(404);
      expect((await beta.call("owner", "GET", path)).statusCode).toBe(404);
      expect(
        (
          await alpha.call(
            "owner",
            "GET",
            path + "&competitorId=" + b.competitorId,
          )
        ).statusCode,
      ).toBe(404);
    });

    it("keeps retained backlink pages bounded and stable across a larger scoped history", async () => {
      const count = 2_500;
      await alpha.run(async (tx) => {
        const fixture = await tx.seoKeywordResearch.findUniqueOrThrow({
          where: { id: a.researchId },
          select: { result: true },
        });
        for (let start = 0; start < count; start += 500) {
          await tx.seoKeywordResearch.createMany({
            data: Array.from({ length: 500 }, (_, index) => {
              const date = new Date(+observed - start - index - 1);
              return {
                workspaceId: alpha.workspaceId,
                projectId: alpha.projectId,
                websiteId: a.siteId,
                provider: "dataforseo",
                capability: backlinkCapability,
                pricingVersion: advancedBacklinkProvider.pricingVersion,
                actorId: alpha.owner.userId,
                requestHash: randomUUID(),
                input: { mode: "domains" },
                status: "succeeded",
                estimatedCostMicros: 24_900,
                finishedAt: date,
                observedAt: date,
                createdAt: date,
                result: {
                  ...(fixture.result as unknown as BacklinkResult),
                  observedAt: date.toISOString(),
                },
              };
            }),
          });
        }
      });
      const path =
        "/seo/websites/" + a.siteId + "/backlinks?mode=domains&limit=15";
      const page = async (offset: number) => {
        const response = await alpha.call(
          "viewer",
          "GET",
          path + "&offset=" + offset,
        );
        expect(response.statusCode).toBe(200);
        expect(Buffer.byteLength(response.body)).toBeLessThan(32_000);
        const { items, total } = response.json();
        expect(total).toBe(count + 2);
        expect(items).toHaveLength(15);
        return items.map(({ id }: { id: string }) => id);
      };
      const first = await page(2_400);
      const next = await page(2_415);
      expect(await page(2_400)).toEqual(first);
      expect(new Set([...first, ...next]).size).toBe(30);
    });

    it("binds paid preparation to the tracked competitor and registered website URL prefix", async () => {
      const gap = await alpha.run((tx) =>
        advancedBacklinkProvider.prepare(tx, alpha.owner, a.siteId, {
          mode: "gap",
          competitorId: a.competitorId,
        }),
      );
      expect(gap.normalized).toMatchObject({
        target: "rival.example.org",
        domain: "backlinks-a.example.org",
        competitor: "rival.example.org",
      });
      expect(gap.estimateMicros).toBe(24_900);
      const page = await alpha.run((tx) =>
        advancedBacklinkProvider.prepare(tx, alpha.owner, a.siteId, {
          mode: "links",
          page: "https://backlinks-a.example.org/guide/landing",
        }),
      );
      expect(page.normalized).toMatchObject({
        scope: "page",
        target: "https://backlinks-a.example.org/guide/landing",
      });
      for (const invalid of [
        "https://backlinks-a.example.org/outside",
        "https://backlinks-a.example.org/guide/%2a",
        "https://backlinks-a.example.org/guide/?token=hidden",
      ]) {
        await expect(
          alpha.run((tx) =>
            advancedBacklinkProvider.prepare(tx, alpha.owner, a.siteId, {
              mode: "links",
              page: invalid,
            }),
          ),
        ).rejects.toMatchObject({ code: "SEO_CONTENT_URL_OUTSIDE_WEBSITE" });
      }
      await expect(
        alpha.run((tx) =>
          advancedBacklinkProvider.prepare(tx, alpha.owner, a.siteId, {
            mode: "gap",
            competitorId: b.competitorId,
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_COMPETITOR_NOT_FOUND" });
      await expect(
        alpha.run((tx) =>
          advancedBacklinkProvider.prepare(tx, alpha.viewer, a.siteId, {
            mode: "links",
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  },
);
