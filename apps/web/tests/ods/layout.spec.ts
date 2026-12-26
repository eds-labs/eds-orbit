import type { Locator, Page } from "@playwright/test";
import { articleListTable } from "../../../../packages/studio/src/table-references";
import {
  containerQueries,
  mediaQueries,
} from "../../src/platform/design-tokens/tokens.generated";
import {
  expect,
  openOrbit,
  openQuickEdit,
  savedSkuWidth,
  test,
} from "./fixtures";
import {
  box,
  containerLimit,
  expectFitsInline,
  expectGridTracks,
  expectHorizontallyContained,
  expectMedia,
  expectNoHorizontalOverflow,
  expectNoOverlap,
  expectTapTarget,
  queryLimit,
  setContainerWidth,
} from "./geometry";

const shellMobile = mediaQueries["orbit-shell-mobile"];
const shellDesktop = mediaQueries["orbit-shell-desktop"];
const shellWide = mediaQueries["orbit-shell-wide"];
const shellCompact = mediaQueries["orbit-shell-compact"];
const shellTablet = mediaQueries["orbit-shell-tablet"];
const shellNarrow = mediaQueries["orbit-shell-narrow"];
const erpDrawer = mediaQueries["orbit-erp-drawer"];
const erpCompact = mediaQueries["orbit-erp-inline-filters-compact"];
const erpWide = mediaQueries["orbit-erp-inline-filters-wide"];
const tableCompact = mediaQueries["orbit-studio-table-compact"];
const dashboardCompact =
  mediaQueries["orbit-studio-dashboard-designer-compact"];
const puckDesktop = mediaQueries["orbit-studio-puck-desktop"];

const limit = (expression: string) => queryLimit(expression, "px");
const size = (page: Page, width: number) =>
  page.setViewportSize({ width, height: 900 });

function htmlToken(page: Page, token: string) {
  return page
    .locator("html")
    .evaluate(
      (element, property) =>
        getComputedStyle(element).getPropertyValue(property).trim(),
      token,
    );
}

function articleRow(page: Page, sku: string) {
  return page
    .getByRole("table", { name: "Articles", exact: true })
    .getByRole("button", { name: sku });
}

async function visibleGridParent(region: Locator, classPart: string) {
  const parent = region.locator(
    `xpath=ancestor::div[contains(@class, "${classPart}")][1]`,
  );
  await expect(parent).toBeVisible();
  return parent;
}

test(
  "shell layout and navigation across phone and desktop edges",
  { tag: "@quick" },
  async ({ page, orbit }) => {
    await size(page, 1440);
    await openOrbit(page, orbit.home);
    const sidebar = page.locator("#workspace-navigation");
    const banner = page.getByRole("banner");
    const mobile = page.getByRole("navigation", { name: "Mobile workspace" });
    const title = page.getByRole("main").getByRole("heading", { level: 1 });
    for (const width of [
      320,
      390,
      limit(shellNarrow),
      limit(shellNarrow) + 1,
      limit(shellMobile),
      limit(shellDesktop),
      limit(shellCompact),
      limit(shellCompact) + 1,
      1440,
      limit(shellWide) - 1,
      limit(shellWide),
      2560,
    ]) {
      await test.step(`shell at ${width}px`, async () => {
        await size(page, width);
        const phone = width <= limit(shellMobile);
        await expectMedia(page, shellMobile, phone);
        await expectMedia(page, shellDesktop, !phone);
        await expectMedia(page, shellNarrow, width <= limit(shellNarrow));
        await expectMedia(page, shellCompact, width <= limit(shellCompact));
        await expectMedia(page, shellWide, width >= limit(shellWide));
        await expectNoHorizontalOverflow(page);
        await expectHorizontallyContained(
          title,
          page.getByRole("main"),
          "Home title",
        );
        if (phone) {
          await expect(sidebar).toBeHidden();
          await expect(mobile).toBeVisible();
          const wordmark = banner.locator(".mobile-brand .brand span");
          if (width <= limit(shellNarrow)) await expect(wordmark).toBeHidden();
          else await expect(wordmark).toBeVisible();
          await expectTapTarget(
            mobile.getByRole("button", { name: "More" }),
            44,
            "Mobile navigation drawer",
          );
        } else {
          await expect(mobile).toBeHidden();
          await expect(sidebar).toBeVisible();
          await expectNoOverlap(sidebar, banner, "Desktop sidebar and topbar");
          const sidebarEdge = (await box(sidebar)).right;
          expect(
            Math.abs((await box(banner)).left - sidebarEdge),
          ).toBeLessThanOrEqual(1);
        }
        const gutter = phone
          ? "--ods-page-gutter-mobile"
          : width <= limit(shellCompact)
            ? "--ods-page-gutter-compact"
            : width >= limit(shellWide)
              ? "--ods-page-gutter-wide"
              : "--ods-page-gutter-default";
        await expect(page.getByRole("main")).toHaveCSS(
          "padding-inline-start",
          await htmlToken(page, gutter),
        );
      });
    }
  },
);

