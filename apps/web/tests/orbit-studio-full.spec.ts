import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { fullArticleStandardLayout, fullArticleStudioViewKey } from "../../../packages/studio/src/inventory-full.ts";
import { fullArticleStudioComponentIds } from "../../../packages/studio/src/inventory-full-components.ts";

test.skip(
  !["full", "off"].includes(process.env.E2E_STUDIO ?? "") || !existsSync(SEED),
  "requires the isolated AP Studio 03 browser fixture",
);

const evidence = resolve(".runtime/studio03-evidence");
type Ref = { id: string; version: number };
type Article = Ref & { name: string; sku: string; positions: Ref[] };

async function json<T>(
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

async function inventoryFixture(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const projectApi = `/api/projects/${projectId}`;
  return {
    projectApi,
    inventory: projectApi + "/inventory",
    article: (articleId: string) =>
      `/p/${projectId}/inventory/articles/${articleId}`,
    studio: projectApi + "/studio/views/" + fullArticleStudioViewKey,
  };
}

async function populatedArticle(
  page: Page,
  size = { variants: 2, attributes: 0, images: 1 },
) {
  const fixture = await inventoryFixture(page);
  const { inventory } = fixture;
  const key = Date.now().toString();
  const attributes = await json<Ref>(
    page,
    "POST",
    inventory + "/attribute-groups",
    {
      code: "STUDIO03-ATTR-" + key,
      name: "Studio sample attributes",
    },
  );
  const axis = await json<Ref>(page, "POST", inventory + "/attributes", {
    groupId: attributes.id,
    code: "STUDIO03-AXIS-" + key,
    name: "Finish",
    kind: "single",
    variantAxis: true,
  });
  const navy = await json<Ref>(
    page,
    "POST",
    `${inventory}/attributes/${axis.id}/options`,
    {
      code: "NAVY",
      name: "Navy",
    },
  );
  const grey = await json<Ref>(
    page,
    "POST",
    `${inventory}/attributes/${axis.id}/options`,
    {
      code: "GREY",
      name: "Grey",
    },
  );
  const otherFinishes: Ref[] = [];
  for (let index = 2; index < size.variants; index++) {
    otherFinishes.push(
      await json<Ref>(
        page,
        "POST",
        `${inventory}/attributes/${axis.id}/options`,
        {
          code: `FINISH-${index}`,
          name: `Synthetic finish ${index}`,
        },
      ),
    );
  }
  const { group } = await json<{ group: Ref }>(
    page,
    "POST",
    inventory + "/variant-groups",
    {
      code: "STUDIO03-GROUP-" + key,
      name: "Studio sample camera finishes",
      baseUnitCode: "piece",
      axisIds: [axis.id],
    },
  );
  const sku = "STUDIO03-NAVY-" + key;
  const name = "Studio full article – navy camera";
  const { variants } = await json<{
    variants: { articleId: string; sku: string }[];
  }>(page, "POST", `${inventory}/variant-groups/${group.id}/apply`, {
    version: group.version,
    variants: [
      { optionIds: [navy.id], sku, name },
      {
        optionIds: [grey.id],
        sku: "STUDIO03-GREY-" + key,
        name: "Studio full article – grey camera",
      },
      ...otherFinishes.map(({ id }, index) => ({
        optionIds: [id],
        sku: `STUDIO03-${key}-${index}`,
        name: `Synthetic variant ${index}`,
      })),
    ],
  });
  const articleId = variants.find((variant) => variant.sku === sku)?.articleId;
  if (!articleId)
    throw new Error(
      "Synthetic variant generation did not return the selected article",
    );
  expect(variants).toHaveLength(size.variants);
  const articleApi = `${inventory}/articles/${articleId}`;
  if (size.attributes > 0) {
    const definitions: Ref[] = [];
    for (let index = 1; index <= size.attributes; index++) {
      definitions.push(
        await json<Ref>(page, "POST", inventory + "/attributes", {
          groupId: attributes.id,
          code: `STUDIO03-ATTR-${key}-${index}`,
          name: `Synthetic attribute ${index}`,
          kind: "text",
        }),
      );
    }
    const category = await json<Ref>(page, "POST", inventory + "/categories", {
      name: `Studio load profile ${key}`,
      parentId: null,
      sortOrder: 1,
    });
    await json(
      page,
      "PUT",
      `${inventory}/categories/${category.id}/attribute-rules`,
      {
        version: category.version,
        rules: definitions.map(({ id }, index) => ({
          definitionId: id,
          required: false,
          inherit: true,
          sortOrder: index,
          defaultValue: null,
        })),
      },
    );
    const current = await json<Article>(page, "GET", articleApi);
    await json(page, "PATCH", articleApi, {
      version: current.version,
      categoryIds: [category.id],
      attributes: definitions.map(({ id }, index) => ({
        definitionId: id,
        value: { kind: "text", text: `Synthetic value ${index + 1}` },
      })),
    });
  }
  const article = await json<Article>(page, "GET", articleApi);
  await json(page, "POST", articleApi + "/lifecycle", {
    version: article.version,
    target: "active",
  });
  const stock = await json<Article>(page, "POST", articleApi + "/positions", {
    location: "Studio sample warehouse",
  });
  const position = stock.positions[0];
  if (!position) throw new Error("Synthetic variant position was not created");
  const movement = `${inventory}/items/${position.id}/movements`;
  await json(page, "POST", movement, {
    externalKey: "STUDIO03-RECEIPT-" + key,
    kind: "receipt",
    delta: 7,
    reason: "Synthetic stock for Studio acceptance",
  });
  const filename = "studio-sample-camera.png";
  const bytes = await readFile(
    new URL(
      "../../api/tests/fixtures/social/photo-800x600.png",
      import.meta.url,
    ),
  );
  for (let index = 0; index < size.images; index++) {
    const media = await page.request.post(
      articleApi + "/media/upload?kind=image",
      {
        data: bytes,
        headers: {
          origin: new URL(page.url()).origin,
          "content-type": "application/octet-stream",
          "x-file-type": "image/png",
          "x-file-name":
            index === 0 ? filename : `studio-sample-detail-${index}.png`,
        },
      },
    );
    expect(media.status(), await media.text()).toBe(201);
  }
  return {
    ...fixture,
    filename,
    name,
    articleApi,
    articlePath: fixture.article(articleId),
    movement,
  };
}

async function screenshot(page: Page, basename: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await mkdir(evidence, { recursive: true });
  await page.screenshot({
    path: resolve(evidence, basename + ".png"),
    fullPage: true,
  });
}

test("keeps the existing full article workspace available with the feature off", async ({
  page,
}) => {
  test.skip(process.env.E2E_STUDIO !== "off");
  const fixture = await inventoryFixture(page);
  const name = "Studio full flag-off fixture";
  const { id } = await json<Article>(
    page,
    "POST",
    fixture.inventory + "/articles",
    {
      sku: "STUDIO03-OFF-" + Date.now(),
      name,
      baseUnitCode: "piece",
    },
  );
  const started = performance.now();
  await page.goto(fixture.article(id));
  await expect(
    page.getByRole("navigation", { name: "Article sections", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  const readyMs = Math.round(performance.now() - started);
  await expect(page.locator("[data-studio-layout]")).toHaveCount(0);
  expect((await page.request.get(fixture.studio + "/active")).status()).toBe(
    404,
  );
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(evidence, "browser-performance-native.json"),
    JSON.stringify(
      {
        productionBuild: process.env.E2E_STUDIO_PRODUCTION === "1",
        readyMs,
      },
      null,
      2,
    ),
  );
});

test("resolves legacy safety links in a customized layout and recovers from an invalid layout", async ({ page }) => {
  test.skip(process.env.E2E_STUDIO !== "full");
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await inventoryFixture(page);
  const { id } = await json<Article>(page, "POST", fixture.inventory + "/articles", {
    sku: "STUDIO03-LINK-" + Date.now(),
    name: "Synthetic linked article",
    baseUnitCode: "piece",
  });

  const published = fullArticleStandardLayout("en");
  const navigation = published.nodes[0];
  if (navigation?.kind !== "navigation") throw new Error("Missing delivered article navigation");
  const safety = navigation.children.find(({ id }) => id === "safety");
  if (safety?.kind !== "navItem") throw new Error("Missing delivered safety entry");
  safety.id = "profile-safety";
  safety.title = "Safety for this profile";

  let layout: unknown = published;
  await page.route((url) => url.pathname === fixture.studio + "/active", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), source: "published", layout } });
  });

  await page.goto(fixture.article(id) + "?safetyPane=restrictions");
  const rail = page.getByRole("navigation", { name: "Layout sections", exact: true });
  await expect(rail.getByRole("button", { name: "Safety for this profile", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("tab", { name: "Country rules", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("navigation", { name: "Article sections", exact: true })).toHaveCount(0);
  await rail.getByRole("button", { name: "Master data", exact: true }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Synthetic linked article");

  // Older published layouts may omit a control that publication now requires.
  const master = navigation.children.find(({ id }) => id === "master");
  const tabs = master?.kind === "navItem"
    ? master.children.find((node) => node.kind === "tabs")
    : null;
  const general = tabs?.kind === "tabs"
    ? tabs.children.find(({ id }) => id === "general")
    : null;
  const generalContent = general?.kind === "tab"
    ? general.children.find((node) => node.kind === "tabContent")
    : null;
  if (generalContent?.kind !== "tabContent") throw new Error("Missing delivered master tab content");
  generalContent.children = generalContent.children.filter(
    (node) => node.kind !== "field" || node.fieldId !== "erp.article.name",
  );
  await page.goto(fixture.article(id));
  await expect(rail).toBeVisible();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveCount(0);
  await page.getByRole("button", { name: "Open required field in standard section" }).press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Synthetic linked article");

  const actions = page.getByRole("group", { name: "Article draft", exact: true });
  await name.fill("");
  await expect(actions.getByRole("button").last()).toHaveAccessibleName("Save changes");
  await actions.getByRole("button", { name: "Save changes" }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription("Enter a name of up to 500 characters.");
  await actions.getByRole("button", { name: "Discard draft" }).press("Enter");
  await expect(actions).toBeFocused();
  await expect(name).toHaveValue("Synthetic linked article");

  layout = { schemaVersion: 999, nodes: [] };
  await page.goto(fixture.article(id));
  await expect(page.getByRole("navigation", { name: "Article sections", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Synthetic linked article");
  await expect(rail).toHaveCount(0);
});

test("gates article pricing separately from Inventory editing and supplier reads", async ({ page, browser }) => {
  const roleSeed = resolve(".runtime/business-sidebar-browser.json");
  test.skip(process.env.E2E_STUDIO !== "full" || !existsSync(roleSeed));
  const fixture = await inventoryFixture(page);
  const { id } = await json<Article>(page, "POST", fixture.inventory + "/articles", {
    sku: "STUDIO03-READ-" + Date.now(),
    name: "Synthetic restricted pricing article",
    baseUnitCode: "piece",
  });
  const { viewer } = JSON.parse(await readFile(roleSeed, "utf8")) as {
    viewer: { userId: string; email: string; password: string };
  };
  const roles = (purchasing: "viewer" | "editor") =>
    json(page, "PUT", fixture.projectApi + "/members/" + viewer.userId, {
      role: "viewer", moduleRoles: { inventory: "editor", sales: "none", purchasing },
    });

  await roles("viewer");
  const limited = await browser.newContext({
    baseURL: new URL(page.url()).origin, viewport: { width: 1440, height: 900 },
  });
  try {
    const operator = await limited.newPage();
    await signIn(operator, viewer);
    const reads = { sales: [] as string[], purchase: [] as string[] };
    operator.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes("/sales/pricing/")) reads.sales.push(path);
      if (/\/(cost-basis|price-comparison)$/.test(path)) reads.purchase.push(path);
    });

    await operator.goto(fixture.article(id) + "?articleSection=pricing-purchase");
    const rail = operator.getByRole("navigation", { name: "Layout sections", exact: true });
    await expect(rail).toBeVisible();
    await expect(rail.getByText("Prices & calculation", { exact: true })).toHaveCount(0);
    await expect(operator.getByRole("textbox", { name: "Name", exact: true })).toBeEditable();
    const sources = await operator.request.get(
      `${fixture.projectApi}/purchasing/articles/${id}/sources`,
    );
    expect(sources.status()).toBe(200);
    await expect(operator.getByRole("region", { name: "Compare purchase prices", exact: true })).toHaveCount(0);
    expect(reads.purchase).toEqual([]);
    expect(reads.sales).toEqual([]);

    await roles("editor");
    await operator.goto(fixture.article(id) + "?articleSection=pricing-overview");
    await expect(rail.getByRole("button", { name: "Price overview", exact: true })).toHaveAttribute("aria-current", "location");
    await expect(operator.getByRole("region", { name: "Purchase prices", exact: true })).toBeVisible();
    const purchase = rail.getByRole("button", { name: "Purchase prices", exact: true });
    await purchase.click();
    await expect(purchase).toHaveAttribute("aria-current", "location");
    await operator.getByText("Advanced purchase price comparison", { exact: true }).click();
    await expect(operator.getByRole("region", { name: "Compare purchase prices", exact: true })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Calculation", exact: true })).toHaveCount(0);
    await expect(rail.getByRole("button", { name: "Sales prices & tiers", exact: true })).toHaveCount(0);
    expect(reads.sales).toEqual([]);
  } finally {
    await limited.close();
    await json(page, "PUT", fixture.projectApi + "/members/" + viewer.userId, {
      role: "viewer", moduleRoles: { inventory: null, purchasing: null },
    });
  }
});

test("publishes the full designer and keeps native article panels and draft state", async ({
  page,
}) => {
  test.skip(process.env.E2E_STUDIO !== "full");
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1536, height: 1100 });
  const fixture = await populatedArticle(page);
  const writes: string[] = [];
  const inventoryReads = new Map<string, number>();
  const puckHosts: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/puck\.(?:run|com)|puckeditor\.com/.test(url.hostname))
      puckHosts.push(url.hostname);
    if (!url.pathname.startsWith(fixture.inventory + "/")) return;
    if (request.method() === "GET") {
      inventoryReads.set(
        url.pathname,
        (inventoryReads.get(url.pathname) ?? 0) + 1,
      );
    } else {
      writes.push(`${request.method()} ${url.pathname}`);
    }
  });

  const started = performance.now();
  await page.goto(fixture.articlePath);
  const form = page.locator("[data-studio-layout]");
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    fixture.name,
  );
  const readyMs = Math.round(performance.now() - started);
  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  await expect(page.getByLabel("Layout type", { exact: true })).toHaveValue(
    "hybrid",
  );
  const library = page.getByRole("region", {
    name: "Component library",
    exact: true,
  });
  await expect(library).toBeVisible();
  const canvas = page
    .frameLocator("iframe")
    .getByTestId("dropzone:root:default-zone");
  await expect(canvas).toBeVisible();
  const masterCanvas = canvas.locator('[data-puck-component="master"]');
  await expect(masterCanvas.getByRole("heading", { name: /^Master data/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(masterCanvas.getByRole("heading", { name: /^Stammdaten/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Entwurf speichern", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled();
  await screenshot(page, "studio-full-workbench");

  const search = library.getByLabel("Find fields and components");
  await search.fill("erp.article.taxClassId");
  await library.getByLabel("Field type").selectOption("reference");
  await library.getByLabel("Placement status").selectOption("placed");
  await expect(
    library.getByTestId("drawer-item:field-erp.article.taxClassId"),
  ).toBeVisible();
  await screenshot(page, "studio-field-search");
  await library.getByLabel("Field type").selectOption("");
  await search.fill(fullArticleStudioComponentIds.media);
  await expect(
    library.getByTestId(
      `drawer-item:registered-${fullArticleStudioComponentIds.media}`,
    ),
  ).toBeVisible();
  await screenshot(page, "studio-component-search");

  await page.getByRole("button", { name: "Outline", exact: true }).click();
  const outline = page.getByRole("region", {
    name: "Layout outline",
    exact: true,
  });
  await outline.getByLabel("Select outline component").selectOption("master");
  const titleField = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(titleField).toHaveValue("Master data");
  await titleField.fill("Stammdaten");
  await expect(masterCanvas.getByRole("heading", { name: /^Stammdaten/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "undo", exact: true }).click();
  await expect(masterCanvas.getByRole("heading", { name: /^Master data/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await outline
    .getByLabel("Select outline component")
    .selectOption("field-name");
  await expect(
    outline.locator('[data-puck-layer-tree-id="field-name"]'),
  ).toBeVisible();
  await screenshot(page, "studio-full-outline");
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await outline
    .getByLabel("Select outline component")
    .selectOption("panel-stockOverview");
  const placement = page.getByRole("region", {
    name: "Placement",
    exact: true,
  });
  await placement
    .getByLabel("Move into region", { exact: true })
    .selectOption("overview");
  await placement.getByRole("button", { name: "Move", exact: true }).click();
  const moved = canvas.locator(
    '[data-puck-component="overview"] [data-puck-component="panel-stockOverview"]',
  );
  await expect(moved).toHaveCount(1);
  await page.getByRole("button", { name: "undo", exact: true }).click();
  await expect(moved).toHaveCount(0);
  await expect(
    canvas.locator(
      '[data-puck-component="positions"] [data-puck-component="panel-stockOverview"]',
    ),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("region", {
    name: "Layout preview",
    exact: true,
  });
  await expect(
    preview.getByRole("tab", { name: "General", exact: true }),
  ).toBeVisible();
  await preview
    .getByRole("tab", { name: "Identification", exact: true })
    .click();
  await expect(preview.getByText("EAN / GTIN", { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Show editor", exact: true }).click();

  await page
    .getByRole("button", { name: "Validate layout", exact: true })
    .click();
  await expect(
    page.getByText("The layout is ready to publish.", { exact: true }),
  ).toBeVisible();
  const savedDraft = page.waitForResponse(
    (response) =>
      response.url().endsWith(fixture.studio + "/draft") &&
      response.request().method() === "PUT",
  );
  await page
    .getByLabel("Layout name", { exact: true })
    .fill("Studio full article acceptance");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  expect((await savedDraft).status()).toBe(200);
  const published = page.waitForResponse(
    (response) =>
      response.url().endsWith(fixture.studio + "/publish") &&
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
    (await json<{ source: string }>(page, "GET", fixture.studio + "/active"))
      .source,
  ).toBe("published");
  await page.getByRole("link", { name: "Exit editor", exact: true }).click();

  const rail = page.getByRole("navigation", {
    name: "Layout sections",
    exact: true,
  });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    fixture.name,
  );
  const startingReads = inventoryReads.get(fixture.articleApi) ?? 0;
  const startingWrites = writes.length;
  await form
    .getByLabel("Name", { exact: true })
    .fill("Studio article changed from two sections");
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const germanRail = page.getByRole("navigation", { name: "Layoutbereiche", exact: true });
  await expect(germanRail.getByRole("button", { name: "Stammdaten", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(germanRail.getByText("Lager und Logistik", { exact: true })).toBeVisible();
  await expect(form.getByRole("tab", { name: "Allgemein", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(form.getByLabel("Bezeichnung", { exact: true })).toHaveValue("Studio article changed from two sections");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(rail).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Article sections", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Open standard sections|Return to article layout)$/ })).toHaveCount(0);
  const tabStart = performance.now();
  await form
    .getByRole("tab", { name: "Origin and customs", exact: true })
    .click();
  const customsCode = form.getByLabel("Customs classification code", {
    exact: true,
  });
  const customsSystem = form.getByLabel("Customs classification system", {
    exact: true,
  });
  await expect(customsSystem).toBeVisible();
  const tabMs = Math.round(performance.now() - tabStart);
  await customsSystem.fill("HS");
  await screenshot(page, "article-stammdaten");
  await rail.getByText("Stock and logistics", { exact: true }).click();
  const stockStart = performance.now();
  await rail
    .getByRole("button", { name: /^(Stock positions|Stock and movements)$/ })
    .click();
  await expect(
    form.getByRole("heading", {
      name: "Stock overview across all locations",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    form.getByText("Studio sample warehouse", { exact: true }).first(),
  ).toBeVisible();
  const stockMs = Math.round(performance.now() - stockStart);
  await screenshot(page, "article-stock-overview");
  await rail.getByRole("button", { name: "Variants", exact: true }).click();
  await expect(
    form.getByRole("link", {
      name: "Studio sample camera finishes",
      exact: true,
    }),
  ).toBeVisible();
  await screenshot(page, "article-variants");
  await rail.getByText("Media and documents", { exact: true }).click();
  await rail
    .getByRole("button", { name: "Images and media", exact: true })
    .click();
  await expect(
    form.getByText(fixture.filename, { exact: true }).first(),
  ).toBeVisible();
  const image = form
    .locator('img[src*="/media/"][src*="view=thumbnail"]')
    .first();
  await expect(image).toBeVisible();
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      image.evaluate((node) => {
        const thumbnail = node as HTMLImageElement;
        return thumbnail.complete && thumbnail.naturalWidth > 0;
      }),
    )
    .toBe(true);
  await screenshot(page, "article-media");
  const mediaPaths = [
    fixture.articleApi + "/media",
    fixture.articleApi + "/effective-media",
  ];
  const mediaReads = mediaPaths.map((path) => inventoryReads.get(path) ?? 0);
  await rail
    .getByRole("button", { name: "Documents and datasheets", exact: true })
    .click();
  await expect(
    form.getByText(/^No (own )?documents attached\.$/),
  ).toBeVisible();
  expect(mediaPaths.map((path) => inventoryReads.get(path) ?? 0)).toEqual(
    mediaReads,
  );
  expect(writes.length - startingWrites).toBe(0);
  expect((inventoryReads.get(fixture.articleApi) ?? 0) - startingReads).toBe(0);

  const save = page.getByRole("button", { name: "Save changes", exact: true });
  await save.click();
  await expect(customsCode).toBeFocused();
  await expect(customsSystem).toHaveValue("HS");
  await customsCode.fill("84733080");
  await form.getByRole("tab", { name: "General", exact: true }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Studio article changed from two sections",
  );
  const persisted = page.waitForResponse(
    (response) =>
      response.url().endsWith(fixture.articleApi) &&
      response.request().method() === "PATCH",
  );
  await save.click();
  expect((await persisted).status()).toBe(200);
  expect(await json(page, "GET", fixture.articleApi)).toMatchObject({
    name: "Studio article changed from two sections",
    master: { customsCode: "84733080", customsSystem: "HS" },
  });
  const layoutSwitchWrites = writes.filter(
    (path) => path !== `PATCH ${fixture.articleApi}`,
  );
  expect(layoutSwitchWrites).toEqual([]);
  const tabSamplesMs: number[] = [];
  const sectionSamplesMs: number[] = [];
  const beforeBenchReads = inventoryReads.get(fixture.articleApi) ?? 0;
  const beforeBenchWrites = writes.length;
  for (let cycle = 0; cycle < 5; cycle++) {
    const selectTab = performance.now();
    await form
      .getByRole("tab", { name: "Origin and customs", exact: true })
      .click();
    await expect(customsCode).toHaveValue("84733080");
    tabSamplesMs.push(Math.round(performance.now() - selectTab));
    await rail.getByRole("button", { name: "Overview", exact: true }).click();
    await expect(
      form.locator('[data-studio-node="panel-overview"]'),
    ).toBeVisible();
    const selectSection = performance.now();
    await rail
      .getByRole("button", { name: "Master data", exact: true })
      .click();
    await form.getByRole("tab", { name: "General", exact: true }).click();
    await expect(form.getByLabel("Name", { exact: true })).toBeVisible();
    sectionSamplesMs.push(Math.round(performance.now() - selectSection));
  }
  expect((inventoryReads.get(fixture.articleApi) ?? 0) - beforeBenchReads).toBe(
    0,
  );
  expect(writes.length - beforeBenchWrites).toBe(0);
  await screenshot(page, "article-full-published");

  for (const [label, width, height] of [
    ["tablet", 800, 1000],
    ["mobile", 390, 844],
    ["small-mobile", 320, 740],
    ["wide-desktop", 2560, 1440],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(form.getByLabel("Name", { exact: true })).toBeVisible();
    if (width <= 760)
      await expect(
        rail.getByRole("combobox", { name: "Layout sections", exact: true }),
      ).toBeVisible();
    const contentWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(contentWidth).toBeLessThanOrEqual(width + 2);
    await screenshot(page, "article-full-" + label);
  }
  expect(puckHosts).toEqual([]);
  await writeFile(
    resolve(evidence, "browser-performance.json"),
    JSON.stringify(
      {
        productionBuild: process.env.E2E_STUDIO_PRODUCTION === "1",
        readyMs,
        tabMs,
        stockMs,
        tabSamplesMs,
        sectionSamplesMs,
        inventoryBrowserReads: Object.fromEntries(
          [...inventoryReads.entries()].map(([path, count]) => [
            path
              .replace(new RegExp(`^${fixture.inventory}`), "")
              .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, ":id"),
            count,
          ]),
        ),
        sectionSwitchArticleWrites: 0,
        mediaReuseReadDelta: [0, 0],
      },
      null,
      2,
    ),
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await rail.getByRole("button", { name: "Variants", exact: true }).click();
  const inheritance = form.getByRole("region", {
    name: "Master data inheritance",
  });
  const inheritedManufacturer = inheritance.getByLabel("Manufacturer", {
    exact: true,
  });
  await inheritedManufacturer.selectOption("empty");
  await rail.getByRole("button", { name: "Overview", exact: true }).click();
  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  const leaveDialog = page.getByRole("dialog", {
    name: "Unsaved changes",
    exact: true,
  });
  await expect(leaveDialog).toContainText(
    "Save the inheritance settings in the Variants section",
  );
  await expect(
    leaveDialog.getByRole("button", { name: "Save and continue" }),
  ).toBeDisabled();
  await leaveDialog
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await rail.getByRole("button", { name: "Variants", exact: true }).click();
  await expect(inheritedManufacturer).toHaveValue("empty");
  expect(writes.length - beforeBenchWrites).toBe(0);
});

test("measures populated full-article panels with an expanded synthetic catalog", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_STUDIO_LOAD_PROFILE !== "1" ||
      process.env.E2E_STUDIO !== "full",
  );
  test.setTimeout(180_000);
  const size = { variants: 24, attributes: 20, images: 12 };
  await page.setViewportSize({ width: 1536, height: 1100 });
  const fixture = await populatedArticle(page, size);
  const started = performance.now();
  await page.goto(fixture.articlePath);
  const form = page.locator("[data-studio-layout]");
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    fixture.name,
  );
  const readyMs = Math.round(performance.now() - started);
  const rail = page.getByRole("navigation", {
    name: "Layout sections",
    exact: true,
  });
  async function measure(
    name: string,
    assertion: () => Promise<void>,
    group?: string,
  ) {
    if (group) await rail.locator("summary", { hasText: group }).click();
    const start = performance.now();
    await rail.getByRole("button", { name, exact: true }).click();
    await assertion();
    return Math.round(performance.now() - start);
  }
  const variantsMs = await measure("Variants", async () => {
    await expect(
      form.getByRole("region", { name: "Master data inheritance" }),
    ).toBeVisible();
  });
  const attributesMs = await measure(
    "Attributes",
    async () => {
      await expect(
        form.getByLabel(`Synthetic attribute ${size.attributes}`, {
          exact: true,
        }),
      ).toHaveValue(`Synthetic value ${size.attributes}`);
    },
    "Classification",
  );
  const galleryMs = await measure(
    "Images and media",
    async () => {
      await expect(
        form.locator('[data-studio-node="panel-media"] img'),
      ).toHaveCount(size.images);
    },
    "Media and documents",
  );
  const stockMs = await measure(
    "Stock positions",
    async () => {
      await expect(
        form.getByText("Studio sample warehouse", { exact: true }).first(),
      ).toBeVisible();
    },
    "Stock and logistics",
  );
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(evidence, "browser-load-profile.json"),
    JSON.stringify(
      {
        productionBuild: process.env.E2E_STUDIO_PRODUCTION === "1",
        size,
        readyMs,
        variantsMs,
        attributesMs,
        galleryMs,
        stockMs,
      },
      null,
      2,
    ),
  );
});
