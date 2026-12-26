import { test, expect, type Page } from "./fixtures";
import { conversionBreakdownFixture } from "../../../packages/module-contracts/test-fixtures/native-analytics-conversions";
import {
  analyticsConversionsTable,
  analyticsFunnelsTable,
} from "../../../packages/studio/src/table-references";
const projectId = "11111111-1111-4111-8111-111111111111",
  siteId = "33333333-3333-4333-8333-333333333333",
  goalId = "44444444-4444-4444-8444-444444444444",
  articleId = "55555555-5555-4555-8555-555555555555",
  cmsSiteId = "66666666-6666-4666-8666-666666666666";
const prefix = `/api/projects/${projectId}`,
  path = `/p/${projectId}`;
async function fixture(
  page: Page,
  { viewer = false, locale = "de", conflict = false, studio = false } = {},
) {
  const role = viewer ? "viewer" : "owner";
  const requests: { url: URL; method: string; body: any }[] = [];
  const site = {
    id: siteId,
    name: "Familienorganisation und gemeinsamer Wochenkalender",
    kind: "website",
    timezone: "Europe/Berlin",
    enabled: true,
    allowedOrigins: ["https://example.test"],
    trackingId: "oa_synthetic_123456",
    consentRequired: true,
    retentionDays: 90,
    version: 1,
    sync: {
      state: "synced",
      lastSyncedAt: null,
      validUntil: null,
      error: null,
    },
    serverCredentialConfigured: true,
  };
  let goals = [
    {
      id: goalId,
      revision: 1,
      name: "Registrierung",
      kind: "event",
      match: "signup",
      category: "registration",
      enabled: true,
      requireServer: true,
    },
  ];
  let funnels: any[] = [];
  let denied = false;
  const quality = {
    status: "partial",
    reasons: ["VISITOR_IDENTIFIERS_INCOMPLETE"],
    missingDays: [],
    coverage: {
      totalEvents: 5,
      sessionIdentifiedEvents: 2,
      visitorIdentifiedEvents: 0,
    },
  };
  const metrics = {
    pageviews: 5,
    events: 2,
    sessions: null,
    visitors: null,
    identifiedSessions: 2,
    identifiedVisitors: 0,
    averageDurationSeconds: null,
    bounceRate: null,
    conversions: 2,
  };
  const totals = {
    conversions: 2,
    convertedSessions: 1,
    conversionRate: null,
    revenueByCurrency: [
      { currency: "EUR", amountMinor: 1205, minorUnitExponent: 2 },
      { currency: "JPY", amountMinor: 250, minorUnitExponent: 0 },
      { currency: "KWD", amountMinor: 1234, minorUnitExponent: 3 },
    ],
    unvaluedConversions: 1,
    currencyMismatchConversions: 1,
  };
  await page.addInitScript(
    (locale) => localStorage.setItem("orbit.locale", locale),
    locale,
  );
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname,
      method = req.method();
    const body = req.postData() ? req.postDataJSON() : null;
    requests.push({ url, method, body });
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    if (p === "/api/setup") return json({ configured: true });
    if (p === "/api/me")
      return json({
        user: {
          id: "synthetic",
          name: "Analytics QA",
          email: "qa@example.test",
        },
        account: true,
        projects: [
          {
            id: projectId,
            workspaceId: "22222222-2222-4222-8222-222222222222",
            name: "AP03 QA",
            timezone: "Europe/Berlin",
            role,
            language: locale,
            mode: "observe",
            paused: false,
            generation: 0,
          },
        ],
        workspaces: [
          { id: "22222222-2222-4222-8222-222222222222", name: "AP03 QA", role },
        ],
      });
    if (p === `${prefix}/modules`)
      return json({
        enabled: true,
        modules: ["analytics", "marketing", "social", "ads", "cms", "seo"].map(
          (id) => ({ id, enabled: true, access: role }),
        ),
        features: { studioTables: studio },
      });
    if (p === "/api/management/capabilities")
      return json({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: viewer
          ? []
          : [
              {
                id: projectId,
                role,
                workspaceId: "22222222-2222-4222-8222-222222222222",
                capabilities: [
                  "project.overview",
                  "project.integrations",
                  "project.modules",
                ],
              },
            ],
      });
    for (const table of [analyticsConversionsTable, analyticsFunnelsTable]) {
      if (p === `${prefix}/studio/tables/${table.id}/active`)
        return json({
          definition: table,
          layout: table.standardLayout,
          source: "standard",
          canEdit: false,
          preferenceContext: "fixture",
        });
      if (p === `${prefix}/studio/tables/${table.id}/preferences`)
        return json({
          revision: 0,
          context: "fixture",
          preferences: {
            schemaVersion: 1,
            activeId: null,
            defaultId: null,
            quick: null,
            views: [],
          },
        });
    }
    if (p === `${prefix}/analytics/sites`)
      return json({
        sites: [site],
        canManage: !viewer && !denied,
        collectorUrl: null,
      });
    if (p === `${prefix}/analytics/sites/${siteId}/conversion-config`) {
      if (denied)
        return json({ error: { code: "ANALYTICS_PERMISSION_DENIED" } }, 403);
      if (method === "PUT") {
        if (conflict) {
          conflict = false;
          site.version++;
          return json({ error: { code: "VERSION_CONFLICT" } }, 409);
        }
        goals = body.goals;
        funnels = body.funnels;
        site.version++;
        site.sync.state = "pending";
      }
      return json({ site, goals, funnels, canManage: !viewer });
    }
    if (p === `${prefix}/analytics/sites/${siteId}/goals`)
      return json({ goals });
    if (p === `${prefix}/analytics/sites/${siteId}/conversions`)
      return json({
        ...(url.searchParams.get("conversionDefinition") ===
          "orbit-conversions-v2" && {
          conversionDefinition: "orbit-conversions-v2",
          conversionBreakdown: conversionBreakdownFixture,
        }),
        site,
        period: {
          startDate: "2026-12-01",
          endDate: "2026-12-02",
          timezone: site.timezone,
        },
        metrics,
        rows: [],
        totalRows: 0,
        source: "orbit-native",
        metricDefinition: "orbit-native-v2",
        dataThrough: "2026-12-16T12:00:00Z",
        quality,
        totals,
        goals: [
          {
            ...totals,
            goalId,
            goalRevision: 1,
            name: "Registrierung",
            category: "registration",
          },
        ],
      });
    if (p === `${prefix}/analytics/sites/${siteId}/funnels`)
      return json({
        period: {
          startDate: "2026-12-01",
          endDate: "2026-12-02",
          timezone: site.timezone,
        },
        source: "orbit-native",
        metricDefinition: "orbit-native-v2",
        dataThrough: null,
        quality,
        funnels: [
          {
            id: goalId,
            revision: 1,
            name: "Registrierungsablauf",
            entrants: 2,
            completed: 1,
            completionRate: null,
            unknownIdentityConversions: 1,
            steps: [
              {
                goalId,
                goalRevision: 1,
                name: "Einstieg",
                identifiedSessions: 2,
                rateFromPrevious: null,
              },
              {
                goalId,
                goalRevision: 1,
                name: "Registriert",
                identifiedSessions: 1,
                rateFromPrevious: null,
              },
            ],
          },
        ],
      });
    if (
      p.endsWith("/website-analytics") ||
      p === `${prefix}/cms/articles/${articleId}/analytics`
    ) {
      if (url.searchParams.get("campaign") === "denied")
        return json(
          { error: { code: "ANALYTICS_PROVIDER_ACCESS_REVOKED" } },
          403,
        );
      return json({
        source: "orbit-native",
        metricDefinition: "orbit-native-v2",
        binding: { provider: "native", siteId },
        period: {
          startDate: "2026-12-01",
          endDate: "2026-12-02",
          timezone: "Europe/Berlin",
        },
        dataThrough: null,
        quality,
        metrics: {
          pageviews: 0,
          sessions: null,
          visitors: null,
          conversions: 2,
          convertedSessions: null,
          revenue: null,
        },
        rows: [
          {
            key: "winter",
            label: "winter",
            pageviews: 0,
            sessions: null,
            visitors: null,
            events: 2,
          },
        ],
        performance: {
          costMicros: null,
          currency: null,
          cpcMicros: null,
          cpaMicros: null,
          roas: null,
          reasons: ["COST_DATA_UNAVAILABLE"],
        },
      });
    }
    if (p === `${prefix}/seo`)
      return json({
        canManage: !viewer,
        providers: [],
        websites: [
          {
            id: siteId,
            name: "SEO Website",
            url: "https://example.test/",
            properties: [],
          },
        ],
      });
    if (p === `${prefix}/seo/websites/${siteId}/intelligence/settings`)
      return json({
        retentionDays: 90,
        keywordRetentionDays: 30,
        recommendationIntervalDays: 7,
        crawlMaxPages: 20,
        crawlMaxDepth: 2,
        dailySync: true,
        weeklyReport: true,
        monthlyReport: false,
        crawlEnabled: false,
        ...(method === "PATCH" ? body : { analytics: null }),
      });
    if (p === `${prefix}/cms/sites`)
      return json({
        items: [
          {
            id: cmsSiteId,
            name: "Artikelwebsite",
            baseUrl: "https://example.test",
            locales: ["de"],
            defaultLocale: "de",
            verification: "live_verified",
            archived: false,
            version: 1,
          },
        ],
      });
    if (p === `${prefix}/cms/entries/${articleId}`)
      return json({
        entry: {
          id: articleId,
          type: "article",
          locale: "de",
          slug: "wochenkalender",
          status: "published",
          version: 1,
          archivedAt: null,
          updatedAt: "2026-12-01T00:00:00Z",
          createdAt: "2026-12-01T00:00:00Z",
        },
        draft: {
          title: "Gemeinsamer Wochenkalender",
          excerpt: "Familienorganisation",
          body: { type: "doc", version: 1, content: [] },
          version: 1,
          updatedAt: "2026-12-01T00:00:00Z",
          heroAssetId: null,
        },
        siteIds: [cmsSiteId],
        translations: [],
        latestRevision: null,
        publishedRevision: { id: goalId, number: 1, slug: "wochenkalender" },
        pendingRequest: null,
        unsavedChanges: false,
      });
    if (p === `${prefix}/cms/status`)
      return json({ settings: {}, canManage: !viewer, configured: true });
    if (p === `${prefix}/social/analytics`) return json({ items: [] });
    if (
      p.endsWith("/connectors") ||
      p.endsWith("/metrics") ||
      p.endsWith("/insights") ||
      p.endsWith("/experiments") ||
      p.endsWith("/assets") ||
      p.endsWith("/authors") ||
      p.endsWith("/terms")
    )
      return json({ items: [] });
    return json({ error: { code: "NOT_FOUND" } }, 404);
  });
  return {
    requests,
    revoke: () => {
      denied = true;
    },
  };
}

