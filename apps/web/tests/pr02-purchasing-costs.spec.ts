import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SourcePrice,
  SupplierSource,
} from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR02_PURCHASING !== "1" || !existsSync(SEED),
  "requires the isolated PR02 Purchasing and Inventory owner fixture",
);

test("compares purchase offers, shows receipt costs and revises the manual basis", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = randomUUID().slice(0, 8);
  const carton = `pr02-box-${suffix}`;
  const preferred = `PR02 Preferred ${suffix}`;
  const tiered = `PR02 Volume ${suffix}`;
  const third = `PR02 Spare ${suffix}`;
  const foreign = `PR02 CHF ${suffix}`;
  const comparisonDate = "2026-12-01";
  const future = "2099-01-01";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/projects/${projectId}`;
  async function write<T>(
    path: string,
    data: object,
    method: "post" | "patch" = "post",
  ): Promise<T> {
    const response = await page.request[method](api + path, { headers, data });
    const body = await response.text();
    expect(response.status(), body).toBe(200);
    return JSON.parse(body) as T;
  }
  const article = await write<{
    id: string;
    version: number;
    positions: { id: string }[];
  }>("/inventory/articles", {
    sku: `PR02-PRICE-${suffix}`,
    name: `Synthetic PR02 purchase article ${suffix}`,
    baseUnitCode: "piece",
    location: "PR02 browser receipt location",
    activate: true,
  });
  await write("/inventory/units", {
    code: carton,
    label: "Synthetic carton",
    dimension: "package",
  });
  await write(
    `/inventory/articles/${article.id}`,
    {
      version: article.version,
      units: [
        {
          unitCode: carton,
          roles: ["purchase"],
          numerator: "10",
          denominator: "1",
        },
      ],
    },
    "patch",
  );

  async function supplierQuote(
    name: string,
    currency: string,
    net: string,
    conditions?: object,
  ) {
    const supplier = await write<{ id: string }>("/purchasing/suppliers", {
      partnerName: name,
    });
    const path = `/purchasing/suppliers/${supplier.id}/sources`;
    const source = await write<SupplierSource>(path, {
      articleId: article.id,
      supplierSku: `ITEM-${suffix}`,
      leadTimeDays: 3,
    });
    const price = await write<SourcePrice>(`${path}/${source.id}/prices`, {
      version: source.version,
      currency,
      net,
      unitCode: "piece",
      validFrom: "2026-01-01",
      ...(conditions && { conditions }),
    });
    return {
      supplier,
      source,
      price,
      pricePath: `${path}/${source.id}/prices`,
    };
  }
  const a = await supplierQuote(preferred, "EUR", "38.5", {
    minOrderQuantity: "10",
  });
  await supplierQuote(tiered, "EUR", "40", {
    minOrderQuantity: "50",
    orderMultiple: "5",
    tiers: [{ minQuantity: "50", net: "36.8" }],
  });
  await supplierQuote(third, "EUR", "41");
  await supplierQuote(foreign, "CHF", "30");

  const drafts = "/purchasing/order-drafts";
  const draft = await write<{ id: string }>(drafts, {
    requestId: randomUUID(),
    supplierId: a.supplier.id,
    currency: "EUR",
    priceOn: comparisonDate,
    language: "en",
    lines: [
      {
        sourceId: a.source.id,
        expectedSourceVersion: a.price.sourceVersion,
        expectedPriceId: a.price.id,
        unitCode: "piece",
        quantity: "10",
      },
    ],
  });
  const order = await write<{ id: string; lines: { id: string }[] }>(
    `${drafts}/${draft.id}/issue`,
    {
      requestId: randomUUID(),
      shipTo: {
        name: "Synthetic PR02 consignee",
        street: "7 Fixture Road",
        postalCode: "10115",
        city: "Berlin",
        country: "DE",
      },
    },
  );
  await write(`/purchasing/orders/${order.id}/receipts`, {
    requestId: randomUUID(),
    lines: [
      {
        orderLineId: order.lines[0]!.id,
        stockPositionId: article.positions[0]!.id,
        quantity: "10",
      },
    ],
  });
  await write<SourcePrice>(a.pricePath, {
    version: a.price.sourceVersion,
    currency: "EUR",
    net: "380",
    unitCode: carton,
    validFrom: future,
    requestId: randomUUID(),
    reason: "Synthetic future carton agreement",
  });

  const articleUrl = `/p/${projectId}/inventory/articles/${article.id}`;
  await page.goto(articleUrl);
  const studio = process.env.E2E_STUDIO === "full";
  await page
    .getByRole("navigation", { name: studio ? "Layout sections" : "Article sections" })
    .getByRole("button", {
      name: studio ? "Suppliers and purchasing" : "Supplier sources",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: `Prefer ${preferred}`, exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Set preferred source" })
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: `Prefer ${preferred}`, exact: true }),
  ).toBeHidden();

  const comparison = page.getByRole("region", {
    name: "Compare purchase prices",
  });
  const result = comparison.getByRole("table", {
    name: "Purchase price comparison",
  });
  const row = (name: string) =>
    result.getByRole("row").filter({ hasText: name });
  const submit = comparison.getByRole("button", {
    name: "Compare",
    exact: true,
  });
  await comparison.getByLabel("Price date").fill(comparisonDate);
  const baseQuantity = comparison.getByLabel(/Quantity in base unit/);
  await baseQuantity.fill("20");
  await submit.press("Enter");
  await expect(
    row(preferred).getByText("770.00 EUR", { exact: true }),
  ).toBeVisible();
  await expect(
    row(preferred).getByText("Preferred", { exact: true }),
  ).toBeVisible();
  await expect(
    row(tiered).getByText("Below minimum order quantity", { exact: true }),
  ).toBeVisible();
  await expect(row(third).getByText("820.00 EUR", { exact: true })).toBeVisible();
  await expect(
    row(foreign).getByText("Other currencies · CHF", { exact: true }),
  ).toBeVisible();
  await baseQuantity.fill("50");
  await submit.click();
  await expect(
    row(tiered).getByText("1,840.00 EUR", { exact: true }),
  ).toBeVisible();
  await expect(
    row(tiered).getByText("Lowest price", { exact: true }),
  ).toBeVisible();
  await expect(
    row(preferred).getByText("Preferred", { exact: true }),
  ).toBeVisible();

  const currentDay = new Date().toISOString().slice(0, 10);
  await comparison.getByLabel("Price date").fill(currentDay);
  await submit.click();
  const costs = page.getByRole("region", {
    name: "Purchase cost basis",
    exact: true,
  });
  for (const name of ["Latest accepted cost", "Weighted purchase average"]) {
    await expect(
      costs
        .getByRole("article", { name })
        .getByText(/^38\.50* EUR \/ piece$/)
        .filter({ visible: true }),
    ).toBeVisible();
  }
  await expect(
    costs.getByRole("link", { name: "Open purchase order" }),
  ).toHaveAttribute("href", new RegExp(`order=${order.id}$`));
  await expect(
    costs.getByText("No manual calculation cost is set", { exact: true }),
  ).toBeVisible();
  await costs
    .getByRole("button", { name: "Set manual cost", exact: true })
    .press("Enter");
  const manual = page.getByRole("dialog", {
    name: "Set manual cost",
    exact: true,
  });
  await manual.getByLabel("Manual net cost per unit").fill("39.25");
  await manual
    .getByLabel("Reason", { exact: true })
    .fill("Management-approved unit estimate");
  await manual
    .getByRole("button", { name: "Confirm manual cost", exact: true })
    .click();
  await expect(manual).toBeHidden();
  await expect(
    costs.getByRole("heading", { name: "Purchase cost basis", exact: true }),
  ).toBeFocused();
  await expect(costs.getByText(/^39\.25(0*) EUR \/ piece$/)).toBeVisible();
  await costs.getByText("Manual cost history", { exact: true }).click();
  await expect(
    costs
      .getByRole("listitem")
      .filter({ hasText: "Management-approved unit estimate" }),
  ).toBeVisible();
  await costs.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath(
      "pr02-receipt-and-manual-costs-1440-en-light.png",
    ),
  });

  await comparison.getByLabel("Reference unit").selectOption(carton);
  await comparison.getByLabel("Price date").fill(future);
  await comparison.getByLabel(/Quantity in reference unit/).fill("2");
  await submit.click();
  await expect(
    row(preferred).getByText("760.00 EUR", { exact: true }),
  ).toBeVisible();
  await expect(
    row(tiered).getByText("Below minimum order quantity", { exact: true }),
  ).toBeVisible();
  await row(preferred)
    .getByRole("link", { name: preferred, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Price revision", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Back to sources", exact: true })
    .click();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const history = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await history
    .getByLabel("Revision date", { exact: true })
    .fill(comparisonDate);
  await history
    .getByRole("combobox", { name: "Revision status", exact: true })
    .selectOption("future");
  await history
    .getByRole("button", { name: "Filter revisions", exact: true })
    .click();
  const revisions = history.getByRole("list", { name: "Price revisions" });
  await expect(revisions.getByRole("listitem")).toHaveCount(1);
  await expect(
    revisions.getByText("Synthetic future carton agreement", { exact: false }),
  ).toBeVisible();

  await page.evaluate(() => {
    localStorage.setItem("orbit.locale", "de");
    localStorage.setItem("orbit.appearance", "dark");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(articleUrl);
  const picker = page.getByRole("combobox", {
    name: studio ? "Layoutbereiche" : "Artikelbereiche",
    exact: true,
  });
  await picker.selectOption({
    label: studio ? "Lieferanten und Beschaffung" : "Bezugsquellen",
  });
  const mobile = page.getByRole("region", {
    name: "Einkaufspreise vergleichen",
  });
  await mobile.getByLabel(/Menge in Basiseinheit/).fill("50");
  await mobile.getByLabel("Preisdatum").fill(currentDay);
  await mobile
    .getByRole("button", { name: "Vergleichen", exact: true })
    .click();
  const mobileCosts = page.getByRole("region", {
    name: "Kalkulations-EK",
    exact: true,
  });
  await expect(
    mobileCosts.getByText("39,25 EUR / Stück", { exact: true }),
  ).toBeVisible();
  for (const width of [390, 320, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth <= clientWidth;
        }),
      )
      .toBe(true);
    if (width === 390 || width === 320) {
      await mobileCosts.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(
          `pr02-receipt-and-manual-costs-${width}-de-dark.png`,
        ),
      });
    }
  }
});
