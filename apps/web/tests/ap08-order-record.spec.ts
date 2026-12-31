import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { body, createDelivery, fixture, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

async function enter(page: Page) {
  const { projectId, orderRecord } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: {
      id: string;
      number: string;
      offerId: string;
      deliveryId: string;
      invoiceId: string;
    };
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const sales = `/p/${projectId}/sales`;
  const recordURL = (id: string) => `${sales}/record?kind=order&id=${id}`;
  return { api, orderRecord, list: `${sales}/orders`, recordURL };
}

async function assertDocument(
  page: Page,
  table: ReturnType<Page["getByRole"]>,
  kind: string,
  id: string,
  label: RegExp,
) {
  const link = table.getByRole("link", { name: label });
  await expect(link).toBeVisible();
  const href = new URL((await link.getAttribute("href"))!, page.url());
  expect(href.searchParams.get("kind")).toBe(kind);
  expect(href.searchParams.get("id")).toBe(id);
}

test("shares persisted order data in the quick pane and full record, then restores list context", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1536, height: 900 });
  const { api, orderRecord, list } = await enter(page);
  await page.goto(list);

  const table = page.getByTestId("sales-orders-table");
  const sort = table.getByRole("columnheader", { name: "Order", exact: true });
  await expect(sort).toBeVisible();
  if ((await sort.getAttribute("aria-sort")) !== "ascending") {
    await sort.getByRole("button").click();
  }
  await expect(sort).toHaveAttribute("aria-sort", "ascending");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill("Orders Customer");
  await search.press("Enter");
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(
    page.getByText("26–50 of 126 orders", { exact: true }),
  ).toBeVisible();
  const orderButton = table.getByRole("button", {
    name: orderRecord.number,
    exact: true,
  });
  const marked = table.getByRole("checkbox", {
    name: "Select order AP08-ORDER-028",
  });
  await marked.check();
  await orderButton.press("Enter");
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByRole("heading", { name: orderRecord.number, exact: true }),
  ).toBeVisible();
  const lineItems = quick.getByRole("table", { name: "Order line items" });
  await expect(lineItems.getByRole("row").last()).toContainText(
    "Synthetic consulting service",
  );
  await expect(orderButton).toBeInViewport();
  await expect(quick).toBeInViewport();
  const quickLine = await lineItems.getByRole("row").last().innerText();

  const documentsTab = quick.getByRole("tab", {
    name: "Documents",
    exact: true,
  });
  await quick.getByRole("tab", { name: "Line items", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(documentsTab).toBeFocused();
  await documentsTab.press("Enter");
  const documents = quick.getByRole("table", { name: "Related documents" });
  await assertDocument(
    page,
    documents,
    "offer",
    orderRecord.offerId,
    /^Offer AP08-ORDER-026/,
  );
  await assertDocument(
    page,
    documents,
    "delivery",
    orderRecord.deliveryId,
    /^Delivery note AP08-SYNTHETIC-DELIVERY/,
  );
  await assertDocument(
    page,
    documents,
    "invoice",
    orderRecord.invoiceId,
    /^Invoice AP08-SYNTHETIC-INVOICE/,
  );
  const quickDocs = await documents.getByRole("link").allTextContents();

  const deliveryTab = quick.getByRole("tab", {
    name: "Delivery / shipping",
    exact: true,
  });
  await documentsTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(deliveryTab).toBeFocused();
  await deliveryTab.press("Enter");
  await assertDocument(
    page,
    quick.getByRole("table", { name: "Delivery notes" }),
    "delivery",
    orderRecord.deliveryId,
    /^Delivery note AP08-SYNTHETIC-DELIVERY/,
  );
  expect(
    await body<SalesRecord>(
      await page.request.get(
        `${api}/finance/sales/records/order/${orderRecord.id}`,
      ),
    ),
  ).not.toHaveProperty("shippingStatus");
  await expect(
    quick.getByRole("tabpanel").getByText("Transport", { exact: true }),
  ).toHaveCount(0);

  await quick.getByRole("tab", { name: "Payments", exact: true }).click();
  await expect(
    quick.getByRole("table", { name: "Payment status" }),
  ).toContainText("Partly settled");
  await documentsTab.click();
  const pane = page.getByRole("region", { name: "Order quick view" });
  const grip = page.getByRole("separator", { name: "Resize order quick view" });
  await expect(grip).toBeVisible();
  const initialSize = Number(await grip.getAttribute("aria-valuenow"));
  await grip.press("ArrowUp");
  await expect
    .poll(async () => Number(await grip.getAttribute("aria-valuenow")))
    .toBeGreaterThan(initialSize);
  if (mode === "studio") {
    const bounds = await grip.boundingBox();
    if (!bounds) throw new Error("Missing splitter bounds");
    const start = Number(await grip.getAttribute("aria-valuenow"));
    await page.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2 - 36,
      { steps: 3 },
    );
    await page.mouse.up();
    await expect
      .poll(async () => Number(await grip.getAttribute("aria-valuenow")))
      .toBeGreaterThan(start);
  }
  const collapse = pane.getByRole("button", { name: "Collapse quick details" });
  await collapse.press("Enter");
  await expect(quick).toBeHidden();
  await pane
    .getByRole("button", { name: "Expand quick details" })
    .press("Enter");
  await expect(documents).toBeVisible();
  if (mode === "studio")
    await pane.screenshot({
      path: testInfo.outputPath("desktop-order-quick.png"),
      animations: "disabled",
    });

  const scrollport = table.locator(".table-wrap").first();
  const scrollBefore = await scrollport.evaluate((element) => {
    element.scrollTop = 94;
    element.scrollLeft = 76;
    return [element.scrollTop, element.scrollLeft];
  });
  expect(scrollBefore).toEqual([94, 76]);
  await pane.getByRole("link", { name: "Open order", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("id"))
    .toBe(orderRecord.id);

  const full = page.getByTestId("sales-order-detail");
  await expect(
    full.getByRole("heading", { name: orderRecord.number, exact: true }),
  ).toBeFocused();
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  await expect(rail).toBeVisible();
  await rail.getByRole("button", { name: "Line items", exact: true }).click();
  await expect(
    full
      .getByRole("table", { name: "Order line items" })
      .getByRole("row")
      .last(),
  ).toHaveText(quickLine.replace(/\s+/g, " ").trim(), { useInnerText: true });
  await rail.getByRole("button", { name: "Documents", exact: true }).click();
  await expect(
    full.getByRole("table", { name: "Related documents" }).getByRole("link"),
  ).toHaveText(quickDocs);
  if (mode === "studio")
    await page.screenshot({
      path: testInfo.outputPath("desktop-order-detail.png"),
      animations: "disabled",
    });

  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  await expect(search).toHaveValue("Orders Customer");
  await expect(
    page.getByText("26–50 of 126 orders", { exact: true }),
  ).toBeVisible();
  await expect(orderButton).toBeFocused();
  await expect(marked).toBeChecked();
  await expect
    .poll(() =>
      scrollport.evaluate((element) => [element.scrollTop, element.scrollLeft]),
    )
    .toEqual(scrollBefore);
  await expect(
    quick.getByRole("heading", { name: orderRecord.number, exact: true }),
  ).toBeVisible();

  await table
    .getByRole("button", { name: "AP08-ORDER-027", exact: true })
    .press("Enter");
  await expect(
    quick.getByRole("heading", { name: "AP08-ORDER-027", exact: true }),
  ).toBeVisible();
  await expect(
    quick.getByRole("tab", { name: "Payments", exact: true }),
  ).toHaveCount(0);
  await expect(
    quick.getByRole("tab", { name: "Delivery / shipping", exact: true }),
  ).toHaveCount(0);

  const active = await page.request.get(
    `${api}/studio/views/sales.order.quick/active`,
  );
  expect(active.status()).toBe(mode === "native" ? 404 : 200);
  if (mode !== "studio") {
    expect(
      (
        await page.request.get(`${api}/studio/views/sales.order.detail`)
      ).status(),
    ).toBe(mode === "native" ? 404 : 403);
    await expect(quick.getByRole("link", { name: "Edit layout" })).toHaveCount(
      0,
    );
  }
});

