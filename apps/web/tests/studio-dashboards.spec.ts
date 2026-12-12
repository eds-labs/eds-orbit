import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Request,
} from "./fixtures";
import type { DashboardLayout } from "../../../packages/studio/src/dashboard";
import type {
  DashboardActive,
  DashboardDetail,
} from "../src/platform/dashboard/api";

type Credentials = { email: string; password: string; userId: string };
type Fixture = Credentials & { projectId: string; viewer: Credentials };
const mode = process.env.E2E_STUDIO_DASHBOARDS;
const evidence = resolve(
  process.env.E2E_STUDIO_DASHBOARD_EVIDENCE ?? ".runtime/studio09-evidence",
);
const seed = resolve(process.env.E2E_SEED ?? ".runtime/studio09-user.json");

test.skip(
  mode !== "on" && mode !== "off",
  "requires the isolated Studio 09 browser fixtures",
);

let fixture: Fixture;
let ownerCookies: Awaited<ReturnType<BrowserContext["cookies"]>>;
let viewerCookies: Awaited<ReturnType<BrowserContext["cookies"]>>;

test.use({ viewport: { width: 1440, height: 980 } });

const dashboard = (page: Page, id: string) =>
  page.locator(`[data-dashboard-id="${id}"]`);
const card = (page: Page, id: string) =>
  page.locator(`[data-widget-id="${id}"]`);
const preview = (page: Page) =>
  page.getByRole("region", { name: "Dashboard preview", exact: true });
const properties = (page: Page) =>
  page.getByRole("region", { name: "Widget properties", exact: true });
const library = (page: Page) =>
  page.getByRole("region", { name: "Widget library", exact: true });
const instances = (page: Page) => preview(page).locator("[data-instance-id]");
const instanceOrder = (page: Page) =>
  instances(page).evaluateAll((widgets) =>
    widgets.map((widget) => widget.getAttribute("data-instance-id")),
  );
const root = () => `/p/${fixture.projectId}`;
const pathFor = (id: string) =>
  id === "orbit.home"
    ? root()
    : id === "erp.overview"
      ? root() + "/erp"
      : root() + "/dashboard/" + id;
const api = () => `/api/projects/${fixture.projectId}`;
const studio = (id: string) => api() + "/studio/dashboards/" + id;

async function session(browser: BrowserContext, user: Credentials) {
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "en"));
  await page.goto("/");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(user.password);
  const response = page.waitForResponse(
    (answer) =>
      answer.url().endsWith("/api/auth/sign-in/email") &&
      answer.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await response).status()).toBe(200);
  await page.close();
  return browser.cookies();
}

test.beforeAll(async ({ browser, baseURL }) => {
  fixture = JSON.parse(await readFile(seed, "utf8")) as Fixture;
  const owner = await browser.newContext({ baseURL });
  const viewer = await browser.newContext({ baseURL });
  try {
    ownerCookies = await session(owner, fixture);
    if (mode === "on") viewerCookies = await session(viewer, fixture.viewer);
  } finally {
    await Promise.all([owner.close(), viewer.close()]);
  }
});

test.beforeEach(async ({ context }) => {
  await context.addCookies(ownerCookies);
  await context.addInitScript(() => localStorage.setItem("orbit.locale", "en"));
});

