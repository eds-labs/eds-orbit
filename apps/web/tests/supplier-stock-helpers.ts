import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

export async function prepareSupplier(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const supplierName = `Synthetic stock supplier ${id}`;
  const supplierSku = `STOCK-${id}`;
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
    sku: supplierSku,
    name: `Synthetic stock item ${id}`,
    unit: "piece",
    location: "Synthetic stock shelf",
    activate: true,
  });
  const supplierPath = `${base}/purchasing/suppliers/${supplier.id}`;
  const source = await create(`purchasing/suppliers/${supplier.id}/sources`, {
    articleId: article.id,
    supplierSku,
  });
  const articlePath = `${base}/inventory/articles/${article.id}`;
  const physicalStock = async () => {
    const response = await page.request.get(articlePath);
    expect(response.status()).toBe(200);
    return (await response.json()).positions;
  };
  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  await expect(
    page.getByRole("heading", { name: supplierName, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Supplier stock", exact: true })
    .click();
  const row = page
    .getByRole("list", { name: "Reported supplier stock" })
    .getByRole("listitem")
    .filter({ hasText: supplierSku });
  return { origin, row, physicalStock, source, supplierPath };
}

export async function reportTime(page: Page, daysAgo: number) {
  return page.evaluate((days) => {
    const time = new Date(Date.now() - days * 86_400_000 - 1000);
    return new Date(time.getTime() - time.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 19);
  }, daysAgo);
}
