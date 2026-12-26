import { test, expect, type Page } from "./fixtures";
import {
  analyticsImportsTable,
  analyticsHistoryTable,
  analyticsComparisonTable,
} from "../../../packages/studio/src/table-references";
const projectId = "11111111-1111-4111-8111-111111111111",
  siteId = "33333333-3333-4333-8333-333333333333",
  connectionId = "44444444-4444-4444-8444-444444444444",
  goalId = "55555555-5555-4555-8555-555555555555",
  importId = "66666666-6666-4666-8666-666666666666";
const prefix = `/api/projects/${projectId}`,
  base = `${prefix}/analytics/sites/${siteId}`,
  path = `/p/${projectId}/analytics/imports`;
async function fixture(
  page: Page,
  {
    viewer = false,
    locale = "de",
    seven = false,
    stale = false,
    existing = false,
    productionAcceptance = "unconfigured",
  } = {},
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
    trackingId: "oa_import_fixture_123456",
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
  const source = {
    binding: { connectionId, siteId: "3" },
    label: "Matomo Familienkalender",
    version: 2,
    timezones: ["Europe/Berlin"],
    goals: [{ externalGoalId: "7", label: "Registrierung" }],
    warnings: [],
  };
  let run: any = existing ? makeRun() : null;
  let selection: any = null;
  let selectionVersion = 1;
  function makeRun() {
    return {
      id: importId,
      version: 1,
      siteId,
      status: "failed",
      spec: {
        id: importId,
        connectionId,
        externalSiteId: "3",
        metricDefinition: "matomo-import-v1",
        timezone: "Europe/Berlin",
        startDate: "2026-12-01",
        endDate: "2026-12-07",
        targetConfigVersion: 1,
        reports: ["daily"],
        goalMappings: [],
      },
      progress: {
        checkpoint: 1,
        processedRows: 20,
        appliedRows: 20,
        unchangedRows: 0,
        staleRows: 0,
        totalRows: 60,
      },
      error: "IMPORT_INTERRUPTED",
      createdAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
      canRetry: true,
    };
  }
  await page.addInitScript(
    (locale) => localStorage.setItem("orbit.locale", locale),
    locale,
  );
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname,
      method = req.method(),
      body = req.postData() ? req.postDataJSON() : null;
    requests.push({ url, method, body });
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    if (p === "/api/setup") return json({ configured: true });
    if (p === "/api/me")
      return json({
        user: {
          id: "synthetic",
          name: "Migration QA",
          email: "qa@example.test",
        },
        account: true,
        projects: [
          {
            id: projectId,
            workspaceId: "22222222-2222-4222-8222-222222222222",
            name: "Migration QA",
            timezone: "Europe/Berlin",
            language: locale,
            role,
            mode: "observe",
            paused: false,
            generation: 0,
          },
        ],
        workspaces: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            name: "Migration QA",
            role,
          },
        ],
      });
    if (p === `${prefix}/modules`)
      return json({
        enabled: true,
        modules: [{ id: "analytics", enabled: true, access: role }],
        features: { studioTables: true },
      });
    if (p === "/api/management/capabilities")
      return json({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: [],
      });
    if (p === `${prefix}/analytics/sites`)
      return json({ sites: [site], canManage: !viewer, collectorUrl: null });
    if (p === `${base}/imports/sources`)
      return viewer
        ? json({ error: { code: "FORBIDDEN" } }, 403)
        : json({ sources: [source] });
    if (p === `${base}/conversion-config`)
      return json({
        site,
        canManage: !viewer,
        goals: [
          {
            id: goalId,
            revision: 2,
            name: "Registrierung",
            kind: "event",
            match: "signup",
            category: "registration",
            enabled: true,
            requireServer: true,
          },
        ],
        funnels: [],
      });
    if (p === `${base}/imports/preview`)
      return json({
        fingerprint: "a".repeat(64),
        input: body,
        source,
        target: { id: siteId, name: site.name, configVersion: 1 },
        coverage: {
          totalRows: 60,
          previewRows: 20,
          missingDays: ["2026-12-03"],
        },
        warnings: ["SOURCE_COVERAGE_PARTIAL"],
      });
    if (p === `${base}/imports`) {
      if (method === "POST") {
        if (stale) {
          stale = false;
          return json({ error: { code: "IMPORT_PREVIEW_CHANGED" } }, 409);
        }
        run = makeRun();
        run.spec = {
          ...run.spec,
          startDate: body.startDate,
          endDate: body.endDate,
          reports: body.reports,
          goalMappings: body.goalMappings,
        };
        return json(run, 201);
      }
      return json({ imports: run ? [run] : [], canManage: !viewer });
    }
    if (p === `${base}/imports/${importId}`)
      return run ? json(run) : json({ error: { code: "NOT_FOUND" } }, 404);
    if (p === `${base}/imports/${importId}/retry`) {
      run = {
        ...run,
        version: 2,
        status: "completed",
        canRetry: false,
        error: null,
        progress: {
          ...run.progress,
          checkpoint: 2,
          processedRows: 60,
          appliedRows: 60,
        },
      };
      return json(run);
    }
    if (p === `${base}/history`) {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const rows = Array.from(
        { length: Math.min(50, 60 - offset) },
        (_, i) => ({
          source: "matomo-import",
          connectionId,
          externalSiteId: "3",
          report: "daily",
          reportMethod: "VisitsSummary.get",
          date: "2026-12-01",
          rowKey: `row${offset + i}`,
          label: `https://example.test/wochenkalender/${offset + i}`,
          segment: "all",
          metrics: {
            pageviews: 12,
            sessions: 7,
            visitors: 5,
            conversions: null,
          },
          sourceReceivedAt: "2026-12-08T10:00:00Z",
          complete: false,
          limitations: ["SOURCE_COVERAGE_PARTIAL"],
          metricDefinition: "matomo-import-v1",
          timezone: "Europe/Berlin",
          goalMapping: null,
          correctionVersion: 1,
          importId,
          importedAt: "2026-12-08T10:01:00Z",
        }),
      );
      return json({
        source: "matomo-import",
        metricDefinition: "matomo-import-history-v1",
        rows,
        totalRows: 60,
        dataThrough: "2026-12-08T10:00:00Z",
        quality: {
          status: "partial",
          reasons: [
            "IMPORTED_AGGREGATES_NOT_NATIVE_EVENTS",
            "DAILY_UNIQUES_NOT_ADDITIVE",
          ],
          missingDays: ["2026-12-03"],
        },
        period: {
          startDate: url.searchParams.get("startDate"),
          endDate: url.searchParams.get("endDate"),
        },
      });
    }
    if (p === `${base}/comparison`) {
      const startDate = url.searchParams.get("startDate")!,
        endDate = url.searchParams.get("endDate")!;
      const days = Array.from({ length: 7 }, (_, i) => ({
        date: new Date(Date.parse(startDate) + i * 86400000)
          .toISOString()
          .slice(0, 10),
        closed: true,
        comparable: seven || i < 6,
        reasons:
          i === 6 && !seven
            ? [
                "MATOMO_COVERAGE_NOT_CONFIRMED",
                "MATOMO_CLOSED_DAY_FETCH_UNCONFIRMED",
              ]
            : [],
        native: {
          pageviews: 10,
          sessions: null,
          visitors: null,
          conversions: null,
          dataThrough: "2026-12-15T12:00:00Z",
          quality: {
            status: "partial",
            reasons: ["VISITOR_IDENTIFIERS_INCOMPLETE"],
          },
        },
        matomo: {
          pageviews: 12,
          sessions: 7,
          visitors: 5,
          conversions: null,
          dataThrough: "2026-12-15T13:00:00Z",
          metricDefinition: "matomo-import-v1",
        },
        delta: {
          pageviews: { absolute: -2, relative: -1 / 6 },
          sessions: null,
          visitors: null,
          conversions: null,
        },
      }));
      return json({
        site,
        importId,
        period: { startDate, endDate, timezone: "Europe/Berlin" },
        source: "orbit-native-vs-matomo",
        metricDefinition: "orbit-provider-comparison-v1",
        fingerprint: "b".repeat(64),
        days,
        gate: {
          requiredDays: 7,
          observedComparableDays: seven ? 7 : 6,
          consecutiveDays: seven ? 7 : 6,
          minimumWindowMet: seven,
          providerSwitchApproved: false,
        },
        reasons: ["SOURCE_DEFINITIONS_PRESERVED"],
      });
    }
    if (p === `${base}/production-acceptance`)
      return json({
        configured: true,
        version: selectionVersion,
        pilot: { active: true },
        latest: {
          ready: productionAcceptance === "ready",
          fingerprint: "e".repeat(64),
          startDate: "2026-12-10",
          endDate: "2026-12-23",
        },
      });
    if (p === `${base}/provider-selection`) {
      if (method === "PUT") {
        selection = body.selection;
        selectionVersion++;
      }
      return json({
        siteId,
        version: selectionVersion,
        selection,
        canManage: !viewer,
        acceptanceRequired: productionAcceptance !== "unconfigured",
        review: null,
      });
    }
    for (const table of [
      analyticsImportsTable,
      analyticsHistoryTable,
      analyticsComparisonTable,
    ]) {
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
    return json({ error: { code: "NOT_FOUND" } }, 404);
  });
  return { requests };
}

