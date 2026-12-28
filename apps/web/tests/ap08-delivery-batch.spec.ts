import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesDeliveryBatch } from "../../../packages/schemas/src/sales-delivery-batch";
import { salesOrderListTable } from "../../../packages/studio/src/sales-order-list";
import type { StudioTableLayout } from "../../../packages/studio/src/table";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const { positionProjectId: id, positions } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as { positionProjectId: string; positions: { customerId: string } };
  const api = `/api/projects/${id}`;
  return {
    api,
    orders: `/p/${id}/sales/orders`,
    sales: `${api}/finance/sales`,
    batches: `${api}/finance/sales/delivery-batches`,
    customerId: positions.customerId,
  };
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

function post(page: Page, url: string, data: object) {
  return page.request.post(url, {
    headers: { origin: new URL(page.url()).origin },
    data,
  });
}

async function seed(page: Page) {
  const { api, customerId, sales } = fixture();
  const stock = await body<{ id: string }>(
    await post(page, `${api}/inventory/items`, {
      sku: `AP13-${randomUUID().slice(0, 8).toUpperCase()}`,
      variant: "Synthetic batch position",
      unit: "piece",
      location: "AP08 assembly",
    }),
  );
  async function stockIn(delta: number) {
    await body(
      await post(page, `${api}/inventory/items/${stock.id}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta,
        reason: "Synthetic AP08.13 receipt",
      }),
    );
  }
  await stockIn(4);
  const draft = await body<{ id: string; version: number }>(
    await post(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "14 Synthetic Dispatch Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic dispatch batch order",
          itemId: stock.id,
          unit: "piece",
          quantity: 4,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const path = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview`),
  );
  const order = await body<{ id: string; externalKey: string }>(
    await post(page, `${path}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  return { ...order, path, stockIn };
}

const dialog = (page: Page) => page.getByTestId("sales-delivery-batch");
const row = (page: Page, orderId: string) =>
  dialog(page).locator(
    `[data-testid="sales-delivery-batch-entry"][data-order-id="${orderId}"]`,
  );

function button(page: Page, name: string) {
  return dialog(page).getByRole("button", { name, exact: true });
}

async function filter(page: Page, query: string) {
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(query);
  await search.press("Enter");
}

async function mark(page: Page, reference: string) {
  await filter(page, reference);
  await page
    .getByRole("checkbox", { name: `Select order ${reference}`, exact: true })
    .check();
}

async function readOrder(page: Page, path: string) {
  return body<{
    status: string;
    deliveries: Array<{ id: string }>;
    lines: Array<{ delivered: number; outstanding: number }>;
  }>(await page.request.get(path));
}

async function preview(page: Page) {
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === fixture().batches &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Preview selected deliveries", exact: true })
    .click();
  return body<SalesDeliveryBatch>(await response);
}

async function reopen(page: Page, id: string) {
  await page.reload();
  await page
    .getByRole("button", { name: "Delivery batch history", exact: true })
    .click();
  await dialog(page)
    .locator(`[data-testid="sales-delivery-batch-run"][data-batch-id="${id}"]`)
    .click();
}

test("keeps explicit off-screen selection, books each order separately and retries one blocked row", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const a = await seed(page);
  const b = await seed(page);
  const c = await seed(page);
  await page.goto(fixture().orders);
  for (const order of [a, b, c]) await mark(page, order.externalKey);
  const selection = page.getByTestId("sales-order-selection");
  await expect(
    selection.getByText("3 selected", { exact: true }),
  ).toBeVisible();
  await expect(
    selection.getByText("2 outside this view", { exact: true }),
  ).toBeVisible();

  const prepared = await preview(page);
  expect(prepared.entries).toHaveLength(3);
  expect(prepared.entries).toEqual(
    expect.arrayContaining(
      [a, b, c].map(({ id }) =>
        expect.objectContaining({
          orderId: id,
          status: "ready",
          preview: expect.objectContaining({
            lines: [expect.objectContaining({ quantity: 4 })],
          }),
        }),
      ),
    ),
  );
  for (const order of [a, b, c])
    expect((await readOrder(page, order.path)).deliveries).toEqual([]);
  const firstReview = row(page, a.id);
  const position = firstReview.getByText("Synthetic batch position", {
    exact: true,
  });
  const positionReview = firstReview
    .locator("summary")
    .filter({ hasText: "Review delivery positions (1)" });
  await expect(
    firstReview.getByText("Deliver now", { exact: true }).first(),
  ).toBeVisible();
  await expect(position).toBeHidden();
  await positionReview.press("Enter");
  await expect(position).toBeVisible();
  await positionReview.press("Enter");
  await expect(position).toBeHidden();
  await c.stockIn(1);
  // One deliberate acknowledgement for three orders, with no navigation from the list.
  const listUrl = page.url();
  const confirmation = page.waitForRequest((request) => new URL(request.url()).pathname === `${fixture().batches}/${prepared.id}/confirm`);
  await button(page, "Book selected deliveries").click();
  expect((await confirmation).postDataJSON()).toMatchObject({
    confirmed: true, entries: [a, b, c].map(({ id: orderId }) => ({ orderId })),
  });
  expect(page.url()).toBe(listUrl);
  for (const order of [a, b]) {
    await expect(
      row(page, order.id).getByText("Booked", { exact: true }),
    ).toBeVisible();
    const { deliveries } = await readOrder(page, order.path);
    expect(deliveries).toHaveLength(1);
    await expect(
      row(page, order.id).getByRole("link", {
        name: "Open delivery note",
        exact: true,
      }),
    ).toHaveAttribute(
      "href",
      new RegExp(`kind=delivery&id=${deliveries[0]!.id}$`, "u"),
    );
  }
  await expect(
    row(page, c.id).getByText("Failed", { exact: true }),
  ).toBeVisible();
  expect((await readOrder(page, c.path)).deliveries).toEqual([]);

  await reopen(page, prepared.id);
  for (const order of [a, b]) {
    await expect(
      row(page, order.id).getByText("Booked", { exact: true }),
    ).toBeVisible();
    await expect(
      row(page, order.id).getByRole("button", {
        name: "Preview retry",
        exact: true,
      }),
    ).toHaveCount(0);
  }
  const retry = row(page, c.id);
  await retry
    .getByRole("button", { name: "Preview retry", exact: true })
    .click();
  await expect(retry.getByText("Ready to book", { exact: true })).toBeVisible();
  expect((await readOrder(page, c.path)).deliveries).toEqual([]);
  await retry.getByRole("button", { name: "Book retry", exact: true }).click();
  await expect(retry.getByText("Booked", { exact: true })).toBeVisible();
  for (const order of [a, b, c]) {
    const actual = await readOrder(page, order.path);
    expect(actual.deliveries).toHaveLength(1);
    expect(actual).toMatchObject({
      status: "closed",
      lines: [{ delivered: 4, outstanding: 0 }],
    });
  }
  const stored = await body<SalesDeliveryBatch>(
    await page.request.get(`${fixture().batches}/${prepared.id}`),
  );
  expect(stored.entries.map(({ status }) => status)).toEqual([
    "succeeded",
    "succeeded",
    "succeeded",
  ]);
});

test("previews invoice drafts from a mixed selection and opens the stored draft", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const billed = await seed(page);
  const open = await seed(page);
  const order = await body<{ lines: { id: string }[] }>(await page.request.get(billed.path));
  const proposal = { deliveredOn: new Date().toISOString().slice(0, 10), lines: [{ lineId: order.lines[0]!.id, quantity: 4 }] };
  const reviewed = await body<{ approvalHash: string }>(await post(page, `${billed.path}/delivery-assistant/preview`, proposal));
  await body(await post(page, `${billed.path}/delivery-assistant/book`, {
    ...proposal, approvalHash: reviewed.approvalHash, confirmed: true, externalKey: randomUUID(),
  }));
  await page.goto(fixture().orders);
  for (const order of [billed, open]) await mark(page, order.externalKey);
  const previousURL = page.url();
  await page.getByRole("button", { name: "Create invoice drafts", exact: true }).click();
  const invoiceBatch = page.getByRole("dialog", { name: "Create invoice drafts" });
  await expect(invoiceBatch.getByText("Ineligible", { exact: true })).toBeVisible();
  await invoiceBatch.getByRole("button", { name: "Confirm 1 item", exact: true }).click();
  await expect(invoiceBatch.getByRole("link", { name: "Open draft" })).toHaveAttribute("href", /kind=invoice&mode=draft&id=/);
  expect(page.url()).toBe(previousURL);
});

test("recovers a lost batch confirmation from the server after a reload", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(120_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const a = await seed(page);
  const b = await seed(page);
  await page.goto(fixture().orders);
  await mark(page, a.externalKey);
  await mark(page, b.externalKey);
  const batch = await preview(page);
  const target = `**${fixture().batches}/${batch.id}/confirm`;
  let bookRequests = 0;
  await page.route(target, async (route) => {
    bookRequests += 1;
    const committed = await route.fetch();
    expect(committed.status()).toBe(200);
    await route.abort("failed");
  });
  await button(page, "Book selected deliveries").click();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await reopen(page, batch.id);
  for (const order of [a, b]) {
    const restored = row(page, order.id);
    await expect(restored.getByText("Booked", { exact: true })).toBeVisible();
    await expect(restored.getByRole("button", { name: "Preview retry", exact: true })).toHaveCount(0);
  }
  expect(bookRequests).toBe(1);
  expect((await readOrder(page, b.path)).deliveries).toHaveLength(1);

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 960 });
    await expect(dialog(page)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
    if (width === 390 || width === 2560)
      await page.screenshot({
        path: testInfo.outputPath(`delivery-batch-${width}.png`),
        animations: "disabled",
      });
  }
});

test("retains marked order identities across server pages and an active layout profile", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await page.goto(`/p/${projectId}/sales/orders?erpView=sales-orders`);
  const table = page.getByTestId("sales-orders-table");
  const sort = table.getByRole("columnheader", { name: "Order", exact: true });
  await expect(sort).toBeVisible();
  if ((await sort.getAttribute("aria-sort")) !== "ascending")
    await sort.getByRole("button").click();
  await expect(sort).toHaveAttribute("aria-sort", "ascending");
  await table
    .getByRole("checkbox", { name: "Select order AP08-ORDER-001", exact: true })
    .check();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await table
    .getByRole("checkbox", { name: "Select order AP08-ORDER-028", exact: true })
    .check();
  const selection = page.getByTestId("sales-order-selection");
  await expect(
    selection.getByText("2 selected", { exact: true }),
  ).toBeVisible();
  await expect(
    selection.getByText("1 outside this view", { exact: true }),
  ).toBeVisible();

  const configuration: StudioTableLayout = structuredClone(
    salesOrderListTable.standardLayout,
  );
  const numberColumn = configuration.columns.find(
    ({ id }) => id === "orderNumber",
  );
  if (!numberColumn) throw new Error("Missing registered order number");
  numberColumn.pin = "left";
  const profiles = `/api/projects/${projectId}/studio/profiles`;
  const created = await body<{ id: string; revision: number }>(
    await post(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "Synthetic dispatch order layout",
        selectable: true,
        views: [
          {
            viewKey: salesOrderListTable.viewKey,
            kind: "table",
            source: "configuration",
            configuration,
          },
        ],
      },
    }),
  );
  const path = `${profiles}/${created.id}`;
  const published = await body<{ revision: number }>(
    await post(page, `${path}/publish`, { expectedRevision: created.revision }),
  );
  async function pickProfile(id: string) {
    await page
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Layout profile",
      exact: true,
    });
    const choices = picker.getByLabel("Available profiles", { exact: true });
    await choices.selectOption(id);
    await picker
      .getByRole("button", { name: "Apply profile", exact: true })
      .click();
    await expect(picker).toHaveCount(0);
  }
  try {
    await pickProfile(created.id);
    await expect(sort).toHaveAttribute("data-studio-pin", "left");
    await expect(
      selection.getByText("2 selected", { exact: true }),
    ).toBeVisible();
    await expect(
      selection.getByRole("button", {
        name: "Preview selected deliveries",
        exact: true,
      }),
    ).toBeEnabled();
    await pickProfile("");
    await expect(sort).not.toHaveAttribute("data-studio-pin", "left");
    await expect(
      selection.getByText("2 selected", { exact: true }),
    ).toBeVisible();
    await selection
      .getByRole("button", { name: "Clear selection", exact: true })
      .click();
    await expect(
      selection.getByText("2 selected", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await body(
      await post(page, `${path}/archive`, {
        expectedRevision: published.revision,
      }),
    );
  }
});

test("restores an uncommitted batch as ready and safely confirms it again", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const a = await seed(page);
  const b = await seed(page);
  await page.goto(fixture().orders);
  await mark(page, a.externalKey);
  await mark(page, b.externalKey);
  const batch = await preview(page);
  const target = `**${fixture().batches}/${batch.id}/confirm`;
  await page.route(target, (route) => route.abort("failed"));
  await button(page, "Book selected deliveries").click();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  expect((await readOrder(page, b.path)).deliveries).toEqual([]);

  await reopen(page, batch.id);
  for (const order of [a, b]) {
    const restored = row(page, order.id);
    await expect(restored.getByText("Ready to book", { exact: true })).toBeVisible();
    await expect(restored.getByRole("button", { name: "Preview retry", exact: true })).toHaveCount(0);
  }
  await page.unroute(target);
  await button(page, "Book selected deliveries").click();
  await expect(row(page, b.id).getByText("Booked", { exact: true })).toBeVisible();
  for (const order of [a, b]) {
    await expect(row(page, order.id).getByText("Booked", { exact: true })).toBeVisible();
    expect((await readOrder(page, order.path)).deliveries).toHaveLength(1);
  }
});
