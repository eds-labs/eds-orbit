import { test, expect, type Page } from "./fixtures";
import { seoKeywordTable } from "../../../packages/studio/src/table-references";
import type { StudioTablePreferenceResource } from "../src/platform/studio/table-api";

const projectId = "seo-browser-project";
const workspaceId = "seo-browser-organization";
const project = `/p/${projectId}`;
const settings = `/manage/p/${projectId}/integrations/seo/search-console`;
const seo = `/api/projects/${projectId}/seo`;
const provider = "google-search-console";
const keywordApi = `${seo}/websites/other/keyword-intelligence`;
const rowId = "synthetic-keyword";
const researchId = "synthetic-research";
const failedResearchId = "synthetic-failed-research";
const historySecondaryWebsite = "history-secondary";
const quoteBinding = "a".repeat(64);

async function fixture(
  page: Page,
  access: "owner" | "viewer" | "none",
  enabled = true,
  addOns: ("cms" | "work")[] = [],
  studioTables = false,
  withResearchHistory = false,
) {
  const providerBase = `${seo}/providers/${provider}`;
  const websiteName = "Rechercheportal für unabhängige Familienorganisation";
  const propertyId = "sc-domain:search-console-fixture.example.test";
  const connectionId = "synthetic-connection";
  const connection = {
    id: connectionId,
    label: "Google Search Console",
    unavailable: false,
  };
  const property = { id: propertyId, label: propertyId };
  const websites = [
    {
      id: "other",
      name: "Bereits verknüpfte Projekt-Website",
      url: "https://website.example.test/",
      properties: [
        {
          provider,
          connectionId,
          propertyId: "sc-domain:website.example.test",
        },
      ],
    },
  ];
  if (withResearchHistory) {
    websites.push({
      id: historySecondaryWebsite,
      name: "Weitere Website",
      url: "https://secondary.example.test/",
      properties: [],
    });
  }
  const requests: { method: string; path: string; data?: unknown }[] = [];
  const role = access === "owner" ? "owner" : "viewer";
  const capabilities = [
    "project.overview",
    "project.integrations",
    "project.modules",
  ];
  const measurement = {
    provider: "dataforseo",
    observedAt: "2026-12-10T12:00:00Z",
    sourceUpdatedAt: "2026-12-08",
    searchVolume: 440,
    cpcUsd: 1.12,
    adsCompetition: 0.39,
    organicDifficulty: 27,
    intent: "informational",
    monthlySearchVolumes: [
      { month: "2026-10", searchVolume: 0 },
      { month: "2026-11", searchVolume: 500 },
    ],
  };
  let keyword = {
    id: rowId,
    keyword: "Unabhängige Familienkalender für gemeinsame Entscheidungen",
    country: "DE",
    language: "de",
    stage: "selected",
    status: "active",
    priority: 2,
    clusterId: null,
    tags: [],
    intent: "informational",
    market: null,
    landingPages: [],
    latestMeasurement: measurement,
    opportunity: {
      score: 60,
      complete: false,
      version: "seo-opportunity-v1",
      factors: [{ factor: "searchVolume", value: 0.52, weight: 20 }],
      trend: {
        change: 0.12,
        direction: "growing",
        yearOverYear: null,
        peakMonths: ["2026-11"],
      },
    },
    searchConsole: {
      clicks: 17,
      impressions: 120,
      averagePosition: 4.5,
      observedAt: "2026-12-10T12:00:00Z",
      startDate: "2026-11-12",
      endDate: "2026-12-09",
      marketCoverage: "sitewide",
    },
    createdAt: "2026-12-10T12:00:00Z",
    updatedAt: "2026-12-10T12:00:00Z",
  };
  let favorite = false;
  let connected = access !== "owner";
  const oauth = "https://accounts.google.com/o/oauth2/v2/auth?fixture=seo";
  await page.addInitScript(() => {
    localStorage.setItem("orbit.locale", "de");
  });
  await page.route(oauth, async (route) => {
    connected = true;
    await route.fulfill({
      status: 302,
      headers: {
        Location: new URL(`${settings}?connection=connected`, page.url()).href,
      },
    });
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === "/api/setup")
      return route.fulfill({ json: { configured: true } });
    if (path === "/api/me")
      return route.fulfill({
        json: {
          user: {
            id: "synthetic-user",
            name: "SEO QA",
            email: "browser@example.test",
          },
          projects: [
            {
              id: projectId,
              workspaceId,
              name: "SEO Fixture",
              language: "de",
              timezone: "Europe/Berlin",
              mode: "observe",
              paused: false,
              generation: 0,
              role,
            },
          ],
          workspaces: [{ id: workspaceId, name: "SEO Fixture", role }],
          connections: true,
        },
      });
    if (path === `/api/projects/${projectId}/modules`)
      return route.fulfill({
        json: {
          enabled: true,
          modules: [
            { id: "marketing", enabled: false, access: "none" },
            { id: "knowledge", enabled: false, access: "none" },
            { id: "seo", enabled, access },
            ...addOns.map((id) => ({ id, enabled: true, access })),
          ],
          features: studioTables ? { studioTables: true } : {},
        },
      });
    if (path === "/api/management/capabilities")
      return route.fulfill({
        json: {
          flags: {
            connections: true,
            aiCatalog: false,
            aiDefaults: false,
            aiOrgBudget: false,
          },
          system: [],
          account: [],
          organizations: [],
          projects: [
            {
              id: projectId,
              workspaceId,
              name: "SEO Fixture",
              role,
              capabilities,
            },
          ],
        },
      });
    if (!path.startsWith(seo))
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND" } },
      });
    requests.push({
      method,
      path,
      ...(request.postData() ? { data: request.postDataJSON() } : {}),
    });
    if (path === seo)
      return route.fulfill({
        json: {
          canManage: access === "owner",
          providers: [
            {
              id: provider,
              label: "Google Search Console",
              canConnect: true,
              appReady: access === "owner",
              connections: connected && access === "owner" ? [connection] : [],
            },
          ],
          websites,
        },
      });
    if (path === `${seo}/strategy/dashboard`)
      return route.fulfill({
        json: {
          widgets: [
            {
              id: "organic-performance",
              status: "limited",
              value: 117,
              unit: "clicks",
              source: "Google Search Console",
              asOf: "2026-12-16",
              items: [{ label: "Impressions", value: 4815 }],
              coverage: { importedDays: 27, expectedDays: 28 },
            },
          ],
        },
      });
    if (path === `${providerBase}/connect` && method === "POST")
      return route.fulfill({ json: { authorizeUrl: oauth } });
    if (path === `${providerBase}/connections/${connectionId}/properties`)
      return route.fulfill({ json: { properties: [property] } });
    if (path === `${seo}/websites` && method === "POST") {
      const website = {
        id: "second",
        ...(request.postDataJSON() as { name: string; url: string }),
        properties: [],
      };
      websites.push(website);
      return route.fulfill({ status: 201, json: website });
    }
    if (
      path === `${seo}/websites/second/properties/${provider}` &&
      method === "PUT"
    ) {
      const website = websites.find((item) => item.id === "second")!;
      website.properties = [{ provider, ...request.postDataJSON() }];
      return route.fulfill({ json: website });
    }
    if (path === `${keywordApi}/keywords` && method === "PATCH") {
      keyword = { ...keyword, ...request.postDataJSON().patch };
      return route.fulfill({ json: { items: [keyword] } });
    }
    if (path === `${keywordApi}/import` && method === "POST")
      return route.fulfill({ json: { items: [keyword] } });
    if (path === `${keywordApi}/costs/budget` && method === "PUT")
      return route.fulfill({ json: request.postDataJSON() });
    if (path === `${keywordApi}/keywords` || path === `${keywordApi}/trends`) {
      const match =
        !url.searchParams.get("query") ||
        keyword.keyword
          .toLowerCase()
          .includes(url.searchParams.get("query")!.toLowerCase());
      const items =
        match && (!url.searchParams.has("favorite") || favorite)
          ? [keyword]
          : [];
      return route.fulfill({ json: { items, total: items.length } });
    }
    if (path === `${keywordApi}/keywords/${rowId}`) {
      if (method === "PATCH")
        keyword = { ...keyword, ...request.postDataJSON() };
      return route.fulfill({
        json: { ...keyword, measurements: [measurement] },
      });
    }
    if (path === `${keywordApi}/clusters`)
      return route.fulfill({
        json: {
          items: [
            { id: "synthetic-cluster", name: "Alltagsplanung", parentId: null },
          ],
        },
      });
    if (path === `${keywordApi}/favorites`)
      return route.fulfill({ json: { ids: favorite ? [rowId] : [] } });
    if (path === `${keywordApi}/favorites/${rowId}` && method === "PUT") {
      favorite = request.postDataJSON().favorite;
      return route.fulfill({ json: { id: rowId, favorite } });
    }
    if (path === `${keywordApi}/providers`)
      return route.fulfill({
        json: {
          items: [
            {
              id: provider,
              connected: true,
              enabled: true,
              capabilities: ["searchPerformance"],
            },
            {
              id: "dataforseo",
              connected: true,
              enabled: true,
              capabilities: [
                "keywordResearch",
                "keywordMetrics",
                "keywordTrends",
              ],
              markets: [
                { country: "DE", languages: ["de"] },
                { country: "GB", languages: ["en"] },
              ],
            },
          ],
        },
      });
    if (path === `${keywordApi}/costs`)
      return route.fulfill({
        json: {
          month: "2026-12",
          budgets: [
            {
              level: "project",
              limitMicros: 10_000_000,
              usedMicros: 6_000,
              reservedMicros: 6_000,
              settledMicros: 0,
              thresholdReached: false,
            },
          ],
          summary: [
            {
              provider: "dataforseo",
              capability: "keywordResearch",
              requests: 1,
              reservedMicros: 6_000,
              settledMicros: 0,
            },
          ],
          items: [
            {
              id: researchId,
              provider: "dataforseo",
              capability: "keywordResearch",
              status: "uncertain",
              estimatedCostMicros: 6_000,
              actualCostMicros: null,
              budgetMonth: "2026-12",
              createdAt: "2026-12-10T12:00:00Z",
            },
          ],
          total: 1,
        },
      });
    if (path === `${keywordApi}/research` && method === "GET") {
      const completed = {
        id: researchId,
        provider: "dataforseo",
        capability: "keywordResearch",
        country: "DE",
        language: "de",
        createdAt: "2026-12-10T11:59:57Z",
        observedAt: measurement.observedAt,
        status: "succeeded",
        errorCode: null,
        hasRetainedResults: true,
        resultCount: 1,
        sourceLabel: "Familienkalender im Alltag",
      };
      return route.fulfill({
        json: withResearchHistory
          ? {
              items: [
                completed,
                {
                  ...completed,
                  id: failedResearchId,
                  createdAt: "2026-12-10T11:58:00Z",
                  observedAt: null,
                  status: "failed",
                  errorCode: "SEO_KEYWORD_BUDGET_REQUIRED",
                  hasRetainedResults: false,
                  resultCount: 0,
                  sourceLabel: "Gemeinsame Aufgaben für die Woche",
                },
              ],
              total: 2,
            }
          : { items: [], total: 0 },
      });
    }
    if (
      path ===
        `${seo}/websites/${historySecondaryWebsite}/keyword-intelligence/research` &&
      method === "GET"
    )
      return route.fulfill({ json: { items: [], total: 0 } });
    if (path === `${keywordApi}/research/${failedResearchId}`)
      return route.fulfill({
        json: {
          id: failedResearchId,
          status: "failed",
          provider: "dataforseo",
          country: null,
          language: null,
          observedAt: null,
          errorCode: "SEO_KEYWORD_BUDGET_REQUIRED",
          adoptable: false,
          items: [],
        },
      });
    if (path === `${keywordApi}/research/estimate` && method === "POST")
      return route.fulfill({
        json: {
          provider: "dataforseo",
          estimatedCostMicros: 6_000,
          quoteBinding,
          capability: "keywordResearch",
        },
      });
    if (path === `${keywordApi}/research` && method === "POST") {
      if (request.postDataJSON().source.type === "searchConsole")
        return route.fulfill({
          json: {
            id: null,
            status: "succeeded",
            provider,
            country: null,
            language: null,
            observedAt: "2026-12-10T12:00:00Z",
            errorCode: null,
            adoptable: false,
            items: [
              {
                keyword: "Familienkalender aus Search Console",
                searchConsole: {
                  clicks: 0,
                  impressions: 21,
                  averagePosition: 5.3,
                },
              },
            ],
          },
        });
      return route.fulfill({ json: { id: researchId, status: "queued" } });
    }
    if (path === `${keywordApi}/research/${researchId}`)
      return route.fulfill({
        json: {
          id: researchId,
          status: "succeeded",
          provider: "dataforseo",
          country: "DE",
          language: "de",
          observedAt: measurement.observedAt,
          errorCode: null,
          adoptable: true,
          items: [{ ...measurement, keyword: "Familienkalender Vorlage" }],
        },
      });
    if (
      path === `${keywordApi}/research/${researchId}/adopt` &&
      method === "POST"
    )
      return route.fulfill({ json: { items: [keyword] } });
    const intelligence = `${seo}/websites/other/intelligence`;
    const configuration = {
      retentionDays: 180,
      keywordRetentionDays: 0,
      dailySync: false,
      recommendationIntervalDays: 0,
      weeklyReport: false,
      monthlyReport: false,
      crawlEnabled: true,
      crawlMaxDepth: 2,
      crawlMaxPages: 15,
      thresholds: {},
    };
    if (path === `${intelligence}/settings`)
      return route.fulfill({
        json: method === "PATCH" ? request.postDataJSON() : configuration,
      });
    if (path === `${intelligence}/status`)
      return route.fulfill({
        json: {
          settings: configuration,
          binding: { propertyId },
          latestSync: null,
          latestAudit: null,
        },
      });
    const audit = {
      id: "synthetic-audit",
      status: "succeeded",
      createdAt: "2026-11-11T15:00:00Z",
      progress: { checkedUrls: 8 },
    };
    if (path === `${intelligence}/audits` || path === `${intelligence}/reports`)
      return route.fulfill({
        json: {
          items:
            path.endsWith("/audits") && addOns.includes("work") ? [audit] : [],
          nextCursor: null,
        },
      });
    if (path === `${intelligence}/audits/synthetic-audit`)
      return route.fulfill({
        json: {
          ...audit,
          result: {
            checkedUrls: 8,
            findings: [
              {
                id: "synthetic-finding",
                code: "broken_internal_link",
                severity: "error",
                source: "crawl",
                url: "https://website.example.test/archiv",
                evidence: { status: 404 },
              },
            ],
          },
          nextOffset: null,
        },
      });
    const article = {
      entryId: "synthetic-entry",
      url: "https://website.example.test/guide",
      title: "Familienplanung im Alltag",
      lastPublishedAt: "2026-11-10T10:00:00Z",
      revision: 3,
      metaTitle: "Tipps für Familienplanung",
      metaDescription: "Planung für den Familienalltag",
    };
    if (path === `${intelligence}/content`)
      return route.fulfill({
        json: {
          items: addOns.includes("cms") ? [article] : [],
          nextCursor: null,
        },
      });
    if (path === `${intelligence}/content/synthetic-entry`) {
      const period = { startDate: "2026-11-11", endDate: "2026-11-18" };
      const metrics = { clicks: 22, impressions: 420, ctr: 0.052, position: 5 };
      const performance = {
        period,
        comparisonPeriod: { startDate: "2026-11-02", endDate: "2026-11-09" },
        metrics,
        comparisonMetrics: null,
        rows: [],
        dimension: "date",
        freshness: { queriedAt: "2026-11-21", cached: false },
        completeness: { state: "partial", reasons: [] },
        warnings: [],
        error: null,
        data: {},
      };
      return route.fulfill({
        json: {
          entry: article,
          performance,
          indexing: {
            ...performance,
            data: { inspection: { indexingState: "INDEXING_ALLOWED" } },
          },
          keywords:
            url.searchParams.get("includeKeywords") === "true"
              ? {
                  ...performance,
                  rows: [{ keys: ["Familienkalender"], ...metrics }],
                  dimension: "query",
                }
              : null,
          comparison: "publication_windows_observational",
          warnings: [],
        },
      });
    }
    if (path === `${intelligence}/actions`)
      return route.fulfill({
        status: 202,
        json: { id: "synthetic-job", status: "queued" },
      });
    if (path.startsWith(`${seo}/reports/`) && method === "POST") {
      const payload = request.postDataJSON();
      const kind = path.split("/").at(-1);
      const metric = { clicks: 42, impressions: 350, ctr: 0.12, position: 4.5 };
      const row = {
        ...metric,
        keys: [
          payload.dimension === "date"
            ? payload.startDate
            : "Suchanfrage zur Organisation eines gemeinsamen Familienalltags",
        ],
        comparison: null,
        change: null,
        signals: [],
      };
      return route.fulfill({
        json: {
          report: kind,
          dimension: payload.dimension ?? null,
          period: { startDate: payload.startDate, endDate: payload.endDate },
          comparisonPeriod: null,
          metrics: metric,
          comparisonMetrics: null,
          rows:
            kind === "search_performance" || kind === "overview" ? [row] : [],
          pagination: { retrievedRows: 1, nextCursor: null },
          freshness: {
            queriedAt: "2026-11-12T15:00:00Z",
            dataThrough: "2026-11-10",
            cached: false,
            source: payload.source === "persisted" ? "persisted" : "live",
          },
          completeness: {
            state: "partial",
            reasons: [],
            missingDays: ["2026-11-08"],
          },
          warnings: [],
          error: null,
          data:
            kind === "recommendations"
              ? {
                  records:
                    payload.priority === "low"
                      ? []
                      : [
                          {
                            id: "synthetic-recommendation",
                            status: "open",
                            priority: "high",
                            category: "performance",
                            message:
                              "Metadaten der Landingpage für die Familienorganisation prüfen",
                            url: "https://website.example.test/features",
                            source: "search_console",
                            evidence: { clicks: 42, impressions: 350 },
                          },
                        ],
                }
              : {},
        },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });
  return { websiteName, connectionId, propertyId, requests };
}

