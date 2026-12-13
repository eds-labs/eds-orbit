import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { CLIENT_IP_HEADER } from "../../client-ip.ts";
import { installLicenseEvidence } from "../../platform/entitlements/management.ts";
import { setOrganizationModuleEnabled } from "../../platform/modules/activation.ts";
import { registeredJobs } from "../../platform/modules/contributions.ts";
import { buildServer } from "../../server.ts";
import { data } from "../../shared.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { moduleRegistry } from "../registry.ts";
import { saveKeywordBudget } from "./keyword-budget.ts";
import { saveKeywordProvider } from "./keyword-provider-settings.ts";
import { paidSeoResearchQueue } from "./paid-research-store.ts";

type Site = {
  scope: Scope;
  id: string;
  domain: string;
  competitorId: string;
};
type Quote = { quoteBinding: string; estimatedCostMicros: number };
const installationId = "synthetic-seo-ap04-installation";
const signingKey = generateKeyPairSync("ed25519");
const publicKey = signingKey.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();

async function installSiteLicense(project: AdsProject, advanced: boolean) {
  const now = new Date();
  const issuedAt = new Date(+now - 1000).toISOString();
  const payload = JSON.stringify({
    version: 1,
    workspaceId: project.workspaceId,
    installationId,
    revision: 1,
    source: "self_hosted",
    issuedAt,
    offlineUntil: new Date(+now + 86_400_000).toISOString(),
    grants: [
      {
        module: "seo",
        kind: "perpetual",
        notBefore: issuedAt,
        expiresAt: null,
      },
    ],
    features: {
      seoAdvanced: advanced,
      seoProfessional: advanced,
      integrationsAdvanced: advanced,
    },
    limits: {
      seoWebsitesMax: 3,
      seoKeywordsMax: 2,
      seoTrackedKeywordsMax: 1,
      seoCompetitorsMax: 1,
      seoMinTrackingIntervalHours: 48,
      seoProviderMonthlyMicros: 100_000,
      seoGeoSamplesPerMonth: advanced ? 1 : 0,
    },
    models: [],
    triggers: ["manual"],
  });
  await installLicenseEvidence(project.owner, {
    keyId: "local-ap04",
    payload,
    signature: sign(
      null,
      Buffer.from(payload, "utf8"),
      signingKey.privateKey,
    ).toString("base64"),
  });
  await setOrganizationModuleEnabled(
    project.owner,
    moduleRegistry(),
    "seo",
    true,
  );
}

function siteTx<T>(site: Site, run: Parameters<typeof scoped<T>>[2]) {
  return scoped(site.scope.workspaceId, site.scope.projectId, run);
}

async function makeSite(scope: Scope, label: string) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  return scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx): Promise<Site> => {
      await tx.projectModule.create({
        data: {
          ...tenant,
          moduleId: "seo",
          enabled: true,
          moduleVersion: "1",
          changedBy: scope.userId,
        },
      });
      const domain = `${label}.example.org`;
      const website = await tx.seoWebsite.create({
        data: {
          ...tenant,
          name: label,
          url: `https://${domain}/guide/`,
        },
      });
      const competitor = await tx.seoCompetitor.create({
        data: {
          ...tenant,
          websiteId: website.id,
          domain: "rival.example.org",
          country: "DE",
          language: "de",
          status: "active",
          source: "manual",
        },
      });
      return { scope, id: website.id, domain, competitorId: competitor.id };
    },
  );
}

async function preparePaidSite(site: Site, organizationBudget: boolean) {
  await siteTx(site, async (tx) => {
    await saveKeywordProvider(tx, site.scope, site.id, {
      enabled: true,
      login: "synthetic-AP04",
      password: "local-fixture-" + randomUUID(),
    });
    if (organizationBudget)
      await saveKeywordBudget(tx, site.scope, site.id, {
        level: "organization",
        limitMicros: 100_000,
      });
    await saveKeywordBudget(tx, site.scope, site.id, {
      level: "project",
      limitMicros: 100_000,
    });
  });
}

