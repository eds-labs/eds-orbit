import { test, expect, type Page } from "./fixtures";
import { cmsAgentTemplates } from "../../api/src/modules/cms/agent-template";
import type { AgentSchedulingView } from "../../../packages/schemas/src/agent-scheduling";

const template = cmsAgentTemplates[0]!;
const sites = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    name: "Werkstatt für nachhaltige Werkzeugpflege",
    baseUrl: "https://workshop.example.invalid",
    locales: ["de", "en"],
    defaultLocale: "de",
    archived: false,
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    name: "Jardin indépendant",
    baseUrl: "https://garden.example.invalid",
    locales: ["fr", "es"],
    defaultLocale: "fr",
    archived: false,
  },
];
async function fixture(page: Page, index = 0, scheduling?: AgentSchedulingView) {
  const projectId = `editorial-project-${index}`;
  const root = `/api/projects/${projectId}`;
  const writes: { path: string; body: any }[] = [];
  let saved: any = scheduling && {
    id: "saved-agent",
    version: 2,
    name: "Blog- und SEO-Agent für Familienorganisation",
    status: "active",
    active: {
      ...template.defaults,
      description: "Redaktionelle Vorbereitung für Familienorganisation",
      triggers: [{ kind: "schedule", rhythm: "weekly", times: ["09:00"], days: [2, 6] }],
    },
    draft: null,
    activation: { version: 1, activatedAt: "2026-12-12T08:10:00.000Z", sponsorUserId: "synthetic-user", configHash: "fixture-hash" },
    draftHash: null,
    scheduling: scheduling.scheduling,
  };
  let manual: { goal: string } | undefined;
  let polls = 0;
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === "/api/setup") return reply({ configured: true });
    if (path === "/api/me")
      return reply({
        user: {
          id: "synthetic-user",
          name: "Editorial QA",
          email: "editorial@example.invalid",
        },
        projects: [
          {
            id: projectId,
            workspaceId: "editorial-workspace",
            name: sites[index]!.name,
            language: "de",
            timezone: "Europe/Berlin",
            mode: "observe",
            paused: false,
            generation: 0,
            role: "owner",
          },
        ],
        workspaces: [
          { id: "editorial-workspace", name: "Editorial QA", role: "owner" },
        ],
        connections: true,
      });
    if (path === `${root}/modules`)
      return reply({
        enabled: true,
        modules: ["cms", "knowledge", "seo", "social", "marketing"].map(
          (id) => ({ id, enabled: true, access: "owner" }),
        ),
        features: { cms: true },
      });
    if (path === "/api/management/capabilities")
      return reply({
        flags: {},
        system: [],
        account: [],
        organizations: [],
        projects: [],
      });
    if (path === `${root}/cms/sites`) return reply({ items: [sites[index]] });
    if (path === `${root}/agents/templates`)
      return reply({
        items: [
          {
            key: template.key,
            module: "cms",
            title: template.title,
            summary: template.summary,
            defaults: template.defaults,
            guard: template.guard,
          },
        ],
      });
    if (path === `${root}/agents/catalog`)
      return reply({
        modules: ["cms", "knowledge", "seo", "social", "marketing"].map(
          (id) => ({ id, enabled: true, access: true }),
        ),
        events: [],
        tools: [
          ...template.defaults.tools!,
          "seo_websites_list",
          "seo_keywords",
          "seo_recommendations",
          "seo_content_performance",
          "social_accounts",
          "social_validate",
          "social_draft_create",
          "marketing_image_propose",
        ].map((name) => ({
          name,
          module: name.split("_")[0],
          title: { en: name, de: name },
          summary: { en: name, de: name },
          risk: "R0_read",
          dataClass: "internal",
          cost: "none",
          needsApproval: false,
          mandatable: false,
          grantable: true,
        })),
      });
    if (req.method() !== "GET") {
      writes.push({ path, body: req.postDataJSON() });
      if (path === `${root}/agents/saved-agent/runs` && saved?.status === "active") {
        manual = req.postDataJSON();
        return reply({ id: "local-test-order" });
      }
      if (path === `${root}/agents`) {
        const config = req.postDataJSON().config;
        saved = {
          id: "saved-agent",
          version: 1,
          name: config.name,
          status: "draft",
          draft: config,
          active: null,
          activation: null,
          draftHash: "fixture-hash",
        };
        return reply(saved);
      }
      return route.fulfill({
        status: 500,
        json: { error: { code: "UNEXPECTED_WRITE" } },
      });
    }
    if (path === `${root}/agent-work-orders/local-test-order` && manual) {
      const completed = ++polls >= 2;
      return reply({
        id: "local-test-order",
        agentId: "saved-agent",
        agentVersion: 1,
        origin: "manual",
        mode: "test",
        testTargetAt: "2030-01-04T08:00:00.000Z",
        status: completed ? "succeeded" : "running",
        ceilingMicros: 1_000_000,
        spentMicros: completed ? 20_000 : 0,
        costUnknown: false,
        createdAt: "2026-12-24T12:00:00.000Z",
        startedAt: "2026-12-24T12:00:01.000Z",
        finishedAt: completed ? "2026-12-24T12:00:05.000Z" : null,
        goal: manual.goal,
        onBehalfOf: { sponsorUserId: "synthetic-user", requesterUserId: "synthetic-user" },
        result: completed ? { outcome: "needs_human", summary: "Vorschau bereit zur Prüfung.", testPreviews: [{ title: "Ferien gemeinsam planen", text: "In drei Schritten einen Plan aufstellen." }] } : null,
        steps: [{ index: 1, tool: "cms_editorial_context", risk: "R0_read", outcome: "succeeded", outputBytes: 1200 }],
        progress: {
          spend: { settledMicros: completed ? 20_000 : 0, reservedMicros: completed ? 0 : 25_000, unknownMicros: 0 },
          calls: [{
            attempt: 1, model: "fixture-model", phase: completed ? "succeeded" : "preflight",
            inputBytes: 6000, estimatedInputTokens: 7000, inputLimitTokens: 64000,
            maxOutputTokens: 7000, inputTokens: completed ? 3200 : null,
            outputTokens: completed ? 40 : null, reasoningTokens: null, contextWindowTokens: null,
            toolOutputBytes: 1200, rawToolOutputBytes: 1200, compactedGroups: 0,
            bytesBeforeCompaction: 6000, errorCode: null, costMicros: completed ? 20_000 : null,
          }],
        },
      });
    }
    if (path === `${root}/agents/saved-agent`) return reply(saved);
    if (path === `${root}/agents/saved-agent/scheduling` && scheduling) return reply(scheduling);
    if (
      path.endsWith("/agents") ||
      path.endsWith("/sources") ||
      path.endsWith("/versions") ||
      path.endsWith("/agent-work-orders")
    )
      return reply({ items: path.endsWith("/agents") && saved ? [saved] : [] });
    if (path.endsWith("/agents/managed")) return reply({ groups: [] });
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    });
  });
  return { projectId, writes };
}

