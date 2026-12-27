import { openArticleFilterGroup } from "./article-list-options-helpers";
import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type Ref = { id: string; version: number };
type Article = Ref & {
  sku: string;
  name: string;
  attributeQuality: string;
  master: Record<string, unknown> & {
    lifecycle: string;
    eligibility: { stock: string | null };
  };
};

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "PUT",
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

test("shares the general ERP draft, reviews activation quality, and persists filtered master columns", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = "/p/" + projectId + "/inventory";
  const api = "/api/projects/" + projectId + "/inventory";
  const key = Date.now().toString();
  const sku = "MASTER-" + key;
  const name = "Synthetic master service " + key;
  const note = "Synthetic internal note " + key;
  const requiredName = "Required activation value " + key;

  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const successor = await request<Ref>(page, "POST", api + "/articles", {
    sku: "SUCCESSOR-" + key,
    name: "Synthetic successor " + key,
    baseUnitCode: "piece",
  });

  await page.goto(path);
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create item", exact: true });
  await create.getByLabel("SKU", { exact: true }).fill(sku);
  await create.getByLabel("Name", { exact: true }).fill(name);
  await create.getByLabel("Item type", { exact: true }).selectOption("service");
  await expect(
    create.getByLabel("Activate immediately after validation", { exact: true }),
  ).not.toBeChecked();
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(api + "/articles"),
  );
  await create.getByRole("button", { name: "Save item", exact: true }).click();
  const createdResponse = await created;
  expect(createdResponse.status()).toBe(200);
  const article = (await createdResponse.json()) as Article;
  expect(article.master).toMatchObject({
    lifecycle: "draft",
    articleType: "service",
    stockMode: "none",
  });
  const articleApi = api + "/articles/" + article.id;

  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const quick = page.getByRole("tabpanel", {
    name: "Master data",
    exact: true,
  });
  await quick
    .getByLabel("Item condition", { exact: true })
    .selectOption("refurbished");
  const releaseDate = quick.getByLabel("Release date", { exact: true });
  await releaseDate.fill("2035-09-10");
  await expect(releaseDate).toHaveAccessibleDescription(/Date in Orbit: Sep 10, 2035/);
  await quick
    .getByLabel("Discontinuation date", { exact: true })
    .fill("2036-10-11");
  await quick
    .getByLabel("Country of origin", { exact: true })
    .selectOption("DE");
  await quick
    .getByLabel("Customs classification code", { exact: true })
    .fill("00123456");
  await quick
    .getByLabel("Customs classification system", { exact: true })
    .fill("HS");
  await quick.getByLabel("Internal note", { exact: true }).fill(note);
  await quick.getByLabel("Sales enabled", { exact: true }).uncheck();
  await expect(
    quick.getByLabel("Purchasing enabled", { exact: true }),
  ).toBeChecked();
  await quick
    .getByLabel("Successor item", { exact: true })
    .fill("SUCCESSOR-" + key);
  await page
    .getByRole("button", {
      name: "SUCCESSOR-" + key + " · Synthetic successor " + key,
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Create tax class", exact: true })
    .click();
  const taxClass = page.getByRole("dialog", {
    name: "Create tax class",
    exact: true,
  });
  await taxClass
    .getByLabel("Tax class code", { exact: true })
    .fill("MASTER-" + key);
  await taxClass
    .getByLabel("Tax class name", { exact: true })
    .fill("Synthetic tax classification");
  await taxClass
    .getByRole("button", { name: "Save tax class", exact: true })
    .click();
  await expect(taxClass).toBeHidden();
  await expect(quick.getByLabel("Tax class", { exact: true })).not.toHaveValue(
    "",
  );
  await expect(
    page.getByRole("button", { name: "Review impact", exact: true }),
  ).toBeDisabled();

  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(path + "/articles/" + article.id);
  await expect(page.getByLabel("Release date", { exact: true })).toHaveValue(
    "2035-09-10",
  );
  const rail = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  await rail
    .getByRole("button", { name: "Internal information", exact: true })
    .click();
  await expect(page.getByLabel("Internal note", { exact: true })).toHaveValue(
    note,
  );
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  expect(
    (await request<Article>(page, "GET", articleApi)).master,
  ).toMatchObject({
    lifecycle: "draft",
    internalNote: note,
    releaseDate: "2035-09-10",
    discontinueDate: "2036-10-11",
    condition: "refurbished",
    customsCode: "00123456",
    customsSystem: "HS",
    originCountry: "DE",
    salesEnabled: false,
    purchasingEnabled: true,
    successorArticleId: successor.id,
    taxClass: { name: "Synthetic tax classification" },
  });

  const attributes = await request<Ref>(
    page,
    "POST",
    api + "/attribute-groups",
    {
      code: "REQUIRED-" + key,
      name: "Activation requirements " + key,
    },
  );
  const definition = await request<Ref>(page, "POST", api + "/attributes", {
    groupId: attributes.id,
    code: "REQUIRED-" + key,
    name: requiredName,
    kind: "text",
  });
  const category = await request<Ref>(page, "POST", api + "/categories", {
    name: "Required activation " + key,
    parentId: null,
    sortOrder: 1,
  });
  await request(
    page,
    "PUT",
    api + "/categories/" + category.id + "/attribute-rules",
    {
      version: category.version,
      rules: [
        {
          definitionId: definition.id,
          required: true,
          inherit: true,
          sortOrder: 0,
          defaultValue: null,
        },
      ],
    },
  );
  const current = await request<Article>(page, "GET", articleApi);
  await request(page, "PATCH", articleApi, {
    version: current.version,
    categoryIds: [category.id],
  });
  await page.reload();
  await rail.getByRole("button", { name: "Permissions", exact: true }).click();
  await expect(
    page.getByText(requiredName + " · Required value is missing.", {
      exact: true,
    }),
  ).toBeVisible();
  await rail.getByRole("button", { name: "General", exact: true }).click();
  await page.getByLabel("New status", { exact: true }).selectOption("active");
  await page
    .getByRole("button", { name: "Review impact", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "Review status change",
    exact: true,
  });
  await expect(
    review.getByText(
      "Review the base unit and complete the required attributes.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Confirm status change", exact: true }),
  ).toBeDisabled();
  await review.getByRole("button", { name: "Cancel", exact: true }).click();

  const incomplete = await request<Article>(page, "GET", articleApi);
  await request(page, "PATCH", articleApi, {
    version: incomplete.version,
    attributes: [
      {
        definitionId: definition.id,
        value: { kind: "text", text: "Synthetic approval evidence" },
      },
    ],
  });
  await page.reload();
  await page.getByLabel("New status", { exact: true }).selectOption("active");
  await page
    .getByRole("button", { name: "Review impact", exact: true })
    .click();
  await expect(
    review.getByRole("button", { name: "Confirm status change", exact: true }),
  ).toBeEnabled();
  await review
    .getByRole("button", { name: "Confirm status change", exact: true })
    .click();
  await expect(
    page.getByText("Item status changed.", { exact: true }),
  ).toBeVisible();
  await rail.getByRole("button", { name: "Permissions", exact: true }).click();
  await expect(
    page.getByText("Sales are disabled.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("This item does not use physical stock tracking.", {
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  await expect(page).toHaveURL(path);
  await openArticleFilterGroup(page, "Filter general master data");
  const filters = page.locator("form").filter({
    has: page.getByRole("button", {
      name: "Apply master data filters",
      exact: true,
    }),
  });
  await filters
    .getByLabel("Item type", { exact: true })
    .selectOption("service");
  await filters
    .getByLabel("Item status", { exact: true })
    .selectOption("active");
  await filters
    .getByLabel("Country of origin", { exact: true })
    .selectOption("DE");
  await filters
    .getByLabel("Data completeness", { exact: true })
    .selectOption("complete");
  await filters
    .getByRole("button", { name: "Apply master data filters", exact: true })
    .click();
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toBeVisible();
  await page.getByText("Columns and sorting", { exact: true }).click();
  for (const column of [
    "Item status",
    "Country of origin",
    "Data completeness",
  ])
    await page.getByRole("checkbox", { name: column, exact: true }).check();
  await expect(
    row.getByRole("cell", { name: "Active", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "DE · Germany", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "Complete", exact: true }),
  ).toBeVisible();
  const response = await request<{
    items: { master: Record<string, unknown> }[];
  }>(page, "GET", api + "/articles?q=" + sku);
  expect(response.items[0]?.master).not.toHaveProperty("internalNote");
  await page.reload();
  await expect(
    row.getByRole("cell", { name: "Active", exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 320, height: 880 });
  await page.goto(path + "/articles/" + article.id);
  await expect(
    page.getByRole("combobox", { name: "Article sections", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Article sections", exact: true })
    .selectOption("commercial");
  await expect(
    page.getByLabel("Customs classification code", { exact: true }),
  ).toHaveValue("00123456");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
});

test("previews the stock balance before archive and preserves it when deactivating", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = "/p/" + projectId + "/inventory";
  const api = "/api/projects/" + projectId + "/inventory";
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const key = Date.now().toString();
  const article = await request<Article & { positions: Ref[] }>(
    page,
    "POST",
    api + "/articles",
    {
      sku: "MASTER-STOCK-" + key,
      name: "Synthetic held stock " + key,
      baseUnitCode: "piece",
      location: "Master-data synthetic location",
      activate: true,
    },
  );
  const positionId = article.positions[0]?.id;
  expect(positionId).toBeTruthy();
  await request(page, "POST", api + "/items/" + positionId + "/movements", {
    externalKey: "MASTER-RECEIPT-" + key,
    kind: "receipt",
    delta: 3,
    reason: "Synthetic balance for lifecycle preview",
  });

  await page.goto(path + "/articles/" + article.id);
  const status = page.getByLabel("New status", { exact: true });
  const impact = page.getByRole("button", {
    name: "Review impact",
    exact: true,
  });
  const review = page.getByRole("dialog", {
    name: "Review status change",
    exact: true,
  });
  const confirm = review.getByRole("button", {
    name: "Confirm status change",
    exact: true,
  });
  await status.selectOption("archived");
  await impact.click();
  await expect(
    review.getByText("Open operations or stock balances prevent this change.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    review
      .getByText("Positions with balances", { exact: true })
      .locator("..")
      .getByText("1", { exact: true }),
  ).toBeVisible();
  await expect(confirm).toBeDisabled();
  await review.getByRole("button", { name: "Cancel", exact: true }).click();

  await status.selectOption("inactive");
  await impact.click();
  await expect(confirm).toBeEnabled();
  const articlePath = api + "/articles/" + article.id;
  const latest = await request<Ref>(page, "GET", articlePath);
  await request(page, "PATCH", articlePath, {
    version: latest.version,
    master: { internalNote: "Concurrent synthetic note" },
  });
  await confirm.click();
  await expect(
    review
      .getByRole("alert")
      .filter({ hasText: "The item changed while you were editing." }),
  ).toBeVisible();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(
    page.getByText("Item status changed.", { exact: true }),
  ).toBeVisible();
  const persisted = await request<
    Article & { positions: { id: string; onHand: number }[] }
  >(page, "GET", articlePath);
  expect(persisted.master.lifecycle).toBe("inactive");
  expect(persisted.master.internalNote).toBe("Concurrent synthetic note");
  expect(persisted.positions).toMatchObject([{ id: positionId, onHand: 3 }]);
});
