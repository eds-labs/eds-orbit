import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type Category = {
  id: string;
  name: string;
  parentId: string | null;
  version: number;
};
type Article = {
  id: string;
  sku: string;
  name: string;
  version: number;
  categoryIds: string[];
  primaryCategoryId: string | null;
};

function paths() {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    api: `/api/projects/${projectId}/inventory`,
    view: `/p/${projectId}/inventory`,
  };
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${path}`).toBe(200);
  return response.json();
}

function categoryButton(page: Page, name: string, count: number) {
  return page.getByRole("button", { name: `${name} ${count}`, exact: true });
}

async function dragArticleToCategory(
  page: Page,
  source: Locator,
  target: Locator,
) {
  // Use native DragEvent payloads without depending on where the scrollable
  // source row and category happen to sit in the browser viewport.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  try {
    await source.dispatchEvent("dragstart", { dataTransfer });
    await target.dispatchEvent("dragover", { dataTransfer });
    const category = target.locator("xpath=ancestor::*[@data-category-drop-target][1]");
    await expect(category).toHaveAttribute("data-drop-active", "true");
    await target.dispatchEvent("drop", { dataTransfer });
    await source.dispatchEvent("dragend", { dataTransfer });
  } finally {
    await dataTransfer.dispose();
  }
}

async function action(page: Page, category: string, label: string) {
  const menu = page.getByRole("button", {
    name: `Actions for ${category}`,
    exact: true,
  });
  await menu.click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

test("manages category numbers, subcategories, moves, copies and archive impact", async ({
  page,
}) => {
  const { api, view } = paths();
  const unique = Date.now();
  const rootName = `Hardware ${unique}`;
  const childName = `Fasteners ${unique}`;
  const rootNumber = `QA-${unique}`;
  await signIn(page);
  await page.goto(view);

  await page
    .getByRole("button", { name: "Create category", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category name", { exact: true }).fill(rootName);
  await dialog.getByLabel("Category number", { exact: true }).fill(rootNumber);
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .click();
  await expect(categoryButton(page, rootName, 0)).toBeVisible();

  const treeSearch = page.getByLabel("Search categories", { exact: true });
  await treeSearch.fill(rootNumber);
  await expect(categoryButton(page, rootName, 0)).toBeVisible();
  await treeSearch.clear();

  await action(page, rootName, "Create subcategory");
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category name", { exact: true }).fill(childName);
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Expand ${rootName}`, exact: true })
    .click();
  await expect(categoryButton(page, childName, 0)).toBeVisible();

  const { categories } = await request<{ categories: Category[] }>(
    page,
    "GET",
    `${api}/articles`,
  );
  const root = categories.find(({ name }) => name === rootName)!;
  const child = categories.find(({ name }) => name === childName)!;
  expect(child.parentId).toBe(root.id);
  const target = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Move target ${unique}`,
    sortOrder: 20,
    parentId: null,
  });
  await page.reload();
  await page
    .getByRole("button", { name: `Expand ${rootName}`, exact: true })
    .click();

  await action(page, childName, "Move category");
  dialog = page.getByRole("dialog", { name: "Move category" });
  await dialog
    .getByLabel("Parent category", { exact: true })
    .selectOption(target.id);
  await dialog
    .getByRole("button", { name: "Move category", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);

  await page
    .getByRole("button", { name: `Expand ${target.name}`, exact: true })
    .click();
  const copyName = `Fastener copy ${unique}`;
  await action(page, childName, "Duplicate category");
  dialog = page.getByRole("dialog", { name: "Duplicate category" });
  await dialog.getByLabel("Category name", { exact: true }).fill(copyName);
  await dialog
    .getByLabel("Parent category", { exact: true })
    .selectOption(target.id);
  await dialog
    .getByRole("button", { name: "Duplicate category", exact: true })
    .click();
  await expect(categoryButton(page, copyName, 0)).toBeVisible();

  const editedName = `Edited ${childName}`;
  await action(page, childName, "Edit category");
  dialog = page.getByRole("dialog", { name: "Edit category" });
  await dialog.getByLabel("Category name", { exact: true }).fill(editedName);
  const externalEdit = await request<Category>(
    page,
    "PATCH",
    `${api}/categories/${child.id}`,
    {
      version: child.version + 1,
      name: `Concurrent ${childName}`,
    },
  );
  expect(externalEdit.parentId).toBe(target.id);
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Your input is still here.",
  );
  await dialog
    .getByRole("button", {
      name: "Use the new version and keep my input",
      exact: true,
    })
    .click();
  await expect(dialog.getByLabel("Category name", { exact: true })).toHaveValue(
    editedName,
  );
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .click();
  await expect(categoryButton(page, editedName, 0)).toBeVisible();

  await action(page, target.name, "Deactivate category");
  dialog = page.getByRole("dialog", { name: "Deactivate category" });
  await dialog.getByText("Affected subcategories", { exact: true }).click();
  await expect(dialog.getByText(editedName, { exact: true })).toBeVisible();
  await expect(dialog.getByText(copyName, { exact: true })).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await dialog
    .getByRole("button", { name: "Deactivate category", exact: true })
    .click();
  await expect(categoryButton(page, target.name, 0)).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Show inactive categories", exact: true })
    .check();
  await action(page, target.name, "Reactivate category");
  dialog = page.getByRole("dialog", { name: "Reactivate category" });
  await dialog
    .getByRole("button", { name: "Reactivate category", exact: true })
    .click();
  const expandReactivated = page.getByRole("button", {
    name: `Expand ${target.name}`,
    exact: true,
  });
  const editedButton = categoryButton(page, editedName, 0);
  await expect(categoryButton(page, target.name, 0)).toBeVisible();
  if (await expandReactivated.isVisible()) await expandReactivated.click();
  await expect(editedButton).toBeVisible();
  const copyButton = categoryButton(page, copyName, 0);
  const copyElement = await copyButton.elementHandle();
  expect(
    await editedButton.evaluate(
      (first, second) =>
        Boolean(
          first.compareDocumentPosition(second!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      copyElement,
    ),
  ).toBe(true);
  await copyElement?.dispose();

  let deepId = child.id;
  const leafName = `Deep visible category ${unique}`;
  for (let depth = 1; depth <= 9; depth++) {
    const next = await request<Category>(page, "POST", `${api}/categories`, {
      name: depth === 9 ? leafName : `Nested ${depth} ${unique}`,
      parentId: deepId,
      sortOrder: 0,
    });
    deepId = next.id;
  }
  await page.reload();
  await page.getByLabel("Search categories", { exact: true }).fill(leafName);
  await expect(categoryButton(page, leafName, 0)).toBeVisible();
  await expect(categoryButton(page, target.name, 0)).toBeVisible();
});

test("adds categories by dragging or keyboard and saves one primary through both editors", async ({
  page,
}) => {
  const { api, view } = paths();
  const unique = Date.now();
  const sku = `CAT-ROW-${unique}`;
  await signIn(page);
  const parent = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Tree ${unique}`,
    parentId: null,
    sortOrder: 0,
  });
  const first = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Original ${unique}`,
    parentId: parent.id,
    sortOrder: 1,
  });
  const second = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Drag target ${unique}`,
    parentId: parent.id,
    sortOrder: 2,
  });
  const third = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Keyboard target ${unique}`,
    parentId: parent.id,
    sortOrder: 3,
  });
  const article = await request<Article>(page, "POST", `${api}/articles`, {
    sku,
    name: "Category verification article",
    baseUnitCode: "piece",
  });
  const articlePath = `${api}/articles/${article.id}`;
  await request<Article>(page, "PATCH", articlePath, {
    version: article.version,
    categoryIds: [first.id],
    primaryCategoryId: first.id,
  });
  await page.goto(view);
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === `${api}/articles` &&
      url.searchParams.get("q") === sku &&
      response.request().method() === "GET" &&
      response.ok()
    );
  });
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await filtered;
  await expect(
    page.getByRole("table", { name: "Articles", exact: true }).getByRole("row"),
  ).toHaveCount(2);
  await expect(categoryButton(page, parent.name, 1)).toBeVisible();
  await page
    .getByRole("button", { name: `Expand ${parent.name}`, exact: true })
    .click();

  const opener = page.getByRole("button", {
    name: `${sku} · ${article.name}`,
    exact: true,
  });
  const draggable = page.getByRole("row").filter({ has: opener });
  await expect(draggable).toHaveAttribute("draggable", "true");
  await dragArticleToCategory(page, draggable, categoryButton(page, second.name, 0));
  await expect(
    page.getByText(`The item was assigned to “${second.name}”.`),
  ).toBeVisible();
  let saved = await request<Article>(page, "GET", articlePath);
  expect(new Set(saved.categoryIds)).toEqual(new Set([first.id, second.id]));
  expect(saved.primaryCategoryId).toBe(first.id);

  await page.setViewportSize({ width: 390, height: 844 });
  await opener.click();
  await page
    .getByRole("button", { name: "Assign to category", exact: true })
    .press("Enter");
  const assignment = page.getByRole("dialog", { name: "Assign to category" });
  await expect(assignment).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await assignment
    .getByLabel("Target category", { exact: true })
    .selectOption(third.id);
  await assignment
    .getByRole("button", { name: "Add assignment", exact: true })
    .press("Enter");
  await expect(
    page.getByText(`The item was assigned to “${third.name}”.`),
  ).toBeVisible();
  saved = await request<Article>(page, "GET", articlePath);
  expect(new Set(saved.categoryIds)).toEqual(
    new Set([first.id, second.id, third.id]),
  );
  expect(saved.primaryCategoryId).toBe(first.id);

  await page.setViewportSize({ width: 1280, height: 900 });
  await categoryButton(page, parent.name, 1).click();
  await expect(opener).toHaveCount(1);

  await page.getByRole("tab", { name: "Categories", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Primary category", exact: true })
    .selectOption(second.id);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await request<Article>(page, "GET", articlePath)).primaryCategoryId,
    )
    .toBe(second.id);

  await page.getByText("Columns and sorting", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Primary category", exact: true })
    .check();
  await expect(
    page.getByRole("columnheader", { name: "Primary category", exact: true }),
  ).toBeVisible();
  await expect(
    draggable.getByRole("cell", { name: second.name, exact: true }),
  ).toBeVisible();
  await action(page, second.name, "Deactivate category");
  const archive = page.getByRole("dialog", { name: "Deactivate category" });
  await archive.getByText("Affected articles", { exact: true }).click();
  await expect(
    archive.getByText(`${sku} · ${article.name}`, { exact: true }),
  ).toBeVisible();
  await expect(
    archive.getByText(/1 articles · 1 assignments · 1 primary categories/),
  ).toBeVisible();
  await archive
    .getByRole("checkbox", { name: "Confirm impact", exact: true })
    .check();
  await archive
    .getByRole("button", { name: "Deactivate category", exact: true })
    .click();
  await expect(archive).toHaveCount(0);

  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Article sections" })
    .getByRole("button", { name: "Categories", exact: true })
    .click();
  await expect(
    page.getByText(/The primary category is inactive/),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Primary category", exact: true }),
  ).toHaveValue(second.id);
  await page
    .getByRole("combobox", { name: "Primary category", exact: true })
    .selectOption("");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await request<Article>(page, "GET", articlePath)).primaryCategoryId,
    )
    .toBeNull();
  expect(
    (await request<Article>(page, "GET", articlePath)).categoryIds,
  ).toHaveLength(3);

  await page.goto(view);
  await expect(
    page.getByRole("columnheader", { name: "Primary category", exact: true }),
  ).toBeVisible();

  const beforeConcurrentEdit = await request<Article>(page, "GET", articlePath);
  const unused = await request<Category>(page, "POST", `${api}/categories`, {
    name: `Conflict target ${unique}`,
    parentId: null,
    sortOrder: 4,
  });
  await page.reload();
  // Prepare both endpoints before editing the server record concurrently.
  await page
    .getByRole("searchbox", { name: "Search articles", exact: true })
    .fill(sku);
  await page
    .getByRole("searchbox", { name: "Search categories", exact: true })
    .fill(unused.name);
  await expect(
    page.getByRole("table", { name: "Articles", exact: true }).getByRole("row"),
  ).toHaveCount(2);
  const conflictTarget = categoryButton(page, unused.name, 0);
  await expect(opener).toBeVisible();
  await expect(conflictTarget).toBeVisible();
  await request<Article>(page, "PATCH", articlePath, {
    version: beforeConcurrentEdit.version,
    name: "Concurrent category verifier edit",
  });
  await dragArticleToCategory(page, draggable, conflictTarget);
  await expect(
    page.getByText(
      "The item changed in the meantime. Review the refreshed data and try again.",
    ),
  ).toBeVisible();
  expect(
    (await request<Article>(page, "GET", articlePath)).categoryIds,
  ).not.toContain(unused.id);
});

test("uses a real pointer to drag between independently scrolled ERP panes", async ({
  page,
}) => {
  const { api, view } = paths();
  const token = "CAT-POINTER-" + Date.now();
  await page.setViewportSize({ width: 1440, height: 768 });
  await signIn(page);
  const parent = await request<Category>(page, "POST", `${api}/categories`, {
    name: `${token} tree`,
    parentId: null,
    sortOrder: 0,
  });
  const primary = await request<Category>(page, "POST", `${api}/categories`, {
    name: `${token} primary`,
    parentId: parent.id,
    sortOrder: 0,
  });
  for (let index = 1; index <= 9; index++) {
    await request<Category>(page, "POST", `${api}/categories`, {
      name: `${token} group ${index}`,
      parentId: parent.id,
      sortOrder: index,
    });
  }
  const target = await request<Category>(page, "POST", `${api}/categories`, {
    name: `${token} target with a long category name`,
    parentId: parent.id,
    sortOrder: 10,
  });
  for (let index = 1; index <= 10; index++) {
    await request<Article>(page, "POST", `${api}/articles`, {
      sku: `${token}-${String(index).padStart(2, "0")}`,
      name: `Synthetic pointer fixture ${index}`,
      baseUnitCode: "piece",
      activate: true,
    });
  }
  const article = await request<Article>(page, "POST", `${api}/articles`, {
    sku: `${token}-99`,
    name: "Synthetic category drag source",
    baseUnitCode: "piece",
    activate: true,
  });
  const articlePath = `${api}/articles/${article.id}`;
  await request<Article>(page, "PATCH", articlePath, {
    version: article.version,
    categoryIds: [primary.id],
    primaryCategoryId: primary.id,
  });

  await page.goto(view + "?erpView=articles");
  await expect(page.getByRole("button", { name: "Hide workspace context" }))
    .toHaveAttribute("aria-expanded", "true");
  await page.getByRole("searchbox", { name: "Search articles", exact: true })
    .fill(token);
  const articles = page.getByRole("region", { name: "Articles", exact: true });
  const grid = articles.getByRole("table", { name: "Articles", exact: true });
  await expect(grid.getByRole("row")).toHaveCount(12);
  const tree = page.getByRole("navigation", { name: "Category tree", exact: true });
  await tree.getByRole("button", { name: `Expand ${parent.name}`, exact: true })
    .click();
  const source = grid.getByRole("row").filter({
    has: page.getByRole("button", { name: `${article.sku} · ${article.name}`, exact: true }),
  });
  const destination = tree.locator("[data-category-drop-target]").filter({
    has: categoryButton(page, target.name, 0),
  });
  await expect(source).toHaveAttribute("draggable", "true");

  const treeOffset = await tree.evaluate((element) => element.scrollTop);
  await source.evaluate((row) => {
    const table = row.closest(".table-wrap");
    if (!table) throw new Error("Missing scrollable article table");
    table.scrollTop +=
      row.getBoundingClientRect().top - table.getBoundingClientRect().top - table.clientHeight / 2;
  });
  const articleOffset = await articles.evaluate((element) => element.scrollTop);
  expect(articleOffset).toBeGreaterThan(0);
  expect(await tree.evaluate((element) => element.scrollTop)).toBe(treeOffset);
  await destination.evaluate((row) => {
    const tree = row.closest("nav");
    if (!tree) throw new Error("Missing scrollable category tree");
    tree.scrollTop +=
      row.getBoundingClientRect().top - tree.getBoundingClientRect().top - tree.clientHeight / 2;
  });
  expect(await tree.evaluate((element) => element.scrollTop)).toBeGreaterThan(treeOffset);
  expect(await articles.evaluate((element) => element.scrollTop)).toBe(articleOffset);

  async function pointerPosition(control: Locator) {
    return control.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      return { x, y, reachable: element.contains(document.elementFromPoint(x, y)) };
    });
  }

  const from = await pointerPosition(source.getByRole("cell").first());
  const to = await pointerPosition(destination.getByRole("button", { name: `${target.name} 0`, exact: true }));
  expect(from.reachable).toBe(true);
  expect(to.reachable).toBe(true);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(from.x + 12, from.y, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    // WebKit requires a second move over the drop target to issue dragover.
    await page.mouse.move(to.x + 1, to.y);
    await expect(destination).toHaveAttribute("data-drop-active", "true");
  } finally {
    await page.mouse.up();
  }
  await expect(page.getByText(`The item was assigned to “${target.name}”.`))
    .toBeVisible();
  const saved = await request<Article>(page, "GET", articlePath);
  expect(new Set(saved.categoryIds)).toEqual(new Set([primary.id, target.id]));
  expect(saved.primaryCategoryId).toBe(primary.id);
});