test("owner connects, adds a second website and links a property", async ({
  page,
}) => {
  const { websiteName, connectionId, propertyId, requests } = await fixture(
    page,
    "owner",
  );
  await page.goto(`${project}/seo`);
  await expect(
    page.getByRole("heading", { level: 1, name: "SEO" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Websites und Verbindungen verwalten" })
    .click();
  await expect(page).toHaveURL(settings);
  await expect(
    page.getByRole("heading", { name: "Websites und Verbindungen verwalten" }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Konto verbinden", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: /^Konto verbunden/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(settings);
  await page.getByRole("button", { name: "Website hinzufügen" }).click();
  const websiteDialog = page.getByRole("dialog", {
    name: "Website hinzufügen",
  });
  await websiteDialog.getByLabel("Name", { exact: true }).fill(websiteName);
  await websiteDialog
    .getByLabel("Website-URL")
    .fill("https://second.example.test/");
  await websiteDialog
    .getByRole("button", { name: "Website hinzufügen" })
    .click();
  await expect(page.getByText(websiteName, { exact: true })).toBeVisible();

  await page
    .getByRole("button", { name: `Property verknüpfen: ${websiteName}` })
    .click();
  const propertyDialog = page.getByRole("dialog", {
    name: "Property verknüpfen",
  });
  await propertyDialog
    .getByLabel("Property", { exact: true })
    .selectOption(propertyId);
  await propertyDialog
    .getByRole("button", { name: "Property verknüpfen" })
    .click();
  await expect(page.getByText(new RegExp(propertyId))).toBeVisible();
  expect(requests.filter((request) => request.method === "PUT")).toEqual([
    {
      method: "PUT",
      path: `${seo}/websites/second/properties/${provider}`,
      data: { connectionId, propertyId },
    },
  ]);

  for (const width of [320, 390, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await expect(
      page.getByRole("button", { name: `Archivieren: ${websiteName}` }),
    ).toBeVisible();
  }
});

test("SEO remains available with Marketing off and reports stay inside the mobile layout", async ({
  page,
}) => {
  const { requests } = await fixture(page, "viewer");
  await page.goto(`${project}/seo/search-performance`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Suchperformance" }),
  ).toBeVisible();
  await expect(page.locator(".breadcrumb")).toContainText("Marketing");
  const sidebar = page.locator("#workspace-navigation");
  await expect(sidebar.locator(`a[href="${project}/seo"]`)).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(sidebar.locator(`a[href="${project}/marketing"]`)).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "Websites und Verbindungen verwalten" }),
  ).toHaveCount(0);

  await page.getByLabel("Startdatum").fill("2026-08-01");
  await page.getByLabel("Enddatum").fill("2026-11-10");
  await page.getByRole("button", { name: "Bericht laden" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "höchstens 90 Tage" }),
  ).toContainText("höchstens 90 Tage");
  expect(
    requests.some((request) =>
      request.path.endsWith("/reports/search_performance"),
    ),
  ).toBe(false);
  await page.getByLabel("Startdatum").fill("2026-11-01");
  await page.getByLabel("Gruppieren nach").selectOption("query");
  await page.getByRole("button", { name: "Bericht laden" }).click();
  const table = page.getByRole("table");
  await expect(
    table.getByRole("columnheader", { name: "Suchanfrage" }),
  ).toBeVisible();
  await expect(
    table.getByRole("cell", { name: "42", exact: true }),
  ).toBeVisible();

  for (const width of [320, 390, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await expect(
      page.getByRole("button", { name: "Bericht laden" }),
    ).toBeVisible();
    const scrollRegion = page.getByRole("region", {
      name: "Tabelle mit Leistungsdaten",
      exact: true,
    });
    await scrollRegion.focus();
    await expect(scrollRegion).toBeFocused();
  }
});

for (const condition of ["disabled", "inaccessible"] as const) {
  test(`a deep link never loads data when SEO is ${condition}`, async ({
    page,
  }) => {
    const disabled = condition === "disabled";
    const { requests } = await fixture(
      page,
      disabled ? "owner" : "none",
      !disabled,
    );
    await page.goto(`${project}/seo`);
    await expect(
      page.getByText(disabled ? "Modul ausgeschaltet" : "Kein Zugriff", {
        exact: true,
      }),
    ).toBeVisible();
    expect(requests).toEqual([]);
  });
}

test("overview displays stored data and discloses missing coverage", async ({
  page,
}) => {
  const { requests } = await fixture(page, "viewer");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${project}/seo`);
  const organic = page.locator('[data-widget-id="seo.organic-performance"]');
  await expect(organic.getByText(/117.*Klicks/)).toBeVisible();
  await expect(organic.getByText("27 von 28 Tagen importiert")).toBeVisible();
  expect(requests.some(({ path }) => path === `${seo}/reports/overview`)).toBe(
    false,
  );

  await page
    .getByText("Leistungsdaten werden geladen…", { exact: true })
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect
    .poll(() => requests.some(({ path }) => path === `${seo}/reports/overview`))
    .toBe(true);
  await expect(
    page.getByRole("heading", { name: "Synchronisation" }),
  ).toBeVisible();
  await page.getByLabel("Quelle", { exact: true }).selectOption("persisted");
  await page.getByRole("button", { name: "Bericht laden" }).click();
  await expect(
    page.getByRole("definition").filter({ hasText: /^Gespeichert$/ }),
  ).toBeVisible();
  await expect(page.getByText("Fehlende Tage", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tägliche Suchleistung" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Synchronisation starten" }),
  ).toHaveCount(0);
  expect(
    requests.some(
      (entry) =>
        entry.path === `${seo}/reports/overview` &&
        (entry.data as { source?: string }).source === "persisted",
    ),
  ).toBe(true);
});

test("owner filters recommendations, reviews evidence and updates a recommendation", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto(`${project}/seo/recommendations`);
  await page.getByLabel("Priorität", { exact: true }).selectOption("low");
  await expect(
    page.getByText("Zu den gewählten Filtern liegen keine Empfehlungen vor."),
  ).toBeVisible();
  await page.getByLabel("Priorität", { exact: true }).selectOption("high");
  const recommendation = page.getByRole("button", {
    name: "Metadaten der Landingpage für die Familienorganisation prüfen",
  });
  await recommendation.click();
  const detail = page.getByRole("dialog", { name: "Details" });
  await detail.getByText("Datengrundlage").click();
  await expect(detail.getByText(/"impressions": 350/)).toBeVisible();
  await detail.getByRole("button", { name: "Annehmen" }).click();
  await expect(
    detail.getByRole("status").filter({ hasText: "Änderungen gespeichert." }),
  ).toBeVisible();
  expect(
    requests
      .filter((entry) => entry.path.endsWith("/actions"))
      .map((entry) => entry.data),
  ).toEqual([
    {
      action: "recommendation_update",
      id: "synthetic-recommendation",
      status: "accepted",
    },
  ]);
  for (const width of [320, 390, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await expect(
      detail.getByRole("button", { name: "Verwerfen" }),
    ).toBeVisible();
  }
});

test("audit review is read-only until the owner explicitly requests a crawl", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.goto(`${project}/seo/audits`);
  await expect(
    page.getByText(
      "Für diese Website liegt kein gespeichertes technisches Audit vor.",
    ),
  ).toBeVisible();
  expect(requests.some((entry) => entry.path.endsWith("/actions"))).toBe(false);
  await page.getByRole("button", { name: "Technisches Audit starten" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Technisches Audit starten",
  });
  await expect(
    dialog.getByText("Ich erlaube Orbit", { exact: false }),
  ).toBeVisible();
  expect(requests.some((entry) => entry.path.endsWith("/actions"))).toBe(false);
  await dialog
    .getByRole("button", { name: "Technisches Audit starten" })
    .click();
  await expect(
    page.getByText("Anfrage eingereiht.", { exact: false }),
  ).toBeVisible();
  expect(
    requests
      .filter((entry) => entry.path.endsWith("/actions"))
      .map((entry) => entry.data),
  ).toEqual([{ action: "audit", idempotencyKey: expect.any(String) }]);
});

test("project owner can set automation without enabling search query retention", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.goto(`/manage/p/${projectId}/integrations/seo/automation`);
  await expect(
    page.getByLabel("Aufbewahrung von Suchanfragen in Tagen"),
  ).toHaveValue("0");
  await page.getByLabel("Täglich synchronisieren").check();
  await page.getByRole("button", { name: "Einstellungen speichern" }).click();
  await expect(page.getByText("Änderungen gespeichert.")).toBeVisible();
  expect(requests.filter((entry) => entry.method === "PATCH")).toEqual([
    {
      method: "PATCH",
      path: `${seo}/websites/other/intelligence/settings`,
      data: expect.objectContaining({
        dailySync: true,
        keywordRetentionDays: 0,
      }),
    },
  ]);
});

test("all SEO views fit both the narrow and full-width shell", async ({
  page,
}) => {
  const { requests } = await fixture(page, "viewer");
  const views = [
    ["", "SEO"],
    ["search-performance", "Suchperformance"],
    ["keywords", "Keywords"],
    ["pages", "Seiten"],
    ["indexing", "Indexierung"],
    ["sitemaps", "Sitemaps"],
    ["audits", "Technische Audits"],
    ["recommendations", "Empfehlungen"],
    ["reports", "Berichte"],
    ["keyword-research", "Keyword-Recherche"],
    ["keyword-management", "Keyword-Verwaltung"],
    ["keyword-trends", "Trends und Potenziale"],
    ["providers", "Anbieter"],
    ["costs", "Kosten und Verbrauch"],
  ] as const;
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [path, heading] of views) {
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto(`${project}/seo${path ? `/${path}` : ""}`);
    await expect(
      page.getByRole("heading", { name: heading, level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Website", { exact: true })).toBeVisible();
    for (const width of [320, 390, 760, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: 850 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }
  }
  expect(requests.some((entry) => entry.path.endsWith("/actions"))).toBe(false);
});

test("linked CMS content shows revision performance and opt-in query rows", async ({
  page,
}) => {
  const { requests } = await fixture(page, "viewer", true, ["cms"]);
  await page.goto(`${project}/seo/pages`);
  await page.getByRole("button", { name: "Familienplanung im Alltag" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Familienplanung im Alltag",
  });
  await expect(dialog.getByText("INDEXING_ALLOWED")).toBeVisible();
  await expect(dialog.getByText("Vor und nach Veröffentlichung")).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "CMS-Inhalt öffnen" }),
  ).toHaveAttribute("href", `${project}/cms/entries?entry=synthetic-entry`);
  await expect(dialog.getByText("Familienkalender")).toHaveCount(0);
  await dialog.getByLabel("Zulässige Suchanfragen einbeziehen").check();
  await expect(
    dialog.getByRole("rowheader", { name: "Familienkalender" }),
  ).toBeVisible();
  expect(requests.filter((entry) => entry.path.endsWith("/actions"))).toEqual(
    [],
  );
});

test("an audit finding proposes a task with its saved run ID", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner", true, ["work"]);
  await page.goto(`${project}/seo/audits`);
  await page.getByRole("button", { name: "Audit öffnen" }).click();
  const dialog = page.getByRole("dialog", { name: "Audit öffnen" });
  await expect(dialog.getByText("broken_internal_link")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Projektaufgabe vorschlagen" })
    .click();
  await expect(
    dialog.getByText("Aufgabenvorschlag zur Prüfung eingereicht."),
  ).toBeVisible();
  expect(
    requests
      .filter((entry) => entry.path.endsWith("/actions"))
      .map((entry) => entry.data),
  ).toEqual([
    {
      action: "task_propose",
      id: "synthetic-finding",
      auditRunId: "synthetic-audit",
    },
  ]);
});

test("keyword research binds cost approval to the selected request and adopts retained results", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.goto(`${project}/seo/keyword-research`);
  await page.getByLabel("Ausgangskeywords").fill("Familienkalender");
  await page.getByRole("button", { name: "Kosten schätzen" }).click();
  await expect(
    page.getByText("Geschätzte Obergrenze", { exact: false }),
  ).toBeVisible();
  expect(
    requests.some(
      ({ method, path }) =>
        method === "POST" && path === `${keywordApi}/research`,
    ),
  ).toBe(false);
  await page
    .getByRole("button", { name: "Recherche mit diesem Limit starten" })
    .click();
  await expect(page.getByRole("table")).toBeVisible();
  const paid = requests.find(
    ({ method, path }) =>
      method === "POST" && path === `${keywordApi}/research`,
  );
  expect(paid?.data).toEqual(
    expect.objectContaining({
      quoteBinding,
      approvedEstimateMicros: 6_000,
      idempotencyKey: expect.stringMatching(/^[a-f0-9-]{36}$/),
      source: { type: "keywords", keywords: ["Familienkalender"] },
    }),
  );
  await page.getByLabel("Auswählen Familienkalender Vorlage").check();
  await page.getByRole("button", { name: "Auswahl übernehmen" }).click();
  await expect(
    page.getByText("Auswahl in die Keyword-Verwaltung übernommen."),
  ).toBeVisible();

  await page.getByLabel("Ausgangspunkt").selectOption("searchConsole");
  await page.getByRole("button", { name: "Vorhandene Daten anzeigen" }).click();
  await expect(page.getByText("Website-weit")).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Durchschnittliche Position" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Suchvolumen" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Auswahl übernehmen" }),
  ).toHaveCount(0);
});

test("owner reviews one keyword adoption across research runs and cannot approve a stale selection", async ({
  page,
}) => {
  await fixture(page, "owner");
  const actionType = "seo.mcp.seo_keyword_research_adopt_propose";
  const routeBase = `**/api/projects/${projectId}/action-requests`;
  const packageHash = "d".repeat(64);
  const exactKeyword =
    "Synthetische <b>Familienkalender</b> für die gemeinsame Wochenplanung";
  const request = {
    id: "batch-keyword-request",
    version: 1,
    actionType,
    riskClass: "W0_internal",
    packageHash,
    costCeilingMicros: 0,
    expiresAt: "2099-01-01T00:00:00Z",
    requestedBy: { kind: "mcp", userId: "synthetic-user" },
    presentation: {
      module: "seo",
      effect: "internal",
      internal: true,
      mandatable: false,
    },
    summary: {
      operation: {
        researchCount: 2,
        stage: "selected",
        reviewKeywords: [
          { keyword: exactKeyword, country: "DE", language: "de", researchId },
          {
            keyword: "shared family calendar",
            country: "GB",
            language: "en",
            researchId: "synthetic-second-research",
          },
        ],
      },
    },
  };
  const stale = {
    ...request,
    id: "stale-keyword-request",
    summary: { operation: { researchCount: 1, selectionUnavailable: true } },
  };
  const legacy = {
    ...request,
    id: "legacy-keyword-request",
    summary: {
      operation: { researchId, keywords: ["Synthetischer Altbestand"] },
    },
  };
  const decisions: unknown[] = [];
  await page.route(routeBase, (route) =>
    route.fulfill({
      json: {
        items: decisions.length ? [stale, legacy] : [request, stale, legacy],
      },
    }),
  );
  await page.route(`${routeBase}/${request.id}/decide`, (route) => {
    decisions.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: request.id, status: "consumed" } });
  });
  await page.goto(`${project}/decisions`);
  const inbox = page.getByRole("region", { name: "Offene Freigaben" });
  const currentCard = inbox
    .locator("article")
    .filter({ hasText: exactKeyword });
  const staleCard = inbox
    .locator("article")
    .filter({ hasText: /Rechercheergebnisse sind nicht mehr verfügbar/ });

  await expect(currentCard.getByRole("listitem")).toHaveText([
    `${exactKeyword} · DE/de`,
    "shared family calendar · GB/en",
  ]);
  await expect(currentCard.getByText("Strategisch ausgewählt")).toBeVisible();
  await expect(
    inbox.getByText("Synthetischer Altbestand", { exact: true }),
  ).toBeVisible();
  await expect(
    staleCard.getByRole("button", { name: "Freigeben" }),
  ).toBeDisabled();
  await expect(
    staleCard.getByRole("button", { name: "Ablehnen" }),
  ).toBeEnabled();
  for (const width of [320, 390, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(currentCard.getByRole("listitem").last()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  await currentCard.getByRole("button", { name: "Freigeben" }).click();
  await expect
    .poll(() => decisions)
    .toEqual([{ decision: "approve", version: 1, packageHash }]);
  await expect(currentCard).toHaveCount(0);
});

test("saved keyword research opens after reload and adopts selected terms without new research", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner", true, [], false, true);
  const researchPage = `${project}/seo/keyword-research`;
  const runUrl = `${researchPage}?website=other&research=${researchId}`;

  await page.setViewportSize({ width: 2560, height: 1100 });
  await page.goto(researchPage);
  const history = page.getByRole("region", { name: "Recherche-Historie" });
  const completedRun = history.getByRole("link", {
    name: "Familienkalender im Alltag",
  });
  const failedRun = history.getByRole("link", {
    name: "Gemeinsame Aufgaben für die Woche",
  });
  await expect(completedRun).toHaveAttribute("href", runUrl);
  await expect(history.getByText("1 Ergebnis")).toBeVisible();
  await completedRun.click();
  await expect(page).toHaveURL(runUrl);
  const candidate = page.getByRole("checkbox", {
    name: "Auswählen Familienkalender Vorlage",
  });
  await expect(candidate).toBeVisible();
  await page.reload();
  await expect(candidate).toBeVisible();

  await candidate.check();
  await failedRun.click();
  await expect(
    page
      .getByRole("region", { name: "Gemeinsame Aufgaben für die Woche" })
      .getByRole("alert"),
  ).toContainText(/budget/i);
  await expect(candidate).toHaveCount(0);
  await page.goBack();
  await expect(candidate).toBeVisible();
  await expect(candidate).not.toBeChecked();

  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(history).toBeVisible();
    await expect(candidate).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  }

  await candidate.check();
  await page.getByRole("button", { name: "Auswahl übernehmen" }).click();
  await expect(
    page.getByText("Auswahl in die Keyword-Verwaltung übernommen."),
  ).toBeVisible();
  expect(
    requests.filter(
      ({ method, path }) =>
        method === "POST" && path.startsWith(`${keywordApi}/research`),
    ),
  ).toEqual([
    {
      method: "POST",
      path: `${keywordApi}/research/${researchId}/adopt`,
      data: { keywords: ["Familienkalender Vorlage"], stage: "selected" },
    },
  ]);

  await page
    .getByLabel("Website", { exact: true })
    .selectOption(historySecondaryWebsite);
  await expect(page).toHaveURL(
    `${researchPage}?website=${historySecondaryWebsite}`,
  );
  await expect(
    page.getByText("Für diese Website sind noch keine Recherchen gespeichert."),
  ).toBeVisible();
  await expect(candidate).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(runUrl);
  await expect(candidate).toBeVisible();
});

test("keyword detail keeps its draft across quick and full presentation", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.goto(`${project}/seo/keyword-management`);
  const row = page.getByRole("button", {
    name: /Unabhängige Familienkalender/,
  });
  await row.click();
  const quick = page.getByRole("region", { name: "Keyword-Schnellansicht" });
  await quick.getByLabel("Priorität").fill("5");
  await quick.getByRole("button", { name: "Details öffnen" }).click();
  await expect(
    page.getByRole("heading", { name: /Unabhängige Familienkalender/ }),
  ).toBeFocused();
  await expect(page.getByLabel("Priorität")).toHaveValue("5");
  await page.getByRole("button", { name: "Messwerte und Historie" }).click();
  await expect(
    page.getByText("Google Search Console · Website-weit"),
  ).toBeVisible();
  await expect(
    page
      .getByRole("figure", { name: "Monatliches Suchvolumen" })
      .getByText("0", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Zurück zur Keyword-Liste" }).click();
  await expect(row).toBeFocused();
  await quick.getByRole("tab", { name: "Stammdaten" }).click();
  await expect(quick.getByLabel("Priorität")).toHaveValue("5");
  await quick.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect
    .poll(
      () =>
        requests.find(
          ({ path, method }) =>
            path.endsWith(`/keywords/${rowId}`) && method === "PATCH",
        )?.data,
    )
    .toEqual({ priority: 5 });
});

test("viewers retain personal favorites without site-wide write controls", async ({
  page,
}) => {
  const { requests } = await fixture(page, "viewer");
  await page.goto(`${project}/seo/keyword-management`);
  await expect(
    page.getByRole("button", { name: "Keyword anlegen" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: /Unabhängige Familienkalender/ })
    .click();
  await page.getByRole("button", { name: "Zu Favoriten hinzufügen" }).click();
  await expect(
    page.getByRole("button", { name: "Aus Favoriten entfernen" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Favoriten", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Unabhängige Familienkalender/ }),
  ).toBeVisible();
  await page.goto(`${project}/seo/costs`);
  await expect(
    page.getByText("Projektinhaber können SEO-Budgets und Verbrauch einsehen."),
  ).toBeVisible();
  expect(requests.some(({ path }) => path === `${keywordApi}/costs`)).toBe(
    false,
  );
});

test("cost history distinguishes reservations from confirmed charges", async ({
  page,
}) => {
  await fixture(page, "owner");
  await page.goto(`${project}/seo/costs`);
  await expect(
    page
      .getByRole("region", { name: "Verbrauch nach Anbieter und Abfrageart" })
      .getByText("DataForSEO · Keyword-Ideen"),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Unbestätigt", exact: true }),
  ).toBeVisible();
});

test("Studio restores a personal keyword view and sends its sorting and filter to the server", async ({
  page,
}) => {
  await fixture(page, "viewer", true, [], true);
  const tableBase = `${seo.replace(/\/seo$/, "")}/studio/tables/seo.keyword.list`;
  const defaultId = "44edd116-207c-4c21-bf35-5e1c4093ab76";
  const standardLayout = seoKeywordTable.standardLayout;
  const preferenceContext = "seo-keyword-studio-fixture";
  let personal: StudioTablePreferenceResource = {
    revision: 1,
    context: preferenceContext,
    preferences: {
      schemaVersion: 1,
      activeId: defaultId,
      defaultId,
      quick: null,
      views: [
        {
          id: defaultId,
          name: "Nachfrage und Themen",
          layout: {
            ...standardLayout,
            columns: standardLayout.columns.map((column) =>
              column.id === "cpcUsd" ? { ...column, visible: true } : column,
            ),
            sorting: [{ id: "searchVolume", direction: "desc" }],
            filters: standardLayout.filters.map((filter) =>
              filter.id === "query"
                ? {
                    ...filter,
                    value: { operator: "contains", value: "familienkalender" },
                  }
                : filter,
            ),
          },
        },
      ],
    },
  };
  await page.route(`**${tableBase}/active`, (route) =>
    route.fulfill({
      json: {
        definition: seoKeywordTable,
        layout: standardLayout,
        preferenceContext,
        source: "standard",
        canEdit: false,
      },
    }),
  );
  await page.route(`**${tableBase}/preferences`, (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      expect(body.expectedRevision).toBe(personal.revision);
      personal = {
        ...personal,
        revision: personal.revision + 1,
        preferences: body.preferences,
      };
    }
    return route.fulfill({ json: personal });
  });
  const listRequest = page.waitForRequest(
    (request) => new URL(request.url()).pathname === `${keywordApi}/keywords`,
  );
  await page.goto(`${project}/seo/keyword-management`);
  const query = new URL((await listRequest).url()).searchParams;
  expect(query.get("sort")).toBe("searchVolume");
  expect(query.get("direction")).toBe("desc");
  expect(query.get("query")).toBe("familienkalender");
  await expect(
    page.getByRole("columnheader", { name: "Suchvolumen" }),
  ).toHaveAttribute("aria-sort", "descending");
  await expect(
    page.getByRole("columnheader", { name: "CPC (USD)" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Gespeicherte Ansichten" }).click();
  const views = page.getByRole("dialog", {
    name: "Gespeicherte Tabellenansichten",
  });
  await expect(views.getByLabel("Ansicht", { exact: true })).toHaveValue(
    defaultId,
  );
  await views
    .getByLabel("Name", { exact: true })
    .fill("Weitere Keyword-Ansicht");
  await views.getByRole("button", { name: "Ansicht anlegen" }).click();
  await expect
    .poll(() => personal.preferences.views.at(-1)?.name)
    .toBe("Weitere Keyword-Ansicht");
});

test("owners can use budget and keyword operations on a narrow phone layout", async ({
  page,
}) => {
  const { requests } = await fixture(page, "owner");
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto(`${project}/seo/costs`);
  await page
    .getByRole("button", { name: "Budgetgrenze ändern · Projekt" })
    .click();
  const budget = page.getByRole("dialog", {
    name: "Budgetgrenze ändern · Projekt",
  });
  await budget.getByLabel("Monatslimit (USD)").fill("0,125");
  await budget.getByRole("button", { name: "Budgetgrenze speichern" }).click();
  await expect(budget).toHaveCount(0);
  expect(
    requests.find(({ path }) => path.endsWith("/costs/budget"))?.data,
  ).toEqual({ level: "project", limitMicros: 125_000 });

  await page.goto(`${project}/seo/keyword-management`);
  await page.getByRole("button", { name: "Auswahl bearbeiten" }).click();
  const bulk = page.getByRole("dialog", { name: "Auswahl bearbeiten" });
  await bulk.getByLabel("Aktuelle Seite auswählen").check();
  await bulk
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("archived");
  await bulk.getByRole("button", { name: "Speichern" }).click();
  await expect(bulk).toHaveCount(0);
  expect(
    requests.find(
      ({ method, path }) => method === "PATCH" && path.endsWith("/keywords"),
    )?.data,
  ).toEqual({ ids: [rowId], patch: { status: "archived" } });

  await page.getByRole("button", { name: "CSV importieren" }).click();
  const importer = page.getByRole("dialog", { name: "CSV importieren" });
  await importer.getByLabel("CSV-Datei").setInputFiles({
    name: "synthetic.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "keyword,country,language\nFamilienorganisation,DE,de\n",
    ),
  });
  await importer.getByRole("button", { name: "CSV importieren" }).click();
  await expect(importer).toHaveCount(0);
  expect(requests.find(({ path }) => path.endsWith("/import"))?.data).toEqual({
    items: [
      expect.objectContaining({
        keyword: "Familienorganisation",
        country: "DE",
        language: "de",
      }),
    ],
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

const competitiveApi = `${seo}/websites/other/competitive-intelligence`;
const competitiveKeyword =
  "Unabhängige Familienkalender für gemeinsame Entscheidungen";
const competitiveUrl = "https://website.example.test/familienkalender";
const competitorId = "synthetic-competitor";
const clusterId = "synthetic-cluster";
const trackingId = "synthetic-tracking";
const rankTime = "2026-12-10T12:00:00Z";
const competitiveContext = {
  country: "DE",
  language: "de",
  device: "mobile",
  engine: "google",
  depth: 20,
};
const competitiveTerms = {
  ...competitiveContext,
  keywordId: rowId,
  competitorIds: [competitorId],
  intervalHours: 48,
};
const rankExample = {
  id: "synthetic-rank",
  trackingId,
  keyword: competitiveKeyword,
  context: competitiveContext,
  observedAt: rankTime,
  provider: "dataforseo",
  features: ["people_also_ask"],
  position: null,
  previousPosition: 8,
  observedDepth: 20,
  verifiedDepth: 20,
  url: null,
  rankings: [
    {
      domain: "rival.example.test",
      position: 11,
      url: "https://rival.example.test/family",
    },
  ],
  top: { top3: false, top10: false, top20: false, top100: null },
};
const inventoryExample = {
  url: competitiveUrl,
  source: "manual",
  sources: [
    { source: "manual", observedAt: rankTime },
    { source: "search_console", observedAt: rankTime },
  ],
  httpStatus: 200,
  redirectUrl: null,
  canonicalUrl: competitiveUrl,
  language: "de",
  hreflang: [{ language: "de", url: competitiveUrl }],
  indexStatus: "INDEXING_ALLOWED",
  pageType: "guide",
  title:
    "Familienkalender für gemeinsame Entscheidungen und unabhängige Haushalte",
  description: "Anleitung für den Familienkalender",
  headings: [{ level: 1, text: "Kalender organisieren" }],
  internalLinks: ["https://website.example.test/tipps"],
  keywords: [
    {
      id: rowId,
      keyword: competitiveKeyword,
      country: "DE",
      language: "de",
      role: "primary",
      clusterId,
    },
  ],
  searchConsole: {
    clicks: 3,
    impressions: 104,
    ctr: 0.029,
    averagePosition: 6.5,
    observedAt: rankTime,
    period: null,
  },
  observedAt: rankTime,
};

async function competitiveFixture(page: Page, access: "owner" | "viewer") {
  await fixture(page, access);
  const receipts: { method: string; path: string; body?: unknown }[] = [];
  let runRequest: {
    capability?: string;
    input?: { mode?: string; keyword?: string };
  } = {};
  let tracked = {
    ...competitiveTerms,
    keyword: competitiveKeyword,
    id: trackingId,
    enabled: true,
    nextRunAt: rankTime,
    createdAt: rankTime,
    maxCostMicros: 3_120,
  };
  let competitor = {
    id: competitorId,
    domain: "rival.example.test",
    country: "DE",
    language: "de",
    name: "Ratgeber für Familienorganisation",
    status: "active",
  };
  let invented = false;
  const quote = {
    provider: "dataforseo",
    estimatedCostMicros: 3_120,
    quoteBinding,
    pricingVersion: "synthetic-v1",
  };
  const pageOf = (items: unknown[]) => ({ items, total: items.length });
  await page.route(`**${keywordApi}/clusters`, async (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: clusterId,
            name: "Kalender und gemeinsame Zeitplanung",
            parentId: null,
          },
          { id: "child-cluster", name: "Schulkalender", parentId: clusterId },
        ],
      },
    }),
  );
  await page.route(`**${competitiveApi}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(competitiveApi.length);
    const method = req.method();
    const body = method === "GET" ? undefined : req.postDataJSON();
    receipts.push({ method, path, body });
    if (path === "/markets")
      return route.fulfill({
        json: {
          countries: [{ country: "DE", code: 2276 }],
          languages: ["de"],
          locations: [{ code: 1003854, country: "DE", name: "Berlin" }],
        },
      });
    if (
      path === "/tracking/estimate" ||
      path === `/tracking/${trackingId}/estimate` ||
      path === "/research/estimate"
    )
      return route.fulfill({ json: quote });
    if (path === "/tracking" && method === "POST") {
      tracked = { ...tracked, ...body };
      return route.fulfill({ json: tracked });
    }
    if (path === "/tracking") return route.fulfill({ json: pageOf([tracked]) });
    if (path === `/tracking/${trackingId}`) {
      tracked = { ...tracked, enabled: body.enabled };
      return route.fulfill({ json: tracked });
    }
    if (path === `/tracking/${trackingId}/run`)
      return route.fulfill({ json: { id: "measurement", status: "queued" } });
    if (path === "/rank-history")
      return route.fulfill({
        json: pageOf([
          rankExample,
          {
            ...rankExample,
            id: "previous-rank",
            position: 8,
            previousPosition: 13,
            observedAt: "2026-12-08T12:00:00Z",
          },
        ]),
      });
    if (path === "/rank-summary")
      return route.fulfill({
        json: {
          total: 1,
          tracked: 1,
          measured: 1,
          unknown: 0,
          top3: 0,
          top10: 0,
          top20: 1,
          top100: 1,
        },
      });
    if (path === "/competitors" && method === "POST") {
      competitor = { ...competitor, ...body };
      return route.fulfill({ json: competitor });
    }
    if (path === "/competitors")
      return route.fulfill({
        json: pageOf([
          competitor,
          ...(invented
            ? [
                {
                  id: "suggested-rival",
                  domain: "suggestion.example.test",
                  country: "DE",
                  language: "de",
                  status: "suggested",
                },
              ]
            : []),
        ]),
      });
    if (path === "/research" && method === "POST") {
      runRequest = body;
      if (body.input?.mode === "discover") invented = true;
      return route.fulfill({ json: { id: "new-run", status: "queued" } });
    }
    if (path === "/research")
      return route.fulfill({
        json: pageOf([
          {
            id: "saved-run",
            status: "succeeded",
            provider: "dataforseo",
            createdAt: rankTime,
          },
        ]),
      });
    if (path === "/research/measurement")
      return route.fulfill({
        json: {
          id: "measurement",
          status: "succeeded",
          provider: "dataforseo",
          observedAt: rankTime,
          result: null,
        },
      });
    if (path.startsWith("/research/")) {
      const current = path.endsWith("new-run")
        ? runRequest
        : { capability: "serpAnalysis" };
      return route.fulfill({
        json: {
          id: path.endsWith("new-run") ? "new-run" : "saved-run",
          status: "succeeded",
          provider: "dataforseo",
          observedAt: rankTime,
          actualCostMicros: 3_000,
          result:
            current.capability === "serpAnalysis"
              ? {
                  kind: "serp",
                  keyword: current.input?.keyword ?? competitiveKeyword,
                  ...competitiveContext,
                  observedDepth: 20,
                  pagesFetched: 2,
                  features: ["people_also_ask"],
                  intent: "informational",
                  results: [
                    {
                      type: "organic",
                      absolutePosition: 4,
                      organicPosition: 2,
                      title: "Familienkalender Ratgeber",
                      domain: "rival.example.test",
                      url: "https://rival.example.test/family",
                    },
                  ],
                  rankings: [],
                  sourceUpdatedAt: null,
                }
              : current.input?.mode === "discover"
                ? {
                    kind: "competitors",
                    mode: "discover",
                    country: "DE",
                    language: "de",
                    domain: "website.example.test",
                    items: [
                      {
                        domain: "suggestion.example.test",
                        sharedKeywords: 9,
                        rankingKeywords: 30,
                        top3: 4,
                        top10: 8,
                        top20: 20,
                        top100: 28,
                      },
                    ],
                  }
                : {
                    kind: "keywords",
                    mode: current.input?.mode ?? "exclusive",
                    country: "DE",
                    language: "de",
                    domain: "website.example.test",
                    competitor: "rival.example.test",
                    items: [
                      {
                        keyword: "Kalenderlücke im Suchmarkt",
                        searchVolume: 42,
                        intent: "informational",
                        ownPosition: null,
                        ownUrl: null,
                        competitorPosition: 5,
                        competitorUrl: "https://rival.example.test/gap",
                        sourceUpdatedAt: rankTime,
                      },
                    ],
                  },
        },
      });
    }
    if (path === "/inventory/manual" && method === "PUT")
      return route.fulfill({
        json: { url: body.url, present: body.present !== false },
      });
    if (path === "/inventory/detail")
      return route.fulfill({
        json: { item: inventoryExample, history: pageOf([rankExample]) },
      });
    if (path === "/inventory")
      return route.fulfill({ json: pageOf([inventoryExample]) });
    if (path === "/clusters/suggestions/apply" && method === "POST")
      return route.fulfill({
        json: { clusterId: body.clusterId, updated: body.keywordIds.length },
      });
    if (path === "/clusters/suggestions")
      return route.fulfill({
        json: pageOf([
          {
            id: "synthetic-cluster-proposal",
            method: "local_signals_v1",
            keywordIds: [rowId],
            suggestedClusterId: clusterId,
            keywords: [
              {
                id: rowId,
                keyword: competitiveKeyword,
                country: "DE",
                language: "de",
                clusterId: null,
                intent: "informational",
              },
              {
                id: "already-mapped",
                keyword: "Kalender zuhause",
                country: "DE",
                language: "de",
                clusterId,
                intent: "informational",
              },
            ],
            score: 0.67,
            signals: [{ kind: "serp_overlap", score: 0.52, details: ["3"] }],
            potential: { observedKeywords: 1, averageScore: 68 },
            mappedUrls: [],
            missingLandingPage: true,
          },
        ]),
      });
    if (path === "/recommendations")
      return route.fulfill({
        json: pageOf([
          {
            id: "synthetic-rule",
            key: "missing-keyword",
            category: "keyword_coverage",
            priority: "high",
            source: "audit",
            message: "Fehlende Keyword-Abdeckung prüfen",
            url: competitiveUrl,
            observedAt: rankTime,
            evidence: {
              rule: "missing_keyword_coverage",
              facts: { urlCount: 1 },
            },
          },
        ]),
      });
    return route.fulfill({
      status: 404,
      json: { error: "fixture: unexpected endpoint" },
    });
  });
  return { receipts };
}

test("competitive SEO views stay in the shell on narrow and wide layouts", async ({
  page,
}) => {
  await competitiveFixture(page, "viewer");
  const views = [
    ["rank-tracking", "Rank-Tracking"],
    ["serp-analysis", "SERP-Analyse"],
    ["competitors", "Wettbewerber"],
    ["keyword-gaps", "Keyword- und Content-Gaps"],
    ["clusters", "Themencluster"],
    ["landing-pages", "Landingpages"],
    ["page-recommendations", "On-Page-Empfehlungen"],
  ] as const;
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [path, title] of views) {
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto(`${project}/seo/${path}`);
    await expect(
      page.getByRole("heading", { name: title, exact: true, level: 1 }),
    ).toBeVisible();
    for (const width of [320, 390, 760, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: 850 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
          message: path + " @ " + width + "px",
        })
        .toBeLessThanOrEqual(width);
    }
  }
  await expect(
    page.getByRole("heading", { name: "Fehlende Keyword-Abdeckung prüfen" }),
  ).toBeVisible();
});

