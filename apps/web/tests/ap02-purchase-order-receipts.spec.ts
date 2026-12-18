import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { SupplierDeliveryDaysView } from "../../../packages/schemas/src/purchasing-delivery-days";
import type { SupplierFreightView } from "../../../packages/schemas/src/purchasing-freight";
import type { SupplierOrderMinimumView } from "../../../packages/schemas/src/purchasing-order-minimum";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture and Purchase receipts",
);

async function prepareOrder(
  page: Page,
  scenario: "Receipt" | "Cancellation" | "Minimum" | "Freight" | "DeliveryDays",
  beforeApproval?: (context: {
    modal: Locator;
    setFreight: (freight: SupplierFreightView["freight"]) => Promise<void>;
    setDeliveryDays: (
      deliveryWeekdays: SupplierDeliveryDaysView["deliveryWeekdays"],
    ) => Promise<void>;
  }) => Promise<void>,
) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
  const supplierName = `AP02 ${scenario} Vendor ${suffix}`;
  const articleName = `Synthetic ${scenario.toLowerCase()} item ${suffix}`;
  const location = "Receipt bay";
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(api + path, {
      headers: { origin },
      data,
    });
    const raw = await response.text();
    expect(response.status(), raw).toBe(200);
    return JSON.parse(raw);
  }
  async function read(path: string) {
    const response = await page.request.get(api + path);
    const raw = await response.text();
    expect(response.status(), raw).toBe(200);
    return JSON.parse(raw);
  }
  const partner = await create("/crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const returnStreet = "Synthetic supplier return road";
  let returnAddress = { id: "", version: partner.version };
  async function saveReturnAddress(street: string) {
    const response = await page.request.patch(
      `${api}/crm/partners/${partner.id}`,
      {
        headers: { origin },
        data: {
          version: returnAddress.version,
          operation: "save_address",
          ...(returnAddress.id && { id: returnAddress.id }),
          address: {
            kind: "returns",
            street,
            city: "Wien",
            postalCode: "1010",
            countryCode: "AT",
            isDefault: true,
          },
        },
      },
    );
    expect(response.status(), await response.text()).toBe(200);
    const changed = await response.json();
    returnAddress = {
      version: changed.version,
      id: changed.addresses.find(
        (address: { kind: string }) => address.kind === "returns",
      ).id,
    };
  }
  if (scenario === "Cancellation") await saveReturnAddress(returnStreet);

  const minimumPath = `/purchasing/suppliers/${supplier.id}/order-minimum`;
  async function setMinimum(
    minimumOrder: SupplierOrderMinimumView["minimumOrder"],
  ) {
    const { version } = (await read(minimumPath)) as SupplierOrderMinimumView;
    const response = await page.request.put(api + minimumPath, {
      headers: { origin },
      data: { version, minimumOrder },
    });
    expect(response.status(), await response.text()).toBe(200);
  }
  const freightPath = `/purchasing/suppliers/${supplier.id}/freight`;
  async function setFreight(freight: SupplierFreightView["freight"]) {
    const { version } = (await read(freightPath)) as SupplierFreightView;
    const response = await page.request.put(api + freightPath, {
      headers: { origin },
      data: { version, freight },
    });
    expect(response.status(), await response.text()).toBe(200);
  }
  const deliveryDaysPath = `/purchasing/suppliers/${supplier.id}/delivery-days`;
  async function setDeliveryDays(
    deliveryWeekdays: SupplierDeliveryDaysView["deliveryWeekdays"],
  ) {
    const { version } = (await read(
      deliveryDaysPath,
    )) as SupplierDeliveryDaysView;
    const response = await page.request.put(api + deliveryDaysPath, {
      headers: { origin },
      data: { version, deliveryWeekdays },
    });
    expect(response.status(), await response.text()).toBe(200);
  }
  if (scenario === "DeliveryDays") await setDeliveryDays([2, 5]);
  if (scenario === "Freight") {
    await setFreight({
      currency: "EUR",
      net: "4.125006",
      freeFromNet: "235",
    });
  }
  if (scenario === "Minimum") {
    await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
    const section = page.getByRole("navigation", { name: "Detail sections" });
    await section
      .getByRole("button", { name: "Order conditions", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Edit order conditions", exact: true })
      .click();
    const conditions = page.getByRole("dialog", {
      name: "Order conditions",
      exact: true,
    });
    await conditions
      .getByRole("checkbox", { name: "Set a minimum order value" })
      .check();
    await conditions
      .getByLabel("Minimum order value (net)", { exact: true })
      .fill("250");
    await conditions.getByLabel("Currency code", { exact: true }).fill("EUR");
    await conditions
      .getByRole("button", { name: "Save order conditions", exact: true })
      .click();
    await expect(conditions).toBeHidden();
  }
  const article = await create("/inventory/articles", {
    sku: `DRAFT-${scenario.toUpperCase()}-${suffix}`,
    name: articleName,
    baseUnitCode: "piece",
    location,
    activate: true,
  });
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create(sources, {
    articleId: article.id,
    supplierSku: "AP02-RECEIPT-01",
  });
  const price = await create(`${sources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "23.450001",
    validFrom: "2026-01-01",
  });
  const draft = await create("/purchasing/order-drafts", {
    requestId: randomUUID(),
    supplierId: supplier.id,
    currency: "EUR",
    priceOn: "2026-12-01",
    language: "en",
    lines: [
      {
        sourceId: source.id,
        expectedSourceVersion: price.sourceVersion,
        expectedPriceId: price.id,
        unitCode: "piece",
        quantity: "10",
      },
    ],
  });

  const modal = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  async function openDraft() {
    await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
    await expect(
      page.getByRole("heading", { name: supplierName }),
    ).toBeVisible();
    const sections = page.getByRole("navigation", { name: "Detail sections" });
    const sectionPicker = sections.getByRole("combobox", {
      name: "Section",
      exact: true,
    });
    if (await sectionPicker.isVisible()) {
      await sectionPicker.selectOption({ label: "Sources" });
    } else {
      await sections
        .getByRole("button", { name: "Sources", exact: true })
        .click();
    }
    await page.getByRole("button", { name: "Prices", exact: true }).click();
    await modal.getByText("Purchase order drafts", { exact: true }).click();
    await modal
      .getByRole("button", {
        name: `Draft ${draft.id.slice(0, 8)}`,
        exact: true,
      })
      .click();
  }
  await openDraft();
  const recipient = modal.getByRole("textbox", {
    name: "Recipient",
    exact: true,
  });
  await recipient.fill("Synthetic warehouse");
  await modal
    .getByRole("textbox", { name: "Street", exact: true })
    .fill("7 Fixture Road");
  await modal
    .getByRole("textbox", { name: "Postal code", exact: true })
    .fill("10115");
  await modal
    .getByRole("textbox", { name: "City", exact: true })
    .fill("Berlin");
  await modal
    .getByRole("textbox", { name: "Country code", exact: true })
    .fill("DE");
  if (scenario === "Minimum") {
    await expect(
      modal.getByText(
        "The goods subtotal is below the supplier’s minimum order value.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      modal.getByRole("button", { name: "Approve order", exact: true }),
    ).toBeDisabled();
    await setMinimum({
      currency: "EUR",
      minimumNet: "250",
      surchargeNet: "1.234567",
    });
    await modal
      .getByRole("button", { name: "Reload order terms", exact: true })
      .click();
    await expect(recipient).toHaveValue("Synthetic warehouse");
    await expect(
      modal.getByText("235.734577 EUR", { exact: true }),
    ).toBeVisible();
  }
  await beforeApproval?.({ modal, setFreight, setDeliveryDays });
  const approval = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/purchasing/order-drafts/${draft.id}/issue`),
  );
  await modal
    .getByRole("button", { name: "Approve order", exact: true })
    .click();
  const issueResponse = await approval;
  expect(issueResponse.status(), await issueResponse.text()).toBe(200);
  const order = await issueResponse.json();
  const path = `/purchasing/orders/${order.id}`;
  if (scenario === "Minimum") {
    expect(order.commercialAmounts).toEqual({
      goodsNet: "234.500010",
      totalNet: "235.734577",
      minimumOrder: {
        supplierVersion: expect.any(Number),
        currency: "EUR",
        minimumNet: "250.000000",
        surchargeNet: "1.234567",
        appliedSurchargeNet: "1.234567",
      },
    });
    await setMinimum({
      currency: "EUR",
      minimumNet: "400",
      surchargeNet: null,
    });
    expect((await read(path)).commercialAmounts).toEqual(
      order.commercialAmounts,
    );
  }
  const position = modal.getByRole("combobox", { name: /^Stock position/ });
  const quantity = modal.getByLabel(/^Received quantity/);
  const receive = modal.getByRole("button", {
    name: "Record receipt",
    exact: true,
  });
  return {
    api,
    article,
    articleName,
    location,
    modal,
    openDraft,
    order,
    path,
    position,
    projectId,
    quantity,
    read,
    receive,
    setDeliveryDays,
    setFreight,
    returnStreet,
    saveReturnAddress,
  };
}

test("blocks a warehouse purchase below the minimum until the approved surcharge is visible", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { modal } = await prepareOrder(page, "Minimum");
  const total = modal.getByText("235.734577 EUR", { exact: true });
  await expect(total).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await total.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(`ap02-order-minimum-warehouse-${width}.png`),
      });
    }
  }
});

