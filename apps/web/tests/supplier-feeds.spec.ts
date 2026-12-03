import { existsSync } from "node:fs";
import type {
  SupplierFeedProfile,
  SupplierFeedRun,
} from "../../../packages/schemas/src/supplier-feed-profiles";
import { expect, test } from "./fixtures";
import { SEED } from "./settings-center-helpers";
import { prepareSupplier, reportTime } from "./supplier-stock-helpers";

test.skip(
  process.env.E2E_SUPPLIER_FEEDS !== "1" || !existsSync(SEED),
  "requires the isolated Purchasing, Inventory and file-backed feed fixture",
);

test("configures the local supplier feeds and reads back one queued retrieval after a lost response", async ({
  page,
}, testInfo) => {
  const { source, supplierPath } = await prepareSupplier(page);
  const path = `${supplierPath}/feed-profiles`;
  const stockSummary = page.getByText("Stock feed", { exact: true });
  const stock = page.locator("details").filter({ has: stockSummary });
  await expect(
    page.getByRole("heading", { name: "Automatic supplier feeds" }),
  ).toBeVisible();
  await stockSummary.click();
  await stock.getByLabel("Enable automatic schedule").check();
  await stock.getByLabel("Retrieval interval in minutes").fill("90");
  await stock
    .getByLabel("File report time (local time)")
    .fill(await reportTime(page, 0));
  await stock.getByLabel("Local UTF-8 CSV file").setInputFiles({
    name: "synthetic-stock-feed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `supplierSku,quantity,unitCode\n${source.supplierSku},13,piece\n`,
    ),
  });
  const savedStock = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith(`${path}/stock`),
  );
  await stock
    .getByRole("button", { name: "Save feed profile", exact: true })
    .click();
  const stockResponse = await savedStock;
  expect(stockResponse.status(), await stockResponse.text()).toBe(200);
  const profile: SupplierFeedProfile = await stockResponse.json();
  expect(profile).toMatchObject({
    kind: "stock",
    enabled: true,
    version: 1,
    intervalMinutes: 90,
    config: {
      columns: {
        supplierSku: "supplierSku",
        quantity: "quantity",
        unitCode: "unitCode",
      },
    },
    nextFetchAt: expect.any(String),
  });
  await expect(
    stock.getByText("Schedule enabled", { exact: true }),
  ).toBeVisible();
  await expect(
    stock.getByText("synthetic-stock-feed.csv", { exact: true }),
  ).toBeVisible();

  const runPath = `${path}/stock/run`;
  let committed: SupplierFeedRun | undefined;
  const lostResponse = page.waitForResponse(
    (response) => response.url().endsWith(runPath) && response.status() === 502,
  );
  await page.route(
    `**${runPath}`,
    async (route) => {
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(200);
      committed = await response.json();
      await route.fulfill({ status: 502 });
    },
    { times: 1 },
  );
  await stock
    .getByRole("button", { name: "Retrieve now", exact: true })
    .click();
  const previousAttempt = (await lostResponse).request().postDataJSON();
  const retry = stock.getByRole("button", {
    name: "Retry retrieval request",
    exact: true,
  });
  await expect(retry).toBeVisible();
  const replayed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(runPath),
  );
  await retry.click();
  const replayResponse = await replayed;
  expect(replayResponse.status(), await replayResponse.text()).toBe(200);
  expect(replayResponse.request().postDataJSON()).toEqual(previousAttempt);
  expect(await replayResponse.json()).toEqual(committed);
  await expect(stock.getByText("Queued", { exact: true })).toBeVisible();
  await expect(stock.getByText("Attempts 0", { exact: true })).toBeVisible();

  const priceSummary = page.getByText("Price feed", { exact: true });
  const price = page.locator("details").filter({ has: priceSummary });
  await priceSummary.click();
  await price.getByLabel("Local UTF-8 CSV file").setInputFiles({
    name: "synthetic-price-feed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `supplierSku,net,currency,unitCode,validFrom\n${source.supplierSku},23.90,EUR,piece,2026-01-03\n`,
    ),
  });
  const savedPrice = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith(`${path}/price`),
  );
  await price
    .getByRole("button", { name: "Save feed profile", exact: true })
    .click();
  const priceResponse = await savedPrice;
  expect(priceResponse.status(), await priceResponse.text()).toBe(200);
  expect(await priceResponse.json()).toMatchObject({
    kind: "price",
    enabled: false,
    nextFetchAt: null,
    config: {
      columns: {
        net: "net",
        currency: "currency",
        unitCode: "unitCode",
        validFrom: "validFrom",
      },
    },
  });
  await expect(
    price.getByText("synthetic-price-feed.csv", { exact: true }),
  ).toBeVisible();
  await expect(
    price.getByText("Schedule paused", { exact: true }),
  ).toBeVisible();
  const prices = await page.request.get(
    `${supplierPath}/sources/${source.id}/prices`,
  );
  expect(prices.status()).toBe(200);
  expect((await prices.json()).total).toBe(0);

  await page.reload();
  await page
    .getByRole("button", { name: "Supplier stock", exact: true })
    .click();
  await stockSummary.click();
  await expect(
    stock.getByText("synthetic-stock-feed.csv", { exact: true }),
  ).toBeVisible();
  await expect(stock.getByText("Queued", { exact: true })).toBeVisible();
  await expect(stock.getByLabel("Retrieval interval in minutes")).toHaveValue(
    "90",
  );
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await stock
      .getByText("Latest retrieval", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 1440 || width === 390)
      await page.screenshot({
        path: testInfo.outputPath(`supplier-feed-queued-${width}.png`),
      });
  }
});
