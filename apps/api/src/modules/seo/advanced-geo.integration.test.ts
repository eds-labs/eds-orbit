import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { executeCapability } from "../../platform/agents/capabilities.ts";
import { registeredJobs } from "../../platform/modules/contributions.ts";
import { buildServer } from "../../server.ts";
import { data } from "../../shared.ts";
import { advancedGeoReadTools } from "./advanced-geo-tools.ts";
import { advancedGeoProvider } from "./advanced-geo.ts";
import { DAY_MS } from "./intelligence-store.ts";
import { saveKeywordProvider } from "./keyword-provider-settings.ts";
import { saveKeywordBudget } from "./keyword-budget.ts";
import { paidSeoResearchQueue } from "./paid-research-store.ts";

type Site = { id: string; clusterId: string; url: string };
async function seed(organization: AdsProject, name: string) {
  const tenant = {
    workspaceId: organization.workspaceId,
    projectId: organization.projectId,
  };
  return organization.run(async (tx) => {
    await tx.projectModule.create({
      data: {
        ...tenant,
        moduleId: "seo",
        enabled: true,
        moduleVersion: "1",
        changedBy: organization.owner.userId,
      },
    });
    async function createSite(domain: string): Promise<Site> {
      const url = "https://" + domain + ".example.org/guide/";
      const site = await tx.seoWebsite.create({
        data: { ...tenant, name: domain, url },
      });
      const cluster = await tx.seoKeywordCluster.create({
        data: {
          ...tenant,
          websiteId: site.id,
          name: "Synthetic calendar",
        },
      });
      return { id: site.id, clusterId: cluster.id, url };
    }
    const primary = await createSite(name);
    const sibling = await createSite(name + "-sibling");
    return { primary, sibling };
  });
}
const prompt = (site: Site) => ({
  platform: "google_ai_mode" as const,
  country: "DE" as const,
  language: "de" as const,
  question: "Welcher Familienkalender passt zu unserer Familie?",
  groupName: "Planung",
  keywordClusterId: site.clusterId,
  entities: [
    {
      kind: "brand" as const,
      name: "Fixture Planner",
      domain: new URL(site.url).hostname,
    },
  ],
  active: true,
});
const base = (site: Site) => "/seo/websites/" + site.id;
const geo = (site: Site) => base(site) + "/geo";
const advanced = (site: Site) => base(site) + "/advanced";
const capability = "aiSearchVisibility" as const;

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "native AP04 GEO prompts and paid capture ledger",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let organizationA: AdsProject;
    let organizationB: AdsProject;
    let sitesA: Awaited<ReturnType<typeof seed>>;
    let sitesB: Awaited<ReturnType<typeof seed>>;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_CONNECTIONS", "true");
      app = await buildServer();
      organizationA = await createAdsProject({
        app,
        name: "GEO synthetic A",
        enabled: false,
      });
      organizationB = await createAdsProject({
        app,
        name: "GEO synthetic B",
        enabled: false,
      });
      sitesA = await seed(organizationA, "geo-fixture-a");
      sitesB = await seed(organizationB, "geo-fixture-b");
    });
    afterEach(() => vi.unstubAllGlobals());
    afterAll(async () => {
      await organizationA?.cleanup();
      await organizationB?.cleanup();
      await app?.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("validates website-role, cluster, market and optimistic prompt edit scope", async () => {
      const current = sitesA.primary;
      const path = geo(current);
      const platforms = await organizationA.call(
        "viewer",
        "GET",
        path + "/platforms",
      );
      expect(platforms.statusCode).toBe(200);
      expect(platforms.json().platforms).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "chatgpt_search", supported: true }),
          expect.objectContaining({
            id: "perplexity",
            supported: false,
            reason: "developer_api",
          }),
          expect.objectContaining({
            id: "microsoft_copilot",
            supported: false,
            reason: "publisher_aggregates",
          }),
        ]),
      );
      const body = prompt(current);
      const viewer = await organizationA.call(
        "viewer",
        "POST",
        path + "/prompts",
        body,
      );
      expect(viewer.statusCode).toBe(403);
      const foreign = await organizationB.call(
        "owner",
        "GET",
        path + "/prompts",
      );
      expect(foreign.statusCode).toBe(404);
      const cluster = await organizationA.call(
        "owner",
        "POST",
        path + "/prompts",
        {
          ...body,
          keywordClusterId: sitesA.sibling.clusterId,
        },
      );
      expect(cluster.statusCode).toBe(404);
      const market = await organizationA.call(
        "owner",
        "POST",
        path + "/prompts",
        {
          ...body,
          platform: "chatgpt_search",
        },
      );
      expect(market.statusCode).toBe(422);
      const created = await organizationA.call(
        "owner",
        "POST",
        path + "/prompts",
        body,
      );
      expect(created.statusCode).toBe(200);
      const record = created.json();
      const other = await organizationA.call(
        "viewer",
        "GET",
        geo(sitesA.sibling) + "/prompts/" + record.id + "/history",
      );
      expect(other.statusCode).toBe(404);
      const projected = await organizationA.call(
        "viewer",
        "GET",
        path +
          "/prompts?groupName=Planung&query=Familienkalender&keywordClusterId=" +
          current.clusterId,
      );
      expect(projected.json()).toMatchObject({
        total: 1,
        items: [{ id: record.id, groupName: body.groupName }],
      });
      const unversionedEdit = await organizationA.call(
        "owner",
        "PUT",
        path + "/prompts/" + record.id,
        { ...body, active: false },
      );
      expect(unversionedEdit.statusCode).toBe(400);
      const updated = await organizationA.call(
        "owner",
        "PUT",
        path + "/prompts/" + record.id,
        {
          ...body,
          expectedUpdatedAt: record.updatedAt,
          active: false,
        },
      );
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ id: record.id, active: false });
      const stale = await organizationA.call(
        "owner",
        "PUT",
        path + "/prompts/" + record.id,
        {
          ...body,
          expectedUpdatedAt: record.updatedAt,
        },
      );
      expect(stale.statusCode).toBe(409);
      await organizationA.run((tx) =>
        expect(
          advancedGeoProvider.prepare(tx, organizationA.owner, current.id, {
            promptId: record.id,
          }),
        ).rejects.toMatchObject({ code: "SEO_GEO_PROMPT_INACTIVE" }),
      );
    });

    it("uses the owner-approved quote and existing budget and records a single retained provider sample", async () => {
      const site = sitesA.primary;
      const body = {
        ...prompt(site),
        question: "Welche Kalender gibt es für die Familie?",
      };
      const path = advanced(site);
      const created = await organizationA.call(
        "owner",
        "POST",
        geo(site) + "/prompts",
        body,
      );
      expect(created.statusCode).toBe(200);
      const row = created.json();
      await organizationA.run(async (tx) => {
        await saveKeywordProvider(tx, organizationA.owner, site.id, {
          enabled: true,
          login: "geo-fixture",
          password: "synthetic-" + randomUUID(),
        });
        await saveKeywordBudget(tx, organizationA.owner, site.id, {
          level: "project",
          limitMicros: 10_000,
        });
        await saveKeywordBudget(tx, organizationA.owner, site.id, {
          level: "organization",
          limitMicros: 10_000,
        });
      });

      const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
        expect(String(url)).toBe(
          "https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced",
        );
        expect(JSON.parse(options?.body as string)[0]).toMatchObject({
          keyword: body.question,
          location_code: 2276,
        });
        return Response.json({
          status_code: 20000,
          cost: 0.004,
          tasks: [
            {
              status_code: 20000,
              id: randomUUID(),
              result: [
                {
                  keyword: body.question,
                  location_code: 2276,
                  language_code: "de",
                  type: "ai_mode",
                  items: [
                    {
                      type: "ai_overview",
                      markdown: "Fixture Planner bietet einen Kalender.",
                      references: [
                        { url: site.url + "overview?tracking=remove" },
                        {
                          url: "https://outside.example.org/source",
                          title: "Outside vendor source",
                        },
                        {
                          url: new URL("/outside", site.url).href,
                          title: "Outside website prefix",
                        },
                        {
                          url: site.url + "%2Foutside",
                          title: "Encoded separator source",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        });
      });
      vi.stubGlobal("fetch", fetch);

      const payload = { capability, input: { promptId: row.id } };
      const quote = await organizationA.call(
        "owner",
        "POST",
        path + "/estimate",
        payload,
      );
      expect(quote.statusCode).toBe(200);
      const estimate = quote.json();
      expect(estimate).toMatchObject({
        capability,
        estimatedCostMicros: 4_000,
        review: {
          platform: "google_ai_mode",
          question: body.question,
          locationCode: 2276,
        },
      });
      const approval = {
        ...payload,
        approvedEstimateMicros: estimate.estimatedCostMicros,
        quoteBinding: estimate.quoteBinding,
        idempotencyKey: randomUUID(),
      };
      const denied = await organizationA.call(
        "viewer",
        "POST",
        path + "/research",
        approval,
      );
      expect(denied.statusCode).toBe(403);
      const spoofed = await organizationA.call(
        "owner",
        "POST",
        path + "/research",
        { ...approval, approvedEstimateMicros: 1 },
      );
      expect(spoofed.statusCode).toBe(409);
      const run = await organizationA.call(
        "owner",
        "POST",
        path + "/research",
        approval,
      );
      expect(run.statusCode).toBe(200);
      const researchId = run.json().id;
      expect(
        (
          await organizationA.call(
            "owner",
            "POST",
            path + "/research",
            approval,
          )
        ).json().id,
      ).toBe(researchId);
      expect(fetch).not.toHaveBeenCalled();

      const queue = await organizationA.run((tx) =>
        tx.entity.findFirstOrThrow({
          where: {
            kind: "jobs",
            data: { path: ["resourceId"], equals: researchId },
          },
        }),
      );
      const worker = registeredJobs().get(paidSeoResearchQueue)!;
      const outcome = await worker.handler({
        scope: { ...organizationA.owner, userId: "worker", role: "owner" },
        jobId: queue.id,
        job: data(queue),
        executionMode: "live",
      });
      expect(outcome).toMatchObject({ status: "succeeded" });
      expect(fetch).toHaveBeenCalledTimes(1);

      const historyPath = geo(site) + "/prompts/" + row.id + "/history";
      const history = await organizationA.call("viewer", "GET", historyPath);
      expect(history.statusCode).toBe(200);
      const snapshot = history.json().items[0];
      expect(history.json()).toMatchObject({
        total: 1,
        retentionDays: 30,
        items: [
          {
            id: researchId,
            quality: "answer",
            citations: expect.arrayContaining([
              {
                url: site.url + "overview",
                landingPage: true,
                domain: new URL(site.url).hostname,
                title: null,
                role: "citation",
              },
              expect.objectContaining({
                url: "https://outside.example.org/source",
                title: "Outside vendor source",
                landingPage: false,
              }),
              expect.objectContaining({
                url: new URL("/outside", site.url).href,
                title: "Outside website prefix",
                landingPage: false,
              }),
            ]),
            mentions: [{ mentioned: true, cited: true }],
          },
        ],
        series: [
          { sampleCount: 1, brandMentionedSamples: 1, ownCitedSamples: 1 },
        ],
      });
      expect(snapshot).not.toHaveProperty("actualCostMicros");
      const tool = advancedGeoReadTools.find(
        ({ name }) => name === "seo_geo_prompt_history",
      )!;
      const agent = await executeCapability(
        tool,
        {
          scope: organizationA.viewer,
          runId: "geo-history",
          conversationId: "geo-history",
          callIndex: 1,
        },
        { websiteId: site.id, promptId: row.id },
      );
      expect(agent.output).toMatchObject({
        result: {
          items: [
            {
              citationCount: 4,
              ownedCitedPages: [site.url + "overview"],
              entityMatchCounts: expect.arrayContaining([
                {
                  kind: "brand",
                  tracked: 1,
                  mentioned: 1,
                  cited: 1,
                  mentionUnknown: 0,
                  citationUnknown: 0,
                },
              ]),
            },
          ],
        },
      });
      const agentPayload = JSON.stringify(agent.output);
      for (const privateOrLicensedText of [
        "outside.example.org",
        "Outside vendor source",
        "Outside website prefix",
        "%2Foutside",
        "Fixture Planner",
        body.question,
      ]) {
        expect(agentPayload).not.toContain(privateOrLicensedText);
      }
      await organizationA.run(async (tx) => {
        const original = await tx.seoKeywordResearch.findFirstOrThrow({
          where: { id: researchId },
        });
        const old = new Date(Date.now() - 31 * DAY_MS);
        const yesterday = new Date(Date.now() - DAY_MS);
        const {
          id: _id,
          idempotencyKey: _key,
          reusedRequestKeys: _reused,
          providerTaskId: _task,
          ...fields
        } = original;
        const { id: _historyId, ...existing } = snapshot as Record<
          string,
          unknown
        >;
        for (const [at, usable] of [
          [old, true],
          [yesterday, true],
          [yesterday, false],
        ] as const) {
          await tx.seoKeywordResearch.create({
            data: {
              ...fields,
              requestHash: randomUUID(),
              input: { promptId: row.id },
              createdAt: at,
              observedAt: at,
              finishedAt: at,
              result: {
                ...existing,
                observedAt: at.toISOString(),
                ...(usable ? {} : { quality: "partial", sampleCount: 0 }),
              } as import("../../../../../packages/db/src/index.ts").Prisma.InputJsonValue,
            },
          });
        }
      });
      const combined = (
        await organizationA.call("viewer", "GET", historyPath)
      ).json();
      expect(combined).toMatchObject({
        total: 3,
        series: [
          {
            sampleCount: 2,
            comparablePeriods: 2,
            daily: [{ sampleCount: 1 }, { sampleCount: 1 }],
          },
        ],
      });
      expect(
        combined.items.some(
          (item: { quality: string }) => item.quality === "partial",
        ),
      ).toBe(true);
    });
  },
);