async function shot(page: Page, file: string, fullPage = false) {
  if (fullPage) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  }
  await mkdir(evidence, { recursive: true });
  await page.screenshot({
    path: resolve(evidence, file),
    animations: "disabled",
    fullPage,
  });
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  route: string,
  data?: object,
) {
  const response = await page.request.fetch(route, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  const body = await response.text();
  expect(response.status(), `${method} ${route} ${body}`).toBe(200);
  return JSON.parse(body) as T;
}

async function open(page: Page, id: string) {
  await page.goto(pathFor(id));
  await expect(dashboard(page, id)).toBeVisible();
}

function matomoRead(request: Request) {
  return new URL(request.url()).pathname === api() + "/marketing/matomo-trend";
}

test("opens project Home, ERP, an ERP subdashboard, Marketing and Support", async ({
  page,
}) => {
  test.skip(mode === "off");
  await open(page, "orbit.home");
  await expect(
    card(page, "work.overview").getByText("My open tasks", { exact: true }),
  ).toBeVisible();
  await expect(
    card(page, "webmail.inbox").getByText(
      "No active mailbox is shared with you for reading.",
    ),
  ).toBeVisible();
  await expect(card(page, "marketing.matomo")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Robin/ })).toBeVisible();
  await shot(page, "01-project-home.png");

  await open(page, "erp.overview");
  const favorites = card(page, "erp.favorites");
  await expect(favorites).toBeVisible();
  const favoriteState = await request<{ revision: number }>(
    page,
    "GET",
    api() + "/erp-favorites",
  );
  await request(page, "PATCH", api() + "/erp-favorites", {
    revision: favoriteState.revision,
    action: "add",
    targetId: "purchase-orders-open",
  });
  await page.reload();
  await expect(favorites.getByRole("link", { name: /Open/i })).toBeVisible();
  await shot(page, "02-erp-overview.png");

  await open(page, "erp.purchasing");
  const orders = card(page, "purchasing.open-orders");
  await expect(orders).toBeVisible();
  await expect(orders.getByRole("link").first()).toHaveAttribute(
    "href",
    /status=open/,
  );
  await expect(
    orders.getByText("No open purchase orders.", { exact: true }),
  ).toBeVisible();
  await shot(page, "03-erp-purchasing.png");

  await page.setViewportSize({ width: 1440, height: 1360 });
  await open(page, "marketing.overview");
  await expect(card(page, "marketing.matomo")).toBeVisible();
  await expect(
    card(page, "marketing.matomo")
      .getByText(/of \d+ days with measurements/)
      .first(),
  ).toBeVisible();
  await card(page, "ads.accounts").scrollIntoViewIfNeeded();
  await expect(
    card(page, "ads.accounts").getByText("No ad accounts are linked."),
  ).toBeVisible();
  await shot(page, "04-marketing-overview.png", true);
  await page.setViewportSize({ width: 1440, height: 980 });

  await open(page, "support.overview");
  await expect(
    card(page, "support.overview").getByRole("link", {
      name: /Update onboarding request/,
    }),
  ).toBeVisible();
  await shot(page, "05-support-overview.png");
  for (const [width, height, file] of [
    [834, 1112, "16-tablet-dashboard.png"],
    [390, 844, "17-smartphone-dashboard.png"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await open(page, "marketing.overview");
    await expect(
      card(page, "marketing.matomo").getByText(/of \d+ days with measurements/),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await shot(page, file);
  }
});

test("designs a shared dashboard with synthetic data and restores a previous revision", async ({
  page,
}) => {
  test.skip(mode === "off");
  const id = "marketing.overview";
  const studioRoute = studio(id);
  await open(page, id);
  const old = await request<DashboardDetail>(page, "GET", studioRoute);
  const initialDraft = await request<DashboardDetail>(
    page,
    "PUT",
    studioRoute + "/draft",
    {
      expectedRevision: old.revision,
      name: "Synthetic baseline dashboard",
      layout: old.standardLayout,
    },
  );
  const initial = await request<DashboardDetail>(
    page,
    "POST",
    studioRoute + "/publish",
    {
      expectedRevision: initialDraft.revision,
    },
  );
  const businessRequests: string[] = [];
  const identifyBusinessRequest = (req: Request) => {
    const path = new URL(req.url()).pathname;
    if (
      path.startsWith(api() + "/marketing/") ||
      path.startsWith(api() + "/social/") ||
      path.startsWith(api() + "/cms/") ||
      path.startsWith(api() + "/support/")
    )
      businessRequests.push(path);
  };
  page.on("request", identifyBusinessRequest);
  await page.goto(
    `/manage/system/studio?panel=dashboards&dashboard=${id}&project=${fixture.projectId}`,
  );
  await expect(preview(page)).toBeVisible();
  await expect(
    preview(page).getByText("Example data", { exact: true }),
  ).toBeVisible();
  await expect(library(page)).toBeVisible();
  await shot(page, "06-dashboard-designer.png", true);

  await library(page).getByLabel("Search widgets").fill("Website activity");
  await expect(
    library(page).getByRole("button", {
      name: "Add widget · Website activity",
    }),
  ).toBeEnabled();
  await library(page).screenshot({
    path: resolve(evidence, "07-widget-library.png"),
    animations: "disabled",
  });
  const count = await instances(page).count();
  await library(page)
    .getByRole("button", { name: "Add widget · Website activity" })
    .click();
  await expect(instances(page)).toHaveCount(count + 1);
  await preview(page)
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(instances(page)).toHaveCount(count);
  await preview(page)
    .getByRole("button", { name: "Redo", exact: true })
    .click();
  await expect(instances(page)).toHaveCount(count + 1);

  await properties(page)
    .getByLabel("Title", { exact: true })
    .fill("Acquisition · website activity");
  await properties(page).screenshot({
    path: resolve(evidence, "08-widget-properties.png"),
    animations: "disabled",
  });
  const sizePreview = preview(page).locator(
    '[data-instance-id][data-selected="true"]',
  );
  const beforeSize = await sizePreview.boundingBox();
  const resizeStart = performance.now();
  await properties(page).getByLabel("Width", { exact: true }).selectOption("8");
  await expect(sizePreview).toHaveCSS("--widget-width", "8");
  const afterSize = await sizePreview.boundingBox();
  const resizeMs = Math.round(performance.now() - resizeStart);
  expect(afterSize?.width ?? 0).toBeGreaterThan(beforeSize?.width ?? 0);
  if (process.env.E2E_STUDIO_DASHBOARD_PERF === "1") {
    await writeFile(
      resolve(evidence, "designer-resize.json"),
      JSON.stringify(
        {
          environment:
            process.env.E2E_STUDIO_PRODUCTION === "1"
              ? "Production build"
              : "Next development build",
          sample:
            "One width change, from six to eight grid columns. Playwright action start to observed card layout.",
          resizeMs,
          beforeWidthPx: beforeSize?.width,
          afterWidthPx: afterSize?.width,
        },
        null,
        2,
      ),
    );
  }
  await properties(page)
    .getByLabel("Height", { exact: true })
    .selectOption("tall");
  await properties(page).getByLabel("Display variant").selectOption("bar");
  await preview(page).getByRole("button", { name: "Add section" }).click();
  await properties(page)
    .getByLabel("Section", { exact: true })
    .selectOption({ label: "New section" });
  await expect(
    preview(page).getByRole("region", { name: "New section" }),
  ).toContainText("Acquisition · website activity");

  await expect(sizePreview).toHaveAttribute("data-height", "tall");
  await preview(page).screenshot({
    path: resolve(evidence, "09-widget-size.png"),
    animations: "disabled",
  });
  const layoutFilter = preview(page).getByLabel("Period", { exact: true });
  await layoutFilter.selectOption("28d");
  await expect(layoutFilter).toHaveValue("28d");
  await shot(page, "10-dashboard-filters.png");

  const previewOrder = await instanceOrder(page);

  await preview(page)
    .getByRole("button", { name: "Tablet", exact: true })
    .click();
  await expect(preview(page).locator('[data-device="tablet"]')).toBeVisible();
  await expect.poll(() => instanceOrder(page)).toEqual(previewOrder);
  await shot(page, "14-tablet-preview.png", true);
  await preview(page)
    .getByRole("button", { name: "Phone", exact: true })
    .click();
  await expect(preview(page).locator('[data-device="phone"]')).toBeVisible();
  await expect.poll(() => instanceOrder(page)).toEqual(previewOrder);
  await shot(page, "15-smartphone-preview.png", true);
  await preview(page)
    .getByRole("button", { name: "Automatic", exact: true })
    .click();
  const before = await instanceOrder(page);
  const action = preview(page).getByRole("button", {
    name: "Move widget · Website activity",
    exact: true,
  });
  const drag = preview(page).locator('[data-instance-id="marketing.matomo"]');
  await action.focus();
  await action.press("Space");
  await expect(action).toHaveAttribute("aria-pressed", "true");
  await action.press("ArrowRight");
  await action.press("Space");
  await expect.poll(() => instanceOrder(page)).not.toEqual(before);

  const pointerOrder = await instanceOrder(page);
  const next = preview(page).locator('[data-instance-id="marketing.overview"]');
  await action.scrollIntoViewIfNeeded();
  const source = await action.boundingBox();
  const from = await drag.boundingBox();
  const target = await next.boundingBox();
  if (!source || !from || !target)
    throw new Error("Missing mounted dashboard drag bounds");
  const x = source.x + source.width / 2;
  const y = source.y + source.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2 + x - from.x - from.width / 2,
    target.y + target.height / 2 + y - from.y - from.height / 2,
    { steps: 12 },
  );
  await expect(drag).toHaveAttribute("data-dragging", "true");
  await page.mouse.up();
  await expect.poll(() => instanceOrder(page)).not.toEqual(pointerOrder);
  expect(businessRequests).toEqual([]);

  await expect(async () => {
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    expect(
      (await request<DashboardDetail>(page, "GET", studioRoute)).draft?.layout
        ?.filters.period,
    ).toBe("28d");
  }).toPass({ timeout: 5000 });
  await expect
    .poll(
      async () =>
        (await request<DashboardDetail>(page, "GET", studioRoute)).draft?.layout
          ?.filters.period,
    )
    .toBe("28d");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Confirm layout change" })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await request<DashboardDetail>(page, "GET", studioRoute)).published
          ?.layout?.filters.period,
    )
    .toBe("28d");
  const saved = await request<DashboardDetail>(page, "GET", studioRoute);
  expect(
    saved.published?.layout?.sections.flatMap((section) => section.widgets),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        width: 8,
        height: "tall",
        config: expect.objectContaining({
          title: "Acquisition · website activity",
        }),
      }),
    ]),
  );

  page.off("request", identifyBusinessRequest);
  await open(page, id);
  await expect(card(page, "marketing.matomo")).toHaveCount(2);
  await request(page, "POST", studioRoute + "/restore", {
    expectedRevision: saved.revision,
    revision: initial.published?.revision,
  });
  await page.reload();
  await expect(card(page, "marketing.matomo")).toHaveCount(1);
});

