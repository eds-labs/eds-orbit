import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_DISPATCH !== "1" || !existsSync(SEED),
  "needs the isolated dispatch fixture",
);

async function fixture(page: Page) {
  const { positionProjectId: projectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    positionProjectId: string;
  };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  const sales = api + "/finance/sales";
  const shipping = api + "/finance/shipping";
  const workspace = `/p/${projectId}/logistics?view=dispatch`;
  const queuePath = sales + "/dispatch-workspace";
  const token = randomUUID().slice(0, 8).toUpperCase();
  const customerName = "Synthetic dispatch " + token;
  const address = {
    street: "14 Synthetic Dispatch Lane",
    postalCode: "10115",
    city: "Berlin",
  };
  const headers = { origin: new URL(page.url()).origin };

  async function response<T>(result: {
    ok(): boolean;
    text(): Promise<string>;
    json(): Promise<unknown>;
  }) {
    expect(result.ok(), await result.text()).toBe(true);
    return (await result.json()) as T;
  }
  async function post<T>(path: string, data: unknown) {
    return response<T>(await page.request.post(path, { headers, data }));
  }
  async function get<T>(path: string) {
    return response<T>(await page.request.get(path));
  }

  const master = shipping + "/master";
  const carrier = await post<{ id: string }>(master + "/carriers", {
    code: "DISPATCH-" + token,
    name: "Synthetic carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await post<{ id: string }>(master + "/accounts", {
    code: "ACCOUNT-" + token,
    name: "Synthetic account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["SERVICE-1"],
    capabilities: { tracking: true, pdfLabel: false, insurance: false },
  });
  const sender = await post<{ id: string }>(master + "/senders", {
    code: "SENDER-" + token,
    name: "Synthetic sender",
    address: { name: "Synthetic sender", ...address, country: "DE" },
  });
  const method = await post<{ id: string; name: string }>(master + "/methods", {
    code: "METHOD-" + token,
    name: "Synthetic manual " + token,
    type: "standard",
    accountId: account.id,
    senderProfileId: sender.id,
    productCode: "SERVICE-1",
    baseAmount: null,
    baseCurrency: null,
    taxClassId: null,
    transitDays: null,
    insuranceText: null,
    trackingRequired: true,
    mailEnabled: false,
    labelFormat: null,
    defaultPackagingId: null,
  });
  const customer = await post<{ id: string }>(api + "/sales/customers", {
    partnerName: customerName,
  });

  async function order(
    description: string,
    stock: number,
    allowPartial = false,
  ) {
    const item = await post<{ id: string }>(sales + "/items", {
      sku: "DISPATCH-" + randomUUID().slice(0, 8).toUpperCase(),
      variant: description,
      location: "Synthetic dispatch",
      unit: "piece",
    });
    if (stock)
      await post(`${sales}/items/${item.id}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: stock,
        reason: "Synthetic receipt",
      });
    const result = await post<{ id: string }>(
      sales + "/order-drafts/save-and-release",
      {
        requestId: randomUUID(),
        draft: {
          id: randomUUID(),
          customerId: customer.id,
          currency: "EUR",
          promisedDeliveryOn: "2027-01-13",
          terms: { shippingAddress: "billing", shippingMethodId: method.id },
          address: { ...address, countryCode: "DE" },
          lines: [
            {
              id: randomUUID(),
              description,
              itemId: item.id,
              unit: "piece",
              quantity: 10,
              unitNet: "30.00",
              taxBasisPoints: 1900,
            },
          ],
        },
      },
    );
    const path = sales + "/orders/" + result.id;
    if (allowPartial)
      await response(
        await page.request.put(path + "/shipping-readiness/policy", {
          headers,
          data: { expectedPolicyVersion: 0, partialDeliveryAllowed: true },
        }),
      );
    const { row } = await get<SalesDispatchDetail>(queuePath + "/" + result.id);
    return { ...result, externalKey: row.orderReference, description, path };
  }
  return {
    workspace,
    queuePath,
    sales,
    method,
    customerName,
    address,
    order,
    get,
    response,
  };
}

test("filters and checks a mixed selection without booking, preserves Studio columns and restores keyboard focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { workspace, queuePath, customerName, method, order, get } =
    await fixture(page);
  const ready = await order("Synthetic complete line", 10);
  const blocked = await order("Synthetic blocked line", 0);
  await page.goto(workspace);
  const area = page.getByTestId("dispatch-list");
  await area
    .getByRole("searchbox", { name: "Order or customer" })
    .fill(customerName);
  await area.getByRole("button", { name: "Search", exact: true }).click();
  await area
    .getByRole("combobox", { name: "Shipping method", exact: true })
    .selectOption(method.id);
  await area.getByLabel("Delivery date from").fill("2027-01-13");
  const readyRow = area.getByRole("row").filter({ hasText: ready.externalKey });
  const blockedRow = area
    .getByRole("row")
    .filter({ hasText: blocked.externalKey });
  await expect(readyRow).toContainText("Ready to ship");
  await expect(blockedRow).toContainText("Blocked");
  await area
    .getByRole("combobox", { name: "Dispatch status", exact: true })
    .selectOption("blocked");
  await expect(readyRow).toHaveCount(0);
  await expect(blockedRow).toBeVisible();
  await area
    .getByRole("combobox", { name: "Dispatch status", exact: true })
    .selectOption("open");
  await readyRow.getByRole("checkbox").check();
  await blockedRow.getByRole("checkbox").check();

  const eligibilityRequests: string[][] = [];
  await page.route(
    (url) => url.pathname === queuePath + "/eligibility",
    async (route) => {
      const { orderIds } = route.request().postDataJSON() as {
        orderIds: string[];
      };
      eligibilityRequests.push(orderIds);
      const upstream = await route.fetch({
        postData: JSON.stringify({ orderIds: [orderIds[0]] }),
      });
      const results = await upstream.json();
      await route.fulfill({
        response: upstream,
        json: {
          ...results,
          ...(orderIds.length > 1 && { remainingOrderIds: orderIds.slice(1) }),
        },
      });
    },
  );
  await area
    .getByRole("button", { name: "Check selection", exact: true })
    .click();
  const review = area.getByRole("region", { name: "Batch review" });
  await expect(review).toContainText("Prepare delivery");
  await expect(review).toContainText("No stock is reserved");
  expect(eligibilityRequests).toEqual([[ready.id, blocked.id], [blocked.id]]);
  const snapshot = await get<SalesDispatchDetail>(queuePath + "/" + ready.id);
  expect(snapshot.deliveries).toEqual([]);
  expect(snapshot.pickId).toBeUndefined();

  const open = readyRow.getByRole("button", { name: ready.externalKey });
  await open.focus();
  await open.press("Enter");
  const quick = page.getByTestId("dispatch-quick");
  await expect(
    quick.getByRole("heading", { name: ready.externalKey }),
  ).toBeVisible();
  await quick.getByRole("button", { name: "Close quick view" }).click();
  await expect(open).toBeFocused();
  await expect(area.getByRole("searchbox")).toHaveValue(customerName);
  await expect(readyRow.getByRole("checkbox")).toBeChecked();
  const columns = page.getByRole("button", { name: "Customize columns" });
  await columns.click();
  const dialog = page.getByRole("dialog", { name: "Customize columns" });
  const column = dialog.getByRole("checkbox", { name: "Delivery notes" });
  const visible = !(await column.isChecked());
  await column.setChecked(visible);
  await dialog.getByRole("button", { name: "Save personal changes" }).click();
  const header = area.getByRole("columnheader", { name: "Delivery notes" });
  await expect(header).toHaveCount(visible ? 1 : 0);
  await page.reload();
  await expect(header).toHaveCount(visible ? 1 : 0);
  await expect(area.getByRole("searchbox")).toHaveValue(customerName);
});

test("books just the reserved part, prints and drafts in context, then hands off the package while the remainder stays open", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const {
    workspace,
    queuePath,
    method,
    customerName,
    address,
    order,
    get,
    response,
  } = await fixture(page);
  const partial = await order("Synthetic partial dispatch", 6, true);
  await page.goto(
    workspace +
      `&q=${encodeURIComponent(partial.externalKey)}&dispatchFilters=1`,
  );
  const area = page.getByTestId("dispatch-list");
  expect(
    await get<SalesDispatchDetail>(queuePath + "/" + partial.id),
  ).toMatchObject({
    row: { status: "partial", reasons: [] },
  });
  await expect(
    area.getByRole("row").filter({ hasText: partial.externalKey }),
  ).toContainText("Partially fulfillable");
  await area.getByRole("button", { name: partial.externalKey }).click();
  const quick = page.getByTestId("dispatch-quick");
  await quick
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  const booking = page.waitForResponse(
    (result) =>
      result
        .url()
        .endsWith(partial.path + "/dispatch-delivery-assistant/book") &&
      result.request().method() === "POST",
  );
  await assistant
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  const note = await response<SalesDeliveryBooking>(await booking);
  expect(note.lines).toEqual([expect.objectContaining({ quantity: 6 })]);
  await expect(assistant).toHaveCount(0);
  await expect(quick.getByText(note.reference, { exact: true })).toBeVisible();
  await expect(
    quick.getByText("Delivery booked.", { exact: true }),
  ).toBeVisible();
  expect(
    await get<SalesDispatchDetail>(queuePath + "/" + partial.id),
  ).toMatchObject({
    row: { status: "processing", shipmentState: "pending" },
    lines: [{ outstanding: 4, delivered: 6, shipped: 0 }],
  });

  await quick.getByRole("button", { name: "Print", exact: true }).click();
  const print = page.getByRole("dialog", { name: /print/i });
  await expect(
    print.getByRole("link", { name: /Print in PDF viewer/ }),
  ).toBeVisible();
  await print
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();

  await quick
    .getByRole("button", { name: "Create invoice draft", exact: true })
    .click();
  const editor = page.getByTestId("sales-invoice-draft");
  await expect(
    editor.getByLabel("Invoice quantity for " + partial.description),
  ).toHaveValue("6");
  const saved = page.waitForResponse(
    (result) =>
      result.url().endsWith("/finance/sales/invoice-drafts") &&
      result.request().method() === "POST",
  );
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  expect(await response<SalesInvoiceDraft>(await saved)).toMatchObject({
    status: "draft",
    lines: [{ quantity: 6 }],
  });
  await expect(
    editor.getByRole("button", { name: "Issue invoice", exact: true }),
  ).toHaveCount(0);
  await quick
    .getByRole("button", { name: "Close invoice draft", exact: true })
    .click();

  await quick
    .getByText("Prepare shipment with a shipping method", { exact: true })
    .click();
  const form = quick.getByRole("form", { name: "Prepare shipment" });
  await quick
    .getByRole("combobox", { name: "Shipping method", exact: true })
    .selectOption(method.id);
  await expect(
    form.getByRole("combobox", { name: "Delivery", exact: true }),
  ).toHaveValue(note.id);
  await form.getByRole("spinbutton", { name: /Parcel quantity/ }).fill("6");
  for (const [label, value] of [
    ["Recipient name", customerName],
    ["Recipient street", address.street],
    ["Recipient postal code", address.postalCode],
    ["Recipient city", address.city],
    ["Recipient country code", "DE"],
    ["Length (mm)", "240"],
    ["Width (mm)", "150"],
    ["Height (mm)", "110"],
    ["Weight (g)", "500"],
  ])
    await form.getByLabel(label!, { exact: true }).fill(value!);
  await form.getByRole("button", { name: "Save shipment" }).click();
  await quick
    .getByRole("link", { name: "Open shipment 1", exact: true })
    .click();
  await expect(page).toHaveURL(/view=shipments&shipment=/);
  const shipmentId = new URL(page.url()).searchParams.get("shipment");
  expect(shipmentId).toBeTruthy();
  const heading = page.locator("#shipment-" + shipmentId);
  await expect(heading).toBeFocused();
  const shipment = page.locator("article").filter({ has: heading });
  await shipment
    .getByText("Shipping method and handover", { exact: true })
    .click();
  const handover = shipment.getByRole("form", { name: "Confirm handover" });
  await handover
    .getByLabel("Tracking number", { exact: true })
    .fill("DISPATCH-" + partial.externalKey);
  await handover.getByRole("checkbox").check();
  await handover
    .getByRole("button", { name: "Confirm dispatch", exact: true })
    .click();
  await expect
    .poll(async () => {
      const { row } = await get<SalesDispatchDetail>(
        queuePath + "/" + partial.id,
      );
      return row.shipmentState;
    })
    .toBe("partial");
  await page.getByRole("link", { name: "Back to dispatch workspace" }).click();
  await expect(
    quick.getByText("Partially shipped", { exact: true }),
  ).toBeVisible();
  await expect(area.getByRole("searchbox")).toHaveValue(partial.externalKey);
  await expect(
    quick.getByRole("button", { name: /Open invoice draft/ }),
  ).toBeVisible();
});
