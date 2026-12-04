import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture",
);

test("sets supplier delivery terms and displays the saved terms through purchase release", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
  const code = `BAY-${suffix}`;
  const name = `Receiving bay ${suffix}`;
  const terms = "Deliver to bay 3 and include the purchase order number.";
  const api = `/api/projects/${projectId}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const supplier = await create<{ id: string }>("/purchasing/suppliers", {
    partnerName: `AP02 Delivery Vendor ${suffix}`,
    defaultPurchaseCurrency: "EUR",
  });
  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `DRAFT-DELIVERY-${suffix}`,
    name: `Synthetic delivery item ${suffix}`,
    baseUnitCode: "piece",
    location: "Receipt bay",
    activate: true,
  });
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create<{ id: string; version: number }>(sources, {
    articleId: article.id,
    supplierSku: `DELIVERY-${suffix}`,
  });
  await create(`${sources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "12.000001",
    validFrom: "2026-01-01",
  });
  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  const sections = page.getByRole("navigation", { name: "Detail sections" });
  await sections
    .getByRole("button", { name: "Order conditions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Manage delivery terms", exact: true })
    .click();
  const catalog = page.getByRole("dialog", {
    name: "Manage delivery terms",
    exact: true,
  });
  await catalog.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await catalog.getByLabel("Name", { exact: true }).fill(name);
  await catalog.getByLabel("Agreed terms", { exact: true }).fill(terms);
  const [created] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${api}/purchasing/delivery-terms` &&
        response.request().method() === "POST",
    ),
    catalog
      .getByRole("button", { name: "Save delivery terms", exact: true })
      .click(),
  ]);
  expect(created.status(), await created.text()).toBe(200);
  const template = await created.json();
  expect(template).toMatchObject({ code, name, terms, version: 1 });
  await expect(
    catalog.getByRole("checkbox", { name: "Active", exact: true }),
  ).toBeChecked();
  await catalog.getByRole("button", { name: "Close", exact: true }).click();
  const defaults = page.getByRole("combobox", {
    name: "Default delivery terms",
    exact: true,
  });
  await defaults.selectOption(template.id);
  await page
    .getByRole("button", { name: "Save delivery default", exact: true })
    .click();
  await expect(
    page.getByText(`Default: ${name}`, { exact: true }),
  ).toBeVisible();
  await sections.getByRole("button", { name: "Sources", exact: true }).click();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  const draft = dialog.getByRole("form", {
    name: "Purchase order draft",
    exact: true,
  });
  await draft
    .getByRole("combobox", { name: "Purchasing unit", exact: true })
    .selectOption("piece");
  await draft.getByLabel("Price date", { exact: true }).fill("2026-12-01");
  const deliveryChoice = draft.getByRole("combobox", {
    name: "Delivery terms for the draft",
    exact: true,
  });
  await expect(deliveryChoice.locator("option:checked")).toHaveText(
    `Supplier default · ${name}`,
  );
  await expect(draft.getByText(terms, { exact: true })).toBeVisible();
  await deliveryChoice.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("delivery-terms-draft-1440.png"),
  });
  const draftsPath = `${api}/purchasing/order-drafts`;
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === draftsPath &&
        response.request().method() === "POST",
    ),
    draft
      .getByRole("button", { name: "Save order draft", exact: true })
      .click(),
  ]);
  expect(saved.status(), await saved.text()).toBe(200);
  expect(saved.request().postDataJSON()).toMatchObject({
    expectedDeliveryTerm: { id: template.id, version: 1 },
  });
  const record = await saved.json();
  expect(record.deliveryTerm).toEqual({
    id: template.id,
    code,
    name,
    terms,
    version: 1,
  });
  for (const [label, value] of [
    ["Recipient", "Synthetic Warehouse"],
    ["Street", "1 Synthetic Lane"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await dialog.getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  const [issued] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${draftsPath}/${record.id}/issue` &&
        response.request().method() === "POST",
    ),
    dialog.getByRole("button", { name: "Approve order", exact: true }).click(),
  ]);
  expect(issued.status(), await issued.text()).toBe(200);
  const order = await issued.json();
  expect(order.deliveryTerm).toEqual(record.deliveryTerm);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/p/${projectId}/purchasing/orders?order=${order.id}`);
  const savedTerms = page.getByText(terms, { exact: true });
  await savedTerms.scrollIntoViewIfNeeded();
  await expect(savedTerms).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.screenshot({
    path: testInfo.outputPath("released-delivery-terms-390.png"),
  });
});