test("places a domain widget on Home independently and persists personal adjustments", async ({
  page,
}) => {
  test.skip(mode === "off");
  const id = "support.overview";
  await open(page, id);
  await dashboard(page, id)
    .getByRole("button", { name: "Edit dashboard" })
    .click();
  const personal = page.getByRole("region", {
    name: "Personal dashboard",
    exact: true,
  });
  await personal.getByRole("button", { name: "Support", exact: true }).click();
  await expect(properties(page)).toBeVisible();
  await properties(page)
    .getByLabel("Title", { exact: true })
    .fill("Support at a glance");
  await properties(page).getByLabel("Width", { exact: true }).selectOption("6");
  await shot(page, "11-personal-adjustment.png");
  await page
    .getByRole("button", { name: "Save personal layout", exact: true })
    .click();
  await expect(
    card(page, "support.overview").getByRole("heading", {
      name: "Support at a glance",
    }),
  ).toBeVisible();

  await card(page, "support.overview")
    .getByRole("button", { name: "Show on project home Support" })
    .click();
  await expect
    .poll(async () => {
      const state = await request<DashboardActive>(
        page,
        "GET",
        studio("orbit.home") + "/active",
      );
      return state.layout.sections
        .flatMap((section) => section.widgets)
        .some(({ widgetId }) => widgetId === "support.overview");
    })
    .toBe(true);
  await page.setViewportSize({ width: 1440, height: 1540 });
  await open(page, "orbit.home");
  await card(page, "support.overview").scrollIntoViewIfNeeded();
  await expect(
    card(page, "support.overview").getByRole("link", {
      name: /Update onboarding request/,
    }),
  ).toBeVisible();
  await expect(
    card(page, "support.overview").getByRole("heading", {
      name: "Support at a glance",
    }),
  ).toBeVisible();
  await shot(page, "12-global-placement.png", true);
  await dashboard(page, "orbit.home")
    .getByRole("button", { name: "Edit dashboard" })
    .click();
  await personal
    .getByRole("button", { name: "Support at a glance", exact: true })
    .click();
  await properties(page)
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save personal layout", exact: true })
    .click();
  await expect(card(page, "support.overview")).toHaveCount(0);
  await open(page, id);
  await expect(
    card(page, "support.overview").getByRole("heading", {
      name: "Support at a glance",
    }),
  ).toBeVisible();
});

