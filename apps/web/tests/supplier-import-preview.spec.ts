import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type {
  ApplySupplierImportBatch,
  SupplierImportApplication,
} from "../../../packages/schemas/src/supplier-import-batches";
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

test("approves or rejects exact staged changes and recovers a single price application", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const supplierName = `Synthetic price import ${id}`;
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const base = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(`${base}/${path}`, {
      headers: { origin },
      data,
    });
    const result = await response.json();
    expect(response.status(), `${path} ${JSON.stringify(result)}`).toBe(200);
    expect(result.id).toBeTruthy();
    return result;
  }

  const partner = await create("crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create("purchasing/suppliers", {
    partnerId: partner.id,
  });
  const article = await create("inventory/articles", {
    sku: `PRICE-${id}`,
    name: `Synthetic price line ${id}`,
    unit: "piece",
    activate: true,
  });
  const purchasingSupplier = `purchasing/suppliers/${supplier.id}`;
  const source = await create(`${purchasingSupplier}/sources`, {
    articleId: article.id,
    supplierSku: "000-A",
  });
  const prices = `${purchasingSupplier}/sources/${source.id}/prices`;
  await create(prices, {
    version: source.version,
    net: "1.25",
    currency: "EUR",
    unitCode: "piece",
    validFrom: "2026-01-01",
  });
  const priceHistory = async () => {
    const response = await page.request.get(`${base}/${prices}`);
    expect(response.status()).toBe(200);
    return response.json();
  };
  const before = await priceHistory();
  expect(before.total).toBe(1);

  const supplierPage = `/p/${projectId}/purchasing?supplier=${supplier.id}`;
  await page.goto(supplierPage);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  async function mapColumns() {
    await page.getByLabel("Delimiter").selectOption(";");
    await page.getByLabel("Supplier SKU column name").fill("Supplier");
    await page.getByText("Prepare price changes", { exact: true }).click();
    await page.getByLabel("Net price column name").fill("Net");
    await page.getByLabel("Currency column name").fill("Currency");
    await page.getByLabel("Purchasing unit column name").fill("Unit");
    await page.getByLabel("Effective date column name").fill("From");
  }
  await mapColumns();
  const file = page.getByLabel("UTF-8 CSV file");
  const prepare = page.getByRole("button", {
    name: "Prepare price import",
    exact: true,
  });
  const csv = (net: string) => ({
    name: "synthetic-prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `\uFEFFSupplier;Net;Currency;Unit;From\n000-A;${net};EUR;piece;2026-12-01\n`,
    ),
  });

  await file.setInputFiles(csv("invalid"));
  await prepare.click();
  const invalidRows = page.getByRole("list", { name: "Row errors" });
  await expect(invalidRows.getByText("Row 2", { exact: true })).toBeVisible();
  expect(await priceHistory()).toEqual(before);

  await file.setInputFiles(csv("2,35"));
  await prepare.click();
  const changes = page.getByRole("list", { name: "Price changes" });
  await expect(
    changes.getByText(/^1\.25 EUR \/ piece · effective/),
  ).toBeVisible();
  await expect(
    changes.getByText(/^2\.35 EUR \/ piece · effective/),
  ).toBeVisible();
  expect(await priceHistory()).toEqual(before);

  const decision = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/decision"),
  );
  await page
    .getByRole("button", { name: "Approve price import", exact: true })
    .click();
  const approved = await decision;
  expect(approved.status()).toBe(200);
  const batch = await approved.json();
  expect(batch.status).toBe("approved");
  await expect(page.getByText("Approved on", { exact: false })).toBeVisible();
  expect(await priceHistory()).toEqual(before);

  await page.goto(supplierPage);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page
    .getByRole("button", {
      name: `Import ${batch.id.slice(0, 8)}`,
      exact: true,
    })
    .click();
  const approvedOn = page.getByText("Approved on", { exact: false });
  await expect(approvedOn).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve price import", exact: true }),
  ).toHaveCount(0);

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await approvedOn.scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if ([1440, 390].includes(width))
      await page.screenshot({
        path: testInfo.outputPath(`supplier-price-approval-${width}.png`),
      });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const applyPath = `${base}/${purchasingSupplier}/import-batches/${batch.id}/apply`;
  let applyRequest: ApplySupplierImportBatch | undefined;
  let committed: SupplierImportApplication | undefined;
  await page.route(`**${applyPath}`, async (route) => {
    applyRequest = route.request().postDataJSON();
    const response = await route.fetch();
    expect(response.status(), await response.text()).toBe(200);
    committed = await response.json();
    await route.abort("connectionreset");
  });
  const apply = page.getByRole("button", {
    name: "Apply approved prices",
    exact: true,
  });
  await apply.click();
  const appliedOn = page.getByText("Applied on", { exact: false });
  await expect(appliedOn).toBeVisible();
  expect(applyRequest).toBeDefined();
  expect(committed?.rows).toHaveLength(1);
  await page.unroute(`**${applyPath}`);
  const replay = await page.request.post(applyPath, {
    headers: { origin },
    data: applyRequest,
  });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toEqual(committed);

  const applied = await priceHistory();
  expect(applied.total).toBe(2);
  expect(applied.sourceVersion).toBe(before.sourceVersion + 1);
  expect(applied.items.map((row: { net: string }) => row.net)).toEqual([
    "2.350000",
    "1.250000",
  ]);
  expect(applied.items[0].id).toBe(committed?.rows[0]?.priceId);

  await page.goto(supplierPage);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page
    .getByRole("button", {
      name: `Import ${batch.id.slice(0, 8)}`,
      exact: true,
    })
    .click();
  await expect(appliedOn).toBeVisible();
  await expect(apply).toHaveCount(0);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await appliedOn.scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width !== 320)
      await page.screenshot({
        path: testInfo.outputPath(`supplier-price-application-${width}.png`),
      });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await mapColumns();
  await file.setInputFiles(csv("3,00"));
  await prepare.click();
  await expect(changes.getByText(/^3 EUR \/ piece · effective/)).toBeVisible();
  await page
    .getByRole("button", { name: "Reject price import", exact: true })
    .click();
  await expect(page.getByText("Rejected on", { exact: false })).toBeVisible();
  await expect(apply).toHaveCount(0);
  expect(await priceHistory()).toEqual(applied);
});
