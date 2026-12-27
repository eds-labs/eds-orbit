import { openArticleListOption, openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { quickArticleStudioViewKey } from "../../../packages/studio/src/inventory-quick.ts";
import { fullArticleStudioViewKey } from "../../../packages/studio/src/inventory-full.ts";
import { quickPartnerStudioViewKey } from "../../../packages/studio/src/crm-quick.ts";
import { articleListTable } from "../../../packages/studio/src/table-references.ts";

const profile = process.env.E2E_STUDIO ?? "";
const evidence = resolve(".runtime/studio05-evidence");
test.skip(
  !["quick", "quick-only", "off"].includes(profile) || !existsSync(SEED),
  "requires isolated Studio quick edit browser acceptance",
);

type Ref = { id: string; version: number };
type Article = Ref & { name: string; sku: string; positions: Ref[] };

async function request<T>(
  page: Page,
  method: string,
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(
    200,
  );
  return response.json();
}

async function fixture(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  const root = "/p/" + projectId;
  return {
    api,
    root,
    inventory: api + "/inventory",
    list: root + "/inventory?erpView=articles",
  };
}

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, name + ".png") });
}

async function articles(page: Page, inventory: string) {
  const key = "AP05-" + randomUUID().slice(0, 8);
  const first = await request<Article>(page, "POST", inventory + "/articles", {
    sku: key + "-01",
    name: "Expedition housing " + key,
    baseUnitCode: "piece",
    location: "Test warehouse north",
    activate: true,
  });
  const second = await request<Article>(page, "POST", inventory + "/articles", {
    sku: key + "-02",
    name: "Field lens " + key,
    baseUnitCode: "piece",
    location: "Test warehouse north",
    activate: true,
  });
  return { first, second, key };
}

async function selectArticle(
  page: Page,
  list: string,
  article: Article,
  key: string,
) {
  const started = performance.now();
  const initialList = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/inventory/articles"),
  );
  await page.goto(list);
  if (profile === "quick") {
    await openArticleListOption(page, "Columns and sorting");
    await expect(
      page.getByRole("button", { name: "Customize columns", exact: true }),
    ).toBeVisible();
  }
  expect((await initialList).status()).toBe(200);
  const initialListMs = performance.now() - started;
  const search = page.getByLabel("Search articles", { exact: true });
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname.endsWith("/inventory/articles") &&
      url.searchParams.get("q") === key
    );
  });
  await search.fill(key);
  await search.press("Enter");
  expect((await filtered).status()).toBe(200);
  const selectionStarted = performance.now();
  await page
    .getByRole("row")
    .filter({ hasText: article.name })
    .getByRole("button", {
      name: article.sku + " · " + article.name,
      exact: true,
    })
    .click();
  return { initialListMs, selectionStarted };
}

test("flag-off and quick-only keep independent Studio contracts", async ({
  page,
}) => {
  test.skip(profile === "quick");
  const { api, list } = await fixture(page);
  await page.goto(list);
  await expect(
    page.getByLabel("Search articles", { exact: true }),
  ).toBeVisible();
  expect(
    (
      await page.request.get(
        `${api}/studio/views/${quickArticleStudioViewKey}/active`,
      )
    ).status(),
  ).toBe(profile === "off" ? 404 : 200);
  expect(
    (
      await page.request.get(
        `${api}/studio/views/${quickPartnerStudioViewKey}/active`,
      )
    ).status(),
  ).toBe(profile === "off" ? 404 : 200);
  expect(
    (
      await page.request.get(
        `${api}/studio/views/${fullArticleStudioViewKey}/active`,
      )
    ).status(),
  ).toBe(404);
  expect(
    (
      await page.request.get(
        `${api}/studio/tables/${articleListTable.id}/active`,
      )
    ).status(),
  ).toBe(404);
  if (profile === "quick-only") {
    const { first, key } = await articles(page, api + "/inventory");
    await selectArticle(page, list, first, key);
    await expect(
      page.getByRole("tab", { name: "Master data", exact: true }),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("button", { name: "Collapse quick details" }),
    ).toHaveCount(0);
  }
});

