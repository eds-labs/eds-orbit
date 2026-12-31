import type { Locator, Page } from "@playwright/test";
import { expect, openOrbit, openQuickEdit, settle, test } from "./fixtures";

const desktop = { width: 1440, height: 960 };
const tablet = { width: 820, height: 960 };
const phone = { width: 390, height: 844 };
const options = {
  animations: "disabled",
  caret: "hide",
  scale: "css",
  timeout: 25_000,
} as const;

const rasterNoise: Record<
  string,
  { threshold?: number; maxDiffPixels?: number }
> = {
  // Software captures vary at the avatar border and at two measured
  // antialiased pixels on the layout-profile icon.
  "shell-expanded-light-en": { threshold: 0.008, maxDiffPixels: 2 },
  // The compact navigation outline can round the blue channel by one level.
  "shell-compact-dark-de": { threshold: 0.002 },
  // The tablet capture also includes the avatar border above the tall preview.
  "studio-preview-tablet-light-en": { threshold: 0.008 },
  // Repeated software captures varied by at most three RGB levels on these gradients.
  "settings-profile-light-en": { threshold: 0.012 },
  "settings-appearance-dark-de": { threshold: 0.012 },
  // Chromium rounds the dialog surface and focus outline by up to two RGB levels.
  "shared-category-dialog-light-en": { threshold: 0.008, maxDiffPixels: 2 },
  // The pinned Chromium captures alternate at one antialiased pixel of
  // the mandate footer, both on GitHub Actions and locally.
  "erp-articles-category-light-de": { threshold: 0.008, maxDiffPixels: 1 },
  // The repeated ODS 06.1 captures differ by one RGB level on these edges.
  "erp-articles-empty-dark-en": { threshold: 0.008 },
  "erp-articles-error-light-en": { threshold: 0.008 },
  "erp-articles-initial-loading-light-en": { threshold: 0.008 },
  // The pinned GitHub capture differs by 45 compared pixels in the fixture
  // account avatar. The full article and the rest of the shell match exactly.
  "erp-article-full-studio-light-en": { maxDiffPixels: 45 },
  // The pinned Linux capture rounds nine edge pixels by one RGB level.
  "erp-article-full-native-mobile-dark-de": { threshold: 0.004 },
  "studio-quick-desktop-light-en": { threshold: 0.008 },
};

async function screenshot(page: Page, name: string, region?: Locator) {
  await settle(page);
  const comparison = { ...options, ...rasterNoise[name] };
  if (region) {
    await expect(region).toBeVisible();
    await expect(region).toHaveScreenshot(name + ".png", comparison);
  } else {
    await expect(page).toHaveScreenshot(name + ".png", comparison);
  }
}

async function stabilizeFixtureAvatar(page: Page) {
  const avatar = page.getByLabel("Account menu: Orbit Design Fixture");
  await expect(avatar).toBeVisible();
  await avatar.evaluate((element) =>
    element.style.setProperty("color", "transparent", "important"),
  );
}

async function readyHome(page: Page) {
  const attention = page.locator(".attention-panel");
  await expect(attention).toBeVisible();
  await expect(attention).not.toHaveAttribute("aria-busy", "true", {
    timeout: 25_000,
  });
  const dashboard = page.locator('[data-dashboard-id="orbit.home"]');
  await expect(dashboard).toBeVisible({ timeout: 25_000 });
  await expect
    .poll(
      () =>
        dashboard.locator('[aria-busy="true"]').evaluateAll(
          (nodes) =>
            nodes.filter((node) => {
              const { top, bottom } = node.getBoundingClientRect();
              return top < innerHeight && bottom > 0;
            }).length,
        ),
      { timeout: 25_000 },
    )
    .toBe(0);
}

function articleTable(page: Page) {
  return page.getByRole("table", { name: /^(Articles|Artikel)$/ });
}

function results(page: Page) {
  return page.getByRole("region", {
    name: /^(Article results|Artikelergebnisse)$/,
  });
}

function details(page: Page) {
  return page.getByRole("region", {
    name: /^(Article quick details|Artikelschnelldetails)$/,
  });
}

async function revealCategoryTree(page: Page) {
  const tree = page.getByRole("navigation", {
    name: /^(Category tree|Kategoriebaum)$/,
  });
  if (!(await tree.isVisible())) {
    await page
      .getByRole("button", { name: /^(Workspace context|Arbeitskontext)$/ })
      .click();
  }
  await expect(tree).toBeVisible();
  return tree;
}

