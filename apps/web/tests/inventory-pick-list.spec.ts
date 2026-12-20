import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { WarehouseCatalog } from "../src/modules/inventory/warehouse-api";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_04 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.04 Inventory and Sales browser fixture",
);

test("books a partial lot receipt and confirms a printable partial pick without moving stock", async ({
  page,
}) => {
  test.setTimeout(100_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const projectApi = `/api/projects/${projectId}`;
  const stockApi = `${projectApi}/inventory`;
  const salesApi = `${projectApi}/finance/sales`;
  const headers = { origin: new URL(page.url()).origin };
  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }

  const warehouseId = randomUUID();
  const locationId = randomUUID();
  const suffix = Date.now();
  const warehouseCode = `PICK-${suffix}`;
  await book<WarehouseCatalog>(`${stockApi}/warehouses`, {
    id: warehouseId,
    code: warehouseCode,
    name: "Synthetic dispatch warehouse",
  });
  await book<WarehouseCatalog>(
    `${stockApi}/warehouses/${warehouseId}/locations`,
    {
      id: locationId,
      code: "RACK-PICK",
      name: "Synthetic rack",
      zone: "picking",
    },
  );
  const sku = `PICK-SKU-${suffix}`;
  const article = await book<{ id: string }>(`${stockApi}/articles`, {
    sku,
    name: "Synthetic pick article",
    baseUnitCode: "piece",
    activate: true,
  });
  const {
    positions: [position],
  } = await book<{ positions: [{ id: string }] }>(
    `${stockApi}/articles/${article.id}/positions`,
    { locationId },
  );
  const articleApi = `${stockApi}/articles/${article.id}`;
  const tracking = await page.request.get(`${articleApi}/tracking`);
  expect(tracking.ok(), await tracking.text()).toBe(true);
  const { policy } = (await tracking.json()) as { policy: { version: number } };
  const setPolicy = await page.request.patch(`${articleApi}/tracking`, {
    headers,
    data: {
      mode: "lot",
      rotation: "fefo",
      expiryRequired: true,
      version: policy.version,
    },
  });
  expect(setPolicy.ok(), await setPolicy.text()).toBe(true);

  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", {
    name: /^(Article sections|Layout sections)$/,
  });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();

  const movement = page.getByRole("dialog", { name: "Receipt or withdrawal" });
  await page.getByRole("button", { name: "Receipt or withdrawal" }).click();
  await movement.getByLabel("Expected quantity").fill("10");
  await movement.getByLabel("Actual quantity").fill("4");
  await movement
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic partial receipt");
  await movement.getByLabel("Lot", { exact: true }).fill("EARLY-LOT");
  await movement.getByLabel("Expiry date", { exact: true }).fill("2098-12-01");
  await movement.getByRole("button", { name: "Review movement" }).click();
  await expect(movement.getByText("RACK-PICK", { exact: false })).toBeVisible();
  await expect(movement.getByText("-6 piece", { exact: true })).toBeVisible();
  await expect(
    movement.getByText("Lot EARLY-LOT · Expiry 2098-12-01"),
  ).toBeVisible();
  await movement.getByRole("button", { name: "Confirm movement" }).click();
  await expect(movement.getByText("Stock movement recorded.")).toBeVisible();
  await movement.getByRole("button", { name: "Close", exact: true }).click();

  await page
    .getByText("Stock history and holds", { exact: true })
    .press("Enter");
  const history = page.getByRole("region", { name: "Movement history" });
  await expect(
    history.getByText(
      "Expected 10 piece · Actual 4 piece · Discrepancy -6 piece",
    ),
  ).toBeVisible();

  const manual = `${stockApi}/stock-items/${position.id}/manual-movements`;
  const rest = {
    kind: "receipt",
    expectedQuantity: 6,
    actualQuantity: 6,
    reason: "Synthetic remaining receipt",
    lotCode: "LATE-LOT",
    expiresOn: "2099-12-01",
  };
  const { previewToken } = await book<{ previewToken: string }>(
    `${manual}/preview`,
    rest,
  );
  await book(manual, { ...rest, previewToken, externalKey: randomUUID() });

  const customer = await book<{ id: string }>(`${projectApi}/sales/customers`, {
    partnerName: `Synthetic Pick Customer ${suffix}`,
  });
  const draft = await book<{ id: string; version: number }>(
    `${salesApi}/order-drafts`,
    {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: {
        street: "11 Synthetic Pick Way",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic pick reservation",
          itemId: position.id,
          unit: "piece",
          quantity: 10,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const orderPath = `${salesApi}/orders/${draft.id}`;
  const releasePreview = await page.request.get(`${orderPath}/release-preview`);
  expect(releasePreview.ok(), await releasePreview.text()).toBe(true);
  const { approvalHash } = (await releasePreview.json()) as {
    approvalHash: string;
  };
  const order = await book<{ lines: [{ id: string }] }>(
    `${orderPath}/release`,
    {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    },
  );
  const lineId = order.lines[0].id;
  await book(`${orderPath}/reserve`, {
    externalKey: randomUUID(),
    lines: [{ lineId, quantity: 10 }],
  });

  const recordUrl = `/p/${projectId}/sales/record?kind=order&id=${draft.id}`;
  async function openPick() {
    await page.goto(recordUrl);
    const panel = page.getByTestId("sales-order-reservations");
    const nav = page
      .getByRole("navigation", { name: "Layout sections" })
      .getByRole("button", { name: "Reservations", exact: true });
    const mobileNav = page.getByRole("combobox", { name: "Layout sections" });
    const fallback = page
      .locator("summary")
      .filter({ hasText: /^Reservations$/ });
    await expect(
      nav.or(mobileNav).or(fallback).filter({ visible: true }).first(),
    ).toBeVisible();
    if (await mobileNav.isVisible())
      await mobileNav.selectOption("reservations");
    else if (await nav.isVisible()) await nav.click();
    else await fallback.click();
    await panel.getByRole("button", { name: "Pick list", exact: true }).click();
    return page.getByRole("dialog", { name: "Pick list" });
  }

  const pick = await openPick();
  await pick.getByLabel("Pick a partial quantity", { exact: true }).check();
  await pick
    .getByRole("textbox", { name: /Synthetic pick article.*Reserved/ })
    .fill("4");
  await pick.getByRole("button", { name: "Generate pick list" }).click();
  await expect(pick.getByRole("heading", { name: /RACK-PICK/ })).toBeVisible();
  await expect(
    pick.getByText("Lot EARLY-LOT · Expiry 2098-12-01"),
  ).toBeVisible();
  await expect(pick.getByText(/LATE-LOT/)).toHaveCount(0);
  await expect(
    pick.getByRole("button", { name: "Confirm pick", exact: true }),
  ).toBeDisabled();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("sales-pick-print")).toBeVisible();
  await expect(pick).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await pick.getByLabel("All listed positions have been picked.").check();
  await pick.getByRole("button", { name: "Confirm pick", exact: true }).click();
  await expect(pick.getByText("Picking confirmed.")).toBeVisible();

  async function onHand() {
    const result = await page.request.get(articleApi);
    expect(result.ok()).toBe(true);
    const data = (await result.json()) as { positions: [{ onHand: number }] };
    return data.positions[0].onHand;
  }
  const overlapping = await openPick();
  await overlapping.getByRole("button", { name: "Generate pick list" }).click();
  await overlapping
    .getByLabel("All listed positions have been picked.")
    .check();
  await overlapping
    .getByRole("button", { name: "Confirm pick", exact: true })
    .click();
  await expect(
    overlapping.getByText(/A pick was already confirmed for this reservation/),
  ).toBeVisible();

  expect(await onHand()).toBe(10);
  await book(`${orderPath}/deliver`, {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines: [{ lineId, quantity: 4 }],
  });
  expect(await onHand()).toBe(6);

  const remaining = await openPick();
  await remaining.getByRole("button", { name: "Generate pick list" }).click();
  await expect(
    remaining.getByText("Lot LATE-LOT · Expiry 2099-12-01"),
  ).toBeVisible();
  await expect(remaining.getByText(/Line 1 · 6 piece/)).toBeVisible();
  await expect(remaining.getByText(/EARLY-LOT/)).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth <= root.clientWidth;
    }),
  ).toBe(true);
  expect(
    await remaining.evaluate(
      (dialog) => dialog.scrollWidth <= dialog.clientWidth,
    ),
  ).toBe(true);
  await book(`${orderPath}/deliver`, {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines: [{ lineId, quantity: 1 }],
  });
  await remaining.getByLabel("All listed positions have been picked.").check();
  await remaining
    .getByRole("button", { name: "Confirm pick", exact: true })
    .click();
  await expect(
    remaining.getByText(/The reservations have changed/),
  ).toBeVisible();
  expect(await onHand()).toBe(5);
});
