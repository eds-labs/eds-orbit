import { openArticleListOption } from "./article-list-options-helpers";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import {
  studioReferenceProfile,
  type StudioReferenceProfile,
} from "../../../packages/studio/src/profile-references.ts";
import { articleListTable } from "../../../packages/studio/src/table-references.ts";
import {
  emptyStudioTablePreferences,
  type StudioTablePreferences,
} from "../../../packages/studio/src/table.ts";

const profile = process.env.E2E_STUDIO;
test.skip(
  !["profiles", "off"].includes(profile ?? "") || !existsSync(SEED),
  "requires isolated Studio profile acceptance",
);
const evidence = resolve(".runtime/studio06-evidence");
type Article = { id: string; sku: string; name: string };
type ProfileRef = { id: string; revision: number };

async function request<T>(
  page: Page,
  method: string,
  route: string,
  data?: object,
) {
  const response = await page.request.fetch(route, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  const reply = await response.text();
  expect(response.status(), method + " " + route + " " + reply).toBe(200);
  return JSON.parse(reply) as T;
}

async function setup(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  return { api, root: "/p/" + projectId, profiles: api + "/studio/profiles" };
}

async function sample(page: Page, api: string, count = 2) {
  const key = "AP06-" + randomUUID().slice(0, 7);
  const records = [];
  for (let index = 1; index <= count; index++) {
    records.push(
      await request<Article>(page, "POST", api + "/inventory/articles", {
        sku: key + "-" + index,
        name: "Synthetic camera " + key + " · " + index,
        baseUnitCode: "piece",
        location: "Synthetic North",
        activate: true,
      }),
    );
  }
  return { key, records };
}

async function availableProfiles(page: Page, path: string, nameSuffix = "") {
  const roles: StudioReferenceProfile[] = ["sales", "purchasing", "warehouse"];
  const values = [];
  for (const role of roles) {
    const base = studioReferenceProfile(role, "en", new Set([
      articleListTable.viewKey,
      "inventory.article.quick",
      "inventory.article.detail",
      "crm.partner.list",
    ]));
    const name = base.name + nameSuffix;
    const created = await request<ProfileRef>(page, "POST", path, {
      document: {
        ...base,
        name,
        selectable: true,
        ...(role === "warehouse"
          ? { policy: { tableWidths: false, tableViews: false } }
          : {}),
      },
    });
    await request(page, "POST", path + "/" + created.id + "/publish", {
      expectedRevision: created.revision,
    });
    values.push({
      id: created.id,
      name,
      heading: "Article · " + base.name,
      role,
    });
  }
  return values;
}

async function pick(page: Page, id: string) {
  await openArticleListOption(page, "Columns and sorting");
  await page
    .getByRole("button", { name: "Layout profile", exact: true })
    .click();
  const panel = page.getByRole("dialog", { name: "Layout profile" });
  await panel.getByLabel("Available profiles").selectOption(id);
  return panel;
}

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, name + ".png") });
}

async function selectRecord(page: Page, record: Article) {
  await page
    .getByRole("button", {
      name: record.sku + " · " + record.name,
      exact: true,
    })
    .click();
}

test("profile flag disabled preserves the legacy article list", async ({
  page,
}) => {
  test.skip(profile !== "off");
  const { root, profiles } = await setup(page);
  await page.goto(root + "/inventory?erpView=articles");
  await expect(
    page.getByLabel("Search articles", { exact: true }),
  ).toBeVisible();
  expect((await page.request.get(profiles + "/selection")).status()).toBe(404);
  await expect(
    page.getByRole("button", { name: "Layout profile", exact: true }),
  ).toHaveCount(0);
});