test("resolves a viewer role profile while protecting sensitive ERP widgets", async ({
  page,
  context,
}) => {
  test.skip(mode === "off");
  const id = "support.overview";
  await open(page, id);
  const { standardLayout } = await request<DashboardDetail>(
    page,
    "GET",
    studio(id),
  );
  const configuration: DashboardLayout = {
    ...standardLayout,
    sections: standardLayout.sections.map((s) => ({
      ...s,
      title: "Service queue · Viewer",
      widgets: s.widgets.map((widget) => ({
        ...widget,
        config: { title: "Viewer support queue" },
      })),
    })),
  };
  const path = api() + "/studio/profiles";
  const { id: profileId, revision } = await request<{
    id: string;
    revision: number;
  }>(page, "POST", path, {
    document: {
      schemaVersion: 1,
      name: "Service viewer",
      assignments: { userIds: [], roles: [{ role: "viewer" }] },
      views: [
        {
          kind: "dashboard",
          viewKey: id,
          source: "configuration",
          configuration,
        },
      ],
      policy: { widgetConfig: false },
    },
  });
  await request(page, "POST", `${path}/${profileId}/publish`, {
    expectedRevision: revision,
  });
  await context.clearCookies();
  await context.addCookies(viewerCookies);
  await open(page, id);
  await expect(
    card(page, "support.overview").getByRole("heading", {
      name: "Viewer support queue",
    }),
  ).toBeVisible();
  const active = await request<DashboardActive>(
    page,
    "GET",
    studio(id) + "/active",
  );
  expect(active.profile).toMatchObject({ profileId, level: "role" });
  expect(active.policy.widgetConfig).toBe(false);
  await shot(page, "13-role-dashboard.png");
  await open(page, "erp.overview");
  await expect(card(page, "finance.overview")).toHaveCount(0);
  await expect(card(page, "purchasing.open-orders")).toHaveCount(0);
  const denied = await page.request.get(studio("erp.purchasing") + "/active");
  expect(denied.status()).toBe(404);
});

