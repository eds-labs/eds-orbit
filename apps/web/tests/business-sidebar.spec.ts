import { readFileSync, existsSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";

test.skip(
  process.env.E2E_BUSINESS_SIDEBAR !== "1" ||
    !existsSync(".runtime/business-sidebar-browser.json"),
  "Requires isolated business sidebar fixture and dedicated config",
);

// Runs against scripts/business-sidebar-browser.ts: real authorization and
// isolated synthetic data, with no worker or external write permission.
type Account = { email: string; password: string; userId: string };
type Fixture = {
  owner: Account;
  viewer: Account;
  workspaceId: string;
  projectId: string;
  independentProjectId: string;
  secondWorkspaceId: string;
  secondProjectId: string;
};
const fixture = () =>
  JSON.parse(
    readFileSync(".runtime/business-sidebar-browser.json", "utf8"),
  ) as Fixture;
const areas = [
  "Marketing",
  "Communication",
  "Support & service",
  "ERP & inventory",
  "Finance & contracts",
  "Project management",
  "People",
  "Operations & quality",
  "Knowledge & documents",
  "AI & automation",
  "System",
];
const nav = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace", exact: true });
const area = (page: Page, name: string) =>
  nav(page).getByRole("button", {
    name: new RegExp(
      `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s*!?\\d+.*)?$`,
    ),
  });
async function openArea(page: Page, name: string) {
  const button = area(page, name);
  if ((await button.getAttribute("aria-expanded")) !== "true")
    await button.click();
}
async function signIn(page: Page, who: "owner" | "viewer" = "owner") {
  const user = fixture()[who];
  await page.goto("/");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(user.password);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/auth/sign-in/email") &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const result = await response;
    if (result.status() === 429 && attempt === 0) {
      await page.waitForTimeout(11000);
      continue;
    }
    expect(result.status()).toBe(200);
    break;
  }
  await expect(page.getByLabel(/^Account menu/)).toBeVisible();
}
async function visit(
  page: Page,
  path: string,
  projectId = fixture().projectId,
) {
  await page.goto(`/p/${projectId}${path}`);
  await expect(nav(page)).toBeAttached();
  await expect(
    page.getByText("Loading workspace…", { exact: true }),
  ).toHaveCount(0);
}
async function noOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
}

