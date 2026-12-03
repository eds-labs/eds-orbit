import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  Supplier,
  SupplierSource,
} from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and Inventory fixtures",
);

test("approves supplier destinations and compares only eligible dropshipping offers", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const suffix = randomUUID().slice(0, 8);
  const directName = `Direct comparison ${suffix}`;
  const ordinaryName = `Stock comparison ${suffix}`;

  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `DIRECT-${suffix}`,
    name: `Supplier delivery ${suffix}`,
    baseUnitCode: "piece",
    location: "Direct comparison fixture",
    activate: true,
  });
  const supplier = await create<Supplier>("/purchasing/suppliers", {
    partnerName: directName,
  });
  const other = await create<Supplier>("/purchasing/suppliers", {
    partnerName: ordinaryName,
  });
  const supplierUrl = `/p/${projectId}/purchasing?supplier=${supplier.id}`;

  async function approval() {
    await page.goto(supplierUrl);
    await page
      .getByRole("navigation", { name: "Detail sections" })
      .getByRole("button", { name: "Dropshipping", exact: true })
      .click();
    await page.getByRole("button", { name: "Edit approval" }).click();
    return page.getByRole("dialog", {
      name: "Dropshipping approval",
      exact: true,
    });
  }
  const settings = await approval();
  await settings
    .getByRole("checkbox", { name: "Approve dropshipping for this supplier" })
    .check();
  await settings
    .getByLabel("Approved destination countries (ISO codes)")
    .fill("DE, AT");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByText("AT, DE", { exact: true })).toBeVisible();

  async function quote(profile: Supplier, net: string, direct: boolean) {
    const base = `/purchasing/suppliers/${profile.id}/sources`;
    const source = await create<SupplierSource>(base, {
      articleId: article.id,
      supplierSku: "000-A/01",
      ...(direct && { dropshipping: { enabled: true, countries: ["DE"] } }),
    });
    await create(`${base}/${source.id}/prices`, {
      version: source.version,
      unitCode: "piece",
      currency: "EUR",
      net,
      validFrom: "2026-01-01",
    });
  }
  await quote(supplier, "7", true);
  await quote(other, "1", false);

  const articleUrl = `/p/${projectId}/inventory/articles/${article.id}`;
  async function compare() {
    await page.goto(articleUrl);
    await page
      .getByRole("navigation", { name: "Article sections" })
      .getByRole("button", { name: "Supplier sources", exact: true })
      .click();
    const panel = page.getByRole("region", { name: "Compare purchase prices" });
    await panel.getByLabel("Price date").fill("2026-02-01");
    await panel.getByLabel(/Quantity in base unit/).fill("2");
    return panel;
  }

  const panel = await compare();
  const result = panel.getByRole("table", {
    name: "Purchase price comparison",
  });
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(result.locator("tbody tr").first()).toContainText(ordinaryName);
  await panel
    .getByRole("combobox", { name: "Delivery mode" })
    .selectOption("direct");
  const button = panel.getByRole("button", { name: "Compare", exact: true });
  const country = panel.getByLabel("Destination country (ISO code)");
  await expect(button).toBeDisabled();
  await country.fill("DE");
  await button.click();
  await expect(
    panel.getByText("Approved dropshipping sources for DE"),
  ).toBeVisible();
  await expect(result.locator("tbody tr")).toHaveCount(1);
  await expect(
    result.getByRole("row").filter({ hasText: directName }),
  ).toContainText("14 EUR");

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath(`ap02-dropshipping-comparison-${width}.png`),
      });
  }
  await country.fill("AT");
  await button.click();
  await expect(
    panel.getByText("No approved sources for this destination"),
  ).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  const revoke = await approval();
  await revoke
    .getByRole("checkbox", { name: "Approve dropshipping for this supplier" })
    .uncheck();
  await revoke.getByRole("button", { name: "Save", exact: true }).click();
  await expect(revoke).toBeHidden();

  const fresh = await compare();
  await fresh
    .getByRole("combobox", { name: "Delivery mode" })
    .selectOption("direct");
  await fresh.getByLabel("Destination country (ISO code)").fill("DE");
  await fresh.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    fresh.getByText("No approved sources for this destination"),
  ).toBeVisible();
});