test("closes a personal draft when a revalidation revokes widget access", async ({
  page,
}) => {
  test.skip(mode === "off");
  await open(page, "orbit.home");
  await page
    .getByRole("button", { name: "Edit dashboard", exact: true })
    .click();
  await expect(library(page)).toBeVisible();
  await expect(
    library(page).getByText("My tasks", { exact: true }),
  ).toBeVisible();
  await page.route(
    /\/studio\/dashboards\/orbit\.home\/active\?/,
    async (route) => {
      const response = await route.fetch();
      const state = (await response.json()) as DashboardActive;
      state.availableWidgetIds = state.availableWidgetIds.filter(
        (id) => id !== "work.overview",
      );
      state.layout.sections.forEach((section) => {
        section.widgets = section.widgets.filter(
          ({ widgetId }) => widgetId !== "work.overview",
        );
      });
      await route.fulfill({ response, json: state });
    },
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(library(page)).toHaveCount(0);
  await expect(
    page.getByText("Access changed. The personal draft was closed."),
  ).toBeVisible();
  await expect(card(page, "work.overview")).toHaveCount(0);
});

test("restores the original Home and ERP with the flag disabled", async ({
  page,
}) => {
  test.skip(mode !== "off");
  await page.goto(root());
  await expect(
    page.getByRole("button", { name: "Customize dashboard" }),
  ).toBeVisible();
  await expect(dashboard(page, "orbit.home")).toHaveCount(0);
  await expect(
    (await page.request.get(studio("orbit.home") + "/active")).status(),
  ).toBe(404);
  await page.goto(pathFor("erp.overview"));
  await expect(
    page.getByRole("heading", { name: "ERP dashboard", exact: true }),
  ).toBeVisible();
  await expect(dashboard(page, "erp.overview")).toHaveCount(0);
});

test("measures 5, 10, 20 and 40 Matomo placements against one bounded source", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    mode === "off" ||
      process.env.E2E_STUDIO_DASHBOARD_PERF !== "1" ||
      browserName !== "chromium",
  );
  test.setTimeout(180_000);
  const id = "marketing.overview";
  const path = studio(id);
  await open(page, id);
  const records = [];
  const dashboardSwitches: {
    round: number;
    homeMs: number;
    marketingMs: number;
    heapBytes: number | undefined;
  }[] = [];
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const memory = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "JSHeapUsedSize")?.value;
  };
  try {
    for (const count of [5, 10, 20, 40]) {
      const current = await request<DashboardDetail>(page, "GET", path);
      const layout: DashboardLayout = {
        schemaVersion: 1,
        dashboardId: id,
        sections: [
          {
            id: "benchmark",
            title: "Synthetic stored Matomo reports",
            collapsible: false,
            widgets: Array.from({ length: count }, (_, index) => ({
              id: `benchmark-${index}`,
              widgetId: "marketing.matomo",
              width: 3,
              height: "compact",
              config: { filterMode: "dashboard" },
            })),
          },
        ],
        filters: { period: "7d", metric: "visits" },
      };
      const saved = await request<DashboardDetail>(
        page,
        "PUT",
        path + "/draft",
        {
          expectedRevision: current.revision,
          name: "Synthetic AP09 browser benchmark",
          layout,
        },
      );
      await request(page, "POST", path + "/publish", {
        expectedRevision: saved.revision,
      });
      let reads = 0;
      let trend = 0;
      let providers = 0;
      const inspect = (req: Request) => {
        const url = new URL(req.url());
        if (url.pathname.startsWith("/api/")) reads++;
        if (matomoRead(req)) trend++;
        if (url.origin !== new URL(page.url()).origin) providers++;
      };
      page.on("request", inspect);
      const start = Date.now();
      await open(page, id);
      await expect(card(page, "marketing.matomo")).toHaveCount(count);
      await expect(
        card(page, "marketing.matomo")
          .first()
          .getByText(/of \d+ days with measurements/)
          .first(),
      ).toBeVisible();
      const firstWidgetMs = Date.now() - start;
      const loadRequests = reads;
      const loadTrendRequests = trend;
      const filterStart = Date.now();
      await Promise.all([
        page.waitForResponse(
          (response) =>
            matomoRead(response.request()) &&
            response.url().includes("days=28"),
        ),
        dashboard(page, id)
          .getByRole("combobox", { name: "Period", exact: true })
          .selectOption("28d"),
      ]);
      await expect(
        card(page, "marketing.matomo")
          .first()
          .getByText(/27 of 28 days with measurements/),
      ).toBeVisible();
      const filterMs = Date.now() - filterStart;
      const heapBytes = await memory();
      page.off("request", inspect);
      expect(loadTrendRequests).toBeGreaterThan(0);
      expect(loadTrendRequests).toBeLessThan(count);
      expect(trend - loadTrendRequests).toBeLessThan(count);
      expect(providers).toBe(0);
      records.push({
        count,
        firstWidgetMs,
        loadRequests,
        loadTrendRequests,
        filterMs,
        filterTrendRequests: trend - loadTrendRequests,
        heapBytes,
        externalBrowserRequests: providers,
      });
    }
    const documentStart = await page.evaluate(() => performance.timeOrigin);
    for (const round of [1, 2, 3]) {
      const homeStart = performance.now();
      await page
        .getByRole("navigation", { name: "Workspace", exact: true })
        .getByRole("link", { name: "Overview", exact: true })
        .click();
      await expect(dashboard(page, "orbit.home")).toBeVisible();
      const homeMs = Math.round(performance.now() - homeStart);

      const marketingStart = performance.now();
      await page
        .getByRole("navigation", { name: "Area dashboards", exact: true })
        .getByRole("link", { name: "Marketing dashboard", exact: true })
        .click();
      await expect(card(page, "marketing.matomo")).toHaveCount(40);
      await expect(
        card(page, "marketing.matomo")
          .first()
          .getByText(/6 of 7 days with measurements/),
      ).toBeVisible();
      const marketingMs = Math.round(performance.now() - marketingStart);

      expect(await page.evaluate(() => performance.timeOrigin)).toBe(
        documentStart,
      );
      dashboardSwitches.push({
        round,
        homeMs,
        marketingMs,
        heapBytes: await memory(),
      });
    }
  } finally {
    const current = await request<DashboardDetail>(page, "GET", path);
    await request(page, "POST", path + "/restore-standard", {
      expectedRevision: current.revision,
    });
    await cdp.detach();
  }
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(evidence, "marketing-load.json"),
    JSON.stringify(
      {
        environment:
          process.env.E2E_STUDIO_PRODUCTION === "1"
            ? "Production build"
            : "Next development build",
        source:
          "Stored synthetic snapshots served by the real local API without a provider connector or worker.",
        baselineLimit:
          "Legacy Home supports distinct registered widgets and cannot render 20 or 40 instances of one definition.",
        records,
        switchSample:
          "Three in-document trips from 40-instance Marketing to Project Home and back. Heap measured after Chromium GC. This is a short sample.",
        dashboardSwitches,
      },
      null,
      2,
    ),
  );
});