test(
  "shell-expanded-light-en — shell expanded on desktop",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, orbit.home, { appearance: "light", locale: "en" });
    await readyHome(page);
    await expect(
      page.getByRole("button", { name: "Compact sidebar" }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#workspace-navigation")).toBeVisible();
    await stabilizeFixtureAvatar(page);
    if (process.env.ODS04_NEGATIVE_VISUAL === "1") {
      await page.addStyleTag({
        content: ".topbar { background: rgb(255, 0, 170) !important; }",
      });
    }
    await screenshot(page, "shell-expanded-light-en");
  },
);

test(
  "shell-compact-dark-de — shell compact on desktop",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, orbit.home, { appearance: "dark", locale: "de" });
    await readyHome(page);
    await page
      .getByRole("button", { name: "Seitenleiste verkleinern" })
      .click();
    await expect(
      page.getByRole("button", { name: "Seitenleiste erweitern" }),
    ).toHaveAttribute("aria-pressed", "true");
    await screenshot(page, "shell-compact-dark-de");
  },
);

test(
  "shell-drawer-dark-de — shell drawer on a phone",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(phone);
    await openOrbit(page, orbit.home, { appearance: "dark", locale: "de" });
    await readyHome(page);
    const button = page
      .getByRole("navigation", { name: "Mobiler Arbeitsbereich" })
      .getByRole("button", { name: "Mehr", exact: true });
    await button.click();
    await expect(page.locator("#workspace-navigation")).toHaveRole("dialog");
    await screenshot(page, "shell-drawer-dark-de");
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  },
);

test(
  "settings-profile-light-en — settings profile on desktop",
  { tag: "@visual" },
  async ({ page }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, "/manage/me/profile", {
      appearance: "light",
      locale: "en",
    });
    const profile = page
      .getByRole("heading", { name: "Profile", exact: true })
      .locator("xpath=ancestor::section[1]");
    await expect(
      profile.getByRole("textbox", { name: "Name", exact: true }),
    ).toBeVisible();
    await screenshot(page, "settings-profile-light-en", profile);
  },
);

test(
  "settings-appearance-dark-de — appearance settings on a tablet",
  { tag: "@visual" },
  async ({ page }) => {
    await page.setViewportSize({ ...tablet, height: 700 });
    await openOrbit(page, "/manage/me/profile", {
      appearance: "dark",
      locale: "de",
    });
    const account = page.locator(".user-menu > summary");
    await account.click();
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitemradio", { name: "Dunkel", exact: true }),
    ).toHaveAttribute("aria-checked", "true");
    // Fixture login addresses are generated per run. Keep the menu's
    // geometry while excluding this unrelated synthetic identity value.
    await expect(menu.locator(".user-menu-who > small")).toHaveCount(1);
    await page.addStyleTag({
      content: `
        .user-menu-who > small { visibility: hidden !important; }
        /* Anchor the decorative gradients to the captured viewport. The
           document below it can settle at a different height as sections load. */
        .standalone-page { background-size: 100% 100vh; background-repeat: no-repeat; }
      `,
    });
    await screenshot(page, "settings-appearance-dark-de");
  },
);

test(
  "erp-articles-category-light-de — populated article list with a selected category",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, orbit.articles, {
      appearance: "light",
      locale: "de",
    });
    const tree = await revealCategoryTree(page);
    const category = tree
      .locator(`[data-category-drop-target="${orbit.category.id}"]`)
      .locator("button[aria-description]");
    await category.click();
    await expect(category).toHaveAttribute("aria-current", "true");
    await expect(
      page.getByRole("region", { name: "Artikel", exact: true }),
    ).not.toHaveAttribute("aria-busy", "true", { timeout: 25_000 });
    await expect(
      articleTable(page).getByRole("button", { name: orbit.article.sku }),
    ).toBeVisible();
    await screenshot(
      page,
      "erp-articles-category-light-de",
      page.getByRole("main"),
    );
  },
);

test(
  "erp-category-tree-dark-en — work context and category hierarchy at tablet width",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(tablet);
    await openOrbit(page, orbit.articles, { appearance: "dark", locale: "en" });
    const tree = await revealCategoryTree(page);
    const child = tree.locator(
      `[data-category-drop-target="${orbit.subcategory.id}"] button[aria-description]`,
    );
    if (!(await child.isVisible())) {
      await tree
        .getByRole("button", {
          name: `Expand ${orbit.category.name}`,
          exact: true,
        })
        .click();
    }
    await expect(child).toBeVisible();
    await screenshot(page, "erp-category-tree-dark-en", page.getByRole("main"));
  },
);

