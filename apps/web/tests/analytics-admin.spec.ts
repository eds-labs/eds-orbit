import { test, expect, type Page } from "./fixtures";
import type { AnalyticsSite } from "../src/modules/analytics/api";

// Real Orbit shell and native analytics UI; API/auth responses are synthetic.
// This suite validates UI behavior only, not server authorization or delivery.
const projectId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const base = `/api/projects/${projectId}/analytics`;
async function fixture(
  page: Page,
  {
    viewer = false,
    locale = "de",
    empty = false,
    stale = false,
    enabled = true,
  } = {},
) {
  const requests: {
    method: string;
    path: string;
    body: Record<string, unknown>;
  }[] = [];
  let conflict = false;
  let sites: AnalyticsSite[] = empty
    ? []
    : [
        {
          id: "33333333-3333-4333-8333-333333333333",
          name: "Familienorganisation und gemeinsamer Wochenkalender",
          kind: "website",
          trackingId: "oa_synthetic_site_1234567890",
          allowedOrigins: ["https://analytics.example.test"],
          timezone: "Europe/Berlin",
          enabled,
          consentRequired: true,
          retentionDays: 90,
          version: 1,
          sync: {
            state: "pending",
            lastSyncedAt: null,
            validUntil: stale ? "2000-01-01T00:00:00Z" : null,
            error: null,
          },
          serverCredentialConfigured: false,
        },
      ];
  await page.addInitScript(
    (locale) => localStorage.setItem("orbit.locale", locale),
    locale,
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() : {};
    const json = (value: unknown, status = 200) =>
      route.fulfill({ json: value, status });
    const role = viewer ? "viewer" : "owner";
    if (path === "/api/setup") return json({ configured: true });
    if (path === "/api/me")
      return json({
        user: {
          id: "synthetic-owner",
          name: "Analytics QA",
          email: "analytics@example.test",
        },
        projects: [
          {
            id: projectId,
            workspaceId,
            name: "Analytics QA",
            language: locale,
            timezone: "Europe/Berlin",
            mode: "observe",
            paused: false,
            generation: 0,
            role,
          },
        ],
        workspaces: [{ id: workspaceId, name: "Analytics QA", role }],
        account: true,
      });
    if (path === `/api/projects/${projectId}/modules`)
      return json({
        enabled: true,
        modules: [{ id: "analytics", enabled: true, access: role }],
        features: {},
      });
    if (path === "/api/management/capabilities")
      return json({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: [],
      });
    if (path.startsWith(base)) requests.push({ path, method, body });
    if (path === `${base}/sites` && method === "GET")
      return json({
        sites,
        canManage: !viewer,
        collectorUrl: "https://collector.example.test",
      });
    if (path.endsWith("/tracking-code"))
      return json({
        trackingId: sites[0].trackingId,
        collectorUrl: "https://collector.example.test",
        sdkUrl: "https://collector.example.test/sdk/orbit-analytics.js",
        example: `import { createAnalytics } from 'https://collector.example.test/sdk/orbit-analytics.js';\nconst analytics = createAnalytics({ endpoint: 'https://collector.example.test', trackingId: '${sites[0].trackingId}' });\n// Connect your consent manager.`,
        consentRequired: true,
      });
    if (method !== "GET" && path.startsWith(base) && viewer)
      return json({ error: { code: "FORBIDDEN" } }, 403);
    if (path === `${base}/sites` && method === "POST") {
      const created = {
        ...body,
        id: "44444444-4444-4444-8444-444444444444",
        trackingId: "oa_created_site_1234567890",
        version: 1,
        serverCredentialConfigured: false,
        sync: {
          state: "pending",
          lastSyncedAt: null,
          validUntil: null,
          error: null,
        },
      } as AnalyticsSite;
      sites.push(created);
      return json(created, 201);
    }
    if (path.endsWith("/server-credential")) {
      const site = sites.find((item) => path.includes(item.id))!;
      site.version++;
      site.serverCredentialConfigured = method === "POST";
      return json({
        site,
        ...(method === "POST"
          ? { secret: "synthetic-once-only-server-token" }
          : {}),
      });
    }
    if (method === "PATCH") {
      if (conflict)
        return json({ error: { code: "ANALYTICS_VERSION_CONFLICT" } }, 409);
      const site = sites.find((item) => path.endsWith(item.id))!;
      Object.assign(site, body, { version: site.version + 1 });
      return json(site);
    }
    return json({ error: { code: "NOT_FOUND" } }, 404);
  });
  return {
    requests,
    conflict: (value: boolean) => {
      conflict = value;
    },
  };
}

