import { openArticleListOption } from "./article-list-options-helpers";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { StudioTableLayout } from "../../../packages/studio/src/table.ts";
import type { StudioTablePreferenceResource } from "../src/platform/studio/table-api";

const evidence = resolve(".runtime/studio04-evidence");
const tableId = "inventory.article.list";

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
}

async function tableProject(page: Page) {
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const project = `/p/${projectId}`;
  return {
    project,
    list: `${project}/inventory?erpView=articles`,
    api: `/api/projects/${projectId}`,
    designer: `${project}/studio/tables/${tableId}`,
  };
}

test("configures columns and publishes a revision without changes to article data", async ({
  page,
}) => {
  test.skip(process.env.E2E_STUDIO !== "tables");
  const fixture = await tableProject(page);
  const created = await page.request.post(`${fixture.api}/inventory/articles`, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      sku: `AP04-E2E-${Date.now()}`,
      name: "AP04 synthetic sample article",
      baseUnitCode: "piece",
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  await page.setViewportSize({ width: 1536, height: 1000 });
  await page.goto(`${fixture.project}/studio`);
  await expect(
    page.getByRole("region", { name: "Table layouts" }),
  ).toBeVisible();
  const tableEntry = page.getByRole("listitem").filter({ hasText: tableId });
  await tableEntry.getByRole("link", { name: "Edit table layout" }).click();
  const library = page.getByRole("complementary", { name: "Column library" });
  await expect(library).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Table preview" }),
  ).toBeVisible();
  await capture(page, "table-designer");

  await library.getByLabel("Search columns").fill("sku");
  await library.getByRole("button", { name: /Item number/ }).click();
  const properties = page.getByRole("region", { name: "Properties" });
  await properties.getByLabel("Pinning").selectOption("left");
  const preview = page.getByRole("region", { name: "Table preview" });
  const previewTable = preview.getByRole("table", { name: "Table preview" });
  await expect(previewTable.getByRole("cell").first()).toBeVisible();
  await expect(previewTable.locator("tbody button, tbody a")).toHaveCount(0);
  await expect(
    preview.locator('th[data-studio-pin="left"]').first(),
  ).toContainText(/Item number/);
  await expect(preview.locator('th[data-studio-pin="left"]').first()).toHaveCSS(
    "position",
    "sticky",
  );
  await capture(page, "table-pinned-columns");
  await page.getByLabel("Viewport").selectOption("mobile");
  await expect(preview.locator('th[data-studio-pin="left"]').first()).toHaveCSS(
    "position",
    "static",
  );
  await page.getByLabel("Viewport").selectOption("desktop");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(preview.locator('th[data-studio-pin="left"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(
    preview.locator('th[data-studio-pin="left"]').first(),
  ).toContainText(/Item number/);

  const pinnedHeader = previewTable.getByRole("columnheader", { name: /Item number/ });
  const originalWidth = await pinnedHeader.evaluate((header) => parseFloat(header.style.width));
  await pinnedHeader.getByRole("button", { name: /Item number · Resize/ }).press("ArrowRight");
  const publishedWidth = originalWidth + 8;
  await expect(pinnedHeader).toHaveCSS("width", `${publishedWidth}px`);

  await properties.getByRole("tab", { name: "Filter", exact: true }).click();
  await properties
    .getByLabel("Search items · Default value")
    .fill("AP04 synthetic");
  await properties.getByLabel("Search items · Default value").press("Tab");
  await properties.getByLabel("Direction").selectOption("desc");
  await expect(properties.getByLabel("Direction")).toHaveValue("desc");
  await capture(page, "table-filter-configuration");

  await page.getByLabel("Layout name").fill("AP04 acceptance layout");
  await page.getByRole("button", { name: "Validate layout" }).click();
  await expect(
    page.getByText("The table layout is ready to publish."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish layout" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect(page.getByText("Table layout published.")).toBeVisible();
  const layoutPath = `${fixture.api}/studio/tables/${tableId}`;
  const published = await (
    await page.request.get(`${layoutPath}/active`)
  ).json();
  expect(published.source).toBe("published");
  expect(
    published.layout.columns.find(({ id }: { id: string }) => id === "sku"),
  ).toMatchObject({ pin: "left", width: publishedWidth });
  expect(
    published.layout.filters.find(({ id }: { id: string }) => id === "q").value
      .value,
  ).toBe("AP04 synthetic");

  const articleRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === `${fixture.api}/inventory/articles`)
      articleRequests.push(request.method());
  });
  const started = performance.now();
  await page.goto(fixture.list);
  await expect(page.getByRole("table", { name: "Articles" })).toContainText(
    "AP04 synthetic sample article",
  );
  const articleTable = page.getByRole("table", { name: "Articles" });
  await expect(articleTable.locator('th[data-studio-pin="left"]').first()).toHaveCSS("width", `${publishedWidth}px`);
  const listReadyMs = Math.round(performance.now() - started);
  await openArticleListOption(page, "Columns and sorting");
  const callsBeforeResize = articleRequests.length;
  await page.getByRole("button", { name: "Customize columns" }).click();
  const quick = page.getByRole("dialog", { name: "Customize columns" });
  await expect(quick).toBeVisible();
  await capture(page, "table-quick-columns");
  const width = quick.getByLabel(/Item number · Width/);
  await width.fill("198");
  await width.press("Tab");
  const resizeStarted = performance.now();
  await quick.getByRole("button", { name: "Save personal changes" }).click();
  await expect(quick).toHaveCount(0);
  const personalResizeMs = Math.round(performance.now() - resizeStarted);
  const articleRequestsAfterResize = articleRequests.slice(callsBeforeResize);
  expect(articleRequestsAfterResize).toEqual([]);
  const performancePath = resolve(evidence, "browser-table-performance.json");
  await writeFile(
    performancePath,
    JSON.stringify(
      {
        listReadyMs,
        personalResizeMs,
        articleRequestsOnLoad: articleRequests.slice(0, callsBeforeResize),
        articleRequestsAfterResize,
      },
      null,
      2,
    ),
  );

  await page.getByRole("button", { name: "Saved views" }).click();
  const saved = page.getByRole("dialog", { name: "Saved table views" });
  await saved.getByLabel("Name", { exact: true }).fill("Stock workstation");
  await saved.getByRole("button", { name: "Create view" }).click();
  await expect(
    saved.getByRole("option", { name: "Stock workstation" }),
  ).toHaveCount(1);
  await saved.getByRole("button", { name: "Configure view" }).click();
  const configure = page.getByRole("dialog", { name: "Stock workstation" });
  await configure.getByRole("button", { name: "Appearance" }).click();
  await configure.getByLabel("Table density").selectOption("compact");
  await configure.getByRole("button", { name: "Save view" }).click();
  await saved.getByRole("button", { name: "Set as default" }).click();
  await expect(
    saved.getByRole("option", { name: "Stock workstation · Default" }),
  ).toHaveCount(1);
  await capture(page, "table-saved-views");
  await page.reload();
  await openArticleListOption(page, "Columns and sorting");
  await page.getByRole("button", { name: "Saved views" }).click();
  await expect(
    saved.getByRole("option", { name: "Stock workstation · Default" }),
  ).toHaveCount(1);
  const stillPublished = await (
    await page.request.get(`${layoutPath}/active`)
  ).json();
  expect(stillPublished.layout).toEqual(published.layout);
  const preferencePath = `${layoutPath}/preferences`;
  const { preferences, revision } = (await (
    await page.request.get(preferencePath)
  ).json()) as StudioTablePreferenceResource;
  const wideLayout: StudioTableLayout = {
    ...published.layout,
    columns: (published.layout as StudioTableLayout).columns.map((column) => ({
      ...column,
      visible: true,
      pin: ["sku", "name"].includes(column.id)
        ? "left"
        : column.id === "available"
          ? "right"
          : undefined,
    })),
  };
  const expanded = await page.request.put(preferencePath, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      expectedRevision: revision,
      preferences: {
        ...preferences,
        defaultId: null,
        activeId: null,
        quick: wideLayout,
      },
    },
  });
  expect(expanded.status(), await expanded.text()).toBe(200);
  const wideStart = performance.now();
  await page.setViewportSize({ width: 2560, height: 1100 });
  await page.goto(fixture.list);
  const wideTable = page.getByRole("table", { name: "Articles" });
  const visibleColumns = wideLayout.columns.length;
  await expect(wideTable.getByRole("columnheader")).toHaveCount(visibleColumns);
  const wideListReadyMs = Math.round(performance.now() - wideStart);
  await expect(wideTable.locator('th[data-studio-pin="left"]')).toHaveCount(2);
  await expect(wideTable.locator('th[data-studio-pin="right"]')).toHaveCount(1);
  await capture(page, "table-wide-columns");
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(
    wideTable.locator('th[data-studio-pin="left"]').first(),
  ).toHaveCSS("position", "static");
  await expect(wideTable.locator('th[data-studio-pin="right"]')).toHaveCSS(
    "position",
    "static",
  );
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(322);
  const scroll = wideTable.locator("..");
  await scroll.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await writeFile(
    performancePath,
    JSON.stringify(
      {
        listReadyMs,
        personalResizeMs,
        articleRequestsOnLoad: articleRequests.slice(0, callsBeforeResize),
        articleRequestsAfterResize,
        wideListReadyMs,
        visibleColumns,
      },
      null,
      2,
    ),
  );

  await page.goto(fixture.designer);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("button", { name: "Restore standard layout" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect(page.getByText("Table layout restored.")).toBeVisible();
  const active = await (await page.request.get(`${layoutPath}/active`)).json();
  expect(active.source).toBe("standard");
});

test("feature flag off preserves the native article list and hides table Studio", async ({
  page,
}) => {
  test.skip(process.env.E2E_STUDIO !== "off");
  const fixture = await tableProject(page);
  await page.goto(fixture.list);
  await expect(page.getByRole("table", { name: "Articles" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Saved views" })).toHaveCount(
    0,
  );
  expect(
    (
      await page.request.get(`${fixture.api}/studio/tables/${tableId}/active`)
    ).status(),
  ).toBe(404);
  await page.goto(fixture.designer);
  await expect(page.getByText("This view is unavailable.")).toBeVisible();
});
