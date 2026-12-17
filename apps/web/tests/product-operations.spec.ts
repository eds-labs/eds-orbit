import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "requires isolated Inventory, Sales, Logistics and synthetic carrier",
);

async function call<T>(
  page: Page,
  method: "POST" | "PUT",
  url: string,
  data: object,
): Promise<T> {
  const response = await page.request.fetch(url, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
  expect(
    response.status(),
    method + " " + url + " " + (await response.text()),
  ).toBe(200);
  return response.json();
}

test("rechecks the actual destination in Sales and a new recall in Logistics", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  const inventory = api + "/inventory";
  const sales = api + "/finance/sales";
  const logistics = api + "/finance/shipping";
  const key = Date.now().toString();
  const customerName = "Synthetic regulatory customer " + key;
  const articleName = "Synthetic article under hold " + key;
  const stockLocation = "Regulatory scenario warehouse";

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const partner = await call<{ id: string }>(
    page,
    "POST",
    api + "/crm/counterparties",
    { name: customerName, roles: ["customer"] },
  );
  await call(page, "POST", api + "/crm/clients/import", {
    csv:
      "externalKey,company,counterpartyId,contact,email\n" +
      [
        key,
        customerName,
        partner.id,
        "Synthetic purchaser",
        key + "@example.invalid",
      ].join(","),
    confirm: true,
  });
  const context = await page.request.get(sales + "/context");
  expect(context.status()).toBe(200);
  const { companies } = (await context.json()) as {
    companies: Array<{ id: string; name: string }>;
  };
  const companyId = companies.find(
    (company) => company.name === customerName,
  )!.id;
  const article = await call<{
    id: string;
    version: number;
    positions: Array<{ id: string }>;
  }>(page, "POST", inventory + "/articles", {
    sku: "OP-" + key,
    name: articleName,
    baseUnitCode: "piece",
    location: stockLocation,
    activate: true,
  });
  const itemId = article.positions[0]!.id;
  await call(page, "POST", `${inventory}/items/${itemId}/movements`, {
    externalKey: "op-receipt-" + key,
    kind: "receipt",
    delta: 4,
    reason: "Synthetic operating stock",
  });
  await call(page, "PUT", `${inventory}/articles/${article.id}/restrictions`, {
    version: article.version,
    rules: [
      {
        mode: "deny",
        countries: ["FR"],
        actions: ["reserve", "dispatch"],
        startAt: null,
        endAt: null,
        reason: "Synthetic destination hold",
        source: null,
      },
    ],
  });
  const offer = await call<{ id: string }>(page, "POST", sales + "/offers", {
    companyId,
    externalKey: "op-offer-" + key,
    revision: 1,
    snapshot: {
      businessType: "B2B",
      currency: "EUR",
      recipient: {
        name: customerName,
        address: "1 Synthetic Street",
        country: "DE",
      },
      destination: { kind: "delivery", country: "NL" },
      lines: [{ itemId, quantity: 2, unitNet: "30.00", taxBasisPoints: 1900 }],
    },
  });
  await call(page, "POST", `${sales}/offers/${offer.id}/accept`, {});
  const order = await call<{ id: string; lines: Array<{ id: string }> }>(
    page,
    "POST",
    `${sales}/offers/${offer.id}/order`,
    {},
  );

  await page.goto(path + "/sales?erpView=sales-operations");
  const orderSection = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: "Order · " + customerName,
      exact: true,
    }),
  });
  await expect(
    orderSection.getByText("Destination country · NL", { exact: true }),
  ).toBeVisible();
  await orderSection
    .getByText("Change fulfilment destination", { exact: true })
    .click();
  let destination = orderSection.getByRole("form", {
    name: "Change fulfilment destination",
  });
  await destination.getByLabel("Destination country (ISO code)").fill("FR");
  await destination
    .getByRole("button", { name: "Save fulfilment destination" })
    .click();
  await expect(
    orderSection.getByText("Destination country · FR", { exact: true }),
  ).toBeVisible();
  await orderSection
    .getByText("Review rules and holds", { exact: true })
    .click();
  await expect(
    orderSection.getByText("Reservation · Blocked", { exact: true }),
  ).toBeVisible();
  const line = orderSection.getByRole("form", {
    name: articleName,
    exact: true,
  });
  await line.getByLabel("Quantity", { exact: true }).fill("2");
  await line.getByRole("button", { name: "Record", exact: true }).click();
  await expect(line.getByRole("alert")).toContainText(
    "A current country rule or recall blocks this action.",
  );

  await orderSection
    .getByText("Change fulfilment destination", { exact: true })
    .click();
  destination = orderSection.getByRole("form", {
    name: "Change fulfilment destination",
  });
  await destination.getByLabel("Destination country (ISO code)").fill("NL");
  await destination
    .getByRole("button", { name: "Save fulfilment destination" })
    .click();
  await expect(
    orderSection.getByText("Destination country · NL", { exact: true }),
  ).toBeVisible();
  await line.getByRole("button", { name: "Record", exact: true }).click();
  await expect(
    orderSection.getByText(
      "Ordered: 2 piece · Delivered: 0 piece · Outstanding: 2 piece · Reserved 2 piece",
      { exact: true },
    ),
  ).toBeVisible();

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `Sales viewport ${width}`,
    ).toBe(true);
  }

  const recorded = await call<{ id: string }>(
    page,
    "POST",
    `${sales}/orders/${order.id}/deliver`,
    {
      externalKey: "op-delivery-" + key,
      deliveredOn: new Date().toISOString().slice(0, 10),
      lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
    },
  );
  const from = {
    name: "Synthetic sender",
    street: "1 Synthetic Street",
    postalCode: "00000",
    city: "Synthetic city",
    country: "DE",
  };
  const shipment = {
    externalKey: "Held browser shipment " + key,
    deliveryId: recorded.id,
    carrier: "fixture-carrier",
    service: "synthetic parcel",
    parcel: {
      sender: from,
      recipient: { ...from, name: customerName, country: "NL" },
      weightGrams: 500,
      lengthMm: 200,
      widthMm: 100,
      heightMm: 100,
    },
    lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
  };
  const pending = await call<{ id: string }>(page, "POST", logistics, shipment);
  const booked = await call<{ id: string }>(page, "POST", logistics, {
    ...shipment,
    externalKey: "Previous browser label " + key,
  });
  const old = await call<{ labelFileId: string }>(
    page,
    "POST",
    logistics + "/" + booked.id + "/book",
    {},
  );
  expect(old.labelFileId).toBeTruthy();

  const recall = await call<{ id: string; revision: number }>(
    page,
    "POST",
    inventory + "/recalls",
    {
      title: "Synthetic operational recall",
      reason: "Evidence from synthetic examination",
      source: null,
      effectiveAt: new Date(Date.now() - 1000).toISOString(),
      articleIds: [article.id],
    },
  );
  await call(page, "POST", inventory + "/recalls/" + recall.id + "/activate", {
    revision: recall.revision,
    reason: "Approve synthetic hold",
  });
  await page.goto(path + "/logistics");
  await expect(
    page.getByRole("heading", { name: "Shipping and returns", exact: true }),
  ).toBeVisible();
  const row = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: shipment.externalKey, exact: true }),
  });
  await row.getByText("Shipment assessment and holds", { exact: true }).click();
  await expect(
    row.getByText("Active recall hold.", { exact: false }),
  ).toBeVisible();
  await expect(
    row.getByRole("link", { name: "Open affected article" }),
  ).toHaveAttribute("href", new RegExp(recall.id));
  const result = page.waitForResponse(
    (response) =>
      response.url().endsWith("/shipping/" + pending.id + "/book") &&
      response.request().method() === "POST",
  );
  await row.getByRole("button", { name: "Check and resume booking" }).click();
  expect((await result).status()).toBe(409);
  await expect(row.getByRole("alert")).toContainText(
    "A current country rule or recall blocks the shipment.",
  );
  expect(
    (await page.request.get(logistics + "/" + booked.id + "/label")).status(),
  ).toBe(409);
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `viewport ${width}`,
    ).toBe(true);
  }
});
