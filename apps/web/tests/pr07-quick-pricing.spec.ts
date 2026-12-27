import { openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { quickArticleStandardLayout, quickArticleStudioViewKey } from "../../../packages/studio/src/inventory-quick";
import type {
  ArticleSourcingPage,
  SourcePrice,
} from "../../../packages/schemas/src/purchasing";
import type {
  SalesPriceListRevision,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const roleSeed = resolve(".runtime/business-sidebar-browser.json");
test.skip(
  process.env.E2E_PR07_QUICK !== "1" || !existsSync(SEED),
  "requires the isolated PR07 owner fixture and article Quick Studio",
);

type Article = { id: string; sku: string; name: string };
const today = () => new Date().toISOString().slice(0, 10);
const quickDetails = (page: Page) =>
  page.getByRole("region", { name: "Article quick details", exact: true });
const articleRow = (page: Page, article: Article) =>
  page.getByRole("button", {
    name: article.sku + " · " + article.name,
    exact: true,
  });
const pricesTab = (page: Page) =>
  quickDetails(page).getByRole("tab", { name: "Prices", exact: true });
const standardPriceForm = (page: Page) =>
  quickDetails(page).getByRole("form", {
    name: "Standard selling price",
    exact: true,
  });
const standardNet = (page: Page) =>
  standardPriceForm(page).getByLabel("Standard selling price (net)", {
    exact: true,
  });

async function setup(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const root = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  const key = `PR07-QUICK-${randomUUID().slice(0, 7)}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const write = <T>(path: string, value: object) =>
    mutate(page, api + path, value).then(body<T>);
  async function createArticle(suffix: string) {
    const sku = key + "-" + suffix;
    const name = `Synthetic quick pricing ${key} ${suffix}`;
    const { id } = await write<{ id: string }>("/inventory/articles", {
      sku,
      name,
      baseUnitCode: "piece",
      activate: true,
    });
    return { id, sku, name };
  }
  async function defaultSalesList() {
    const validFrom = today();
    const { items } = await body<{ items: SalesPriceListRevision[] }>(
      await page.request.get(
        `${api}/sales/pricing/lists?currency=EUR&pageSize=50&on=${validFrom}`,
      ),
    );
    const current = items.find(({ standard }) => standard);
    if (current) return current.listId;
    const listId = randomUUID();
    await write("/sales/pricing/lists/publish", {
      listId,
      requestId: randomUUID(),
      expectedVersion: null,
      code: key.toUpperCase(),
      name: `Synthetic sales list ${key}`,
      currency: "EUR",
      standard: true,
      validFrom,
      validUntil: null,
      archived: false,
    });
    return listId;
  }
  return { root, api, key, write, createArticle, defaultSalesList };
}

async function simulateBackground(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    if (hidden) Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    else Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

async function selectArticle(
  page: Page,
  root: string,
  search: string,
  article: Article,
) {
  await page.goto(root + "/inventory?erpView=articles");
  const field = page.getByLabel("Search articles", { exact: true });
  const result = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith("/inventory/articles") && url.searchParams.get("q") === search;
  });
  await field.fill(search);
  await field.press("Enter");
  expect((await result).status()).toBe(200);
  await articleRow(page, article).click();
  await expect(quickDetails(page)).toBeVisible();
}

test("creates and revises Sales and Purchasing prices in article Quick edit", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { root, api, key, write, createArticle, defaultSalesList } =
    await setup(page);
  const article = await createArticle("A");
  const other = await createArticle("B");
  const listId = await defaultSalesList();
  await write("/sales/pricing/rules/publish", {
    ruleId: randomUUID(),
    requestId: randomUUID(),
    expectedVersion: null,
    scope: "list",
    articleId: other.id,
    currency: "EUR",
    unitCode: "piece",
    listId,
    customerId: null,
    groupId: null,
    priority: 0,
    validFrom: today(),
    validUntil: null,
    archived: false,
    value: {
      kind: "price",
      net: "75",
      campaign: true,
      combinable: false,
      convert: false,
    },
  });
  const supplierName = `Synthetic quick supplier ${key}`;
  const supplier = await write<{ id: string }>("/purchasing/suppliers", {
    partnerName: supplierName,
  });
  const supplierSku = `SOURCE-${key}`;
  const purchasePath = `${api}/purchasing`;
  const salesPath = `${api}/sales/pricing`;
  const rules = () =>
    page.request
      .get(
        `${salesPath}/rules?articleId=${article.id}&currency=EUR&unitCode=piece`,
      )
      .then(body<{ items: SalesPriceRuleRevision[] }>);

  const priceReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === "GET" &&
      (path === `${salesPath}/rules` ||
        path.endsWith("/overview") ||
        path === `${purchasePath}/articles/${article.id}/sources`)
    )
      priceReads.push(path);
  });
  await selectArticle(page, root, key, article);
  if (process.env.E2E_STUDIO === "off") {
    await expect(
      quickDetails(page).getByRole("tablist", {
        name: "Article sections",
        exact: true,
      }),
    ).toBeVisible();
  }
  await expect(pricesTab(page)).toBeVisible();
  expect(priceReads).toEqual([]);
  await pricesTab(page).press("Enter");
  const quick = quickDetails(page);
  const form = standardPriceForm(page);
  const net = standardNet(page);
  await expect(net).toBeEditable();
  await expect(net).toHaveValue("");
  await expect(form.getByLabel("Standard selling price (gross)")).toBeVisible();

  await net.fill("101.25");
  await simulateBackground(page, true);
  await expect(form).toBeHidden();
  await simulateBackground(page, false);
  await expect(net).toHaveValue("101.25");
  await articleRow(page, other).click();
  const transition = page.getByRole("dialog", {
    name: "Unsaved changes",
    exact: true,
  });
  await expect(
    transition.getByRole("button", { name: "Save and continue", exact: true }),
  ).toBeDisabled();
  await transition
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(net).toHaveValue("101.25");
  expect((await rules()).items).toHaveLength(0);
  const publishSale = async () => {
    await form
      .getByRole("button", { name: "Review change", exact: true })
      .click();
    await form
      .getByRole("button", { name: "Publish price revision", exact: true })
      .click();
    await expect(
      form.getByRole("button", { name: "Review change", exact: true }),
    ).toHaveCount(0);
  };
  await publishSale();
  const { items: initialRules } = await rules();
  expect(initialRules).toHaveLength(1);
  expect(initialRules[0]).toMatchObject({
    listId,
    version: 1,
    value: { kind: "price", net: "101.250000" },
  });

  await net.fill("118.50");
  await publishSale();
  expect((await rules()).items).toEqual([
    expect.objectContaining({
      ruleId: initialRules[0]?.ruleId,
      version: 2,
      value: expect.objectContaining({ net: "118.500000" }),
    }),
  ]);

  await quick
    .getByRole("button", { name: "Add supplier", exact: true })
    .click();
  const register = page.getByRole("dialog", {
    name: "Add supplier",
    exact: true,
  });
  await register.getByLabel("Name", { exact: true }).fill(supplierName);
  await register
    .getByRole("button", { name: "Select supplier", exact: true })
    .click();
  const addSource = page.getByRole("dialog", {
    name: "Add supplier source",
    exact: true,
  });
  await addSource
    .getByLabel("Supplier item number", { exact: true })
    .fill(supplierSku);
  await expect(
    addSource.getByRole("combobox", { name: "Purchasing unit", exact: true }),
  ).toHaveValue("piece");
  await addSource
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await addSource.getByLabel("Net price", { exact: true }).fill("24.250001");
  await addSource
    .getByLabel("Reason for change", { exact: true })
    .fill("First synthetic purchase quote");
  await addSource
    .getByRole("button", {
      name: "Save assignment and purchase price",
      exact: true,
    })
    .click();
  await expect(addSource).toBeHidden();
  await expect(quick.getByText(/24\.25 EUR \/ piece/)).toBeVisible();

  const editor = quick.getByRole("region", {
    name: "Purchase price editor",
    exact: true,
  });
  const purchaseNet = editor.getByLabel("Net price", { exact: true });
  const reason = editor.getByLabel("Reason for change", { exact: true });
  const publishPurchase = editor.getByRole("button", {
    name: "Publish purchase price",
    exact: true,
  });
  await expect(
    quick.getByRole("link", { name: supplierName, exact: true }),
  ).toBeVisible();
  const sources = await page.request
    .get(`${purchasePath}/articles/${article.id}/sources`)
    .then(body<ArticleSourcingPage>);
  expect(sources.items).toHaveLength(1);
  expect(sources.items[0]).toMatchObject({
    supplierId: supplier.id,
    supplierSku,
    version: 2,
  });
  const source = sources.items[0]!;
  const pricePath = `/purchasing/suppliers/${supplier.id}/sources/${source.id}/prices`;

  await quick
    .getByRole("button", { name: "Edit purchase prices", exact: true })
    .click();
  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await purchaseNet.fill("27.15");
  await reason.fill("Updated synthetic purchase quote");
  await simulateBackground(page, true);
  await expect(editor).toBeHidden();
  await simulateBackground(page, false);
  await expect(purchaseNet).toHaveValue("27.15");
  await expect(reason).toHaveValue("Updated synthetic purchase quote");
  const concurrent = await write<SourcePrice>(pricePath, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    validFrom: today(),
    net: "26",
    conditions: {
      minOrderQuantity: "10",
      tiers: [{ minQuantity: "30", net: "22" }],
    },
    requestId: randomUUID(),
    reason: "Synthetic approved purchase tiers",
  });
  await publishPurchase.click();
  await expect(
    editor.getByText(/The saved price revision has changed/),
  ).toBeVisible();
  await expect(purchaseNet).toHaveValue("27.15");
  await expect(publishPurchase).toBeDisabled();
  await editor
    .getByRole("button", { name: "Review current prices", exact: true })
    .click();
  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(purchaseNet).toHaveValue("26.00");
  await purchaseNet.fill("27.15");
  await reason.fill("Updated synthetic quote with retained tiers");
  await publishPurchase.click();
  await expect(
    editor.getByText("27.15 EUR / piece", { exact: true }),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Close editor", exact: true })
    .click();

  const history = await page.request
    .get(`${api}${pricePath}?asOf=${today()}`)
    .then(body<{ items: SourcePrice[] }>);
  expect(history.items.map(({ sourceVersion }) => sourceVersion)).toEqual([
    4, 3, 2,
  ]);
  expect(history.items[0]).toMatchObject({
    net: "27.150000",
    conditions: concurrent.conditions,
  });
  expect(new URL(page.url()).pathname).toBe(root + "/inventory");

  const capture = async (label: string) => {
    const path = testInfo.outputPath(label + ".png");
    await page.screenshot({ path, animations: "disabled" });
    await testInfo.attach(label, { path, contentType: "image/png" });
  };
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.emulateMedia({ colorScheme: width >= 761 ? "light" : "dark" });
    await net.scrollIntoViewIfNeeded();
    await expect(net).toBeInViewport();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    await capture(`pr07-quick-prices-${width}`);
    if (width === 390 || width === 320) {
      await quick
        .getByRole("button", { name: "Edit purchase prices", exact: true })
        .click();
      await editor.getByRole("button", { name: "Edit", exact: true }).click();
      await publishPurchase.scrollIntoViewIfNeeded();
      await expect(publishPurchase).toBeInViewport();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        )
        .toBe(true);
      await capture(`pr07-quick-purchase-editor-${width}`);
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await editor
        .getByRole("button", { name: "Close editor", exact: true })
        .click();
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await articleRow(page, other).click();
  await pricesTab(page).press("Enter");
  await expect(quick.getByText("75.00 EUR", { exact: true })).toBeVisible();
  await expect(standardNet(page)).not.toBeEditable();
  await expect(page.getByLabel("Search articles", { exact: true })).toHaveValue(key);
  const listUrl = new URL(page.url());
  await quick.getByRole("link", { name: "Open price lists and tiers", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/articles/${other.id}\\?articleSection=pricing-sales`));
  const back = page.getByRole("link", { name: "Back to article list", exact: true });
  await expect(back).toHaveAttribute("href", listUrl.pathname + listUrl.search);
  await back.click();
  await expect(page.getByLabel("Search articles", { exact: true })).toHaveValue(key);
  await expect(articleRow(page, other)).toBeVisible();
});

