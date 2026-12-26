import { test, expect, type Page } from "./fixtures";
import {
  analyticsDashboardWidgetIds,
  standardDashboardLayout,
} from "../../../packages/studio/src/dashboard";
import { analyticsReportTable } from "../../../packages/studio/src/table-references";

import { conversionBreakdownFixture } from "../../../packages/module-contracts/test-fixtures/native-analytics-conversions";
import { sessionQualityFixtureMetrics } from "../../../packages/module-contracts/test-fixtures/native-analytics-session-quality";

// Real shell, native module, Studio runtime and widgets; scoped API facts are synthetic.
const projectId = "11111111-1111-4111-8111-111111111111";
const siteId = "33333333-3333-4333-8333-333333333333";
const otherId = "44444444-4444-4444-8444-444444444444";
const testSiteId = "55555555-5555-4555-8555-555555555555";
const prefix = `/api/projects/${projectId}`;
const routePrefix = `/p/${projectId}/analytics`;
async function fixture(
  page: Page,
  {
    studio = false,
    locale = "de",
    deniedWidget = false,
    ownWidget = false,
    knownGeography = false,
    conversionWidget = false,
    qualityFixture = false,
  } = {},
) {
  const requests: URL[] = [];
  const sites = [siteId, otherId].map((id, index) => ({
    id,
    name: index
      ? "Zweite Website"
      : "Familienorganisation und gemeinsamer Wochenkalender",
    kind: "website",
    timezone: "Europe/Berlin",
    enabled: true,
    allowedOrigins: ["https://example.test"],
    trackingId: `oa_synthetic_${id}`,
    consentRequired: true,
    retentionDays: 90,
    version: 1,
    sync: {
      state: "synced",
      lastSyncedAt: null,
      validUntil: null,
      error: null,
    },
    serverCredentialConfigured: false,
  }));
  await page.addInitScript(
    (locale) => localStorage.setItem("orbit.locale", locale),
    locale,
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    if (path === "/api/setup") return json({ configured: true });
    if (path === "/api/me")
      return json({
        user: {
          id: "synthetic-report-viewer",
          name: "Analytics QA",
          email: "report@example.test",
        },
        account: true,
        projects: [
          {
            id: projectId,
            workspaceId: "22222222-2222-4222-8222-222222222222",
            name: "Analytics QA",
            timezone: "Europe/Berlin",
            role: "viewer",
            language: locale,
            mode: "observe",
            paused: false,
            generation: 0,
          },
        ],
        workspaces: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            name: "Analytics QA",
            role: "viewer",
          },
        ],
      });
    if (path === `${prefix}/modules`)
      return json({
        enabled: true,
        modules: [{ id: "analytics", enabled: true, access: "viewer" }],
        features: { studioDashboards: studio, studioTables: studio },
      });
    if (path === "/api/management/capabilities")
      return json({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: [],
      });
    if (path === `${prefix}/analytics/sites`)
      return json({
        sites: qualityFixture && url.searchParams.get("trafficClass") === "all" ? [
          { ...sites[0], id: testSiteId, name: "QA-Staging", trafficClass: "test", testKind: "internal", measurementSiteId: siteId },
          ...sites,
        ] : sites,
        canManage: false,
        collectorUrl: null,
      });
    if (qualityFixture && path.endsWith("/data-quality")) {
      requests.push(url);
      const site = path.includes(testSiteId) ? { ...sites[0], id: testSiteId, name: "QA-Staging" } : sites[0];
      const counts = {
        acceptedEvents: 0, rejectedRequests: 0, duplicateEvents: 0,
        processedEvents: 0, quarantinedEvents: 0, retryAttempts: 0,
        unmappedBusinessConversions: 0,
      };
      return json({
        source: "orbit-native",
        site,
        metricDefinition: "orbit-native-v2",
        qualityDefinition: "orbit-data-quality-v1",
        period: { startDate: "2026-12-01", endDate: "2026-12-02", timezone: "Europe/Berlin" },
        quality: { status: "partial", reasons: ["OBSERVATION_COVERAGE_UNKNOWN"], missingDays: ["2026-12-02"] },
        dataThrough: null,
        days: [
          { date: "2026-12-01", status: "observed_zero", reasons: [], ...counts },
          { date: "2026-12-02", status: "unknown", reasons: [], ...counts },
        ],
        queue: { pending: 2, quarantined: 0, derivedPending: 1, oldestPendingAgeSeconds: 100, derivedOldestAgeSeconds: 60 },
        collector: { state: "healthy", checkedAt: "2026-12-03T11:00:00Z" },
        worker: { state: "unavailable", checkedAt: "2026-12-03T11:00:00Z" },
        watermarks: { occurredAt: null, receivedAt: null, processedAt: null },
        diagnostics: { missingSessionIdentity: 0, missingVisitorIdentity: 0, unattributedBusinessConversions: 0 },
      });
    }
    const dataset = {
      kind: "marketing", id: otherId, connectionId: otherId, externalSiteId: "2",
      label: "Matomo FamilyPlan", timezone: "Europe/Berlin",
      metricDefinition: "matomo-stored-v1",
    };
    if (qualityFixture && path.endsWith("/matomo-reports/datasets"))
      return json({ datasets: [dataset] });
    if (qualityFixture && path.endsWith("/provider-comparison")) {
      requests.push(url);
      const sessions = {
        key: "sessions", label: "Sessions", dimension: "metric",
        native: 19, matomo: 15, status: "comparable", reasons: [],
        delta: { absolute: 4, relative: 4 / 15 },
      };
      const pageviews = {
        key: "pageviews", label: "Pageviews", dimension: "metric",
        native: 19, matomo: null, status: "missing", reasons: [], delta: null,
      };
      return json({
        site: sites[0],
        source: "orbit-native-vs-matomo",
        metricDefinition: "orbit-provider-comparison-v2",
        segment: url.searchParams.get("segment"),
        period: { startDate: "2026-12-01", endDate: "2026-12-02", nativeTimezone: "Europe/Berlin", matomoTimezone: "Europe/Berlin" },
        native: { metricDefinition: "orbit-native-v2", dataThrough: null, quality: { status: "observed", reasons: [] } },
        matomo: { dataset, dataThrough: null, lastCheckedAt: null, quality: { status: "partial", reasons: [] } },
        rows: [sessions, pageviews],
        timeSeries: [{ date: "2026-12-01", pageviews, sessions }],
      });
    }
    if (qualityFixture && path.endsWith("/matomo-reports")) {
      requests.push(url);
      return json({
        dataset, source: "matomo-marketing", metricDefinition: dataset.metricDefinition,
        period: { startDate: "2026-12-01", endDate: "2026-12-02", timezone: dataset.timezone },
        segment: url.searchParams.get("segment"),
        rows: [{
          id: "synthetic-row", date: "2026-12-01", reportMethod: "Actions.getEntryPageUrls",
          label: "/familienkalender", metrics: { entryVisits: 15, sessions: null }, complete: true, limitations: [],
          sourceUpdatedAt: "2026-12-03T11:00:00Z", sourceReceivedAt: "2026-12-03T11:01:00Z", correctionVersion: 2, deleted: false,
        }],
        totalRows: 1, limit: 25, offset: 0, dataThrough: null, lastCheckedAt: null,
        quality: { status: "partial", reasons: [], missingDays: ["2026-12-02"] },
      });
    }
    if (path === `${prefix}/studio/dashboards/analytics.overview/active`) {
      const layout = standardDashboardLayout("analytics.overview");
      if (conversionWidget) {
        const widget = layout.sections
          .flatMap((section) => section.widgets)
          .find((entry) => entry.widgetId === "analytics.conversions");
        if (!widget) throw new Error("Missing Analytics conversion widget");
        widget.config.metric = "confirmedConversions";
      }
      if (deniedWidget)
        layout.sections[0].widgets[0].config.siteId =
          "99999999-9999-4999-8999-999999999999";
      if (ownWidget)
        Object.assign(layout.sections[0].widgets[0].config, {
          filterMode: "own",
          period: "custom",
          startDate: "2026-10-01",
          endDate: "2026-10-02",
          siteId: otherId,
        });
      return json({
        layout,
        availableWidgetIds: analyticsDashboardWidgetIds,
        canEdit: false,
        canEditPersonal: false,
        policy: {
          widgetPosition: false,
          widgetSize: false,
          widgetSelection: false,
          widgetConfig: false,
          dashboardSections: false,
          globalPlacement: false,
        },
        personal: {
          revision: 0,
          baseToken: "fixture",
          hasSaved: false,
          status: "standard",
          legacyRevision: null,
        },
      });
    }
    if (path === `${prefix}/studio/tables/analytics.report/active`)
      return json({
        definition: analyticsReportTable,
        layout: analyticsReportTable.standardLayout,
        source: "standard",
        canEdit: false,
        preferenceContext: "fixture",
      });
    if (path === `${prefix}/studio/tables/analytics.report/preferences`)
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
    if (
      /\/analytics\/sites\/[^/]+\/(report|realtime|conversions)$/.test(path)
    ) {
      requests.push(url);
      const currentSite = sites.find((site) => path.includes(site.id));
      if (!currentSite) return json({ error: { code: "NOT_FOUND" } }, 404);
      const realtime = path.endsWith("/realtime");
      const versionedConversions =
        url.searchParams.get("conversionDefinition") === "orbit-conversions-v2";
      const v2 =
        url.searchParams.get("metricDefinition") === "orbit-native-v2" ||
        versionedConversions;
      const dimension = url.searchParams.get("dimension") ?? "page";
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const filtered = url.searchParams.has("filterPage");
      const unavailable =
        !knownGeography && ["country", "region"].includes(dimension);
      const totalRows = unavailable
        ? 0
        : filtered
          ? 1
          : dimension === "page"
            ? 60
            : 2;
      const rows = Array.from(
        { length: Math.min(limit, Math.max(0, totalRows - offset)) },
        (_, index) => ({
          key: `${dimension}:${index + offset}`,
          label:
            dimension === "date"
              ? `2026-12-${String(1 + index + offset).padStart(2, "0")}`
              : dimension === "page"
                ? `https://example.test/familienorganisation-und-gemeinsamer-wochenkalender/${index + offset}`
                : `${dimension}-${index + offset}`,
          pageviews: index === 0 ? 0 : 7,
          events: 0,
          sessions: null,
          visitors: null,
        }),
      );
      const metrics = v2
        ? sessionQualityFixtureMetrics
        : {
            pageviews: currentSite.id === otherId ? 5 : 0,
            events: 0,
            sessions: null,
            visitors: null,
            identifiedSessions: 0,
            identifiedVisitors: 0,
            averageDurationSeconds: null,
            bounceRate: null,
            conversions: null,
          };
      return json({
        site: {
          id: currentSite.id,
          name: currentSite.name,
          timezone: currentSite.timezone,
        },
        period: realtime
          ? {
              start: "2026-12-16T11:55:00Z",
              end: "2026-12-16T12:00:00Z",
              timezone: "UTC",
            }
          : {
              startDate: url.searchParams.get("startDate"),
              endDate: url.searchParams.get("endDate"),
            },
        metrics: versionedConversions
          ? {
              ...metrics,
              conversions: conversionBreakdownFixture.byClass.macro.outcomes,
            }
          : metrics,
        rows,
        totalRows,
        ...(versionedConversions && {
          conversionDefinition: "orbit-conversions-v2",
          conversionBreakdown: conversionBreakdownFixture,
          totals: {},
          goals: [],
        }),
        source: "orbit-native",
        metricDefinition: v2 ? "orbit-native-v2" : "orbit-native-v1",
        dataThrough: "2026-12-16T12:00:00Z",
        quality: {
          status: "partial",
          reasons: [
            "VISITOR_IDENTIFIERS_INCOMPLETE",
            "OBSERVATION_COVERAGE_UNKNOWN",
            ...(unavailable ? ["GEOGRAPHY_UNAVAILABLE"] : []),
          ],
          missingDays: ["2026-12-02"],
          coverage: {
            totalEvents: 2,
            sessionIdentifiedEvents: 0,
            visitorIdentifiedEvents: 0,
          },
        },
        ...(!realtime && url.searchParams.get("compare") !== "none"
          ? {
              comparison: {
                startDate: "2025-12-01",
                endDate: "2025-12-02",
                metrics: { ...metrics, pageviews: 7 },
              },
            }
          : {}),
      });
    }
    return json({ error: { code: "NOT_FOUND" } }, 404);
  });
  return requests;
}

