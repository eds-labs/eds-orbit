import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and purchasable article fixture",
);

test("validates quantities and reopens the selected tier in a purchase draft", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const supplierName = `AP02 Draft Vendor ${Date.now()}`;
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(api + path, {
      headers: { origin },
      data,
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const partner = await create("/crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const result = await page.request.get(
    `${api}/purchasing/articles?q=AP02-SOURCE-ARTICLE`,
  );
  expect(result.status()).toBe(200);
  const [article] = (await result.json()).items;
  expect(article.sku).toBe("AP02-SOURCE-ARTICLE");
  const source = await create(`/purchasing/suppliers/${supplier.id}/sources`, {
    articleId: article.id,
    supplierSku: "000DRAFT-BROWSER",
  });
  await create(
    `/purchasing/suppliers/${supplier.id}/sources/${source.id}/prices`,
    {
      version: source.version,
      unitCode: "piece",
      currency: "EUR",
      net: "23.450001",
      validFrom: "2026-01-01",
      conditions: {
        minOrderQuantity: "2",
        orderMultiple: "1",
        tiers: [{ minQuantity: "5", net: "20.444444" }],
      },
    },
  );
  await page.goto(`/p/${projectId}/purchasing`);
  const search = page.getByLabel("Find suppliers", { exact: true });
  await search.fill(supplierName);
  await search.press("Enter");
  await page.getByRole("button", { name: supplierName, exact: true }).click();
  await page.getByRole("tab", { name: "Sources", exact: true }).click();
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
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await draft
    .getByRole("combobox", { name: "Purchasing unit", exact: true })
    .selectOption("piece");
  await draft.getByLabel("Price date", { exact: true }).fill("2026-12-01");
  const quantity = draft.getByLabel("Quantity", { exact: true });
  const save = draft.getByRole("button", {
    name: "Save order draft",
    exact: true,
  });
  await expect(draft.getByText(/minimum order quantity/i)).toBeVisible();
  await expect(save).toBeDisabled();
  await quantity.fill("3");
  const baseQuote = draft.getByText("23.450001 EUR / piece", { exact: true });
  await expect(baseQuote).toBeVisible();
  await expect(save).toBeEnabled();
  await quantity.fill("4.5");
  await expect(draft.getByText(/multiple/i)).toBeVisible();
  await expect(baseQuote).toHaveCount(0);
  await expect(save).toBeDisabled();
  await quantity.fill("5");
  await expect(
    draft.getByText(/20\.444444 EUR \/ piece · Tier from 5\.000000 piece/),
  ).toBeVisible();
  await expect(baseQuote).toHaveCount(0);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/purchasing/order-drafts") &&
      response.request().method() === "POST",
  );
  await save.click();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(200);
  expect((await response.json()).lines).toMatchObject([
    {
      quantity: "5.000000",
      price: { net: "20.444444", appliedTierMinimum: "5.000000" },
    },
  ]);
  await expect(
    dialog.getByText("Order draft saved", { exact: true }),
  ).toBeVisible();
  const lineName = "AP02 Synthetic Purchasing Article · 5.000000 piece";
  const visibleLine = dialog.getByText(lineName, { exact: true });
  await visibleLine.scrollIntoViewIfNeeded();
  await expect(visibleLine).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("purchasing-order-draft-desktop.png"),
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  await dialog.getByRole("button", { name: /^Draft [0-9a-f]{8}$/ }).click();
  await expect(dialog.getByText(lineName, { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Tier from 5.000000 piece", { exact: true }),
  ).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await visibleLine.scrollIntoViewIfNeeded();
    await expect(visibleLine).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: testInfo.outputPath(`purchasing-order-draft-${width}.png`),
    });
  }
});
