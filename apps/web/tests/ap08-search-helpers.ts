import { openPositionDetails } from "./ap08-position-helpers";
import { body } from "./ap08-invoice-helpers";
import { expect, type Locator } from "./fixtures";

function salesPath(locator: Locator) {
  const match = new URL(locator.page().url()).pathname.match(
    /^\/p\/([^/]+)\/sales(?:\/|$)/u,
  );
  if (!match)
    throw new Error(
      "Open a project Sales route before choosing a master record",
    );
  return `/api/projects/${match[1]}/finance/sales`;
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function nativeCustomerName(field: Locator, customerId: string) {
  const response = await field
    .page()
    .request.get(
      `${salesPath(field)}/customer-search?${new URLSearchParams({ customerId })}`,
    );
  const { items } = await body<{ items: Array<{ name: string }> }>(response);
  expect(items).toHaveLength(1);
  return items[0]!.name;
}

export async function expectSalesCustomer(field: Locator, customerId: string) {
  await expect(field).toHaveValue(
    new RegExp(
      `^${escapeRegExp(await nativeCustomerName(field, customerId))}(?: · |$)`,
      "u",
    ),
  );
}

export async function chooseSalesCustomer(field: Locator, id: string) {
  const customerId = id.replace(/^customer:/u, "");
  const name = await nativeCustomerName(field, customerId);
  await field.fill(name);
  await field
    .page()
    .locator(`[role="option"][data-choice-id="customer:${customerId}"]`)
    .click();
  await expect(field).toHaveValue(
    new RegExp(`^${escapeRegExp(name)}(?: · |$)`, "u"),
  );
}

export async function chooseSalesCustomerByName(field: Locator, name: string) {
  await field.fill(name);
  await field
    .page()
    .getByRole("listbox")
    .getByRole("option", {
      name: new RegExp(`^${escapeRegExp(name)}(?:\\s|$)`, "iu"),
    })
    .click();
}

export async function chooseSalesStockPosition(line: Locator, itemId: string) {
  const response = await line
    .page()
    .request.get(
      `${salesPath(line)}/line-catalog/references?${new URLSearchParams({ itemId })}`,
    );
  const { items } = await body<{
    items: Array<{ id: string; sku: string; articleId: string }>;
  }>(response);
  const position = items.find(({ id }) => id === itemId);
  if (!position)
    throw new Error(`Fixture stock position ${itemId} was not found`);
  const field = line.getByRole("combobox", {
    name: "Item or service",
    exact: true,
  });
  await field.fill(position.sku);
  await line
    .page()
    .locator(`[role="option"][data-choice-id="article:${position.articleId}"]`)
    .click();
  await openPositionDetails(line);
  await line
    .getByRole("button", { name: "Choose stock position", exact: true })
    .click();
  await line
    .getByRole("combobox", { name: "Stock position", exact: true })
    .selectOption(`stock:${itemId}`);
}