function vendorReply(result: unknown, costMicros: number) {
  return Response.json({
    status_code: 20000,
    cost: costMicros / 1_000_000,
    tasks: [{ status_code: 20000, id: randomUUID(), result: [result] }],
  });
}

/** Only an intercepted, pinned DataForSEO request may run in this fixture. */
function sealTransport() {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
    const target = new URL(String(url));
    expect(target.origin).toBe("https://api.dataforseo.com");
    expect(options?.method).toBe("POST");
    expect(options?.redirect).toBe("error");
    const payload = JSON.parse(String(options?.body))[0];
    if (target.pathname === "/v3/backlinks/backlinks/live") {
      expect(payload.target).toBe("ap04-primary.example.org");
      expect(payload.backlinks_status_type).toBe("lost");
      return vendorReply(
        {
          target: payload.target,
          total_count: 1,
          items_count: 1,
          items: [
            {
              domain_from: "publisher.example.org",
              url_from: "https://publisher.example.org/guide",
              url_to: "https://ap04-primary.example.org/guide/landing",
              anchor: "A calendar guide",
              dofollow: true,
              attributes: [],
              is_new: false,
              is_lost: true,
              url_to_status_code: 200,
              domain_from_rank: 500,
              backlink_spam_score: 9,
              first_seen: "2025-03-01 10:12:34 +00:00",
              last_seen: "2025-04-04 10:12:34 +00:00",
            },
          ],
        },
        24_036,
      );
    }
    if (target.pathname === "/v3/serp/google/ai_mode/live/advanced") {
      expect(payload).toMatchObject({
        language_code: "de",
        location_code: 2276,
        device: "desktop",
      });
      return vendorReply(
        {
          keyword: payload.keyword,
          location_code: 2276,
          language_code: "de",
          type: "ai_mode",
          items_count: 1,
          items: [
            {
              type: "ai_overview",
              markdown: "Ein relevanter Familienkalender.",
              items: [
                {
                  type: "ai_overview_element",
                  references: [
                    {
                      url: "https://rival.example.org/compare",
                      title: "Vergleich",
                    },
                  ],
                },
              ],
            },
          ],
        },
        4_000,
      );
    }
    throw new Error("Unapproved destination in synthetic AP04 test");
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function dispatch(
  site: Site,
  researchId: string,
  transport: ReturnType<typeof sealTransport>,
) {
  expect(globalThis.fetch).toBe(transport);
  const stored = await siteTx(site, (tx) =>
    tx.entity.findFirstOrThrow({
      where: {
        kind: "jobs",
        data: { path: ["resourceId"], equals: researchId },
      },
    }),
  );
  const job = registeredJobs().get(paidSeoResearchQueue);
  expect(job).toBeDefined();
  return job!.handler({
    scope: { ...site.scope, userId: "worker", role: "owner" },
    jobId: stored.id,
    job: data(stored),
    executionMode: "live",
  });
}

const searchPath = (site: Site) => `/seo/websites/${site.id}/advanced`;
const geoPath = (site: Site) => `/seo/websites/${site.id}/geo`;
const approved = (quote: Quote, idempotencyKey = randomUUID()) => ({
  quoteBinding: quote.quoteBinding,
  approvedEstimateMicros: quote.estimatedCostMicros,
  idempotencyKey,
});
const lostQuery = {
  capability: "backlinkIntelligence",
  input: { mode: "links", state: "lost", limit: 8 },
} as const;

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "AP04 public research workflow under signed SEO entitlements",
  () => {
    let api: Awaited<ReturnType<typeof buildServer>>;
    let alpha: AdsProject;
    let beta: AdsProject;
    let primary: Site;
    let sibling: Site;
    let foreign: Site;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_CONNECTIONS", "true");
      vi.stubEnv("ORBIT_CMS", "false");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
      vi.stubEnv("ORBIT_INSTALLATION_ID", installationId);
      vi.stubEnv(
        "ORBIT_LICENSE_PUBLIC_KEYS",
        JSON.stringify({ "local-ap04": publicKey }),
      );
      api = await buildServer();
      alpha = await createAdsProject({
        app: api,
        name: "Synthetic SEO AP04 licensed",
        enabled: false,
      });
      beta = await createAdsProject({
        app: api,
        name: "Synthetic SEO AP04 basic",
        enabled: false,
      });
      await Promise.all([
        installSiteLicense(alpha, true),
        installSiteLicense(beta, false),
      ]);
      const second = await authDb.project.create({
        data: {
          workspaceId: alpha.workspaceId,
          name: "AP04 same-organization project",
        },
      });
      [primary, sibling, foreign] = await Promise.all([
        makeSite(alpha.owner, "ap04-primary"),
        makeSite({ ...alpha.owner, projectId: second.id }, "ap04-sibling"),
        makeSite(beta.owner, "ap04-foreign"),
      ]);
      await preparePaidSite(primary, true);
      await preparePaidSite(sibling, false);
    });

    afterEach(() => vi.unstubAllGlobals());
    afterAll(async () => {
      await alpha?.cleanup();
      await beta?.cleanup();
      await api?.close();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    function call(
      site: Site,
      method: "GET" | "POST",
      path: string,
      payload?: object,
      who: "owner" | "viewer" = "owner",
    ) {
      const fixture = site === foreign ? beta : alpha;
      return api.inject({
        method,
        url: `/api/projects/${site.scope.projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: fixture.cookies[who],
          [CLIENT_IP_HEADER]: `198.18.11.${8 + Math.floor(Math.random() * 240)}`,
          ...(payload === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      });
    }

    it("moves approved backlink evidence into existing measures and briefs", async () => {
      const transport = sealTransport();
      const path = searchPath(primary);
      const estimate = await call(
        primary,
        "POST",
        path + "/estimate",
        lostQuery,
      );
      expect(estimate.statusCode, estimate.body).toBe(200);
      const quote = estimate.json();
      expect(quote).toMatchObject({
        capability: "backlinkIntelligence",
        provider: "dataforseo",
        estimatedCostMicros: 24_288,
      });
      expect(
        (await call(primary, "POST", path + "/estimate", lostQuery, "viewer"))
          .statusCode,
      ).toBe(403);
      const unapproved = await call(primary, "POST", path + "/research", {
        ...lostQuery,
        ...approved(quote),
        approvedEstimateMicros: quote.estimatedCostMicros + 1,
      });
      expect(unapproved.statusCode, unapproved.body).toBe(409);
      expect(unapproved.json()).toMatchObject({
        error: { code: "SEO_KEYWORD_ESTIMATE_CHANGED" },
      });
      expect(transport).not.toHaveBeenCalled();

      const confirmation = { ...lostQuery, ...approved(quote) };
      const queued = await call(
        primary,
        "POST",
        path + "/research",
        confirmation,
      );
      expect(queued.statusCode, queued.body).toBe(200);
      const runId = queued.json().id;
      expect(
        (await call(primary, "POST", path + "/research", confirmation)).json()
          .id,
      ).toBe(runId);
      expect(transport).not.toHaveBeenCalled();
      expect(await dispatch(primary, runId, transport)).toMatchObject({
        status: "succeeded",
      });
      expect(transport).toHaveBeenCalledTimes(1);

      const stored = await call(primary, "GET", path + "/research/" + runId);
      expect(stored.statusCode, stored.body).toBe(200);
      expect(stored.json()).toMatchObject({
        status: "succeeded",
        actualCostMicros: 24_036,
        result: {
          kind: "backlinks",
          state: "lost",
          opportunities: [{ kind: "reclaim" }],
        },
      });
      const readOnly = await call(
        primary,
        "GET",
        path + "/research/" + runId,
        undefined,
        "viewer",
      );
      expect(readOnly.statusCode, readOnly.body).toBe(200);
      expect(readOnly.json()).not.toHaveProperty("actualCostMicros");
      expect(
        (await call(sibling, "GET", searchPath(sibling) + "/research/" + runId))
          .statusCode,
      ).toBe(404);

      const insights = await call(primary, "GET", path + "/insights");
      expect(insights.statusCode, insights.body).toBe(200);
      const [insight] = insights.json().items;
      expect(insight).toMatchObject({
        kind: "reclaim",
        landingUrl: "https://ap04-primary.example.org/guide/landing",
        evidence: { code: "provider_lost_link", researchId: runId },
        measureId: null,
      });
      const source = path + "/insights/" + insight.id;
      const viewerMeasure = await call(
        primary,
        "POST",
        source + "/measure",
        {},
        "viewer",
      );
      expect(viewerMeasure.statusCode, viewerMeasure.body).toBe(403);
      const added = await call(primary, "POST", source + "/measure", {});
      expect(added.statusCode, added.body).toBe(200);
      const measureId = added.json().measure.id;
      const duplicate = await call(primary, "POST", source + "/measure", {});
      expect(duplicate.statusCode, duplicate.body).toBe(200);
      expect(duplicate.json().measure.id).toBe(measureId);
      expect(
        (await call(primary, "GET", path + "/insights")).json().items[0]
          .measureId,
      ).toBe(measureId);

      const template = await call(primary, "GET", source + "/brief-template");
      expect(template.statusCode, template.body).toBe(200);
      expect(template.json()).toMatchObject({
        document: {
          kind: "refresh",
          targetUrl: insight.landingUrl,
          sources: [{ reference: runId }],
        },
      });
      const briefs = `/seo/websites/${primary.id}/strategy/content/briefs`;
      const saved = await call(primary, "POST", briefs, template.json());
      expect(saved.statusCode, saved.body).toBe(200);
      const readBriefs = await call(
        primary,
        "GET",
        briefs,
        undefined,
        "viewer",
      );
      expect(readBriefs.statusCode, readBriefs.body).toBe(200);
      expect(readBriefs.json().items).toHaveLength(1);
      expect(transport).toHaveBeenCalledTimes(1);
    });

    it("enforces Basic versus Advanced for a separately licensed organization and revalidates the competitor before transmission", async () => {
      const transport = sealTransport();
      const denied = await call(
        foreign,
        "POST",
        searchPath(foreign) + "/estimate",
        lostQuery,
      );
      expect(denied.statusCode, denied.body).toBe(403);
      expect(denied.json()).toMatchObject({
        error: { code: "SEO_CAPABILITY_ENTITLEMENT_REQUIRED" },
      });
      expect(
        (await call(foreign, "GET", "/seo/entitlements")).json(),
      ).toMatchObject({ tier: "basic" });
      const wrongTenant = await call(
        primary,
        "GET",
        searchPath(foreign) + "/research",
      );
      expect(wrongTenant.statusCode, wrongTenant.body).toBe(404);

      const request = {
        capability: "backlinkIntelligence",
        input: { mode: "gap", competitorId: primary.competitorId, limit: 4 },
      };
      const path = searchPath(primary);
      const format = await call(primary, "POST", path + "/estimate", request);
      expect(format.statusCode, format.body).toBe(200);
      const send = await call(primary, "POST", path + "/research", {
        ...request,
        ...approved(format.json()),
      });
      expect(send.statusCode, send.body).toBe(200);
      await siteTx(primary, (tx) =>
        tx.seoCompetitor.update({
          where: { id: primary.competitorId },
          data: { status: "dismissed" },
        }),
      );
      try {
        expect(
          await dispatch(primary, send.json().id, transport),
        ).toMatchObject({
          status: "failed",
          errorCode: "SEO_COMPETITOR_NOT_FOUND",
        });
        expect(transport).not.toHaveBeenCalled();
      } finally {
        await siteTx(primary, (tx) =>
          tx.seoCompetitor.update({
            where: { id: primary.competitorId },
            data: { status: "active" },
          }),
        );
      }
    });

    it("admits a single GEO sample across concurrent projects in one organization", async () => {
      const transport = sealTransport();
      const prepare = async (site: Site) => {
        const created = await call(site, "POST", geoPath(site) + "/prompts", {
          platform: "google_ai_mode",
          language: "de",
          country: "DE",
          active: true,
          groupName: "Familienfragen",
          question: "Welcher Familienkalender passt zu meiner Familie?",
          entities: [
            { kind: "brand", name: "Synthetic Planer", domain: site.domain },
          ],
        });
        expect(created.statusCode, created.body).toBe(200);
        const promptId = created.json().prompt?.id ?? created.json().id;
        expect(promptId).toEqual(expect.any(String));
        const request = {
          capability: "aiSearchVisibility",
          input: { promptId },
        };
        const path = searchPath(site);
        const format = await call(site, "POST", path + "/estimate", request);
        expect(format.statusCode, format.body).toBe(200);
        expect(format.json().estimatedCostMicros).toBe(4_000);
        const send = await call(site, "POST", path + "/research", {
          ...request,
          ...approved(format.json()),
        });
        expect(send.statusCode, send.body).toBe(200);
        return { site, promptId, researchId: send.json().id };
      };
      const runs = await Promise.all([prepare(primary), prepare(sibling)]);
      expect(transport).not.toHaveBeenCalled();
      const outcomes = await Promise.all(
        runs.map(({ site, researchId }) =>
          dispatch(site, researchId, transport),
        ),
      );
      expect(outcomes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ status: "succeeded" }),
          expect.objectContaining({
            status: "failed",
            errorCode: "SEO_GEO_SAMPLE_LIMIT",
          }),
        ]),
      );
      expect(transport).toHaveBeenCalledTimes(1);
      const organizationUsage = await siteTx(primary, (tx) =>
        tx.seoKeywordBudgetMonth.findMany({
          where: { workspaceId: alpha.workspaceId, scopeKey: "organization" },
        }),
      );
      expect(organizationUsage).toHaveLength(1);
      expect(organizationUsage[0]).toMatchObject({
        geoSamples: 1,
        reservedMicros: 0n,
      });
      const winner =
        runs[
          outcomes.findIndex(
            (outcome) => outcome && outcome.status === "succeeded",
          )
        ]!;
      const visible = await call(
        winner.site,
        "GET",
        searchPath(winner.site) + "/research/" + winner.researchId,
      );
      expect(visible.statusCode, visible.body).toBe(200);
      expect(visible.json()).toMatchObject({
        status: "succeeded",
        actualCostMicros: 4_000,
        result: {
          method: "observed_search_surface",
          platform: "google_ai_mode",
          sampleCount: 1,
          quality: "answer",
        },
      });
    });
    it("applies the signed keyword, tracking and competitor limits before provider work", async () => {
      const keywordPath =
        "/seo/websites/" + sibling.id + "/keyword-intelligence/keywords";
      const competitivePath =
        "/seo/websites/" + sibling.id + "/competitive-intelligence";
      const market = { country: "DE", language: "de" };
      const save = (keyword: string, stage: "tracked" | "selected") =>
        call(sibling, "POST", keywordPath, { ...market, keyword, stage });
      const tracked = await save("Familienplaner", "tracked");
      expect(tracked.statusCode, tracked.body).toBe(200);
      const rejected = await save("Familienkalender", "tracked");
      expect(rejected.statusCode, rejected.body).toBe(409);
      expect(rejected.json()).toMatchObject({
        error: { code: "SEO_LICENSE_LIMIT" },
      });
      expect((await save("Familienkalender", "selected")).statusCode).toBe(200);
      expect((await save("Familienorganisation", "selected")).statusCode).toBe(
        409,
      );

      const cadence = await call(
        sibling,
        "POST",
        competitivePath + "/tracking/estimate",
        {
          ...market,
          keywordId: tracked.json().id,
          engine: "google",
          device: "desktop",
          depth: 10,
          intervalHours: 24,
        },
      );
      expect(cadence.statusCode, cadence.body).toBe(409);
      expect(cadence.json()).toMatchObject({
        error: { code: "SEO_LICENSE_TRACKING_INTERVAL" },
      });
      const competitor = await call(
        sibling,
        "POST",
        competitivePath + "/competitors",
        {
          ...market,
          domain: "second.example.org",
          status: "active",
        },
      );
      expect(competitor.statusCode, competitor.body).toBe(409);
      expect(competitor.json()).toMatchObject({
        error: { code: "SEO_LICENSE_LIMIT" },
      });

      const goal = {
        websiteId: foreign.id,
        scopeKind: "website",
        title: "Synthetisches SEO-Ziel",
        startDate: "2026-01-01",
        endDate: "2026-02-01",
      };
      const rank = await call(foreign, "POST", "/seo/strategy/goals", {
        ...goal,
        metric: "rank",
        baseline: 25,
        target: 10,
      });
      expect(rank.statusCode, rank.body).toBe(403);
      const organic = await call(foreign, "POST", "/seo/strategy/goals", {
        ...goal,
        metric: "organic_clicks",
        baseline: 10,
        target: 25,
      });
      expect(organic.statusCode, organic.body).toBe(200);
    });

    it("records provider rejections and holds uncertain charges without retrying", async () => {
      const transport = sealTransport();
      const path = searchPath(primary);
      const cases = [
        {
          limit: 3,
          vendorStatus: 40100,
          status: "failed",
          errorCode: "SEO_PROVIDER_INVALID_CREDENTIALS",
        },
        {
          limit: 4,
          vendorStatus: 40202,
          status: "failed",
          errorCode: "SEO_PROVIDER_RATE_LIMITED",
        },
        {
          limit: 5,
          vendorStatus: 503,
          status: "uncertain",
          errorCode: "SEO_PROVIDER_REQUEST_UNCERTAIN",
        },
      ] as const;
      for (const { limit, vendorStatus, status, errorCode } of cases) {
        const request = { ...lostQuery, input: { ...lostQuery.input, limit } };
        const quote = await call(primary, "POST", path + "/estimate", request);
        expect(quote.statusCode, quote.body).toBe(200);
        const run = await call(primary, "POST", path + "/research", {
          ...request,
          ...approved(quote.json()),
        });
        expect(run.statusCode, run.body).toBe(200);
        transport.mockImplementationOnce(async (input) => {
          expect(new URL(String(input)).pathname).toBe(
            "/v3/backlinks/backlinks/live",
          );
          return vendorStatus === 503
            ? new Response(null, { status: 503 })
            : Response.json({ status_code: vendorStatus, cost: 0 });
        });
        const id = run.json().id;
        expect(await dispatch(primary, id, transport)).toMatchObject({
          status: "failed",
          errorCode,
        });
        await dispatch(primary, id, transport);
        const detail = await call(primary, "GET", path + "/research/" + id);
        expect(detail.json()).toMatchObject({
          status,
          errorCode,
          actualCostMicros: vendorStatus === 503 ? null : 0,
        });
        if (vendorStatus === 40100) {
          const notice = await siteTx(primary, (tx) =>
            tx.entity.findFirst({
              where: {
                workspaceId: primary.scope.workspaceId,
                projectId: primary.scope.projectId,
                kind: "exceptions",
                data: { path: ["code"], equals: errorCode },
              },
            }),
          );
          expect(data(notice)).toMatchObject({ resourceIds: [id] });
        }
      }
      expect(transport).toHaveBeenCalledTimes(3);
      const usage = await siteTx(primary, (tx) =>
        tx.seoKeywordBudgetMonth.findFirst({
          where: {
            workspaceId: primary.scope.workspaceId,
            scopeKey: "organization",
          },
        }),
      );
      expect(usage?.reservedMicros).toBe(24_180n);
    });
  },
);