test("edits exact goal revisions and ordered funnels with conflict recovery, reader and revocation guards", async ({
  page,
}) => {
  const state = await fixture(page, { conflict: true });
  await page.goto(`${path}/analytics/goals`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Ziele und Funnels" }),
  ).toBeVisible();
  await page.getByLabel("Exakter Vergleichswert").fill("signup_complete");
  await page.getByRole("button", { name: "Konfiguration speichern" }).click();
  await expect(
    page.getByText("Die gespeicherte Version hat sich geändert.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Exakter Vergleichswert")).toHaveValue(
    "signup_complete",
  );
  await page
    .getByRole("button", { name: "Gespeicherte Konfiguration laden" })
    .click();
  await page.getByRole("button", { name: /Verwerfen|Discard/ }).click();
  await expect(page.getByLabel("Exakter Vergleichswert")).toHaveValue("signup");
  await page.getByLabel("Exakter Vergleichswert").fill("signup_complete");
  await page.getByRole("button", { name: "Konfiguration speichern" }).click();
  await expect
    .poll(() => state.requests.filter((req) => req.method === "PUT").length)
    .toBe(2);
  expect(
    state.requests.filter((req) => req.method === "PUT").at(-1)?.body,
  ).toMatchObject({
    version: 2,
    goals: [{ id: goalId, revision: 2, match: "signup_complete" }],
  });
  await page.getByRole("button", { name: "Funnel hinzufügen" }).click();
  const funnel = page.getByRole("region", { name: "Funnels 1" });
  await funnel.getByLabel("Name", { exact: true }).fill("Registrierungsablauf");
  for (let i = 1; i <= 2; i++) {
    await funnel.getByRole("button", { name: "Schritt hinzufügen" }).click();
    await funnel
      .getByLabel(`Schritt ${i}`, { exact: true })
      .selectOption(goalId);
  }
  await page.getByRole("button", { name: "Konfiguration speichern" }).click();
  await expect
    .poll(() => state.requests.filter((req) => req.method === "PUT").length)
    .toBe(3);
  for (const width of [2560, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(1);
    await page.screenshot({
      path: `.runtime/analytics-goals-${width}.png`,
      fullPage: true,
    });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({
    path: ".runtime/analytics-goals-dark-320.png",
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "light" });
  state.revoke();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText(
      "Diese Website oder App ist in deiner berechtigten Auswahl nicht verfügbar.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Konfiguration speichern" }),
  ).toHaveCount(0);
  await page.unroute("**/api/**");
  await fixture(page, { viewer: true });
  await page.goto(`${path}/analytics/goals`);
  await expect(page.getByLabel("Exakter Vergleichswert")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Konfiguration speichern" }),
  ).toHaveCount(0);
});
test("reports conversion values independently by currency and ordered funnel counts without invented rates", async ({
  page,
}) => {
  await fixture(page, { studio: true });
  await page.goto(`${path}/analytics/conversions?site=${siteId}`);
  await expect(page.getByText("12,05 €").first()).toBeVisible();
  await expect(page.getByText("250 ¥").first()).toBeVisible();
  await expect(page.getByText(/1,234.*KWD/).first()).toBeVisible();
  await expect(
    page
      .getByText("Unterschiedliche Währungen werden niemals addiert.", {
        exact: false,
      })
      .first(),
  ).toBeVisible();
  await expect(
    page.locator('[data-studio-table="analytics.conversions"]'),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  await page.screenshot({
    path: ".runtime/analytics-conversions-390.png",
    fullPage: true,
  });
  await page.goto(`${path}/analytics/funnels?site=${siteId}`);
  await expect(
    page.getByRole("heading", { name: "Registrierungsablauf · v1" }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /2 Registriert/ })).toContainText(
    "—",
  );
});
test("renders confirmed and observed outcomes separately and forwards the selected conversion scope", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { requests } = await fixture(page, { studio: true, locale: "en" });
  await page.goto(`${path}/analytics/conversions?site=${siteId}`);
  await page
    .getByLabel("Conversion definition")
    .selectOption("orbit-conversions-v2");
  await expect(
    page.getByRole("heading", { name: "Macro-conversions" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Micro-conversions" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Conversion rate: 50%.*Eligible sessions: 2/),
  ).toBeVisible();
  await expect(page.getByText("€90,071,992,547,409.93")).toBeVisible();
  await expect(page.getByText("¥880", { exact: true })).toBeVisible();
  await expect(page.getByText("€11.50", { exact: true })).toBeVisible();
  await page.getByLabel("Conversion class").selectOption("macro");
  await page.getByLabel("Evidence").selectOption("server_confirmed");
  await page
    .getByLabel("Business outcome", { exact: true })
    .selectOption("payment_completed");
  await page.getByLabel("Goals", { exact: true }).selectOption(goalId);
  await expect
    .poll(() =>
      requests.some(
        ({ url }) =>
          url.searchParams.get("conversionClass") === "macro" &&
          url.searchParams.get("conversionSource") === "server_confirmed" &&
          url.searchParams.get("outcomeKind") === "payment_completed" &&
          url.searchParams.get("goalId") === goalId,
      ),
    )
    .toBe(true);
});
test("loads native campaign facts inside Marketing, Social and Ads and canonical article facts inside the CMS editor", async ({
  page,
}) => {
  const state = await fixture(page, { locale: "en" });
  for (const url of [
    "marketing/analytics",
    "social/analytics",
    "ads/performance",
  ]) {
    await page.goto(`${path}/${url}`);
    const panel = page
      .getByRole("heading", { name: "Website and campaign performance" })
      .locator("..")
      .locator("..");
    await panel
      .getByLabel("Analytics source", { exact: true })
      .selectOption("native");
    await panel
      .getByLabel("Website or app", { exact: true })
      .selectOption(siteId);
    await panel.getByLabel("Exact campaign name").fill("winter");
    await panel
      .getByRole("button", { name: "Apply filters", exact: true })
      .click();
    await expect(
      panel.getByRole("cell", { name: "winter", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("cell", { name: "—", exact: true }).first(),
    ).toBeVisible();
  }
  await page.goto(`${path}/cms/entries?entry=${articleId}`);
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await page
    .getByLabel("Analytics source", { exact: true })
    .selectOption("native");
  await page.getByLabel("Website or app", { exact: true }).selectOption(siteId);
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect
    .poll(() =>
      state.requests.some((req) =>
        req.url.pathname.endsWith(`/cms/articles/${articleId}/analytics`),
      ),
    )
    .toBe(true);
  expect(
    state.requests
      .find((req) =>
        req.url.pathname.endsWith(`/cms/articles/${articleId}/analytics`),
      )
      ?.url.searchParams.has("page"),
  ).toBe(false);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: ".runtime/analytics-cms-390.png",
    fullPage: true,
  });
});

test("saves an explicit SEO native binding and keeps viewer settings protected", async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto(`/manage/p/${projectId}/integrations/seo/automation`);
  await page
    .getByLabel("Analytics-Quelle", { exact: true })
    .selectOption("native");
  await page
    .getByLabel("Website oder App", { exact: true })
    .selectOption(siteId);
  await page
    .getByRole("button", { name: "Einstellungen speichern", exact: true })
    .click();
  await expect
    .poll(() =>
      state.requests.some(
        (req) =>
          req.method === "PATCH" && req.body?.analytics?.provider === "native",
      ),
    )
    .toBe(true);
  expect(
    state.requests.find((req) => req.method === "PATCH")?.body.analytics,
  ).toEqual({ provider: "native", siteId });
  await page.getByLabel("Analytics-Quelle", { exact: true }).selectOption("");
  await page
    .getByRole("button", { name: "Einstellungen speichern", exact: true })
    .click();
  await expect
    .poll(() => state.requests.filter((req) => req.method === "PATCH").length)
    .toBe(2);
  expect(
    state.requests.filter((req) => req.method === "PATCH").at(-1)?.body,
  ).toMatchObject({ analytics: null, matomo: null });
  await page.unroute("**/api/**");
  await fixture(page, { viewer: true });
  await page.goto(`/manage/p/${projectId}/integrations/seo/automation`);
  await expect(
    page.getByLabel("Analytics-Quelle", { exact: true }),
  ).toHaveCount(0);
});

