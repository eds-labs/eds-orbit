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
    if (pathname === statusPath) {
      const days = Number(searchParams.get("days") ?? 28);
      const stream = {
        importedDays: ["2026-11-26", "2026-11-27"],
        missingDays: ["2026-11-28"],
      };
      return route.fulfill({
        json: {
          configured: true,
          lastSuccessfulSyncAt: "2026-11-30T08:00:00Z",
          run: queued
            ? {
                status: "queued",
                processedReports: 0,
                totalReports: 365,
                failedReports: 0,
                error: null,
              }
            : null,
          coverage: {
            siteId: 2,
            expectedDays: days,
            all: stream,
            organic: stream,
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
  await expect(panel.getByRole("status")).toHaveText(
    "In Warteschlange · 0 / 365",
  );
  await expect(
    panel.getByRole("button", { name: "Synchronisierung starten" }),
  ).toBeDisabled();
  for (const width of [320, 390, 761, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
});
