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
  expectNoSecret,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { registeredJobs } from "../../platform/modules/contributions.ts";
import { buildServer } from "../../server.ts";
import { data } from "../../shared.ts";
import { keywordCosts, saveKeywordBudget } from "./keyword-budget.ts";
import {
  keywordAdoptInput,
  keywordEntry,
  keywordListQuery,
  keywordResearchInput,
  type KeywordResearchInput,
} from "./keyword-contract.ts";
import {
  listKeywordProviders,
  saveKeywordProvider,
} from "./keyword-provider-settings.ts";
import {
  adoptKeywordResearch,
  estimateKeywordResearch,
  getKeywordResearch,
  keywordRetentionTask,
  localKeywordResearch,
  requestKeywordResearch,
} from "./keyword-research.ts";
import {
  bulkPatchKeywords,
  getKeyword,
  importKeywords,
  listKeywordClusters,
  listKeywordFavorites,
  listKeywords,
  patchKeyword,
  saveKeyword,
  saveKeywordCluster,
  setKeywordFavorite,
} from "./keyword-store.ts";
import { prepareKeywordVisibility } from "./keyword-visibility.ts";

const google = vi.hoisted(() => ({ properties: new Set<string>() }));
vi.mock("./providers.ts", async (original) => {
  const real = await original<typeof import("./providers.ts")>();
  return {
    ...real,
    requireSeoProvider(id: string) {
      return {
        ...real.requireSeoProvider(id),
        preparePropertyListing: async () => async () =>
          [...google.properties].map((externalId) => ({
            externalId,
            label: "Fixture property",
          })),
        preparePerformance: async () =>
          Object.assign(
            async () => {
              throw new Error(
                "Local keyword research unexpectedly requested live GSC rows",
              );
            },
            { cacheKey: "fixture-google-credential" },
          ),
      };
    },
  };
});

type Site = {
  scope: Scope;
  id: string;
  url: string;
  run: <T>(work: (tx: DbTx) => Promise<T>) => Promise<T>;
};

async function createSite(scope: Scope, label: string): Promise<Site> {
  const { workspaceId, projectId, userId } = scope;
  const id = randomUUID();
  const url = `https://${label}.example.org/guides/`;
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
      data: { id, workspaceId, projectId, name: label, url },
    });
  });
  return { scope, id, url, run };
}

const queue = "seo_keyword_research";
const observedKeyword = "gemeinsamer familienkalender";
const observedCost = 12_120;
const supportedCountry = "DE";
const supportedLanguage = "de";

function terms(seed: string, idempotencyKey: string = randomUUID()) {
  return keywordResearchInput.parse({
    country: supportedCountry,
    language: supportedLanguage,
    source: { type: "keywords", keywords: [seed] },
    limit: 3,
    idempotencyKey,
  });
}

function vendorResponse(costMicros = observedCost) {
  const now = new Date();
  const datedHistory = [10, 10, 10, 20, 20, 20].map((searchVolume, index) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6 + index),
    );
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      search_volume: searchVolume,
    };
  });
  return Response.json({
    status_code: 20000,
    cost: costMicros / 1_000_000,
    tasks: [
      {
        status_code: 20000,
        id: randomUUID(),
        cost: costMicros / 1_000_000,
        result: [
          {
            se_type: "google",
            location_code: 2276,
            language_code: "de",
            items: [
              {
                keyword: observedKeyword,
                keyword_info: {
                  search_volume: 40,
                  cpc: 0,
                  competition: 0.6,
                  monthly_searches: datedHistory,
                },
                keyword_properties: { keyword_difficulty: 9 },
                search_intent_info: { main_intent: "informational" },
              },
            ],
          },
        ],
      },
    ],
  });
}

/** Synthetic HTTP boundary. Even unexpected URLs cannot reach the network. */
function mockProvider(
  answer: () => Response | Promise<Response> = vendorResponse,
) {
  const request = vi.fn<typeof fetch>(async (url) => {
    if (
      url !==
      "https://api.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live"
    )
      throw new Error("Unexpected URL in SEO keyword fixture");
    return answer();
  });
  vi.stubGlobal("fetch", request);
  return request;
}

async function setProvider(
  site: Site,
  enabled: boolean,
  addCredentials = true,
) {
  const credentials = {
    login: "fixture-user.invalid",
    password: `fixture-${randomUUID()}`,
  };
  const saved = await site.run((tx) =>
    saveKeywordProvider(tx, site.scope, site.id, {
      enabled,
      ...(addCredentials ? credentials : {}),
    }),
  );
  expectNoSecret(saved, Object.values(credentials));
  return { credentials, saved };
}

