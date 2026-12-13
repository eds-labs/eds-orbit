import { expect, test, type Page } from "./fixtures";
import type {
  BacklinkResult,
  GeoPrompt,
  GeoSample,
} from "../src/modules/seo/advanced-api";

const projectId = "synthetic-advanced-seo-project";
const workspaceId = "synthetic-advanced-seo-org";
const siteId = "synthetic-advanced-seo-website";
const actorId = "synthetic-advanced-seo-user";
const project = `/p/${projectId}`;
const seo = `/api/projects/${projectId}/seo`;
const site = `${seo}/websites/${siteId}`;
const paid = `${site}/advanced`;
const geo = `${site}/geo`;
const website =
  "Bibliothek für sehr lange Website-Namen und verlässliche Suchdaten";
const domain = "advanced-seo.example.test";
const observedAt = "2026-12-13T10:00:00.000Z";
const question = "Was hilft bei der digitalen Wochenplanung?";
const promptId = "geo-prompt-01";
const clusterId = "seo-advanced-cluster";
const backlinkId = "backlink-request";
const geoId = "geo-request";
const insightId = "accepted-insight-1";

const links: BacklinkResult = {
  kind: "backlinks",
  mode: "links",
  target: domain,
  domain,
  coverage: "bounded",
  source: "dataforseo",
  observedAt,
  returnedCount: 1,
  totalCount: 12,
  droppedCount: 1,
  state: "all",
  period: null,
  links: [
    {
      sourceUrl:
        "https://quality.example.test/ressourcen/ein-langer-redaktioneller-ratgeber-zur-planung-von-familienwochen",
      targetUrl: `https://${domain}/wochenplan`,
      sourceDomain: "quality.example.test",
      anchor: "Wochenplan für Familien",
      attributes: ["ugc"],
      doFollow: true,
      isNew: true,
      isLost: false,
      firstSeen: "2026-11-03T10:00:00.000Z",
      lastSeen: observedAt,
      rank: 214,
      sourceDomainRank: 302,
      spamScore: 3,
      targetStatus: 200,
    },
  ],
  domains: [],
  history: [],
  opportunities: [],
};
const sample: GeoSample = {
  id: geoId,
  observedAt,
  sampleCount: 1,
  quality: "answer",
  model: null,
  method: "observed_search_surface",
  provider: "dataforseo",
  platform: "google_ai_mode",
  country: "DE",
  language: "de",
  question,
  comparisonKey: "match-01",
  mentions: [
    {
      kind: "brand",
      name: "Wochenplanung",
      domain,
      mentioned: true,
      cited: true,
    },
  ],
  citations: [
    {
      url: `https://${domain}/wochenplan`,
      domain,
      title: "Wochenplan als belegte Quelle",
      landingPage: true,
      role: "citation",
    },
  ],
  limitations: ["sample_only", "model_not_disclosed"],
};
const limits = {
  websites: 10,
  keywords: 500,
  trackedKeywords: 50,
  minTrackingIntervalHours: 24,
  competitors: 10,
  providerMonthlyMicros: 4_000_000,
  geoSamplesPerMonth: 80,
  retentionDays: 180,
};
const template = {
  kind: "blog",
  topic: "Wochenplanung im Alltag",
  objective: "Belege prüfen",
  locale: "de",
  audience: "Interessierte Familien",
  intent: "Information",
  primaryKeyword: "Wochenplanung",
  secondaryKeywords: [],
  sources: [{ label: "Beobachtete KI-Suche", reference: geoId }],
  competitorInsights: [],
  outline: [],
  headings: [],
  seoTitle: "Wochenplanung im Alltag",
  metaDescription: "Planung für mehrere Personen",
  internalLinks: [],
  questions: [question],
  conversionGoal: "Newsletter",
  successCriteria: ["Zitation prüfen"],
};
type SeenRequest = {
  path: string;
  method: string;
  query: string;
  body: Record<string, unknown> | null;
};

