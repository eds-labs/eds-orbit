import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED),
  "needs the isolated AP08 Sales fixture",
);

function fixture() {
  const { positionProjectId, positions } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    positionProjectId: string;
    positions: { customerId: string };
  };
  const root = `/p/${positionProjectId}/sales`;
  const api = `/api/projects/${positionProjectId}`;
  return {
    root,
    inventory: `${api}/inventory`,
    base: `${api}/finance/sales`,
    ...positions,
  };
}

type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string }>;
};

async function inventoryWrite<T>(
  page: Page,
  path: string,
  data: object,
  method = "POST",
): Promise<T> {
  const response = await page.request.fetch(fixture().inventory + path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(
    200,
  );
  return response.json();
}

function itemPicker(editor: Locator, row: number) {
  return positionLine(editor, row).getByRole("combobox", {
    name: "Item or service",
    exact: true,
  });
}

function savedAt(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );
}

test("saves and reopens master article references in orders and offers regardless of stock", async ({
  page,
}) => {
  const { root, inventory, base, customerId } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  const suffix = randomUUID().slice(0, 8);
  await signIn(page);
  const create = (sku: string, name: string, fields: object = {}) =>
    inventoryWrite<Article>(page, "/articles", {
      sku: `UX10-${sku}-${suffix}`,
      name,
      baseUnitCode: "piece",
      activate: true,
      ...fields,
    });
  const taxClass = await inventoryWrite<{ id: string }>(page, "/tax-classes", {
    code: `UX10-${suffix}`,
    name: "Synthetic common set tax class",
  });
  const unassigned = await create(
    "UNASSIGNED",
    "Mounting bracket without location",
    { master: { taxClassId: taxClass.id } },
  );
  expect(unassigned.positions).toEqual([]);
  const empty = await create("ZERO", "Zero-stock mounting plate", {
    location: "AP08 Berlin",
  });
  expect(empty.positions).toHaveLength(1);
  const available = await create("AVAILABLE", "Available steel fastener", {
    location: "AP08 Berlin",
  });
  await inventoryWrite(page, `/items/${available.positions[0]!.id}/movements`, {
    externalKey: `ux10-browser-receipt-${suffix}`,
    kind: "receipt",
    delta: 12,
    reason: "Synthetic catalogue acceptance",
  });
  const service = await create("SERVICE", "Installation service", {
    baseUnitCode: "h",
    master: { articleType: "service", stockMode: "none" },
  });
  const blocked = await create("BLOCKED", "Article blocked for sale", {
    master: { salesEnabled: false },
  });
  const set = await create("SET", "Unallocated workshop kit", {
    activate: false,
    master: { articleType: "bundle", taxClassId: taxClass.id },
  });
  const bom = `/articles/${set.id}/bom`;
  const draft = await inventoryWrite<BomView>(
    page,
    bom,
    {
      description: null,
      validUntil: null,
      components: [
        {
          articleId: unassigned.id,
          quantity: "2",
          unitCode: "piece",
          note: null,
        },
      ],
    },
    "PUT",
  );
  await inventoryWrite(page, `${bom}/activate`, {
    version: draft.versions[0]!.revision,
  });
  await inventoryWrite(page, `/articles/${set.id}/lifecycle`, {
    target: "active",
    version: set.version,
  });

  const expected = [
    { article: unassigned, type: "article", code: "UNASSIGNED" },
    { article: empty, type: "article", code: "ZERO" },
    { article: available, type: "article", code: "AVAILABLE" },
    { article: service, type: "article", code: "SERVICE" },
    { article: set, type: "bundle", code: "SET" },
  ];
  async function fillLines(editor: Locator, isOffer: boolean) {
    for (const [index, { article, type, code }] of expected.entries()) {
      if (index > 0)
        await editor
          .getByRole("button", {
            name: isOffer ? "Add line" : "Add manual line",
            exact: true,
          })
          .click();
      const line = positionLine(editor, index + 1);
      if (index > 0) {
        const description = isOffer ? "Service / description" : "Description";
        await expect(
          line.getByLabel(description, { exact: true }),
        ).toBeFocused();
      }
      const picker = itemPicker(editor, index + 1);
      const value = `${type}:${article.id}`;
      const sku = `UX10-${code}-${suffix}`;
      if (index === 0) await picker.press("F2");
      await picker.fill(sku);
      const option = page.locator(`[role="option"][data-choice-id="${value}"]`);
      await expect(option).toBeVisible();
      if (index === 0) {
        await picker.press("ArrowDown");
        await picker.press("Enter");
      } else {
        await option.click();
      }
      await expect(picker).toHaveValue(new RegExp(sku));
      if (isOffer) {
        await expect(
          line.getByLabel("Item name on document", { exact: true }),
        ).not.toHaveValue("");
      }
      await line.getByLabel("Quantity", { exact: true }).fill("1");
      await line.getByLabel("Net unit price", { exact: true }).fill("10.00");
      if (isOffer) {
        await line.getByLabel("Discount (%)", { exact: true }).fill("0");
        await openPositionDetails(line);
        await line.getByLabel("Tax rate (%)", { exact: true }).fill("0");
      }
    }
  }

  await page.goto(`${root}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const order = page.getByTestId("sales-order-draft");
  await chooseSalesCustomer(
    order.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(order);
  for (const [label, value] of Object.entries({
    Street: "Synthetic acceptance street",
    "Postal code": "10115",
    City: "Berlin",
    "Country code": "DE",
  })) {
    await order.getByLabel(label, { exact: true }).fill(value);
  }
  await revealDraftPositions(page);
  const blockedPicker = itemPicker(order, 1);
  await blockedPicker.fill(`UX10-BLOCKED-${suffix}`);
  await expect(
    order.getByText("No matching items.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(`[role="option"][data-choice-id="article:${blocked.id}"]`),
  ).toHaveCount(0);
  await fillLines(order, false);
  if (process.env.E2E_AP08_CATALOG_SCREENSHOTS === "1") {
    await itemPicker(order, 1).press("F2");
    await itemPicker(order, 1).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: ".runtime/ap08-ux10/browser/order-catalog-1440.png",
    });
  }
  const orderSaved = savedAt(page, `${base}/order-drafts`);
  await order.getByRole("button", { name: "Save draft", exact: true }).click();
  const orderResponse = await orderSaved;
  expect(orderResponse.status(), await orderResponse.text()).toBe(200);
  const saved = (await orderResponse.json()) as SalesOrderDraftView;
  const persisted = await page.request.get(`${base}/order-drafts/${saved.id}`);
  const orderLinesSaved = ((await persisted.json()) as SalesOrderDraftView)
    .lines;
  expect(orderLinesSaved.map(({ articleId }) => articleId)).toEqual(
    expected.map(({ article }) => article.id),
  );
  expect(
    orderLinesSaved.every(({ itemId, setLocation }) => !itemId && !setLocation),
  ).toBe(true);
  await page.goto(`${root}/record?kind=order&mode=edit&id=${saved.id}`);
  await revealDraftPositions(page);
  for (const [index, { code }] of expected.entries()) {
    await expect(itemPicker(order, index + 1)).toHaveValue(
      new RegExp(`UX10-${code}-${suffix}`),
    );
  }

  await page.goto(`${root}?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).press("Enter");
  const offer = page.getByRole("form", { name: "offer", exact: true });
  const recipient = `AP08 Stock Catalog ${suffix}`;
  await chooseSalesCustomer(
    offer.getByRole("combobox", { name: "Customer", exact: true }),
    `customer:${customerId}`,
  );
  await offer.getByLabel("Recipient name", { exact: true }).fill(recipient);
  await offer
    .getByLabel("Billing address", { exact: true })
    .fill("Acceptance Road, Berlin");
  await offer.getByLabel("Country code", { exact: true }).fill("DE");
  await fillLines(offer, true);
  const offerSaved = savedAt(page, `${base}/offers`);
  await offer.getByRole("button", { name: "Save offer", exact: true }).click();
  const offerResponse = await offerSaved;
  expect(offerResponse.status(), await offerResponse.text()).toBe(200);
  const offerLines = (await offerResponse.json()).snapshot.lines as Array<{
    articleId: string | null;
    itemId: string | null;
    setLocation?: string;
  }>;
  expect(offerLines.map(({ articleId }) => articleId)).toEqual(
    expected.map(({ article }) => article.id),
  );
  expect(
    offerLines.every(({ itemId, setLocation }) => !itemId && !setLocation),
  ).toBe(true);
  const reopened = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: `${recipient} · B2B · EUR`,
      exact: true,
    }),
  });
  await reopened.getByText("Edit offer draft", { exact: true }).press("Enter");
  const revision = reopened.getByRole("form", {
    name: "Edit offer draft",
    exact: true,
  });
  for (const [index, { code }] of expected.entries()) {
    await expect(itemPicker(revision, index + 1)).toHaveValue(
      new RegExp(`UX10-${code}-${suffix}`),
    );
  }
  if (process.env.E2E_AP08_CATALOG_SCREENSHOTS === "1") {
    await page.setViewportSize({ width: 390, height: 900 });
    await itemPicker(revision, 1).press("F2");
    await itemPicker(revision, 1).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: ".runtime/ap08-ux10/browser/offer-catalog-390.png",
    });
  }
  const masterAfter = await page.request.get(
    `${inventory}/articles/${unassigned.id}`,
  );
  expect((await masterAfter.json()).positions).toEqual([]);
});

