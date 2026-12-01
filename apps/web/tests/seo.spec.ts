import { test, expect, type Page } from "./fixtures";

const projectId = "seo-browser-project";
const workspaceId = "seo-browser-organization";
const project = `/p/${projectId}`;
const settings = `/manage/p/${projectId}/integrations/seo/search-console`;
const seo = `/api/projects/${projectId}/seo`;
const provider = "google-search-console";

async function fixture(
  page: Page,
  access: "owner" | "viewer" | "none",
  enabled = true,
  addOns: ("cms" | "work")[] = [],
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
  const requests: { method: string; path: string; data?: unknown }[] = [];
  const role = access === "owner" ? "owner" : "viewer";
  const capabilities = [
    "project.overview",
    "project.integrations",
    "project.modules",
  ];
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
          features: {},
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
  await expect(sidebar.locator(`a[href="${project}/seo"]`)).toHaveAttribute("aria-current", "page");
  await expect(sidebar.locator(`a[href="${project}/marketing"]`)).toHaveCount(0);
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
  await page.goto(`${project}/seo`);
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
