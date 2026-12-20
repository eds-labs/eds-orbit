import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(process.env.E2E_PR07_7 !== "1" || !existsSync(SEED), "requires the isolated PR07.7 article fixture");

test("sets up the first standard price in Quick edit and maintains group prices in the same workspace", async ({ page }) => {
  test.setTimeout(180_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  const path = "/api/projects/" + projectId;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const sku = "PR077-" + suffix;
  const articleName = "Synthetic pricing " + suffix;
  const name = (type: string) => type + " " + suffix;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  async function write<T>(route: string, value: object) {
    return body<T>(await mutate(page, path + route, value));
  }
  const tax = await write<{ id: string; version: number }>("/inventory/tax-classes", {
    code: sku, name: name("VAT"), pricePreviewTaxBasisPoints: 1900,
  });
  await write(`/inventory/tax-classes/${tax.id}/rates`, {
    version: tax.version, countryCode: "DE", basisPoints: 1900, effectiveFrom: "2026-01-01",
  });
  const article = await write<{ id: string }>("/inventory/articles", {
    sku, name: articleName, baseUnitCode: "piece", activate: true, master: { taxClassId: tax.id },
  });
  for (const type of ["Resellers", "Wholesale"]) {
    await write("/sales/customer-groups", { code: type.toUpperCase() + "-" + suffix, name: name(type) });
  }
  await page.goto(`/p/${projectId}/inventory?erpView=articles`);
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill(sku);
  await search.press("Enter");
  await page.getByRole("button", { name: sku + " · " + articleName, exact: true }).click();
  const quick = page.getByRole("region", { name: "Article quick details", exact: true });
  await quick.getByRole("tab", { name: "Prices", exact: true }).click();
  const currency = quick.getByRole("combobox", { name: "Price currency", exact: true });
  await currency.selectOption("CHF");
  await quick.getByRole("combobox", { name: "Tax country", exact: true }).selectOption("DE");
  const listPath = path + "/sales/pricing/lists?currency=CHF";
  const lists = () => page.request.get(listPath).then(body<{ items: { standard: boolean }[] }>);
  expect((await lists()).items.filter(({ standard }) => standard)).toHaveLength(0);
  const standard = quick.getByRole("form", { name: "Standard selling price", exact: true });
  const gross = standard.getByLabel("Standard selling price (gross)", { exact: true });
  await expect(gross).toBeEditable();
  await gross.fill("119.00");
  await standard.getByRole("button", { name: "Set up first standard price", exact: true }).click();
  expect((await lists()).items.filter(({ standard }) => standard)).toHaveLength(0);
  await standard.getByRole("button", { name: "Confirm default price list and review price", exact: true }).click();
  await standard.getByRole("button", { name: "Publish price revision", exact: true }).click();
  const summary = quick.getByRole("region", { name: "Price summary", exact: true });
  await expect(summary.getByText("100.00 CHF", { exact: true })).toBeVisible();
  expect((await lists()).items.filter(({ standard }) => standard)).toHaveLength(1);
  for (const [type, net, grossValue] of [["Resellers", "80", "95.20"], ["Wholesale", "70", "83.30"]] as const) {
    const group = quick.getByRole("form", { name: name(type), exact: true });
    await group.getByLabel("Selling price (net)", { exact: true }).fill(net);
    await group.getByRole("button", { name: "Review change", exact: true }).click();
    await group.getByRole("button", { name: "Publish price revision", exact: true }).click();
    await expect(group.getByText(grossValue + " CHF gross")).toBeVisible();
  }
  await page.goto(`/p/${projectId}/inventory/articles/${article.id}?articleSection=pricing-overview`);
  const overview = page.getByTestId("article-pricing").filter({ visible: true });
  await overview.getByRole("combobox", { name: "Price currency", exact: true }).selectOption("CHF");
  await expect(overview.getByRole("region", { name: "Price summary", exact: true }).getByText("100.00 CHF", { exact: true })).toBeVisible();
  await expect(overview.getByRole("form", { name: name("Wholesale"), exact: true }).getByLabel("Selling price (net)", { exact: true })).toHaveValue(/^70(?:\.0+)?$/);
});