test("renders native reports, exact server filters and nullable period comparisons across screen sizes", async ({
  page,
}) => {
  const requests = await fixture(page);
  await page.goto(
    `${routePrefix}/pages?site=${siteId}&startDate=2026-12-01&endDate=2026-12-02&compare=year`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Seitenaufrufe" }),
  ).toBeVisible();
  const metrics = page.getByRole("region", {
    name: "Besucherübersicht",
    exact: true,
  });
  await expect(
    metrics.getByRole("row", { name: /Seitenaufrufe/ }),
  ).toContainText("0");
  await expect(
    metrics.getByRole("row", { name: /Eindeutige Besucherkennungen/ }),
  ).toContainText("—");
  await expect(
    page
      .getByText("Beobachtete Daten belegen keine vollständige Erfassung.", {
        exact: false,
      })
      .first(),
  ).toBeVisible();
  for (const width of [2560, 1280, 761, 760, 390, 320]) {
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
      path: `.runtime/analytics-reports-${width}.png`,
      fullPage: true,
    });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({
    path: ".runtime/analytics-reports-dark-320.png",
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page
    .getByRole("button", { name: "Nächste Seite", exact: true })
    .click();
  await expect
    .poll(() => requests.some((url) => url.searchParams.get("offset") === "50"))
    .toBe(true);
  await page
    .getByLabel("Filter mit exakter Übereinstimmung")
    .fill("https://example.test/approved");
  await page
    .getByRole("button", { name: "Filter anwenden", exact: true })
    .click();
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.searchParams.get("filterPage") ===
            "https://example.test/approved" &&
          url.searchParams.get("offset") === "0",
      ),
    )
    .toBe(true);
  await expect(
    page.getByRole("button", { name: "Nächste Seite", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Vergleichen mit").selectOption("previous");
  await page
    .getByRole("button", { name: "Filter anwenden", exact: true })
    .click();
  await expect
    .poll(() =>
      requests.some((url) => url.searchParams.get("compare") === "previous"),
    )
    .toBe(true);
});

test("selects and renders identical v2 facts in the report, dashboard and realtime", async ({
  page,
}) => {
  const requests = await fixture(page);
  const range = `site=${siteId}&startDate=2026-12-01&endDate=2026-12-02&compare=none`;
  await page.goto(`${routePrefix}/pages?${range}`);
  await page
    .getByLabel("Messversion", { exact: true })
    .selectOption("orbit-native-v2");
  await page
    .getByRole("button", { name: "Filter anwenden", exact: true })
    .click();
  const metrics = page.getByRole("region", {
    name: "Besucherübersicht",
    exact: true,
  });
  for (const [name, value] of [
    ["Eindeutige Besucherkennungen", "2"],
    ["Absprungrate", "50"],
    ["Seitenaufrufe je Sitzung", "1"],
    ["Sitzungen nur mit Ereignissen", "1"],
    ["Aufenthaltsdauer auf der letzten Seite", "—"],
  ]) {
    await expect(
      metrics
        .getByRole("rowheader", { name, exact: true })
        .locator("..")
        .getByRole("cell"),
    ).toContainText(value);
  }
  await expect(
    page.getByText("Messversion: orbit-native-v2", { exact: true }),
  ).toBeVisible();
  await page.goto(`${routePrefix}?${range}&metricDefinition=orbit-native-v2`);
  const visitors = page.locator('[data-widget-id="analytics.visitors"]');
  await expect(
    visitors.getByText("Messversion: orbit-native-v2", { exact: true }),
  ).toBeVisible();
  await expect(visitors.getByText("2", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.pathname.endsWith("/realtime") &&
          url.searchParams.get("metricDefinition") === "orbit-native-v2",
      ),
    )
    .toBe(true);
  await page.goto(
    `${routePrefix}/realtime?${range}&metricDefinition=orbit-native-v2`,
  );
  await expect(
    page.getByText("Messversion: orbit-native-v2", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Messversion")).toHaveValue("orbit-native-v2");
});

test("versioned Studio conversion KPI opens the matching macro-conversion report", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1900 });
  const requests = await fixture(page, {
    studio: true,
    conversionWidget: true,
  });
  const range = `site=${siteId}&startDate=2026-12-01&endDate=2026-12-02&compare=none`;
  await page.goto(`${routePrefix}?${range}`);
  const conversions = page.locator('[data-widget-id="analytics.conversions"]');
  await conversions.scrollIntoViewIfNeeded();
  await expect(conversions.getByText(/Macro-Conversions/)).toBeVisible();
  await expect(conversions.getByText("2", { exact: true })).toBeVisible();
  await expect(conversions.getByRole("link")).toHaveAttribute(
    "href",
    /analytics\/conversions\?.*conversionDefinition=orbit-conversions-v2.*conversionClass=macro/,
  );
  expect(
    requests.some(
      (url) =>
        url.pathname.endsWith("/conversions") &&
        url.searchParams.get("conversionClass") === "macro",
    ),
  ).toBe(true);
  await conversions.getByRole("link").click();
  await expect(
    page.getByLabel("Conversion-Klasse", { exact: true }),
  ).toHaveValue("macro");
});

test("uses native and Studio dashboards while respecting configured site and table layouts", async ({
  page,
}) => {
  const requests = await fixture(page, { studio: true });
  await page.goto(`${routePrefix}?site=${siteId}`);
  const views = page.locator('[data-widget-id="analytics.pageviews"]');
  await expect(views.getByText("0", { exact: true })).toBeVisible();
  await page
    .getByLabel("Website oder App", { exact: true })
    .selectOption(otherId);
  await page
    .getByRole("button", { name: "Filter anwenden", exact: true })
    .click();
  await expect(views.getByText("5", { exact: true })).toBeVisible();
  await expect
    .poll(() => requests.some((url) => url.pathname.includes(otherId)))
    .toBe(true);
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
    path: ".runtime/analytics-dashboard-390.png",
    fullPage: true,
  });
  await page.goto(`${routePrefix}/pages?site=${siteId}`);
  await expect(
    page.locator('[data-studio-table="analytics.report"]'),
  ).toBeVisible();
  await page.unroute("**/api/**");
  await fixture(page);
  await page.goto(`${routePrefix}?site=${siteId}`);
  await page
    .locator('[data-widget-id="analytics.pageviews"]')
    .scrollIntoViewIfNeeded();
  await expect(
    page
      .locator('[data-widget-id="analytics.pageviews"]')
      .getByText("0", { exact: true }),
  ).toBeVisible();
});