test("measures matching project Home placements for the legacy and Studio grids", async ({
  page,
}) => {
  test.skip(process.env.E2E_STUDIO_DASHBOARD_PERF !== "1");
  test.setTimeout(120_000);
  const oldPath = api() + "/home-layout";
  const studioPath = studio("orbit.home");
  await page.goto(root());
  const ids = [
    "support.overview",
    "work.overview",
    "marketing.overview",
    "finance.overview",
    "platform.system-status",
    "issues.overview",
    "knowledge.overview",
    "social.upcoming",
    "webmail.mailboxes",
    "cms.publishing",
  ];
  const records = [];
  for (const count of [5, 10]) {
    const widgets = ids
      .slice(0, count)
      .map((id) => ({ id, size: "compact" as const }));
    if (mode === "off") {
      const current = await request<{ revision: number }>(page, "GET", oldPath);
      await request(page, "PUT", oldPath, {
        revision: current.revision,
        widgets,
      });
    } else {
      const current = await request<DashboardActive>(
        page,
        "GET",
        studioPath + "/active",
      );
      const layout: DashboardLayout = {
        schemaVersion: 1,
        dashboardId: "orbit.home",
        filters: {},
        sections: [
          {
            id: "common-layout",
            title: "",
            collapsible: false,
            widgets: widgets.map(({ id }) => ({
              id,
              widgetId: id,
              width: 3,
              height: "compact",
              config: {},
            })),
          },
        ],
      };
      await request(page, "PUT", studioPath + "/personal", {
        expectedRevision: current.personal.revision,
        baseToken: current.personal.baseToken,
        layout,
      });
    }
    let requests = 0;
    const countRequests = (request: Request) => {
      if (new URL(request.url()).pathname.startsWith("/api/")) requests++;
    };
    page.on("request", countRequests);
    const started = Date.now();
    await page.goto(root());
    const widgetsInDom =
      mode === "off"
        ? page.locator("li[data-widget]")
        : dashboard(page, "orbit.home").locator("[data-widget-id]");
    await expect(widgetsInDom).toHaveCount(count);
    const first = widgetsInDom.first();
    await expect(
      first.getByRole("link", { name: /Update onboarding request/ }),
    ).toBeVisible();
    records.push({ count, firstWidgetMs: Date.now() - started, requests });
    page.off("request", countRequests);
  }
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(
      evidence,
      mode === "off" ? "legacy-home-load.json" : "studio-home-load.json",
    ),
    JSON.stringify(
      {
        environment:
          process.env.E2E_STUDIO_PRODUCTION === "1"
            ? "Production build"
            : "Next development build",
        source:
          "Same ordered Home widget definitions and stored synthetic data under both feature states.",
        records,
      },
      null,
      2,
    ),
  );
});