test("rank tracking quotes the exact cadence and displays missing rank separately", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "owner");
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto(`${project}/seo/rank-tracking`);
  await page.getByRole("button", { name: competitiveKeyword }).click();
  await expect(
    page.getByRole("table").filter({ hasText: "Außerhalb der Messtiefe" }),
  ).not.toHaveCount(0);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Messintervall").selectOption("custom");
  await dialog.getByLabel("Intervall in Stunden").fill("72");
  await dialog.getByRole("button", { name: "Kosten schätzen" }).click();
  expect(
    receipts.filter(
      ({ method, path }) => method === "POST" && path === "/tracking",
    ),
  ).toHaveLength(0);
  await expect(
    dialog.getByText("Geschätzte Obergrenze", { exact: false }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Kostenpflichtiges Tracking aktivieren" })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    receipts.find(
      ({ method, path }) => method === "POST" && path === "/tracking",
    )?.body,
  ).toMatchObject({
    intervalHours: 72,
    keywordId: rowId,
    enabled: true,
    approvedEstimateMicros: 3120,
    quoteBinding,
  });
  await page.getByRole("button", { name: "Jetzt messen", exact: true }).click();
  await dialog.getByRole("button", { name: "Kosten schätzen" }).click();
  await dialog
    .getByRole("button", { name: "Kostenpflichtige Abfrage starten" })
    .click();
  await expect(page.getByText("Abgeschlossen", { exact: true })).toBeVisible();
  expect(
    receipts.find(({ path }) => path.endsWith("/run"))?.body,
  ).toMatchObject({
    approvedEstimateMicros: 3120,
    quoteBinding,
    idempotencyKey: expect.any(String),
  });
});

