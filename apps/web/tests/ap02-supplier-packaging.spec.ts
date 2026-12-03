import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SupplierSource } from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and Inventory fixtures",
);

test("sets the source package, displays its exact ratio and defaults the purchasing forms", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8);
  const articleSku = `PACK-${id}`;
  const unitCode = `vendor-pack-${id}`;
  const unitLabel = "Vendor carton";
  const ratio = `1 ${unitCode} = 5/2 piece`;
  async function write<T>(
    method: "post" | "patch",
    path: string,
    data: object,
  ): Promise<T> {
    const response = await page.request[method](api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const article = await write<{ id: string; version: number }>(
    "post",
    "/inventory/articles",
    {
      sku: articleSku,
      name: "Synthetic packed item",
      baseUnitCode: "piece",
      location: "Packaging bay",
      activate: true,
    },
  );
  await write("post", "/inventory/units", {
    code: unitCode,
    label: unitLabel,
    dimension: "package",
  });
  await write("patch", `/inventory/articles/${article.id}`, {
    version: article.version,
    units: [
      { unitCode, roles: ["purchase"], numerator: "5", denominator: "2" },
    ],
  });
  const supplier = await write<{ id: string }>(
    "post",
    "/purchasing/suppliers",
    {
      partnerName: `Packaging vendor ${id}`,
    },
  );
  const source = await write<SupplierSource>(
    "post",
    `/purchasing/suppliers/${supplier.id}/sources`,
    {
      articleId: article.id,
      supplierSku: "PACK-01",
    },
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  const supplierUrl = `/p/${projectId}/purchasing?supplier=${supplier.id}&section=sources`;
  await page.goto(supplierUrl);
  await page.getByRole("button", { name: "Edit source PACK-01" }).click();
  const edit = page.getByRole("dialog", { name: "Edit source", exact: true });
  const selector = edit.getByRole("combobox", { name: "Packaging unit" });
  await expect(
    selector.getByRole("option", { name: `${unitLabel} · ${ratio}` }),
  ).toHaveCount(1);
  await selector.selectOption(unitCode);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith(`/suppliers/${supplier.id}/sources/${source.id}`),
  );
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  const written = await saved;
  expect(written.status(), await written.text()).toBe(200);
  expect(await written.json()).toMatchObject({
    packagingUnitCode: unitCode,
    packagingUnit: {
      unitCode,
      baseUnitCode: "piece",
      numerator: "5",
      denominator: "2",
    },
  });
  await expect(page.getByText(ratio, { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const prices = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await expect(
    prices.getByRole("combobox", { name: "Purchasing unit", exact: true }),
  ).toHaveValue(unitCode);
  await prices.getByText("Purchase order drafts", { exact: true }).click();
  const units = prices.getByRole("combobox", {
    name: "Purchasing unit",
    exact: true,
  });
  await expect(units).toHaveCount(2);
  await expect(units.nth(1)).toHaveValue(unitCode);
  await units.nth(1).selectOption("piece");
  await expect(units.nth(1)).toHaveValue("piece");

  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const navigation = page.getByRole("navigation", { name: "Article sections" });
  await navigation
    .getByRole("button", { name: "Supplier sources", exact: true })
    .click();
  const sourceRow = page.getByRole("listitem").filter({ hasText: "PACK-01" });
  await expect(sourceRow).toContainText(ratio);
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await sourceRow.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`supplier-packaging-${width}.png`),
      });
    }
  }
});
