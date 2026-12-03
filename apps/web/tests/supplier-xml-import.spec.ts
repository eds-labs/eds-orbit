import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SupplierImportBatch } from "../../../packages/schemas/src/supplier-import-batches";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_SUPPLIER_IMPORT !== "1" || !existsSync(SEED),
  "requires an isolated Purchasing/Inventory/CRM-enabled synthetic project",
);

test("previews a local XML file and applies the exact approved price only once", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const supplierName = `Synthetic XML supplier ${id}`;
  const articleSku = "AP02-SOURCE-ARTICLE";
  const gtin = "04006381333931";
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const base = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(path, {
      headers: { origin },
      data,
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }

  const partner = await create(`${base}/crm/partners`, {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create(`${base}/purchasing/suppliers`, {
    partnerId: partner.id,
  });
  const supplierPath = `${base}/purchasing/suppliers/${supplier.id}`;
  const result = await page.request.get(
    `${base}/purchasing/articles?q=${articleSku}`,
  );
  expect(result.status()).toBe(200);
  const [article] = (await result.json()).items;
  expect(article.sku).toBe(articleSku);
  const source = await create(`${supplierPath}/sources`, {
    articleId: article.id,
    supplierSku: "000-A",
  });
  const prices = `${supplierPath}/sources/${source.id}/prices`;
  await create(prices, {
    version: source.version,
    net: "7.125",
    currency: "EUR",
    unitCode: "piece",
    validFrom: "2026-01-01",
  });
  const priceHistory = async () => {
    const response = await page.request.get(prices);
    expect(response.status()).toBe(200);
    return response.json();
  };
  const batchList = async () => {
    const response = await page.request.get(`${supplierPath}/import-batches`);
    expect(response.status()).toBe(200);
    return response.json();
  };
  const before = await priceHistory();
  expect(before.total).toBe(1);

  const supplierPage = `/p/${projectId}/purchasing?supplier=${supplier.id}`;
  await page.goto(supplierPage);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByLabel("UTF-8 CSV file")).toBeVisible();
  const format = page.getByRole("combobox", {
    name: "File format",
    exact: true,
  });
  await format.selectOption("xml");
  await expect(page.getByLabel("Delimiter")).toHaveCount(0);
  const file = page.getByLabel("UTF-8 XML file");
  await expect(file).toHaveAttribute("accept", ".xml,application/xml,text/xml");
  await page.getByLabel("Supplier SKU XML element").clear();
  await page.getByLabel("GTIN XML element").fill("productCode");

  const preview = page.getByRole("button", {
    name: "Preview XML",
    exact: true,
  });
  const xmlFile = (data: string) => ({
    name: "synthetic-prices.xml",
    mimeType: "application/xml",
    buffer: Buffer.from(data, "utf8"),
  });
  await file.setInputFiles(
    xmlFile("<supplierData><row><productCode></row></supplierData>"),
  );
  await preview.click();
  await expect(
    page.getByText("The XML file could not be read.", { exact: false }),
  ).toBeVisible();
  expect(await priceHistory()).toEqual(before);
  expect((await batchList()).total).toBe(0);

  const xml = xmlFile(
    `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<supplierData>
  <row>
    <productCode>${gtin}</productCode>
    <net>12,340001</net>
    <currency>EUR</currency>
    <purchaseUnit>piece</purchaseUnit>
    <effectiveFrom>2026-12-01</effectiveFrom>
  </row>
</supplierData>`,
  );
  await file.setInputFiles(xml);
  await preview.click();
  const matched = page.getByText("1 / 1 rows matched", { exact: true });
  await expect(matched).toBeVisible();
  await expect(page.getByText(gtin, { exact: true })).toBeVisible();
  await expect(
    page.getByText("AP02-SOURCE-ARTICLE · AP02 Synthetic Purchasing Article", {
      exact: true,
    }),
  ).toBeVisible();
  expect(await priceHistory()).toEqual(before);
  expect((await batchList()).total).toBe(0);

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await matched.scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 1440)
      await page.screenshot({
        path: testInfo.outputPath("supplier-xml-preview-1440.png"),
      });
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByText("Prepare price changes", { exact: true }).click();
  await page.getByLabel("Net price XML element").fill("net");
  await page.getByLabel("Currency XML element").fill("currency");
  await page.getByLabel("Purchasing unit XML element").fill("purchaseUnit");
  await page.getByLabel("Effective date XML element").fill("effectiveFrom");
  await page.getByRole("button", { name: "Prepare price import" }).click();
  const changes = page.getByRole("list", { name: "Price changes" });
  await expect(changes.getByText(/^7\.125 EUR \/ piece/)).toBeVisible();
  await expect(changes.getByText(/^12\.340001 EUR \/ piece/)).toBeVisible();
  expect(await priceHistory()).toEqual(before);
  expect((await batchList()).total).toBe(1);

  const decision = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/decision"),
  );
  await page.getByRole("button", { name: "Approve price import" }).click();
  const approved = await decision;
  expect(approved.status()).toBe(200);
  const batch = (await approved.json()) as SupplierImportBatch;
  expect(batch.status).toBe("approved");
  expect(await priceHistory()).toEqual(before);

  const applyPath = `${supplierPath}/import-batches/${batch.id}/apply`;
  const applyResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(applyPath),
  );
  await page.getByRole("button", { name: "Apply approved prices" }).click();
  const application = await applyResponse;
  expect(application.status()).toBe(200);
  await expect(page.getByText("Applied on", { exact: false })).toBeVisible();
  const replay = await create(applyPath, application.request().postDataJSON());
  expect(replay).toEqual(await application.json());
  const after = await priceHistory();
  expect(after.total).toBe(2);
  expect(after.sourceVersion).toBe(before.sourceVersion + 1);
  expect(after.items.map((row: { net: string }) => row.net)).toEqual([
    "12.340001",
    "7.125000",
  ]);

  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Lieferantendaten prüfen", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  const localizedFormat = page.getByRole("combobox", { name: "Dateiformat" });
  await localizedFormat.selectOption("xml");
  const germanFile = page.getByLabel("UTF-8-XML-Datei");
  await expect(germanFile).toBeVisible();
  await germanFile.setInputFiles(xml);
  await page.getByLabel("XML-Element für Lieferantenartikelnummer").clear();
  await page.getByLabel("XML-Element für GTIN").fill("productCode");
  await page.getByRole("button", { name: "XML-Vorschau erstellen" }).click();
  const germanMatch = page.getByText("1 / 1 Zeilen zugeordnet", {
    exact: true,
  });
  await expect(germanMatch).toBeVisible();
  await germanMatch.scrollIntoViewIfNeeded();
  await expect(germanMatch).toBeInViewport();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  expect(await priceHistory()).toEqual(after);
  await page.screenshot({
    path: testInfo.outputPath("supplier-xml-form-de-390.png"),
  });
});
