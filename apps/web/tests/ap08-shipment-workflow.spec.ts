import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace";
import type { ShipmentWorkflowDelivery } from "../../../packages/schemas/src/logistics-shipment-workflow";
import { expect, test, type APIResponse, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_WF04 !== "1" || !existsSync(SEED),
  "needs the isolated AP08 shipment workflow with dispatch and database Files enabled",
);

async function checked<T>(
  response: Pick<APIResponse, "ok" | "url" | "text" | "json">,
): Promise<T> {
  expect(response.ok(), response.url() + ": " + (await response.text())).toBe(
    true,
  );
  return response.json();
}

async function orderFixture(
  page: Page,
  { previousReference, fullDelivery = false }: {
    previousReference?: string;
    fullDelivery?: boolean;
  } = {},
) {
  const { positionProjectId: projectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as { positionProjectId: string };
  if (!previousReference) await signIn(page);
  const api = "/api/projects/" + projectId;
  const sales = api + "/finance/sales";
  const shipping = api + "/finance/shipping";
  const master = shipping + "/master";
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const address = {
    street: "14 Synthetic Lane",
    postalCode: "10115",
    city: "Berlin",
  };
  const description = "Synthetic parcel goods " + id;
  const customerName = "Synthetic shipping customer " + id;

  async function post<T>(path: string, data: unknown) {
    return checked<T>(await page.request.post(path, { headers, data }));
  }
  async function get<T>(path: string) {
    return checked<T>(await page.request.get(path));
  }
  const paymentMethod = await post<{ id: string }>(
    api + "/finance/payment-conditions",
    {
      kind: "method",
      code: "INV-" + id,
      name: "Synthetic invoice " + id,
      validFrom: null,
      validUntil: null,
    },
  );
  const carrier = await post<{ id: string }>(master + "/carriers", {
    code: "WORKFLOW-" + id,
    name: "Synthetic carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await post<{ id: string }>(master + "/accounts", {
    code: "ACCOUNT-" + id,
    name: "Synthetic account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["WORKFLOW-PDF"],
    capabilities: { tracking: true, pdfLabel: true, insurance: false },
  });
  const sender = await post<{ id: string }>(master + "/senders", {
    code: "SENDER-" + id,
    name: "Synthetic sender",
    address: { name: "Synthetic sender", ...address, country: "DE" },
  });
  const method = await post<{ id: string }>(master + "/methods", {
    code: "METHOD-" + id,
    name: "Synthetic manual " + id,
    type: "standard",
    accountId: account.id,
    senderProfileId: sender.id,
    productCode: "WORKFLOW-PDF",
    baseAmount: null,
    baseCurrency: null,
    taxClassId: null,
    transitDays: null,
    insuranceText: null,
    trackingRequired: true,
    mailEnabled: false,
    labelFormat: "pdf",
    defaultPackagingId: null,
  });
  const customer = await post<{ id: string }>(api + "/sales/customers", {
    partnerName: customerName,
  });
  const item = await post<{ id: string }>(sales + "/items", {
    sku: "PARCEL-" + id,
    variant: description,
    location: "Synthetic dispatch",
    unit: "piece",
  });
  await post(`${sales}/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 6,
    reason: "Synthetic receipt",
  });
  const order = await post<{ id: string }>(
    sales + "/order-drafts/save-and-release",
    {
      requestId: randomUUID(),
      draft: {
        id: randomUUID(),
        customerId: customer.id,
        currency: "EUR",
        terms: {
          paymentMethodId: paymentMethod.id,
          shippingAddress: "billing",
          shippingMethodId: method.id,
        },
        address: { ...address, countryCode: "DE" },
        lines: [
          {
            id: randomUUID(),
            description,
            itemId: item.id,
            unit: "piece",
            quantity: fullDelivery ? 6 : 10,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    },
  );
  const path = sales + "/orders/" + order.id;
  if (fullDelivery) {
    const readiness = await get<{ readinessToken: string }>(
      path + "/shipping-readiness",
    );
    await post(path + "/shipping-readiness/confirm-pick", {
      requestId: randomUUID(),
      readinessToken: readiness.readinessToken,
    });
  } else {
    await checked(
      await page.request.put(path + "/shipping-readiness/policy", {
        headers,
        data: { expectedPolicyVersion: 0, partialDeliveryAllowed: true },
      }),
    );
  }
  const detailPath = sales + "/dispatch-workspace/" + order.id;
  const { row } = await get<SalesDispatchDetail>(detailPath);
  const list = page.getByTestId("dispatch-list");
  if (previousReference) {
    await page
      .getByTestId("dispatch-quick")
      .getByRole("button", { name: "Close quick view" })
      .click();
    await expect(
      list.getByRole("button", { name: previousReference, exact: true }),
    ).toBeFocused();
    const search = list.getByRole("searchbox", { name: "Order or customer" });
    await search.fill(row.orderReference);
    await expect(search).toHaveValue(row.orderReference);
    await list.getByRole("button", { name: "Search", exact: true }).click();
  } else {
    await page.goto(
      `/p/${projectId}/logistics?view=dispatch&q=${encodeURIComponent(row.orderReference)}&dispatchFilters=1`,
    );
  }
  await list
    .getByRole("button", { name: row.orderReference, exact: true })
    .click();
  const quick = page.getByTestId("dispatch-quick");
  await quick
    .getByRole("button", {
      name: fullDelivery ? "Continue picking" : "Prepare delivery",
      exact: true,
    })
    .click();
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith(path + "/dispatch-delivery-assistant/book") &&
      response.request().method() === "POST",
  );
  await page
    .getByTestId("sales-delivery-assistant")
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  const booked = await checked<SalesDeliveryBooking>(await response);
  expect(booked.lines.map(({ quantity }) => quantity)).toEqual([6]);
  return {
    reference: row.orderReference,
    detail: () => get<SalesDispatchDetail>(detailPath),
    delivery: () =>
      get<ShipmentWorkflowDelivery>(
        `${shipping}/workflow/deliveries/${booked.id}`,
      ),
    shipping,
    methodId: method.id,
    customerName,
  };
}

function labelPdf(text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: [288, 432], margin: 15 });
    const chunks: Buffer[] = [];
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("error", reject);
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.text(text);
    pdf.rect(15, 50, 180, 90).stroke();
    pdf.end();
  });
}

async function addParcel(
  page: Page,
  fixture: Awaited<ReturnType<typeof orderFixture>>,
  quantity: string,
  weight: string,
) {
  const panel = page.getByTestId("delivery-shipment-workflow");
  await panel.getByText("Add parcel", { exact: true }).click();
  const form = panel.getByRole("form", { name: "Prepare shipment" });
  await expect(
    panel.getByRole("combobox", { name: "Shipping method", exact: true }),
  ).toHaveValue(fixture.methodId);
  await expect(
    panel.getByText("Delivery note address", { exact: true }).locator(".."),
  ).toContainText(fixture.customerName);
  await form.getByLabel("Weight (g)", { exact: true }).fill(weight);
  await form.getByLabel("Length (mm)", { exact: true }).fill("180");
  await form.getByLabel("Width (mm)", { exact: true }).fill("120");
  await form.getByLabel("Height (mm)", { exact: true }).fill("100");
  await form
    .getByRole("spinbutton", { name: /^Parcel quantity/ })
    .fill(quantity);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(fixture.shipping + "/managed") &&
      response.request().method() === "POST",
  );
  await form.getByRole("button", { name: "Save parcel", exact: true }).click();
  const { shipmentId } = await checked<{ shipmentId: string }>(await saved);
  const card = panel.locator(`[data-parcel-id="${shipmentId}"]`);
  await expect(card).toBeVisible();
  return { shipmentId, card };
}

test("completes a standard delivery from a confirmed pick without leaving dispatch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await orderFixture(page, { fullDelivery: true });
  const quick = page.getByTestId("dispatch-quick");
  const url = page.url();
  const reserved = await fixture.detail();
  expect(reserved).toMatchObject({
    row: { shipmentState: "pending" },
    lines: [{ outstanding: 0, delivered: 6, shipped: 0 }],
  });
  const { card, shipmentId } = await addParcel(page, fixture, "6", "800");
  await card
    .getByRole("button", { name: "Store PDF label", exact: true })
    .click();
  const upload = card.getByRole("form", { name: "Store shipping label" });
  await upload.getByLabel("Label file (PDF)").setInputFiles({
    name: "wf10-synthetic-label.pdf",
    mimeType: "application/pdf",
    buffer: await labelPdf("WF.10 test label"),
  });
  await upload
    .getByRole("button", { name: "Save PDF label", exact: true })
    .click();
  await expect(card.getByText("PDF stored", { exact: true })).toBeVisible();
  expect((await fixture.detail()).row.shipmentState).toBe("pending");
  const labelId = (await fixture.delivery()).items.find(
    ({ id }) => id === shipmentId,
  )?.labelFileId;
  expect(labelId).toBeTruthy();

  await card
    .getByRole("button", { name: "Record handover", exact: true })
    .click();
  const handover = card.getByRole("form", { name: "Confirm handover" });
  await handover
    .getByLabel("Tracking number", { exact: true })
    .fill("WF10-SYNTHETIC");
  await handover
    .getByRole("checkbox", { name: "The parcel was handed over." })
    .check();
  await handover
    .getByRole("button", { name: "Confirm handover", exact: true })
    .click();
  await expect
    .poll(async () => (await fixture.detail()).row.shipmentState)
    .toBe("shipped");
  expect(await fixture.detail()).toMatchObject({
    row: { status: "shipped" },
    lines: [{ outstanding: 0, delivered: 6, shipped: 6 }],
  });
  expect((await fixture.delivery()).items).toMatchObject([
    { id: shipmentId, labelFileId: labelId, trackingNumber: "WF10-SYNTHETIC" },
  ]);
  await expect(page).toHaveURL(url);
  await expect(
    quick.getByRole("button", { name: "Create invoice draft", exact: true }),
  ).toBeVisible();
});

test("shares parcel editing, stored label printing, cancellation and batch handover with the delivery note", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await orderFixture(page);
  const panel = page.getByTestId("delivery-shipment-workflow");
  const cards = panel.getByTestId("shipment-workflow-parcel");

  const one = await addParcel(page, fixture, "2", "400");
  await one.card
    .getByRole("button", { name: "Edit parcel", exact: true })
    .click();
  const editor = one.card.getByRole("form", { name: "Edit parcel" });
  await expect(
    editor.getByRole("spinbutton", { name: /^Parcel quantity/ }),
  ).toHaveValue("2");
  await editor.getByLabel("Weight (g)", { exact: true }).fill("450");
  await editor
    .getByRole("button", { name: "Save parcel changes", exact: true })
    .click();
  await expect(one.card).toContainText("450 g");
  const two = await addParcel(page, fixture, "3", "620");
  const three = await addParcel(page, fixture, "1", "250");
  await expect(cards).toHaveCount(3);
  await three.card
    .getByRole("button", { name: "Cancel parcel", exact: true })
    .click();
  await three.card
    .getByLabel("Cancellation reason")
    .fill("Synthetic package allocation corrected");
  await three.card
    .getByRole("button", { name: "Confirm cancellation", exact: true })
    .click();
  await expect(three.card).toContainText("Cancelled");
  await expect(
    three.card.getByRole("button", {
      name: "Create replacement parcel",
      exact: true,
    }),
  ).toBeVisible();

  for (const [index, parcel] of [one, two].entries()) {
    await parcel.card
      .getByRole("button", { name: "Store PDF label", exact: true })
      .click();
    const form = parcel.card.getByRole("form", {
      name: "Store shipping label",
    });
    await form.getByLabel("Label file (PDF)").setInputFiles({
      name: "synthetic-label.pdf",
      mimeType: "application/pdf",
      buffer: await labelPdf("Synthetic shipping label " + index),
    });
    await form
      .getByRole("button", { name: "Save PDF label", exact: true })
      .click();
    await expect(
      parcel.card.getByText("PDF stored", { exact: true }),
    ).toBeVisible();
  }
  const before = await fixture.delivery();
  expect(before.items.filter(({ labelFileId }) => labelFileId)).toHaveLength(2);
  expect(before.items.every(({ handedOverAt }) => handedOverAt === null)).toBe(
    true,
  );

  await page
    .getByTestId("dispatch-quick")
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  await expect(panel).toBeVisible();
  await expect(cards).toHaveCount(3);
  await expect(one.card).toContainText("450 g");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);

  await one.card
    .getByRole("button", { name: "View label", exact: true })
    .click();
  const preview = page.getByRole("dialog", { name: "View shipping label" });
  const download = preview.getByRole("link", { name: "Download label" });
  await expect(download).toBeVisible();
  if (await page.evaluate(() => navigator.pdfViewerEnabled)) {
    await page.setViewportSize({ width: 390, height: 300 });
    const viewer = preview.locator('iframe[title="Shipping label PDF"]');
    const rootFontSize = await page.locator("html").evaluate((root) =>
      parseFloat(getComputedStyle(root).fontSize),
    );
    await expect(viewer).toHaveCSS("min-height", `${rootFontSize * 10}px`);
    await expect(download).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await preview.getByRole("button", { name: "Close preview" }).click();

  await panel
    .getByRole("button", { name: "Select all parcels for batch" })
    .click();
  await panel
    .getByRole("button", { name: "Load labels for printing", exact: true })
    .click();
  const batch = panel.getByRole("region", { name: "Batch processing" });
  await expect(
    batch.getByRole("button", { name: "Print all approved labels" }),
  ).toBeVisible();
  await expect(
    batch.getByRole("button", { name: "Print parcel label" }),
  ).toHaveCount(2);
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(
      HTMLIFrameElement.prototype,
      "contentWindow",
    )!;
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      ...original,
      get() {
        const view = original.get!.call(this) as Window | null;
        if (view && this.title === "Shipping labels") {
          view.print = () => {
            const dimensions = Array.from(view.document.images, (image) => [
              image.naturalWidth,
              image.naturalHeight,
            ]);
            document.documentElement.dataset.shipmentPrintPages =
              JSON.stringify(dimensions);
            view.dispatchEvent(new Event("afterprint"));
          };
        }
        return view;
      },
    });
  });
  await batch
    .getByRole("button", { name: "Print all approved labels" })
    .click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-shipment-print-pages",
    "[[1200,1800],[1200,1800]]",
    { timeout: 45_000 },
  );
  await batch.getByRole("button", { name: "Close batch result" }).click();

  await panel
    .getByRole("button", { name: "Select all parcels for batch" })
    .click();
  await batch.getByRole("button", { name: "Prepare handovers" }).click();
  await batch
    .getByLabel("Tracking number · " + one.shipmentId)
    .fill("SYNTHETIC-TRACK-1");
  await batch
    .getByLabel("Tracking number · " + two.shipmentId)
    .fill("SYNTHETIC-TRACK-2");
  await batch.getByRole("button", { name: "Check handovers" }).click();
  await batch
    .getByRole("checkbox", {
      name: "The ready parcels were handed over or picked up.",
    })
    .check();
  await batch.getByRole("button", { name: "Confirm handovers" }).click();
  await expect(one.card).toContainText("SYNTHETIC-TRACK-1");
  await expect(two.card).toContainText("SYNTHETIC-TRACK-2");
  const final = await fixture.delivery();
  for (const parcel of [one, two]) {
    const saved = final.items.find(({ id }) => id === parcel.shipmentId);
    expect(saved?.handedOverAt).toEqual(expect.any(String));
    expect(saved?.labelFileId).toBe(
      before.items.find(({ id }) => id === parcel.shipmentId)?.labelFileId,
    );
  }
  expect(
    final.items.find(({ id }) => id === three.shipmentId)?.cancellationState,
  ).toBe("cancelled");
  expect((await fixture.detail()).deliveries).toHaveLength(1);
});

test("keeps selected packages from more than one order in the central batch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const firstDelivery = await orderFixture(page);
  const first = await addParcel(page, firstDelivery, "6", "440");
  await first.card
    .getByRole("checkbox", { name: "Select parcel for batch" })
    .check();

  const secondDelivery = await orderFixture(page, {
    previousReference: firstDelivery.reference,
  });
  const second = await addParcel(page, secondDelivery, "6", "560");
  await second.card
    .getByRole("checkbox", { name: "Select parcel for batch" })
    .check();
  const batch = page.getByRole("region", { name: "Batch processing" });
  await expect(batch).toContainText("2 parcels selected");
  await batch
    .getByRole("button", { name: "Book test labels", exact: true })
    .click();
  for (const { shipmentId } of [first, second]) {
    const result = batch.getByRole("listitem").filter({ hasText: shipmentId });
    await expect(result).toContainText("Skipped");
    await expect(result).toContainText(
      "Test booking is unavailable for this parcel.",
    );
  }
});
