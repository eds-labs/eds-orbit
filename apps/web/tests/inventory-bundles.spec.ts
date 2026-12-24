import { openArticleFilterGroup } from "./article-list-options-helpers";
import { existsSync, readFileSync } from "node:fs";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type Ref = { id: string; version: number };
type Article = Ref & {
  positions: { id: string; location: string }[];
  master: {
    lifecycle: string;
    articleType: string;
    purchasingEnabled: boolean;
    stockMode: string;
  };
};

async function request<T>(
  page: Page,
  method: "GET" | "POST",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), method + " " + path).toBe(200);
  return response.json();
}

test("edits a shared trade bundle draft, compares versions and inspects location stock and reverse usage", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = "/p/" + projectId + "/inventory";
  const api = "/api/projects/" + projectId + "/inventory";
  const key = Date.now().toString();
  const sku = "BUNDLE-" + key;
  const name = "Synthetic cleaning bundle " + key;
  const boxSku = "BOX-" + key;
  const boxName = "Synthetic protective packaging";
  const variantSku = "FILTER-BLUE-" + key;
  const variantName = "Synthetic blue filter";
  const north = "Bundle Test North " + key;
  const south = "Bundle Test South " + key;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const box = await request<Article>(page, "POST", api + "/articles", {
    sku: boxSku,
    name: boxName,
    baseUnitCode: "piece",
    activate: true,
    master: { articleType: "packaging", salesEnabled: false },
  });
  const group = await request<Ref>(page, "POST", api + "/attribute-groups", {
    code: "BOM-AXES-" + key,
    name: "Synthetic bundle variant axes",
  });
  const definition = await request<Ref>(page, "POST", api + "/attributes", {
    groupId: group.id,
    code: "BOM-COLOR-" + key,
    name: "Filter colour",
    kind: "single",
    variantAxis: true,
  });
  const option = await request<Ref>(
    page,
    "POST",
    api + "/attributes/" + definition.id + "/options",
    {
      code: "BLUE",
      name: "Blue",
    },
  );
  const parent = await request<{ group: Ref }>(
    page,
    "POST",
    api + "/variant-groups",
    {
      code: "BOM-FILTER-" + key,
      name: "Synthetic filter family",
      baseUnitCode: "piece",
      axisIds: [definition.id],
    },
  );
  const child = await request<{ variants: [{ articleId: string }] }>(
    page,
    "POST",
    api + "/variant-groups/" + parent.group.id + "/apply",
    {
      version: parent.group.version,
      activate: true,
      variants: [
        { optionIds: [option.id], sku: variantSku, name: variantName },
      ],
    },
  );
  const variantId = child.variants[0].articleId;
  async function receive(articleId: string, location: string, delta: number) {
    const { positions } = await request<Article>(
      page,
      "POST",
      api + "/articles/" + articleId + "/positions",
      { location },
    );
    const position = positions.find((row) => row.location === location)!;
    await request(page, "POST", api + "/items/" + position.id + "/movements", {
      externalKey: "BUNDLE-TEST-" + position.id,
      kind: "receipt",
      delta,
      reason: "Synthetic bundle component fixture",
    });
  }
  await receive(box.id, north, 10);
  await receive(box.id, south, 20);
  await receive(variantId, north, 8);

  await page.goto(path);
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create item", exact: true });
  await create.getByLabel("SKU", { exact: true }).fill(sku);
  await create.getByLabel("Name", { exact: true }).fill(name);
  await create.getByLabel("Item type", { exact: true }).selectOption("bundle");
  await expect(create.getByLabel("Base unit", { exact: true })).toBeDisabled();
  await expect(
    create.getByLabel("Activate immediately after validation", { exact: true }),
  ).toBeDisabled();
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(api + "/articles"),
  );
  await create.getByRole("button", { name: "Save item", exact: true }).click();
  const response = await created;
  expect(response.status()).toBe(200);
  const bundle = (await response.json()) as Article;
  expect(bundle.master).toMatchObject({
    lifecycle: "draft",
    articleType: "bundle",
    stockMode: "none",
    purchasingEnabled: false,
  });
  expect(bundle.positions).toEqual([]);

  const details = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await expect(
    details.getByRole("tab", { name: "Stock booking", exact: true }),
  ).toHaveCount(0);
  await details
    .getByRole("tab", { name: "Bill of materials", exact: true })
    .click();
  const quick = details.getByRole("tabpanel", {
    name: "Bill of materials",
    exact: true,
  });
  await quick
    .getByRole("button", { name: "Create bill of materials", exact: true })
    .click();
  for (const [componentSku, componentName] of [
    [boxSku, boxName],
    [variantSku, variantName],
  ] as const) {
    await quick
      .getByLabel("Find components", { exact: true })
      .fill(componentSku);
    await quick.getByRole("button", { name: "Search", exact: true }).click();
    await quick
      .getByRole("button", {
        name: componentSku + " · " + componentName,
        exact: true,
      })
      .click();
    await quick
      .getByRole("button", {
        name: "Add component · " + componentSku,
        exact: true,
      })
      .click();
  }
  await quick
    .getByLabel("Description", { exact: true })
    .fill("Initial synthetic cleaning bundle");
  await quick
    .getByLabel("Quantity per bundle", { exact: true })
    .nth(1)
    .fill("2");
  await details
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(path + "/articles/" + bundle.id);
  const full = page.getByRole("region", {
    name: "Bill of materials",
    exact: true,
  });
  await expect(full.getByLabel("Description", { exact: true })).toHaveValue(
    "Initial synthetic cleaning bundle",
  );
  await expect(
    full.getByLabel("Quantity per bundle", { exact: true }).nth(1),
  ).toHaveValue("2");
  await full
    .getByLabel("Quantity per bundle", { exact: true })
    .nth(1)
    .fill("0.5");
  await full
    .getByRole("button", { name: "Save bill of materials draft", exact: true })
    .click();
  await expect(full.getByRole("alert")).toContainText(
    "converts exactly to whole stock units",
  );
  await full
    .getByLabel("Quantity per bundle", { exact: true })
    .nth(1)
    .fill("2");

  async function saveAndActivate() {
    await full
      .getByRole("button", {
        name: "Save bill of materials draft",
        exact: true,
      })
      .click();
    await expect(
      full.getByText("Bill of materials draft saved.", { exact: true }),
    ).toBeVisible();
    await full
      .getByRole("button", { name: "Activate version", exact: true })
      .click();
    const confirm = page.getByRole("dialog", {
      name: "Activate bill of materials version",
      exact: true,
    });
    await confirm
      .getByRole("button", { name: "Confirm activation", exact: true })
      .click();
    await expect(confirm).toBeHidden();
    await expect(
      full.getByText("Bill of materials version activated.", { exact: true }),
    ).toBeVisible();
  }
  await saveAndActivate();
  const warehouse = full.getByLabel("Stock location context", { exact: true });
  await warehouse.selectOption(north);
  const stock = full.getByRole("table", {
    name: "Component stock",
    exact: true,
  });
  await expect(
    stock.getByRole("row").filter({ hasText: variantSku }),
  ).toContainText("Limiting");
  const bomPath = api + "/articles/" + bundle.id + "/bom";
  const readAt = (location: string) =>
    request<BomView>(
      page,
      "GET",
      bomPath + "?" + new URLSearchParams({ location }),
    );
  expect((await readAt(north)).availability?.quantity).toBe(4);
  await warehouse.selectOption(south);
  await expect(
    stock.getByRole("row").filter({ hasText: variantSku }),
  ).toContainText("0 piece");
  expect((await readAt(south)).availability?.quantity).toBe(0);
  await warehouse.selectOption(north);
  await full
    .getByRole("button", {
      name: "Create new bill of materials draft",
      exact: true,
    })
    .click();
  await full
    .getByLabel("Quantity per bundle", { exact: true })
    .nth(1)
    .fill("3");
  await full
    .getByRole("button", { name: "Move " + variantSku + " up", exact: true })
    .click();
  await saveAndActivate();

  const versions = await readAt(north);
  expect(versions.availability?.quantity).toBe(2);
  const first = versions.versions.find((row) => row.version === 1)!;
  await full
    .getByLabel("Bill of materials version", { exact: true })
    .selectOption(first.id);
  const compared = full.getByRole("table", {
    name: "Version components",
    exact: true,
  });
  await expect(
    compared.getByRole("row").filter({ hasText: variantSku }),
  ).toContainText("2 piece");
  await expect(
    compared.getByRole("row").filter({ hasText: variantSku }),
  ).toContainText("3 piece");
  await expect(
    compared.getByRole("columnheader", {
      name: "Currently active version 2",
      exact: true,
    }),
  ).toBeVisible();

  for (const width of [761, 760, 390, 320, 2560]) {
    await page.setViewportSize({ width, height: 940 });
    await expect(
      full.getByRole("heading", {
        name: "Calculated bundle availability",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if ([390, 320, 2560].includes(width))
      await page.screenshot({
        path: testInfo.outputPath("bundle-" + width + ".png"),
      });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await stock.getByRole("link", { name: variantSku, exact: true }).click();
  await expect(page).toHaveURL(path + "/articles/" + variantId);
  const rail = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  const impact = page.getByRole("dialog", {
    name: "Review status change",
    exact: true,
  });
  await page.getByLabel("New status", { exact: true }).selectOption("inactive");
  await page
    .getByRole("button", { name: "Review impact", exact: true })
    .click();
  await expect(
    impact.getByRole("link", { name: sku + " · " + name, exact: true }),
  ).toBeVisible();
  await expect(
    impact.getByRole("button", { name: "Confirm status change", exact: true }),
  ).toBeDisabled();
  await impact.getByRole("button", { name: "Cancel", exact: true }).click();
  await rail
    .getByRole("button", { name: "Bill of materials usage", exact: true })
    .click();
  const usage = page.getByRole("table", {
    name: "Bill of materials usage",
    exact: true,
  });
  await expect(usage.getByRole("row").filter({ hasText: sku })).toContainText(
    "3 piece",
  );
  await usage
    .getByRole("link", { name: sku + " · " + name, exact: true })
    .click();
  await expect(page).toHaveURL(path + "/articles/" + bundle.id);
  await page.getByLabel("New status", { exact: true }).selectOption("active");
  await page
    .getByRole("button", { name: "Review impact", exact: true })
    .click();
  await impact
    .getByRole("button", { name: "Confirm status change", exact: true })
    .click();
  await expect(
    page.getByText("Item status changed.", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  const list = page.getByRole("table", { name: "Articles", exact: true });
  await page.getByLabel("Stock location", { exact: true }).selectOption(north);
  await page.getByText("Columns and sorting", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Calculated bundle stock", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "Bill of materials status", exact: true })
    .check();
  const row = list.getByRole("row").filter({ hasText: sku });
  await expect(
    row.getByRole("cell", { name: "Active", exact: true }),
  ).toBeVisible();
  await expect(row.getByRole("cell", { name: "2", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "—", exact: true })).toHaveCount(
    3,
  );
  await openArticleFilterGroup(page, "Filter trade bundles");
  const filters = page
    .locator("form")
    .filter({ has: page.getByLabel("Missing components", { exact: true }) });
  await filters
    .getByLabel("Bill of materials status", { exact: true })
    .selectOption("active");
  await filters
    .getByLabel("Missing components", { exact: true })
    .selectOption("true");
  await filters
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(row).toHaveCount(0);
  await page.getByLabel("Stock location", { exact: true }).selectOption(south);
  await expect(row.getByRole("cell", { name: "0", exact: true })).toBeVisible();

  await page.reload();
  await expect(
    list.getByRole("columnheader", { name: /Calculated bundle stock/ }),
  ).toBeVisible();
});