test("previews an explicit mapped source, rejects stale preview, resumes a failed run and preserves imported provenance", async ({
  page,
}) => {
  const state = await fixture(page, { stale: true });
  await page.goto(path);
  await page.getByLabel("Native Zielwebsite oder App").selectOption(siteId);
  await page
    .getByLabel("Bestehende Matomo-Verbindung · Matomo-Site-ID", {
      exact: true,
    })
    .first()
    .selectOption(`${connectionId}:3`);
  await page
    .getByRole("button", { name: "Ziel zuordnen", exact: true })
    .click();
  await page.getByLabel("Matomo-Ziel-ID 1").selectOption("7");
  await page
    .getByLabel("Natives Ziel und Version 1")
    .selectOption(`${goalId}:2`);
  await page
    .getByRole("button", { name: "Import prüfen", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Importvorschau" }),
  ).toBeVisible();
  expect(
    state.requests.filter(
      (req) => req.method === "POST" && req.url.pathname.endsWith("/imports"),
    ),
  ).toHaveLength(0);
  await page.getByRole("button", { name: "Diesen Import starten" }).click();
  await expect(
    page.getByText("Quelle oder Konfiguration haben sich geändert.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Diesen Import starten" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Import prüfen", exact: true })
    .click();
  await page.getByRole("button", { name: "Diesen Import starten" }).click();
  await expect(
    page.getByRole("button", { name: "Ab Prüfpunkt fortsetzen" }),
  ).toBeVisible();
  const create = state.requests
    .filter(
      (req) => req.method === "POST" && req.url.pathname.endsWith("/imports"),
    )
    .at(-1)!;
  expect(create.body).toMatchObject({
    connectionId,
    matomoSiteId: "3",
    timezone: "Europe/Berlin",
    fingerprint: "a".repeat(64),
    goalMappings: [
      { externalGoalId: "7", nativeGoalId: goalId, nativeGoalRevision: 2 },
    ],
  });
  await page.getByRole("button", { name: "Ab Prüfpunkt fortsetzen" }).click();
  await expect
    .poll(() =>
      state.requests.some(
        (req) => req.url.pathname.endsWith("/retry") && req.body.version === 1,
      ),
    )
    .toBe(true);
  await expect(
    page.locator('[data-studio-table="analytics.history"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-studio-table="analytics.comparison"]'),
  ).toBeVisible();
  await expect(
    page.getByText("Vergleichsevidenz unvollständig", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.locator('#primary-provider option[value="native"]'),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Nächste Seite", exact: true })
    .click();
  await expect
    .poll(() =>
      state.requests.some(
        (req) =>
          req.url.pathname.endsWith("/history") &&
          req.url.searchParams.get("offset") === "50",
      ),
    )
    .toBe(true);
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
      path: `.runtime/analytics-imports-${width}.png`,
      fullPage: true,
    });
    if (width === 2560) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: ".runtime/analytics-imports-desktop.png" });
    }
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: ".runtime/analytics-imports-dark-320.png" });
});
test("requires explicit reviewed native selection and permits authorized Matomo rollback without disabling collection", async ({
  page,
}) => {
  const state = await fixture(page, {
    existing: true,
    seven: true,
    locale: "en",
  });
  await page.goto(`${path}?site=${siteId}`);
  await page.getByRole("button", { name: `Inspect run: ${importId}` }).click();
  await expect(
    page.getByText("Comparison evidence available for review", { exact: true }),
  ).toBeVisible();
  expect(state.requests.filter((req) => req.method === "PUT")).toHaveLength(0);
  await page
    .getByLabel("Primary analytics provider", { exact: true })
    .selectOption("native");
  const save = page.getByRole("button", {
    name: "Save provider selection",
    exact: true,
  });
  await expect(save).toBeDisabled();
  await page
    .getByLabel("I have reviewed the displayed comparison", { exact: false })
    .check();
  const selected = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${base}/provider-selection` &&
      response.request().method() === "GET",
  );
  await save.click();
  await selected;
  await expect
    .poll(() => state.requests.filter((req) => req.method === "PUT").length)
    .toBe(1);
  expect(
    state.requests.find((req) => req.method === "PUT")?.body,
  ).toMatchObject({
    version: 1,
    selection: { provider: "native", siteId },
    review: { importId, fingerprint: "b".repeat(64), acknowledged: true },
  });
  await page
    .getByLabel("Primary analytics provider", { exact: true })
    .selectOption("matomo");
  await page
    .getByLabel("Existing Matomo connection · Matomo site ID", { exact: true })
    .last()
    .selectOption(`${connectionId}:3`);
  await save.click();
  await expect
    .poll(() => state.requests.filter((req) => req.method === "PUT").length)
    .toBe(2);
  expect(
    state.requests.filter((req) => req.method === "PUT").at(-1)?.body.selection,
  ).toEqual({ provider: "matomo", connectionId, siteId: "3" });
  await expect(
    page.getByText("Matomo keeps collecting", { exact: false }),
  ).toBeVisible();
});
test("keeps viewer history read-only and refuses an explicit unauthorized native target", async ({
  page,
}) => {
  const state = await fixture(page, { viewer: true, existing: true });
  await page.goto(`${path}?site=${siteId}`);
  await expect(
    page.getByText("Du kannst die Importhistorie lesen.", { exact: false }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Importlauf prüfen: ${importId}` })
    .click();
  await expect(
    page.getByRole("heading", { name: "Importierte Historie", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import prüfen", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Ab Prüfpunkt fortsetzen" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Provider-Auswahl speichern" }),
  ).toHaveCount(0);
  expect(
    state.requests.some((req) => req.url.pathname.endsWith("/imports/sources")),
  ).toBe(false);
  const previous = state.requests.length;
  await page.goto(`${path}?site=99999999-9999-4999-8999-999999999999`);
  await expect(
    page.getByRole("heading", { name: "Importläufe", exact: true }),
  ).toHaveCount(0);
  expect(
    state.requests
      .slice(previous)
      .some((req) => req.url.pathname.includes("/sites/99999999")),
  ).toBe(false);
});

test("uses AP05 evidence in the protected provider selection", async ({
  page,
}) => {
  const state = await fixture(page, {
    existing: true,
    productionAcceptance: "ready",
    locale: "en",
  });
  await page.goto(`${path}?site=${siteId}`);
  await expect(
    page.getByText("AP05 acceptance passed", { exact: false }),
  ).toBeVisible();
  await page
    .getByLabel("Primary analytics provider", { exact: true })
    .selectOption("native");
  const save = page.getByRole("button", {
    name: "Save provider selection",
    exact: true,
  });
  await expect(save).toBeDisabled();
  await page
    .getByLabel("I have reviewed AP05 acceptance", { exact: false })
    .check();
  await save.click();
  await expect
    .poll(
      () =>
        state.requests.filter(
          (req) =>
            req.method === "PUT" &&
            req.url.pathname === `${base}/provider-selection`,
        ).length,
    )
    .toBe(1);
  const selected = state.requests.find(
    (req) =>
      req.method === "PUT" && req.url.pathname === `${base}/provider-selection`,
  );
  expect(selected?.body).toEqual({
    version: 1,
    selection: { provider: "native", siteId },
    productionAcceptance: { fingerprint: "e".repeat(64), acknowledged: true },
  });
});
