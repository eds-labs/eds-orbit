import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SourcePrice } from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and purchasable article fixture",
);

test("appends and reopens exact supplier price and discount tiers and order conditions", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const supplier = await create<{ id: string }>("/purchasing/suppliers", {
    partnerName: `AP02 Tier Vendor ${randomUUID().slice(0, 8)}`,
  });
  const result = await page.request.get(
    `${api}/purchasing/articles?q=AP02-SOURCE-ARTICLE`,
  );
  expect(result.ok(), await result.text()).toBe(true);
  const [article] = (await result.json()).items as {
    id: string;
    sku: string;
  }[];
  expect(article.sku).toBe("AP02-SOURCE-ARTICLE");
  const source = await create<{ id: string; version: number }>(
    `/purchasing/suppliers/${supplier.id}/sources`,
    { articleId: article.id, supplierSku: "000AP02-TIER" },
  );
  const prices = `/purchasing/suppliers/${supplier.id}/sources/${source.id}/prices`;
  const original = await create<SourcePrice>(prices, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "12",
    validFrom: "2026-01-01",
  });

  const supplierUrl = `/p/${projectId}/purchasing?supplier=${supplier.id}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${supplierUrl}&section=sources`);
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  const addTier = dialog.getByRole("button", { name: "Add tier", exact: true });
  const append = dialog.getByRole("button", {
    name: "Append price revision",
    exact: true,
  });
  await dialog.getByLabel("Net price", { exact: true }).fill("10");
  await dialog
    .getByLabel("Revision reason", { exact: true })
    .fill("Update contracted supplier tiers");
  await dialog
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await dialog
    .getByRole("combobox", { name: "Purchasing unit", exact: true })
    .selectOption("piece");
  await dialog.getByLabel("Effective from", { exact: true }).fill("2026-03-01");
  await dialog
    .getByLabel("Effective through", { exact: true })
    .fill("2026-03-31");
  await dialog.getByLabel("Minimum order quantity", { exact: true }).fill("4");
  await dialog.getByLabel("Order multiple", { exact: true }).fill("2");

  await addTier.press("Enter");
  const firstThreshold = dialog.getByLabel("From quantity 1", { exact: true });
  await expect(firstThreshold).toBeFocused();
  await firstThreshold.fill("20");
  await dialog.getByLabel("Tier net price 1", { exact: true }).fill("8,5");
  await addTier.click();
  const secondThreshold = dialog.getByLabel("From quantity 2", { exact: true });
  await expect(secondThreshold).toBeFocused();
  await secondThreshold.fill("20");
  await dialog.getByLabel("Tier net price 2", { exact: true }).fill("8.123456");
  await append.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Tier quantities must be positive and in increasing order.",
  );
  await firstThreshold.fill("10");
  await addTier.click();
  await dialog
    .getByRole("button", { name: "Remove tier 3", exact: true })
    .click();
  await expect(secondThreshold).toBeFocused();

  await dialog
    .getByRole("button", { name: "Add discount tier", exact: true })
    .click();
  const discountThreshold = dialog.getByLabel("Discount from quantity 1", {
    exact: true,
  });
  await expect(discountThreshold).toBeFocused();
  await discountThreshold.fill("4");
  const percentage = dialog.getByLabel("Discount percentage 1", {
    exact: true,
  });
  await percentage.fill("100.01");
  await append.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Discount tiers require increasing quantities above zero and a discount from 0.01 to 100 percent.",
  );
  await percentage.fill("12,5");

  const recorded = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith(prices),
  );
  await append.click();
  const saved = await recorded;
  const body = await saved.text();
  expect(saved.status(), body).toBe(200);
  const revision = JSON.parse(body) as SourcePrice;
  expect(revision).toMatchObject({
    validUntil: "2026-03-31",
    conditions: {
      minOrderQuantity: "4.000000",
      orderMultiple: "2.000000",
      tiers: [
        { minQuantity: "10.000000", net: "8.500000" },
        { minQuantity: "20.000000", net: "8.123456" },
      ],
      discountTiers: [{ minQuantity: "4.000000", basisPoints: 1250 }],
    },
  });
  expect(revision.id).not.toBe(original.id);
  await expect(
    dialog.getByText("Price revision saved.", { exact: true }),
  ).toBeVisible();

  const revisions = dialog.getByRole("list", {
    name: "Price revisions",
    exact: true,
  });
  await expect(
    revisions.getByText("12.000000 EUR / piece", { exact: true }),
  ).toBeVisible();
  await revisions.getByText("Price conditions", { exact: true }).click();
  const historyTiers = revisions.getByRole("list", {
    name: "Price tiers",
    exact: true,
  });
  await expect(
    historyTiers.getByText("8.123456 EUR / piece", { exact: true }),
  ).toBeVisible();
  const historyDiscounts = revisions.getByRole("list", {
    name: "Discount tiers",
    exact: true,
  });
  await expect(
    historyDiscounts.getByText("12.5%", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await historyTiers.scrollIntoViewIfNeeded();
    await expect(historyTiers).toBeInViewport();
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    if (width === 1440 || width === 390)
      await page.screenshot({
        path: testInfo.outputPath(`purchasing-price-tiers-${width}.png`),
      });
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  async function quote(asOf: string, quantity: string) {
    const query = new URLSearchParams({
      currency: "EUR",
      unitCode: "piece",
      asOf,
      quantity,
    });
    return page.request.get(`${api}${prices}/effective?${query}`);
  }
  const atThreshold = await quote("2026-03-31", "20");
  expect(atThreshold.status()).toBe(200);
  const tierResult = await atThreshold.json();
  expect(tierResult).toMatchObject({
    price: {
      id: revision.id,
      net: "8.123456",
      appliedTierMinimum: "20.000000",
    },
  });
  expect(tierResult.price).not.toHaveProperty("appliedDiscountBasisPoints");
  const discounted = await quote("2026-03-31", "8");
  expect(discounted.status()).toBe(200);
  expect(await discounted.json()).toMatchObject({
    price: {
      id: revision.id,
      net: "8.750000",
      appliedDiscountMinimum: "4.000000",
      appliedDiscountBasisPoints: 1250,
    },
  });
  const belowMinimum = await quote("2026-03-31", "2");
  expect(belowMinimum.status()).toBe(422);
  expect(await belowMinimum.json()).toMatchObject({
    error: { code: "PURCHASE_MINIMUM_QUANTITY" },
  });
  const wrongMultiple = await quote("2026-03-31", "11");
  expect(wrongMultiple.status()).toBe(422);
  expect(await wrongMultiple.json()).toMatchObject({
    error: { code: "PURCHASE_ORDER_MULTIPLE" },
  });
  const expired = await quote("2026-04-01", "20");
  expect(expired.status()).toBe(200);
  expect(await expired.json()).toEqual({ price: null });

  await page.goto(`${supplierUrl}&source=${source.id}&price=${revision.id}`);
  const native = page.getByRole("region", {
    name: "Price revision",
    exact: true,
  });
  await expect(native.getByText("2026-03-31", { exact: true })).toBeVisible();
  await expect(
    native.getByText("4.000000 piece", { exact: true }),
  ).toBeVisible();
  await expect(
    native.getByText("2.000000 piece", { exact: true }),
  ).toBeVisible();
  await expect(
    native.getByText("8.123456 EUR / piece", { exact: true }),
  ).toBeVisible();
  await expect(
    native
      .getByRole("list", { name: "Discount tiers", exact: true })
      .getByText("12.5%", { exact: true }),
  ).toBeVisible();
});
