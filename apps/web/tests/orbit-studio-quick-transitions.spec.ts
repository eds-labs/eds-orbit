import { openArticleListOption, openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { quickArticleStudioViewKey } from "../../../packages/studio/src/inventory-quick.ts";

test.skip(
  process.env.E2E_STUDIO !== "quick" || !existsSync(SEED),
  "requires isolated Studio quick edit browser acceptance",
);

test("shared drafts survive the studio editor and full article, and stock drafts require an explicit choice", async ({
  page,
}) => {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}/inventory`;
  const articleList = `/p/${projectId}/inventory?erpView=articles`;
  const key = "AP05-TR-" + randomUUID().slice(0, 8);
  const name = "Synthetic quick transition " + key;
  const created = await page.request.post(api + "/articles", {
    headers: { origin: new URL(page.url()).origin },
    data: {
      sku: key,
      name,
      baseUnitCode: "piece",
      location: "Test warehouse north",
      activate: true,
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const article = (await created.json()) as { id: string };
  const warehouseResponse = await page.request.get(api + "/warehouses");
  expect(warehouseResponse.ok(), await warehouseResponse.text()).toBe(true);
  const { warehouses } = (await warehouseResponse.json()) as {
    warehouses: Array<{ id: string; active: boolean }>;
  };
  const warehouse = warehouses.find(({ active }) => active);
  if (!warehouse) throw new Error("The stock draft fixture requires an active warehouse.");
  const uncommittedLocation = randomUUID();
  const addedLocation = await page.request.post(
    `${api}/warehouses/${warehouse.id}/locations`,
    {
      headers: { origin: new URL(page.url()).origin },
      data: {
        id: uncommittedLocation,
        code: key,
        name: "Uncommitted test bin",
        parentId: null,
        zone: "storage",
        barcode: null,
        volumeLitres: null,
        maxWeightKg: null,
        active: true,
        saleEnabled: true,
        reservationEnabled: true,
      },
    },
  );
  expect(addedLocation.ok(), await addedLocation.text()).toBe(true);

  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.startsWith(api) &&
      !["GET", "HEAD"].includes(request.method())
    )
      writes.push(request.method() + " " + request.url());
  });

  await page.goto(articleList);
  await openArticleListOption(page, "Columns and sorting");
  await expect(page.getByRole("button", { name: "Customize columns", exact: true })).toBeVisible();
  const search = page.getByLabel("Search articles", { exact: true });
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === api + "/articles" && url.searchParams.get("q") === key;
  });
  await search.fill(key);
  await search.press("Enter");
  expect((await filtered).status()).toBe(200);
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: key + " · " + name, exact: true }).click();

  const quick = page.getByRole("region", { name: "Article quick details", exact: true });
  const quickName = quick.getByRole("textbox", { name: "Name", exact: true });
  const changed = name + " unsaved";
  await quickName.fill(changed);
  const leaveDialog = page.getByRole("dialog", { name: "Unsaved changes", exact: true });

  const showContext = page.getByRole("button", { name: "Workspace context", exact: true });
  if (await showContext.isVisible()) await showContext.press("Enter");
  const categoryTree = page.getByRole("navigation", { name: "Category tree", exact: true });
  await expect(categoryTree).toBeVisible();
  await categoryTree.getByRole("button", { name: /^Uncategorized/ }).press("Enter");
  await leaveDialog.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(quickName).toHaveValue(changed);

  await openArticleQuickLayoutOptions(quick);
  await quick.getByRole("link", { name: "Edit layout", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/studio/${quickArticleStudioViewKey}\\?`));
  await expect(leaveDialog).toHaveCount(0);
  await page.getByRole("link", { name: "Exit editor", exact: true }).click();
  await expect(quickName).toHaveValue(changed);
  await expect(page.getByLabel("Search articles", { exact: true })).toHaveValue(key);

  await quick.getByRole("link", { name: "Open article details", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/articles/${article.id}`));
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(changed);
  await page.getByRole("link", { name: "Back to article list", exact: true }).click();
  await expect(quickName).toHaveValue(changed);
  await expect(leaveDialog).toHaveCount(0);

  await openArticleQuickLayoutOptions(quick);
  await quick.getByRole("button", { name: "Open standard sections", exact: true }).click();
  await quick.getByRole("tab", { name: "Stock", exact: true }).click();
  await quick.getByText("Add stock position", { exact: true }).click();
  const location = quick.getByRole("combobox", { name: "Location", exact: true });
  await location.selectOption(uncommittedLocation);
  await quick.getByRole("tab", { name: "Overview", exact: true }).click();
  await quick.getByRole("tab", { name: "Stock", exact: true }).click();
  await expect(location).toHaveValue(uncommittedLocation);
  await quick.getByRole("link", { name: "Open article details", exact: true }).click();
  await expect(leaveDialog.getByRole("button", { name: "Save and continue", exact: true })).toBeDisabled();
  await leaveDialog.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(location).toHaveValue(uncommittedLocation);
  expect(writes).toEqual([]);

  await quick.getByRole("link", { name: "Open article details", exact: true }).click();
  await leaveDialog.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name);
  expect(writes).toEqual([]);
});