test("stock and split controls preserve one draft, and only explicit save writes", async ({
  page,
}) => {
  test.skip(profile !== "quick");
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { inventory, list } = await fixture(page);
  const { first, second, key } = await articles(page, inventory);
  const writes: string[] = [];
  const reads: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (!url.pathname.includes(inventory)) return;
    if (req.method() === "GET") reads.push(url.pathname);
    else writes.push(req.method() + " " + url.pathname);
  });
  const t0 = performance.now();
  const { initialListMs, selectionStarted } = await selectArticle(
    page,
    list,
    first,
    key,
  );
  const master = page.getByRole("tab", { name: "Master data", exact: true });
  const stock = page.getByRole("tab", { name: "Stock", exact: true });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveValue(first.name);
  const firstSelectionMs = performance.now() - selectionStarted;
  const searchAndFirstSelectionMs = performance.now() - t0;
  await capture(page, "01-inventory-split");
  const divider = page
    .getByRole("slider", { name: "Resize quick details" })
    .or(page.getByRole("separator", { name: "Resize quick details" }));
  await divider.focus();
  const before = await divider.getAttribute("aria-valuenow");
  await divider.press("ArrowUp");
  await expect(divider).not.toHaveAttribute("aria-valuenow", before ?? "");
  await capture(page, "02-resized");
  const updated = first.name + " revised";
  await name.fill(updated);
  await page.getByRole("button", { name: "Collapse quick details" }).click();
  await capture(page, "03-collapsed");
  await page.getByRole("button", { name: "Expand quick details" }).click();
  await expect(name).toHaveValue(updated);
  await page.getByRole("button", { name: "Maximize quick details" }).click();
  await capture(page, "04-maximized");
  await page.getByRole("button", { name: "Restore split view" }).click();
  await capture(page, "05-master-data");
  const beforeStock = reads.filter(
    (path) => path === inventory + "/articles/" + first.id,
  ).length;
  const stockStart = performance.now();
  await stock.click();
  await expect(
    page.getByRole("table", { name: "Stock positions", exact: true }),
  ).toBeVisible();
  const initialStockMs = performance.now() - stockStart;
  await capture(page, "06-stock");
  await master.click();
  await expect(name).toHaveValue(updated);
  const warmStockStart = performance.now();
  await stock.click();
  await expect(
    page.getByRole("table", { name: "Stock positions", exact: true }),
  ).toBeVisible();
  const warmStockMs = performance.now() - warmStockStart;
  await master.click();
  expect(writes).toEqual([]);
  expect(
    reads.filter((path) => path === inventory + "/articles/" + first.id),
  ).toHaveLength(beforeStock);

  const other = page.getByRole("button", {
    name: second.sku + " · " + second.name,
    exact: true,
  });
  await other.click();
  const changes = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(changes).toBeVisible();
  await capture(page, "09-unsaved");
  await changes
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(name).toHaveValue(updated);
  await other.click();
  await changes
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(name).toHaveValue(second.name);
  expect(writes).toEqual(["PATCH " + inventory + "/articles/" + first.id]);
  expect(
    (await request<Article>(page, "GET", inventory + "/articles/" + first.id))
      .name,
  ).toBe(updated);

  await name.fill(second.name + " discarded");
  await page
    .getByRole("button", { name: first.sku + " · " + updated, exact: true })
    .click();
  await changes.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(name).toHaveValue(updated);
  expect(writes).toHaveLength(1);
  for (const [label, width, height] of [
    ["tablet", 800, 1000],
    ["mobile", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await master.scrollIntoViewIfNeeded();
    await expect(master).toBeVisible();
    await capture(page, "11-" + label);
  }
  await writeFile(
    resolve(evidence, "quick-timings.json"),
    JSON.stringify(
      {
        initialListMs,
        firstSelectionMs,
        searchAndFirstSelectionMs,
        initialStockMs,
        warmStockMs,
        duplicateArticleReadsDuringStock: 0,
        explicitBusinessWrites: writes.length,
      },
      null,
      2,
    ) + "\n",
  );
});

