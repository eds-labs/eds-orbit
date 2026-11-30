import { expect, test } from "./fixtures";

test("explains provider failures and keeps their timestamps readable on narrow screens", async ({
  page,
}) => {
  const id = "provider-notices-fixture";
  const workspaceId = "marketing-workspace-fixture";
  const prefix = "/api/projects/" + id;
  const notices = [
    ["SEO_PROVIDER_RATE_LIMITED", "SEO-Anfragelimit erreicht"],
    ["SEO_GOOGLE_REQUEST_FAILED", "Search-Console-Abfrage fehlgeschlagen"],
    ["MATOMO_SCHEDULED_IMPORT_FAILED", "Matomo-Import fehlgeschlagen"],
  ] as const;
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/setup")
      return route.fulfill({ json: { configured: true } });
    if (pathname === "/api/me")
      return route.fulfill({
        json: {
          user: {
            id: "notice-owner",
            name: "Owner",
            email: "owner@example.test",
          },
          projects: [
            {
              id,
              workspaceId,
              name: "Marketing Fixture",
              language: "de",
              timezone: "Europe/Berlin",
              mode: "observe",
              paused: false,
              generation: 0,
              role: "owner",
            },
          ],
          workspaces: [
            { id: workspaceId, name: "Marketing Fixture", role: "owner" },
          ],
        },
      });
    if (pathname === prefix + "/modules")
      return route.fulfill({
        json: {
          enabled: true,
          modules: [{ id: "marketing", enabled: true, access: "owner" }],
          features: {},
        },
      });
    if (pathname === prefix + "/exceptions")
      return route.fulfill({
        json: {
          items: notices.map(([code], index) => ({
            id: "notice-" + index,
            kind: "exceptions",
            version: 1,
            data: {
              code,
              status: "open",
              count: 2,
              lastSeenAt: "2026-11-30T08:00:00.000Z",
            },
          })),
        },
      });
    if (pathname === prefix + "/marketing/matomo-sync")
      return route.fulfill({ json: { configured: false } });
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });

  await page.goto(`/p/${id}/approvals`);
  await expect(
    page.getByRole("heading", { name: "Freigaben", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    for (const [code, title] of notices) {
      const alert = page.locator(".alert-warning").filter({
        has: page.getByText(title, { exact: true }),
      });
      const heading = alert.getByText(title, { exact: true });
      const date = alert.getByText(/^Zuletzt/);
      await expect(date).toBeVisible();
      const headingBox = (await heading.boundingBox())!;
      const dateBox = (await date.boundingBox())!;
      expect(dateBox.y).toBeGreaterThan(headingBox.y + headingBox.height);
      expect(Math.abs(dateBox.x - headingBox.x)).toBeLessThan(1);
      await expect(alert.getByText(code, { exact: true })).toBeHidden();
      const diagnostics = alert.getByText("Technische Details", {
        exact: true,
      });
      await diagnostics.click();
      await expect(alert.getByText(code, { exact: true })).toBeVisible();
      await diagnostics.click();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await expect(
    page.getByRole("link", { name: "Betrieb öffnen" }).first(),
  ).toHaveAttribute("href", `/p/${id}/operations`);
  await page
    .getByRole("link", { name: "Matomo-Synchronisierung öffnen" })
    .click();
  await expect(page).toHaveURL(`/p/${id}/marketing/analytics#matomo-sync`);
  await expect(page.locator("#matomo-sync")).toBeVisible();
});