test("eleven business areas expose two levels and preserve manual expansion independently", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await visit(page, "/finance");
  await expect(nav(page).locator(".nav-group-label")).toHaveText(areas);
  await expect(
    nav(page).locator('.nav-group-head[aria-expanded="true"]'),
  ).toHaveText(["Finance & contracts"]);
  await openArea(page, "Marketing");
  await openArea(page, "Knowledge & documents");
  await expect(
    nav(page).locator('.nav-group-head[aria-expanded="true"]'),
  ).toHaveText(["Marketing", "Finance & contracts", "Knowledge & documents"]);
  await expect(nav(page).locator(".nav-group .nav-group")).toHaveCount(0);
  await expect(
    nav(page).getByRole("link", { name: "Marketing management", exact: true }),
  ).toHaveAttribute("href", `/p/${fixture().projectId}/marketing`);
  await expect(
    nav(page).getByRole("link", { name: "Social media", exact: true }),
  ).toBeVisible();
  await expect(
    nav(page).getByRole("link", { name: "Editorial plan", exact: true }),
  ).toHaveCount(0);
  await area(page, "Finance & contracts").click();
  await expect(area(page, "Finance & contracts")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  // Locale changes and unrelated renders must not reopen an explicitly closed active area.
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(nav(page)).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Arbeitsbereich", exact: true })
      .getByRole("button", { name: "Finanzen & Verträge", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await nav(page)
    .getByRole("link", { name: "Marketing management", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/marketing$`));
  await page.goBack();
  await expect(area(page, "Finance & contracts")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.reload();
  await expect(area(page, "Marketing")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(area(page, "Knowledge & documents")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test("expansion preferences are scoped to user, organization and project", async ({
  page,
  context,
}) => {
  const f = fixture();
  await signIn(page);
  await visit(page, "/social");
  await openArea(page, "People");
  await visit(page, "/social", f.independentProjectId);
  await expect(area(page, "People")).toHaveAttribute("aria-expanded", "false");
  await visit(page, "/social", f.secondProjectId);
  await expect(area(page, "People")).toHaveAttribute("aria-expanded", "false");
  await visit(page, "/social");
  await expect(area(page, "People")).toHaveAttribute("aria-expanded", "true");
  // Keep the browser's localStorage while replacing only the authenticated user.
  await context.clearCookies();
  await signIn(page, "viewer");
  await visit(page, "/social");
  await expect(area(page, "People")).toHaveAttribute("aria-expanded", "false");
});

test("independent modules remain reachable without Marketing Support Finance or Work", async ({
  page,
}) => {
  await signIn(page);
  const id = fixture().independentProjectId;
  for (const [path, name] of [
    ["/social", "Marketing"],
    ["/customer-portal", "Support & service"],
    ["/contracts", "Finance & contracts"],
    ["/hr", "People"],
  ]) {
    await visit(page, path!, id);
    await expect(area(page, name!)).toHaveAttribute("aria-expanded", "true");
    await expect(nav(page).locator('a[aria-current="page"]')).toHaveAttribute(
      "href",
      `/p/${id}${path}`,
    );
    await expect(page.getByText("Page not found", { exact: true })).toHaveCount(
      0,
    );
    await page.reload();
    await expect(nav(page).locator('a[aria-current="page"]')).toHaveAttribute(
      "href",
      `/p/${id}${path}`,
    );
  }
  for (const name of ["Marketing", "Support & service", "Finance & contracts"])
    await openArea(page, name);
  for (const path of [
    "marketing",
    "support",
    "finance",
    "work",
    "commerce",
    "representatives",
    "service",
  ])
    await expect(nav(page).locator(`a[href="/p/${id}/${path}"]`)).toHaveCount(
      0,
    );
  const response = await page.request.get(`/api/projects/${id}/modules`);
  expect(response.ok()).toBeTruthy();
  const states = (await response.json()).modules as {
    id: string;
    enabled: boolean;
  }[];
  for (const name of ["marketing", "support", "finance", "work"])
    expect(states.find((module) => module.id === name)?.enabled).toBe(false);
});

test("server capabilities retain read-only settings but hide owner-only and denied destinations", async ({
  page,
}) => {
  await signIn(page, "viewer");
  await visit(page, "/social");
  await expect(area(page, "ERP & inventory")).toHaveCount(0);
  await openArea(page, "System");
  await expect(
    nav(page).getByRole("link", { name: "Administration", exact: true }),
  ).toHaveAttribute("href", `/manage/p/${fixture().projectId}`);
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: /settings$/ }),
  ).toHaveCount(0);
  const capabilities = await (
    await page.request.get("/api/management/capabilities")
  ).json();
  const project = capabilities.projects.find(
    (item: { id: string }) => item.id === fixture().projectId,
  );
  expect(project.capabilities).toContain("project.overview");
  expect(project.capabilities).not.toContain("project.members");
  expect(project.capabilities).not.toContain("project.ai");
  expect(capabilities.system).toEqual([]);
  await expect(
    nav(page).locator(`a[href="/p/${fixture().projectId}/sales"]`),
  ).toHaveCount(0);
  const response = await page.request.get(
    `/api/organizations/${fixture().workspaceId}/modules`,
  );
  // workspaceOwnerFor deliberately conceals inaccessible organizations.
  expect(response.status()).toBe(404);
  expect((await response.json()).error.code).toBe("NOT_FOUND");
  // A direct module URL still reaches its server access boundary.
  const denied = await page.request.get(
    `/api/projects/${fixture().projectId}/finance/sales`,
  );
  expect(denied.status()).toBe(404);
  expect((await denied.json()).error.code).toBe("MODULE_NOT_AVAILABLE");
});

test("responsive shell and mobile drawer keep every destination reachable in light and dark", async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  await signIn(page);
  await visit(page, "/social");
  await page.getByRole("button", { name: "DE", exact: true }).click();
  for (const mode of ["light", "dark"] as const) {
    await page.evaluate(
      (value) => localStorage.setItem("orbit.appearance", value),
      mode,
    );
    await page.reload();
    for (const width of [320, 390, 759, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: 1000 });
      await noOverflow(page);
      if (width <= 760) {
        const local = page.getByRole("navigation", {
          name: /^Modulnavigation:/,
        });
        const disclosure = local.locator("details");
        if (
          !(await disclosure.evaluate(
            (element) => (element as HTMLDetailsElement).open,
          ))
        )
          await local.locator("summary").click();
        await expect(
          local.getByRole("link", { name: "Beiträge", exact: true }),
        ).toBeVisible();
        await local
          .getByRole("link", { name: "Beiträge", exact: true })
          .click();
        await expect(page).toHaveURL(new RegExp(`/social/posts$`));
        await noOverflow(page);
        await page.screenshot({
          path: testInfo.outputPath(`page-${mode}-${width}.png`),
          fullPage: true,
        });
        const bottom = page.getByRole("navigation", {
          name: "Mobiler Arbeitsbereich",
        });
        await expect(bottom).toBeVisible();
        await bottom.getByRole("button", { name: "Mehr", exact: true }).click();
        const dialog = page.getByRole("dialog", {
          name: "Workspace navigation",
        });
        await expect(dialog).toBeVisible();
        const system = dialog.getByRole("button", {
          name: /^System(?:\s*!?\d+.*)?$/,
        });
        await system.scrollIntoViewIfNeeded();
        await system.click();
        await noOverflow(page);
        await page.screenshot({
          path: testInfo.outputPath(`sidebar-${mode}-${width}.png`),
          fullPage: true,
        });
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(
          bottom.getByRole("button", { name: "Mehr", exact: true }),
        ).toBeFocused();
      } else {
        await page.locator("aside.sidebar").evaluate((element) => {
          element.scrollTop = 0;
        });
        await expect(
          page.getByRole("navigation", { name: "Arbeitsbereich", exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`sidebar-${mode}-${width}.png`),
          fullPage: true,
        });
      }
    }
  }
});

test("module navigation preserves functional and expert URLs and uses server feature variants", async ({
  page,
}) => {
  test.setTimeout(240000);
  await signIn(page);
  const id = fixture().projectId;
  for (const [module, path] of [
    ["marketing", "calendar"],
    ["social", "posts"],
    ["ads", "accounts"],
    ["cms", "entries"],
    ["seo", ""],
    ["knowledge", "sources"],
    ["issues", "releases"],
  ]) {
    await visit(page, `/${module}${path ? `/${path}` : ""}`);
    const local = page.getByRole("navigation", { name: /^Module navigation:/ });
    await expect(local).toBeVisible();
    await expect(local.getByRole("link", { name: /./ }).first()).toBeVisible();
    await expect(
      local.locator(
        `a[href="/p/${id}/${module}${path ? `/${path}` : ""}"]:visible`,
      ),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      nav(page).locator(`a[href="/p/${id}/${module}"]`),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".breadcrumb")).toContainText(/\S/);
    await page.reload();
    await expect(local).toBeVisible();
  }
  await visit(page, "/ads");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "Campaigns", exact: true }),
  ).toHaveCount(0);
  await visit(page, "/marketing");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "Plans", exact: true }),
  ).toBeVisible();
  await visit(page, "/knowledge");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "To review", exact: true }),
  ).toBeVisible();
  // Deterministic UI feature-off response, preserving actual membership and module
  // access from the real server. No endpoint authorization is replaced here.
  await page.route(`**/api/projects/${id}/modules?*`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        features: {
          ...body.features,
          agents: false,
          knowledgeWorkspace: false,
        },
      },
    });
  });
  await visit(page, "/marketing");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "Plans", exact: true }),
  ).toHaveCount(0);
  await visit(page, "/knowledge");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "Facts", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "To review", exact: true }),
  ).toHaveCount(0);
  for (const path of [
    "/knowledge/health",
    "/knowledge/inspector",
    "/knowledge/impact",
  ]) {
    await visit(page, path);
    await expect(page.getByText("Page not found", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("navigation", { name: /^Module navigation:/ }),
    ).toBeVisible();
  }
});

test("compact rail opens links by keyboard and touch, Escape restores focus and mobile ignores compact mode", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await visit(page, "/social");
  await page
    .getByRole("button", { name: "Compact sidebar", exact: true })
    .click();
  await expect(page.locator("aside.sidebar")).toHaveClass(/sidebar-compact/);
  const trigger = area(page, "Marketing");
  await trigger.focus();
  await page.keyboard.press("ArrowRight");
  const flyout = page.locator(".business-nav-flyout");
  await expect(flyout).toBeVisible();
  await expect(flyout.getByRole("link").first()).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("compact-keyboard-1440.png"),
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(flyout).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.dispatchEvent("pointerdown", { pointerType: "touch" });
  await trigger.click();
  await flyout.getByRole("link", { name: "Social media", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/social$`));
  await expect(flyout).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand sidebar", exact: true }),
  ).toBeVisible();
  for (const width of [761, 2560]) {
    await page.setViewportSize({ width, height: 1000 });
    const sidebar = page.locator("aside.sidebar");
    const rail = (await sidebar.boundingBox())!;
    for (const selector of [
      ".sidebar-size-toggle",
      "#project",
      ".organization-link",
      ".sidebar-personal",
      ".signout",
    ]) {
      const control = sidebar.locator(selector);
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.width, selector).toBeGreaterThanOrEqual(44);
      expect(box.height, selector).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width, selector).toBeLessThanOrEqual(
        rail.x + rail.width + 1,
      );
    }
    await page.screenshot({
      path: testInfo.outputPath(`compact-controls-${width}.png`),
      fullPage: true,
    });
    await noOverflow(page);
  }
  await page.locator("#project").selectOption(fixture().independentProjectId);
  await expect(page).toHaveURL(
    new RegExp(`/p/${fixture().independentProjectId}/social$`),
  );
  await page.locator("#project").selectOption(fixture().projectId);
  await expect(page).toHaveURL(new RegExp(`/p/${fixture().projectId}/social$`));
  await expect(page.locator("#project")).toHaveValue(fixture().projectId);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("navigation", { name: "Mobile workspace" })
    .getByRole("button", { name: "More", exact: true })
    .click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(
    drawer.getByRole("link", { name: "Social media", exact: true }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Expand sidebar", exact: true }),
  ).toBeHidden();
  await drawer.getByRole("link", { name: "Social media", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await noOverflow(page);
});

test("bookmarks retain module destinations, query/hash, breadcrumbs and mailbox redirects", async ({
  page,
}) => {
  test.setTimeout(180000);
  await signIn(page);
  const id = fixture().projectId;
  for (const [oldPath, target] of [
    ["/finance/contracts", "/contracts"],
    ["/work/personnel", "/hr"],
    ["/work/equipment", "/assets"],
    ["/work/quality", "/quality"],
    ["/work/collaboration", "/collaboration"],
  ]) {
    await visit(page, `${oldPath}?sidebar=preserved#details`);
    await expect(page).toHaveURL(
      new RegExp(`/p/${id}${target}\\?sidebar=preserved#details$`),
    );
    await expect(page.locator(".breadcrumb")).toContainText(/\S/);
    await page.reload();
    await expect(nav(page).locator('a[aria-current="page"]')).toHaveAttribute(
      "href",
      `/p/${id}${target}`,
    );
  }
  await visit(
    page,
    "/work/collaboration?mailbox=synthetic%40example.invalid#details",
  );
  await expect(page).toHaveURL(
    new RegExp(
      `/p/${id}/work/integrations\\?mailbox=synthetic%40example.invalid#details$`,
    ),
  );
  await visit(page, "/webmail");
  await expect(
    nav(page).getByRole("link", { name: /^Mailboxes/ }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Page not found", { exact: true })).toHaveCount(
    0,
  );
});

test("module availability errors hide stale destinations and retry restores authorized navigation", async ({
  page,
}) => {
  await signIn(page);
  await visit(page, "/social", fixture().independentProjectId);
  let unavailable = true;
  const id = fixture().projectId;
  await page.route(`**/api/projects/${id}/modules?*`, async (route) => {
    if (unavailable)
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "SYNTHETIC_MODULE_READ_FAILURE",
            message: "Synthetic retryable read",
          },
        }),
      });
    else await route.continue();
  });
  await visit(page, "/social");
  await expect(
    nav(page).getByRole("link", { name: "Overview", exact: true }),
  ).toBeVisible();
  await expect(nav(page).locator(`a[href="/p/${id}/social"]`)).toHaveCount(0);
  await expect(nav(page).locator(`a[href="/p/${id}/sales"]`)).toHaveCount(0);
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  unavailable = false;
  await retry.click();
  await expect(
    nav(page).getByRole("link", { name: "Social media", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: /^Module navigation:/ }),
  ).toBeVisible();
  await expect(retry).toHaveCount(0);
});