test("Inventory and CRM apply profiles while preserving the original AP04 preferences and article draft", async ({
  page,
}) => {
  test.skip(profile !== "profiles");
  const { api, root, profiles } = await setup(page);
  const { records } = await sample(page, api);
  const [first] = records;
  const [sales, purchasing, warehouse] = await availableProfiles(
    page,
    profiles,
  );
  const table = api + "/studio/tables/" + articleListTable.id;
  const preferences = table + "/preferences";
  const direct = await request<{ revision: number }>(page, "GET", preferences);
  const delivered = await request<{ layout: typeof articleListTable.standardLayout }>(
    page, "GET", table + "/active",
  );
  const original = {
    ...emptyStudioTablePreferences,
    activeId: "legacy",
    defaultId: "legacy",
    views: [
      {
        id: "legacy",
        name: "Original named view",
        layout: delivered.layout,
      },
    ],
  };
  await request(page, "PUT", preferences, {
    expectedRevision: direct.revision,
    preferences: original,
  });
  await page.setViewportSize({ width: 1536, height: 1100 });
  await page.goto(root + "/inventory?erpView=articles");
  const choice = await pick(page, sales.id);
  await capture(page, "user-profile-choice");
  await choice.getByRole("button", { name: "Apply profile" }).click();
  await expect(
    page.getByRole("columnheader", { name: sales.heading }),
  ).toBeVisible();
  await selectRecord(page, first);
  const detail = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await expect(
    detail.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(first.name);
  await capture(page, "erp-sales");
  const scoped = await request<{
    context: string;
    revision: number;
    preferences: StudioTablePreferences;
  }>(page, "GET", preferences);
  expect(scoped.context).toMatch(/^[a-f0-9]{64}$/);
  expect(scoped.preferences.views).toEqual([]);
  const oldClient = await page.request.put(preferences, {
    headers: { origin: new URL(page.url()).origin },
    data: { expectedRevision: scoped.revision, preferences: original },
  });
  expect(oldClient.status()).toBe(409);

  const changed = first.name + " staged";
  await detail
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(changed);
  const change = await pick(page, purchasing.id);
  await change.getByRole("button", { name: "Apply profile" }).click();
  const guard = page.getByRole("dialog", { name: "Unsaved changes" });
  await guard.getByRole("button", { name: "Keep editing" }).click();
  await change.getByRole("button", { name: "Close dialog" }).click();
  await expect(
    detail.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(changed);
  await (
    await pick(page, purchasing.id)
  )
    .getByRole("button", { name: "Apply profile" })
    .click();
  await guard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(
    page.getByRole("columnheader", { name: purchasing.heading }),
  ).toBeVisible();
  await expect(
    detail.getByRole("tab", { name: "Commercial data" }),
  ).toHaveAttribute("aria-selected", "true");
  await capture(page, "erp-purchasing");

  await (
    await pick(page, warehouse.id)
  )
    .getByRole("button", { name: "Apply profile" })
    .click();
  await expect(
    page.getByRole("columnheader", { name: warehouse.heading }),
  ).toBeVisible();
  await expect(
    detail.getByRole("tab", { name: "Stock", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page
      .getByRole("region", { name: "Article list", exact: true })
      .getByRole("button", { name: "Saved views", exact: true }),
  ).toHaveCount(0);
  await capture(page, "erp-warehouse");

  await (
    await pick(page, "")
  )
    .getByRole("button", { name: "Apply profile" })
    .click();
  const recovered = await request<{ preferences: StudioTablePreferences }>(
    page,
    "GET",
    preferences,
  );
  expect(recovered.preferences.views.map(({ name }) => name)).toEqual([
    "Original named view",
  ]);
  expect(recovered.preferences.defaultId).toBe("legacy");
  await (
    await pick(page, sales.id)
  )
    .getByRole("button", { name: "Apply profile" })
    .click();
  await expect(
    page.getByRole("columnheader", { name: sales.heading }),
  ).toBeVisible();
  await request(page, "POST", api + "/crm/partners", {
    name: "Synthetic sales account",
    kind: "business",
  });
  await page.goto(root + "/crm/partners");
  await expect(
    page.getByRole("columnheader", { name: "Business partner · Sales" }),
  ).toBeVisible();
  await expect(
    page.locator('[aria-label="Layout source"]').filter({ hasText: "Sales" }),
  ).toBeVisible();
  await capture(page, "layout-source-and-crm");
});

test("soak rotates the profiles, records and tabs while measuring retained memory and requests", async ({
  page,
}) => {
  test.skip(profile !== "profiles");
  test.setTimeout(240_000);
  const { api, root, profiles } = await setup(page);
  const { records } = await sample(page, api, 3);
  const options = await availableProfiles(page, profiles, " layout load test");
  const cycles = 36;
  const requestCounts = {
    profiles: 0,
    layoutReads: 0,
    selectedArticles: 0,
    businessWrites: 0,
  };
  const expectedPaths = new Set(
    records.map(({ id }) => api + "/inventory/articles/" + id),
  );
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path === profiles + "/selection") requestCounts.profiles++;
    if (
      path.includes("/studio/") &&
      /\/(active|preferences)$/.test(path) &&
      req.method() === "GET"
    )
      requestCounts.layoutReads++;
    if (expectedPaths.has(path) && req.method() === "GET")
      requestCounts.selectedArticles++;
    if (
      path.startsWith(api + "/inventory/") &&
      !["GET", "HEAD"].includes(req.method())
    )
      requestCounts.businessWrites++;
  });
  const session = await page.context().newCDPSession(page);
  const samples: Array<{
    cycle: number;
    heapBytes: number;
    nodes: number;
    documents: number;
  }> = [];
  const timings: Array<{
    cycle: number;
    profileMs: number;
    endToEndMs: number;
  }> = [];
  async function measure(cycle: number) {
    await session.send("HeapProfiler.collectGarbage");
    const heap = await session.send("Runtime.getHeapUsage");
    const dom = await session.send("Memory.getDOMCounters");
    samples.push({
      cycle,
      heapBytes: heap.usedSize,
      nodes: dom.nodes,
      documents: dom.documents,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(root + "/inventory?erpView=articles");
  const details = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await expect(
    page.getByLabel("Search articles", { exact: true }),
  ).toBeVisible();
  await measure(0);
  for (let index = 0; index < cycles; index++) {
    const option = options[index % options.length];
    const record = records[index % records.length];
    const t0 = performance.now();
    await (
      await pick(page, option.id)
    )
      .getByRole("button", { name: "Apply profile" })
      .click();
    await expect(
      page.getByRole("columnheader", { name: option.heading }),
    ).toBeVisible();
    const profileMs = performance.now() - t0;
    await selectRecord(page, record);
    await details
      .getByRole("tab", { name: "Master data", exact: true })
      .click();
    await expect(
      details.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveValue(record.name);
    await details.getByRole("tab", { name: "Stock", exact: true }).click();
    await expect(
      details.getByRole("table", { name: "Stock positions", exact: true }),
    ).toBeVisible();
    timings.push({
      cycle: index + 1,
      profileMs,
      endToEndMs: performance.now() - t0,
    });
    if ((index + 1) % 6 === 0) await measure(index + 1);
  }
  expect(requestCounts.businessWrites).toBe(0);
  expect(requestCounts.selectedArticles).toBeLessThanOrEqual(cycles);
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(evidence, "soak.json"),
    JSON.stringify({ cycles, samples, timings, requestCounts }, null, 2) + "\n",
  );
  await session.detach();
});