test("settings aligns controls and title at the tablet boundary", async ({
  page,
}) => {
  await size(page, 1440);
  await openOrbit(page, "/manage/me/profile");
  const account = page.locator(".account-page");
  const title = account.getByRole("heading", {
    name: "Your account",
    exact: true,
  });
  const name = account.getByRole("textbox", { name: "Name", exact: true });
  const language = account.getByRole("combobox", {
    name: "Language",
    exact: true,
  });
  for (const width of [
    320,
    390,
    limit(shellTablet),
    limit(shellTablet) + 1,
    1440,
    2560,
  ]) {
    await test.step(`account settings at ${width}px`, async () => {
      await size(page, width);
      await expectMedia(page, shellTablet, width <= limit(shellTablet));
      await expectNoHorizontalOverflow(page);
      for (const control of [title, name, language]) {
        await expectHorizontallyContained(
          control,
          account,
          "Account content fits its lane",
        );
      }
      await expectNoOverlap(
        name,
        language,
        "Profile name and language controls",
      );
      expect(
        Math.abs((await box(name)).left - (await box(language)).left),
      ).toBeLessThanOrEqual(1);
      const heading = account.locator(".page-head");
      await expect(heading).toHaveCSS(
        "align-items",
        width <= limit(shellMobile)
          ? "stretch"
          : width <= limit(shellTablet)
            ? "flex-start"
            : "center",
      );
    });
  }
});

test(
  "home widget container reflows independently of the viewport",
  { tag: "@studio-off" },
  async ({ page, orbit }) => {
    expect(orbit.studioEnabled).toBe(false);
    await size(page, 2560);
    await openOrbit(page, orbit.home);
    const grid = page
      .locator(
        ".project-home section[class$='_dashboard'] > ul[class$='_grid']",
      )
      .first();
    const container = page
      .locator(".project-home section[class$='_dashboard']")
      .first();
    await expect(container).toHaveCSS("container-type", "inline-size");
    for (const [expression, tracks] of [
      [containerQueries["orbit-shell-home-two-columns"], 2],
      [containerQueries["orbit-shell-home-three-columns"], 3],
      [containerQueries["orbit-shell-home-four-columns"], 4],
    ] as const) {
      const edge = await containerLimit(container, expression);
      await setContainerWidth(container, edge - 1);
      await expectGridTracks(grid, tracks - 1);
      await setContainerWidth(container, edge);
      await expectGridTracks(grid, tracks);
    }
    expect(page.viewportSize()?.width).toBe(2560);
  },
);

