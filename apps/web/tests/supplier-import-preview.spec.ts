import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_SUPPLIER_IMPORT !== "1" || !existsSync(SEED),
  "requires an isolated Purchasing/Inventory/CRM-enabled synthetic project",
);

test("previews a supplier file against its existing article without applying rows", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const identity = randomUUID().slice(0, 8);
  const supplierName = `Synthetic CSV supplier ${identity}`;
  const itemName = `Synthetic preview item ${identity}`;
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const base = `/api/projects/${projectId}`;
  async function seed(path: string, data: object) {
    const response = await page.request.post(`${base}/${path}`, {
      headers: { origin },
      data,
    });
    const result = await response.json();
    expect(response.status(), `${path} ${JSON.stringify(result)}`).toBe(200);
    expect(result.id).toBeTruthy();
    return result.id as string;
  }
  const partnerId = await seed("crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplierId = await seed("purchasing/suppliers", { partnerId });
  const articleId = await seed("inventory/articles", {
    sku: `CSV-${identity}`,
    name: itemName,
    unit: "piece",
    activate: true,
  });
  const sourcesPath = `purchasing/suppliers/${supplierId}/sources`;
  await seed(sourcesPath, { articleId, supplierSku: "000-A" });
  const before = await (
    await page.request.get(`${base}/${sourcesPath}`)
  ).json();
  await page.goto(`/p/${projectId}/purchasing?supplier=${supplierId}`);
  await expect(
    page.getByRole("heading", { name: supplierName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Preview supplier data" }),
  ).toBeVisible();
  await page.getByLabel("UTF-8 CSV file").setInputFiles({
    name: "synthetic-preview.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("\uFEFFSupplier item;Price\n000-A;12,00\n000-B;2,00\n"),
  });
  await page
    .getByRole("combobox", { name: "Delimiter", exact: true })
    .selectOption(";");
  await page.getByLabel("Supplier SKU column name").fill("Supplier item");
  await page.getByRole("button", { name: "Preview CSV", exact: true }).click();
  await expect(
    page.getByText("1 / 2 rows matched", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(itemName, { exact: false })).toBeVisible();
  await expect(
    page.getByText("This SKU is not linked to the supplier."),
  ).toBeVisible();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page
      .getByText("1 / 2 rows matched", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width !== 320)
      await page.screenshot({
        path: testInfo.outputPath(`supplier-preview-${width}.png`),
      });
  }
  const after = await (await page.request.get(`${base}/${sourcesPath}`)).json();
  expect(after).toEqual(before);
});
