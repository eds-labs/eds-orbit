import { existsSync } from "node:fs";
import type { SupplierFeedProfile } from "../../../packages/schemas/src/supplier-feed-profiles";
import { expect, test } from "./fixtures";
import { SEED } from "./settings-center-helpers";
import { prepareSupplier, reportTime } from "./supplier-stock-helpers";

test.skip(
  process.env.E2E_SUPPLIER_FEEDS !== "1" || !existsSync(SEED),
  "requires the isolated Purchasing, Inventory and file-backed feed fixture",
);

test("configures direct XML and a simulated SFTP transport with local files", async ({
  page,
}, testInfo) => {
  const { source, supplierPath } = await prepareSupplier(page);
  const path = `${supplierPath}/feed-profiles`;
  const stockSummary = page.getByText("Stock feed", { exact: true });
  const priceSummary = page.getByText("Price feed", { exact: true });
  const stock = page.locator("details").filter({ has: stockSummary });
  const price = page.locator("details").filter({ has: priceSummary });
  const xml = (fields: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><supplierData><row><supplierSku>${source.supplierSku}</supplierSku><unitCode>piece</unitCode>${fields}</row></supplierData>`;

  await stockSummary.click();
  await expect(stock.getByLabel("Retrieval method")).toHaveValue("file");
  await stock.getByLabel("Document format").selectOption("xml");
  await expect(stock.getByLabel("Delimiter")).toHaveCount(0);
  await stock
    .getByLabel("File report time (local time)")
    .fill(await reportTime(page, 0));
  await stock.getByLabel("Local UTF-8 XML file").setInputFiles({
    name: "synthetic-direct-stock.xml",
    mimeType: "application/xml",
    buffer: Buffer.from(xml("<quantity>15</quantity>")),
  });
  const directSave = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith(`${path}/stock`),
  );
  await stock.getByRole("button", { name: "Save feed profile" }).click();
  const savedStock = await directSave;
  expect(savedStock.status(), await savedStock.text()).toBe(200);
  expect(await savedStock.json()).toMatchObject({
    fileName: "synthetic-direct-stock.xml",
    config: { format: "xml", columns: { quantity: "quantity" } },
  });
  await expect(stock.getByText("Direct file · XML")).toBeVisible();

  await priceSummary.click();
  const method = price.getByLabel("Retrieval method");
  await expect(
    method.getByRole("option", { name: "API simulation", exact: true }),
  ).toHaveCount(1);
  await expect(
    method.getByRole("option", { name: "EDI simulation", exact: true }),
  ).toHaveCount(1);
  await method.selectOption("sftp");
  const format = price.getByLabel("Document format");
  await format.selectOption("xml");
  await expect(price.getByLabel("Delimiter")).toHaveCount(0);
  await expect(price.getByLabel("Net price XML element")).toHaveValue("net");
  const fixture = price.getByLabel("Local test fixture (.txt)");
  await expect(fixture).toHaveAttribute("accept", ".txt,text/plain");
  const fixtureFile = {
    name: "synthetic-sftp-price.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      JSON.stringify({
        version: 1,
        transport: "sftp",
        result: "downloaded",
        document: {
          format: "xml",
          base64: Buffer.from(
            xml(
              "<net>23.900001</net><currency>EUR</currency><validFrom>2026-01-03</validFrom>",
            ),
          ).toString("base64"),
        },
      }),
    ),
  };
  await fixture.setInputFiles(fixtureFile);
  await format.selectOption("csv");
  await expect(fixture).toHaveValue("");
  await expect(price.getByLabel("Delimiter")).toBeVisible();
  await format.selectOption("xml");
  await fixture.setInputFiles(fixtureFile);
  const transportSave = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith(`${path}/price`),
  );
  await price.getByRole("button", { name: "Save feed profile" }).click();
  const savedPrice = await transportSave;
  expect(savedPrice.status(), await savedPrice.text()).toBe(200);
  const profile = (await savedPrice.json()) as SupplierFeedProfile;
  expect(profile).toMatchObject({
    enabled: false,
    fileName: fixtureFile.name,
    version: 1,
    config: { format: "xml", transport: { kind: "sftp", version: 1 } },
  });
  await expect(price.getByText("SFTP simulation · XML")).toBeVisible();

  const queued = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/price/run`),
  );
  await price.getByRole("button", { name: "Retrieve now" }).click();
  const response = await queued;
  expect(response.status(), await response.text()).toBe(200);
  expect(await response.json()).toMatchObject({
    status: "queued",
    attempts: 0,
  });

  await page.reload();
  await page
    .getByRole("button", { name: "Supplier stock", exact: true })
    .click();
  await priceSummary.click();
  await expect(price.getByText("Queued", { exact: true })).toBeVisible();
  await expect(method).toHaveValue("sftp");
  await expect(format).toHaveValue("xml");
  await expect(
    price.getByText(fixtureFile.name, { exact: true }),
  ).toBeVisible();

  await method.selectOption("edi");
  await price.getByRole("button", { name: "Save feed profile" }).click();
  await expect(
    price.getByText(
      "Select a valid local test fixture with the .txt extension.",
    ),
  ).toBeVisible();
  const loaded = await page.request.get(path);
  expect(loaded.status()).toBe(200);
  expect((await loaded.json()).profiles).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ version: 1, fileId: profile.fileId }),
    ]),
  );
  await method.selectOption("sftp");

  const prices = await page.request.get(
    `${supplierPath}/sources/${source.id}/prices`,
  );
  expect(prices.status()).toBe(200);
  expect((await prices.json()).total).toBe(0);
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await price
      .getByText("Latest retrieval", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("supplier-sftp-simulation-390.png"),
      });
  }
});
