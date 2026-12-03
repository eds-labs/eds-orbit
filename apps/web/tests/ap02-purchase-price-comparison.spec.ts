import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SupplierSource } from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and Inventory fixtures",
);

test("compares eligible supplier prices by exact quantity and keeps currencies and stock distinct", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/projects/${projectId}`;
  const suffix = randomUUID().slice(0, 8);
  const articleName = `Comparison item ${suffix}`;
  const basePriceName = `Fixed EUR supplier ${suffix}`;
  const tierPriceName = `Tier EUR supplier ${suffix}`;
  const usdPriceName = `USD supplier ${suffix}`;

  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `COMPARE-${suffix}`,
    name: articleName,
    baseUnitCode: "piece",
    location: "Price test warehouse",
    activate: true,
  });

  async function quote(
    name: string,
    currency: string,
    net: string,
    terms: object = {},
  ) {
    const supplier = await create<{ id: string }>("/purchasing/suppliers", {
      partnerName: name,
    });
    const base = `/purchasing/suppliers/${supplier.id}`;
    const source = await create<SupplierSource>(`${base}/sources`, {
      articleId: article.id,
      supplierSku: "000-A/01",
    });
    const price = await create<{ id: string }>(
      `${base}/sources/${source.id}/prices`,
      {
        version: source.version,
        unitCode: "piece",
        currency,
        net,
        validFrom: "2026-01-01",
        ...terms,
      },
    );
    return { base, source, price };
  }

  const fixed = await quote(basePriceName, "EUR", "9");
  const tiers = await quote(tierPriceName, "EUR", "10", {
    validUntil: "2026-02-01",
    conditions: {
      minOrderQuantity: "2",
      orderMultiple: "2",
      tiers: [{ minQuantity: "12", net: "6.000001" }],
    },
  });
  await quote(usdPriceName, "USD", "1");
  const now = Date.now();
  await create(`${fixed.base}/stock-observations`, {
    requestId: randomUUID(),
    observedAt: new Date(now - 60_000).toISOString(),
    rows: [{ sourceId: fixed.source.id, unitCode: "piece", quantity: "0" }],
  });
  await create(`${tiers.base}/stock-observations`, {
    requestId: randomUUID(),
    observedAt: new Date(now - 48 * 60 * 60_000).toISOString(),
    rows: [{ sourceId: tiers.source.id, unitCode: "piece", quantity: "20" }],
  });

  const articleUrl = `/p/${projectId}/inventory/articles/${article.id}`;
  await page.goto(articleUrl);
  await page
    .getByRole("navigation", { name: "Article sections" })
    .getByRole("button", { name: "Supplier sources", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "Compare purchase prices" });
  const result = panel.getByRole("table", {
    name: "Purchase price comparison",
  });
  await panel.getByLabel("Price date").fill("2026-02-01");

  const quantity = panel.getByLabel(/Quantity in base unit/);
  const currency = panel.getByLabel("Currency", { exact: true });
  const submit = panel.getByRole("button", { name: "Compare", exact: true });
  const row = (name: string) =>
    result.getByRole("row").filter({ hasText: name });

  await quantity.fill("3");
  await submit.click();
  await expect(
    row(tierPriceName).getByText("Order multiple not met"),
  ).toBeVisible();
  await expect(
    row(basePriceName).getByText("27 EUR", { exact: true }),
  ).toBeVisible();

  await quantity.fill("12");
  await submit.click();
  await expect(result.locator("tbody tr").first()).toContainText(tierPriceName);
  await expect(
    row(tierPriceName).getByText("72.000012 EUR", { exact: true }),
  ).toBeVisible();
  await expect(
    row(tierPriceName).getByText("Stale", { exact: true }),
  ).toBeVisible();
  await expect(
    row(basePriceName).getByText("Reported stock below quantity"),
  ).toBeVisible();
  await expect(
    row(usdPriceName).getByText("No current price in this currency"),
  ).toBeVisible();
  await expect(row(usdPriceName).getByText("No stock report")).toBeVisible();
  await expect(
    row(tierPriceName).getByRole("link", { name: tierPriceName }),
  ).toHaveAttribute(
    "href",
    new RegExp(`source=${tiers.source.id}&price=${tiers.price.id}$`),
  );

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390) {
      const total = row(tierPriceName).getByRole("cell", {
        name: "72.000012 EUR",
        exact: true,
      });
      await expect(total).toHaveCSS("white-space", "nowrap");
    }
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath(`purchase-price-comparison-${width}.png`),
      });
  }

  await currency.fill("USD");
  await submit.click();
  await expect(result.locator("tbody tr").first()).toContainText(usdPriceName);
  await expect(
    row(usdPriceName).getByText("12 USD", { exact: true }),
  ).toBeVisible();
  await expect(
    row(tierPriceName).getByText("No current price in this currency"),
  ).toBeVisible();
});
