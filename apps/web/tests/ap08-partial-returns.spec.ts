import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  LogisticsReturnContext,
  LogisticsReturnCreateInput,
  LogisticsReturnDetail,
  LogisticsReturnDisposition,
  LogisticsReturnReceipt,
} from "../../../packages/schemas/src/logistics-return";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  logisticsReturnDetailStudioView,
  logisticsReturnQuickStudioView,
  logisticsReturnListTable,
} from "../../../packages/studio/src/logistics-returns";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_RETURNS !== "1" || !existsSync(SEED),
  "needs the isolated AP08.26 fixture",
);

async function shippedOrder(page: Page) {
  const { api, sales } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  const logistics = sales.replace(/\/sales$/u, "/logistics");
  const { deliveries, itemId, lineId, article, order } = await createDeliveries(
    page,
    [6],
  );
  const externalKey = "Outbound-" + randomUUID().slice(0, 8);
  const parcel = {
    sender: {
      name: "Synthetic dispatch",
      street: "1 Test Lane",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
    },
    recipient: {
      name: "AP08 Position Customer",
      street: "18 Draft Lane",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
    },
    weightGrams: 500,
    lengthMm: 180,
    widthMm: 120,
    heightMm: 80,
  };
  const shipment = await body<{ id: string; externalKey: string }>(
    await mutate(page, finance + "/shipping", {
      externalKey,
      deliveryId: deliveries[0]!.id,
      carrier: "fixture-carrier",
      service: "Synthetic parcel",
      parcel,
      lines: [{ lineId, quantity: 6 }],
    }),
  );
  expect(
    await body(
      await mutate(page, `${finance}/shipping/${shipment.id}/book`, {}),
    ),
  ).toMatchObject({ bookingState: "booked" });
  expect(
    await body(
      await mutate(page, `${finance}/shipping/${shipment.id}/tracking`, {}),
    ),
  ).toMatchObject({ status: "delivered" });
  return {
    api,
    finance,
    sales,
    logistics,
    order,
    shipment,
    itemId,
    lineId,
    article,
    delivery: deliveries[0]!,
  };
}

function returnPath(logistics: string, id: string) {
  return `${logistics}?view=returns&return=${id}`;
}

function section(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name, exact: true });
}

async function makeReturn(
  page: Page,
  source: Awaited<ReturnType<typeof shippedOrder>>,
  quantity: number,
) {
  await page.goto(
    `${source.logistics}?view=shipments&shipment=${source.shipment.id}`,
  );
  const shipment = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: source.shipment.externalKey,
      exact: true,
    }),
  });
  await shipment
    .getByRole("button", { name: "Create return", exact: true })
    .click();
  const creation = page.getByTestId("logistics-return-create");
  await creation
    .getByLabel("Return reason", { exact: true })
    .fill("Synthetic package return");
  await creation
    .getByLabel("Customer message", { exact: true })
    .fill("Return the selected units");
  await creation
    .getByLabel(`Return quantity: ${source.article}`, { exact: true })
    .fill(String(quantity));
  await creation
    .getByLabel(`Line reason: ${source.article}`, { exact: true })
    .fill("Synthetic line reason");
  await creation
    .getByLabel(`Requested handling: ${source.article}`, { exact: true })
    .selectOption("replacement_requested");
  const response = responseFor(page, source.finance + "/returns", "POST");
  await creation
    .getByRole("button", { name: "Save return", exact: true })
    .click();
  return await body<LogisticsReturnDetail>(await response);
}

async function recordReceipt(
  page: Page,
  source: Awaited<ReturnType<typeof shippedOrder>>,
  id: string,
  quantity = 1,
) {
  await page.goto(returnPath(source.logistics, id));
  const detail = page.getByTestId("logistics-return-detail");
  await detail
    .getByRole("button", { name: "Record receipt", exact: true })
    .click();
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Record receipt", exact: true }),
  });
  await dialog
    .getByLabel(`Receipt quantity: ${source.article}`, { exact: true })
    .fill(String(quantity));
  await dialog
    .getByRole("checkbox", {
      name: "The goods have physically arrived.",
      exact: true,
    })
    .check();
  const received = responseFor(
    page,
    `${source.finance}/returns/${id}/receipts`,
    "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm receipt", exact: true })
    .click();
  return await body<LogisticsReturnReceipt>(await received);
}

