import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ArticleSourcingPage,
  SourcePrice,
} from "../../../packages/schemas/src/purchasing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR04_PRICING !== "1" || !existsSync(SEED),
  "requires the isolated PR04 browser owner fixture",
);

test("links suppliers from the article and publishes versioned purchase prices", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const suffix = randomUUID().slice(0, 8);
  const newSupplier = `Synthetic direct supplier ${suffix}`;
  const existingSupplier = `Synthetic existing supplier ${suffix}`;
  const asOf = new Date().toISOString().slice(0, 10);

  await signIn(page);
  const article = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/articles`, {
      sku: `PURCHASE-${suffix}`,
      name: `Synthetic purchase price article ${suffix}`,
      baseUnitCode: "piece",
      activate: true,
    }),
  );
  const existing = await body<{ id: string }>(
    await mutate(page, `${purchasing}/suppliers`, {
      partnerName: existingSupplier,
    }),
  );
  const listSources = () =>
    page.request
      .get(`${purchasing}/articles/${article.id}/sources`)
      .then(body<ArticleSourcingPage>);

  let sourceAttempts = 0;
  let supplierRegistrations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith(`${purchasing}/suppliers`)
    )
      supplierRegistrations += 1;
  });
  await page.route(
    /\/purchasing\/suppliers\/[^/]+\/sources$/,
    async (route) => {
      if (route.request().method() === "POST" && ++sourceAttempts === 1) {
        await route.fulfill({
          status: 503,
          json: { error: { code: "UNAVAILABLE" } },
        });
      } else await route.continue();
    },
  );

  const fullPath = `/p/${projectId}/inventory/articles/${article.id}?articleSection=pricing-purchase`;
  await page.goto(fullPath);
  const panel = page.getByTestId("article-pricing").filter({ visible: true });
  const register = page.getByRole("dialog", { name: "Add supplier" });
  const createSource = page.getByRole("dialog", {
    name: "Add supplier source",
  });
  const editor = panel.getByRole("region", { name: "Purchase price editor" });
  const openSupplier = async (name: string) => {
    await panel
      .getByRole("button", { name: "Add supplier", exact: true })
      .click();
    await register.getByLabel("Name", { exact: true }).fill(name);
  };
  const linkSource = async (sku: string) => {
    await createSource.getByLabel("Supplier item number").fill(sku);
    await createSource
      .getByRole("button", { name: "Add supplier source", exact: true })
      .click();
  };
  const net = editor.getByLabel("Net price", { exact: true });
  const reason = editor.getByLabel("Reason for change", { exact: true });
  const publish = editor.getByRole("button", {
    name: "Publish purchase price",
    exact: true,
  });

  await openSupplier(newSupplier);
  await register.getByText("No matching business partners found.").waitFor();
  await register
    .getByRole("button", { name: "Create supplier", exact: true })
    .click();
  await expect(
    createSource.getByText(newSupplier, { exact: true }),
  ).toBeVisible();
  await createSource
    .getByLabel("Enter purchase price", { exact: true })
    .uncheck();
  await linkSource(`P1-${suffix}`);
  await expect(
    createSource.getByText("The request could not be completed."),
  ).toBeVisible();
  await expect(createSource.getByLabel("Supplier item number")).toHaveValue(
    `P1-${suffix}`,
  );
  await createSource
    .getByRole("button", { name: "Add supplier source", exact: true })
    .click();
  await expect(createSource).toBeHidden();
  await panel
    .getByRole("button", { name: "Edit purchase prices", exact: true })
    .click();
  await expect(editor).toBeVisible();
  expect(supplierRegistrations).toBe(1);
  expect(sourceAttempts).toBe(2);

  const linked = (await listSources()).items.find(
    ({ supplierName }) => supplierName === newSupplier,
  )!;
  expect(linked).toMatchObject({ version: 1, supplierSku: `P1-${suffix}` });
  const pricePath = `${purchasing}/suppliers/${linked.supplierId}/sources/${linked.id}/prices`;
  const isPublication = (url: URL) => url.pathname === pricePath && !url.search;
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  await page.route(isPublication, async (route) => {
    requests.push(
      (route.request().postDataJSON() as { requestId: string }).requestId,
    );
    if (requests.length === 1) {
      const committed = await route.fetch();
      await release.promise;
      expect(committed.status(), await committed.text()).toBe(200);
      await route.fulfill({
        status: 503,
        json: { error: { code: "UNAVAILABLE" } },
      });
    } else await route.continue();
  });

  await editor
    .getByRole("button", { name: "Enter purchase price", exact: true })
    .click();
  await expect(
    editor.getByRole("combobox", { name: "Purchasing unit", exact: true }),
  ).toHaveValue("piece");
  await editor
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await net.fill("15,250001");
  await reason.fill("Initial article purchase quote");
  await publish.click();
  try {
    await expect(publish).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(editor).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(
    editor.getByText("The request could not be completed."),
  ).toBeVisible();
  const precision = editor.getByRole("button", {
    name: "More decimal places",
    exact: true,
  });
  await net.focus();
  await expect(net).toHaveValue("15.25");
  await precision.click();
  await expect(net).toHaveValue("15.250001");
  await publish.click();
  await expect(editor.getByText("Purchase price published.")).toBeVisible();
  await editor.getByText("Exact price", { exact: true }).click();
  await expect(
    editor.getByText("15.250001 EUR / piece", { exact: true }),
  ).toBeVisible();
  await page.unroute(isPublication);
  expect(requests).toEqual([expect.any(String), requests[0]]);

  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await net.fill("18.250001");
  await reason.fill("Stale purchase quote");
  const concurrent = await body<SourcePrice>(
    await mutate(page, pricePath, {
      version: linked.version + 1,
      unitCode: "piece",
      currency: "EUR",
      validFrom: asOf,
      net: "16",
      conditions: {
        minOrderQuantity: "10",
        tiers: [{ minQuantity: "30", net: "14" }],
      },
      requestId: randomUUID(),
      reason: "Commercial agreement with volume tiers",
    }),
  );

  await publish.click();
  await expect(
    editor.getByText("The saved price revision has changed.", { exact: false }),
  ).toBeVisible();
  await expect(net).toHaveValue("18.25");
  await precision.click();
  await expect(net).toHaveValue("18.250001");
  await expect(publish).toBeDisabled();
  await editor
    .getByRole("button", { name: "Review current prices", exact: true })
    .click();
  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(net).toHaveValue("16.00");
  await expect(
    editor.getByRole("combobox", { name: "Currency", exact: true }),
  ).toBeDisabled();
  await net.fill("18.250001");
  await reason.fill("Agreed purchase amount and retained tiers");
  await publish.click();
  await editor.getByText("Exact price", { exact: true }).click();
  await expect(
    editor.getByText("18.250001 EUR / piece", { exact: true }),
  ).toBeVisible();
  const prices = await body<{ items: SourcePrice[] }>(
    await page.request.get(`${pricePath}?asOf=${asOf}`),
  );
  expect(prices.items.map(({ sourceVersion }) => sourceVersion)).toEqual([
    4, 3, 2,
  ]);
  expect(prices.items[0]?.conditions).toEqual(concurrent.conditions);
  await editor
    .getByRole("button", { name: "Close editor", exact: true })
    .click();
  await expect(editor).toBeHidden();

  await openSupplier(existingSupplier);
  await register
    .getByRole("button", { name: "Select supplier", exact: true })
    .click();
  await expect(
    createSource.getByText(existingSupplier, { exact: true }),
  ).toBeVisible();
  await createSource.getByLabel("Supplier item number").fill(`P2-${suffix}`);
  await createSource
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await createSource.getByLabel("Net price", { exact: true }).fill("14.75");
  await createSource
    .getByLabel("Minimum order quantity", { exact: true })
    .fill("3");
  await createSource
    .getByLabel("Set as preferred source", { exact: true })
    .check();
  await createSource
    .getByLabel("Reason for change", { exact: true })
    .fill("First agreed terms");
  await createSource
    .getByRole("button", {
      name: "Save assignment and purchase price",
      exact: true,
    })
    .click();
  await expect(createSource).toBeHidden();
  await expect(
    panel.getByText(/14\.75 EUR \/ piece.*Minimum order quantity/),
  ).toBeVisible();
  await expect(
    panel.getByRole("link", { name: existingSupplier, exact: true }),
  ).toBeVisible();
  expect((await listSources()).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        supplierId: existing.id,
        supplierSku: `P2-${suffix}`,
        preferred: true,
      }),
    ]),
  );
  expect(supplierRegistrations).toBe(1);

  const sourceRow = (view: Locator, name: string) =>
    view
      .getByRole("link", { name, exact: true })
      .locator("xpath=ancestor::li[1]");
  const currentPrices = (row: Locator) =>
    row.getByRole("list", { name: "Current purchase prices" });
  async function expectSamePurchasePrices(view: Locator, preferred: string) {
    const existingRow = sourceRow(view, existingSupplier);
    const newRow = sourceRow(view, newSupplier);
    await expect(currentPrices(existingRow)).toContainText("14.75 EUR / piece");
    await expect(currentPrices(newRow)).toContainText("18.25 EUR / piece");
    await expect(
      sourceRow(view, preferred).getByText("Preferred", { exact: true }),
    ).toBeVisible();
    await expect(view.getByText("Preferred", { exact: true })).toHaveCount(1);
  }

  await expectSamePurchasePrices(panel, existingSupplier);
  await page.goto(`/p/${projectId}/inventory?erpView=articles`);
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill(`PURCHASE-${suffix}`);
  await search.press("Enter");
  await page
    .getByRole("button", {
      name: `PURCHASE-${suffix} · Synthetic purchase price article ${suffix}`,
      exact: true,
    })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await quick.getByRole("tab", { name: "Prices", exact: true }).click();
  await expectSamePurchasePrices(quick, existingSupplier);

  await quick
    .getByRole("button", { name: `Prefer ${newSupplier}`, exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Set preferred source", exact: true })
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expectSamePurchasePrices(quick, newSupplier);
  const sources = await listSources();
  expect(sources.preferredSourceId).toBe(linked.id);
  expect(sources.items.filter(({ preferred }) => preferred)).toHaveLength(1);

  await page.goto(fullPath);
  await expectSamePurchasePrices(panel, newSupplier);
});
