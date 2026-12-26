import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import type {
  SalesOrderRevision,
  SalesOrderRevisionList,
  SalesOrderRevisionPreview,
} from "../../../packages/schemas/src/sales-order-revision";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
} from "../../../packages/studio/src/sales-order-record";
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
    positions: { customerId: string; cartonItemId: string; issuerId: string };
  };
  return {
    root: `/p/${id}/sales`,
    api: `/api/projects/${id}`,
    other: `/api/projects/${projectId}`,
    ...positions,
  };
}

function postResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

const headers = (page: Page) => ({ origin: new URL(page.url()).origin });
const details = (page: Page) => page.getByTestId("sales-order-detail");
const history = (page: Page) =>
  page.getByTestId("sales-order-revision-history");

async function releaseOrder(page: Page, physical: boolean) {
  const { root, api, customerId, cartonItemId } = fixture();
  const sales = `${api}/finance/sales`;
  const draft = await body<{ id: string; version: number }>(
    await page.request.post(`${sales}/order-drafts`, {
      headers: headers(page),
      data: {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "14 Synthetic Revision Avenue",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: "Synthetic adjustable position",
            ...(physical
              ? { itemId: cartonItemId, unit: "piece" }
              : { unit: "hour" }),
            quantity: 10,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    }),
  );
  const path = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview`),
  );
  const order = await body<{
    id: string;
    version: number;
    releaseVersion: number;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await page.request.post(`${path}/release`, {
      headers: headers(page),
      data: { expectedVersion: draft.version, approvalHash, confirmed: true },
    }),
  );
  return {
    order,
    path,
    sales,
    url: `${root}/record?kind=order&id=${draft.id}`,
  };
}

async function readHistory(page: Page, path: string) {
  return body<SalesOrderRevisionList>(
    await page.request.get(`${path}/revisions`),
  );
}

async function openHistorySection(page: Page) {
  await page
    .getByRole("navigation", { name: "Layout sections" })
    .getByRole("button", { name: "Order history", exact: true })
    .click();
}

test("keeps booked and archived records through partial cancellation and direct revision", async ({
  page,
}) => {
  test.setTimeout(110_000);
  const { root, other, issuerId } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { order, path, sales } = await releaseOrder(page, true);
  const lineId = order.lines[0].id;
  const archive = await body<SalesOrderConfirmation>(
    await page.request.post(`${path}/confirmations`, {
      headers: headers(page),
      data: {
        expectedRevision: order.releaseVersion,
        issuerReleaseId: issuerId,
        confirmed: true,
      },
    }),
  );
  const pdfPath = `${sales}/order-confirmations/${archive.id}/pdf`;
  const pdf = await page.request.get(pdfPath);
  expect(pdf.status()).toBe(200);
  const bytes = await pdf.body();
  await body(
    await page.request.post(`${path}/reserve`, {
      headers: headers(page),
      data: { externalKey: randomUUID(), lines: [{ lineId, quantity: 10 }] },
    }),
  );
  const shipment = await body<{ id: string }>(
    await page.request.post(`${path}/deliver`, {
      headers: headers(page),
      data: {
        externalKey: randomUUID(),
        deliveredOn: new Date().toISOString().slice(0, 10),
        lines: [{ lineId, quantity: 6 }],
      },
    }),
  );
  await page.goto(`${root}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(order.externalKey);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: order.externalKey, exact: true })
    .click();
  const quick = page.getByTestId("sales-order-quick");
  await revealDocumentActions(quick);
  await quick
    .getByRole("button", { name: "Partial cancellation", exact: true })
    .click();
  const cancel = page.getByRole("dialog", {
    name: "Partial cancellation",
    exact: true,
  });
  await cancel
    .getByLabel("Change reason", { exact: true })
    .fill("Customer needs two fewer units");
  await cancel
    .getByRole("combobox", { name: "Line item", exact: true })
    .selectOption(lineId);
  await cancel.getByLabel("Quantity to cancel", { exact: true }).fill("2");
  const reviewing = postResponse(page, `${path}/revisions/preview`);
  await cancel
    .getByRole("button", { name: "Preview revision", exact: true })
    .click();
  const preview = await body<SalesOrderRevisionPreview>(await reviewing);
  expect(preview).toMatchObject({
    previousRevision: order.releaseVersion,
    revision: order.releaseVersion + 1,
    lines: [
      {
        before: { ordered: 10, delivered: 6, open: 4, reserved: 4 },
        after: { ordered: 10, delivered: 6, open: 2, reserved: 2, canceled: 2 },
        reservationReleased: 2,
      },
    ],
  });
  const comparison = cancel.getByTestId("sales-order-revision-preview");
  await expect(comparison.getByText("Reservation released")).toBeVisible();
  expect((await readHistory(page, path)).total).toBe(0);
  const approving = postResponse(page, `${path}/revisions`);
  await comparison
    .getByRole("button", { name: "Approve revision", exact: true })
    .click();
  const committed = await body<SalesOrderRevision>(await approving);
  await expect(cancel).toHaveCount(0);
  expect(committed.revision).toBe(preview.revision);
  expect(committed.actorName).toBe("Synthetic Orders owner");
  const quickHistory = quick.getByRole("tab", { name: "Order history", exact: true });
  await expect(async () => {
    await quickHistory.click();
    await expect(
      quick.getByTestId("sales-order-revision-history").locator("summary"),
    ).toContainText(`Revision ${committed.revision}`, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page
    .getByRole("region", { name: "Order quick view" })
    .getByRole("link", { name: "Open order", exact: true })
    .click();
  await openHistorySection(page);
  const entry = history(page)
    .locator("summary")
    .filter({ hasText: `Revision ${committed.revision}` });
  await entry.click();
  await expect(
    history(page).getByText("Customer needs two fewer units", { exact: true }),
  ).toBeVisible();
  await expect(history(page).getByText("Reservation released")).toBeVisible();

  await revealDocumentActions(details(page));
  await details(page)
    .getByRole("button", { name: "Amend order", exact: true })
    .click();
  const amendment = page.getByTestId("sales-order-revision-editor");
  await expect(amendment.getByRole("heading", { name: "Amend order" })).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Layout sections" })).toHaveCount(0);
  const parties = amendment.getByRole("group", { name: "Customer and address" });
  const terms = amendment.getByRole("group", { name: "Order details" });
  const positions = amendment.getByRole("group", { name: "Line items" });
  const save = amendment.getByRole("button", { name: "Save changes" });
  await expect(parties).toBeVisible();
  expect((await terms.boundingBox())!.x).toBeGreaterThan((await parties.boundingBox())!.x);
  expect((await positions.boundingBox())!.y).toBeGreaterThan((await save.boundingBox())!.y);
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await terms.boundingBox())!.y).toBeGreaterThan((await parties.boundingBox())!.y);
  expect(await amendment.evaluate((form) => form.scrollWidth - form.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 900 });

  const draftPage = await page.context().newPage();
  await draftPage.goto(`${root}/record?kind=order&mode=create`);
  const draft = draftPage.getByTestId("sales-order-draft");
  const draftColumns = draft.locator("[data-position-columns]");
  await expect(draftColumns).toBeVisible();
  const columns = await draftColumns.locator("span").allTextContents();
  await draftPage.close();
  await expect(amendment.getByTestId("sales-position-editor")).toBeVisible();
  await expect(amendment.locator("[data-position-columns] span")).toHaveText(columns);
  await expect(amendment.getByRole("button", { name: "Select multiple items" })).toBeVisible();
  await expect(amendment.getByRole("combobox", { name: "Currency", exact: true })).toHaveValue("EUR");
  await expect(amendment.getByRole("combobox", { name: "Currency", exact: true })).toBeDisabled();
  const savedLine = amendment.locator(`[data-position-row="${lineId}"]`);
  await expect(savedLine.getByLabel("Net unit price", { exact: true })).toHaveAttribute("readonly", "");
  await expect(savedLine.getByLabel("Open quantity", { exact: true })).toHaveValue("2");
  await amendment.getByRole("button", { name: "Add manual line", exact: true }).click();
  const addedLine = amendment.getByRole("group", { name: "Line 2", exact: true });
  await addedLine.getByLabel("Description", { exact: true }).fill("Temporary manual line");
  await addedLine.getByLabel("Line 2 details", { exact: true }).click();
  await expect(addedLine.getByLabel("Tax rate (%)", { exact: true })).toBeEditable();
  await addedLine.getByRole("button", { name: "Remove line 2", exact: true }).click();
  await expect(addedLine).toHaveCount(0);
  await expect(savedLine.getByLabel("Open quantity", { exact: true })).toHaveValue("2");
  await savedLine.getByLabel("Open quantity", { exact: true }).fill("3");
  await amendment.getByRole("button", { name: "More terms", exact: true }).click();
  const termsDialog = page.getByRole("dialog", { name: "More terms" });
  await termsDialog.getByLabel("Change reason", { exact: true }).fill("Customer orders one additional unit");
  await termsDialog.getByLabel("Delivery terms", { exact: true }).fill("Synthetic delivery terms for the next shipment");
  await page.keyboard.press("Escape");
  await expect(termsDialog).toHaveCount(0);
  const applying = postResponse(page, `${path}/revisions/save`);
  await amendment.getByRole("button", { name: "Save changes", exact: true }).click();
  const revised = await body<SalesOrderRevision>(await applying);
  expect(revised).toMatchObject({
    lines: [
      { before: { open: 2 }, after: { open: 3, delivered: 6, reserved: 3 } },
    ],
    afterConditions: {
      deliveryTerms: "Synthetic delivery terms for the next shipment",
    },
  });
  await expect(page.getByRole("dialog", { name: "Amend order", exact: true })).toHaveCount(0);
  await expect(amendment).toHaveCount(0);

  const changedOrder = await body<{ deliveries: unknown[]; lines: unknown[] }>(
    await page.request.get(path),
  );
  expect(changedOrder.deliveries).toMatchObject([
    { id: shipment.id, orderRevision: order.releaseVersion },
  ]);
  expect(changedOrder.lines[0]).toMatchObject({
    delivered: 6,
    outstanding: 3,
    canceled: 2,
  });
  expect((await readHistory(page, path)).items.map(({ id }) => id)).toEqual([
    revised.id,
    committed.id,
  ]);
  expect(await (await page.request.get(pdfPath)).body()).toEqual(bytes);
  expect(
    (
      await page.request.get(
        `${other}/finance/sales/orders/${order.id}/revisions`,
      )
    ).status(),
  ).toBe(404);
});