test("requests two partial returns, records physical arrival and opens the owner record from Sales", async ({
  page,
  browser,
}, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await shippedOrder(page);
  const first = await makeReturn(page, source, 2);
  expect(first).toMatchObject({
    originShipmentId: source.shipment.id,
    state: "requested",
    receipts: [],
    lines: [
      {
        lineId: source.lineId,
        requestedQuantity: 2,
        receivedQuantity: 0,
        handling: "replacement_requested",
      },
    ],
  });
  const second = await makeReturn(page, source, 1);
  expect(second).toMatchObject({
    originShipmentId: source.shipment.id,
    state: "requested",
    lines: [
      { lineId: source.lineId, requestedQuantity: 1, receivedQuantity: 0 },
    ],
  });
  expect(second.id).not.toBe(first.id);

  const context = () =>
    page.request
      .get(`${source.finance}/shipping/${source.shipment.id}/returns`)
      .then(body<LogisticsReturnContext>);
  expect((await context()).lines).toMatchObject([
    {
      lineId: source.lineId,
      shippedQuantity: 6,
      claimedQuantity: 3,
      availableQuantity: 3,
    },
  ]);
  const receipt = await recordReceipt(page, source, first.id);
  expect(receipt).toMatchObject({
    returnCaseId: first.id,
    lines: [{ lineId: source.lineId, quantity: 1 }],
  });
  const stored = await body<LogisticsReturnDetail>(
    await page.request.get(`${source.finance}/returns/${first.id}`),
  );
  expect(stored).toMatchObject({
    state: "partially_received",
    lines: [{ requestedQuantity: 2, receivedQuantity: 1 }],
  });
  await recordReceipt(page, source, first.id);
  const completed = await body<LogisticsReturnDetail>(
    await page.request.get(`${source.finance}/returns/${first.id}`),
  );
  expect(completed).toMatchObject({
    state: "received",
    lines: [{ requestedQuantity: 2, receivedQuantity: 2 }],
  });
  expect((await context()).lines[0]?.availableQuantity).toBe(3);

  const target = returnPath(source.logistics, first.id);
  const orderLink = { name: `Return ${first.reference}`, exact: true };
  await page.goto(`${source.sales}/orders`);
  const orderSearch = page.getByRole("searchbox", { name: "Search orders" });
  await orderSearch.fill(source.order.externalKey);
  await orderSearch.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: source.order.externalKey, exact: true })
    .click();
  const orderQuick = page.getByTestId("sales-order-quick");
  await orderQuick.getByRole("tab", { name: "Documents", exact: true }).click();
  await expect(orderQuick.getByRole("link", orderLink)).toHaveAttribute(
    "href",
    target,
  );

  const orderUrl = `${source.sales}/record?kind=order&id=${source.order.id}`;
  await page.goto(orderUrl);
  await section(page, "Documents").click();
  const ref = page.getByRole("link", orderLink);
  await expect(ref).toHaveAttribute("href", target);
  await ref.click();
  const owner = page.getByTestId("logistics-return-detail");
  await expect(
    owner.getByRole("heading", { name: first.reference, exact: true }),
  ).toBeVisible();
  await section(page, "Line items").click();
  await expect(owner.getByTestId("logistics-return-positions")).toContainText(
    source.article,
  );
  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(owner.getByTestId("logistics-return-positions")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (width === 390 || width === 2560) {
      await page.screenshot({
        path: testInfo.outputPath(`return-record-${width}.png`),
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  const deliveryUrl = `${source.sales}/record?kind=delivery&id=${source.delivery.id}`;
  await page.goto(deliveryUrl);
  const deliveryDetail = page.getByTestId("sales-delivery-detail");
  await expect(deliveryDetail).toBeVisible();
  await section(page, "Overview").click();
  const deliveryLink = { name: first.reference, exact: true };
  await expect(deliveryDetail.getByRole("link", deliveryLink)).toHaveAttribute(
    "href",
    target,
  );
  const salesDelivery = await body<SalesRecord>(
    await page.request.get(
      `${source.api}/records/delivery/${source.delivery.id}`,
    ),
  );
  expect(salesDelivery.relatedDocuments?.map(({ id }) => id)).toEqual(
    expect.arrayContaining([first.id, second.id]),
  );
  await deliveryDetail
    .getByRole("link", { name: "Back to delivery notes", exact: true })
    .click();
  const deliverySearch = page.getByRole("searchbox", {
    name: "Search delivery notes",
  });
  await deliverySearch.fill(source.delivery.externalKey);
  await deliverySearch.press("Enter");
  await page
    .getByTestId("sales-deliveries-table")
    .getByRole("button", { name: source.delivery.externalKey, exact: true })
    .click();
  const deliveryQuick = page.getByTestId("sales-delivery-quick");
  await deliveryQuick
    .getByRole("tab", { name: "Overview", exact: true })
    .click();
  await expect(deliveryQuick.getByRole("link", deliveryLink)).toHaveAttribute(
    "href",
    target,
  );

  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const roles =
    source.api.replace(/\/finance\/sales$/u, "") + `/members/${editor.id}`;
  const deniedContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { logistics: "none" } },
        "PUT",
      ),
    );
    const seller = await deniedContext.newPage();
    await signIn(seller, editor);
    await seller.goto(orderUrl);
    const order = await body<SalesRecord>(
      await seller.request.get(
        `${source.api}/records/order/${source.order.id}`,
      ),
    );
    expect(order.relatedDocuments?.some(({ kind }) => kind === "return")).toBe(
      false,
    );
    expect(
      (
        await seller.request.get(`${source.finance}/returns/${first.id}`)
      ).status(),
    ).toBe(404);
  } finally {
    await deniedContext.close();
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { logistics: null } },
        "PUT",
      ),
    );
  }
});