test(
  "erp-articles-native-mobile-light-en — native article list with Studio disabled",
  { tag: ["@visual", "@studio-off"] },
  async ({ page, orbit }) => {
    expect(orbit.studioEnabled).toBe(false);
    await page.setViewportSize(phone);
    await openOrbit(page, orbit.articles, {
      appearance: "light",
      locale: "en",
    });
    await expect(
      articleTable(page).getByRole("button", { name: orbit.article.sku }),
    ).toBeVisible();
    await expect(articleTable(page)).not.toHaveAttribute("data-studio-table");
    await articleTable(page)
      .getByRole("button", { name: orbit.article.sku })
      .scrollIntoViewIfNeeded();
    await screenshot(page, "erp-articles-native-mobile-light-en");
  },
);

test(
  "studio-quick-desktop-light-en — Studio Quick Edit on desktop",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    expect(orbit.studioEnabled).toBe(true);
    await page.setViewportSize({ ...desktop, height: 1140 });
    await openOrbit(page, orbit.articles, {
      appearance: "light",
      locale: "en",
    });
    await openQuickEdit(page, orbit);
    await expect(
      details(page).getByText("Layout options", { exact: true }),
    ).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(
      details(page).getByRole("tab", { name: "Master data", exact: true }),
    ).toBeInViewport();
    await screenshot(page, "studio-quick-desktop-light-en");
  },
);

test(
  "studio-quick-mobile-dark-de — Studio Quick Edit focus on a phone",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(phone);
    await openOrbit(page, orbit.articles, { appearance: "dark", locale: "de" });
    await articleTable(page)
      .getByRole("button", { name: orbit.article.sku })
      .click();
    const panel = details(page);
    await page
      .getByRole("button", { name: "Zu den Schnelldetails", exact: true })
      .click();
    await expect(panel).toBeFocused();
    const field = panel.getByRole("textbox", {
      name: /^(Bezeichnung|Name)$/,
    });
    await expect(field).toBeVisible({ timeout: 60_000 });
    await field.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    // Keyboard focus is already in view. Center it for repeatable framing
    // because Chromium can choose different valid scroll offsets on focus.
    await field.evaluate((element) =>
      element.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      }),
    );
    await screenshot(page, "studio-quick-mobile-dark-de");
  },
);

test(
  "studio-editor-desktop-dark-en — Studio editor on desktop",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, orbit.studio, { appearance: "dark", locale: "en" });
    await expect(page.getByText("Layout name", { exact: true })).toBeVisible();
    const editor = page.getByRole("region", { name: "Layout editor" });
    const components = editor.getByRole("button", {
      name: "Components",
      exact: true,
    });
    const desktopCanvas = editor.getByRole("button", {
      name: "Switch to Desktop viewport",
    });
    await expect(desktopCanvas).toBeVisible();
    if (await desktopCanvas.isEnabled()) await desktopCanvas.click();
    await expect(desktopCanvas).toBeDisabled();
    await expect(
      editor
        .frameLocator("iframe")
        .getByRole("heading", { name: "Master data Default" }),
    ).toBeVisible();
    if ((await components.getAttribute("aria-pressed")) !== "true") {
      await components.click();
      await page.mouse.move(0, 0);
    }
    await expect(components).toHaveAttribute("aria-pressed", "true");
    await expect(
      editor.getByRole("searchbox", { name: "Find fields and components" }),
    ).toBeVisible();
    await screenshot(
      page,
      "studio-editor-desktop-dark-en",
      page.getByRole("main"),
    );
  },
);

test(
  "studio-preview-tablet-light-en — Studio layout preview on a tablet",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(tablet);
    await openOrbit(page, orbit.studio, { appearance: "light", locale: "en" });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = page.getByRole("region", { name: "Layout preview" });
    await preview
      .getByRole("combobox", { name: "Preview device", exact: true })
      .selectOption("tablet");
    await expect(preview.getByRole("tab").first()).toBeVisible();
    await stabilizeFixtureAvatar(page);
    await screenshot(page, "studio-preview-tablet-light-en", preview);
  },
);

test(
  "shared-category-dialog-light-en — shared dialog with native select and keyboard focus",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(page, orbit.articles, {
      appearance: "light",
      locale: "en",
    });
    await revealCategoryTree(page);
    const open = page.getByRole("button", {
      name: "Create category",
      exact: true,
    });
    await open.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "Create category",
      exact: true,
    });
    await expect(
      dialog.getByRole("textbox", { name: "Category name", exact: true }),
    ).toBeVisible();
    const parent = dialog.getByLabel("Parent category", { exact: true });
    await parent.selectOption(orbit.category.id);
    await parent.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(parent).toBeFocused();
    await screenshot(page, "shared-category-dialog-light-en", dialog);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  },
);