test("respects independent Sales review, Sales approval and Purchasing module access in Quick edit", async ({
  page,
  browser,
}) => {
  test.skip(
    !existsSync(roleSeed),
    "requires the synthetic project member fixture",
  );
  test.setTimeout(120_000);
  const { root, api, key, write, createArticle, defaultSalesList } =
    await setup(page);
  const article = await createArticle("ROLES");
  await defaultSalesList();
  const supplierName = `Synthetic role supplier ${key}`;
  const supplier = await write<{ id: string }>("/purchasing/suppliers", {
    partnerName: supplierName,
  });
  const supplierSources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await write<{ id: string; version: number }>(supplierSources, {
    articleId: article.id,
    supplierSku: key,
  });
  await write(`${supplierSources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    validFrom: today(),
    net: "42",
  });
  const { viewer } = JSON.parse(readFileSync(roleSeed, "utf8")) as {
    viewer: { userId: string; email: string; password: string };
  };
  const membership = api + "/members/" + viewer.userId;
  const roles = (
    sales: "editor" | "none" | null,
    purchasing: "viewer" | "editor" | "none" | null,
  ) =>
    mutate(
      page,
      membership,
      {
        role: "viewer",
        moduleRoles: {
          inventory: sales || purchasing ? "editor" : null,
          sales,
          purchasing,
        },
      },
      "PUT",
    ).then(body);
  const limited = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    await roles("editor", "viewer");
    const editor = await limited.newPage();
    await signIn(editor, viewer);
    const reads: string[] = [];
    editor.on("request", (request) => {
      if (request.method() === "GET")
        reads.push(new URL(request.url()).pathname);
    });
    await selectArticle(editor, root, key, article);
    await pricesTab(editor).press("Enter");
    await standardNet(editor).fill("90");
    await standardPriceForm(editor)
      .getByRole("button", { name: "Review change", exact: true })
      .click();
    await expect(
      standardPriceForm(editor).getByText(
        /Publishing requires additional permission/,
      ),
    ).toBeVisible();
    await expect(
      standardPriceForm(editor).getByRole("button", {
        name: "Publish price revision",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      quickDetails(editor).getByRole("button", {
        name: "Add supplier",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      quickDetails(editor).getByRole("link", {
        name: supplierName,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      quickDetails(editor).getByRole("button", {
        name: /(?:Edit|View) purchase prices/,
      }),
    ).toHaveCount(0);
    expect(
      reads.filter(
        (path) =>
          path.startsWith(`${api}/purchasing/`) &&
          /\/(?:cost-basis|price-options|prices)(?:\/|$)/.test(path),
      ),
    ).toEqual([]);

    await roles("none", "editor");
    reads.length = 0;
    await selectArticle(editor, root, key, article);
    await pricesTab(editor).press("Enter");
    await expect(
      quickDetails(editor).getByRole("button", {
        name: "Add supplier",
        exact: true,
      }),
    ).toBeVisible();
    await expect(standardNet(editor)).toHaveCount(0);
    expect(
      reads.filter(
        (path) =>
          path.startsWith(`${api}/sales/pricing/`) &&
          !path.endsWith("/capabilities"),
      ),
    ).toEqual([]);

    await roles("none", "none");
    await selectArticle(editor, root, key, article);
    await expect(pricesTab(editor)).toHaveCount(0);
  } finally {
    await limited.close();
    await roles(null, null);
  }
});

test("uses a customized Quick price tab and recovers omitted purchase controls", async ({ page }) => {
  test.skip(process.env.E2E_STUDIO === "off");
  const { root, api, key, write, createArticle, defaultSalesList } = await setup(page);
  const { userId } = JSON.parse(readFileSync(SEED, "utf8")) as { userId: string };
  const article = await createArticle("CUSTOM");
  await defaultSalesList();
  const configuration = quickArticleStandardLayout("en");
  const tabs = configuration.nodes[0];
  if (tabs?.kind !== "tabs") throw new Error("Missing delivered Quick tabs");
  const price = tabs.children.find(({ id }) => id === "prices");
  if (price?.kind !== "tab") throw new Error("Missing delivered price tab");
  const content = price.children[0];
  if (content?.kind !== "tabContent") throw new Error("Missing price tab content");
  price.title = "Local Quick rates";
  price.titleSource = "custom";
  content.children = content.children.filter(({ id }) => id !== "panel-supplierSources");

  const profile = await write<{ id: string; revision: number }>("/studio/profiles", {
    document: {
      schemaVersion: 1,
      name: `Synthetic custom Quick prices ${key}`,
      priority: 100,
      assignments: { userIds: [userId], roles: [] },
      views: [{ kind: "form", viewKey: quickArticleStudioViewKey, source: "configuration", configuration }],
    },
  });
  const published = await write<{ revision: number }>(`/studio/profiles/${profile.id}/publish`, {
    expectedRevision: profile.revision,
  });
  try {
    await selectArticle(page, root, key, article);
    const quick = quickDetails(page);
    const custom = quick.getByRole("tab", { name: "Local Quick rates", exact: true });
    await custom.click();
    await expect(standardNet(page)).toBeEditable();
    await expect(quick.getByRole("button", { name: "Add supplier", exact: true })).toHaveCount(0);
    await openArticleQuickLayoutOptions(quick);
    const standardPrices = quick.getByRole("button", { name: "Open standard prices", exact: true });
    await expect(standardPrices).toBeEnabled();
    await standardPrices.click();
    await expect(quick.getByRole("tablist", { name: "Article sections", exact: true })).toBeVisible();
    await expect(standardNet(page)).toBeEditable();
    await expect(quick.getByRole("button", { name: "Add supplier", exact: true })).toBeVisible();
    await quick.getByRole("button", { name: "Return to quick edit layout", exact: true }).click();
    await expect(custom).toBeVisible();
    await expect(quick.getByRole("button", { name: "Add supplier", exact: true })).toBeHidden();
    const effective = await page.request.get(`${api}/studio/views/${quickArticleStudioViewKey}/active`).then(body<{ layout: typeof configuration }>);
    expect(effective.layout).toMatchObject(configuration);
  } finally {
    await write(`/studio/profiles/${profile.id}/archive`, { expectedRevision: published.revision });
  }
});