for (const width of [320, 390]) {
  test(`keeps tabs, resizing and the order link usable at ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(
      mode !== "studio",
      "responsive coverage uses the isolated Studio configuration",
    );
    test.setTimeout(100_000);
    const { orderRecord, list } = await enter(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(list);
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill(orderRecord.number);
    await search.press("Enter");
    await page
      .getByRole("button", { name: orderRecord.number, exact: true })
      .click();
    const quick = page.getByTestId("sales-order-quick");
    const pane = page.getByRole("region", { name: "Order quick view" });
    await expect(
      quick.getByRole("table", { name: "Order line items" }),
    ).toBeVisible();
    await quick.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(
      quick.getByRole("table", { name: "Related documents" }),
    ).toBeVisible();
    const grip = page.getByRole("separator", {
      name: "Resize order quick view",
    });
    await expect(grip).toBeVisible();
    const initialSize = Number(await grip.getAttribute("aria-valuenow"));
    await grip.press("ArrowUp");
    await expect
      .poll(async () => Number(await grip.getAttribute("aria-valuenow")))
      .toBeGreaterThan(initialSize);
    await pane
      .getByRole("button", { name: "Collapse quick details" })
      .press("Enter");
    await expect(quick).toBeHidden();
    const collapsedLink = pane.getByRole("link", {
      name: "Open order",
      exact: true,
    });
    await expect(collapsedLink).toBeVisible();
    expect((await collapsedLink.boundingBox())?.height).toBeGreaterThanOrEqual(
      44,
    );
    await pane
      .getByRole("button", { name: "Expand quick details" })
      .press("Enter");
    await expect(
      quick.getByRole("table", { name: "Related documents" }),
    ).toBeVisible();
    await quick
      .getByRole("tab", { name: "Delivery / shipping", exact: true })
      .click();
    await assertDocument(
      page,
      quick.getByRole("table", { name: "Delivery notes", exact: true }),
      "delivery",
      orderRecord.deliveryId,
      /^Delivery note AP08-SYNTHETIC-DELIVERY/,
    );
    await expect.poll(() => page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    })).toBeLessThanOrEqual(0);
    if (width === 390) await page.emulateMedia({ colorScheme: "dark" });
    await pane.screenshot({
      path: testInfo.outputPath(`order-quick-${width}.png`),
      animations: "disabled",
    });
    await pane.getByRole("link", { name: "Open order", exact: true }).click();
    await expect(
      page
        .getByTestId("sales-order-detail")
        .getByRole("heading", { name: orderRecord.number }),
    ).toBeFocused();
    await expect(
      page
        .getByRole("navigation", { name: "Layout sections" })
        .getByRole("combobox"),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Layout sections" })
      .getByRole("combobox")
      .selectOption({ label: "Documents" });
    await expect(
      page.getByRole("table", { name: "Related documents" }),
    ).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    })).toBeLessThanOrEqual(0);
  });
}

test("shows a clear fallback for missing and no-longer-readable order records", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  const { api, list, orderRecord, recordURL } = await enter(page);
  const missingId = randomUUID();
  await page.goto(recordURL(missingId));
  await expect(
    page.getByText("This order is unavailable to you.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByTestId("sales-order-detail").getByRole("table"),
  ).toHaveCount(0);

  await page.goto(list);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(orderRecord.number);
  await search.press("Enter");
  await page.route(
    `**${api}/finance/sales/records/order/${orderRecord.id}`,
    (route) => route.fulfill({ status: 403, json: { error: "Forbidden" } }),
  );
  await page
    .getByRole("button", { name: orderRecord.number, exact: true })
    .click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByText("This order is unavailable to you.", { exact: true }),
  ).toBeVisible();
  await expect(quick.getByRole("table")).toHaveCount(0);
});

test("publishes each order layout independently and renders the selected profile and standard", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { api, orderRecord, list, recordURL } = await enter(page);
  await page.setViewportSize({ width: 1536, height: 980 });
  const quickPath = `${api}/studio/views/sales.order.quick`;
  const detailPath = `${api}/studio/views/sales.order.detail`;
  const profilesPath = `${api}/studio/profiles`;
  const orderPath = `${api}/finance/sales/records/order/${orderRecord.id}`;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
      new URL(request.url()).pathname.startsWith(`${api}/finance/sales`)
    )
      writes.push(request.url());
  });

  async function get<T>(path: string): Promise<T> {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    return response.json();
  }

  async function post<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(path, {
      data,
      headers: { origin: new URL(page.url()).origin },
    });
    expect(response.status(), path).toBe(200);
    return response.json();
  }

  async function openQuick() {
    await page.goto(list);
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill(orderRecord.number);
    await search.press("Enter");
    await page
      .getByRole("button", { name: orderRecord.number, exact: true })
      .click();
    return page.getByTestId("sales-order-quick");
  }

  async function publish(path: string, title: string) {
    await expect(page.getByLabel("Layout name", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Outline", exact: true }).click();
    await page
      .getByRole("region", { name: "Layout outline" })
      .getByLabel("Select outline component")
      .selectOption("positions");
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await page.getByLabel("Layout name", { exact: true }).click();
    const draft = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path + "/draft" &&
        response.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    expect((await draft).status()).toBe(200);
    const publication = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path + "/publish" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Publish layout", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Publish", exact: true })
      .click();
    expect((await publication).status()).toBe(200);
  }

  const original = await get(orderPath);
  const quick = await openQuick();
  await quick.getByRole("link", { name: "Edit layout", exact: true }).click();
  await publish(quickPath, "Quick order positions");
  expect(await get(detailPath + "/active")).toMatchObject({
    source: "standard",
  });

  await openQuick();
  await expect(
    quick.getByRole("tab", { name: "Quick order positions" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open order", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open order", exact: true }).click();
  const full = page.getByTestId("sales-order-detail");
  await expect(
    full.getByRole("heading", { name: orderRecord.number }),
  ).toBeVisible();
  await full.getByRole("link", { name: "Edit layout", exact: true }).click();
  await publish(detailPath, "Full order positions");
  await page.goto(recordURL(orderRecord.id));
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  await expect(
    rail.getByRole("button", { name: "Full order positions", exact: true }),
  ).toBeVisible();
  await expect(
    rail.getByRole("button", { name: "Quick order positions", exact: true }),
  ).toHaveCount(0);

  const active = await get<{
    layout: {
      nodes: Array<{ children: Array<{ id: string; title: string }> }>;
    };
  }>(quickPath + "/active");
  const positions = active.layout.nodes[0]?.children.find(
    (node) => node.id === "positions",
  );
  if (!positions) throw new Error("Missing published quick tab");
  positions.title = "Profile order positions";
  // A saved layout from before AP08-UX.05 has no delivery / shipping tab.
  active.layout.nodes[0]!.children = active.layout.nodes[0]!.children.filter(
    ({ id }) => id !== "deliveryShipping",
  );
  const profile = await post<{ id: string; revision: number }>(profilesPath, {
    document: {
      schemaVersion: 1,
      name: "Synthetic order layout",
      defaultForProject: true,
      views: [
        {
          viewKey: "sales.order.quick",
          kind: "form",
          source: "configuration",
          configuration: active.layout,
        },
      ],
    },
  });
  const published = await post<{ revision: number }>(
    `${profilesPath}/${profile.id}/publish`,
    {
      expectedRevision: profile.revision,
    },
  );
  await openQuick();
  await expect(
    quick.getByRole("tab", { name: "Profile order positions" }),
  ).toBeVisible();
  await expect(
    quick.getByRole("tab", { name: "Delivery / shipping", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("studio-order-profile.png"),
    animations: "disabled",
  });
  await post(`${profilesPath}/${profile.id}/archive`, {
    expectedRevision: published.revision,
  });
  await openQuick();
  await expect(
    quick.getByRole("tab", { name: "Quick order positions" }),
  ).toBeVisible();

  for (const path of [quickPath, detailPath]) {
    const { revision } = await get<{ revision: number }>(path);
    await post(path + "/restore-standard", { expectedRevision: revision });
    expect(await get(path + "/active")).toMatchObject({ source: "standard" });
  }
  await openQuick();
  await expect(
    quick.getByRole("tab", { name: "Line items", exact: true }),
  ).toBeVisible();
  await expect(
    quick.getByRole("tab", { name: "Delivery / shipping", exact: true }),
  ).toBeVisible();
  await page.goto(recordURL(orderRecord.id));
  await expect(
    rail.getByRole("button", { name: "Line items", exact: true }),
  ).toBeVisible();
  expect(await get(orderPath)).toEqual(original);
  expect(writes).toEqual([]);
});

test("shows booked deliveries and real transport only to authorized Quick viewers", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    mode !== "studio" || process.env.E2E_AP08_RETURNS !== "1",
    "needs the local Logistics pilot fixture",
  );
  test.setTimeout(150_000);
  await signIn(page);
  const { api, sales } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  const { order, delivery, lineId } = await createDelivery(page);
  const path = `${api}/records/order/${order.id}`;
  const transportStatus = (viewer: Page) =>
    viewer.getByTestId("sales-order-quick").getByRole("tabpanel").locator("dl");
  async function openDeliveryTab(viewer: Page) {
    await viewer.goto(`${sales}/orders`);
    const search = viewer.getByRole("searchbox", { name: "Search orders" });
    await search.fill(order.externalKey);
    await search.press("Enter");
    await viewer
      .getByRole("button", { name: order.externalKey, exact: true })
      .click();
    const quickPane = viewer.getByTestId("sales-order-quick");
    await quickPane
      .getByRole("tab", { name: "Delivery / shipping", exact: true })
      .click();
    await assertDocument(
      viewer,
      quickPane.getByRole("table", { name: "Delivery notes", exact: true }),
      "delivery",
      delivery.id,
      /^Delivery note/,
    );
  }
  expect(
    await body<SalesRecord>(await page.request.get(path)),
  ).not.toHaveProperty("shippingStatus");
  await openDeliveryTab(page);
  await expect(transportStatus(page)).toHaveCount(0);

  const location = {
    street: "1 Test Lane",
    postalCode: "10115",
    city: "Berlin",
    country: "DE",
  };
  const shipment = await body<{ id: string }>(
    await mutate(page, finance + "/shipping", {
      externalKey: "AP08 Quick parcel " + randomUUID(),
      deliveryId: delivery.id,
      carrier: "fixture-carrier",
      service: "Synthetic parcel",
      parcel: {
        sender: { ...location, name: "Synthetic dispatch" },
        recipient: { ...location, name: "AP08 Position Customer" },
        weightGrams: 500,
        lengthMm: 180,
        widthMm: 120,
        heightMm: 80,
      },
      lines: [{ lineId, quantity: 6 }],
    }),
  );
  await body(await mutate(page, `${finance}/shipping/${shipment.id}/book`, {}));
  await body(
    await mutate(page, `${finance}/shipping/${shipment.id}/tracking`, {}),
  );
  expect(await body<SalesRecord>(await page.request.get(path))).toHaveProperty(
    "shippingStatus",
    "delivered",
  );
  await openDeliveryTab(page);
  await expect(transportStatus(page)).toHaveText(/Transport\s*Delivered/);
  await page
    .getByRole("region", { name: "Order quick view", exact: true })
    .screenshot({
      path: testInfo.outputPath("authorized-transport.png"),
      animations: "disabled",
    });

  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const member = `${finance.replace(/\/finance$/u, "")}/members/${editor.id}`;
  const setLogisticsRole = async (role: "none" | null) => {
    await body(
      await mutate(
        page,
        member,
        {
          role: "editor",
          moduleRoles: { logistics: role },
        },
        "PUT",
      ),
    );
  };
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await setLogisticsRole("none");
    const seller = await context.newPage();
    await signIn(seller, editor);
    expect(
      await body<SalesRecord>(await seller.request.get(path)),
    ).not.toHaveProperty("shippingStatus");
    await openDeliveryTab(seller);
    await expect(transportStatus(seller)).toHaveCount(0);
  } finally {
    await context.close();
    await setLogisticsRole(null);
  }
});
