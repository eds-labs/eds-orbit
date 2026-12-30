import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { revealDocumentActions } from "./ap08-header-helpers";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_08C !== "1" || !existsSync(SEED),
  "needs the isolated AP04.08c browser fixture",
);

test("maintains two shipping accounts and records a managed handover with required tracking", async ({
  page,
}) => {
  test.setTimeout(150_000);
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

  await page.goto(`/p/${projectId}/logistics?view=carriers`);
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  const carrierEditor = page.getByRole("form", {
    name: "Edit shipping carrier",
  });
  await carrierEditor
    .getByLabel("Code", { exact: true })
    .fill("TEST-CARRIER-" + id);
  await carrierEditor
    .getByLabel("Name", { exact: true })
    .fill("Synthetic carrier " + id);
  await carrierEditor
    .getByRole("button", { name: "Save shipping settings" })
    .click();
  await expect(page.getByRole("button", { name: `Edit Synthetic carrier ${id}`, exact: true })).toBeVisible();
  const { items: carriers } = await read<{
    items: Array<{ id: string; code: string }>;
  }>(master + "/carriers");
  const carrier = carriers.find(({ code }) => code === "TEST-CARRIER-" + id)!;

  await page
    .getByRole("button", { name: "Shipping accounts", exact: true })
    .click();
  const accountEditor = page.getByRole("form", {
    name: "Edit shipping account",
  });
  for (const index of [1, 2]) {
    const code = `ACCOUNT-${index}-${id}`;
    await page
      .getByRole("button", { name: "Create record", exact: true })
      .click();
    await accountEditor.getByLabel("Code", { exact: true }).fill(code);
    await accountEditor
      .getByLabel("Name", { exact: true })
      .fill("Synthetic account " + index);
    await accountEditor
      .getByRole("combobox", { name: "Shipping carrier", exact: true })
      .selectOption(carrier.id);
    await accountEditor
      .getByLabel("Customer number", { exact: true })
      .fill("LOCAL-" + index);
    await expect(
      accountEditor.getByRole("combobox", { name: "Environment", exact: true }),
    ).toHaveValue("manual");
    await expect(
      accountEditor.getByRole("combobox", {
        name: "Shipping connection",
        exact: true,
      }),
    ).toHaveCount(0);
    if (index === 1) {
      await accountEditor
        .getByText("Technical configuration", { exact: true })
        .click();
      await accountEditor
        .getByLabel("Product codes, comma separated", { exact: true })
        .fill("SERVICE-1");
    } else {
      await expect(
        accountEditor.getByLabel("Product codes, comma separated", {
          exact: true,
        }),
      ).toBeHidden();
      await accountEditor
        .getByRole("combobox", { name: "Environment", exact: true })
        .selectOption("test");
      await expect(
        accountEditor.getByRole("combobox", {
          name: "Shipping connection",
          exact: true,
        }),
      ).toBeVisible();
      await expect(accountEditor.getByRole("status")).toContainText(
        "no project connection",
        { ignoreCase: true },
      );
      const connection = accountEditor.getByRole("combobox", {
        name: "Shipping connection",
        exact: true,
      });
      await connection.focus();
      await expect(connection).toBeFocused();
      const accessibility = await new AxeBuilder({ page })
        .include('form[aria-label="Edit shipping account"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(accessibility.violations).toEqual([]);
      await test.info().attach("shipping-account-technical-mobile", {
        body: await accountEditor.screenshot(),
        contentType: "image/png",
      });
      await accountEditor
        .getByRole("combobox", { name: "Environment", exact: true })
        .selectOption("manual");
    }
    await accountEditor
      .getByRole("combobox", { name: "Tracking available", exact: true })
      .selectOption("true");
    await accountEditor
      .getByRole("button", { name: "Save shipping settings" })
      .click();
    await expect(page.getByRole("button", { name: `Edit Synthetic account ${index}`, exact: true })).toBeVisible();
  }
  const { items: accounts } = await read<{
    items: Array<{
      id: string;
      code: string;
      customerNumber: string;
      productCodes: string[];
    }>;
  }>(master + "/accounts");
  const account = accounts.find(({ code }) => code === "ACCOUNT-1-" + id)!;
  expect(accounts.find(({ code }) => code === "ACCOUNT-2-" + id)).toMatchObject(
    {
      customerNumber: "LOCAL-2",
      productCodes: [],
    },
  );
  await page
    .getByRole("button", { name: "Edit Synthetic account 1", exact: true })
    .click();
  await expect(
    accountEditor.getByLabel("Product codes, comma separated", { exact: true }),
  ).toHaveValue("SERVICE-1");
  await accountEditor
    .getByRole("button", { name: "Close", exact: true })
    .click();

  const sender = await book<{ id: string }>(master + "/senders", {
    code: "SENDER-" + id,
    name: "Berlin site",
    address: { name: "Synthetic Sender", ...address, country: "DE" },
  });
  await page.goto(`/p/${projectId}/logistics?view=methods`);
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  const methodCode = "METHOD-" + id;
  const methodName = "Synthetic manual " + id;
  const editor = page.getByRole("form", { name: "Edit shipping settings" });
  await editor.getByLabel("Code", { exact: true }).fill(methodCode);
  await editor.getByLabel("Name", { exact: true }).fill(methodName);
  await editor
    .getByRole("combobox", { name: "Sender profile", exact: true })
    .selectOption(sender.id);
  await editor.getByLabel("Base amount", { exact: true }).fill("5");
  await editor.getByRole("combobox", { name: "Currency", exact: true }).selectOption("EUR");
  await editor
    .getByLabel("Estimated transit (days)", { exact: true })
    .fill("5");
  const save = editor.getByRole("button", { name: "Save shipping settings" });
  const dispatch = page.getByRole("combobox", {
    name: "Fulfilment",
    exact: true,
  });
  await dispatch.selectOption("api");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText(
    "For carrier API shipping, choose a technical account",
  );
  await dispatch.selectOption("external");
  await expect(editor.getByLabel("Code", { exact: true })).toHaveValue(
    methodCode,
  );

  await page
    .getByRole("combobox", { name: "Shipping account", exact: true })
    .selectOption(account.id);
  const product = editor.getByRole("combobox", {
    name: "Account product code",
    exact: true,
  });
  await product.selectOption("SERVICE-1");
  await editor
    .getByRole("combobox", { name: "Tracking required", exact: true })
    .selectOption("true");
  const labelFormat = editor.getByRole("combobox", {
    name: "Label format",
    exact: true,
  });
  await labelFormat.selectOption("pdf");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText(
    "conflicts with this change",
  );
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    methodName,
  );
  await expect(editor.getByLabel("Base amount", { exact: true })).toHaveValue(
    "5",
  );
  await expect(product).toHaveValue("SERVICE-1");

  await labelFormat.selectOption("");
  await save.click();
  await expect(
    page.getByRole("button", { name: `Edit ${methodName}`, exact: true }),
  ).toBeVisible();
  const { items: methods } = await read<{
    items: Array<{ id: string; code: string }>;
  }>(master + "/methods");
  const method = methods.find(({ code }) => code === methodCode)!;
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  await editor.getByLabel("Code", { exact: true }).fill("OWN-" + id);
  await editor.getByLabel("Name", { exact: true }).fill("Own delivery " + id);
  await editor
    .getByRole("combobox", { name: "Sender profile", exact: true })
    .selectOption(sender.id);
  await expect(product).toHaveCount(0);
  await save.click();
  await expect(
    page.getByRole("button", { name: `Edit Own delivery ${id}`, exact: true }),
  ).toBeVisible();
  expect(
    (
      await read<{ items: Array<{ code: string }> }>(master + "/methods")
    ).items.find(({ code }) => code === "OWN-" + id),
  ).toMatchObject({
    dispatchMode: "manual",
    accountId: null,
    productCode: null,
  });

  const item = await book<{ id: string }>(sales + "/items", {
    sku: "METHOD-" + id,
    variant: "Standard",
    location: "Synthetic dispatch",
    unit: "piece",
  });
  await book(`${sales}/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 1,
    reason: "Synthetic receipt",
  });
  const customer = await book<{ id: string }>(api + "/sales/customers", {
    partnerName: recipient,
  });
  const { items: taxClasses } = await read<{
    items: Array<{ id: string; managedKind: string }>;
  }>(api + "/inventory/tax-classes");
  const article = await book<{ id: string }>(api + "/inventory/articles", {
    sku: "SHIPPING-VAT-" + id,
    name: "Synthetic taxed article",
    baseUnitCode: "piece",
    activate: true,
    master: {
      taxClassId: taxClasses.find(
        ({ managedKind }) => managedKind === "standard",
      )!.id,
    },
  });
  const editableDraft = await book<{ id: string }>(sales + "/order-drafts", {
    id: randomUUID(),
    customerId: customer.id,
    currency: "EUR",
    address: { ...address, countryCode: "DE" },
    lines: [
      {
        id: randomUUID(),
        description: "Synthetic taxed article",
        articleId: article.id,
        unit: "piece",
        quantity: 1,
        unitNet: "50.00",
        taxBasisPoints: 1900,
      },
    ],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const draftUrl = `/p/${projectId}/sales/record?kind=order&mode=edit&id=${editableDraft.id}`;
  await page.goto(draftUrl);
  const draftEditor = page.getByTestId("sales-order-draft");
  await draftEditor
    .getByRole("combobox", { name: "Shipping method", exact: true })
    .selectOption(method.id);
  await expect(
    draftEditor.getByTestId("sales-total-shipping").first(),
  ).toHaveText("5.00 EUR");
  await expect(
    draftEditor.getByTestId("sales-total-shipping-tax").first(),
  ).toHaveText("0.95 EUR");
  await expect(draftEditor.getByTestId("sales-total-net")).toHaveText(
    "55.00 EUR",
  );
  await expect(draftEditor.getByTestId("sales-total-tax")).toHaveText(
    "10.45 EUR",
  );
  await expect(draftEditor.getByTestId("sales-total-gross")).toHaveText(
    "65.45 EUR",
  );
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/order-drafts/${editableDraft.id}`) &&
      response.request().method() === "PATCH",
  );
  await draftEditor
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const savedResponse = await saved;
  expect(savedResponse.ok(), await savedResponse.text()).toBe(true);
  expect(await savedResponse.json()).toMatchObject({
    amounts: {
      shipping: {
        net: "5.00",
        tax: "0.95",
        gross: "5.95",
        taxBasisPoints: 1900,
      },
    },
  });
  await page.goto(draftUrl);
  await expect(draftEditor.getByTestId("sales-total-gross")).toHaveText(
    "65.45 EUR",
  );
  await draftEditor.getByLabel("Confirmed parcel count").fill("2");
  await draftEditor.getByLabel("Agreed shipping charge").fill("12.00");
  await draftEditor.getByLabel("Reason for the agreed charge").fill("Synthetic freight agreement");
  const saveFreight = page.waitForResponse((response) =>
    response.url().endsWith(`/order-drafts/${editableDraft.id}`) && response.request().method() === "PATCH",
  );
  await draftEditor.getByRole("button", { name: "Save draft", exact: true }).click();
  const freightResponse = await saveFreight;
  expect(freightResponse.ok(), await freightResponse.text()).toBe(true);
  expect(await freightResponse.json()).toMatchObject({
    shippingAgreement: { source: "manual", methodId: method.id, packageCount: 2 },
    amounts: { shipping: { net: "12.00", tax: "2.28", gross: "14.28" } },
  });
  await page.reload();
  await expect(draftEditor.getByLabel("Confirmed parcel count")).toHaveValue("2");
  await expect(draftEditor.getByRole("region", { name: "Saved shipping charges" })).toContainText("14.28 EUR");
  await expect(draftEditor.getByTestId("sales-total-gross")).toHaveText("73.78 EUR");
  const domesticOffer = await book<{ id: string }>(sales + "/offers", {
    customerId: customer.id, lifecycle: "draft", externalKey: randomUUID(), revision: 1,
    deliverySelection: { shippingMethodId: method.id },
    snapshot: {
      businessType: "B2B", currency: "EUR", recipient: { name: recipient, country: "DE", address: address.street },
      destination: { kind: "delivery", country: "DE" },
      lines: [{ id: randomUUID(), articleId: article.id, quantity: 1, unit: "piece", unitNet: "50.00", taxBasisPoints: 1900 }],
    },
  });
  const beforeFreightPreview = await read(sales + "/offers/" + domesticOffer.id);
  const offerUrl = `/p/${projectId}/sales/record?kind=offer&id=${domesticOffer.id}&mode=edit`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(offerUrl);
  const recalculate = page.getByRole("button", { name: "Recalculate shipping charges", exact: true });
  const moreConditions = page.getByRole("button", { name: "More conditions", exact: true });
  await moreConditions.click();
  await page.getByRole("button", { name: "Agree free shipping", exact: true }).click();
  await page.getByLabel("Reason for the agreed charge", { exact: true }).fill("Synthetic complimentary delivery");
  const offerPreview = page.waitForResponse((response) =>
    new URL(response.url()).pathname === sales + "/offers/freight-preview");
  await recalculate.press("Enter");
  const offerEstimate = await offerPreview;
  expect(offerEstimate.ok(), await offerEstimate.text()).toBe(true);
  expect(await offerEstimate.json()).toMatchObject({
    amounts: { net: "0.00", tax: "0.00", gross: "0.00" },
    agreement: { source: "manual", reason: "Synthetic complimentary delivery" },
  });
  await expect(page.getByText("Calculated shipping charges", { exact: true })).toBeVisible();
  expect(await read(sales + "/offers/" + domesticOffer.id)).toEqual(beforeFreightPreview);
  const conditions = page.getByRole("region", { name: "More conditions", exact: true });
  if (await conditions.isVisible()) await conditions.getByRole("button", { name: "Close", exact: true }).click();
  const offerWrite = page.waitForResponse((response) =>
    new URL(response.url()).pathname === sales + "/offers" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const savedOffer = await offerWrite;
  expect(savedOffer.ok(), await savedOffer.text()).toBe(true);
  expect(await savedOffer.json()).toMatchObject({
    revision: 2, snapshot: { amounts: { shipping: { gross: "0.00" } } },
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  const draft = await book<{ id: string; version: number }>(
    sales + "/order-drafts",
    {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      terms: { shippingMethodId: method.id },
      address: { ...address, countryCode: "DE" },
      lines: [
        {
          id: randomUUID(),
          description: recipient,
          itemId: item.id,
          unit: "piece",
          quantity: 1,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const orderPath = sales + "/orders/" + draft.id;
  const preview = await read<{ approvalHash: string; amounts: unknown }>(
    orderPath + "/release-preview",
  );
  expect(preview.amounts).toMatchObject({
    shipping: { net: "5.00", tax: "0.95" },
    totals: { net: "35.00", tax: "6.65", gross: "41.65" },
  });
  const { approvalHash } = preview;
  const order = await book<{
    lines: Array<{ id: string; unitNet: string; taxBasisPoints: number }>;
  }>(orderPath + "/release", {
    expectedVersion: draft.version,
    approvalHash,
    confirmed: true,
  });
  expect(order.lines).toHaveLength(2);
  expect(order.lines[1]).toMatchObject({
    unitNet: "5.00",
    taxBasisPoints: 1900,
  });
  await page.goto(`/p/${projectId}/sales/record?kind=order&id=${draft.id}`);
  const orderDetail = page.getByTestId("sales-order-detail");
  await revealDocumentActions(orderDetail, "Amend order");
  await orderDetail.getByRole("button", { name: "Amend order", exact: true }).click();
  const amendment = page.getByTestId("sales-order-revision-editor");
  await amendment.getByLabel("Change reason", { exact: true }).fill("Synthetic tariff review");
  await page.setViewportSize({ width: 390, height: 844 });
  const amendmentQuote = page.waitForResponse((response) =>
    new URL(response.url()).pathname === orderPath + "/revisions/freight-preview");
  await amendment.getByRole("button", { name: "Recalculate shipping charges", exact: true }).click();
  const orderEstimate = await amendmentQuote;
  expect(orderEstimate.ok(), await orderEstimate.text()).toBe(true);
  expect(await orderEstimate.json()).toMatchObject({
    beforeFreight: { gross: "5.95" }, freight: { amounts: { gross: "5.95" } },
    openFreight: [{ amount: "5.00", taxBasisPoints: 1900 }],
  });
  await expect(amendment.getByText("New shipping charges", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  const accessibility = await new AxeBuilder({ page })
    .include('[data-testid="sales-order-revision-editor"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  const amendmentSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === orderPath + "/revisions/save");
  await amendment.getByRole("button", { name: "Save changes", exact: true }).click();
  const amendmentResponse = await amendmentSaved;
  expect(amendmentResponse.ok(), await amendmentResponse.text()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
  await book(orderPath + "/reserve", { externalKey: randomUUID(), lines });
  const delivery = await book<{ id: string }>(orderPath + "/deliver", {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines: [...lines, { lineId: order.lines[1]!.id, quantity: 1 }],
  });

  const invoiceContext = await read<{ lines: unknown[] }>(
    sales + `/deliveries/${delivery.id}/invoice-draft-context`,
  );
  expect(invoiceContext.lines).toContainEqual(
    expect.objectContaining({
      lineId: order.lines[1]!.id,
      unitNet: "5.00",
      taxBasisPoints: 1900,
      available: 1,
    }),
  );

  const { settings: financeSettings } = await read<{ settings: { baseCurrency: string } }>(api + "/finance/settings");
  const costCurrency = financeSettings.baseCurrency;
  const price = await book<{ id: string; version: number }>(shipping + "/tariffs/profiles", {
    code: "INTERNAL-" + id, purpose: "internal",
    draft: { name: "Synthetic carrier cost", basis: "net", rules: [
      { code: "FREIGHT", name: "Transport", zoneId: null, priority: 1, enabled: true,
        conditions: {}, effect: { kind: "base", amount: "10.00", currency: costCurrency } },
    ] },
  });
  await book(shipping + `/tariffs/profiles/${price.id}/publish`, {
    version: price.version, validUntil: null, enabled: true,
  });
  const bind = await page.request.put(shipping + "/tariffs/profile-bindings", {
    headers, data: { methodId: method.id, purpose: "internal", profileId: price.id, channelId: null },
  });
  expect(bind.ok(), await bind.text()).toBe(true);
  await page.goto(`/p/${projectId}/logistics`);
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
  ]) {
    await form.getByLabel(label, { exact: true }).fill(value!);
  }
  const preparedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/finance/shipping/managed") &&
      response.request().method() === "POST",
  );
  await form.getByRole("button", { name: "Save shipment" }).click();
  const prepared = await preparedResponse;
  expect(prepared.ok()).toBe(true);
  const { shipmentId, method: savedMethod } = await prepared.json();
  expect(savedMethod).toMatchObject({
    accountId: account.id,
    accountVersion: 1,
    productCode: "SERVICE-1",
  });
  await page
    .getByText("Shipping method and handover", { exact: true })
    .last()
    .click();
  const handover = page.getByRole("form", { name: "Confirm handover" });
  await expect(
    handover.getByLabel("Tracking number", { exact: true }),
  ).toHaveAttribute("required", "");
  await handover
    .getByLabel("Tracking number", { exact: true })
    .fill("TRACK-" + id);
  await handover.getByLabel("Actual cost amount", { exact: true }).fill("12.00");
  await handover.getByRole("combobox", { name: /^Actual cost currency/ }).selectOption(costCurrency);
  await handover.getByRole("combobox", { name: /^Actual cost price basis/ }).selectOption("net");
  await handover.getByRole("checkbox").check();
  await handover.getByRole("button", { name: "Confirm dispatch" }).click();
  await expect(
    page.getByText("Tracking number: TRACK-" + id, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Dispatched manually", { exact: false }),
  ).toBeVisible();
  expect(await read(`${shipping}/${shipmentId}/costs`)).toMatchObject({
    actual: { amount: "12.00", currency: costCurrency },
    transportVariance: { amount: "2.00", currency: costCurrency },
    packaging: null,
  });
  await page.reload();
  await page.getByText("Shipping method and handover", { exact: true }).last().click();
  await expect(page.getByText("Estimated transport cost", { exact: true })).toBeVisible();
  await expect(page.getByText(`2.00 ${costCurrency}`, { exact: true })).toBeVisible();
  await page.goto(`/p/${projectId}/logistics?view=accounts`);
  await page
    .getByRole("button", { name: "Edit Synthetic account 1", exact: true })
    .click();
  const accountProducts = accountEditor.getByLabel(
    "Product codes, comma separated",
    { exact: true },
  );
  await accountProducts.fill("");
  await accountEditor
    .getByRole("button", { name: "Save shipping settings" })
    .click();
  await expect(accountEditor.getByRole("alert")).toContainText(
    "An active shipping method uses a product code you removed.",
  );
  await accountProducts.fill("SERVICE-1");
  await accountEditor
    .getByLabel("Name", { exact: true })
    .fill("Updated synthetic account");
  await accountEditor
    .getByRole("button", { name: "Save shipping settings" })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Edit Updated synthetic account",
      exact: true,
    }),
  ).toBeVisible();
  const dispatched = await read<{ method: unknown }>(
    `${shipping}/${shipmentId}/method`,
  );
  expect(dispatched.method).toEqual(savedMethod);
});

test("binds only the project sandbox connection in the technical account form", async ({
  page,
}) => {
  const { projectId, secondProjectId, shippingConnection } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    projectId: string;
    secondProjectId: string;
    shippingConnection: { id: string; label: string; carrierId: string };
  };
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/p/${projectId}/logistics?view=accounts`);
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  const editor = page.getByRole("form", { name: "Edit shipping account" });
  await editor
    .getByLabel("Code", { exact: true })
    .fill("SANDBOX-" + randomUUID().slice(0, 8));
  await editor
    .getByLabel("Name", { exact: true })
    .fill("Synthetic API account");
  await editor
    .getByRole("combobox", { name: "Shipping carrier", exact: true })
    .selectOption(shippingConnection.carrierId);
  const environment = editor.getByRole("combobox", {
    name: "Environment",
    exact: true,
  });
  const connection = editor.getByRole("combobox", {
    name: "Shipping connection",
    exact: true,
  });
  await environment.selectOption("test");
  await connection.selectOption({ label: shippingConnection.label });
  await expect(connection).toHaveValue(shippingConnection.id);

  const query = new URLSearchParams({
    carrierId: shippingConnection.carrierId,
    environment: "test",
  });
  const scopePath = (id: string) =>
    `/api/projects/${id}/finance/shipping/master/accounts/connection-options?${query}`;
  const authorized = await page.request.get(scopePath(projectId));
  expect(authorized.status()).toBe(200);
  expect(await authorized.json()).toEqual({
    items: [{ id: shippingConnection.id, label: shippingConnection.label }],
  });
  expect((await page.request.get(scopePath(secondProjectId))).status()).toBe(
    404,
  );

  await environment.selectOption("live");
  await expect(connection).toHaveValue("");
  await expect(editor.getByRole("status")).toContainText(
    "no project connection",
    { ignoreCase: true },
  );
  await environment.selectOption("test");
  await connection.selectOption(shippingConnection.id);
  await editor
    .getByLabel("Product codes, comma separated", { exact: true })
    .fill("SYNTHETIC-TEST");
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/finance/shipping/master/accounts") &&
      response.request().method() === "POST",
  );
  await editor.getByRole("button", { name: "Save shipping settings" }).click();
  const saved = await saveResponse;
  expect(saved.status()).toBe(200);
  expect(await saved.json()).toMatchObject({
    environment: "test",
    connectionId: shippingConnection.id,
    productCodes: ["SYNTHETIC-TEST"],
  });

  await page.evaluate(() => {
    localStorage.setItem("orbit.locale", "de");
    localStorage.setItem("orbit.appearance", "dark");
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await page
    .getByRole("button", {
      name: "Bearbeiten Synthetic API account",
      exact: true,
    })
    .click();
  const germanEditor = page.getByRole("form", {
    name: "Versandkonto bearbeiten",
  });
  await expect(
    germanEditor.getByRole("combobox", {
      name: "Versandverbindung",
      exact: true,
    }),
  ).toHaveValue(shippingConnection.id);
  const accessibility = await new AxeBuilder({ page })
    .include('form[aria-label="Versandkonto bearbeiten"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  const screenshot = test
    .info()
    .outputPath("shipping-account-technical-de-dark.png");
  await germanEditor.screenshot({ path: screenshot });
  await test.info().attach("shipping-account-technical-de-dark", {
    path: screenshot,
    contentType: "image/png",
  });
});
