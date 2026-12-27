import { openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_QUICK_ACTION_SPACING !== "1" || !existsSync(SEED),
  "requires isolated ERP fixtures with Quick edit enabled",
);

async function expectActionInset(surface: Locator, action: Locator) {
  const page = action.page();
  const desktop = page.viewportSize()!;
  for (const width of [desktop.width, 390, 320]) {
    await page.setViewportSize({ width, height: desktop.height });
    await expect(surface).toHaveCSS("padding-inline-start", "12px");
    await expect(surface).toHaveCSS("padding-inline-end", "12px");
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport();
  }
  await page.setViewportSize(desktop);
}

async function createRecord(page: Page, path: string, data: object) {
  const response = await page.request.post(path, {
    headers: { origin: new URL(page.url()).origin },
    data,
  });
  expect(response.ok(), path).toBe(true);
  return (await response.json()) as { id: string };
}

test("insets ERP quick actions without padding the panel or tabs", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const root = "/p/" + projectId;
  const api = "/api/projects/" + projectId;
  const sku = "QUICK-SPACING-" + randomUUID().slice(0, 8);
  const partnerName = sku + " business";
  await signIn(page);
  await createRecord(page, api + "/inventory/articles", {
    sku,
    name: sku,
    baseUnitCode: "piece",
    activate: true,
  });
  const { id: partnerId } = await createRecord(page, api + "/crm/partners", {
    name: partnerName,
    kind: "business",
  });
  await createRecord(page, api + "/sales/customers", { partnerId });
  await createRecord(page, api + "/purchasing/suppliers", { partnerId });

  await page.goto(root + "/inventory?erpView=articles");
  const article = page.getByRole("button", {
    name: sku + " · " + sku,
    exact: true,
  });
  await expect(article).toBeVisible();
  await article.click();
  const articlePane = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  const articleBody = articlePane.getByRole("group", {
    name: "Article quick details",
    exact: true,
  });
  const openArticle = articleBody.getByRole("link", {
    name: "Open article details",
    exact: true,
  });
  const saveArticle = articleBody.getByRole("button", {
    name: "Save changes",
    exact: true,
  });
  const articleActions = articleBody.getByRole("group", { name: "Article actions" });
  await expectActionInset(articleActions, openArticle);
  await expect(articleActions).toHaveCSS("padding-block-start", "12px");
  await expect(
    articleActions.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await expect(saveArticle).toBeDisabled();
  await expect(articleBody).toHaveCSS("padding-inline-start", "0px");
  await expect(page.getByRole("row").filter({ has: article })).toBeVisible();
  await openArticleQuickLayoutOptions(articlePane);
  const standardSections = articleBody.getByRole("button", {
    name: "Open standard sections",
  });
  if (await standardSections.isVisible()) await standardSections.click();
  const stockTab = articleBody.getByRole("tab", { name: "Stock", exact: true });
  await stockTab.click();
  await expect(stockTab).toHaveAttribute("aria-selected", "true");
  await expect(
    articleBody
      .getByRole("tablist", { name: "Article sections" })
      .locator(".."),
  ).toHaveCSS("padding-inline-start", "8px");

  await page.goto(root + "/sales/customers");
  const customer = page.getByRole("button", { name: partnerName, exact: true });
  await customer.click();
  const customerPane = page.getByRole("region", {
    name: "Customer quick edit",
    exact: true,
  });
  const openCustomer = customerPane.getByRole("button", {
    name: "Full record",
    exact: true,
  });
  await expectActionInset(
    customerPane.locator(":scope > header"),
    openCustomer,
  );
  await expect(page.getByRole("row").filter({ has: customer })).toBeVisible();
  const documents = customerPane.getByRole("tab", {
    name: "Documents",
    exact: true,
  });
  await documents.click();
  await expect(documents).toHaveAttribute("aria-selected", "true");

  await page.goto(root + "/purchasing?erpView=suppliers");
  const supplier = page.getByRole("button", { name: partnerName, exact: true });
  await supplier.click();
  const supplierPane = page.getByRole("region", {
    name: "Supplier quick edit",
    exact: true,
  });
  const openSupplier = supplierPane.getByRole("button", {
    name: "Open full view",
    exact: true,
  });
  await expectActionInset(openSupplier.locator(".."), openSupplier);
  await expect(openSupplier.locator("..")).toHaveCSS(
    "padding-block-start",
    "12px",
  );
  await expect(
    supplierPane.getByRole("group", { name: "Supplier quick edit" }),
  ).toHaveCSS("padding-inline-start", "0px");
  await expect(page.getByRole("row").filter({ has: supplier })).toBeVisible();
  const sources = supplierPane.getByRole("tab", {
    name: "Sources",
    exact: true,
  });
  await sources.click();
  await expect(sources).toHaveAttribute("aria-selected", "true");
});
