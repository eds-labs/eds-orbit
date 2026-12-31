import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import type {
  SalesDeliveryBooking,
  SalesDeliveryPreview,
} from "../../../packages/schemas/src/sales-delivery-assistant";
import {
  salesDeliveryDetailStudioView,
  salesDeliveryFieldIds,
  salesDeliveryListTable,
  salesDeliveryQuickStudioView,
} from "../../../packages/studio/src/sales-deliveries";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import { revealDocumentActions } from "./ap08-header-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId,
    positions,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string };
  };
  return {
    api: `/api/projects/${id}`,
    other: `/api/projects/${projectId}`,
    root: `/p/${id}/sales`,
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

function requestHeaders(page: Page) {
  return { origin: new URL(page.url()).origin };
}

function post(page: Page, path: string, data: object) {
  return page.request.post(path, { headers: requestHeaders(page), data });
}

const assistant = (page: Page) => page.getByTestId("sales-delivery-assistant");
const responseFor = (page: Page, path: string) =>
  page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );

async function seed(page: Page, quantity = 10) {
  const { api, root, customerId } = fixture();
  const sales = `${api}/finance/sales`;
  const stock = await body<{ id: string }>(
    await post(page, `${api}/inventory/items`, {
      sku: `AP12-${randomUUID().slice(0, 8).toUpperCase()}`,
      variant: "Synthetic dispatch stock",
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
        reason: "Synthetic AP08.12 intake",
      }),
    );
  }
  await stockIn(6);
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
          description: "Synthetic dispatch position",
          itemId: stock.id,
          unit: "piece",
          quantity,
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
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await post(page, `${path}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  return {
    order,
    path,
    flow: `${path}/delivery-assistant`,
    stock,
    stockIn,
    root,
  };
}

async function inventory(page: Page, id: string) {
  const { api } = fixture();
  const result = await body<{
    items: Array<{ id: string; onHand: number; reserved: number }>;
  }>(await page.request.get(`${api}/inventory/items`));
  return result.items.find((row) => row.id === id);
}

test("books a standard delivery from the proposed quantity and reconciles the same request", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 900 });
  const { order, path, flow, stock, root } = await seed(page, 6);
  await page.goto(`${root}/record?kind=order&id=${order.id}`);
  await revealDocumentActions(page, "Prepare delivery");
  await page
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();

  const dialog = assistant(page);
  await expect(
    dialog.getByRole("definition").filter({ hasText: "6 piece" }).first(),
  ).toBeVisible();
  const quantities = dialog.getByTestId("sales-delivery-line");
  const disclosure = dialog.getByText("Review stock and delivery positions", {
    exact: true,
  });
  await expect(quantities.first()).toBeVisible();
  expect(
    await quantities.first().evaluate((card) => {
      const title = card.querySelector("strong");
      if (!title) throw new Error("Missing delivery line title");
      return title.getBoundingClientRect().left - card.getBoundingClientRect().left;
    }),
  ).toBeGreaterThanOrEqual(10);
  await disclosure.press("Enter");
  await expect(quantities.first()).toBeHidden();
  await disclosure.press("Enter");
  await expect(quantities.first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  expect(
    await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  expect(await inventory(page, stock.id)).toMatchObject({ onHand: 6 });

  let bookingRequests = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === `${flow}/book` &&
      request.method() === "POST"
    ) {
      bookingRequests += 1;
    }
  });
  await page.route(
    `**${flow}/preview`,
    (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code: "DELIVERY_STOCK_UNAVAILABLE" } },
      }),
    { times: 1 },
  );
  const confirm = dialog.getByRole("button", {
    name: "Book delivery",
    exact: true,
  });
  await confirm.click();
  await expect(dialog.getByText(/Stock or the order changed/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(bookingRequests).toBe(0);
  expect(await inventory(page, stock.id)).toMatchObject({ onHand: 6 });

  let firstRequest: unknown;
  let receipt: SalesDeliveryBooking | undefined;
  await page.route(
    (url) => url.pathname === `${flow}/book`,
    async (route) => {
      if (firstRequest) return route.fallback();
      firstRequest = route.request().postDataJSON();
      receipt = await body<SalesDeliveryBooking>(await route.fetch());
      await route.abort();
    },
  );
  const reviewed = responseFor(page, `${flow}/preview`);
  await dialog
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  expect(await body<SalesDeliveryPreview>(await reviewed)).toMatchObject({
    lines: [{ lineId: order.lines[0].id, quantity: 6, remaining: 0 }],
  });
  const retry = dialog.getByRole("button", {
    name: "Retry same booking",
    exact: true,
  });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(bookingRequests).toBe(1);
  const retryResponse = responseFor(page, `${flow}/book`);
  await retry.click();
  const replay = await retryResponse;
  expect(replay.request().postDataJSON()).toEqual(firstRequest);
  const verified = await body<SalesDeliveryBooking>(replay);
  expect(verified).toEqual(receipt);
  expect(await inventory(page, stock.id)).toMatchObject({ onHand: 0 });
  expect(await body(await page.request.get(path))).toMatchObject({
    status: "closed",
    deliveries: [{ id: verified.id }],
    lines: [{ delivered: 6, outstanding: 0 }],
  });
  await expect(dialog).toHaveCount(0);
  const link = page
    .getByTestId("sales-delivery-booking-result")
    .getByRole("link", { name: "Open delivery note", exact: true });
  await expect(link).toHaveAttribute(
    "href",
    `${root}/record?kind=delivery&id=${verified.id}`,
  );
  await link.click();
  await expect(page.getByTestId("sales-delivery-detail")).toContainText(
    verified.reference,
  );
});

test("previews, books and replays a partial delivery, then rechecks and books the exact remainder", async ({
  page,
}) => {
  test.setTimeout(110_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { order, path, flow, stock, stockIn, root } = await seed(page);
  await page.goto(`${root}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(order.externalKey);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: order.externalKey, exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Prepare delivery for selected order",
      exact: true,
    })
    .click();
  await expect(
    assistant(page).getByRole("term").filter({ hasText: "Available to add" }),
  ).toBeVisible();

  expect(await inventory(page, stock.id)).toMatchObject({
    onHand: 6,
    reserved: 0,
  });
  const firstPreview = responseFor(page, `${flow}/preview`);
  const firstBooking = responseFor(page, `${flow}/book`);
  await assistant(page)
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  expect(await body<SalesDeliveryPreview>(await firstPreview)).toMatchObject({
    lines: [
      {
        quantity: 6,
        outstanding: 10,
        reserved: 0,
        available: 6,
        additionalReservation: 6,
        remaining: 4,
      },
    ],
  });
  const response = await firstBooking;
  const first = await body<SalesDeliveryBooking>(response);
  expect(first.lines).toEqual([{ lineId: order.lines[0].id, quantity: 6 }]);
  await expect(
    page
      .getByTestId("sales-delivery-booking-result")
      .getByText("Delivery booked", { exact: true }),
  ).toBeVisible();
  expect(
    await body(
      await post(page, `${flow}/book`, response.request().postDataJSON()),
    ),
  ).toEqual(first);
  expect(await inventory(page, stock.id)).toMatchObject({
    onHand: 0,
    reserved: 0,
  });
  expect(await body(await page.request.get(path))).toMatchObject({
    status: "open",
    deliveries: [{ id: first.id }],
    lines: [{ delivered: 6, outstanding: 4 }],
  });
  await page
    .getByTestId("sales-delivery-booking-result")
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  const deliveryRecord = page.getByTestId("sales-delivery-detail");
  await expect(deliveryRecord).toBeVisible();
  await deliveryRecord
    .getByRole("link", { name: "Back to delivery notes", exact: true })
    .click();
  const deliverySearch = page.getByRole("searchbox", {
    name: "Search delivery notes",
  });
  await deliverySearch.fill(first.reference);
  await deliverySearch.press("Enter");
  await page
    .getByTestId("sales-deliveries-table")
    .getByRole("button", { name: first.reference, exact: true })
    .click();
  await expect(page.getByTestId("sales-delivery-quick")).toBeVisible();
  if (mode !== "studio") {
    await expect(
      page
        .getByTestId("sales-delivery-quick")
        .getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }

  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(deliverySearch).toBeFocused();
  await expect(deliverySearch).toHaveValue("");
  await expect(page.getByTestId("sales-delivery-quick")).toHaveCount(0);

  await stockIn(4);
  await page.goto(`${root}/record?kind=order&id=${order.id}`);
  await revealDocumentActions(page, "Prepare delivery");
  await page
    .getByTestId("sales-order-detail")
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();
  await assistant(page)
    .getByRole("checkbox", {
      name: "Choose quantities and delivery details",
      exact: true,
    })
    .check();
  await assistant(page)
    .getByRole("textbox", { name: "Deliver now", exact: true })
    .fill("4");
  const selectedDate = new Date(Date.now() - 172_800_000)
    .toISOString()
    .slice(0, 10);
  await assistant(page)
    .getByLabel("Delivery date", { exact: true })
    .fill(selectedDate);
  await page.route(
    `**${flow}/preview`,
    async (route) => {
      const preview = await route.fetch();
      await stockIn(1);
      await route.fulfill({ response: preview });
    },
    { times: 1 },
  );
  const secondPreview = responseFor(page, `${flow}/preview`);
  const stale = responseFor(page, `${flow}/book`);
  await assistant(page)
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  expect(await body(await secondPreview)).toMatchObject({
    lines: [{ quantity: 4, remaining: 0 }],
  });
  expect((await stale).status()).toBe(409);
  expect(await inventory(page, stock.id)).toMatchObject({
    onHand: 5,
    reserved: 0,
  });
  await expect(
    assistant(page).getByText(
      /Stock or the order changed/,
    ),
  ).toBeVisible();

  const booked = responseFor(page, `${flow}/book`);
  await assistant(page)
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  const second = await body<SalesDeliveryBooking>(await booked);
  expect(second.lines).toEqual([{ lineId: order.lines[0].id, quantity: 4 }]);
  expect(second.deliveredOn).toBe(selectedDate);
  expect(second.id).not.toBe(first.id);
  await expect(
    page
      .getByTestId("sales-delivery-booking-result")
      .getByText("Delivery booked", { exact: true }),
  ).toBeVisible();
  const finalOrder = await body<{
    status: string;
    deliveries: unknown[];
    lines: unknown[];
  }>(await page.request.get(path));
  expect(finalOrder).toMatchObject({
    status: "closed",
    lines: [{ delivered: 10, outstanding: 0 }],
  });
  expect(finalOrder.deliveries).toHaveLength(2);
  expect(await inventory(page, stock.id)).toMatchObject({
    onHand: 1,
    reserved: 0,
  });
});