for (const index of [0, 1]) {
  test(`Blog agent setup uses project ${index + 1}'s website and languages and saves only a draft`, async ({
    page,
  }) => {
    const { projectId, writes } = await fixture(page, index);
    await page.goto(`/p/${projectId}/agents/new?template=cms.blog_seo`);
    await expect(
      page.getByRole("heading", {
        name: "Geführte Einrichtung: Blog- & SEO-Agent",
      }),
    ).toBeVisible();
    const create = page.getByRole("button", {
      name: "Agent als Entwurf anlegen",
    });
    await expect(create).toBeDisabled();
    await page
      .getByRole("combobox", { name: "Zielwebsite", exact: true })
      .selectOption(sites[index]!.id);
    await page.getByLabel(sites[index]!.locales[1]!, { exact: true }).check();
    await page
      .getByRole("textbox", { name: "Zielgruppe", exact: true })
      .fill(
        index
          ? "Gartenbesitzer in Frankreich und Spanien"
          : "Betreiber unabhängiger Werkstätten",
      );
    await page
      .getByRole("textbox", { name: "Themenfelder – eines pro Zeile" })
      .fill(
        index
          ? "Gartenplanung\nBewässerung"
          : "Werkzeugpflege\nWerkstattorganisation",
      );
    await page
      .getByRole("textbox", { name: "Tonalität", exact: true })
      .fill("Natürlich, verständlich und anhand konkreter Beispiele");
    await page
      .getByLabel("Suchdaten und SEO-Erfolgskontrolle verwenden")
      .check();
    await page
      .getByRole("combobox", { name: "Externe Webrecherchen pro Ausführung" })
      .selectOption("2");
    await page.getByRole("combobox", { name: "Titelbild", exact: true }).selectOption("request");
    await page
      .getByLabel("Social-Entwürfe im Social-Modul zur Freigabe vorlegen")
      .check();
    await expect(create).toBeEnabled();
    for (const width of [320, 390, 759, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: 950 });
      await expect(
        page.getByRole("combobox", { name: "Zielwebsite", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await create.scrollIntoViewIfNeeded();
      await expect(create).toBeInViewport();
      await page.screenshot({
        path: `.runtime/blog-seo-${index}-${width}.png`,
        fullPage: true,
      });
    }
    await create.click();
    await expect(page).toHaveURL(new RegExp(`/agents/saved-agent`));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body.config).toMatchObject({
      mode: "draft",
      parameters: {
        siteId: sites[index]!.id,
        locales: sites[index]!.locales,
        socialDrafts: true,
        imagePolicy: "request",
      },
      limits: { maxWebSearches: 2 },
    });
    expect(writes[0]!.body.config.tools).not.toContain("social_schedule");
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Zielwebsite", exact: true })).toHaveValue(
      sites[index]!.id,
    );
    expect(writes).toHaveLength(1);
  });
}

