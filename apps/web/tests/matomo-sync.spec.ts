import { expect, test } from "./fixtures";

test("queues a historical Matomo import and displays dated coverage on mobile", async ({
  page,
}) => {
  const id = "matomo-sync-fixture";
  const workspaceId = "marketing-workspace-fixture";
  const prefix = "/api/projects/" + id;
  const requestPath = prefix + "/actions/request-matomo-sync";
  const statusPath = prefix + "/marketing/matomo-sync";
  let queued = false;
  let completed = false;
  const googleReport = "SearchEngineKeywordsPerformance.getKeywordsGoogleWeb";
  const retainedMethods = [
    "VisitsSummary.get",
    "Actions.get",
    "Actions.getEntryPageUrls",
    "Referrers.getSearchEngines",
    "Goals.get",
  ];
  const schedule = {
    enabled: true,
    organicSearch: true,
    connectorId: "fixture-connector",
    siteId: 2,
    siteTimezone: "Europe/Berlin",
    currency: "EUR",
    methods: [...retainedMethods, googleReport],
  };
  await page.setViewportSize({ width: 390, height: 820 });
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === "/api/setup")
      return route.fulfill({ json: { configured: true } });
    if (pathname === "/api/me") {
      return route.fulfill({
        json: {
          user: {
            id: "matomo-owner",
            name: "Matomo Owner",
            email: "owner@example.test",
          },
          projects: [
            {
              id,
              workspaceId,
              name: "FamilyPlan Matomo Fixture",
              language: "de",
              timezone: "Europe/Berlin",
              mode: "observe",
              paused: false,
              generation: 0,
              role: "owner",
            },
          ],
          workspaces: [
            { id: workspaceId, name: "Matomo Fixture", role: "owner" },
          ],
        },
      });
    }
    if (pathname === prefix + "/modules")
      return route.fulfill({
        json: {
          enabled: true,
          modules: [{ id: "marketing", enabled: true, access: "owner" }],
          features: {},
        },
      });
    if (pathname === prefix + "/connectors")
      return route.fulfill({
        json: {
          items: [
            {
              id: "fixture-connector",
              data: {
                provider: "matomo",
                status: "read_verified",
                siteId: "2",
                baseUrl: "https://analytics.example.test",
              },
            },
          ],
        },
      });
    if (pathname === prefix + "/matomo_schedules")
      return route.fulfill({
        json: { items: [{ id: "fixture-schedule", data: schedule }] },
      });
    if (pathname === prefix + "/actions/configure-matomo-schedule")
      return route.fulfill({ json: { id: "fixture-schedule" } });
    if (pathname === statusPath) {
      const days = Number(searchParams.get("days") ?? 28);
      const stream = {
        importedDays: ["2026-11-26", "2026-11-27"],
        missingDays: ["2026-11-28"],
      };
      return route.fulfill({
        json: {
          configured: true,
          lastSuccessfulSyncAt: completed ? "2026-11-30T18:00:00Z" : null,
          run: queued
            ? {
                status: "queued",
                processedReports: 0,
                totalReports: 365,
                importedReports: 0,
                skippedReports: 0,
                failedReports: 0,
                finishedAt: null,
                window: { startDate: "2025-11-30", endDate: "2026-11-29" },
                error: null,
              }
            : {
                status: completed ? "succeeded" : "partial",
                processedReports: completed ? 280 : 308,
                totalReports: completed ? 280 : 308,
                importedReports: completed ? 0 : 222,
                skippedReports: completed ? 280 : 58,
                failedReports: completed ? 0 : 28,
                finishedAt: "2026-11-30T16:58:06Z",
                window: { startDate: "2026-11-02", endDate: "2026-11-29" },
                error: completed ? null : "MATOMO_REPORT_UNAVAILABLE",
              },
          coverage: {
            siteId: 2,
            expectedDays: days,
            all: stream,
            organic: stream,
            organicGoals: {
              startDate: "2026-11-30",
              endDate: "2026-11-30",
              expectedDays: 1,
              goals: [
                {
                  id: 1,
                  name: "Familie angelegt",
                  visits: 8,
                  convertedVisits: 1,
                  rate: 0.125,
                  coveredDays: 1,
                },
                {
                  id: 13,
                  name: "Web-Abo in Testphase",
                  visits: 8,
                  convertedVisits: 0,
                  rate: 0,
                  coveredDays: 1,
                },
              ],
            },
          },
        },
      });
    }
    if (pathname === requestPath) {
      queued = true;
      return route.fulfill({
        json: { id: "synthetic-matomo-run", status: "queued" },
      });
    }
    if (pathname === prefix + "/marketing/matomo-trend")
      return route.fulfill({ json: { items: [], truncated: false } });
    if (pathname === "/api/management/capabilities")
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
              id,
              workspaceId,
              name: "FamilyPlan Matomo Fixture",
              role: "owner",
              capabilities: ["project.overview", "project.modules"],
            },
          ],
        },
      });
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });

  await page.goto(`/p/${id}/marketing/analytics`);
  const panel = page.getByRole("region", { name: "Matomo-Synchronisierung" });
  await expect(
    panel.getByRole("row", { name: /Familie angelegt/ }),
  ).toContainText(/12,5\s*%/);
  await expect(
    panel.getByRole("row", { name: /Web-Abo in Testphase/ }),
  ).toContainText(/0\s*%/);
  await expect(panel.getByRole("status")).toHaveText(
    "Mit Lücken abgeschlossen",
  );
  await expect(
    panel.getByText("308 von 308 Berichtsschritten verarbeitet"),
  ).toBeVisible();
  for (const [label, value] of [
    ["Erfolgreich importiert", "222"],
    ["Bereits vorhanden", "58"],
    ["Fehlgeschlagen", "28"],
  ]) {
    await expect(
      panel.locator("dl > div").filter({ hasText: label }).locator("dd"),
    ).toHaveText(value);
  }
  await expect(
    panel.getByText("Zeitraum dieses Laufs · 2026-11-02 – 2026-11-29"),
  ).toBeVisible();
  await expect(
    panel.getByText(/Noch kein vollständig erfolgreicher Lauf/),
  ).toBeVisible();
  await panel.getByText("Technische Fehlerdetails").focus();
  await page.keyboard.press("Enter");
  await expect(
    panel.getByText("MATOMO_REPORT_UNAVAILABLE", { exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 761, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 390, height: 820 });
  await page.getByRole("button", { name: "Automatischer Abruf" }).click();
  const scheduleDialog = page.getByRole("dialog", {
    name: "Matomo automatisch abrufen",
  });
  await expect(
    scheduleDialog.getByRole("checkbox", { name: /Google/ }),
  ).toHaveCount(0);
  await expect(
    scheduleDialog.getByRole("checkbox", {
      name: "Einstiegsseiten",
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    scheduleDialog.getByRole("checkbox", {
      name: "Suchmaschinen",
      exact: true,
    }),
  ).toBeChecked();
  const configured = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname ===
      prefix + "/actions/configure-matomo-schedule",
  );
  await scheduleDialog
    .getByRole("button", { name: "Speichern", exact: true })
    .click();
  const saved = (await configured).postDataJSON();
  expect(saved).toEqual({
    ...schedule,
    methods: expect.arrayContaining(retainedMethods),
  });
  expect(saved.methods).toHaveLength(retainedMethods.length);
  expect(saved.methods).not.toContain(googleReport);
  await expect(scheduleDialog).not.toBeVisible();
  await expect(
    panel.getByText("Organische Suchbesuche · 2 von 28 Tagen importiert"),
  ).toBeVisible();
  await panel
    .getByText("Organische Suchbesuche · 2 von 28 Tagen importiert")
    .click();
  const organic = panel
    .locator("details")
    .filter({ hasText: "Organische Suchbesuche" });
  await expect(organic.getByText("Fehlende Tage · 2026-11-28")).toBeVisible();
  await panel.getByRole("button", { name: "Synchronisierung starten" }).click();
  const dialog = page.getByRole("dialog", { name: "Matomo synchronisieren" });
  await dialog.getByLabel("Importmodus").selectOption("historical");
  await dialog.getByLabel("Historischer Zeitraum").selectOption("365");
  const posted = page.waitForRequest(
    (request) => new URL(request.url()).pathname === requestPath,
  );
  await dialog.getByRole("button", { name: "Import einplanen" }).click();
  expect((await posted).postDataJSON()).toEqual({
    mode: "historical",
    days: 365,
  });
  await expect(panel.getByRole("status")).toHaveText("In Warteschlange");
  await expect(
    panel.getByRole("button", { name: "Synchronisierung starten" }),
  ).toBeDisabled();
  for (const width of [320, 390, 761, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  queued = false;
  completed = true;
  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Abgeschlossen");
  await expect(
    panel.getByText("280 von 280 Berichtsschritten verarbeitet"),
  ).toBeVisible();
  await expect(
    panel
      .locator("dl > div")
      .filter({ hasText: "Fehlgeschlagen" })
      .locator("dd"),
  ).toHaveText("0");
  await expect(panel.getByText("Technische Fehlerdetails")).toHaveCount(0);
  await expect(
    panel.getByText(/Noch kein vollständig erfolgreicher Lauf/),
  ).toHaveCount(0);
});