test("refreshes authorized Matomo data and pauses a collapsed section", async ({
  page,
}) => {
  test.skip(mode === "off");
  const id = "marketing.overview";
  const path = studio(id);
  const title = "Synthetic refresh controls";
  await page.clock.install();
  await open(page, id);
  const initial = await request<DashboardActive>(page, "GET", path + "/active");
  const response = await request<DashboardActive>(
    page,
    "PUT",
    path + "/personal",
    {
      expectedRevision: initial.personal.revision,
      baseToken: initial.personal.baseToken,
      layout: {
        schemaVersion: 1,
        dashboardId: id,
        filters: { period: "7d", metric: "visits" },
        sections: [
          {
            id: "refresh-test",
            title,
            collapsible: true,
            widgets: [
              {
                id: "refresh-matomo",
                widgetId: "marketing.matomo",
                width: 6,
                height: "compact",
                config: { filterMode: "dashboard", refreshSeconds: 300 },
              },
            ],
          },
        ],
      } satisfies DashboardLayout,
    },
  );
  let observed = 0;
  let unavailable = false;
  await page.route(
    (url) => url.pathname === api() + "/marketing/matomo-trend",
    async (route) => {
      observed++;
      if (unavailable) {
        await route.fulfill({
          status: 503,
          json: { error: { code: "SYNTHETIC_UNAVAILABLE" } },
        });
        return;
      }
      await route.fallback();
    },
  );
  try {
    await page.reload();
    const trend = card(page, "marketing.matomo");
    await expect(
      trend.getByText("6 of 7 days with measurements", { exact: false }),
    ).toBeVisible();
    await expect(trend.locator("time")).toHaveAttribute("datetime", /T/);
    await trend.getByText("Show daily values").click();
    await expect(
      trend.getByRole("cell", { name: "Missing", exact: true }),
    ).toBeVisible();
    await expect(
      trend.getByRole("cell", { name: "0", exact: true }),
    ).toBeVisible();

    const opened = observed;
    unavailable = true;
    await trend.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect.poll(() => observed).toBeGreaterThan(opened);
    await expect(trend.getByRole("alert")).toBeVisible();
    await expect(trend.getByRole("table")).toHaveCount(0);

    unavailable = false;
    await trend.getByRole("button", { name: /Retry|Try again/i }).click();
    await expect(
      trend.getByText("6 of 7 days with measurements", { exact: false }),
    ).toBeVisible();

    const recovered = observed;
    await page.clock.fastForward(300_001);
    await expect.poll(() => observed).toBeGreaterThan(recovered);

    const collapse = dashboard(page, id).getByRole("button", {
      name: title,
      exact: true,
    });
    await collapse.click();
    await expect(trend).toHaveCount(0);
    const paused = observed;
    await page.clock.fastForward(300_001);
    expect(observed).toBe(paused);
    await collapse.click();
    await expect(
      trend.getByText("6 of 7 days with measurements", { exact: false }),
    ).toBeVisible();
    expect(observed).toBeGreaterThan(paused);
  } finally {
    await request(page, "POST", path + "/personal/reset", {
      expectedRevision: response.personal.revision,
      baseToken: response.personal.baseToken,
    });
  }
});