function listRoute(api: string) {
  const path = new URL(api + "/inventory/articles", "http://localhost")
    .pathname;
  return (url: URL) => url.pathname === path;
}

test(
  "erp-articles-loading-light-en — article loading state",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    const pending = Promise.withResolvers<void>();
    let requestSeen = false;
    await page.route(listRoute(orbit.api), async (route) => {
      requestSeen = true;
      await pending.promise;
      await route.fallback();
    });
    try {
      await openOrbit(page, orbit.articles, {
        appearance: "light",
        locale: "en",
      });
      await expect.poll(() => requestSeen).toBe(true);
      await expect(
        page.getByRole("region", { name: "Articles", exact: true }),
      ).toHaveAttribute("aria-busy", "true");
      await expect(
        results(page).getByText("Loading articles…", { exact: true }),
      ).toBeVisible();
      await expect(
        results(page).getByText("No articles found", { exact: true }),
      ).toHaveCount(0);
      await screenshot(
        page,
        "erp-articles-initial-loading-light-en",
        results(page),
      );
    } finally {
      pending.resolve();
    }
    const row = articleTable(page).getByRole("button", {
      name: orbit.article.sku,
    });
    await expect(row).toBeVisible();

    // Quick Edit also announces the separate detail request.
    const detailReady = Promise.withResolvers<void>();
    const detailPath = new URL(
      orbit.api + "/inventory/articles/" + orbit.article.id,
      "http://localhost",
    ).pathname;
    await page.route(
      (url) => url.pathname === detailPath,
      async (route) => {
        await detailReady.promise;
        await route.fallback();
      },
    );
    try {
      await row.click();
      const pane = details(page);
      await expect(
        pane.getByText("Loading article details…", { exact: true }),
      ).toBeVisible();
      await screenshot(page, "erp-articles-loading-light-en", pane);
    } finally {
      detailReady.resolve();
    }
    await expect(
      details(page).getByRole("tab", { name: "Master data", exact: true }),
    ).toBeVisible({ timeout: 25_000 });
  },
);

test(
  "erp-articles-empty-dark-en — article empty state",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await page.route(listRoute(orbit.api), (route) =>
      route.fulfill({
        json: {
          items: [],
          total: 0,
          mpnAmbiguous: false,
          page: 1,
          pageSize: 25,
          locations: [],
          categories: [],
          counts: { all: 0, uncategorized: 0 },
        },
      }),
    );
    await openOrbit(page, orbit.articles, { appearance: "dark", locale: "en" });
    await expect(
      results(page).getByText("No articles found", { exact: true }),
    ).toBeVisible();
    await screenshot(page, "erp-articles-empty-dark-en", results(page));
  },
);

test(
  "erp-articles-error-light-en — article error state and successful retry",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    const endpoint = listRoute(orbit.api);
    await page.route(endpoint, (route) =>
      route.fulfill({ status: 503, json: { code: "ODS_FIXTURE_UNAVAILABLE" } }),
    );
    await openOrbit(page, orbit.articles, {
      appearance: "light",
      locale: "en",
    });
    const retry = results(page).getByRole("button", {
      name: "Try again",
      exact: true,
    });
    await expect(retry).toBeVisible();
    await screenshot(page, "erp-articles-error-light-en", results(page));
    await page.unroute(endpoint);
    await retry.click();
    await expect(
      articleTable(page).getByRole("button", { name: orbit.article.sku }),
    ).toBeVisible();
  },
);

test(
  "erp-article-full-studio-light-en — full Studio article layout",
  { tag: "@visual" },
  async ({ page, orbit }) => {
    await page.setViewportSize(desktop);
    await openOrbit(
      page,
      orbit.home + "/inventory/articles/" + orbit.article.id,
    );
    await expect(
      page.getByRole("heading", { name: orbit.article.name, level: 1 }),
    ).toBeVisible();
    await expect(page.locator("[data-full-article-studio]")).toBeVisible();
    await screenshot(page, "erp-article-full-studio-light-en");
  },
);

test(
  "erp-article-full-native-mobile-dark-de — full article without Studio",
  { tag: ["@visual", "@studio-off"] },
  async ({ page, orbit }) => {
    await page.setViewportSize(phone);
    await openOrbit(
      page,
      orbit.home + "/inventory/articles/" + orbit.article.id,
      {
        appearance: "dark",
        locale: "de",
      },
    );
    await expect(
      page.getByRole("heading", { name: orbit.article.name, level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Artikelbereiche" }),
    ).toBeVisible();
    await screenshot(page, "erp-article-full-native-mobile-dark-de");
  },
);