async function fixture(page: Page, { advanced = true, viewer = false } = {}) {
  const role = viewer ? "viewer" : "owner";
  const seen: SeenRequest[] = [];
  let runs = new Set<string>();
  let prompts: GeoPrompt[] = [];
  let recordedMeasure: string | null = null;
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = req.postData()
      ? (req.postDataJSON() as Record<string, unknown>)
      : null;
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path === "/api/setup") return json({ configured: true });
    if (path === "/api/me")
      return json({
        user: { id: actorId, name: "SEO QA", email: "qa@example.test" },
        projects: [
          {
            id: projectId,
            workspaceId,
            name: "AP04 Browser QA",
            mode: "observe",
            language: "de",
            timezone: "Europe/Berlin",
            paused: false,
            generation: 1,
            role,
          },
        ],
        workspaces: [{ id: workspaceId, name: "AP04 Browser QA", role }],
        connections: true,
      });
    if (path === `/api/projects/${projectId}/modules`)
      return json({
        enabled: true,
        modules: [{ id: "seo", enabled: true, access: role }],
        features: {},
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
    if (path === seo)
      return json({
        canManage: !viewer,
        providers: [],
        websites: [
          {
            id: siteId,
            name: website,
            url: `https://${domain}/`,
            properties: [],
          },
        ],
      });
    if (path.startsWith(seo))
      seen.push({ path, method, query: url.search, body });
    if (path === `${seo}/strategy/goals`) return json({ items: [] });
    if (path === `${seo}/entitlements`)
      return json({
        tier: advanced ? "advanced" : "basic",
        professional: advanced,
        advanced,
        limits,
      });
    if (path === `${site}/keyword-intelligence/clusters`)
      return json({
        items: [
          { id: clusterId, name: "Gemeinsame Organisation", parentId: null },
        ],
      });
    if (path === `${site}/keyword-intelligence/favorites`)
      return json({ ids: [] });
    if (path === `${site}/keyword-intelligence/keywords`)
      return json({ items: [], total: 0 });
    if (path === `${site}/competitive-intelligence/competitors`)
      return json({
        items: [
          {
            id: "seo-competitor",
            name: "Wettbewerber",
            domain: "competitor.example.test",
            country: "DE",
            language: "de",
            status: "active",
          },
        ],
        total: 1,
      });
    if (path === `${geo}/platforms`)
      return json({
        platforms: [
          {
            id: "google_ai_mode",
            label: "Google AI Mode",
            supported: true,
            method: "observed_search_surface",
            reason: null,
            documentation: "https://docs.example.test/google-ai-mode",
            markets: [{ country: "DE", languages: ["de", "en"] }],
          },
          {
            id: "microsoft_copilot",
            label: "Microsoft Copilot",
            supported: false,
            method: null,
            reason: "publisher_aggregates",
            markets: [],
          },
        ],
      });
    if (path === `${geo}/prompts` && method === "POST") {
      const row = {
        ...body,
        id: promptId,
        createdAt: observedAt,
        updatedAt: observedAt,
      } as GeoPrompt;
      prompts = [row];
      return json(row);
    }
    if (path === `${geo}/prompts`)
      return json({ items: prompts, total: prompts.length });
    if (path === `${geo}/prompts/${promptId}/history`) {
      const measured = runs.has(geoId);
      return json({
        items: measured ? [sample] : [],
        total: measured ? 1 : 0,
        retentionDays: 180,
        series: measured
          ? [
              {
                comparisonKey: "match-01",
                model: null,
                platform: sample.platform,
                country: "DE",
                language: "de",
                question,
                sampleCount: 2,
                withGeneratedAnswer: 2,
                brandMentionedSamples: 1,
                productMentionedSamples: 0,
                competitorMentionedSamples: 1,
                ownCitedSamples: 1,
                periodStart: "2026-12-12T10:00:00.000Z",
                periodEnd: observedAt,
                daily: [
                  {
                    day: "2026-12-12",
                    sampleCount: 1,
                    withGeneratedAnswer: 1,
                    brandMentionedSamples: 0,
                    productMentionedSamples: 0,
                    competitorMentionedSamples: 1,
                    ownCitedSamples: 0,
                  },
                  {
                    day: "2026-12-13",
                    sampleCount: 1,
                    withGeneratedAnswer: 1,
                    brandMentionedSamples: 1,
                    productMentionedSamples: 0,
                    competitorMentionedSamples: 0,
                    ownCitedSamples: 1,
                  },
                ],
              },
            ]
          : [],
      });
    }
    if (path === `${paid}/estimate`)
      return json({
        estimatedCostMicros:
          body?.capability === "aiSearchVisibility" ? 3500 : 20300,
        quoteBinding: "fixture-quote",
        provider: "dataforseo",
        pricingVersion: "fixture-prices",
        review:
          body?.capability === "aiSearchVisibility"
            ? { question, country: "DE", language: "de" }
            : { target: domain, limit: 20 },
      });
    const run = (id: string) => ({
      id,
      status: "succeeded",
      provider: "dataforseo",
      actualCostMicros: viewer ? undefined : 3200,
      observedAt,
      createdAt: observedAt,
      result: id === geoId ? sample : links,
    });
    if (path === `${paid}/research` && method === "POST") {
      const id = body?.capability === "aiSearchVisibility" ? geoId : backlinkId;
      runs = new Set(runs).add(id);
      return json({ id, status: "queued" });
    }
    if (path === `${paid}/research/${backlinkId}`) return json(run(backlinkId));
    if (path === `${paid}/research/${geoId}`) return json(run(geoId));
    if (path === `${site}/backlinks`)
      return json({
        items: runs.has(backlinkId) ? [run(backlinkId)] : [],
        total: runs.has(backlinkId) ? 1 : 0,
      });
    if (path === `${paid}/insights`)
      return json({
        items: [
          {
            id: insightId,
            kind: "citation_gap",
            title: "Review a competing citation",
            source: "geo",
            priority: "medium",
            opportunityScore: 65,
            observedAt,
            landingUrl: null,
            measureId: recordedMeasure,
            evidence: {
              code: "competitor_cited_in_comparable_samples",
              researchId: geoId,
              coverage: "observed_search_samples",
              sampleCount: 3,
              question,
            },
          },
        ],
      });
    if (path === `${paid}/insights/${insightId}/measure` && method === "POST") {
      recordedMeasure = "recorded-measure";
      return json({ measure: { id: recordedMeasure } });
    }
    if (path === `${paid}/insights/${insightId}/brief-template`)
      return json({ document: template });
    if (path === `${site}/strategy/content/briefs` && method === "POST")
      return json({
        id: "recorded-brief",
        websiteId: siteId,
        currentVersion: 1,
        planStatus: "backlog",
        plannedAt: null,
        document: body?.document,
      });
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });
  return seen;
}

