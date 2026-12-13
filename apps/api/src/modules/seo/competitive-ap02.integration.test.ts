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
import {
  authDb,
  closeDatabase,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { registeredJobs } from "../../platform/modules/contributions.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import { buildServer } from "../../server.ts";
import { data } from "../../shared.ts";
import {
  competitiveScheduler,
  estimateCompetitiveResearch,
  recoverCompetitiveProjections,
  requestCompetitiveResearch,
} from "./competitive-research.ts";
import * as competitiveStore from "./competitive-store.ts";
import { keywordCosts, saveKeywordBudget } from "./keyword-budget.ts";
import { keywordEntry, keywordResearchInput } from "./keyword-contract.ts";
import { saveKeywordProvider } from "./keyword-provider-settings.ts";
import {
  estimateKeywordResearch,
  requestKeywordResearch,
} from "./keyword-research.ts";
import { saveKeyword } from "./keyword-store.ts";
import { paidSeoResearchQueue } from "./paid-research-store.ts";

vi.mock("./competitive-store.ts", async (importOriginal) => {
  const store = await importOriginal<typeof import("./competitive-store.ts")>();
  return {
    ...store,
    saveDiscoveredCompetitors: vi.fn(store.saveDiscoveredCompetitors),
  };
});

type Site = {
  scope: Scope;
  id: string;
  domain: string;
  run: <T>(work: (tx: DbTx) => Promise<T>) => Promise<T>;
};

type Approval = { estimatedCostMicros: number; quoteBinding: string };
const market = { country: "DE", language: "de" } as const;
const rival = "rival.example.org";
const candidate = "candidate.example.org";
const rankKeyword = "gemeinsamer kalender";
const berlin = 1003854;
const trackingContext = {
  ...market,
  engine: "google",
  device: "mobile",
  location: berlin,
  depth: 20,
} as const;

async function createSite(
  scope: Scope,
  label: string,
  path = "/",
): Promise<Site> {
  const { workspaceId, projectId, userId } = scope;
  const id = randomUUID();
  const domain = `${label}.example.org`;
  const run = <T>(work: (tx: DbTx) => Promise<T>) =>
    scoped(workspaceId, projectId, work);
  await run(async (tx) => {
    await tx.projectModule.upsert({
      where: {
        workspaceId_projectId_moduleId: {
          workspaceId,
          projectId,
          moduleId: "seo",
        },
      },
      create: {
        workspaceId,
        projectId,
        moduleId: "seo",
        enabled: true,
        moduleVersion: "0.1.0",
        changedBy: userId,
      },
      update: { enabled: true },
    });
    await tx.seoWebsite.create({
      data: {
        id,
        workspaceId,
        projectId,
        name: label,
        url: `https://${domain}${path}`,
      },
    });
  });
  return { scope, id, domain, run };
}

function keyword(
  site: Site,
  term: string,
  stage: "selected" | "tracked" = "tracked",
) {
  return site.run((tx) =>
    saveKeyword(
      tx,
      site.scope,
      site.id,
      keywordEntry.parse({ keyword: term, stage, ...market }),
    ),
  );
}

function saveBudget(
  site: Site,
  level: "project" | "organization",
  limitMicros: number,
) {
  return site.run((tx) =>
    saveKeywordBudget(tx, site.scope, site.id, { level, limitMicros }),
  );
}

function saveConnection(site: Site) {
  return site.run((tx) =>
    saveKeywordProvider(tx, site.scope, site.id, {
      enabled: true,
      login: "fixture-dataforseo-ap02",
      password: "synthetic-" + randomUUID(),
    }),
  );
}

function permission(approval: Approval) {
  return {
    approvedEstimateMicros: approval.estimatedCostMicros,
    quoteBinding: approval.quoteBinding,
  };
}

function endpoint(site: Site, suffix: string) {
  return `/seo/websites/${site.id}/competitive-intelligence${suffix}`;
}

function sweep(site: Site, at: Date) {
  return site.run((tx) =>
    competitiveScheduler.sweep(tx, { ...site.scope, userId: "worker" }, at),
  );
}

async function dispatch(site: Site, researchId: string) {
  const stored = await site.run((tx) =>
    tx.entity.findFirstOrThrow({
      where: {
        kind: "jobs",
        data: { path: ["resourceId"], equals: researchId },
      },
    }),
  );
  const definition = registeredJobs().get(paidSeoResearchQueue);
  expect(definition).toBeDefined();
  return definition!.handler({
    scope: { ...site.scope, userId: "worker", role: "owner" },
    jobId: stored.id,
    job: data(stored),
    executionMode: "live",
  });
}

function vendorReply(result: unknown, costMicros: number) {
  return Response.json({
    status_code: 20000,
    cost: costMicros / 1_000_000,
    tasks: [{ status_code: 20000, id: randomUUID(), result: [result] }],
  });
}

function organic(rank: number, domain: string) {
  return {
    type: "organic",
    rank_group: rank,
    rank_absolute: rank + 2,
    url: `https://${domain}/landing`,
    domain,
    title: "Synthetic observed landing page",
  };
}

function rankPayload(
  keywordText: string,
  location: number,
  position: number | null,
  domain: string,
  observedDepth = 20,
) {
  return {
    type: "organic",
    keyword: keywordText,
    location_code: location,
    language_code: "de",
    pages_count: 2,
    datetime: "2026-12-13 12:00:00 +00:00",
    item_types: ["organic", "people_also_ask"],
    items: Array.from({ length: observedDepth }, (_, index) => {
      const rank = index + 1;
      const host =
        rank === position
          ? domain
          : rank === 5
            ? rival
            : `visible-${rank}.example.org`;
      return organic(rank, host);
    }),
  };
}

function mockVendor(
  handler: (path: string, request: Record<string, unknown>) => Response,
) {
  const request = vi.fn<typeof fetch>(async (url, options) => {
    const target = new URL(String(url));
    expect(target.hostname).toBe("api.dataforseo.com");
    expect(options?.method).toBe("POST");
    return handler(target.pathname, JSON.parse(options?.body as string)[0]);
  });
  vi.stubGlobal("fetch", request);
  return request;
}

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO AP02 competitive intelligence",
  () => {
    let api: Awaited<ReturnType<typeof buildServer>>;
    let membership: AdsProject;
    let independent: AdsProject;
    let primary: Site;
    let sibling: Site;
    let foreign: Site;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_CONNECTIONS", "true");
      vi.stubEnv("ORBIT_NOTIFICATIONS", "true");
      api = await buildServer();
      membership = await createAdsProject({
        app: api,
        name: "Synthetic SEO AP02",
        enabled: false,
      });
      independent = await createAdsProject({
        app: api,
        name: "Independent SEO AP02",
        enabled: false,
      });
      const second = await authDb.project.create({
        data: { workspaceId: membership.workspaceId, name: "SEO AP02 sibling" },
      });
      [primary, sibling, foreign] = await Promise.all([
        createSite(membership.owner, "seo-ap02-primary"),
        createSite(
          { ...membership.owner, projectId: second.id },
          "seo-ap02-sibling",
        ),
        createSite(independent.owner, "seo-ap02-independent"),
      ]);
      await Promise.all([
        saveConnection(primary),
        saveConnection(sibling),
        saveConnection(foreign),
      ]);
      await saveBudget(primary, "organization", 120_000);
      await Promise.all([
        saveBudget(primary, "project", 120_000),
        saveBudget(sibling, "project", 120_000),
      ]);
    });

    afterEach(() => vi.unstubAllGlobals());

    afterAll(async () => {
      await api?.close();
      for (const site of [primary, sibling, foreign]) {
        if (!site) continue;
        await site.run(async (tx) => {
          await tx.seoKeywordBudgetMonth.deleteMany();
          await tx.seoKeywordBudget.deleteMany();
        });
      }
      await membership?.cleanup();
      await independent?.cleanup();
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    it("requires the exact standing approval and writes one scheduled observation with meaningful history and alerts", async () => {
      const row = await keyword(primary, rankKeyword);
      const savedRival = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/competitors"),
        { ...market, domain: rival, name: "Editorial competitor" },
      );
      expect(savedRival.statusCode).toBe(200);
      const terms = {
        ...trackingContext,
        keywordId: row.id,
        competitorIds: [savedRival.json().id],
        intervalHours: 24,
      };
      const rejected = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking"),
        { ...terms, enabled: true },
      );
      expect(rejected.statusCode).toBe(409);
      const unauthorized = await membership.call(
        "viewer",
        "POST",
        endpoint(primary, "/tracking/estimate"),
        terms,
      );
      expect(unauthorized.statusCode).toBe(403);
      const quote = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking/estimate"),
        terms,
      );
      expect(quote.statusCode).toBe(200);
      expect(quote.json()).toMatchObject({
        capability: "rankTracking",
        estimatedCostMicros: 4_000,
      });
      const created = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking"),
        { ...terms, ...permission(quote.json()), enabled: true },
      );
      expect(created.statusCode).toBe(200);
      const trackingId: string = created.json().id;
      const duplicate = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking"),
        { ...terms, enabled: false },
      );
      expect(duplicate.statusCode).toBe(409);
      const at = new Date();
      const scheduled = await Promise.all([
        sweep(primary, at),
        sweep(primary, at),
      ]);
      expect(scheduled.map(({ queued }) => queued).sort()).toEqual([0, 1]);
      const first = await primary.run((tx) =>
        tx.seoKeywordResearch.findFirstOrThrow({
          where: { websiteId: primary.id, capability: "rankTracking" },
        }),
      );
      let observation = 0;
      const request = mockVendor((path, body) => {
        expect(path).toBe("/v3/serp/google/organic/live/advanced");
        expect(body).toMatchObject({
          keyword: rankKeyword,
          location_code: berlin,
          language_code: "de",
          device: "mobile",
          depth: 20,
        });
        const ranks = [12, 4, null] as const;
        const sample = rankPayload(
          rankKeyword,
          berlin,
          ranks[observation++] ?? null,
          primary.domain,
          observation === 3 ? 9 : 20,
        );
        if (observation === 3)
          sample.items.push(organic(20, "fringe.example.org"));
        return vendorReply(sample, 4_000);
      });
      await dispatch(primary, first.id);
      await dispatch(primary, first.id);
      expect(request).toHaveBeenCalledTimes(1);

      const later = await membership.call(
        "owner",
        "GET",
        endpoint(primary, `/tracking/${trackingId}/estimate`),
      );
      expect(later.statusCode).toBe(200);
      for (let index = 0; index < 2; index += 1) {
        const input = {
          ...permission(later.json()),
          idempotencyKey: randomUUID(),
        };
        const firstClick = await membership.call(
          "owner",
          "POST",
          endpoint(primary, `/tracking/${trackingId}/run`),
          input,
        );
        const duplicateClick = await membership.call(
          "owner",
          "POST",
          endpoint(primary, `/tracking/${trackingId}/run`),
          input,
        );
        expect(firstClick.statusCode).toBe(200);
        expect(duplicateClick.json().id).toBe(firstClick.json().id);
        await dispatch(primary, firstClick.json().id);
      }
      expect(request).toHaveBeenCalledTimes(3);
      const response = await membership.call(
        "viewer",
        "GET",
        endpoint(primary, `/rank-history?trackingId=${trackingId}`),
      );
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        total: 3,
        items: [
          {
            position: null,
            previousPosition: 4,
            observedDepth: 20,
            verifiedDepth: 9,
            delta: null,
            top: { top3: false, top10: null, top20: null, top100: null },
          },
          {
            position: 4,
            previousPosition: 12,
            delta: 8,
            observedDepth: 20,
            url: `https://${primary.domain}/landing`,
            top: { top3: false, top10: true },
            rankings: [
              { domain: primary.domain, position: 4 },
              { domain: rival, position: 5 },
            ],
          },
          {
            position: 12,
            previousPosition: null,
            delta: null,
            observedDepth: 20,
          },
        ],
      });
      const summary = await membership.call(
        "viewer",
        "GET",
        endpoint(primary, "/rank-summary"),
      );
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toMatchObject({
        measured: 1,
        found: 0,
        buckets: [
          { threshold: 3, count: 0, unknown: 0 },
          { threshold: 10, count: 0, unknown: 1 },
          { threshold: 20, count: 0, unknown: 1 },
          { threshold: 100, count: 0, unknown: 1 },
        ],
      });
      const alerts = await userScoped(primary.scope, (tx) =>
        tx.notification.findMany({
          where: { kind: { in: ["seo_ranking_gain", "seo_ranking_loss"] } },
          orderBy: { createdAt: "asc" },
        }),
      );
      expect(alerts.map(({ kind }) => kind)).toEqual([
        "seo_ranking_gain",
        "seo_ranking_loss",
      ]);

      expect(
        await sibling.run((tx) =>
          tx.seoRankTracking.findUnique({ where: { id: trackingId } }),
        ),
      ).toBeNull();
      expect(
        await foreign.run((tx) =>
          tx.seoRankObservation.findMany({ where: { trackingId } }),
        ),
      ).toEqual([]);
      const crossSite = await independent.call(
        "owner",
        "GET",
        endpoint(primary, `/rank-history?trackingId=${trackingId}`),
      );
      expect(crossSite.statusCode).toBe(404);
    });

    it("invalidates standing authorization after credential rotation and refuses a forged tracking term", async () => {
      const inactive = await keyword(primary, "kein tracking", "selected");
      const badTerms = {
        ...trackingContext,
        keywordId: inactive.id,
        competitorIds: [],
        intervalHours: 7,
      };
      const rejected = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking/estimate"),
        badTerms,
      );
      expect(rejected.json()).toMatchObject({
        error: { code: "SEO_TRACKED_KEYWORD_REQUIRED" },
      });
      const active = await keyword(primary, "individuelle messung");
      const terms = { ...badTerms, keywordId: active.id };
      const quote = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking/estimate"),
        terms,
      );
      const created = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/tracking"),
        { ...terms, ...permission(quote.json()), enabled: true },
      );
      expect(created.statusCode).toBe(200);
      const id: string = created.json().id;
      expect(await sweep(primary, new Date())).toEqual({ queued: 1 });
      const scheduled = await primary.run((tx) =>
        tx.seoKeywordResearch.findFirstOrThrow({
          where: {
            websiteId: primary.id,
            input: { path: ["trackingId"], equals: id },
          },
        }),
      );
      await saveConnection(primary);
      const request = mockVendor(() => {
        throw new Error("Rotated credentials must not submit a scheduled job");
      });
      await dispatch(primary, scheduled.id);
      const rejectedJob = await primary.run((tx) =>
        tx.seoKeywordResearch.findUniqueOrThrow({
          where: { id: scheduled.id },
        }),
      );
      expect(rejectedJob).toMatchObject({
        status: "failed",
        errorCode: "SEO_TRACKING_REAPPROVAL_REQUIRED",
        budgetMonth: null,
      });
      expect(
        await sweep(primary, new Date(Date.now() + 8 * 3_600_000)),
      ).toEqual({ queued: 0 });
      const noLongerAllowed = await primary.run((tx) =>
        tx.seoRankTracking.findUniqueOrThrow({ where: { id } }),
      );
      expect(noLongerAllowed).toMatchObject({
        enabled: false,
        nextRunAt: null,
        lastErrorCode: "SEO_TRACKING_REAPPROVAL_REQUIRED",
      });
      expect(request).not.toHaveBeenCalled();
    });

    it("uses the highest result within the configured website prefix for the own-site rank", async () => {
      const prefix = await createSite(
        primary.scope,
        "seo-ap02-prefix",
        "/guides/",
      );
      const term = "wochenplan vorlage";
      const rank = await keyword(prefix, term);
      const terms = {
        ...trackingContext,
        keywordId: rank.id,
        competitorIds: [],
        intervalHours: 168,
      };
      const stored = await membership.call(
        "owner",
        "POST",
        endpoint(prefix, "/tracking"),
        { ...terms, enabled: false },
      );
      expect(stored.statusCode).toBe(200);
      const trackingId: string = stored.json().id;
      const quote = await membership.call(
        "owner",
        "GET",
        endpoint(prefix, `/tracking/${trackingId}/estimate`),
      );
      const queued = await membership.call(
        "owner",
        "POST",
        endpoint(prefix, `/tracking/${trackingId}/run`),
        { ...permission(quote.json()), idempotencyKey: randomUUID() },
      );
      expect(queued.statusCode).toBe(200);
      const request = mockVendor((path) => {
        expect(path).toBe("/v3/serp/google/organic/live/advanced");
        const sample = rankPayload(term, berlin, null, prefix.domain);
        sample.items[0] = {
          ...organic(1, prefix.domain),
          url: `https://${prefix.domain}/guides-extra/landing`,
        };
        sample.items[3] = {
          ...organic(4, prefix.domain),
          url: `https://${prefix.domain}/guides/landing`,
        };
        return vendorReply(sample, 4_000);
      });
      await dispatch(prefix, queued.json().id);
      expect(request).toHaveBeenCalledTimes(1);
      const history = await membership.call(
        "viewer",
        "GET",
        endpoint(prefix, `/rank-history?trackingId=${trackingId}`),
      );
      expect(history.json()).toMatchObject({
        total: 1,
        items: [
          {
            position: 4,
            url: `https://${prefix.domain}/guides/landing`,
            verifiedDepth: 20,
          },
        ],
      });
    });

    it("stores discovery candidates as suggestions and derives keyword gaps in the matching market", async () => {
      const editorial = "editorial-rival.example.org";
      const manual = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/competitors"),
        {
          ...market,
          domain: editorial,
          name: "Preserved editorial competitor",
        },
      );
      expect(manual.statusCode).toBe(200);
      const discover = {
        capability: "competitorIntelligence",
        input: { ...market, mode: "discover", limit: 3 },
      } as const;
      const request = mockVendor((path, body) => {
        if (path.endsWith("/competitors_domain/live")) {
          expect(body).toMatchObject({
            target: primary.domain,
            location_code: 2276,
            language_code: "de",
          });
          return vendorReply(
            {
              location_code: 2276,
              language_code: "de",
              target: primary.domain,
              total_count: 2,
              items: [
                { domain: editorial, intersections: 12 },
                { domain: candidate, intersections: 8 },
              ],
            },
            12_240,
          );
        }
        expect(path).toBe(
          "/v3/dataforseo_labs/google/domain_intersection/live",
        );
        expect(body).toMatchObject({
          target1: candidate,
          target2: primary.domain,
          intersections: false,
        });
        return vendorReply(
          {
            location_code: 2276,
            language_code: "de",
            total_count: 1,
            items: [
              {
                keyword_data: {
                  keyword: "familienplaner wochenansicht",
                  keyword_info: { search_volume: 40 },
                },
                first_domain_serp_element: organic(2, candidate),
              },
            ],
          },
          12_120,
        );
      });
      const quote = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/research/estimate"),
        discover,
      );
      const queued = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/research"),
        {
          ...discover,
          ...permission(quote.json()),
          idempotencyKey: randomUUID(),
        },
      );
      expect(queued.json()).toMatchObject({ status: "queued" });
      await dispatch(primary, queued.json().id);
      const list = await membership.call(
        "viewer",
        "GET",
        endpoint(primary, "/competitors?country=DE&language=de"),
      );
      expect(list.json()).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            domain: editorial,
            status: "active",
            name: "Preserved editorial competitor",
          }),
          expect.objectContaining({
            domain: candidate,
            status: "suggested",
            source: "dataforseo",
          }),
        ]),
      });
      const suggested = list
        .json()
        .items.find((item: { domain: string }) => item.domain === candidate);
      const gap = {
        capability: "competitorIntelligence",
        input: {
          ...market,
          mode: "exclusive",
          limit: 3,
          competitorId: suggested.id,
        },
      } as const;
      const refused = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/research/estimate"),
        gap,
      );
      expect(refused.statusCode).toBe(404);
      const activated = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/competitors"),
        { ...market, id: suggested.id, domain: candidate, status: "active" },
      );
      expect(activated.statusCode).toBe(200);
      const gapQuote = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/research/estimate"),
        gap,
      );
      const gapQueued = await membership.call(
        "owner",
        "POST",
        endpoint(primary, "/research"),
        {
          ...gap,
          ...permission(gapQuote.json()),
          idempotencyKey: randomUUID(),
        },
      );
      expect(gapQueued.statusCode).toBe(200);
      await dispatch(primary, gapQueued.json().id);
      const gapRead = await membership.call(
        "viewer",
        "GET",
        endpoint(primary, `/research/${gapQueued.json().id}`),
      );
      expect(gapRead.json()).toMatchObject({
        status: "succeeded",
        estimatedCostMicros: null,
        actualCostMicros: null,
        result: {
          kind: "keywords",
          mode: "exclusive",
          actualCostMicros: null,
          items: [
            {
              keyword: "familienplaner wochenansicht",
              searchVolume: 40,
              ownPosition: null,
              competitorPosition: 2,
            },
          ],
        },
      });
      expect(request).toHaveBeenCalledTimes(2);
    });

    it("settles a confirmed provider receipt before retrying a failed local projection", async () => {
      const domain = "projection-recovery.example.org";
      const request = {
        capability: "competitorIntelligence",
        input: { ...market, mode: "discover", limit: 4 },
      } as const;
      const costs = () =>
        primary.run((tx) => keywordCosts(tx, primary.scope, primary.id, 100, 0));
      const before = await costs();
      const queued = await primary.run(async (tx) => {
        const quote = await estimateCompetitiveResearch(
          tx,
          primary.scope,
          primary.id,
          request,
        );
        return requestCompetitiveResearch(
          tx,
          primary.scope,
          primary.id,
          request,
          { ...permission(quote), idempotencyKey: randomUUID() },
        );
      });
      expect(queued.status).toBe("queued");
      const actualCostMicros = 12_120;
      const transport = mockVendor((path) => {
        expect(path).toBe("/v3/dataforseo_labs/google/competitors_domain/live");
        return vendorReply(
          {
            location_code: 2276,
            language_code: "de",
            target: primary.domain,
            total_count: 1,
            items: [{ domain, intersections: 12 }],
          },
          actualCostMicros,
        );
      });
      const projectResult = vi.mocked(competitiveStore.saveDiscoveredCompetitors);
      projectResult.mockClear();
      projectResult.mockRejectedValueOnce(
        new Error("Temporary local projection failure"),
      );
      try {
        expect(await dispatch(primary, queued.id)).toMatchObject({
          status: "succeeded",
        });
        expect(transport).toHaveBeenCalledTimes(1);
        expect(projectResult).toHaveBeenCalledTimes(1);
        const path = endpoint(primary, "/research/" + queued.id);
        const owner = await membership.call("owner", "GET", path);
        expect(owner.statusCode).toBe(200);
        expect(owner.json()).toMatchObject({
          status: "succeeded",
          actualCostMicros,
          projectionPending: true,
          result: { items: [expect.objectContaining({ domain })] },
        });
        const settled = await costs();
        for (const budget of settled.budgets) {
          const previous = before.budgets.find(
            ({ level }) => level === budget.level,
          )!;
          expect(budget.usedMicros - previous.usedMicros).toBe(actualCostMicros);
          expect(budget.reservedMicros).toBe(previous.reservedMicros);
        }
        const findCompetitor = () =>
          primary.run((tx) =>
            tx.seoCompetitor.findFirst({
              where: { websiteId: primary.id, domain },
            }),
          );
        expect(await findCompetitor()).toBeNull();
        await recoverCompetitiveProjections(primary.scope);
        await recoverCompetitiveProjections(primary.scope);
        expect(await findCompetitor()).toMatchObject({ status: "suggested" });
        expect(projectResult).toHaveBeenCalledTimes(2);
        expect(transport).toHaveBeenCalledTimes(1);
        const viewer = await membership.call("viewer", "GET", path);
        expect(viewer.statusCode).toBe(200);
        expect(viewer.json()).toMatchObject({
          status: "succeeded",
          estimatedCostMicros: null,
          actualCostMicros: null,
          projectionPending: false,
          result: {
            actualCostMicros: null,
            items: [expect.objectContaining({ domain })],
          },
        });
        const viewerList = await membership.call(
          "viewer",
          "GET",
          endpoint(primary, "/research?capability=competitorIntelligence"),
        );
        expect(viewerList.statusCode).toBe(200);
        expect(viewerList.json().items).toContainEqual(
          expect.objectContaining({
            id: queued.id,
            estimatedCostMicros: null,
            actualCostMicros: null,
          }),
        );
        expect((await costs()).budgets).toEqual(settled.budgets);
      } finally {
        projectResult.mockReset();
      }
    });

    it("shares the AP01 budget and serializes concurrent admissions across projects", async () => {
      const before = await primary.run((tx) =>
        keywordCosts(tx, primary.scope, primary.id, 100, 0),
      );
      const alreadyUsed = before.budgets.find(
        ({ level }) => level === "organization",
      )!.usedMicros;
      await saveBudget(primary, "organization", alreadyUsed + 13_000);
      const terms = keywordResearchInput.parse({
        ...market,
        source: { type: "keywords", keywords: ["familienkalender"] },
        limit: 1,
        idempotencyKey: randomUUID(),
      });
      const ap01 = await primary.run(async (tx) => {
        const quote = await estimateKeywordResearch(
          tx,
          primary.scope,
          primary.id,
          terms,
        );
        return requestKeywordResearch(
          tx,
          primary.scope,
          primary.id,
          terms,
          quote.estimatedCostMicros,
          quote.quoteBinding ?? undefined,
        );
      });
      const request = {
        capability: "serpAnalysis",
        input: {
          ...trackingContext,
          keyword: "konkurrenzvergleich",
          depth: 10,
        },
      } as const;
      const ap02 = await sibling.run(async (tx) => {
        const quote = await estimateCompetitiveResearch(
          tx,
          sibling.scope,
          sibling.id,
          request,
        );
        return requestCompetitiveResearch(
          tx,
          sibling.scope,
          sibling.id,
          request,
          { ...permission(quote), idempotencyKey: randomUUID() },
        );
      });
      const transport = mockVendor((path, body) => {
        if (path.endsWith("keyword_ideas/live")) {
          return vendorReply(
            {
              location_code: 2276,
              language_code: "de",
              items: [{ keyword: "familienkalender" }],
            },
            12_120,
          );
        }
        expect(path).toBe("/v3/serp/google/organic/live/advanced");
        expect(body).toMatchObject({
          location_code: berlin,
          keyword: "konkurrenzvergleich",
        });
        return vendorReply(
          rankPayload("konkurrenzvergleich", berlin, 2, sibling.domain, 10),
          2_000,
        );
      });
      await Promise.all([
        dispatch(primary, ap01.id),
        dispatch(sibling, ap02.id),
      ]);
      expect(transport).toHaveBeenCalledTimes(1);
      const finished = await Promise.all([
        primary.run((tx) =>
          tx.seoKeywordResearch.findUniqueOrThrow({ where: { id: ap01.id } }),
        ),
        sibling.run((tx) =>
          tx.seoKeywordResearch.findUniqueOrThrow({ where: { id: ap02.id } }),
        ),
      ]);
      expect(finished.map(({ status }) => status).sort()).toEqual([
        "failed",
        "succeeded",
      ]);
      const blocked = finished.find(({ status }) => status === "failed")!;
      expect(blocked).toMatchObject({
        errorCode: "SEO_KEYWORD_BUDGET_LIMIT",
        budgetMonth: null,
        actualCostMicros: null,
      });
      const blockedSite =
        blocked.projectId === primary.scope.projectId ? primary : sibling;
      expect(
        await userScoped(blockedSite.scope, (tx) =>
          tx.notification.findFirst({
            where: { kind: "seo_keyword_budget_limit" },
          }),
        ),
      ).toMatchObject({
        kind: "seo_keyword_budget_limit",
        title: expect.any(String),
      });
      const after = await sibling.run((tx) =>
        keywordCosts(tx, sibling.scope, sibling.id, 100, 0),
      );
      const organization = after.budgets.find(
        ({ level }) => level === "organization",
      )!;
      expect(organization.usedMicros - alreadyUsed).toBe(
        finished.find(({ status }) => status === "succeeded")!.actualCostMicros,
      );
      expect(organization.usedMicros).toBeLessThanOrEqual(alreadyUsed + 13_000);
    });
  },
);
