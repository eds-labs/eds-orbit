import { expect, test, type Page } from "./fixtures";
import {
  seoDashboardWidgetIds,
  standardDashboardLayout,
} from "../../../packages/studio/src/dashboard";

const projectId = "synthetic-strategy-project";
const workspaceId = "synthetic-strategy-org";
const websiteId = "synthetic-strategy-website";
const anotherSite = "second-strategy-website";
const websiteName = "Familienorganisation und gemeinsamer Wochenkalender";
const project = `/p/${projectId}`;
const seo = `/api/projects/${projectId}/seo`;
const strategy = `${seo}/strategy`;
const site = `${seo}/websites/${websiteId}`;
const now = "2026-12-10T12:00:00.000Z";
const period = { startDate: "2026-11-11", endDate: "2026-12-08" };
const origin = "https://strategy.example.test";
const roleOwner = "synthetic-seo-owner";
const fullCoverage = { expectedDays: 28, importedDays: 28, missingDays: [] };

type Request = { path: string; method: string; data?: Record<string, unknown> };

async function fixture(
  page: Page,
  { viewer = false, studio = false, cms = false, work = false } = {},
) {
  const role = viewer ? "viewer" : "owner";
  const requests: Request[] = [];
  let goals: Record<string, unknown>[] = [];
  let mappings: Record<string, unknown>[] = [];
  let measures: Record<string, unknown>[] = [];
  let automation: Record<string, unknown>[] = [];
  let content = {
    currentVersion: 0,
    document: {} as Record<string, unknown>,
    planStatus: "backlog",
    plannedAt: null,
  };
  let revisions: {
    version: number;
    document: Record<string, unknown>;
    createdAt: string;
  }[] = [];
  const contentView = () => ({ ...content, id: "brief-1", websiteId });
  const property = {
    provider: "google-search-console",
    connectionId: "connection",
    propertyId: "sc-domain:strategy.example.test",
  };
  const websites = [
    { id: websiteId, name: websiteName, url: origin, properties: [property] },
    {
      id: anotherSite,
      name: "Weitere Website",
      url: "https://other.example.test",
      properties: [],
    },
  ];
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const { pathname: path, searchParams } = new URL(req.url());
    const method = req.method();
    const body = req.postData()
      ? (req.postDataJSON() as Record<string, unknown>)
      : undefined;
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path === "/api/setup") return json({ configured: true });
    if (path === "/api/me")
      return json({
        user: {
          id: roleOwner,
          name: "Orbit SEO QA",
          email: "strategy@example.test",
        },
        projects: [
          {
            id: projectId,
            workspaceId,
            name: "SEO Strategie QA",
            language: "de",
            timezone: "Europe/Berlin",
            mode: "observe",
            paused: false,
            generation: 0,
            role,
          },
        ],
        workspaces: [{ id: workspaceId, name: "SEO Strategie QA", role }],
        connections: true,
      });
    if (path === `/api/projects/${projectId}/modules`)
      return json({
        enabled: true,
        modules: [
          { id: "seo", enabled: true, access: role },
          { id: "cms", enabled: cms, access: cms ? role : "none" },
          { id: "work", enabled: work, access: work ? role : "none" },
          { id: "marketing", enabled: false, access: "none" },
        ],
        features: studio ? { studioDashboards: true, homeWidgets: true } : {},
      });
    if (path === "/api/management/capabilities")
      return json({
        flags: { connections: true },
        system: [],
        account: [],
        organizations: [],
        projects: [
          {
            id: projectId,
            workspaceId,
            role,
            capabilities: [
              "project.overview",
              "project.integrations",
              "project.modules",
            ],
          },
        ],
      });
    if (path === `/api/projects/${projectId}/members`)
      return json({
        items: [{ user: { id: "another-user", name: "Team Redaktion" } }],
      });
    if (
      path ===
      `/api/projects/${projectId}/studio/dashboards/seo.overview/active`
    )
      return json({
        layout: standardDashboardLayout("seo.overview"),
        availableWidgetIds: seoDashboardWidgetIds.filter(
          (id) => !viewer || id !== "seo.provider-usage",
        ),
        canEdit: !viewer,
        canEditPersonal: true,
        policy: {
          widgetPosition: true,
          widgetSize: true,
          widgetSelection: true,
          widgetConfig: true,
          dashboardSections: true,
          globalPlacement: true,
        },
        personal: {
          revision: 0,
          baseToken: "fixture-token",
          hasSaved: false,
          status: "standard",
          legacyRevision: null,
        },
      });
    if (path === seo)
      return json({
        canManage: !viewer,
        providers: [
          {
            id: property.provider,
            label: "Google Search Console",
            canConnect: false,
            appReady: false,
            connections: [],
          },
        ],
        websites,
      });
    if (path.startsWith(seo)) requests.push({ path, method, data: body });
    if (path === `${strategy}/dashboard`) {
      const currentWebsite = searchParams.get("websiteId");
      return json({
        widgets: seoDashboardWidgetIds.map((id) => ({
          id: id.slice(4),
          status: "ready",
          value:
            id === "seo.organic-performance"
              ? currentWebsite === websiteId
                ? 52
                : 20
              : 0,
          unit: "count",
          asOf: now,
          source:
            id === "seo.organic-performance"
              ? "Google Search Console"
              : "Orbit SEO",
          items: [],
        })),
      });
    }
    if (path === `${strategy}/goals`) {
      if (body && method === "POST") {
        const goal = {
          ...body,
          id: "goal-1",
          status: "active",
          quality: "unavailable",
          currentValue: null,
          progress: null,
        };
        goals = [...goals, goal];
        return json({ goal });
      }
      return json({ items: goals });
    }
    if (path === `${strategy}/goals/goal-1`)
      return json({
        goal: {
          ...goals[0],
          quality: "ready",
          currentValue: 20,
          progress: 50,
          evidence: { source: "Google Search Console", asOf: now },
        },
      });
    if (path === `${site}/analytics`)
      return json({
        websiteId,
        warnings: [],
        searchConsole: {
          state: "complete",
          period,
          timezone: "America/Los_Angeles",
          clicks: 52,
          impressions: 120,
          coverage: fullCoverage,
          dataThrough: period.endDate,
          pageCoverage: "returned_rows",
          pageFetchedAt: now,
          warnings: [],
        },
        analytics: {
          source: "matomo",
          state: "partial",
          period,
          timezone: "Europe/Berlin",
          attribution: "visit_source",
          visits: 17,
          pageViews: 30,
          conversions: 2,
          conversionRate: null,
          dataThrough: period.endDate,
          coverage: {
            ...fullCoverage,
            importedDays: 27,
            missingDays: ["2026-11-11"],
          },
          pageCoverage: fullCoverage,
          warnings: [],
        },
        landingPages: [
          {
            url: `${origin}/wochenkalender`,
            googleClicks: 12,
            googleImpressions: 40,
            organicEntryVisits: 0,
          },
        ],
        goals: [],
      });
    if (path === `${site}/analytics/goals`) {
      if (method === "POST" && body) {
        const mapping = { ...body, id: "mapping-1", updatedAt: now };
        mappings = [mapping];
        return json(mapping);
      }
      return json({
        source: "matomo",
        state: "complete",
        options: [{ externalGoalId: "31", label: "Kalender: Download" }],
        mappings,
        warnings: [],
      });
    }
    if (path === `${site}/strategy/content/opportunities`)
      return json({
        items: [
          {
            id: "opp-1",
            topic: "Gemeinsamer Wochenkalender",
            kind: "blog",
            locale: "de",
            intent: "informational",
            primaryKeyword: "Familienkalender",
            secondaryKeywords: ["Wochenplanung"],
            clusterId: null,
            targetUrl: null,
            priority: "high",
            reason: "unmapped_keyword",
            sources: [{ label: "Orbit SEO", reference: "keyword-1" }],
            competitorInsights: ["Beispiel-Wettbewerber"],
            questions: ["Wie funktioniert die Wochenplanung?"],
            internalLinks: [],
            duplicateBriefId: content.currentVersion ? "brief-1" : null,
          },
        ],
        total: 1,
        coverage: { partial: false },
      });
    if (path === `${site}/strategy/content/briefs`) {
      if (method === "POST" && body) {
        content = {
          ...content,
          currentVersion: 1,
          document: body.document as Record<string, unknown>,
        };
        revisions = [
          { version: 1, document: content.document, createdAt: now },
        ];
        return json(contentView());
      }
      return json({
        items: content.currentVersion ? [contentView()] : [],
        total: content.currentVersion ? 1 : 0,
        partial: false,
      });
    }
    if (path === `${site}/strategy/content/briefs/brief-1`)
      return json({ brief: contentView(), revisions });
    if (path === `${site}/strategy/content/briefs/brief-1/revisions` && body) {
      content = {
        ...content,
        currentVersion: 2,
        document: body.document as Record<string, unknown>,
      };
      revisions = [
        { version: 2, document: content.document, createdAt: now },
        ...revisions,
      ];
      return json(contentView());
    }
    if (path === `${site}/strategy/content/cms/targets`)
      return json({
        available: cms,
        sites: cms
          ? [
              {
                id: "cms-site",
                name: "CMS Familien",
                locales: ["de"],
                entries: [],
              },
            ]
          : [],
        agents: cms
          ? [
              {
                id: "blog-agent",
                name: "Blog SEO QA",
                siteId: "cms-site",
                locales: ["de"],
              },
            ]
          : [],
      });
    if (path === `${site}/strategy/content/briefs/brief-1/cms`)
      return json({
        requestId: "request-1",
        status: "pending",
        approvalUrl: `${project}/decisions`,
      });
    if (
      path === `${site}/keyword-intelligence/clusters` ||
      path === `${site}/keyword-intelligence/keywords`
    )
      return json({ items: [], total: 0 });
    if (path === `${strategy}/measures`) {
      if (method === "POST" && body) {
        const measure = {
          ...body,
          id: "measure-1",
          status: "proposed",
          ownerUserId: roleOwner,
          events: [
            { id: "created", kind: "created", createdAt: now, evidence: {} },
          ],
        };
        measures = [measure];
        return json({ measure });
      }
      return json({ items: measures });
    }
    if (path === `${strategy}/measures/measure-1`) {
      if (method === "PATCH" && body) measures = [{ ...measures[0], ...body }];
      return json({ measure: measures[0] });
    }
    if (path === `${strategy}/measures/measure-1/task-proposal`)
      return json({
        actionRequestId: "approval-1",
        taskId: null,
        status: "pending",
      });
    if (path === `${strategy}/measures/measure-1/assessments`) {
      if (body?.afterEnd === "2026-12-09")
        return route.fulfill({
          status: 422,
          json: { error: { code: "SEO_MEASURE_SOURCE_CALENDAR_UNAVAILABLE" } },
        });
      const assessment = {
        id: "assessment",
        kind: "assessment",
        createdAt: now,
        evidence: {
          before: { value: 17 },
          after: { value: 20 },
          delta: 3,
          comparable: true,
          measurementScope: "website",
        },
      };
      const restricted = {
        id: "restricted-assessment",
        kind: "assessment",
        createdAt: now,
        evidence: { restricted: true, comparable: false },
      };
      measures = [
        {
          ...measures[0],
          status: "evaluated",
          events: [assessment, restricted],
        },
      ];
      return json({ measure: measures[0] });
    }
    if (path === `${strategy}/automations`) {
      if (method === "PUT" && body) {
        automation = [
          { ...body, id: "automation-1", nextRunAt: now, lastError: null },
        ];
        return json({ automation: automation[0] });
      }
      return json({ items: automation });
    }
    if (path === `${strategy}/reports`) return json({ items: [] });
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });
  return requests;
}