test("uses independently published delivery list, Quick and detail presentations with the same retained document", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(120_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, other } = fixture();
  const { order, flow, root } = await seed(page, 3);
  const input = {
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines: [{ lineId: order.lines[0].id, quantity: 3 }],
  };
  const reviewed = await body<SalesDeliveryPreview>(
    await post(page, `${flow}/preview`, input),
  );
  const delivery = await body<SalesDeliveryBooking>(
    await post(page, `${flow}/book`, {
      ...input,
      confirmed: true,
      approvalHash: reviewed.approvalHash,
      externalKey: randomUUID(),
    }),
  );
  const table = `${api}/studio/tables/${salesDeliveryListTable.id}`;
  const layout = structuredClone(salesDeliveryListTable.standardLayout);
  const date = layout.columns.find((column) => column.id === "deliveredOn");
  if (!date) throw new Error("Missing registered date column");
  date.visible = false;
  const initialTable = await body<{ revision: number }>(
    await page.request.get(table),
  );
  const draft = await body<{ revision: number }>(
    await page.request.put(`${table}/draft`, {
      headers: requestHeaders(page),
      data: { expectedRevision: initialTable.revision, layout },
    }),
  );
  const tableLive = await body<{ revision: number }>(
    await post(page, `${table}/publish`, { expectedRevision: draft.revision }),
  );

  const publications: Array<{ path: string; revision: number }> = [];
  let activeProfile: { path: string; revision: number } | undefined;
  const profileViews: StudioProfileView[] = [
    {
      viewKey: salesDeliveryListTable.viewKey,
      kind: "table",
      source: "configuration",
      configuration: salesDeliveryListTable.standardLayout,
    },
  ];
  try {
    for (const [view, label] of [
      [salesDeliveryQuickStudioView, "Quick dispatch date"],
      [salesDeliveryDetailStudioView, "Full dispatch date"],
    ] as const) {
      const path = `${api}/studio/views/${view.key}`;
      const document = structuredClone(view.standardLayout);
      const field = [...walkStudioNodes(document.nodes)].find(
        ({ node }) =>
          node.kind === "field" &&
          node.fieldId === salesDeliveryFieldIds.deliveredOn,
      )?.node;
      if (!field || field.kind !== "field")
        throw new Error("Missing registered dispatch date");
      field.label = label;
      const initial = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const draft = await body<{ revision: number }>(
        await page.request.put(`${path}/draft`, {
          headers: requestHeaders(page),
          data: { expectedRevision: initial.revision, layout: document },
        }),
      );
      const live = await body<{ revision: number }>(
        await post(page, `${path}/publish`, {
          expectedRevision: draft.revision,
        }),
      );
      publications.push({ path, revision: live.revision });
      field.label = `Profile ${label}`;
      profileViews.push({
        viewKey: view.key,
        kind: "form",
        source: "configuration",
        configuration: document,
      });
    }

    await page.goto(`${root}/deliveries`);
    const search = page.getByRole("searchbox", {
      name: "Search delivery notes",
    });
    await search.fill(delivery.reference);
    await search.press("Enter");
    const tableView = page.getByTestId("sales-deliveries-table");
    await expect(
      tableView.getByRole("columnheader", {
        name: "Delivered on",
        exact: true,
      }),
    ).toHaveCount(0);
    await tableView
      .getByRole("button", { name: delivery.reference, exact: true })
      .click();
    const quick = page.getByTestId("sales-delivery-quick");
    await quick.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(
      quick.getByText("Quick dispatch date", { exact: true }),
    ).toBeVisible();
    await quick
      .getByRole("link", { name: "Open delivery note", exact: true })
      .click();
    const full = page.getByTestId("sales-delivery-detail");
    await expect(
      full.getByText("Full dispatch date", { exact: true }),
    ).toBeVisible();
    for (const width of [320, 390, 760, 761, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(full).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      if (width === 390 || width === 2560)
        await page.screenshot({
          path: testInfo.outputPath(`delivery-note-${width}.png`),
          animations: "disabled",
        });
    }
    expect(
      (
        await page.request.get(
          `${other}/finance/sales/records/delivery/${delivery.id}`,
        )
      ).status(),
    ).toBe(404);
    const profiles = `${api}/studio/profiles`;
    const profile = await body<{ id: string; revision: number }>(
      await post(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic dispatch profile",
          defaultForProject: true,
          views: profileViews,
        },
      }),
    );
    const profilePath = `${profiles}/${profile.id}`;
    const profileLive = await body<{ revision: number }>(
      await post(page, `${profilePath}/publish`, {
        expectedRevision: profile.revision,
      }),
    );
    activeProfile = { path: profilePath, revision: profileLive.revision };
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${root}/deliveries`);
    await search.fill(delivery.reference);
    await search.press("Enter");
    await expect(
      tableView.getByRole("columnheader", {
        name: "Delivered on",
        exact: true,
      }),
    ).toBeVisible();
    await tableView
      .getByRole("button", { name: delivery.reference, exact: true })
      .click();
    await quick.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(
      quick.getByText("Profile Quick dispatch date", { exact: true }),
    ).toBeVisible();
    await quick
      .getByRole("link", { name: "Open delivery note", exact: true })
      .click();
    await expect(
      full.getByText("Profile Full dispatch date", { exact: true }),
    ).toBeVisible();
  } finally {
    if (activeProfile)
      await body(
        await post(page, `${activeProfile.path}/archive`, {
          expectedRevision: activeProfile.revision,
        }),
      );
    for (const item of publications)
      await body(
        await post(page, `${item.path}/restore-standard`, {
          expectedRevision: item.revision,
        }),
      );
    await body(
      await post(page, `${table}/restore-standard`, {
        expectedRevision: tableLive.revision,
      }),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${root}/deliveries`);
  await expect(
    page
      .getByTestId("sales-deliveries-table")
      .getByRole("columnheader", { name: "Delivered on", exact: true }),
  ).toBeVisible();
});