test("reviews warehouse freight, waives it at the exact threshold and keeps the released terms", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const waived = "Freight waived";
  const freightAmount = (modal: Locator) =>
    modal
      .getByText("Freight (net)", { exact: true })
      .locator("..")
      .locator("dd");
  const threshold = (modal: Locator) =>
    modal
      .getByText("Free freight from (net)", { exact: true })
      .locator("..")
      .locator("dd");
  const total = (modal: Locator) =>
    modal
      .getByText("Order total (net)", { exact: true })
      .locator("..")
      .locator("dd");
  async function capture(row: Locator, width: number) {
    await page.setViewportSize({ width, height: 900 });
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(
          `ap02-supplier-freight-warehouse-${width}.png`,
        ),
      });
    }
  }

  const { modal, openDraft, order, path, read, setFreight } =
    await prepareOrder(page, "Freight", async ({ modal, setFreight }) => {
      await expect(freightAmount(modal)).toHaveText("4.125006 EUR");
      await expect(threshold(modal)).toHaveText("235.000000 EUR");
      await expect(total(modal)).toHaveText("238.625016 EUR");
      await capture(freightAmount(modal), 1440);

      await setFreight({
        currency: "USD",
        net: "4.125006",
        freeFromNet: "234.500010",
      });
      const approve = modal.getByRole("button", {
        name: "Approve order",
        exact: true,
      });
      await approve.click();
      await expect(
        modal.getByText(
          "The order terms have changed. Reload and review them before approving.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(approve).toBeDisabled();
      const reload = modal.getByRole("button", {
        name: "Reload order terms",
        exact: true,
      });
      await reload.click();
      await expect(
        modal.getByText(
          "The order and the supplier’s freight must use the same currency.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(approve).toBeDisabled();

      await setFreight({
        currency: "EUR",
        net: "4.125006",
        freeFromNet: "234.500010",
      });
      await reload.click();
      await expect(
        modal.getByRole("textbox", { name: "Recipient", exact: true }),
      ).toHaveValue("Synthetic warehouse");
      await expect(threshold(modal)).toHaveText("234.500010 EUR");
      await expect(total(modal)).toHaveText("234.500010 EUR");
      await expect(freightAmount(modal)).toContainText("0.000000 EUR");
      const waiver = freightAmount(modal).getByText(waived, { exact: true });
      for (const width of [761, 760, 390, 320]) {
        await capture(waiver, width);
      }
    });

  expect(order.commercialAmounts).toEqual({
    goodsNet: "234.500010",
    totalNet: "234.500010",
    freight: {
      supplierVersion: expect.any(Number),
      currency: "EUR",
      net: "4.125006",
      freeFromNet: "234.500010",
      waived: true,
      appliedFreightNet: "0.000000",
    },
  });
  await setFreight(null);
  expect((await read(path)).commercialAmounts).toEqual(order.commercialAmounts);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDraft();
  await expect(
    freightAmount(modal).getByText(waived, { exact: true }),
  ).toBeVisible();
  await expect(threshold(modal)).toHaveText("234.500010 EUR");
});

test("reviews supplier delivery days, confirms a date exception and keeps it on the issued order", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const promisedDate = "2026-12-03";
  const { modal, openDraft, order, path, projectId, read, setDeliveryDays } =
    await prepareOrder(
      page,
      "DeliveryDays",
      async ({ modal, setDeliveryDays }) => {
        const date = modal.getByLabel("Promised delivery date", {
          exact: true,
        });
        const approve = modal.getByRole("button", {
          name: "Approve order",
          exact: true,
        });
        const exception = modal.getByRole("checkbox", {
          name: "Confirm the delivery date outside the standard delivery days",
          exact: true,
        });
        await expect(
          modal.getByText("Tuesday and Friday", { exact: true }),
        ).toBeVisible();
        await expect(date).toHaveValue("");
        await expect(approve).toBeEnabled();

        await date.fill("2026-12-01");
        await expect(exception).toHaveCount(0);
        await expect(approve).toBeEnabled();

        await date.fill("2026-12-02");
        await expect(exception).not.toBeChecked();
        await expect(approve).toBeDisabled();
        await exception.check();
        await expect(approve).toBeEnabled();

        await date.fill(promisedDate);
        await expect(exception).not.toBeChecked();
        await expect(approve).toBeDisabled();
        await exception.scrollIntoViewIfNeeded();
        await expect(exception).toBeInViewport();
        await page.screenshot({
          path: testInfo.outputPath(
            "ap02-supplier-delivery-days-order-1440.png",
          ),
        });
        await exception.check();

        await setDeliveryDays([1, 5]);
        await approve.click();
        await expect(
          modal.getByText(
            "The order terms have changed. Reload and review them before approving.",
            { exact: true },
          ),
        ).toBeVisible();
        await expect(approve).toBeDisabled();
        await modal
          .getByRole("button", { name: "Reload order terms", exact: true })
          .click();
        await expect(
          modal.getByText("Monday and Friday", { exact: true }),
        ).toBeVisible();
        await expect(date).toHaveValue(promisedDate);
        await expect(exception).not.toBeChecked();
        await expect(approve).toBeDisabled();

        for (const width of [761, 760, 320, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await exception.scrollIntoViewIfNeeded();
          await expect(exception).toBeInViewport();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
        }
        await exception.focus();
        await exception.press("Space");
        await expect(exception).toBeChecked();
        await expect(approve).toBeEnabled();
        await page.screenshot({
          path: testInfo.outputPath(
            "ap02-supplier-delivery-days-order-390.png",
          ),
        });
      },
    );

  expect(order.promisedDeliveryOn).toBe(promisedDate);
  expect(order.deliverySchedule).toEqual({
    supplierVersion: expect.any(Number),
    deliveryWeekdays: [1, 5],
    exceptionAccepted: true,
  });

  await setDeliveryDays(null);
  expect((await read(path)).deliverySchedule).toEqual(order.deliverySchedule);
  await openDraft();
  await expect(
    modal.getByText(`Promised ${promisedDate}`, { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText("Monday and Friday", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText("Delivery-date exception confirmed", { exact: true }),
  ).toBeVisible();

  await page.goto(`/p/${projectId}/purchasing/orders?order=${order.id}`);
  await expect(
    page.getByText("Monday and Friday", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Delivery-date exception confirmed", { exact: true }),
  ).toBeVisible();
});

test("approves a scoped purchase order and receives four plus six pieces in the real UI", async ({
  page,
}, testInfo) => {
  const {
    api,
    article,
    articleName,
    location,
    modal,
    openDraft,
    path,
    position,
    quantity,
    read,
    receive,
  } = await prepareOrder(page, "Receipt");
  const firstPost = `**${api}${path}/receipts`;
  const retry = modal.getByRole("button", {
    name: "Retry receipt",
    exact: true,
  });
  async function postAndLoseResponse(amount: string) {
    const lost: {
      committed?: { payload: { requestId: string }; receipt: unknown };
    } = {};
    await page.route(firstPost, async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(200);
      lost.committed = {
        payload: route.request().postDataJSON() as { requestId: string },
        receipt: await response.json(),
      };
      await route.abort("failed");
    });
    try {
      await position.selectOption({ label: location });
      await quantity.fill(amount);
      await receive.click();
      await expect(retry).toBeVisible();
      expect(lost.committed).toBeDefined();
      return lost.committed!;
    } finally {
      await page.unroute(firstPost);
    }
  }
  const first = await postAndLoseResponse("4");
  expect((await read(`${path}/receipts`)).total).toBe(1);
  const retried = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/receipts`),
  );
  await retry.click();
  const replay = await retried;
  expect(replay.status(), await replay.text()).toBe(200);
  expect(replay.request().postDataJSON()).toEqual(first.payload);
  expect(await replay.json()).toEqual(first.receipt);
  expect((await read(`${path}/receipts`)).total).toBe(1);
  await expect(
    modal.getByText("Partially received", { exact: true }),
  ).toBeVisible();
  expect((await read(path)).lines[0]).toMatchObject({
    receivedBaseQuantity: 4,
    remainingBaseQuantity: 6,
  });
  const second = await postAndLoseResponse("6");
  expect(
    await page.evaluate(
      (orderPath) =>
        Object.keys(sessionStorage)
          .filter(
            (key) =>
              key.startsWith("orbit.purchase-receipt:") &&
              key.endsWith(orderPath),
          )
          .map((key) => sessionStorage.getItem(key)),
      `${api.slice(4)}${path}`,
    ),
  ).toEqual([second.payload.requestId]);
  await openDraft();
  const resolved = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().endsWith(`${path}/receipts/${second.payload.requestId}`),
  );
  await modal
    .getByRole("button", { name: "Check receipt status", exact: true })
    .click();
  const recovery = await resolved;
  expect(recovery.status(), await recovery.text()).toBe(200);
  expect(await recovery.json()).toEqual(second.receipt);
  await expect(modal.getByText("Completed", { exact: true })).toBeVisible();
  await expect(
    modal.getByText(`${articleName} · 4 piece`, { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText(`${articleName} · 6 piece`, { exact: true }),
  ).toBeVisible();
  expect((await read(path)).lines[0]).toMatchObject({
    receivedBaseQuantity: 10,
    remainingBaseQuantity: 0,
  });
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0],
  ).toMatchObject({ onHand: 10, reserved: 0 });
  expect((await read(`${path}/receipts`)).total).toBe(2);

  const completed = modal.getByText("Completed", { exact: true });
  const firstReceived = modal.getByText(`${articleName} · 4 piece`, {
    exact: true,
  });
  const secondReceived = modal.getByText(`${articleName} · 6 piece`, {
    exact: true,
  });
  async function capture(name: string) {
    await completed.scrollIntoViewIfNeeded();
    await firstReceived.scrollIntoViewIfNeeded();
    await expect(completed).toBeInViewport();
    await expect(firstReceived).toBeInViewport();
    await expect(secondReceived).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(name) });
  }
  await capture("purchase-receipts-desktop.png");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    await capture(`purchase-receipts-${width}.png`);
  }
  await expect(receive).not.toBeVisible();
});

test("cancels the balance, returns and replaces two pieces without reopening the order", async ({
  page,
}, testInfo) => {
  const {
    api,
    article,
    articleName,
    location,
    modal,
    openDraft,
    path,
    position,
    quantity,
    read,
    receive,
    returnStreet,
    saveReturnAddress,
  } = await prepareOrder(page, "Cancellation");
  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/receipts`),
  );
  await position.selectOption({ label: location });
  await quantity.fill("4");
  await receive.click();
  const receipt = await posted;
  expect(receipt.status(), await receipt.text()).toBe(200);
  await expect(
    modal.getByText("Partially received", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText("Remaining 6 piece", { exact: true }),
  ).toBeVisible();

  await modal.getByText("Cancellation", { exact: true }).click();
  const reason = "Supplier confirmed the remaining six pieces will not ship";
  const cancel = modal.getByRole("button", {
    name: "Cancel outstanding quantities",
    exact: true,
  });
  await expect(cancel).toBeDisabled();
  await modal
    .getByRole("textbox", { name: "Cancellation reason" })
    .fill(reason);
  const cancelled = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/cancel`),
  );
  await cancel.click();
  const cancellation = await cancelled;
  expect(cancellation.status(), await cancellation.text()).toBe(200);
  expect(await cancellation.json()).toMatchObject({
    status: "cancelled",
    cancellation: { reason },
    lines: [
      {
        orderedBaseQuantity: 10,
        receivedBaseQuantity: 4,
        cancelledBaseQuantity: 6,
        remainingBaseQuantity: 0,
      },
    ],
  });

  await openDraft();
  const status = modal.getByText("Cancelled", { exact: true });
  const retained = modal.getByText(`${articleName} · 4 piece`, { exact: true });
  await expect(status).toBeVisible();
  await expect(modal.getByText(reason, { exact: false })).toBeVisible();
  await expect(
    modal.getByText("Received 4 piece", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText("Cancelled 6 piece", { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText("Remaining 0 piece", { exact: true }),
  ).toBeVisible();
  await expect(retained).toBeVisible();
  await expect(receive).not.toBeVisible();
  await expect(cancel).not.toBeVisible();
  expect((await read(path)).status).toBe("cancelled");
  expect((await read(`${path}/receipts`)).total).toBe(1);
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0],
  ).toMatchObject({
    onHand: 4,
    reserved: 0,
  });

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    await status.scrollIntoViewIfNeeded();
    await expect(status).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath(`purchase-cancellation-${width}.png`),
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const supplierReturn = modal.getByText("Create supplier return", {
    exact: true,
  });
  const returnReason = "Two pieces visibly damaged in the original shipment";
  await supplierReturn.click();
  await expect(
    modal.getByText("Returnable quantity 4 piece", { exact: true }),
  ).toBeVisible();
  await modal.getByRole("textbox", { name: /^Return quantity/ }).fill("2");
  await modal
    .getByRole("combobox", { name: "Supplier return address", exact: true })
    .selectOption({ label: `${returnStreet} · Wien` });
  await expect(
    modal.getByRole("textbox", { name: "Return destination country code" }),
  ).toHaveValue("AT");
  await modal
    .getByRole("textbox", { name: "Return reason" })
    .fill(returnReason);

  const returnPath = `${path}/returns`;
  const routePattern = `**${api}${returnPath}`;
  const lost: {
    committed?: { payload: { requestId: string }; response: unknown };
  } = {};
  await page.route(routePattern, async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    expect(response.status(), await response.text()).toBe(200);
    lost.committed = {
      payload: route.request().postDataJSON() as { requestId: string },
      response: await response.json(),
    };
    await route.abort("failed");
  });
  const retryReturn = modal.getByRole("button", {
    name: "Retry request",
    exact: true,
  });
  try {
    await modal
      .getByRole("button", { name: "Post supplier return", exact: true })
      .click();
    await expect(retryReturn).toBeVisible();
    expect(lost.committed).toBeDefined();
  } finally {
    await page.unroute(routePattern);
  }
  expect((await read(returnPath)).total).toBe(1);
  await saveReturnAddress("Changed synthetic supplier return road");
  const retryResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(returnPath),
  );
  await retryReturn.click();
  const replay = await retryResponse;
  expect(replay.status(), await replay.text()).toBe(200);
  expect(replay.request().postDataJSON()).toEqual(lost.committed!.payload);
  const returned = await replay.json();
  expect(returned).toEqual(lost.committed!.response);
  expect(returned).toMatchObject({
    reason: returnReason,
    destinationCountry: "AT",
    destinationAddress: {
      address: { kind: "returns", street: returnStreet, countryCode: "AT" },
    },
    lines: [{ quantity: "2.000000", stockQuantity: 2 }],
  });

  await openDraft();
  await expect(status).toBeVisible();
  await expect(retained).toBeVisible();
  await modal.getByText("Supplier returns", { exact: true }).click();
  const returnedQuantity = modal.getByText(`${articleName} · 2 piece`, {
    exact: true,
  });
  await expect(returnedQuantity).toBeVisible();
  await expect(modal.getByText(returnReason, { exact: false })).toBeVisible();
  const returnRow = modal
    .getByRole("listitem")
    .filter({ hasText: returnReason });
  await expect(returnRow).toContainText(returnStreet);
  await expect(returnRow).not.toContainText(
    "Changed synthetic supplier return road",
  );
  expect(await read(path)).toMatchObject({
    status: "cancelled",
    lines: [
      {
        receivedBaseQuantity: 4,
        cancelledBaseQuantity: 6,
        remainingBaseQuantity: 0,
      },
    ],
  });
  expect((await read(returnPath)).total).toBe(1);
  expect((await read(`${path}/receipts`)).total).toBe(1);
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0],
  ).toMatchObject({
    onHand: 2,
    reserved: 0,
  });

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    await returnedQuantity.scrollIntoViewIfNeeded();
    await expect(returnedQuantity).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath(`purchase-return-${width}.png`),
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await modal.getByText("Prepare replacement", { exact: true }).click();
  await expect(
    modal.getByText("Available to approve 2 piece", { exact: true }),
  ).toBeVisible();
  await modal.getByRole("textbox", { name: /^Replacement quantity/ }).fill("2");
  await modal
    .getByRole("textbox", { name: "Supplier reference" })
    .fill("AP02-REPLACEMENT");
  const approved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/replacements`),
  );
  await modal
    .getByRole("button", { name: "Approve replacement", exact: true })
    .click();
  const approval = await approved;
  expect(approval.status(), await approval.text()).toBe(200);
  const replacement = await approval.json();
  expect(replacement).toMatchObject({
    returnLineId: returned.lines[0].id,
    approvedBaseQuantity: 2,
    receivedBaseQuantity: 0,
    remainingBaseQuantity: 2,
    status: "open",
  });
  const replacementPath = `${path}/replacements/${replacement.id}`;
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0].onHand,
  ).toBe(2);

  const historyDisclosure = modal.getByText("Replacements", { exact: true });
  await historyDisclosure.click();
  const outstanding = modal.getByText("Outstanding replacement 1 piece", {
    exact: true,
  });
  const completed = modal.getByText("Outstanding replacement 0 piece", {
    exact: true,
  });
  const receiptDisclosure = modal.getByText("Replacement receipts", {
    exact: true,
  });
  await receiptDisclosure.click();
  const replacementPosition = modal.getByRole("combobox", {
    name: "Replacement stock position",
  });
  const replacementQuantity = modal.getByRole("textbox", {
    name: /^Received replacement quantity/,
  });
  const postReplacement = modal.getByRole("button", {
    name: "Post replacement receipt",
    exact: true,
  });
  async function postOneReplacement() {
    await replacementPosition.selectOption({ label: location });
    await replacementQuantity.fill("1");
    const posted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`${replacementPath}/receipts`),
    );
    await postReplacement.click();
    const response = await posted;
    expect(response.status(), await response.text()).toBe(200);
    expect(await response.json()).toMatchObject({
      replacementId: replacement.id,
      stockQuantity: 1,
      stockPositionId: article.positions[0].id,
    });
  }
  await postOneReplacement();
  await expect(outstanding).toBeVisible();
  expect(await read(replacementPath)).toMatchObject({
    status: "partial",
    receivedBaseQuantity: 1,
    remainingBaseQuantity: 1,
  });
  await postOneReplacement();
  await expect(completed).toBeVisible();
  expect(await read(replacementPath)).toMatchObject({
    status: "completed",
    receivedBaseQuantity: 2,
    remainingBaseQuantity: 0,
  });
  expect((await read(`${replacementPath}/receipts`)).total).toBe(2);
  expect(await read(path)).toMatchObject({
    status: "cancelled",
    lines: [
      {
        receivedBaseQuantity: 4,
        cancelledBaseQuantity: 6,
        remainingBaseQuantity: 0,
      },
    ],
  });
  expect((await read(`${path}/receipts`)).total).toBe(1);
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0],
  ).toMatchObject({
    onHand: 4,
    reserved: 0,
  });
  await openDraft();
  await historyDisclosure.click();
  await expect(completed).toBeVisible();
  await expect(
    modal.getByText("AP02-REPLACEMENT", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await completed.scrollIntoViewIfNeeded();
    await expect(completed).toBeInViewport();
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`purchase-replacement-${width}.png`),
    });
  }
});