test("Agent overview and detail distinguish lifecycle, missed slots and linked runs", async ({ page }) => {
  const recovered = "2026-12-19T08:00:00.000Z";
  const missed = "2026-12-15T08:00:00.000Z";
  const { projectId, writes } = await fixture(page, 0, {
    lifecycle: "active",
    scheduling: {
      state: "degraded",
      reasonCode: "AGENT_SCHEDULER_OVERDUE",
      timeZone: "Europe/Berlin",
      nextSlotAt: "2026-12-26T08:00:00.000Z",
      overdueSince: "2026-12-22T08:00:00.000Z",
      lastSuccessfulSweepAt: "2026-12-19T08:32:00.000Z",
    },
    lastPlannedAt: recovered,
    lastCreatedAt: "2026-12-19T08:31:00.000Z",
    lastStartedAt: "2026-12-19T08:32:00.000Z",
    lastSucceededAt: null,
    latestWorkOrderStatus: "failed",
    operations: {
      workDueAt: "2026-12-22T08:00:00.000Z",
      schedulerLagSeconds: 960,
      outboxLast24h: { pending: 0, dispatched: 1 },
    },
    counts: { queued: 0, recovered: 1, missed: 1, blocked: 0, skipped: 0 },
    items: [
      {
        plannedAt: recovered,
        timeZone: "Europe/Berlin",
        activationVersion: 1,
        state: "recovered",
        reasonCode: null,
        observedAt: "2026-12-19T08:31:00.000Z",
        workOrderId: "synthetic-order",
        nextRetryAt: null,
      },
      {
        plannedAt: missed,
        timeZone: "Europe/Berlin",
        activationVersion: 1,
        state: "missed",
        reasonCode: "SCHEDULE_RECOVERY_EXPIRED",
        observedAt: "2026-12-19T08:31:00.000Z",
        workOrderId: null,
        nextRetryAt: null,
      },
    ],
    nextCursor: null,
  });
  const base = `/p/${projectId}/agents`;
  await page.goto(base);
  const agent = page.getByRole("link", { name: "Blog- und SEO-Agent für Familienorganisation" });
  await expect(page.getByRole("cell", { name: "Aktiv", exact: true })).toBeVisible();
  await expect(page.getByText("Zeitplanung verzögert", { exact: true })).toBeVisible();
  await agent.click();
  const panel = page.getByRole("region", { name: "Zeitplanung", exact: true });
  const run = panel.getByRole("link", { name: /Ausführung öffnen/ });
  await expect(run).toHaveAttribute("href", `${base}/saved-agent/executions/synthetic-order`);
  await expect(panel.getByText("Verpasst", { exact: true })).toBeVisible();
  await expect(panel.getByText("Fehlgeschlagen", { exact: true })).toBeVisible();
  await expect(panel.getByText(/Fällig seit/)).toBeVisible();
  await expect(panel.getByText(/Nächster Termin/)).toContainText("Europe/Berlin");
  for (const width of [320, 390, 759, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    await expect(run).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(writes).toEqual([]);
});

test("starts a test from a schedule-only agent and polls its execution", async ({ page }) => {
  const { projectId, writes } = await fixture(page, 0, {
    lifecycle: "active",
    scheduling: {
      state: "ready", reasonCode: null, timeZone: "Europe/Berlin",
      nextSlotAt: "2026-12-26T08:00:00.000Z", overdueSince: null,
      lastSuccessfulSweepAt: "2026-12-24T11:59:00.000Z",
    },
    lastPlannedAt: null, lastCreatedAt: null, lastStartedAt: null, lastSucceededAt: null,
    latestWorkOrderStatus: null,
    operations: { workDueAt: "2026-12-26T08:00:00.000Z", schedulerLagSeconds: null, outboxLast24h: { pending: 0, dispatched: 0 } },
    counts: { queued: 0, recovered: 0, missed: 0, blocked: 0, skipped: 0 },
    items: [], nextCursor: null,
  });
  const base = `/p/${projectId}/agents`;
  await page.goto(base);
  await expect(page.getByRole("button", { name: "Jetzt ausführen" })).toBeVisible();
  const agentName = "Blog- und SEO-Agent für Familienorganisation";
  await page.getByRole("link", { name: agentName }).click();
  await expect(page).toHaveURL(`${base}/saved-agent`);
  const heading = page.getByRole("heading", { name: agentName, exact: true });
  await expect(heading).toBeVisible();
  await page.locator(".page-head").filter({ has: heading })
    .getByRole("button", { name: "Jetzt ausführen" }).click();
  const dialog = page.getByRole("dialog", { name: "Agent jetzt ausführen" });
  await expect(dialog.getByLabel("Testmodus")).toBeChecked();
  const goal = "Eine Vorschau zur Ferienplanung erstellen";
  await dialog.getByRole("textbox", { name: "Aufgabenanweisung (optional)" }).fill(goal);
  const testTargetLocal = "2030-01-04T09:00";
  const targetInput = dialog.getByLabel(/Zieltermin für die Vorschau/);
  await targetInput.fill(testTargetLocal);
  await dialog.getByLabel("Testmodus").uncheck();
  await expect(targetInput).toHaveCount(0);
  await dialog.getByLabel("Testmodus").check();
  await expect(targetInput).toHaveValue(testTargetLocal);
  await dialog.getByRole("button", { name: "Test starten" }).click();
  await expect(page).toHaveURL(`${base}/saved-agent/executions/local-test-order`);
  await expect(page.getByRole("status").filter({ hasText: "Testlauf" })).toBeVisible();
  await expect(page.getByText("cms_editorial_context", { exact: true })).toBeVisible();
  await expect(page.getByText("Entscheidung nötig")).toBeVisible();
  await expect(page.locator('time[datetime="2030-01-04T08:00:00.000Z"]')).toContainText("09:00");
  const preview = page.getByText("Testvorschau · Ferien gemeinsam planen");
  await expect(preview).toBeVisible();
  await preview.click();
  await expect(page.getByText("In drei Schritten einen Plan aufstellen.")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "fixture-model" })).toBeVisible();
  expect(writes).toEqual([{
    path: `/api/projects/${projectId}/agents/saved-agent/runs`,
    body: { expectedActivationVersion: 1, requestId: expect.any(String), mode: "test", goal, testTargetLocal },
  }]);
});

