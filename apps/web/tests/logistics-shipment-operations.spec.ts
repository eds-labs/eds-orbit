import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_10 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.10 browser fixture",
);

test("splits a delivery, tracks its actual fee and confirms a manual PDF return", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const shipping = api + "/finance/shipping";
  const sales = api + "/finance/sales";
  const master = shipping + "/master";
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const address = {
    street: "11 Synthetic Way",
    postalCode: "10115",
    city: "Berlin",
  };
  const recipient = "Synthetic recipient " + id;

  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }
  async function read<T>(path: string): Promise<T> {
    const response = await page.request.get(path);
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }

  const carrier = await book<{ id: string }>(master + "/carriers", {
    code: "LOCAL-" + id,
    name: "Synthetic carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await book<{ id: string }>(master + "/accounts", {
    code: "ACCOUNT-" + id,
    name: "Synthetic account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["SERVICE-1"],
    capabilities: { tracking: true, pdfLabel: false, insurance: false },
  });

  const sender = await book<{ id: string }>(master + "/senders", {
    code: "SENDER-" + id,
    name: "Berlin site",
    address: { name: "Synthetic Sender", ...address, country: "DE" },
  });
  const method = await book<{ id: string; name: string; version: number }>(
    master + "/methods",
    {
      code: "METHOD-" + id,
      name: "Synthetic manual " + id,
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
    },
  );
  const item = await book<{ id: string }>(sales + "/items", {
    sku: "METHOD-" + id,
    variant: "Standard",
    location: "Synthetic dispatch",
    unit: "piece",
  });
  await book(`${sales}/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 6,
    reason: "Synthetic receipt",
  });
  const customer = await book<{ id: string }>(api + "/sales/customers", {
    partnerName: recipient,
  });
  const draft = await book<{ id: string; version: number }>(
    sales + "/order-drafts",
    {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: { ...address, countryCode: "DE" },
      lines: [
        {
          id: randomUUID(),
          description: recipient,
          itemId: item.id,
          unit: "piece",
          quantity: 6,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const orderPath = sales + "/orders/" + draft.id;
  const { approvalHash } = await read<{ approvalHash: string }>(
    orderPath + "/release-preview",
  );
  const order = await book<{ lines: [{ id: string }] }>(
    orderPath + "/release",
    { expectedVersion: draft.version, approvalHash, confirmed: true },
  );
  const lines = [{ lineId: order.lines[0].id, quantity: 6 }];
  await book(orderPath + "/reserve", { externalKey: randomUUID(), lines });
  const delivery = await book<{ id: string }>(orderPath + "/deliver", {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines,
  });

  await page.goto(`/p/${projectId}/logistics?view=shipments`);

  async function prepare(amount: string, remaining: number) {
    await page
      .getByText("Prepare shipment with a shipping method", { exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Shipping method", exact: true })
      .selectOption(method.id);
    const form = page.getByRole("form", { name: "Prepare shipment" });
    await form
      .getByRole("combobox", { name: "Delivery", exact: true })
      .selectOption(delivery.id);
    const positions = form.getByRole("group", { name: "Parcel positions" });
    await expect(
      positions.getByText(new RegExp("Remaining " + remaining)),
    ).toBeVisible();
    await positions
      .getByRole("spinbutton", { name: /Parcel quantity/ })
      .fill(amount);
    for (const [label, value] of [
      ["Recipient name", recipient],
      ["Recipient street", address.street],
      ["Recipient postal code", address.postalCode],
      ["Recipient city", address.city],
      ["Recipient country code", "DE"],
      ["Length (mm)", "240"],
      ["Width (mm)", "150"],
      ["Height (mm)", "110"],
      ["Weight (g)", "500"],
    ])
      await form.getByLabel(label, { exact: true }).fill(value!);
    await form.getByRole("button", { name: "Save shipment" }).click();
  }
  await prepare("4", 6);
  await expect(
    page.getByText("Shipping method and handover", { exact: true }),
  ).toHaveCount(1);
  await prepare("2", 2);
  await expect(
    page.getByText("Shipping method and handover", { exact: true }),
  ).toHaveCount(2);
  const remaining = await read<{ items: Array<{ remainingQuantity: number }> }>(
    shipping + "/deliveries/" + delivery.id + "/parcel-lines",
  );
  expect(remaining.items[0]?.remainingQuantity).toBe(0);
  const overview = await read<{
    shipments: Array<{
      deliveryId: string;
      lines: Array<{ quantity: number }>;
    }>;
  }>(shipping);
  expect(
    overview.shipments
      .filter((entry) => entry.deliveryId === delivery.id)
      .map((entry) => entry.lines[0]!.quantity)
      .sort(),
  ).toEqual([2, 4]);

  await page
    .getByText("Shipping method and handover", { exact: true })
    .last()
    .click();
  const handover = page.getByRole("form", { name: "Confirm handover" });
  await handover
    .getByLabel("Tracking number", { exact: true })
    .fill("TRACK-" + id);
  await handover
    .getByLabel("Actual cost amount", { exact: true })
    .fill("1.234");
  await handover
    .getByRole("combobox", { name: /^Actual cost currency/ })
    .selectOption("KWD");
  await handover.getByRole("checkbox").check();
  await handover.getByRole("button", { name: "Confirm dispatch" }).click();
  await expect(
    page.getByText(/Actual shipping cost.*KWD.*1[.]234/),
  ).toBeVisible();

  await page
    .getByText("Record external tracking event", { exact: true })
    .click();
  const update = page.getByRole("form", { name: "Record tracking event" });
  await update
    .getByRole("combobox", { name: "Tracking status", exact: true })
    .selectOption("delivered");
  const shippingRefresh = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().endsWith("/finance/shipping") &&
      response.ok(),
  );
  await update.getByRole("button", { name: "Save tracking event" }).click();
  await shippingRefresh;
  await expect(page.getByText(/Dispatched manually.*Delivered/)).toBeVisible();

  const dispatched = page
    .locator("article")
    .filter({ hasText: /Dispatched manually.*Delivered/ });
  await dispatched
    .getByRole("button", { name: "Create return", exact: true })
    .click();
  const request = page.getByRole("dialog", { name: "Create return" });
  await request
    .getByLabel("Return reason", { exact: true })
    .fill("Synthetic return");
  await request
    .getByLabel("Customer message", { exact: true })
    .fill("Synthetic return confirmation");
  await request.getByRole("spinbutton", { name: /Return quantity:/ }).fill("1");
  await request
    .getByRole("textbox", { name: /Line reason:/ })
    .fill("Synthetic inspection");
  await request
    .getByRole("combobox", { name: /Requested handling:/ })
    .selectOption("inspect");
  await request
    .getByRole("combobox", { name: "Transport mode", exact: true })
    .selectOption("road");
  await request
    .getByRole("combobox", { name: "Condition", exact: true })
    .selectOption("normal");
  for (const [label, value] of [
    ["Carrier code", "external-return"],
    ["Service", "manual-return"],
    ["Packaging", "carton"],
    ["Parcel weight in g", "500"],
    ["Parcel length in mm", "240"],
    ["Parcel width in mm", "150"],
    ["Parcel height in mm", "110"],
  ])
    await request.getByLabel(label, { exact: true }).fill(value!);
  const createdReturnResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/finance/returns") &&
      response.ok(),
  );
  await request.getByRole("button", { name: "Save return" }).click();
  const createdReturn = (await (await createdReturnResponse).json()) as {
    id: string;
    shipmentId: string;
  };
  const returned = page
    .locator("article")
    .filter({ has: page.locator("#shipment-" + createdReturn.shipmentId) });
  await returned.getByText("External return label", { exact: true }).click();
  await returned
    .getByLabel("Upload PDF return label", { exact: true })
    .setInputFiles({
      name: "return-label.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
  await expect(returned.getByRole("status")).toHaveText("PDF label saved.");
  const labelHref = await returned
    .getByRole("link", { name: "Download label", exact: true })
    .getAttribute("href");
  const pdf = await page.request.get(labelHref!);
  expect(pdf.ok()).toBe(true);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  const returnDispatch = returned.getByRole("form", {
    name: "Confirm return transport",
  });
  await returnDispatch.getByLabel("Actual cost amount", { exact: true }).fill("1.50");
  await returnDispatch.getByRole("combobox", { name: /^Actual cost currency/ }).selectOption("EUR");
  await returnDispatch.getByRole("checkbox").check();
  await returnDispatch
    .getByRole("button", { name: "Confirm return transport" })
    .click();
  await expect(
    returned.getByText(/Dispatched manually.*In transit/),
  ).toBeVisible();
  await expect(returned.getByText(/Actual shipping cost.*EUR.*1[.]50/)).toBeVisible();
});