test("keeps unconfigured conversion and no-data reports unavailable and clears revoked consumer facts", async ({
  page,
}) => {
  await fixture(page, { locale: "en" });
  await page.route(`**/analytics/sites/${siteId}/conversions?**`, (route) =>
    route.fulfill({
      json: {
        site: { id: siteId, name: "Website", timezone: "Europe/Berlin" },
        period: { startDate: "2026-12-01", endDate: "2026-12-02" },
        source: "orbit-native",
        metricDefinition: "orbit-native-v2",
        dataThrough: null,
        quality: {
          status: "empty",
          reasons: ["GOALS_NOT_CONFIGURED_FOR_PERIOD"],
          missingDays: [],
          coverage: {
            totalEvents: 0,
            sessionIdentifiedEvents: 0,
            visitorIdentifiedEvents: 0,
          },
        },
        totals: {
          conversions: null,
          convertedSessions: 0,
          conversionRate: null,
          revenueByCurrency: [],
          unvaluedConversions: 0,
          currencyMismatchConversions: 0,
        },
        goals: [],
      },
    }),
  );
  await page.goto(`${path}/analytics/conversions?site=${siteId}`);
  await expect(
    page.getByText("No conversions observed for this selection."),
  ).toBeVisible();
  await page.getByText("Measurement limits", { exact: true }).click();
  await expect(
    page.getByText("No goal definitions exist for this period.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.goto(`${path}/ads/performance`);
  await page
    .getByLabel("Analytics source", { exact: true })
    .selectOption("native");
  await page.getByLabel("Website or app", { exact: true }).selectOption(siteId);
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "CPC / CPA / ROAS" }),
  ).toBeVisible();
  await page.getByLabel("Exact campaign name").fill("denied");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "winter", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("ANALYTICS PROVIDER ACCESS REVOKED", { exact: false }),
  ).toBeVisible();
});