test("keeps the active pick locked on mobile and saves pending edits after cancelling it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const { order, path, url } = await releaseOrder(page, true);
  const lineId = order.lines[0].id;
  await body(await page.request.post(`${path}/reserve`, {
    headers: headers(page),
    data: { externalKey: randomUUID(), lines: [{ lineId, quantity: 6 }] },
  }));
  const lines = [{ lineId, quantity: 4 }];
  const { previewToken } = await body<{ previewToken: string }>(
    await page.request.post(`${path}/pick-list/preview`, { headers: headers(page), data: { lines } }),
  );
  await body(await page.request.post(`${path}/pick-list/confirm`, {
    headers: headers(page), data: { lines, previewToken, requestId: randomUUID() },
  }));

  await page.goto(url);
  await revealDocumentActions(details(page), "Amend order");
  await details(page).getByRole("button", { name: "Amend order", exact: true }).click();
  const editor = page.getByTestId("sales-order-revision-editor");
  const shipping = editor.getByRole("button", { name: /^Delivery address/ });
  const quantity = editor.locator(`[data-position-row="${lineId}"]`).getByLabel("Open quantity", { exact: true });
  const cancel = editor.getByRole("button", { name: "Cancel confirmed pick", exact: true });
  await expect(cancel).toBeVisible();
  await shipping.click();
  const addressDialog = page.getByRole("dialog", { name: "Delivery address", exact: true });
  const address = addressDialog.getByRole("combobox", { name: "Address for delivery" });
  await expect(address).toBeDisabled();
  await page.keyboard.press("Escape");
  await quantity.fill("3");
  const canceled = postResponse(page, `${path}/pick-list/cancel`);
  await cancel.click();
  expect(await body(await canceled)).toMatchObject({ active: null });
  await shipping.click();
  await expect(address).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(quantity).toHaveValue("3");
  await editor.getByRole("button", { name: "Add manual line", exact: true }).click();
  const addedLine = editor.getByRole("group", { name: "Line 2", exact: true });
  const description = "Synthetic additional service through the shared editor";
  await addedLine.getByLabel("Description", { exact: true }).fill(description);
  await addedLine.getByLabel("Unit", { exact: true }).fill("hour");
  await addedLine.getByLabel("Net unit price", { exact: true }).fill("15.00");
  await addedLine.getByLabel("Line 2 details", { exact: true }).click();
  await addedLine.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  const saved = postResponse(page, `${path}/revisions/save`);
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  const revision = await body<SalesOrderRevision>(await saved);
  expect(revision.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ lineId, after: expect.objectContaining({ open: 3, reserved: 3 }) }),
  ]));
  const result = await body<{ lines: { description: string; unitNet: string }[] }>(await page.request.get(path));
  expect(result.lines).toEqual(expect.arrayContaining([expect.objectContaining({ description, unitNet: "15.00" })]));
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Amend order", exact: true })).toHaveCount(0);
});