test(
  "ERP list stays bounded across the drawer and local context boundaries",
  { tag: "@quick" },
  async ({ page, orbit }) => {
    await size(page, 1440);
    await openOrbit(page, orbit.articles);
    const row = articleRow(page, orbit.article.sku);
    await expect(row).toBeVisible();
    const context = page.getByRole("button", {
      name: "Workspace context",
      exact: true,
    });
    await context.click();
    const contextOpen = page.getByRole("button", {
      name: "Hide workspace context",
      exact: true,
    });
    await expect(contextOpen).toHaveAttribute("aria-expanded", "true");
    const frame = contextOpen.locator("xpath=following-sibling::div[1]");
    const sidebar = page.locator(".erp-sidebar");
    const toggle = page.getByRole("button", { name: "ERP menu", exact: true });
    const list = page.getByRole("region", { name: "Articles", exact: true });
    const search = page.getByRole("searchbox", {
      name: "Search articles",
      exact: true,
    });
    for (const width of [
      320,
      390,
      limit(erpDrawer),
      limit(erpDrawer) + 1,
      limit(erpCompact),
      limit(erpWide),
      1440,
    ]) {
      await test.step(`ERP articles at ${width}px`, async () => {
        await size(page, width);
        const drawer = width <= limit(erpDrawer);
        const compact = width <= limit(erpCompact);
        await expectMedia(page, erpDrawer, drawer);
        await expectMedia(page, erpCompact, compact);
        await expectMedia(page, erpWide, !compact);
        await expectNoHorizontalOverflow(page);
        await expectHorizontallyContained(
          list,
          page.getByRole("main"),
          "Scrollable article table",
        );
        await expectGridTracks(frame, compact ? 1 : 2);
        if (drawer) {
          await expect(sidebar).toBeHidden();
          await expect(toggle).toBeVisible();
          await toggle.press("Enter");
          await expect(sidebar).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(toggle).toBeFocused();
          await expect(sidebar).toBeHidden();
        } else {
          await expect(sidebar).toBeVisible();
          await expect(toggle).toBeHidden();
        }
        if (width <= limit(shellMobile)) {
          await expectTapTarget(toggle, 44, "ERP drawer target");
          await expect(
            page.getByLabel("Choose category", { exact: true }),
          ).toBeVisible();
        }
        await expectFitsInline(
          search,
          "Article search input remains inside its control",
        );
      });
    }
    await size(page, limit(erpDrawer) + 1);
    await expect(list).toHaveCSS("overflow-x", /^(auto|scroll)$/);
    await expect
      .poll(() =>
        list.evaluate((element) => element.scrollWidth - element.clientWidth),
      )
      .toBeGreaterThan(0);
  },
);

test(
  "Studio Quick Edit controls remain aligned in the split workspace",
  { tag: "@quick" },
  async ({ page, orbit }) => {
    await size(page, 1440);
    await openOrbit(page, orbit.articles);
    await openQuickEdit(page, orbit);
    const details = page.getByRole("region", { name: "Article quick details" });
    const tabs = details.getByRole("tablist").first();
    const input = details.getByRole("textbox", { name: "Name", exact: true });
    await expect(input).toBeVisible();
    await expect(
      details.locator('[data-studio-field="erp.article.name"]'),
    ).toHaveAttribute("data-span", "8");
    const skuHeader = page
      .getByRole("table", { name: "Articles", exact: true })
      .getByRole("columnheader")
      .filter({ has: page.getByRole("button", { name: "SKU", exact: true }) });
    await expect(skuHeader).toHaveAttribute("data-studio-pin", "left");
    await expect(skuHeader).toHaveCSS("width", savedSkuWidth + "px");
    for (const width of [1440, 390, 320]) {
      await size(page, width);
      await expectNoHorizontalOverflow(page);
      await expectHorizontallyContained(
        input,
        details,
        "Editable field fits Quick Edit",
      );
      await expectNoOverlap(
        tabs,
        input,
        "Quick Edit tabs and active form control",
      );
      if (width <= limit(shellMobile)) {
        const jump = page.getByRole("button", { name: "Go to quick details" });
        await expectTapTarget(jump, 24, "Jump to Quick Edit");
        await jump.press("Enter");
        await expect(details).toBeFocused();
      }
    }
  },
);

