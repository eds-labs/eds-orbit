import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { APIResponse, Response } from "@playwright/test";
import type {
  DirectFulfillmentSummary,
  DirectPurchasingDetail,
  DirectSalesView,
} from "../../../packages/schemas/src/direct-fulfillment";
import type { SupplierDropshippingFeeView } from "../../../packages/schemas/src/purchasing-dropshipping-fee";
import type { SupplierFreightView } from "../../../packages/schemas/src/purchasing-freight";
import type { SupplierOrderMinimumView } from "../../../packages/schemas/src/purchasing-order-minimum";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" ||
    process.env.E2E_AP02_DIRECT !== "1" ||
    !existsSync(SEED),
  "requires an isolated AP02 direct-fulfillment browser project",
);

async function success<T>(response: APIResponse | Response): Promise<T> {
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return JSON.parse(text) as T;
}

test("requests dropshipping in Sales, releases the supplier order in Purchasing, and records shipment and tracking after freezing supplier order charges", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const workflow = "/fulfillment/dropshipping";
  const headers = { origin: new URL(page.url()).origin };
  const suffix = randomUUID().slice(0, 8);
  const recipient = `Synthetic dropshipping recipient ${suffix}`;
  const street = "7 Synthetic Delivery Lane";
  const supplierName = `Synthetic dropshipping supplier ${suffix}`;
  const supplierSku = `DIRECT-SKU-${suffix}`;
  const tracking = `TRACK-DIRECT-${suffix}`;
  const sku = `DIRECT-${suffix}`;

  function mutate<T>(method: "POST" | "PUT", path: string, data?: object) {
    return page.request
      .fetch(api + path, { method, headers, data })
      .then(success<T>);
  }
  async function submit<T>(path: string, act: () => Promise<void>) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (result) =>
          new URL(result.url()).pathname === api + path &&
          result.request().method() === "POST",
      ),
      act(),
    ]);
    return success<T>(response);
  }

  const partner = await mutate<{ id: string }>("POST", "/crm/counterparties", {
    name: recipient,
    roles: ["customer"],
  });
  await mutate("POST", "/crm/clients/import", {
    csv:
      "externalKey,company,counterpartyId,contact,email\n" +
      [
        `direct-customer-${suffix}`,
        recipient,
        partner.id,
        "Synthetic dispatch contact",
        `direct-customer-${suffix}@example.invalid`,
      ].join(","),
    confirm: true,
  });
  const clients = await page.request
    .get(api + "/crm/clients")
    .then(
      success<{ companies: Array<{ id: string; counterpartyId: string }> }>,
    );
  const companyId = clients.companies.find(
    (company) => company.counterpartyId === partner.id,
  )?.id;
  expect(companyId).toBeDefined();
  const article = await mutate<{
    id: string;
    positions: Array<{ id: string; onHand: number; reserved: number }>;
  }>("POST", "/inventory/articles", {
    sku,
    name: `Synthetic direct article ${suffix}`,
    baseUnitCode: "piece",
    location: "Synthetic dispatch regression",
    activate: true,
  });
  const position = article.positions[0]!;
  expect(position).toBeDefined();
  expect(position).toMatchObject({ onHand: 0, reserved: 0 });

  const supplier = await mutate<{ id: string }>(
    "POST",
    "/purchasing/suppliers",
    {
      partnerName: supplierName,
    },
  );
  const approvalPath = `/purchasing/suppliers/${supplier.id}/dropshipping`;
  const policy = await page.request
    .get(api + approvalPath)
    .then(success<{ version: number }>);
  await mutate("PUT", approvalPath, {
    version: policy.version,
    enabled: true,
    countries: ["DE"],
  });
  const feePath = `${approvalPath}-fee`;
  const supplierProfile = `/p/${projectId}/purchasing?supplier=${supplier.id}`;
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(supplierProfile);
  await page
    .getByRole("combobox", { name: "Section", exact: true })
    .selectOption({ label: "Dropshipping" });
  await page.getByRole("button", { name: "Edit fee", exact: true }).click();
  const feeDialog = page.getByRole("dialog", {
    name: "Dropshipping fee",
    exact: true,
  });
  await feeDialog
    .getByRole("checkbox", { name: "Charge a fee per order" })
    .check();
  await feeDialog.getByLabel("Net fee per order").fill("3.210009");
  await feeDialog.getByLabel("Currency code").fill("EUR");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath("ap02-dropshipping-fee-profile-390.png"),
  });
  await feeDialog
    .getByRole("button", { name: "Save fee", exact: true })
    .click();
  await expect(feeDialog).toBeHidden();
  await expect(page.getByText("3.210009 EUR", { exact: true })).toBeVisible();
  const minimumPath = `/purchasing/suppliers/${supplier.id}/order-minimum`;
  const currentMinimum = await page.request
    .get(api + minimumPath)
    .then(success<SupplierOrderMinimumView>);
  await mutate("PUT", minimumPath, {
    version: currentMinimum.version,
    minimumOrder: {
      currency: "EUR",
      minimumNet: "30",
      surchargeNet: "1.345678",
    },
  });
  const freightPath = `/purchasing/suppliers/${supplier.id}/freight`;
  const currentFreight = await page.request
    .get(api + freightPath)
    .then(success<SupplierFreightView>);
  await mutate("PUT", freightPath, {
    version: currentFreight.version,
    freight: { currency: "EUR", net: "2.000003", freeFromNet: "25" },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await mutate<{ id: string; version: number }>(
    "POST",
    sources,
    {
      articleId: article.id,
      supplierSku,
      dropshipping: { enabled: true, countries: ["DE"] },
    },
  );
  await mutate("POST", `${sources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "12.345001",
    validFrom: "2026-01-01",
  });

  const offer = await mutate<{ id: string }>("POST", "/finance/sales/offers", {
    companyId,
    externalKey: `direct-sales-${suffix}`,
    revision: 1,
    snapshot: {
      businessType: "B2B",
      currency: "EUR",
      destination: { kind: "delivery", country: "DE" },
      recipient: {
        name: recipient,
        address: "9 Synthetic Billing Square",
        country: "DE",
      },
      lines: [
        {
          itemId: position.id,
          quantity: 2,
          unitNet: "30",
          taxBasisPoints: 1900,
        },
      ],
    },
  });
  await mutate("POST", `/finance/sales/offers/${offer.id}/accept`);
  const order = await mutate<{ id: string }>(
    "POST",
    `/finance/sales/offers/${offer.id}/order`,
  );

  const salesPath = `/p/${projectId}/sales?erpView=sales-operations`;
  await page.goto(salesPath);
  const orderPanel = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: `Order · ${recipient}`,
      exact: true,
    }),
  });
  const direct = orderPanel.getByRole("region", { name: "Dropshipping" });
  await direct
    .getByRole("button", { name: "Request dropshipping", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Request dropshipping",
    exact: true,
  });
  await dialog.getByLabel("Recipient", { exact: true }).fill(recipient);
  await dialog.getByLabel("Street and house number").fill(street);
  await dialog.getByLabel("Postal code").fill("10115");
  await dialog.getByLabel("City", { exact: true }).fill("Berlin");
  await expect(dialog.getByLabel("Destination country")).toHaveValue("DE");
  const requested = await submit<DirectSalesView>(
    `${workflow}/sales/${order.id}`,
    () => dialog.getByRole("button", { name: "Send to Purchasing" }).click(),
  );
  expect(requested.fulfillment).toMatchObject({
    state: "requested",
    country: "DE",
  });
  const fulfillmentId = requested.fulfillment!.id;
  await expect(direct.getByText("Requested from Purchasing")).toBeVisible();
  await direct
    .getByRole("link", { name: "Open dropshipping in Purchasing" })
    .click();

  const release = page.getByRole("form", { name: "Purchase release" });
  await release
    .getByRole("combobox", { name: "Supplier", exact: true })
    .selectOption(supplier.id);
  await expect(
    release.getByRole("combobox", { name: "Source for line 1" }),
  ).toHaveValue(source.id);
  await release
    .getByRole("combobox", { name: "Purchase currency" })
    .selectOption("EUR");
  await expect(
    release.getByText("3.210009 EUR", { exact: true }),
  ).toBeVisible();
  const amountPreview = release.getByRole("button", {
    name: "Preview purchase amounts",
    exact: true,
  });
  await expect(
    release.getByRole("button", { name: "Release direct fulfillment" }),
  ).toBeDisabled();
  await amountPreview.click();
  await expect(
    release.getByText("31.245692 EUR", { exact: true }),
  ).toBeVisible();
  const reviewed = await page.request
    .get(api + feePath)
    .then(success<SupplierDropshippingFeeView>);
  const cost = await mutate<SupplierDropshippingFeeView>("PUT", feePath, {
    version: reviewed.version,
    fee: { currency: "EUR", net: "4.210009" },
  });
  const releaseButton = release.getByRole("button", {
    name: "Release direct fulfillment",
  });
  const [stale] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${api}${workflow}/purchasing/${fulfillmentId}/release` &&
        response.request().method() === "POST",
    ),
    releaseButton.click(),
  ]);
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "PURCHASE_MINIMUM_VERSION_CONFLICT" },
  });
  await expect(releaseButton).toBeDisabled();
  await release.getByRole("button", { name: "Reload supplier terms" }).click();
  await expect(
    release.getByText("4.210009 EUR", { exact: true }),
  ).toBeVisible();
  await expect(
    release.getByRole("combobox", { name: "Purchase currency" }),
  ).toHaveValue("EUR");
  await expect(
    release.getByRole("combobox", { name: "Source for line 1" }),
  ).toHaveValue(source.id);
  await expect(releaseButton).toBeDisabled();
  await amountPreview.click();
  await expect(
    release.getByText("32.245692 EUR", { exact: true }),
  ).toBeVisible();
  const approved = await submit<DirectFulfillmentSummary>(
    `${workflow}/purchasing/${fulfillmentId}/release`,
    () =>
      release
        .getByRole("button", { name: "Release direct fulfillment" })
        .click(),
  );
  expect(approved).toMatchObject({ state: "released", country: "DE" });
  const purchased = await page.request
    .get(`${api}${workflow}/purchasing/${fulfillmentId}`)
    .then(success<DirectPurchasingDetail>);
  expect(purchased.released).toMatchObject({
    address: { name: recipient, street, country: "DE" },
    quote: {
      supplierId: supplier.id,
      supplierVersion: cost.version,
      amounts: {
        goodsNet: "24.690002",
        fee: { net: "4.210009", currency: "EUR" },
        minimumOrder: {
          currency: "EUR",
          minimumNet: "30.000000",
          surchargeNet: "1.345678",
          appliedSurchargeNet: "1.345678",
        },
        freight: {
          currency: "EUR",
          net: "2.000003",
          freeFromNet: "25.000000",
          appliedFreightNet: "2.000003",
          waived: false,
        },
        totalNet: "32.245692",
      },
      lines: [{ quantity: 2, sourceId: source.id }],
    },
  });
  await mutate("PUT", feePath, {
    version: cost.version,
    fee: { currency: "USD", net: "99" },
  });
  await page.reload();
  await expect(page.getByText("32.245692 EUR", { exact: true })).toBeVisible();
  await expect(page.getByText("4.210009 EUR", { exact: true })).toBeVisible();
  await page
    .getByText("32.245692 EUR", { exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-freight-direct-1440.png"),
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.getByText("32.245692 EUR", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page
    .getByText("32.245692 EUR", { exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-freight-direct-390.png"),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const releasedHeading = page.getByRole("heading", {
    name: "Supplier handoff",
    exact: true,
  });
  await expect(releasedHeading).toBeVisible();
  await expect(page.getByText(street, { exact: false })).toBeVisible();
  await releasedHeading.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-direct-purchasing-1440.png"),
  });

  await page.goto(`/p/${projectId}/logistics`);
  const erp = page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
  const shipping = erp.getByRole("button", { name: "Shipping", exact: true });
  await expect(shipping).toBeVisible();
  if ((await shipping.getAttribute("aria-expanded")) === "false")
    await shipping.click();
  await erp
    .getByRole("link", { name: "Supplier dispatch", exact: true })
    .click();
  const dispatchPanel = page
    .locator("section")
    .filter({ hasText: fulfillmentId });
  await expect(
    dispatchPanel.getByRole("heading", { name: "Ready for dispatch · DE" }),
  ).toBeVisible();
  await expect(dispatchPanel.getByText(street, { exact: false })).toHaveCount(
    0,
  );
  await dispatchPanel.getByText("Record dispatch", { exact: true }).click();
  const dispatch = dispatchPanel.getByRole("form", {
    name: "Confirm supplier dispatch",
  });
  await dispatch.getByLabel("Carrier code").fill("synthetic-carrier");
  await dispatch.getByLabel("Shipping service").fill("Synthetic direct parcel");
  await dispatch.getByLabel("Tracking number").fill(tracking);
  await dispatch
    .getByRole("checkbox", { name: "The supplier has confirmed dispatch." })
    .check();
  const dispatched = await submit<DirectFulfillmentSummary>(
    `${workflow}/logistics/${fulfillmentId}/dispatch`,
    () =>
      dispatch
        .getByRole("button", { name: "Record supplier dispatch" })
        .click(),
  );
  expect(dispatched).toMatchObject({
    state: "dispatched",
    tracking: { number: tracking, state: "in_transit" },
  });
  await expect(
    dispatchPanel.getByText(new RegExp(`${tracking} · In transit`)),
  ).toBeVisible();
  await dispatchPanel
    .getByText("Record tracking status", { exact: true })
    .click();
  const status = dispatchPanel.getByRole("form", {
    name: "Record tracking status",
  });
  await status
    .getByRole("combobox", { name: "New status" })
    .selectOption("delivered");
  await submit(`${workflow}/logistics/${fulfillmentId}/tracking`, () =>
    status.getByRole("button", { name: "Save tracking update" }).click(),
  );
  await expect(
    dispatchPanel.getByText(new RegExp(`${tracking} · Delivered`)),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await dispatchPanel.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`ap02-direct-logistics-${width}.png`),
      });
    }
  }

  const stock = await page.request
    .get(`${api}/inventory/articles/${article.id}`)
    .then(success<typeof article>);
  expect(stock.positions).toMatchObject([
    { id: position.id, onHand: 0, reserved: 0 },
  ]);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(salesPath);
  await expect(
    direct.getByText(new RegExp(`Tracking number ${tracking}`)),
  ).toBeVisible();
  const delivered = direct.getByText(/^Delivered ·/);
  await expect(delivered).toBeVisible();
  await delivered.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("ap02-direct-sales-390.png"),
  });
});