test("keeps revision history and native approval reachable across Studio publication, profile and restore", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(130_000);
  const { api } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { order, path, url } = await releaseOrder(page, false);
  const input = {
    expectedVersion: order.version,
    kind: "cancellation",
    reason: "Synthetic Studio history verification",
    lines: [{ lineId: order.lines[0].id, quantity: 2 }],
  };
  const reviewed = await body<SalesOrderRevisionPreview>(
    await page.request.post(`${path}/revisions/preview`, {
      headers: headers(page),
      data: input,
    }),
  );
  await body(
    await page.request.post(`${path}/revisions`, {
      headers: headers(page),
      data: {
        ...input,
        externalKey: randomUUID(),
        approvalHash: reviewed.approvalHash,
        confirmed: true,
      },
    }),
  );
  await page.goto(url);
  await openHistorySection(page);
  await expect(history(page)).toBeVisible();

  const viewKey = salesOrderDetailStudioView.key;
  const view = `${api}/studio/views/${viewKey}`;
  const layout = salesOrderDetailStandardLayout("en");
  const navigation = layout.nodes[0];
  if (navigation?.kind !== "navigation")
    throw new Error("Missing order layout navigation");
  navigation.children = navigation.children.filter(
    ({ id }) => id !== "revisionHistory",
  );
  const initial = await body<{ revision: number }>(
    await page.request.get(view),
  );
  const draft = await body<{ revision: number }>(
    await page.request.put(`${view}/draft`, {
      headers: headers(page),
      data: { expectedRevision: initial.revision, layout },
    }),
  );
  const published = await body<{ revision: number }>(
    await page.request.post(`${view}/publish`, {
      headers: headers(page),
      data: { expectedRevision: draft.revision },
    }),
  );
  async function fallback() {
    await expect(history(page)).toHaveCount(0);
    await details(page)
      .locator("summary")
      .getByText("Order history", { exact: true })
      .click();
    await expect(history(page)).toBeVisible();
    await expect(history(page).locator("summary")).toHaveCount(1);
  }
  try {
    await page.goto(url);
    await fallback();
    await revealDocumentActions(details(page));
    for (const width of [320, 390, 760, 761, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(
        details(page).getByRole("button", { name: "Amend order", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      if (width === 390 || width === 2560) {
        await page.screenshot({
          path: testInfo.outputPath(`order-revisions-${width}.png`),
          animations: "disabled",
        });
      }
    }
  } finally {
    await body(
      await page.request.post(`${view}/restore-standard`, {
        headers: headers(page),
        data: { expectedRevision: published.revision },
      }),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await openHistorySection(page);
  await expect(history(page)).toBeVisible();

  const profiles = `${api}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await page.request.post(profiles, {
      headers: headers(page),
      data: {
        document: {
          schemaVersion: 1,
          name: "Synthetic order history profile",
          defaultForProject: true,
          views: [
            {
              viewKey,
              kind: "form",
              source: "configuration",
              configuration: layout,
            },
          ],
        },
      },
    }),
  );
  const live = await body<{ revision: number }>(
    await page.request.post(`${profiles}/${profile.id}/publish`, {
      headers: headers(page),
      data: { expectedRevision: profile.revision },
    }),
  );
  try {
    await page.goto(url);
    await expect(
      details(page).getByLabel("Layout source", { exact: true }),
    ).toContainText("Synthetic order history profile");
    await fallback();
    expect((await readHistory(page, path)).total).toBe(1);
  } finally {
    await body(
      await page.request.post(`${profiles}/${profile.id}/archive`, {
        headers: headers(page),
        data: { expectedRevision: live.revision },
      }),
    );
  }
});