test("Studio form and dashboard previews use their own container widths", async ({
  page,
  orbit,
}) => {
  await size(page, 1920);
  await openOrbit(page, orbit.studio);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("region", { name: "Layout preview" });
  const item = preview
    .locator('[data-studio-node="master-identity"]:visible')
    .first();
  const container = await visibleGridParent(item, "container");
  await expect(item).toHaveAttribute("data-span", "3");
  await expect(item).toHaveAttribute("data-mobile-span", "8");
  await expect(item).toHaveAttribute("data-tablet-span", "4");
  const formMedium = await containerLimit(
    container,
    containerQueries["orbit-studio-form-medium"],
  );
  const formWide = await containerLimit(
    container,
    containerQueries["orbit-studio-form-wide"],
  );
  await setContainerWidth(container, formMedium - 1);
  await expect(item).toHaveCSS("grid-column-start", "span 8");
  await setContainerWidth(container, formMedium);
  await expect(item).toHaveCSS("grid-column-start", "span 4");
  await setContainerWidth(container, formWide - 1);
  await expect(item).toHaveCSS("grid-column-start", "span 4");
  await setContainerWidth(container, formWide + 1);
  await expect(item).toHaveCSS("grid-column-start", "span 3");

  await openOrbit(page, orbit.home);
  await page
    .getByRole("button", { name: "Edit dashboard", exact: true })
    .click();
  const dashboard = page.getByRole("region", {
    name: /^(Dashboard preview|Personal dashboard)$/,
    exact: true,
  });
  const dashboardCanvas = dashboard
    .locator('div[class$="_preview"]:has([data-instance-id])')
    .last();
  const dashboardGrid = dashboardCanvas.locator('[class$="_grid"]').first();
  await expect(dashboardCanvas).toHaveCSS("container-type", "inline-size");
  for (const [expression, at, above] of [
    [containerQueries["orbit-studio-dashboard-compact"], 1, 6],
    [containerQueries["orbit-studio-dashboard-medium"], 6, 12],
  ] as const) {
    const edge = await containerLimit(dashboardCanvas, expression);
    await setContainerWidth(dashboardCanvas, edge);
    await expectGridTracks(dashboardGrid, at);
    await setContainerWidth(dashboardCanvas, edge + 1);
    await expectGridTracks(dashboardGrid, above);
  }
  expect(page.viewportSize()?.width).toBe(1920);
});

test("Studio designer viewport roles switch workbench placement", async ({
  page,
  orbit,
}) => {
  await size(page, 1440);
  await openOrbit(page, orbit.studio);
  const puck = page.getByRole("region", { name: "Layout editor", exact: true });
  const control = puck.getByRole("button", { name: "Outline", exact: true });
  const compactControl = puck
    .getByRole("navigation")
    .getByText("Outline", { exact: true });
  const outline = puck.getByLabel("Select outline component", { exact: true });
  for (const [width, node] of [
    [limit(puckDesktop) - 1, "field-sku"],
    [limit(puckDesktop), "field-name"],
  ] as const) {
    await size(page, width);
    await expectMedia(page, puckDesktop, width >= limit(puckDesktop));
    if (!(await outline.isVisible())) {
      // The compact editor uses Puck's navigation item in place of the
      // desktop action button.
      const trigger = control
        .or(compactControl)
        .filter({ visible: true })
        .first();
      await expect(trigger).toBeVisible();
      await trigger.click();
    }
    await expect(outline).toBeVisible();
    await outline.selectOption(node);
  }

  await size(page, 1440);
  await openOrbit(
    page,
    orbit.home.replace(/\/$/, "") + `/studio/tables/${articleListTable.id}`,
  );
  const library = page.getByRole("complementary", { name: "Column library" });
  const workbench = await visibleGridParent(library, "workbench");
  for (const width of [limit(tableCompact), limit(tableCompact) + 1]) {
    await size(page, width);
    await expectMedia(page, tableCompact, width <= limit(tableCompact));
    await expectGridTracks(workbench, width <= limit(tableCompact) ? 2 : 3);
    await expect(
      page.getByRole("region", { name: "Table preview" }),
    ).toBeVisible();
  }

  await openOrbit(page, orbit.home);
  await page
    .getByRole("button", { name: "Edit dashboard", exact: true })
    .click();
  const widgetLibrary = page.getByRole("region", { name: "Widget library" });
  const editor = await visibleGridParent(widgetLibrary, "editor");
  for (const width of [limit(dashboardCompact), limit(dashboardCompact) + 1]) {
    await size(page, width);
    await expectMedia(page, dashboardCompact, width <= limit(dashboardCompact));
    await expectGridTracks(editor, width <= limit(dashboardCompact) ? 2 : 3);
  }
});

test(
  "geometry can detect a scoped overflow regression",
  { tag: "@quick" },
  async ({ page, orbit }) => {
    await size(page, 390);
    await openOrbit(page, orbit.home);
    await expectNoHorizontalOverflow(page);
    const probe = await page.addStyleTag({
      content: ".project-home { width: calc(100vw + 48px) !important; }",
    });
    // Probe the same root metric used by the geometry assertion without
    // intentionally failing and retrying an entire Playwright test.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      )
      .toBeGreaterThanOrEqual(48);
    await probe.evaluate((element) => element.parentNode?.removeChild(element));
    await expectNoHorizontalOverflow(page);
  },
);