test("shows unavailable geography, realtime window and refuses explicit unauthorized sites", async ({
  page,
}) => {
  const requests = await fixture(page);
  await page.goto(`${routePrefix}/countries?site=${siteId}`);
  await expect(
    page
      .getByText(
        "Länder und Regionen sind ohne konfigurierte zuverlässige Geodatenquelle nicht verfügbar.",
        { exact: true },
      )
      .first(),
  ).toBeVisible();
  await page.goto(`${routePrefix}/realtime?site=${siteId}`);
  await expect(
    page.getByText("2026-12-16T11:55:00Z – 2026-12-16T12:00:00Z"),
  ).toBeVisible();
  const count = requests.length;
  await page.goto(
    `${routePrefix}/visitors?site=99999999-9999-4999-8999-999999999999`,
  );
  await expect(
    page
      .getByText(
        "Diese Website oder App ist in deiner berechtigten Auswahl nicht verfügbar.",
        { exact: true },
      )
      .last(),
  ).toBeVisible();
  expect(requests.length).toBe(count);
});

test("isolates widget own filters, rejects hidden configured sites and renders optional trusted geography in English", async ({
  page,
}) => {
  const requests = await fixture(page, { studio: true, ownWidget: true });
  await page.goto(
    `${routePrefix}?site=${siteId}&startDate=2026-12-01&endDate=2026-12-02`,
  );
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.pathname.includes(otherId) &&
          url.searchParams.get("startDate") === "2026-10-01",
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.pathname.includes(siteId) &&
          url.searchParams.get("startDate") === "2026-12-01",
      ),
    )
    .toBe(true);
  await page.unroute("**/api/**");
  const deniedRequests = await fixture(page, {
    studio: true,
    deniedWidget: true,
  });
  await page.goto(`${routePrefix}?site=${siteId}`);
  const visitors = page.locator('[data-widget-id="analytics.visitors"]');
  await expect(
    visitors.getByText(
      "Diese Website oder App ist in deiner berechtigten Auswahl nicht verfügbar.",
    ),
  ).toBeVisible();
  expect(deniedRequests.some((url) => url.pathname.includes("99999999"))).toBe(
    false,
  );
  await page.unroute("**/api/**");
  await fixture(page, { locale: "en", knownGeography: true });
  await page.goto(`${routePrefix}/countries?site=${siteId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Countries and regions" }),
  ).toBeVisible();
  await expect(
    page.getByRole("rowheader", { name: "country-0" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Countries and regions are unavailable without a configured reliable geography source.",
      { exact: true },
    ),
  ).toHaveCount(0);
});


test("shows monitored zero and unknown days separately and reads test traffic on explicit selection", async ({ page }) => {
  const requests = await fixture(page, { qualityFixture: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${routePrefix}/data-quality?startDate=2026-12-01&endDate=2026-12-02`);
  await expect(page.getByRole("heading", { name: "Datenqualität", exact: true })).toBeVisible();
  const days = page.getByRole("region", { name: "Tagesabdeckung und Verarbeitung", exact: true }).last();
  await expect(days.getByRole("row", { name: /2026-12-01/ })).toContainText("Überwacht, null Events");
  await expect(days.getByRole("row", { name: /2026-12-02/ })).toContainText("Ohne Nachweis");
  await expect(days.getByRole("row", { name: /2026-12-02/ })).toContainText("Nicht gemessen");
  await expect(page.getByRole("region", { name: "Erfassung und Verarbeitung" })).toContainText("Nicht verfügbar");
  expect(requests.some((url) => url.pathname.endsWith(`/sites/${testSiteId}/data-quality`))).toBe(false);
  await page.getByLabel("Website oder App", { exact: true }).selectOption(testSiteId);
  await page.getByRole("button", { name: "Filter anwenden" }).click();
  await expect.poll(() => requests.some((url) => url.pathname.endsWith(`/sites/${testSiteId}/data-quality`))).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("compares the selected stored organic dataset and opens its archived detail rows", async ({ page }) => {
  const requests = await fixture(page, { qualityFixture: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${routePrefix}/provider-comparison?startDate=2026-12-01&endDate=2026-12-02`);
  await page.getByLabel("Matomo-Datenbestand", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Traffic-Segment", { exact: true }).selectOption("organic_search");
  await page.getByRole("button", { name: "Filter anwenden" }).click();
  const metrics = page.getByRole("region", { name: "Kennzahl", exact: true }).last();
  await expect(metrics.getByRole("row", { name: /Sitzungen/ })).toContainText(/\+26,67/);
  await expect(metrics.getByRole("row", { name: /Seitenaufrufe/ })).toContainText("Nicht gemessen");
  expect(requests.find((url) => url.pathname.endsWith("/provider-comparison"))?.searchParams.get("segment")).toBe("organic_search");
  expect(requests.find((url) => url.pathname.endsWith("/provider-comparison"))?.searchParams.get("externalSiteId")).toBe("2");
  await page.getByRole("button", { name: "Gespeicherte Matomo-Berichte" }).click();
  await expect(page.getByRole("region", { name: "Gespeicherte Matomo-Berichte", exact: true }).last()).toContainText("/familienkalender");
  await page.getByLabel("Berichtsmethode").fill("Actions.getEntryPageUrls");
  await page.getByRole("region", { name: "Gespeicherte Matomo-Berichte" }).first()
    .getByRole("button", { name: "Filter anwenden" }).click();
  await expect.poll(() => requests.some((url) => url.pathname.endsWith("/matomo-reports") && url.searchParams.get("reportMethod") === "Actions.getEntryPageUrls")).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});