function saveBudget(
  site: Site,
  level: "organization" | "project" | "website",
  limitMicros: number,
) {
  return site.run((tx) =>
    saveKeywordBudget(tx, site.scope, site.id, { level, limitMicros }),
  );
}

function costs(site: Site) {
  return site.run((tx) => keywordCosts(tx, site.scope, site.id, 100, 0));
}

function quote(site: Site, input: KeywordResearchInput) {
  return site.run((tx) =>
    estimateKeywordResearch(tx, site.scope, site.id, input),
  );
}

async function requestResearch(site: Site, input: KeywordResearchInput) {
  const { estimatedCostMicros, quoteBinding } = await quote(site, input);
  return site.run((tx) =>
    requestKeywordResearch(
      tx,
      site.scope,
      site.id,
      input,
      estimatedCostMicros,
      quoteBinding ?? undefined,
    ),
  );
}

function readResearch(site: Site, id: string) {
  return site.run((tx) => getKeywordResearch(tx, site.scope, site.id, id));
}

async function dispatch(
  site: Site,
  researchId: string,
  mode: "live" | "test" = "live",
) {
  const job = await site.run((tx) =>
    tx.entity.findFirstOrThrow({
      where: {
        kind: "jobs",
        data: { path: ["resourceId"], equals: researchId },
      },
    }),
  );
  const definition = registeredJobs().get(queue);
  expect(definition).toBeDefined();
  return definition!.handler({
    scope: { ...site.scope, userId: "worker", role: "owner" },
    jobId: job.id,
    job: data(job),
    executionMode: mode,
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO AP01 keyword intelligence",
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
      api = await buildServer();
      membership = await createAdsProject({
        app: api,
        name: "Synthetic SEO AP01",
        enabled: false,
      });
      independent = await createAdsProject({
        name: "Independent SEO AP01",
        enabled: false,
      });
      const second = await authDb.project.create({
        data: { workspaceId: membership.workspaceId, name: "SEO AP01 sibling" },
      });
      [primary, sibling, foreign] = await Promise.all([
        createSite(membership.owner, "seo-ap01-primary"),
        createSite(
          { ...membership.owner, projectId: second.id },
          "seo-ap01-sibling",
        ),
        createSite(independent.owner, "seo-ap01-independent"),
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

    it("scopes strategic records, landing page mappings, clusters and favorites", async () => {
      const group = await primary.run((tx) =>
        saveKeywordCluster(tx, primary.scope, primary.id, {
          name: "Planning",
        }),
      );
      const child = await primary.run((tx) =>
        saveKeywordCluster(tx, primary.scope, primary.id, {
          name: "Calendars",
          parentId: group.id,
        }),
      );
      await expect(
        primary.run((tx) =>
          saveKeywordCluster(tx, primary.scope, primary.id, {
            id: group.id,
            name: group.name,
            parentId: child.id,
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_CLUSTER_CYCLE" });
      expect(
        await primary.run((tx) =>
          listKeywordClusters(tx, primary.scope, primary.id),
        ),
      ).toEqual({
        items: [child, group],
      });

      const entry = keywordEntry.parse({
        keyword: "Familien  planen",
        country: supportedCountry,
        language: supportedLanguage,
        market: "DACH",
        stage: "tracked",
        clusterId: child.id,
        landingPages: [
          { url: primary.url + "calendar", role: "primary" },
          { url: primary.url + "weekly", role: "secondary" },
        ],
        intent: "informational",
        businessRelevance: 4,
        priority: 5,
        targetPosition: 10,
        tags: ["evergreen", "evergreen"],
      });
      await expect(
        primary.run((tx) =>
          saveKeyword(tx, membership.viewer, primary.id, entry),
        ),
      ).rejects.toMatchObject({ status: 403 });
      const keyword = await primary.run((tx) =>
        saveKeyword(tx, primary.scope, primary.id, entry),
      );
      expect(keyword).toMatchObject({
        market: "DACH",
        stage: "tracked",
        clusterId: child.id,
        landingPages: entry.landingPages,
        tags: ["evergreen"],
        latestMeasurement: null,
      });
      const duplicate = { ...entry, keyword: "familien planen" };
      await expect(
        primary.run((tx) =>
          saveKeyword(tx, primary.scope, primary.id, duplicate),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_ALREADY_EXISTS" });
      expect(
        await primary.run((tx) =>
          importKeywords(tx, primary.scope, primary.id, [duplicate]),
        ),
      ).toMatchObject({ items: [{ id: keyword.id }] });

      await expect(
        primary.run((tx) =>
          patchKeyword(tx, primary.scope, primary.id, keyword.id, {
            landingPages: [{ url: sibling.url, role: "primary" }],
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_LANDING_PAGES_INVALID" });
      await primary.run((tx) =>
        setKeywordFavorite(tx, primary.scope, primary.id, keyword.id, true),
      );
      expect(
        await primary.run((tx) =>
          listKeywordFavorites(tx, membership.viewer, primary.id),
        ),
      ).toEqual({ ids: [] });
      const filtered = keywordListQuery.parse({
        stage: "tracked",
        clusterId: child.id,
        favorite: true,
        query: "FAMILIEN",
      });
      expect(
        await primary.run((tx) =>
          listKeywords(tx, primary.scope, primary.id, filtered),
        ),
      ).toMatchObject({ items: [{ id: keyword.id }], total: 1 });
      await primary.run((tx) =>
        bulkPatchKeywords(tx, primary.scope, primary.id, {
          ids: [keyword.id, keyword.id],
          patch: { status: "archived" },
        }),
      );
      expect(
        await primary.run((tx) =>
          listKeywords(tx, primary.scope, primary.id, filtered),
        ),
      ).toEqual({ items: [], total: 0 });
      expect(
        await primary.run((tx) =>
          getKeyword(tx, primary.scope, primary.id, keyword.id),
        ),
      ).toMatchObject({ status: "archived", measurements: [] });

      for (const other of [sibling, foreign]) {
        await expect(
          other.run((tx) => getKeyword(tx, other.scope, other.id, keyword.id)),
        ).rejects.toMatchObject({ code: "SEO_KEYWORD_NOT_FOUND" });
        await expect(
          other.run((tx) =>
            listKeywords(
              tx,
              other.scope,
              primary.id,
              keywordListQuery.parse({}),
            ),
          ),
        ).rejects.toMatchObject({ code: "SEO_WEBSITE_NOT_FOUND" });
        expect(
          await other.run((tx) =>
            tx.seoKeyword.findMany({ where: { id: keyword.id } }),
          ),
        ).toEqual([]);
      }
    });

    it("keeps a BYO connection off by default and isolates grants and credentials", async () => {
      const transport = mockProvider();
      const list = (site: Site) =>
        site.run((tx) => listKeywordProviders(tx, site.scope, site.id));
      for (const site of [primary, sibling, foreign]) {
        expect((await list(site)).items).toContainEqual(
          expect.objectContaining({
            id: "dataforseo",
            enabled: false,
            connected: false,
          }),
        );
      }
      await expect(
        quote(primary, terms("Private research")),
      ).rejects.toMatchObject({
        code: "SEO_KEYWORD_PROVIDER_DISABLED",
      });
      const { credentials, saved } = await setProvider(primary, false);
      expect(saved).toEqual({
        id: "dataforseo",
        enabled: false,
        connected: true,
      });
      expectNoSecret(await list(primary), Object.values(credentials));
      expect(await setProvider(primary, true, false)).toMatchObject({
        saved: { id: "dataforseo", enabled: true, connected: true },
      });
      expect(
        (await quote(primary, terms("Private research"))).estimatedCostMicros,
      ).toBe(12_360);
      await expect(
        quote(sibling, terms("Private research")),
      ).rejects.toMatchObject({
        code: "SEO_KEYWORD_PROVIDER_DISABLED",
      });
      const stored = await authDb.connection.findFirstOrThrow({
        where: {
          projectId: primary.scope.projectId,
          provider: "seo.account.dataforseo",
        },
        include: { secrets: true },
      });
      expect(stored.scope).toBe("project");
      expect(stored.secrets).toHaveLength(1);
      expectNoSecret(stored, Object.values(credentials));
      expect(transport).not.toHaveBeenCalled();
    });

    it("dispatches a deduplicated paid job, adopts measurements, and reapplies retention", async () => {
      const transport = mockProvider();
      await setProvider(primary, true);
      await saveBudget(primary, "organization", 100_000);
      await saveBudget(primary, "project", 100_000);
      const input = terms("Familien Planer");
      await expect(
        primary.run((tx) =>
          requestKeywordResearch(tx, primary.scope, primary.id, input),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_ESTIMATE_CHANGED" });
      const [first, duplicate] = await Promise.all([
        requestResearch(primary, input),
        requestResearch(primary, terms("familien planer")),
      ]);
      expect(first).toMatchObject({ status: "queued" });
      expect(duplicate).toEqual(first);
      expect(
        await primary.run((tx) => tx.outbox.count({ where: { topic: queue } })),
      ).toBe(1);
      await expect(
        requestResearch(
          primary,
          terms("different keyword", input.idempotencyKey),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_IDEMPOTENCY_CONFLICT" });
      await expect(readResearch(sibling, first.id)).rejects.toMatchObject({
        code: "SEO_KEYWORD_RESEARCH_NOT_FOUND",
      });

      await expect(dispatch(primary, first.id)).resolves.toMatchObject({
        status: "succeeded",
      });
      expect(await requestResearch(primary, input)).toMatchObject({
        id: first.id,
        status: "succeeded",
      });
      const cachedAlias = terms("familien planer");
      expect(await requestResearch(primary, cachedAlias)).toEqual({
        id: first.id,
        status: "succeeded",
      });
      await primary.run((tx) =>
        tx.seoKeywordResearch.update({
          where: { id: first.id },
          data: { observedAt: new Date(Date.now() - 25 * 3_600_000) },
        }),
      );
      expect(await requestResearch(primary, cachedAlias)).toEqual({
        id: first.id,
        status: "succeeded",
      });
      await expect(
        requestResearch(
          primary,
          terms("different keyword", cachedAlias.idempotencyKey),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_IDEMPOTENCY_CONFLICT" });
      expect(transport).toHaveBeenCalledTimes(1);
      expect(
        await primary.run((tx) => tx.outbox.count({ where: { topic: queue } })),
      ).toBe(1);

      const result = await readResearch(primary, first.id);
      expect(result).toMatchObject({
        adoptable: true,
        status: "succeeded",
        provider: "dataforseo",
        country: "DE",
        language: "de",
        estimatedCostMicros: 12_360,
        actualCostMicros: observedCost,
        items: [
          {
            keyword: observedKeyword,
            cpcUsd: 0,
            adsCompetition: 0.6,
            organicDifficulty: 9,
          },
        ],
      });
      const select = keywordAdoptInput.parse({
        keywords: [observedKeyword],
        stage: "selected",
      });
      const adopt = () =>
        primary.run((tx) =>
          adoptKeywordResearch(tx, primary.scope, primary.id, first.id, select),
        );
      const saved = (await adopt()).items[0]!;
      expect((await adopt()).items[0]?.id).toBe(saved.id);
      const item = await primary.run((tx) =>
        getKeyword(tx, primary.scope, primary.id, saved.id),
      );
      expect(item).toMatchObject({
        stage: "selected",
        opportunity: {
          version: "seo-opportunity-v1",
          trend: { change: 1, direction: "growing" },
        },
        measurements: [
          {
            keyword: observedKeyword,
            provider: "dataforseo",
            capability: "keywordResearch",
            searchVolume: 40,
          },
        ],
      });
      expect(item.measurements[0].monthlySearchVolumes).toHaveLength(6);
      expect((await costs(primary)).budgets).toContainEqual(
        expect.objectContaining({
          level: "organization",
          usedMicros: observedCost,
          reservedMicros: 0,
          settledMicros: observedCost,
        }),
      );

      // Research candidates expire after 30 days. Adopted observations have their own retention.
      const expiredCandidate = new Date(Date.now() - 31 * 86_400_000);
      await primary.run((tx) =>
        tx.seoKeywordResearch.update({
          where: { id: first.id },
          data: { finishedAt: expiredCandidate, observedAt: expiredCandidate },
        }),
      );
      const oldObservationId = randomUUID();
      await primary.run((tx) =>
        tx.seoKeywordMeasurement.create({
          data: {
            id: oldObservationId,
            workspaceId: primary.scope.workspaceId,
            projectId: primary.scope.projectId,
            websiteId: primary.id,
            keywordId: saved.id,
            researchId: randomUUID(),
            provider: "dataforseo",
            capability: "keywordMetrics",
            observedAt: new Date(Date.now() - 401 * 86_400_000),
            data: result.items[0],
          },
        }),
      );
      await keywordRetentionTask.run(primary.scope);
      expect(await readResearch(primary, first.id)).toMatchObject({
        items: [],
        adoptable: false,
        actualCostMicros: observedCost,
      });
      expect(
        await primary.run((tx) =>
          tx.seoKeywordResearch.findUnique({
            where: { id: first.id },
            select: { input: true, result: true },
          }),
        ),
      ).toEqual({ input: {}, result: [] });
      expect(
        await primary.run((tx) =>
          tx.seoKeywordMeasurement.count({
            where: { id: oldObservationId },
          }),
        ),
      ).toBe(0);
      await expect(adopt()).rejects.toMatchObject({
        code: "SEO_KEYWORD_RESEARCH_SELECTION_INVALID",
      });
      expect(
        await primary.run((tx) =>
          getKeyword(tx, primary.scope, primary.id, saved.id),
        ),
      ).toMatchObject({
        latestMeasurement: { keyword: observedKeyword },
        measurements: [{ keyword: observedKeyword }],
      });
    });

    it("enforces the shared organization cap across simultaneous projects", async () => {
      const transport = mockProvider();
      await setProvider(primary, true);
      await setProvider(sibling, true);
      const inputA = terms("project A seed");
      const inputB = terms("project B seed");
      const existing = (await costs(primary)).budgets.find(
        ({ level }) => level === "organization",
      )!;
      const { estimatedCostMicros } = await quote(primary, inputA);
      const cap = existing.usedMicros + estimatedCostMicros;
      await saveBudget(primary, "organization", cap);
      await saveBudget(primary, "project", 100_000);
      await saveBudget(sibling, "project", 100_000);
      const [a, b] = await Promise.all([
        requestResearch(primary, inputA),
        requestResearch(sibling, inputB),
      ]);
      await Promise.all([dispatch(primary, a.id), dispatch(sibling, b.id)]);
      const results = await Promise.all([
        readResearch(primary, a.id),
        readResearch(sibling, b.id),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([
        "failed",
        "succeeded",
      ]);
      expect(results.find(({ status }) => status === "failed")?.errorCode).toBe(
        "SEO_KEYWORD_BUDGET_LIMIT",
      );
      expect(transport).toHaveBeenCalledTimes(1);
      const after = (await costs(sibling)).budgets.find(
        ({ level }) => level === "organization",
      )!;
      expect(after).toMatchObject({
        limitMicros: cap,
        usedMicros: existing.usedMicros + observedCost,
        reservedMicros: 0,
      });
      expect(after.usedMicros).toBeLessThanOrEqual(cap);
    });

    it("holds ambiguous spend and prevents retransmission across queued duplicate requests", async () => {
      const transport = mockProvider(async () => {
        throw new Error("synthetic transport loss");
      });
      await setProvider(foreign, true);
      const input = terms("Ambiguous seed");
      const { estimatedCostMicros } = await quote(foreign, input);
      await saveBudget(foreign, "organization", estimatedCostMicros);
      await saveBudget(foreign, "project", 100_000);
      const run = await requestResearch(foreign, input);
      await dispatch(foreign, run.id);
      expect(await readResearch(foreign, run.id)).toMatchObject({
        status: "uncertain",
        errorCode: "SEO_PROVIDER_REQUEST_UNCERTAIN",
        actualCostMicros: null,
        items: [],
      });
      await dispatch(foreign, run.id);
      expect(await requestResearch(foreign, terms("ambiguous seed"))).toEqual({
        id: run.id,
        status: "uncertain",
      });
      const blocked = await requestResearch(foreign, terms("new seed"));
      await dispatch(foreign, blocked.id);
      expect(await readResearch(foreign, blocked.id)).toMatchObject({
        status: "failed",
        errorCode: "SEO_KEYWORD_BUDGET_LIMIT",
        actualCostMicros: null,
      });
      expect(transport).toHaveBeenCalledTimes(1);
      expect((await costs(foreign)).budgets).toContainEqual(
        expect.objectContaining({
          level: "organization",
          usedMicros: estimatedCostMicros,
          reservedMicros: estimatedCostMicros,
          settledMicros: 0,
        }),
      );
    });
    it("serves authorized Search Console suggestions within retention without creating paid runs", async () => {
      const transport = mockProvider();
      const site = await createSite(membership.owner, "seo-ap01-local-source");
      const provider = "google-search-console";
      const propertyId = "sc-domain:" + new URL(site.url).hostname;
      const bindingId = randomUUID();
      const isoDaysAgo = (days: number) =>
        new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
      const searchedPeriod = {
        startDate: isoDaysAgo(31),
        endDate: isoDaysAgo(3),
      };
      google.properties.add(propertyId);
      const identity = {
        workspaceId: site.scope.workspaceId,
        projectId: site.scope.projectId,
        websiteId: site.id,
      };
      await site.run(async (tx) => {
        await tx.seoWebsiteProperty.create({
          data: {
            ...identity,
            provider,
            propertyId,
            bindingId,
            connectionId: randomUUID(),
          },
        });
        await tx.seoSnapshot.create({
          data: {
            ...identity,
            provider,
            bindingId,
            kind: "query",
            key: `${searchedPeriod.startDate}:${searchedPeriod.endDate}`,
            fetchedAt: new Date(Date.now() - 3 * 86_400_000),
            value: [
              {
                keys: ["private fixture query"],
                clicks: 4,
                impressions: 9,
                position: 11,
              },
            ],
          },
        });
      });
      const input = keywordResearchInput.parse({
        country: supportedCountry,
        language: supportedLanguage,
        source: { type: "searchConsole" },
      });
      const local = () => localKeywordResearch(site.scope, site.id, input);
      expect(await local()).toMatchObject({
        provider,
        items: [],
        adoptable: false,
      });
      await site.run((tx) =>
        tx.seoWebsiteIntelligence.create({
          data: {
            ...identity,
            settings: { keywordRetentionDays: 7 },
            updatedBy: site.scope.userId,
          },
        }),
      );
      expect(await local()).toMatchObject({
        provider,
        searchedPeriod,
        adoptable: false,
        items: [
          {
            keyword: "private fixture query",
            searchVolume: null,
            searchConsole: { clicks: 4, impressions: 9, averagePosition: 11 },
          },
        ],
      });
      const strategy = await site.run((tx) =>
        saveKeyword(
          tx,
          site.scope,
          site.id,
          keywordEntry.parse({
            keyword: "Private fixture query",
            country: "DE",
            language: "de",
            intent: "informational",
            businessRelevance: 4,
            priority: 5,
          }),
        ),
      );
      const detail = async () => {
        const proof = await prepareKeywordVisibility(site.scope, site.id);
        return site.run((tx) =>
          getKeyword(tx, site.scope, site.id, strategy.id, proof),
        );
      };
      const opportunities = async () => {
        const proof = await prepareKeywordVisibility(site.scope, site.id);
        return site.run((tx) =>
          listKeywords(
            tx,
            site.scope,
            site.id,
            keywordListQuery.parse({ sort: "opportunity", direction: "desc" }),
            proof,
          ),
        );
      };
      expect(await detail()).toMatchObject({
        searchConsole: {
          ...searchedPeriod,
          averagePosition: 11,
          marketCoverage: "sitewide",
        },
        opportunity: { complete: false, quickWin: true },
      });
      expect((await opportunities()).items).toMatchObject([
        { id: strategy.id, opportunity: { quickWin: true } },
      ]);
      google.properties.delete(propertyId);
      expect(await detail()).toMatchObject({
        searchConsole: null,
        opportunity: { quickWin: false },
      });
      expect((await opportunities()).items).toMatchObject([
        {
          id: strategy.id,
          searchConsole: null,
          opportunity: { quickWin: false },
        },
      ]);
      expect(
        await site.run((tx) =>
          tx.seoSnapshot.count({
            where: { ...identity, provider, bindingId, kind: "query" },
          }),
        ),
      ).toBe(1);
      google.properties.add(propertyId);
      await site.run((tx) =>
        tx.seoWebsiteIntelligence.update({
          where: { workspaceId_projectId_websiteId: identity },
          data: { settings: { keywordRetentionDays: 2 } },
        }),
      );
      expect(await local()).toMatchObject({ items: [], adoptable: false });
      expect(await detail()).toMatchObject({
        searchConsole: null,
        opportunity: { quickWin: false },
      });
      expect(
        await site.run((tx) =>
          tx.seoKeywordResearch.count({ where: { websiteId: site.id } }),
        ),
      ).toBe(0);
      expect(transport).not.toHaveBeenCalled();
    });

    it("uses the native authenticated routes and requires the bound estimate before queuing", async () => {
      const transport = mockProvider();
      const site = await createSite(membership.owner, "seo-ap01-rest");
      await setProvider(site, true);
      const base = `/seo/websites/${site.id}/keyword-intelligence`;
      const entry = { keyword: "HTTP Fixture", country: "DE", language: "de" };
      const rejected = await membership.call(
        "viewer",
        "POST",
        base + "/keywords",
        entry,
      );
      expect(rejected.statusCode).toBe(403);
      const created = await membership.call(
        "owner",
        "POST",
        base + "/keywords",
        entry,
      );
      expect(created.statusCode).toBe(200);
      const createdId = created.json<{ id: string }>().id;
      const viewer = await membership.call(
        "viewer",
        "GET",
        base + "/keywords/" + createdId,
      );
      expect(viewer.statusCode).toBe(200);
      expect(viewer.json()).toMatchObject({
        id: createdId,
        keyword: entry.keyword,
      });
      const crossSite = await membership.call(
        "owner",
        "GET",
        `/seo/websites/${foreign.id}/keyword-intelligence/keywords/${createdId}`,
      );
      expect(crossSite.statusCode).toBe(404);

      const input = terms("synthetic native keyword");
      const missing = await membership.call(
        "owner",
        "POST",
        base + "/research",
        input,
      );
      expect(missing.statusCode).toBe(400);
      const estimate = await membership.call(
        "owner",
        "POST",
        base + "/research/estimate",
        input,
      );
      expect(estimate.statusCode).toBe(200);
      const { estimatedCostMicros, quoteBinding } = estimate.json<{
        estimatedCostMicros: number;
        quoteBinding: string;
      }>();
      const changed = await membership.call(
        "owner",
        "POST",
        base + "/research",
        {
          ...input,
          approvedEstimateMicros: estimatedCostMicros,
          quoteBinding: "0".repeat(64),
        },
      );
      expect(changed.statusCode).toBe(409);
      const queued = await membership.call(
        "owner",
        "POST",
        base + "/research",
        {
          ...input,
          approvedEstimateMicros: estimatedCostMicros,
          quoteBinding,
        },
      );
      expect(queued.statusCode).toBe(200);
      expect(queued.json()).toMatchObject({ status: "queued" });
      const runId = queued.json<{ id: string }>().id;
      await dispatch(site, runId, "test");
      const settled = await membership.call(
        "owner",
        "GET",
        base + "/research/" + runId,
      );
      expect(settled.statusCode).toBe(200);
      expect(settled.json()).toMatchObject({
        status: "failed",
        errorCode: "SEO_KEYWORD_TEST_MODE",
      });
      const expiredRun = await requestResearch(
        site,
        terms("age-limited native request"),
      );
      await site.run((tx) =>
        tx.seoKeywordResearch.update({
          where: { id: expiredRun.id },
          data: { createdAt: new Date(Date.now() - 31 * 60_000) },
        }),
      );
      await keywordRetentionTask.run(site.scope);
      expect(await readResearch(site, expiredRun.id)).toMatchObject({
        status: "failed",
        errorCode: "SEO_KEYWORD_QUOTE_EXPIRED",
        actualCostMicros: null,
      });
      expect(
        await site.run((tx) =>
          tx.seoKeywordResearch.findUnique({
            where: { id: expiredRun.id },
            select: { budgetMonth: true },
          }),
        ),
      ).toEqual({ budgetMonth: null });
      expect(transport).not.toHaveBeenCalled();
    });
    it("opens and adopts retained history without contacting the provider", async () => {
      const transport = mockProvider();
      const site = await createSite(
        membership.owner,
        "seo-ap01-research-history",
      );
      const base = `/seo/websites/${site.id}/keyword-intelligence`;
      const now = new Date();
      const expiredAt = new Date(+now - 45 * 86_400_000);
      const ids = {
        retained: randomUUID(),
        expired: randomUUID(),
        failed: randomUUID(),
        competitive: randomUUID(),
        advanced: randomUUID(),
      };
      const result = [{ keyword: "retained test keyword", searchVolume: 42 }];
      const values = {
        workspaceId: site.scope.workspaceId,
        projectId: site.scope.projectId,
        websiteId: site.id,
        actorId: site.scope.userId,
        provider: "dataforseo",
        pricingVersion: "synthetic",
        estimatedCostMicros: observedCost,
        capability: "keywordResearch",
        status: "succeeded",
        input: {
          country: "DE",
          language: "de",
          source: { type: "keywords", keywords: ["explicit test seed"] },
        },
        observedAt: now,
        result,
      };
      await site.run((tx) =>
        tx.seoKeywordResearch.createMany({
          data: [
            {
              ...values,
              id: ids.retained,
              idempotencyKey: randomUUID(),
              requestHash: ids.retained,
              createdAt: now,
            },
            {
              ...values,
              id: ids.expired,
              requestHash: ids.expired,
              createdAt: expiredAt,
              observedAt: expiredAt,
            },
            {
              ...values,
              id: ids.failed,
              requestHash: ids.failed,
              status: "failed",
              errorCode: "SEO_KEYWORD_BUDGET_REQUIRED",
              createdAt: new Date(+now + 1),
            },
            {
              ...values,
              id: ids.competitive,
              requestHash: ids.competitive,
              capability: "serpAnalysis",
            },
            {
              ...values,
              id: ids.advanced,
              requestHash: ids.advanced,
              capability: "aiSearchVisibility",
            },
          ],
        }),
      );

      const history = base + "/research";
      const list = await membership.call("owner", "GET", history + "?limit=2");
      expect(list.statusCode).toBe(200);
      expect(list.json()).toMatchObject({
        total: 3,
        items: [
          {
            id: ids.failed,
            status: "failed",
            resultCount: 0,
            hasRetainedResults: false,
          },
          {
            id: ids.retained,
            sourceLabel: "explicit test seed",
            country: "DE",
            language: "de",
            resultCount: 1,
            hasRetainedResults: true,
          },
        ],
      });
      expect(list.body).not.toContain("retained test keyword");
      const next = await membership.call("owner", "GET", history + "?offset=2");
      expect(next.json()).toMatchObject({
        total: 3,
        items: [{ id: ids.expired, resultCount: 0, hasRetainedResults: false }],
      });
      expect(
        (await membership.call("owner", "GET", history + "?limit=31"))
          .statusCode,
      ).toBe(400);
      expect((await membership.call("viewer", "GET", history)).statusCode).toBe(
        403,
      );
      expect(
        (
          await membership.call(
            "owner",
            "GET",
            `/seo/websites/${foreign.id}/keyword-intelligence/research`,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await membership.call(
            "owner",
            "GET",
            `/seo/websites/${primary.id}/keyword-intelligence/research/${ids.retained}`,
          )
        ).statusCode,
      ).toBe(404);

      const detail = await membership.call(
        "owner",
        "GET",
        history + "/" + ids.retained,
      );
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({ adoptable: true, items: result });
      const adopted = await membership.call(
        "owner",
        "POST",
        history + "/" + ids.retained + "/adopt",
        {
          keywords: [result[0].keyword],
          stage: "selected",
        },
      );
      expect(adopted.statusCode).toBe(200);
      const selected = await membership.call(
        "owner",
        "GET",
        base + "/keywords?stage=selected",
      );
      expect(selected.json()).toMatchObject({
        items: [{ keyword: result[0].keyword }],
      });
      expect(transport).not.toHaveBeenCalled();
    });
    it("accounts for a confirmed provider price drift and stops subsequent paid requests", async () => {
      let actualCostMicros: number;
      const transport = mockProvider(() => vendorResponse(actualCostMicros));
      const site = await createSite(independent.owner, "seo-ap01-price-drift");
      await setProvider(site, true);
      const input = terms("synthetic price drift");
      const { estimatedCostMicros, quoteBinding } = await quote(site, input);
      actualCostMicros = estimatedCostMicros + 500;
      const prior = (await costs(site)).budgets.find(
        ({ level }) => level === "organization",
      )!;
      const cap = prior.usedMicros + estimatedCostMicros;
      await saveBudget(site, "organization", cap);
      await saveBudget(site, "project", 100_000);
      const run = await requestResearch(site, input);
      await dispatch(site, run.id);
      expect(await readResearch(site, run.id)).toMatchObject({
        status: "succeeded",
        errorCode: "SEO_KEYWORD_PRICE_DRIFT",
        estimatedCostMicros,
        actualCostMicros,
      });
      const budget = (await costs(site)).budgets.find(
        ({ level }) => level === "organization",
      )!;
      expect(budget).toMatchObject({
        limitMicros: cap,
        usedMicros: prior.usedMicros + actualCostMicros,
        reservedMicros: prior.reservedMicros,
        settledMicros: prior.settledMicros + actualCostMicros,
      });
      await expect(quote(site, input)).rejects.toMatchObject({
        code: "SEO_KEYWORD_PRICE_DRIFT",
      });
      await expect(
        site.run((tx) =>
          requestKeywordResearch(
            tx,
            site.scope,
            site.id,
            terms("synthetic price drift"),
            estimatedCostMicros,
            quoteBinding ?? undefined,
          ),
        ),
      ).rejects.toMatchObject({ code: "SEO_KEYWORD_PRICE_DRIFT" });
      expect(transport).toHaveBeenCalledTimes(1);
    });
  },
);