for (const kind of ["order", "offer"] as const) {
  test(`distinguishes loading, load failure and an empty catalog in the ${kind} editor`, async ({
    page,
  }) => {
    const { root, base } = fixture();
    const { promise: waitForFailure, resolve: failCatalog } =
      Promise.withResolvers<void>();
    let retrying = false;
    await page.route(
      (url) =>
        url.pathname === `${base}/line-catalog/search` &&
        url.searchParams.get("q") === "missing",
      async (route) => {
        if (!retrying) {
          await waitForFailure;
          await route.fulfill({
            status: 500,
            json: { error: { code: "REQUEST_FAILED" } },
          });
          return;
        }
        await route.fallback();
      },
    );
    await signIn(page);
    let editor: Locator;
    if (kind === "order") {
      await page.goto(`${root}/orders`);
      await page.getByRole("link", { name: "New order", exact: true }).click();
      await revealDraftPositions(page);
      editor = page.getByTestId("sales-order-draft");
    } else {
      await page.goto(`${root}?erpView=sales-operations`);
      await page.getByText("Create offer", { exact: true }).press("Enter");
      editor = page.getByRole("form", { name: "offer", exact: true });
    }
    const picker = itemPicker(editor, 1);
    const line = positionLine(editor);
    const loading = line.getByText("Searching…", { exact: true });
    const noMatches = line.getByText("No matching items.", { exact: true });
    await picker.press("F2");
    await picker.fill("missing");
    await expect(loading).toBeVisible();
    await expect(noMatches).toHaveCount(0);
    failCatalog();
    await expect(
      line.getByText("Could not load search results.", { exact: true }),
    ).toBeVisible();
    await expect(noMatches).toHaveCount(0);
    retrying = true;
    await line.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(noMatches).toBeVisible();
  });
}
