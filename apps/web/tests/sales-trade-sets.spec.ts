import { chooseSalesCustomerByName } from "./ap08-search-helpers";
import { existsSync, readFileSync } from "node:fs";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import { revealDocumentActions } from "./ap08-header-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory, CRM, Sales and Logistics modules",
);

type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string; location: string }>;
};

async function write<T>(
  page: Page,
  method: "POST" | "PUT",
  url: string,
  data: object,
): Promise<T> {
  const response = await page.request.fetch(url, {
    method,
    data,
    headers: { origin: new URL(page.url()).origin },
  });
  expect(
    response.status(),
    method + " " + url + " " + (await response.text()),
  ).toBe(200);
  return response.json();
}

test("sells, picks, delivers and partially cancels a whole trade set", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = "/p/" + projectId;
  const api = "/api/projects/" + projectId;
  const inventory = api + "/inventory";
  const suffix = Date.now().toString();
  const partName = "Synthetic set filter";
  const partSku = "SET-FILTER-" + suffix;
  const bundleName = "Synthetic sales set " + suffix;
  const bundleSku = "SET-SALE-" + suffix;
  const location = "Sales bundle warehouse " + suffix;
  const customer = "Synthetic buyer " + suffix;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const partner = await write<{ id: string }>(
    page,
    "POST",
    api + "/crm/counterparties",
    {
      name: customer,
      roles: ["customer"],
    },
  );
  await write(page, "POST", api + "/crm/clients/import", {
    csv:
      "externalKey,company,counterpartyId,contact,email\n" +
      [
        suffix,
        customer,
        partner.id,
        "Synthetic buyer",
        suffix + "@example.invalid",
      ].join(","),
    confirm: true,
  });
  const classification = await write<{ id: string }>(
    page,
    "POST",
    inventory + "/tax-classes",
    {
      code: "SET-" + suffix,
      name: "Synthetic common set tax class",
    },
  );
  const component = await write<Article>(
    page,
    "POST",
    inventory + "/articles",
    {
      sku: partSku,
      name: partName,
      baseUnitCode: "piece",
      location,
      activate: true,
      master: { taxClassId: classification.id, salesEnabled: false },
    },
  );
  await write(
    page,
    "POST",
    inventory + "/items/" + component.positions[0]!.id + "/movements",
    {
      externalKey: "test-receipt-" + suffix,
      kind: "receipt",
      delta: 10,
      reason: "Synthetic component stock",
    },
  );
  const bundle = await write<Article>(page, "POST", inventory + "/articles", {
    sku: bundleSku,
    name: bundleName,
    baseUnitCode: "piece",
    master: { articleType: "bundle", taxClassId: classification.id },
  });
  const bom = inventory + "/articles/" + bundle.id + "/bom";
  const draft = await write<BomView>(page, "PUT", bom, {
    description: null,
    validUntil: null,
    components: [
      { articleId: component.id, quantity: "2", unitCode: "piece", note: null },
    ],
  });
  await write(page, "POST", bom + "/activate", {
    version: draft.versions[0]!.revision,
  });
  await write(
    page,
    "POST",
    inventory + "/articles/" + bundle.id + "/lifecycle",
    {
      target: "active",
      version: bundle.version,
    },
  );

  await page.goto(path + "/sales?erpView=sales-operations");
  await page.getByText("Create offer", { exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomerByName(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customer,
  );
  await form.getByLabel("Recipient name", { exact: true }).fill(customer);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Example Road, Test City");
  await form.getByLabel("Country code", { exact: true }).fill("DE");
  await form
    .getByRole("combobox", { name: "Item or service", exact: true })
    .fill(bundleSku);
  await page
    .getByRole("listbox")
    .getByRole("option", { name: new RegExp(bundleSku) })
    .click();
  await openPositionDetails(positionLine(form));
  await form
    .getByRole("combobox", { name: "Bundle location", exact: true })
    .selectOption(location);
  await expect(
    form.getByLabel("Item name on document", { exact: true }),
  ).toHaveValue(bundleName);
  await form.getByLabel("Quantity", { exact: true }).fill("3");
  await form.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  await form.getByRole("button", { name: "Save offer", exact: true }).click();

  const quote = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: customer + " · B2B · EUR",
      exact: true,
    }),
  });
  await expect(
    quote.getByRole("listitem").filter({ hasText: "3 piece × " + bundleName }),
  ).toBeVisible();
  await expect(quote.getByText(partName, { exact: true })).toHaveCount(0);
  await quote
    .getByRole("button", { name: "Release offer", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Release offer", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await quote.getByRole("checkbox").check();
  await quote
    .getByRole("button", { name: "Record acceptance", exact: true })
    .click();
  await quote
    .getByRole("button", { name: "Create order", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Create order", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();

  const order = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: bundleName, exact: true }),
  });
  const safetyProfile = await write<{ id: string }>(
    page,
    "POST",
    inventory + "/safety-profiles",
    {
      key: "set-history-" + suffix,
      label: "Historical set component check",
      baseVersion: null,
      channel: "internal",
      market: "DE",
      language: "en",
      rules: ["identity"],
      warningLanguages: [],
      requireGtin: false,
      requireModel: false,
      includeComponents: true,
    },
  );
  await order
    .getByRole("link", {
      name: "Assess product safety using this order line",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(
    new RegExp("/inventory/articles/" + bundle.id + "\\?safetyOrderLineId="),
  );
  await expect(
    page.getByText(
      /^This current assessment uses the component identities stored with the order line/,
    ),
  ).toBeVisible();
  await page
    .getByLabel("Assessment profile", { exact: true })
    .selectOption(safetyProfile.id);
  await page
    .getByRole("button", { name: "Assess current data", exact: true })
    .click();
  await expect(page.getByText(/^Bill of materials version 1/)).toBeVisible();
  const sources = page.getByText("Set components assessed separately", {
    exact: true,
  });
  await sources.click();
  await expect(sources.locator("..")).toContainText(partName);
  await page.goto(path + "/sales?erpView=sales-operations");
  await order.getByText("Change bundle reservation", { exact: true }).click();
  await order.getByLabel("Sets to reserve", { exact: true }).fill("3");
  await order
    .getByRole("button", { name: "Save reservation", exact: true })
    .click();
  await expect(order.getByText(/Reserved 3 piece$/)).toBeVisible();

  await page.goto(path + "/logistics");
  const picking = page
    .getByText("Picking ·", { exact: false })
    .filter({ hasText: bundleName });
  await picking.click();
  await expect(
    page.getByText(partSku + " · " + partName + " · 6 piece", { exact: true }),
  ).toBeVisible();

  await page.goto(path + "/sales?erpView=sales-operations");
  await order.getByLabel("Quantity", { exact: true }).fill("1");
  await order.getByRole("button", { name: "Record", exact: true }).click();
  await expect(order.getByText(/Delivered: 1/)).toBeVisible();
  await page
    .locator("section")
    .filter({ has: order })
    .getByRole("link", { name: "Amend or cancel order", exact: true })
    .click();
  await revealDocumentActions(page, "Partial cancellation");
  await page
    .getByRole("button", { name: "Partial cancellation", exact: true })
    .click();
  const cancel = page.getByRole("dialog", {
    name: "Partial cancellation",
    exact: true,
  });
  await cancel
    .getByLabel("Change reason", { exact: true })
    .fill("Customer needs one fewer set");
  const line = cancel.getByRole("combobox", { name: "Line item", exact: true });
  await line.selectOption({ index: 1 });
  await expect(line.locator("option:checked")).toContainText(bundleName);
  await cancel.getByLabel("Quantity to cancel", { exact: true }).fill("1");
  await cancel
    .getByRole("button", { name: "Preview revision", exact: true })
    .click();
  const preview = cancel.getByTestId("sales-order-revision-preview");
  await expect(preview.getByText("Reservation released")).toBeVisible();
  await preview
    .getByRole("button", { name: "Approve revision", exact: true })
    .click();
  await expect(cancel).toHaveCount(0);
  await page.goBack();
  await expect(
    order.getByText(
      "Ordered: 3 piece · Delivered: 1 piece · Outstanding: 1 piece · Reserved 1 piece · Canceled 1 piece",
      { exact: true },
    ),
  ).toBeVisible();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(order.getByText(/Outstanding: 1/)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
});
