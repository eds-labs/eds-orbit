import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import {
  advancedArticleStudioView,
  articleStockOverviewId,
  articleTypeSourceId,
} from "../../../packages/studio/src/inventory.ts";
import type {
  StudioLayout,
  StudioNode,
} from "../../../packages/studio/src/layout.ts";

test.skip(
  process.env.E2E_STUDIO !== "advanced" || !existsSync(SEED),
  "requires isolated AP Studio 02 acceptance",
);

const evidence = resolve(".runtime/studio02-evidence");
const field = (binding: string): StudioNode => ({
  id: binding,
  kind: "field",
  fieldId: "erp.article." + binding,
  span: 6,
});

const layoutDocument: StudioLayout = {
  schemaVersion: 2,
  layoutType: "hybrid",
  nodes: [
    {
      id: "article-menu",
      kind: "navigation",
      span: 12,
      children: [
        {
          id: "general-group",
          kind: "navGroup",
          span: 12,
          title: "General information",
          children: [
            {
              id: "identity",
              kind: "navItem",
              span: 12,
              title: "Identity",
              icon: "details",
              isDefault: true,
              children: [
                {
                  id: "identity-tabs",
                  kind: "tabs",
                  span: 12,
                  title: "Identification tabs",
                  children: [
                    {
                      id: "identity-tab",
                      kind: "tab",
                      span: 12,
                      title: "Basic data",
                      isDefault: true,
                      children: [
                        {
                          id: "identity-content",
                          kind: "tabContent",
                          span: 12,
                          children: [
                            {
                              id: "primary",
                              kind: "group",
                              title: "Primary fields",
                              span: 12,
                              children: [field("name"), field("sku")],
                            },
                          ],
                        },
                      ],
                    },
                    {
                      id: "codes-tab",
                      kind: "tab",
                      span: 12,
                      title: "Identifiers",
                      children: [
                        {
                          id: "codes-content",
                          kind: "tabContent",
                          span: 12,
                          children: [field("gtin"), field("baseUnit")],
                        },
                      ],
                    },
                  ],
                },
                {
                  id: "maker-page",
                  kind: "navItem",
                  span: 12,
                  title: "Manufacturer data",
                  children: [
                    {
                      id: "maker-outer",
                      kind: "group",
                      title: "Manufacturer",
                      span: 12,
                      children: [
                        {
                          id: "maker-inner",
                          kind: "collapse",
                          title: "Manufacturer identifiers",
                          span: 12,
                          appearance: { initiallyCollapsed: false },
                          children: [field("manufacturerPartNumber")],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: "stock-page",
          kind: "navItem",
          span: 12,
          title: "Availability",
          icon: "stock",
          rule: { op: "eq", sourceId: articleTypeSourceId, value: "stock" },
          children: [
            {
              id: "stock-overview",
              kind: "registered",
              componentId: articleStockOverviewId,
              span: 12,
            },
          ],
        },
      ],
    },
  ],
};

async function articleFixture(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  const origin = new URL(page.url()).origin;
  const articleResponse = await page.request.post(api + "/inventory/articles", {
    headers: { origin },
    data: {
      sku: "STUDIO02-" + Date.now(),
      name: "Synthetic Studio 02 article",
      baseUnitCode: "piece",
      ean: "4006381333931",
    },
  });
  expect(articleResponse.status(), await articleResponse.text()).toBe(200);
  const { id } = (await articleResponse.json()) as { id: string };
  return {
    apiArticle: api + "/inventory/articles/" + id,
    articlePath: "/p/" + projectId + "/inventory/articles/" + id,
    studio: api + "/studio/views/" + advancedArticleStudioView.key,
    origin,
  };
}

test("designs a hybrid layout and preserves one article draft across visible navigation and tabs", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1536, height: 1100 });
  await mkdir(evidence, { recursive: true });
  const { apiArticle, articlePath, studio, origin } =
    await articleFixture(page);
  const org = { origin };
  const draft = await page.request.put(studio + "/draft", {
    headers: org,
    data: { layout: layoutDocument, expectedRevision: 0 },
  });
  expect(draft.status(), await draft.text()).toBe(200);
  let articleWrites = 0;
  let articleReads = 0;
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === apiArticle && request.method() === "PATCH")
      articleWrites++;
    if (url.pathname === apiArticle && request.method() === "GET")
      articleReads++;
    if (/puck\.(?:run|com)|puckeditor\.com/.test(url.hostname))
      external.push(url.hostname);
  });
  await page.goto(articlePath);
  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  await expect(page.getByLabel("Layout type", { exact: true })).toHaveValue(
    "hybrid",
  );
  const library = page.getByRole("region", {
    name: "Component library",
    exact: true,
  });
  await expect(library).toBeVisible();
  await expect(library.getByTestId("drawer-item:layout-navItem")).toBeVisible();
  const canvas = page
    .frameLocator("iframe")
    .getByTestId("dropzone:root:default-zone");
  await expect(canvas).toBeVisible();

  await page.screenshot({
    path: resolve(evidence, "studio-tree.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Layout outline", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: resolve(evidence, "studio-outline.png"),
    fullPage: true,
  });
  await page
    .getByRole("combobox", { name: "Select outline component", exact: true })
    .selectOption("stock-page");
  await expect(
    page.getByRole("combobox", { name: "Condition source", exact: true }),
  ).toHaveValue(articleTypeSourceId);
  await page.screenshot({
    path: resolve(evidence, "studio-condition.png"),
    fullPage: true,
  });

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("region", {
    name: "Layout preview",
    exact: true,
  });
  const sample = page.getByLabel("Sample record", { exact: true });
  await sample.selectOption("service");
  await expect(
    preview.getByRole("button", { name: "Availability", exact: true }),
  ).toHaveCount(0);
  await sample.selectOption("stock");
  await expect(
    preview.getByRole("button", { name: "Availability", exact: true }),
  ).toBeVisible();
  await preview.getByRole("tab", { name: "Identifiers", exact: true }).click();
  await page.screenshot({
    path: resolve(evidence, "studio-tabs.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Show editor", exact: true }).click();

  const published = page.waitForResponse(
    (response) =>
      response.url().endsWith(studio + "/publish") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Publish layout", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  expect((await published).status()).toBe(200);
  await page.getByRole("link", { name: "Exit editor", exact: true }).click();

  const form = page.locator("[data-studio-layout]");
  const rail = page.getByRole("navigation", {
    name: "Layout sections",
    exact: true,
  });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic Studio 02 article",
  );
  const beforeNavigation = articleReads;
  await form
    .getByLabel("Name", { exact: true })
    .fill("Changed across Studio sections");
  await form.getByRole("tab", { name: "Identifiers", exact: true }).click();
  await form.getByLabel("EAN / GTIN").fill("invalid");
  await rail
    .getByRole("button", { name: "Manufacturer data", exact: true })
    .click();
  await form.getByLabel("Manufacturer part number (MPN)").fill("STUDIO02-MPN");
  await rail.getByRole("button", { name: "Availability", exact: true }).click();
  await expect(
    form.getByRole("heading", { name: "Stock overview across all locations" }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("studioSection")).toBe(
    "stock-page",
  );
  expect(articleWrites).toBe(0);
  expect(articleReads).toBe(beforeNavigation);

  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form.getByRole("tab", { name: /Identifiers/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(form.getByLabel("EAN / GTIN")).toBeFocused();
  expect(articleWrites).toBe(0);
  await form.getByLabel("EAN / GTIN").fill("4006381333931");
  await form.getByRole("tab", { name: "Basic data", exact: true }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Changed across Studio sections",
  );

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(apiArticle) &&
      response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  expect((await saved).status()).toBe(200);
  const persisted = await (await page.request.get(apiArticle)).json();
  expect(persisted).toMatchObject({
    name: "Changed across Studio sections",
    manufacturerPartNumber: "STUDIO02-MPN",
    ean: "4006381333931",
  });
  await page.goto(articlePath + "?studioSection=stock-page");
  await expect(
    form.getByRole("heading", { name: "Stock overview across all locations" }),
  ).toBeVisible();
  await rail.getByRole("button", { name: "Identity", exact: true }).click();
  await page.screenshot({
    path: resolve(evidence, "published-article.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(form.getByLabel("Name", { exact: true })).toBeVisible();
  await page.screenshot({
    path: resolve(evidence, "published-tablet.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    rail.getByRole("combobox", { name: "Layout sections", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: resolve(evidence, "published-mobile.png"),
    fullPage: true,
  });
  expect(external).toEqual([]);
});