test("moves a good unit to sellable stock and keeps the defective unit blocked", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await shippedOrder(page);
  const items = source.finance.replace(/\/finance$/u, "") + "/inventory/items";
  type Position = {
    id: string;
    onHand: number;
    inspectionOnHand: number;
    physicalOnHand: number;
  };
  async function inventory() {
    const { items: positions } = await body<{ items: Position[] }>(
      await page.request.get(items),
    );
    const position = positions.find(({ id }) => id === source.itemId);
    expect(position).toBeDefined();
    return position;
  }

  expect(await inventory()).toMatchObject({
    onHand: 0,
    inspectionOnHand: 0,
    physicalOnHand: 0,
  });
  const record = await makeReturn(page, source, 2);
  const receipt = await recordReceipt(page, source, record.id, 2);
  expect(await inventory()).toMatchObject({
    onHand: 0,
    inspectionOnHand: 2,
    physicalOnHand: 2,
  });

  const destination = returnPath(source.logistics, record.id);
  const dispositionPath = `${source.finance}/returns/${record.id}/dispositions`;
  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const roles =
    source.finance.replace(/\/finance$/u, "") + `/members/${editor.id}`;
  const limited = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await body(
      await mutate(
        page,
        roles,
        {
          role: "editor",
          moduleRoles: { inventory: "viewer" },
        },
        "PUT",
      ),
    );
    const operator = await limited.newPage();
    await signIn(operator, editor);
    await operator.goto(destination);
    const limitedRecord = operator.getByTestId("logistics-return-detail");
    await expect(
      limitedRecord.getByRole("heading", {
        name: record.reference,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      limitedRecord.getByRole("button", {
        name: "Inspect and decide",
        exact: true,
      }),
    ).toHaveCount(0);
    const denied = await mutate(operator, dispositionPath, {
      requestId: randomUUID(),
      confirmed: true,
      lines: [
        {
          receiptId: receipt.id,
          lineId: source.lineId,
          quantity: 1,
          result: "good",
          decision: "restock",
          reason: "Synthetic rejected permission probe",
        },
      ],
    });
    expect(denied.status()).toBe(403);
  } finally {
    await limited.close();
    await body(
      await mutate(
        page,
        roles,
        {
          role: "editor",
          moduleRoles: { inventory: null },
        },
        "PUT",
      ),
    );
  }
  expect(await inventory()).toMatchObject({ onHand: 0, inspectionOnHand: 2 });
  await page.goto(destination);
  const owner = page.getByTestId("logistics-return-detail");
  await section(page, "Line items").click();
  await expect(owner.getByTestId("logistics-return-inspection")).toBeVisible();
  await owner
    .getByRole("button", { name: "Inspect and decide", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Received line 1", { exact: true })
    .selectOption({ index: 1 });
  await dialog.getByLabel("Inspection quantity 1", { exact: true }).fill("1");
  await dialog
    .getByLabel("Inspection result 1", { exact: true })
    .selectOption("good");
  await dialog
    .getByLabel("Disposition 1", { exact: true })
    .selectOption("restock");
  await dialog
    .getByLabel("Disposition reason 1", { exact: true })
    .fill("Passed inspection");
  await dialog
    .getByRole("button", { name: "Add another decision", exact: true })
    .click();
  await dialog
    .getByLabel("Received line 2", { exact: true })
    .selectOption({ index: 1 });
  await dialog.getByLabel("Inspection quantity 2", { exact: true }).fill("1");
  await dialog
    .getByLabel("Inspection result 2", { exact: true })
    .selectOption("defective");
  await dialog
    .getByLabel("Disposition 2", { exact: true })
    .selectOption("keep_blocked");
  await dialog
    .getByLabel("Disposition reason 2", { exact: true })
    .fill("Damaged in transit");
  await page.setViewportSize({ width: 390, height: 800 });
  await dialog
    .getByRole("button", { name: "Review disposition", exact: true })
    .click();
  expect(await inventory()).toMatchObject({ onHand: 0, inspectionOnHand: 2 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(391);
  await dialog
    .getByRole("checkbox", { name: "Book the listed stock changes now." })
    .check();
  const posted = responseFor(page, dispositionPath, "POST");
  await dialog
    .getByRole("button", { name: "Confirm disposition", exact: true })
    .click();
  const response = await posted;
  const decided = await body<LogisticsReturnDisposition>(response);
  expect(decided).toMatchObject({
    returnCaseId: record.id,
    lines: expect.arrayContaining([
      {
        receiptId: receipt.id,
        lineId: source.lineId,
        quantity: 1,
        result: "good",
        decision: "restock",
        reason: "Passed inspection",
      },
      {
        receiptId: receipt.id,
        lineId: source.lineId,
        quantity: 1,
        result: "defective",
        decision: "keep_blocked",
        reason: "Damaged in transit",
      },
    ]),
  });
  await expect(dialog).toHaveCount(0);
  expect(await inventory()).toMatchObject({
    onHand: 1,
    inspectionOnHand: 1,
    physicalOnHand: 2,
  });
  expect(
    await body<LogisticsReturnDisposition>(
      await mutate(page, dispositionPath, response.request().postDataJSON()),
    ),
  ).toEqual(decided);
  expect(await inventory()).toMatchObject({
    onHand: 1,
    inspectionOnHand: 1,
    physicalOnHand: 2,
  });
  await page.goto(destination);
  const stored = await body<LogisticsReturnDetail>(
    await page.request.get(`${source.finance}/returns/${record.id}`),
  );
  expect(stored.inspection).toMatchObject({
    lines: [
      {
        receiptId: receipt.id,
        lineId: source.lineId,
        decidedQuantity: 2,
        availableQuantity: 0,
      },
    ],
    dispositions: [{ id: decided.id }],
  });
  await expect(
    owner.getByRole("button", { name: "Inspect and decide", exact: true }),
  ).toHaveCount(0);
});

test("resolves Logistics quick and full return layouts under publish, profile and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await shippedOrder(page);
  const input: LogisticsReturnCreateInput = {
    originShipmentId: source.shipment.id,
    externalKey: "STUDIO-" + randomUUID().slice(0, 8),
    reason: "Synthetic Studio return",
    customerMessage: "Return two items",
    lines: [
      {
        lineId: source.lineId,
        quantity: 2,
        reason: "Synthetic detail",
        handling: "inspect",
      },
    ],
  };
  const record = await body<LogisticsReturnDetail>(
    await mutate(page, source.finance + "/returns", input),
  );
  const receipt = await recordReceipt(page, source, record.id);
  const projectApi = source.finance.replace(/\/finance$/u, "");
  const views: StudioProfileView[] = [];
  const published: { path: string; revision: number }[] = [];
  let profile: { path: string; revision: number } | undefined;

  async function verify(
    label: string,
    showShipment = true,
    oldPublication = false,
  ) {
    await page.goto(`${source.logistics}?view=returns`);
    const list = page.getByTestId("logistics-returns-list");
    const shipmentColumn = list.getByRole("columnheader", {
      name: "Original shipment",
      exact: true,
    });
    if (showShipment) await expect(shipmentColumn).toBeVisible();
    else await expect(shipmentColumn).toHaveCount(0);
    await list
      .getByRole("button", { name: record.reference, exact: true })
      .click();
    const quick = page.getByTestId("logistics-return-quick");
    await quick.getByRole("tab", { name: label, exact: true }).click();
    await expect(quick.getByTestId("logistics-return-positions")).toContainText(
      source.article,
    );
    if (oldPublication)
      await quick
        .locator("details")
        .filter({ has: page.getByTestId("logistics-return-inspection") })
        .locator("summary")
        .click();
    await expect(
      quick.getByTestId("logistics-return-inspection"),
    ).toBeVisible();
    await expect(
      quick.getByRole("button", { name: "Inspect and decide", exact: true }),
    ).toBeEnabled();
    await page.goto(returnPath(source.logistics, record.id));
    await section(page, label).click();
    const owner = page.getByTestId("logistics-return-detail");
    await expect(owner.getByTestId("logistics-return-positions")).toContainText(
      source.article,
    );
    await expect(
      owner.getByRole("button", { name: "Record receipt", exact: true }),
    ).toBeEnabled();
    if (oldPublication)
      await owner
        .locator("details")
        .filter({ has: page.getByTestId("logistics-return-inspection") })
        .locator("summary")
        .click();
    await expect(
      owner.getByTestId("logistics-return-inspection"),
    ).toBeVisible();
    await expect(
      owner.getByRole("button", { name: "Inspect and decide", exact: true }),
    ).toBeEnabled();
  }

  await verify("Line items");
  try {
    const tablePath = `${projectApi}/studio/tables/${logisticsReturnListTable.id}`;
    const tableLayout = structuredClone(
      logisticsReturnListTable.standardLayout,
    );
    const shipmentColumn = tableLayout.columns.find(
      ({ id }) => id === "shipmentReference",
    );
    if (!shipmentColumn)
      throw new Error("Missing registered original shipment column");
    shipmentColumn.visible = false;
    const table = await body<{ revision: number }>(
      await page.request.get(tablePath),
    );
    const tableDraft = await body<{ revision: number }>(
      await mutate(
        page,
        tablePath + "/draft",
        {
          expectedRevision: table.revision,
          layout: tableLayout,
          name: "Synthetic return list",
        },
        "PUT",
      ),
    );
    const tablePublication = await body<{ revision: number }>(
      await mutate(page, tablePath + "/publish", {
        expectedRevision: tableDraft.revision,
      }),
    );
    published.push({ path: tablePath, revision: tablePublication.revision });
    views.push({
      viewKey: logisticsReturnListTable.viewKey,
      kind: "table",
      source: "standard",
    });
    for (const definition of [
      logisticsReturnQuickStudioView,
      logisticsReturnDetailStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const placement = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "logistics.return.positions",
      );
      const node = placement?.ancestors.find(
        ({ kind }) => kind === "tab" || kind === "navItem",
      );
      if (!node)
        throw new Error(
          `Missing return positions registration in ${definition.key}`,
        );
      node.title = "Profile return lines";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration: structuredClone(configuration),
      });
      node.title = "Return evidence";
      const parent = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) =>
          "children" in node &&
          node.children.some(({ id }) => id === "panel-inspection"),
      )?.node;
      if (!parent || !("children" in parent))
        throw new Error(`Missing inspection placement in ${definition.key}`);
      parent.children = parent.children.filter(
        ({ id }) => id !== "panel-inspection",
      );
      const path = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path, revision: active.revision });
    }
    await verify("Return evidence", false, true);
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic return profile",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${projectApi}/studio/profiles/${saved.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify("Profile return lines");
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify("Line items");
  const persisted = await body<LogisticsReturnDetail>(
    await page.request.get(`${source.finance}/returns/${record.id}`),
  );
  expect(persisted.inspection).toMatchObject({
    lines: [
      { receiptId: receipt.id, availableQuantity: 1, decidedQuantity: 0 },
    ],
    dispositions: [],
  });
});