test("owners can quote, inspect and reopen SERP snapshots", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "owner");
  await page.goto(`${project}/seo/serp-analysis`);
  await page
    .getByLabel("Keyword", { exact: true })
    .fill("Familienkalender organisieren");
  await page.getByLabel("Gerät").selectOption("mobile");
  await page.getByRole("button", { name: "Kosten schätzen" }).click();
  await page
    .getByRole("button", { name: "Kostenpflichtige Abfrage starten" })
    .click();
  await expect(
    page.getByText("Familienkalender Ratgeber", { exact: true }),
  ).toBeVisible();
  expect(
    receipts.find(
      ({ method, path }) => method === "POST" && path === "/research",
    )?.body,
  ).toMatchObject({
    capability: "serpAnalysis",
    input: { keyword: "Familienkalender organisieren", device: "mobile" },
    approvedEstimateMicros: 3120,
    quoteBinding,
  });
  await page.getByText("Gespeicherte Abfragen", { exact: true }).click();
  await page.getByRole("button", { name: "Details anzeigen" }).click();
  await expect(
    page.getByText(competitiveKeyword, { exact: true }),
  ).toBeVisible();
});

test("competitor suggestions need acceptance and a gap is shown with source data", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "owner");
  await page.goto(`${project}/seo/competitors`);
  await page.getByRole("button", { name: "Kosten schätzen" }).click();
  await page
    .getByRole("button", { name: "Kostenpflichtige Abfrage starten" })
    .click();
  const suggestion = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "suggestion.example.test" }),
  });
  await expect(
    suggestion.getByText("Vorgeschlagen", { exact: true }),
  ).toBeVisible();
  expect(
    receipts.some(
      ({ method, path }) => method === "POST" && path === "/competitors",
    ),
  ).toBe(false);
  await page.goto(`${project}/seo/keyword-gaps`);
  await page
    .getByLabel("Wettbewerber", { exact: true })
    .selectOption(competitorId);
  await page.getByRole("button", { name: "Kosten schätzen" }).click();
  await page
    .getByRole("button", { name: "Kostenpflichtige Abfrage starten" })
    .click();
  const results = page
    .getByRole("row")
    .filter({ hasText: "Kalenderlücke im Suchmarkt" });
  await expect(results.getByText("Fehlende Landingpage prüfen")).toBeVisible();
  await expect(
    results.getByRole("link", { name: "https://rival.example.test/gap" }),
  ).toBeVisible();
});