async function assertMobileWidths(page: Page) {
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
}

test("Backlinks requires a fresh price confirmation and displays retained link evidence", async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto(`${project}/seo/backlinks`);
  await expect(
    page.getByRole("heading", { name: "Backlinks", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Kosten prüfen" }).click();
  await expect(page.getByText("fixture-prices")).toBeVisible();
  expect(seen.filter(({ path }) => path === `${paid}/research`)).toHaveLength(
    0,
  );
  await page.getByLabel("Linkstatus", { exact: true }).selectOption("new");
  await expect(
    page.getByRole("button", { name: "Messung freigeben und starten" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Kosten prüfen" }).click();
  await page
    .getByRole("button", { name: "Messung freigeben und starten" })
    .click();
  await expect(page.getByText("Wochenplan für Familien")).toBeVisible();
  await expect(page.getByText("Begrenzte Anbieter-Stichprobe")).toBeVisible();
  expect(
    seen.find(({ path }) => path === `${paid}/research`)?.body,
  ).toMatchObject({
    capability: "backlinkIntelligence",
    input: { mode: "links", state: "new", limit: 20 },
    approvedEstimateMicros: 20300,
    quoteBinding: "fixture-quote",
    idempotencyKey: expect.any(String),
  });
  await page.reload();
  await page.getByRole("button", { name: /Backlinks ·/ }).click();
  await expect(page.getByText("Wochenplan für Familien")).toBeVisible();
  await assertMobileWidths(page);
});

test("GEO saves scoped questions, presents unsupported systems and shows comparable samples", async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto(`${project}/seo/ai-visibility`);
  await page.getByText("Unterstützte Messoberflächen", { exact: true }).click();
  await expect(
    page.getByText("Microsoft Copilot", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Nur aggregierte Publisher-Daten")).toBeVisible();
  await page.getByRole("button", { name: "Frage anlegen" }).click();
  const dialog = page.getByRole("dialog", { name: "Frage anlegen" });
  await dialog.getByLabel("Nutzerfrage").fill(question);
  await dialog.getByLabel("Fragengruppe").fill("Familienorganisation");
  await dialog.getByLabel("Themencluster").selectOption(clusterId);
  await expect(dialog.getByText("Entität 1", { exact: true })).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).fill("Wochenplanung");
  await dialog.getByLabel("Domain", { exact: true }).fill(domain);
  await dialog.getByRole("button", { name: "Frage speichern" }).click();
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  expect(
    seen.find(
      ({ path, method }) => path === `${geo}/prompts` && method === "POST",
    )?.body,
  ).toMatchObject({
    question,
    groupName: "Familienorganisation",
    keywordClusterId: clusterId,
    platform: "google_ai_mode",
    country: "DE",
    language: "de",
    entities: [{ kind: "brand", name: "Wochenplanung", domain }],
  });
  await page.getByRole("button", { name: "Kosten prüfen" }).click();
  await page
    .getByRole("button", { name: "Messung freigeben und starten" })
    .click();
  const saved = page.getByRole("region", {
    name: "Gespeicherte Messungen",
    exact: true,
  });
  await saved.getByRole("button").click();
  await expect(
    page.getByRole("link", { name: "Wochenplan als belegte Quelle" }),
  ).toHaveAttribute("href", `https://${domain}/wochenplan`);
  await expect(
    page.getByRole("region", {
      name: "Stichproben mit gleichen Messbedingungen",
    }),
  ).toBeVisible();
  await expect(page.getByText("Eigene Landingpage")).toBeVisible();
  await page.getByRole("button", { name: "Täglicher Messverlauf" }).click();
  await expect(
    page.getByRole("region", { name: "Täglicher Messverlauf" }),
  ).toBeVisible();
  await assertMobileWidths(page);
});

test("retained recommendations connect to owned measures and a reviewable brief", async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto(`${project}/seo/advanced-insights`);
  await expect(
    page.getByRole("heading", {
      name: "Konkurrierenden Quellenverweis prüfen",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Maßnahme erfassen" }).click();
  await expect(
    page.getByRole("link", { name: "Maßnahme öffnen" }),
  ).toHaveAttribute(
    "href",
    `${project}/seo/measures?website=${siteId}&measure=recorded-measure`,
  );
  await page
    .getByRole("button", { name: "Content-Briefing vorbereiten" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Thema", { exact: true })).toHaveValue(
    template.topic,
  );
  await expect(dialog.getByLabel("Ziel", { exact: true })).toHaveValue(
    template.objective,
  );
  await dialog
    .getByRole("button", { name: "Briefing erstellen", exact: true })
    .click();
  await expect(
    page.locator(
      `a[href="${project}/seo/content-briefings?website=${siteId}&brief=recorded-brief"]`,
    ),
  ).toHaveAttribute(
    "href",
    `${project}/seo/content-briefings?website=${siteId}&brief=recorded-brief`,
  );
  expect(
    seen.filter(
      ({ path, method }) =>
        method === "POST" && path.endsWith("/strategy/content/briefs"),
    )[0]?.body,
  ).toMatchObject({ document: { topic: template.topic } });
});

test("basic plan keeps advanced writes unavailable and preserves the favorite and settings routes", async ({
  page,
}) => {
  const seen = await fixture(page, { advanced: false });
  await page.goto(`${project}/seo/favorites?website=${siteId}`);
  await expect(
    page.getByRole("heading", { name: "Favoriten", level: 1 }),
  ).toBeVisible();
  await expect
    .poll(() =>
      seen.some(
        ({ path, query }) =>
          path.endsWith("/keyword-intelligence/keywords") &&
          new URLSearchParams(query).get("favorite") === "true",
      ),
    )
    .toBe(true);
  await page.goto(`${project}/seo/geo?website=${siteId}`);
  await expect(
    page.getByRole("heading", { name: "KI-Sichtbarkeit", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText("Für diese Ansicht benötigt das Projekt SEO Advanced."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Kosten prüfen" })).toHaveCount(
    0,
  );
  await page.getByRole("link", { name: "SEO-Tarif prüfen" }).click();
  await expect(
    page.getByRole("heading", { name: "SEO-Lizenz und Limits", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("SEO Basic", { exact: true })).toBeVisible();
  await page.goto(`${project}/seo/settings`);
  await expect(
    page.getByRole("link", { name: "Websites und Verbindungen verwalten" }),
  ).toHaveAttribute(
    "href",
    `/manage/p/${projectId}/integrations/seo/search-console`,
  );
  await page.goto(`${project}/seo/goals?website=${siteId}`);
  const entitlements = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${seo}/entitlements`,
  );
  await page.getByRole("button", { name: "SEO-Ziel hinzufügen" }).click();
  expect((await entitlements).ok()).toBe(true);
  const scope = page.getByLabel("Geltungsbereich");
  const metric = page.getByLabel("Kennzahl");
  await expect(metric.locator('option[value="organic_clicks"]')).toHaveCount(1);
  await expect(
    metric.locator(
      'option[value="visibility"], option[value="rank"], option[value="top10"]',
    ),
  ).toHaveCount(0);
  await expect(scope.locator('option[value="market"]')).toHaveCount(0);
  expect(seen.some(({ method }) => method === "POST")).toBe(false);
});