test("removes a revoked mailbox from the dashboard and stops its inbox polling", async ({
  page,
}) => {
  test.skip(mode === "off");
  await page.clock.install();
  const id = "00000000-0000-4000-8000-000000000091";
  const address = "dashboard-mailbox-access@example.invalid";
  const subject = "Synthetic mailbox subject before revocation";
  const sender = "Synthetic mailbox sender";
  const listPath = api() + "/webmail/mailboxes";
  const inboxPath = listPath + "/" + id + "/inbox-summary";
  let revoked = false;
  let inboxRequests = 0;
  await page.route(
    (url) => url.pathname === listPath,
    (route) =>
      route.fulfill({
        json: {
          origin: "https://mail.example.invalid",
          mailboxes: revoked
            ? []
            : [
                {
                  id,
                  address,
                  displayName: null,
                  status: "ok",
                  sync: "ok",
                  lastError: null,
                  sensitive: true,
                  capabilities: {
                    read: true,
                    send: false,
                    organize: false,
                    convert: false,
                    manage: false,
                  },
                },
              ],
        },
      }),
  );
  await page.route(
    (url) => url.pathname === inboxPath,
    (route) => {
      inboxRequests++;
      return revoked
        ? route.fulfill({
            status: 403,
            json: { error: { code: "WEBMAIL_MAILBOX_FORBIDDEN" } },
          })
        : route.fulfill({
            json: {
              unread: 1,
              messages: [
                {
                  uid: 42,
                  subject,
                  sender,
                  receivedAt: "2026-12-11T12:00:00Z",
                  unread: true,
                },
              ],
            },
          });
    },
  );
  await open(page, "orbit.home");
  const inbox = card(page, "webmail.inbox");
  await expect(inbox.getByText(address, { exact: true })).toBeVisible();
  await expect(inbox.getByText(subject, { exact: true })).toBeVisible();
  await expect(inbox.getByText(sender, { exact: true })).toBeVisible();
  const previouslyAuthorized = inboxRequests;

  revoked = true;
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === inboxPath &&
        response.status() === 403,
    ),
    inbox.getByRole("button", { name: "Refresh", exact: true }).first().click(),
  ]);
  await expect(inbox.getByText(address, { exact: true })).toHaveCount(0);
  await expect(inbox.getByText(subject, { exact: true })).toHaveCount(0);
  await expect(inbox.getByText(sender, { exact: true })).toHaveCount(0);
  expect(inboxRequests).toBe(previouslyAuthorized + 1);

  await page.clock.fastForward(180_001);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === listPath && response.ok(),
    ),
    inbox.getByRole("button", { name: "Refresh", exact: true }).click(),
  ]);
  await expect(
    inbox.getByText("No active mailbox is shared with you for reading."),
  ).toBeVisible();
  expect(inboxRequests).toBe(previouslyAuthorized + 1);

  revoked = false;
  await inbox
    .getByRole("button", { name: "Check mailbox access", exact: true })
    .click();
  await expect(inbox.getByText(address, { exact: true })).toBeVisible();
  await expect(inbox.getByText(subject, { exact: true })).toBeVisible();
  expect(inboxRequests).toBe(previouslyAuthorized + 2);
});