test("shows the editorial outcome and opens a verified Tuesday draft", async ({ page }) => {
  const { projectId, writes } = await fixture(page);
  const draftId = "30000000-0000-4000-8000-000000000003";
  const base = `/p/${projectId}/agents/saved-agent/executions`;
  await page.route("**/agent-work-orders/tuesday-*", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    const saved = id === "tuesday-saved";
    return route.fulfill({ json: {
      id, agentId: "saved-agent", agentVersion: 3, origin: "schedule", mode: "live",
      status: "succeeded", errorCode: null, retryable: !saved, retryMode: "test",
      ceilingMicros: 1_000_000, spentMicros: 264_000, costUnknown: false,
      createdAt: "2026-12-29T08:00:00.000Z",
      startedAt: "2026-12-29T08:00:06.000Z",
      finishedAt: "2026-12-29T08:01:48.000Z",
      goal: "",
      onBehalfOf: { sponsorUserId: "synthetic-user", requesterUserId: null },
      result: {
        outcome: "needs_human",
        summary: saved ? "Titelbild und Freigabe stehen aus." : "Die redaktionelle Prüfung ist noch offen.",
        delivery: saved
          ? { version: 1, state: "partial", artifacts: [{ kind: "cms_draft", id: draftId, version: 1, locale: "de" }] }
          : { version: 1, state: "blocked", reason: "AGENT_MODEL_CALL_LIMIT", artifacts: [] },
        usage: { modelCalls: 12, toolCalls: 11, webSearches: 0, elapsedMs: 102_000,
          limits: { maxModelCalls: 12, maxToolCalls: 16, maxWebSearches: 3, wallSeconds: 300 } },
      },
      steps: [],
    } });
  });
  await page.goto(`${base}/tuesday-blocked`);
  await expect(page.getByRole("status").filter({ hasText: "Ohne bestätigtes Arbeitsergebnis" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "alle verfügbaren Modellaufrufe" })).toBeVisible();
  await page.goto(`${base}/tuesday-saved`);
  const result = page.getByRole("status").filter({ hasText: "Ergebnis vorhanden, weitere Schritte offen" });
  const draft = page.getByRole("link", { name: /CMS-Entwurf de/ });
  await expect(result).toBeVisible();
  await expect(draft).toHaveAttribute("href", `/p/${projectId}/cms/entries?entry=${draftId}`);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(draft).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(writes).toEqual([]);
});