test("manages synthetic sites, credentials and responsive native shell", async ({
  page,
}) => {
  const { requests } = await fixture(page);
  await page.goto(`/p/${projectId}/analytics/sites`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Websites und Apps" }),
  ).toBeVisible();
  await expect(
    page.getByText("Synchronisation ausstehend", { exact: true }),
  ).toBeVisible();
  for (const width of [2560, 1280, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByLabel("Website oder App", { exact: true }),
    ).toBeVisible();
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
      path: `.runtime/analytics-ui-${width}.png`,
      fullPage: true,
    });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: ".runtime/analytics-ui-dark-390.png",
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page
    .getByRole("button", { name: "Einstellungen bearbeiten", exact: true })
    .click();
  await page.getByLabel("Aufbewahrung in Tagen").fill("30");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gespeichert" }),
  ).toBeVisible();
  expect(
    requests.find((request) => request.method === "PATCH")?.body,
  ).toMatchObject({ version: 1, retentionDays: 30, consentRequired: true });
  await page
    .getByRole("button", {
      name: "Server-Zugangsschlüssel erstellen",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("synthetic-once-only-server-token", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "synthetic-once-only",
  );
  await page
    .getByRole("button", { name: "Zugangsschlüssel ausblenden", exact: true })
    .click();
  await expect(
    page.getByText("synthetic-once-only-server-token", { exact: true }),
  ).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", {
      name: "Server-Zugangsschlüssel widerrufen",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Gewünschter Zustand: kein Server-Zugangsschlüssel", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Website oder App hinzufügen", exact: true })
    .click();
  await page
    .getByLabel("Name", { exact: true })
    .fill("Mobile Familienplan-App");
  await page.getByLabel("Typ", { exact: true }).selectOption("app");
  await page.getByLabel("Erlaubte Ursprünge").fill("https://app.example.test");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Mobile Familienplan-App" }),
  ).toBeVisible();
  expect(
    requests.find(
      (request) => request.method === "POST" && request.path.endsWith("/sites"),
    )?.body,
  ).toMatchObject({ kind: "app", enabled: false, consentRequired: true });
});

test("preserves draft on save conflict and exposes viewer read-only state", async ({
  page,
}) => {
  const state = await fixture(page, { locale: "en" });
  await page.goto(`/p/${projectId}/analytics/privacy`);
  await page
    .getByRole("button", { name: "Edit settings", exact: true })
    .click();
  await page.getByLabel("Name", { exact: true }).fill("Unsaved name");
  state.conflict(true);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "could not be saved" }),
  ).toContainText("could not be saved");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Unsaved name",
  );
  await page
    .getByRole("button", { name: "Reload saved version", exact: true })
    .click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Familienorganisation und gemeinsamer Wochenkalender",
  );
  await page.getByLabel("Name", { exact: true }).fill("Another unsaved change");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page.unroute("**/api/**");
  await fixture(page, { viewer: true, locale: "en" });
  await page.reload();
  await expect(
    page.getByText("You can view this configuration.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit settings", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Issue server credential", exact: true }),
  ).toHaveCount(0);
});

test("shows an overdue configuration warning and pending disable without claiming capture has stopped", async ({
  page,
}) => {
  await fixture(page, { stale: true, enabled: false });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/p/${projectId}/analytics/sites`);
  await expect(
    page.getByText("Konfigurationsprüfung überfällig", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Erfassung gewünscht: deaktiviert", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Erfassung deaktiviert", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Nächste Konfigurationsprüfung erwartet", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Ist Orbit Core nicht verfügbar", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: ".runtime/analytics-ui-stale-390.png",
    fullPage: true,
  });
});


test("links a separate internal test site without changing the existing measurement configuration", async ({ page }) => {
  const { requests } = await fixture(page);
  await page.goto(`/p/${projectId}/analytics/sites`);
  await page.getByRole("button", { name: "Website oder App hinzufügen", exact: true }).click();
  const form = page.getByRole("form", { name: "Website oder App hinzufügen" });
  await form.getByLabel("Name", { exact: true }).fill("Interne Abnahme");
  await form.getByLabel("Traffic-Bestand").selectOption("test");
  await form.getByLabel("Art des Testbestands").selectOption("internal");
  await form.getByLabel("Verknüpfte reguläre Website").selectOption({ index: 1 });
  await form.getByLabel("Erlaubte Ursprünge").fill("https://qa.example.test");
  await form.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Gespeichert" })).toBeVisible();
  expect(requests.find((request) => request.method === "POST")?.body).toMatchObject({
    trafficClass: "test",
    testKind: "internal",
    measurementSiteId: "33333333-3333-4333-8333-333333333333",
    allowedOrigins: ["https://qa.example.test"],
    consentRequired: true,
    enabled: false,
  });
  await expect(page.getByRole("region", { name: "Interne Abnahme" })).toContainText("Interner QA-Traffic");
  await page.getByRole("button", { name: "Einstellungen bearbeiten", exact: true }).click();
  await expect(page.getByLabel("Traffic-Bestand")).toHaveCount(0);
});