test("topic proposals preserve assigned keywords and only save chosen unassigned terms", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "owner");
  await page.goto(`${project}/seo/clusters`);
  await expect(page.getByRole("link", { name: "Schulkalender" })).toBeVisible();
  await page.getByRole("button", { name: competitiveKeyword }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Überschneidung organischer Treffer", { exact: false }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: /Kalender zuhause/ }),
  ).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Ausgewählte Keywords zuordnen" })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    receipts.find(({ path }) => path === "/clusters/suggestions/apply")?.body,
  ).toEqual({
    suggestionId: "synthetic-cluster-proposal",
    clusterId,
    keywordIds: [rowId],
  });
});

test("landing page inventory keeps Search Console averages and measured ranks separate", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "owner");
  await page.goto(`${project}/seo/landing-pages`);
  await page.getByRole("button", { name: "URL hinzufügen" }).click();
  let dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: "URL", exact: true })
    .fill(competitiveUrl);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Durchschnittliche Position")).toBeVisible();
  await expect(dialog.getByText("Außerhalb der Messtiefe")).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: competitiveKeyword }),
  ).toHaveAttribute("href", new RegExp(`keyword=${rowId}`));
  expect(
    receipts.find(({ path }) => path === "/inventory/manual")?.body,
  ).toEqual({ url: competitiveUrl, language: null, pageType: null });
});

test("competitive viewer can reopen results without access to metered actions", async ({
  page,
}) => {
  const { receipts } = await competitiveFixture(page, "viewer");
  await page.goto(`${project}/seo/serp-analysis`);
  await expect(
    page.getByRole("button", { name: "Kosten schätzen" }),
  ).toHaveCount(0);
  await page.getByText("Gespeicherte Abfragen", { exact: true }).click();
  await page.getByRole("button", { name: "Details anzeigen" }).click();
  await expect(page.getByText("Familienkalender Ratgeber")).toBeVisible();
  expect(receipts.some(({ method }) => method === "POST")).toBe(false);
});