test("creates a strategy goal and measures its saved progress", async ({
  page,
}) => {
  const requests = await fixture(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${project}/seo/goals`);
  await page.getByRole("button", { name: "SEO-Ziel hinzufügen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Titel", { exact: true })
    .fill("Organische Nachfrage für die Familienplanung");
  await dialog.getByLabel("Ausgangswert").fill("10");
  await dialog.getByLabel("Zielwert").fill("30");
  await dialog.getByLabel("Beginn", { exact: true }).fill("2026-11-11");
  await dialog.getByLabel("Ende", { exact: true }).fill("2026-12-08");
  await dialog.getByLabel("Verantwortung").selectOption("another-user");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Organische Nachfrage für die Familienplanung",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Fortschritt messen" }).click();
  await expect(page.getByText(/^50\s*%$/)).toBeVisible();
  expect(
    requests.find(
      ({ method, path }) => method === "POST" && path === `${strategy}/goals`,
    )?.data,
  ).toMatchObject({
    scopeKind: "project",
    ownerUserId: "another-user",
    baseline: 10,
    target: 30,
  });
});

test("keeps Google clicks separate from measured organic visits and maps a provider goal", async ({
  page,
}) => {
  const requests = await fixture(page);
  await page.goto(`${project}/seo/analytics`);
  await expect(
    page.getByRole("heading", { name: "Google Search Console" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Matomo" })).toBeVisible();
  await expect(
    page.getByText("Teilweise Abdeckung", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "0", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ziel zuordnen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Provider-Ziel").selectOption("31");
  await dialog.getByLabel("Kategorie").selectOption("download_click");
  await dialog
    .getByLabel("Conversion-Einstiegs-URL")
    .fill(`${origin}/wochenkalender`);
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(
    page.getByText("Kalender: Download", { exact: true }),
  ).toBeVisible();
  expect(
    requests.find(
      ({ method, path }) =>
        method === "POST" && path === `${site}/analytics/goals`,
    )?.data,
  ).toMatchObject({
    externalGoalId: "31",
    category: "download_click",
    entryUrl: `${origin}/wochenkalender`,
  });
});

test("versions a brief seeded by evidence and submits the latest version for approval", async ({
  page,
}) => {
  const requests = await fixture(page, { cms: true });
  await page.goto(`${project}/seo/content`);
  await page
    .getByRole("button", { name: "Briefing erstellen", exact: true })
    .click();
  let dialog = page.getByRole("dialog").last();
  await expect(
    dialog.getByLabel("Primäres Keyword", { exact: true }),
  ).toHaveValue("Familienkalender");
  await dialog
    .getByLabel("Ziel", { exact: true })
    .fill("Familien bei der Organisation ihrer Woche unterstützen.");
  await dialog
    .getByLabel("Zielgruppe")
    .fill("Familien mit mehreren Betreuungspersonen");
  await dialog
    .getByLabel("Meta-Description")
    .fill("Plane Aktivitäten gemeinsam und halte Zuständigkeiten sichtbar.");
  await dialog.getByLabel("Conversion-Ziel").fill("Kalendervorlage öffnen");
  await dialog
    .getByLabel("URL der bestehenden Seite")
    .fill(`${origin}/wochenkalender`);
  await dialog
    .getByRole("button", { name: "Briefing erstellen", exact: true })
    .click();
  await page.getByRole("button", { name: "Neue Version erstellen" }).click();
  dialog = page.getByRole("dialog").last();
  await dialog
    .getByLabel("SEO-Titel")
    .fill("Familienkalender für die gemeinsame Wochenplanung");
  await dialog.getByRole("button", { name: "Neue Version erstellen" }).click();
  await expect(page.getByLabel("Versionsverlauf")).toHaveValue("2");
  await page.getByLabel("Versionsverlauf").selectOption("1");
  await expect(
    page
      .getByRole("definition")
      .filter({ hasText: /^Gemeinsamer Wochenkalender$/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "CMS-Übergabe vorbereiten" }).click();
  dialog = page.getByRole("dialog").last();
  await dialog.getByLabel("Blog-SEO-Agent").selectOption("blog-agent");
  await dialog.getByRole("button", { name: "Zur Freigabe einreichen" }).click();
  await expect(
    page.getByText("CMS-Übergabe zur Freigabe eingereicht."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Freigaben öffnen" }),
  ).toHaveAttribute("href", `${project}/decisions`);
  expect(
    requests.find(
      ({ method, path }) => method === "POST" && path.endsWith("/revisions"),
    )?.data,
  ).toMatchObject({ expectedVersion: 1 });
  expect(
    requests.find(
      ({ method, path }) => method === "POST" && path.endsWith("/cms"),
    )?.data,
  ).toMatchObject({
    version: 2,
    mode: "draft",
    siteId: "cms-site",
    agentId: "blog-agent",
  });
  const analyticsRequest = page.waitForRequest((request) => {
    const target = new URL(request.url());
    return (
      target.pathname === `${site}/analytics` &&
      target.searchParams.get("page") === `${origin}/wochenkalender`
    );
  });
  await page
    .getByRole("link", { name: "Landingpage-Performance ansehen" })
    .click();
  await analyticsRequest;
  await expect(page.getByLabel("Landingpage-URL", { exact: true })).toHaveValue(
    `${origin}/wochenkalender`,
  );
});

test("records a measure, proposes a Work task, compares dates and configures a recurrence", async ({
  page,
}) => {
  const requests = await fixture(page, { work: true });
  await page.goto(`${project}/seo/measures`);
  await page.getByRole("button", { name: "Neue Maßnahme" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Titel", { exact: true })
    .fill("Metadaten für den Wochenkalender");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Maßnahme erfassen" })
    .click();
  const detail = page.getByRole("dialog");
  await detail
    .getByRole("button", { name: "Aufgabe zur Freigabe vorschlagen" })
    .click();
  await expect(
    detail.getByText("Aufgabenvorschlag zur Freigabe eingereicht."),
  ).toBeVisible();
  await detail.getByLabel("Status", { exact: true }).selectOption("planned");
  await detail.getByRole("button", { name: "Speichern", exact: true }).click();
  await detail
    .getByLabel("Status", { exact: true })
    .selectOption("implemented");
  await detail
    .getByLabel("Umgesetzt", { exact: true })
    .fill("2026-12-01T10:00");
  await detail.getByRole("button", { name: "Speichern", exact: true }).click();
  await detail.getByRole("button", { name: "Optimierung auswerten" }).click();
  const assessment = page.getByRole("dialog").last();
  await assessment.getByLabel("Kennzahl").selectOption("conversion_rate");
  await assessment
    .getByLabel("Vergleichszeitraum vor Umsetzung (Beginn)")
    .fill("2026-11-23");
  await assessment
    .getByLabel("Vergleichszeitraum vor Umsetzung (Ende)")
    .fill("2026-11-29");
  await assessment
    .getByLabel("Zeitraum nach Umsetzung (Beginn)")
    .fill("2026-12-03");
  await assessment
    .getByLabel("Zeitraum nach Umsetzung (Ende)")
    .fill("2026-12-09");
  await assessment.getByRole("button", { name: "Vergleichen" }).click();
  await expect(
    assessment.getByText("Der Datenquellenkalender ist nicht verfügbar.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    assessment.getByLabel("Vergleichszeitraum vor Umsetzung (Beginn)"),
  ).toHaveValue("2026-11-23");
  await assessment
    .getByLabel("Zeitraum nach Umsetzung (Beginn)")
    .fill("2026-12-02");
  await assessment
    .getByLabel("Zeitraum nach Umsetzung (Ende)")
    .fill("2026-12-08");
  await assessment.getByRole("button", { name: "Vergleichen" }).click();
  await expect(page.getByText("Beobachtete Veränderung")).toBeVisible();
  await expect(
    page.getByText("Messung auf Website-Ebene", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Aktueller Zugriff auf die Datenquelle erforderlich", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    requests.filter(({ path }) => path.endsWith("/assessments")).at(-1)?.data,
  ).toMatchObject({
    metric: "conversion_rate",
    beforeEnd: "2026-11-29",
    afterEnd: "2026-12-08",
  });

  await page.goto(`${project}/seo/automations`);
  const daily = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Tägliche SEO-Zusammenfassung" }),
  });
  await daily.getByRole("button", { name: "Konfigurieren" }).click();
  const rule = page.getByRole("dialog");
  await rule.getByLabel("Intervall in Stunden").fill("48");
  await rule.getByLabel("Verantwortliche Person benachrichtigen").check();
  await rule.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(daily.getByText(/^Aktiv$/)).toBeVisible();
  expect(
    requests.find(
      ({ method, path }) =>
        method === "PUT" && path === `${strategy}/automations`,
    )?.data,
  ).toMatchObject({
    kind: "daily_summary",
    websiteId,
    enabled: true,
    intervalHours: 48,
    notification: true,
  });
});

test("uses registered Studio widgets and preserves authorization and layout across widths", async ({
  page,
}) => {
  await fixture(page, { studio: true, viewer: true });
  await page.setViewportSize({ width: 2560, height: 1000 });
  await page.goto(`${project}/seo`);
  const dashboard = page.locator('[data-dashboard-id="seo.overview"]');
  const card = dashboard.locator('[data-widget-id="seo.organic-performance"]');
  await expect(
    card.getByRole("heading", { name: "Organische Performance" }),
  ).toBeVisible();
  await expect(card.getByText("52", { exact: true })).toBeVisible();
  await expect(dashboard.locator("[data-widget-id]")).toHaveCount(11);
  await expect(dashboard.getByLabel("Kennzahl")).toHaveCount(0);
  await expect(card.getByRole("link")).toHaveAttribute(
    "href",
    `${project}/seo/search-performance?website=${websiteId}`,
  );
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(card.getByText("52", { exact: true })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  await page.getByLabel("Website", { exact: true }).selectOption(anotherSite);
  await expect(card.getByText("20", { exact: true })).toBeVisible();
  await expect(
    card.getByText("Weitere Website", { exact: true }),
  ).toBeVisible();
});

test("uses the registered standard SEO widgets with Studio disabled", async ({
  page,
}) => {
  await fixture(page);
  await page.goto(`${project}/seo`);
  const dashboard = page.locator('[data-dashboard-id="seo.overview"]');
  await expect(dashboard.locator("[data-widget-id]")).toHaveCount(12);
  await expect(
    dashboard.getByRole("heading", { name: "Organische Performance" }),
  ).toBeVisible();
  await expect(
    dashboard.getByRole("button", { name: "Dashboard bearbeiten" }),
  ).toHaveCount(0);
});