test("designer publishes a quick layout without changing list or full article revisions", async ({
  page,
}) => {
  test.skip(profile !== "quick");
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { api, inventory, list } = await fixture(page);
  const { first, key } = await articles(page, inventory);
  const quickPath = `${api}/studio/views/${quickArticleStudioViewKey}`;
  const detailPath = `${api}/studio/views/${fullArticleStudioViewKey}`;
  const tablePath = `${api}/studio/tables/${articleListTable.id}`;
  const previous = await Promise.all(
    [detailPath, tablePath].map((path) =>
      request<{ revision: number }>(page, "GET", path),
    ),
  );
  await selectArticle(page, list, first, key);
  await openArticleQuickLayoutOptions(page.getByRole("region", { name: "Article quick details" }));
  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  const name = page.getByLabel("Layout name", { exact: true });
  await expect(name).toBeVisible();
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await page
    .getByRole("region", { name: "Layout outline" })
    .getByLabel("Select outline component")
    .selectOption("master");
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Article essentials");
  await capture(page, "07-designer");
  await page
    .getByRole("region", { name: "Layout outline" })
    .getByLabel("Select outline component")
    .selectOption("field-brand");
  const placement = page.getByRole("region", {
    name: "Placement",
    exact: true,
  });
  await placement
    .getByLabel("Move into region", { exact: true })
    .selectOption("commerce-content");
  await placement.getByRole("button", { name: "Move", exact: true }).click();

  await name.fill("AP05 quick layout acceptance");
  const draft = page.waitForResponse(
    (response) =>
      response.url().endsWith(quickPath + "/draft") &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  expect((await draft).status()).toBe(200);
  const published = page.waitForResponse(
    (response) =>
      response.url().endsWith(quickPath + "/publish") &&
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
  expect(
    (await request<{ source: string }>(page, "GET", quickPath + "/active"))
      .source,
  ).toBe("published");
  const after = await Promise.all(
    [detailPath, tablePath].map((path) =>
      request<{ revision: number }>(page, "GET", path),
    ),
  );
  expect(after.map(({ revision }) => revision)).toEqual(
    previous.map(({ revision }) => revision),
  );
  await selectArticle(page, list, first, key);
  await expect(
    page.getByRole("tab", { name: "Article essentials", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Brand", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Commercial data", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Brand", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("tab", { name: "Article essentials", exact: true })
    .click();
  await capture(page, "08-published");
});

test("CRM reuses the split workspace and existing authorized record", async ({
  page,
}) => {
  test.skip(profile !== "quick");
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { api, root } = await fixture(page);
  const name = "Horizon partner " + randomUUID().slice(0, 8);
  const created = await request<Ref>(page, "POST", api + "/crm/partners", {
    name,
    kind: "business",
  });
  const detail = api + "/crm/partners/" + created.id;
  const calls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === detail) calls.push(req.method());
  });
  await page.goto(root + "/crm/partners");
  await page.getByLabel("Search partners", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByRole("table", { name: "Business partners", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  const overview = page.getByRole("region", { name: "Partner quick overview" });
  await expect(overview.getByText("Business", { exact: true })).toBeVisible();
  await expect(
    overview.getByRole("link", { name: "Edit quick overview layout" }),
  ).toHaveAttribute("href", /\/studio\/crm\.partner\.quick/);
  await capture(page, "10-crm");
  await page.getByRole("button", { name: "Collapse quick details" }).click();
  await page.getByRole("button", { name: "Expand quick details" }).click();
  await expect(overview.getByText("Business", { exact: true })).toBeVisible();
  expect(calls).toEqual(["GET"]);
});

test("rapid selection ignores late article responses and a version conflict stays on the draft", async ({
  page,
}) => {
  test.skip(profile !== "quick");
  const { inventory, list } = await fixture(page);
  const { first, second, key } = await articles(page, inventory);
  const firstPath = inventory + "/articles/" + first.id;
  const secondPath = inventory + "/articles/" + second.id;
  let releaseFirst: () => void = () => undefined;
  let reportIntercepted: () => void = () => undefined;
  const hold = new Promise<void>((done) => {
    releaseFirst = done;
  });
  const intercepted = new Promise<void>((done) => {
    reportIntercepted = done;
  });
  const firstRoute = "**" + firstPath;
  await page.route(
    firstRoute,
    async (route) => {
      reportIntercepted();
      await hold;
      // The earlier fetch may already be aborted by the browser.
      await route.continue().catch(() => undefined);
    },
    { times: 1 },
  );
  try {
    await selectArticle(page, list, first, key);
    await intercepted;
    await page
      .getByRole("button", {
        name: second.sku + " · " + second.name,
        exact: true,
      })
      .click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await expect(name).toHaveValue(second.name);
    releaseFirst();
    const unsaved = second.name + " staged";
    await name.fill(unsaved);
    await request(page, "PATCH", secondPath, {
      version: second.version,
      name: second.name + " changed by another editor",
    });
    const transition = page.getByRole("dialog", { name: "Unsaved changes" });
    await page
      .getByRole("button", {
        name: first.sku + " · " + first.name,
        exact: true,
      })
      .click();
    const conflict = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === secondPath &&
        response.request().method() === "PATCH",
    );
    await transition
      .getByRole("button", { name: "Save and continue", exact: true })
      .click();
    expect((await conflict).status()).toBe(409);
    await expect(name).toHaveValue(unsaved);
    expect((await request<Article>(page, "GET", firstPath)).name).toBe(
      first.name,
    );
    expect((await request<Article>(page, "GET", secondPath)).name).toBe(
      second.name + " changed by another editor",
    );
  } finally {
    releaseFirst();
  }
});

test("repeated tab switching and resizing on a larger synthetic article", async ({
  page,
}) => {
  test.skip(profile !== "quick");
  await page.setViewportSize({ width: 2560, height: 1440 });
  const { inventory, list } = await fixture(page);
  const { first, key } = await articles(page, inventory);
  const articlePath = inventory + "/articles/" + first.id;
  for (let index = 1; index <= 25; index++) {
    await request(page, "POST", articlePath + "/positions", {
      location: "Synthetic warehouse " + String(index).padStart(2, "0"),
    });
  }
  const reads: string[] = [];
  const writes: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (!path.startsWith(inventory)) return;
    if (req.method() === "GET") reads.push(path);
    else writes.push(path);
  });
  const stock = page.getByRole("tab", { name: "Stock", exact: true });
  const master = page.getByRole("tab", {
    name: /^[Aa]rticle essentials$|^Master data$/,
  });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const table = page.getByRole("table", {
    name: "Stock positions",
    exact: true,
  });
  const start = performance.now();
  await selectArticle(page, list, first, key);
  await expect(name).toHaveValue(first.name);
  const openMs = performance.now() - start;
  await stock.click();
  await expect(table.getByRole("row")).toHaveCount(27);
  const readCount = reads.filter((path) => path === articlePath).length;
  const divider = page.getByRole("separator", {
    name: "Resize quick details",
    exact: true,
  });
  const initialHeight = await divider.getAttribute("aria-valuenow");
  const tabSamplesMs: number[] = [];
  const resizeSamplesMs: number[] = [];
  const readChromiumHeap = () =>
    page.evaluate(
      () =>
        (
          performance as Performance & {
            memory?: { usedJSHeapSize: number };
          }
        ).memory?.usedJSHeapSize ?? null,
    );
  const heapBefore = await readChromiumHeap();
  for (let index = 0; index < 10; index++) {
    await master.click();
    await expect(name).toHaveValue(first.name);
    const beforeTab = performance.now();
    await stock.click();
    await expect(table).toBeVisible();
    tabSamplesMs.push(performance.now() - beforeTab);
    const beforeResize = performance.now();
    await divider.press("ArrowUp");
    resizeSamplesMs.push(performance.now() - beforeResize);
  }
  await expect(divider).not.toHaveAttribute(
    "aria-valuenow",
    initialHeight ?? "",
  );
  expect(reads.filter((path) => path === articlePath)).toHaveLength(readCount);
  expect(writes).toEqual([]);
  const heapAfter = await readChromiumHeap();
  const height = await divider.getAttribute("aria-valuenow");
  await page.reload();
  await page
    .getByRole("button", { name: first.sku + " · " + first.name, exact: true })
    .click();
  await expect(divider).toHaveAttribute("aria-valuenow", height ?? "");
  await writeFile(
    resolve(evidence, "quick-large-timings.json"),
    JSON.stringify(
      {
        positions: 26,
        openMs,
        tabSamplesMs,
        resizeSamplesMs,
        heapBefore,
        heapAfter,
        articleReadsBeforeReload: readCount,
        businessWrites: writes.length,
      },
      null,
      2,
    ) + "\n",
  );
});

test("revoked Inventory permission cannot save a previously open quick draft", async ({
  page,
  browser,
}) => {
  test.skip(profile !== "quick");
  const { api, inventory, list } = await fixture(page);
  const fixtureMetadata = process.env.ODS02_PARITY_ISOLATED === "1"
    ? ".runtime/ods02-parity-browser.json"
    : ".runtime/business-sidebar-browser.json";
  const seed = JSON.parse(await readFile(resolve(fixtureMetadata), "utf8")) as {
    viewer: { userId: string; email: string; password: string };
    independentProjectId: string;
  };
  const membership = api + "/members/" + seed.viewer.userId;
  await request(page, "PUT", membership, { role: "editor" });
  const { first, key } = await articles(page, inventory);
  const deniedProject = "/api/projects/" + seed.independentProjectId;
  expect(
    (
      await page.request.get(
        deniedProject + "/studio/views/inventory.article.quick/active",
      )
    ).status(),
  ).toBe(404);

  const editor = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const record = await editor.newPage();
    await record.goto("/");
    await record.getByLabel(/^Email/).fill(seed.viewer.email);
    await record.getByLabel(/^Password/).fill(seed.viewer.password);
    await record.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(record.getByLabel(/^Account menu/)).toBeVisible();
    await selectArticle(record, list, first, key);
    const input = record.getByRole("textbox", { name: "Name", exact: true });
    await input.fill(first.name + " unsaved after access downgrade");
    await request(page, "PUT", membership, { role: "viewer" });
    const path = inventory + "/articles/" + first.id;
    const rejected = record.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path &&
        response.request().method() === "PATCH",
    );
    await record
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    expect((await rejected).status()).toBe(403);
    expect((await request<Article>(page, "GET", path)).name).toBe(first.name);
    await record.reload();
    await expect(
      record.getByText(
        "Your role in this project does not include this module. Ask an owner if you need access.",
      ),
    ).toBeVisible();
    await expect(
      record.getByRole("button", { name: "Save changes", exact: true }),
    ).toHaveCount(0);
  } finally {
    await editor.close();
  }
});
