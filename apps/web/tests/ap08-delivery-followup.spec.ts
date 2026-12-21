import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_DELIVERY_FOLLOWUP !== "1" || !existsSync(SEED),
  "needs the isolated AP08 fixture and delivery preparation worker",
);

const status = "sales-delivery-followup-status";
const prepared = "Delivery draft prepared";
const openDraft = "Open prepared delivery draft";
const processTitle = "Sales process";

function fixture() {
  const {
    positionProjectId: id,
    siblingProjectId,
    positions: { customerId },
    editor,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    siblingProjectId: string;
    positions: { customerId: string };
    editor: { email: string; password: string };
  };
  const project = `/api/projects/${id}`;
  return {
    api: `${project}/finance/sales`,
    sales: `/p/${id}/sales`,
    project,
    siblingProjectId,
    customerId,
    editor,
  };
}

async function orderRecord(page: Page, id: string) {
  return body<SalesRecord>(
    await page.request.get(`${fixture().api}/records/order/${id}`),
  );
}

async function seedOrder(page: Page, initialStock = 6, quantity = 3) {
  const { api, project, customerId } = fixture();
  const { id: stockId } = await body<{ id: string }>(
    await mutate(page, `${project}/inventory/items`, {
      sku: randomUUID(),
      variant: "Synthetic dispatch stock",
      unit: "piece",
      location: "AP08 prepared delivery",
    }),
  );
  async function stockIn(quantity: number) {
    await body(
      await mutate(page, `${project}/inventory/items/${stockId}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: quantity,
        reason: "Synthetic preparation stock",
      }),
    );
  }
  if (initialStock > 0) await stockIn(initialStock);
  const position = {
    id: randomUUID(),
    description: "Synthetic prepared delivery line",
    itemId: stockId,
    unit: "piece",
    quantity,
    unitNet: "30.00",
    taxBasisPoints: 1900,
  };
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      processProfileKind: "b2b",
      address: {
        street: "14 Synthetic Dispatch Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [position],
    }),
  );
  const path = `${api}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview?destinationKind=delivery`),
  );
  const released = await body<{ lines: [{ id: string }] }>(
    await mutate(page, `${path}/release`, {
      expectedVersion: draft.version,
      destinationKind: "delivery",
      approvalHash,
      confirmed: true,
    }),
  );
  return { id: draft.id, path, stockId, stockIn, lineId: released.lines[0].id };
}

async function inventory(page: Page, id: string) {
  const { project } = fixture();
  const { items } = await body<{
    items: Array<{ id: string; onHand: number; reserved: number }>;
  }>(await page.request.get(`${project}/inventory/items`));
  return items.find((item) => item.id === id);
}

async function waitForPrep(
  page: Page,
  id: string,
  state: NonNullable<SalesRecord["deliveryFollowup"]>["status"],
) {
  await expect
    .poll(async () => (await orderRecord(page, id)).deliveryFollowup?.status, {
      timeout: 55_000,
      intervals: [250, 500, 1000],
    })
    .toBe(state);
  return (await orderRecord(page, id)).deliveryFollowup!;
}

async function openOrder(page: Page, id: string) {
  await page.goto(`${fixture().sales}/record?kind=order&id=${id}`);
  const order = page.getByTestId("sales-order-detail");
  await expect(order.getByRole("heading", { level: 2 }).first()).toBeVisible();
  return order;
}

async function selectProcess(page: Page, title = processTitle) {
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    await rail
      .getByRole("combobox", { name: "Layout sections" })
      .selectOption({ label: title });
  } else {
    await rail.getByRole("button", { name: title, exact: true }).click();
  }
}

async function openQuick(page: Page, reference: string) {
  await page.goto(`${fixture().sales}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(reference);
  await search.press("Enter");
  await page.getByRole("button", { name: reference, exact: true }).click();
  return page.getByTestId("sales-order-quick");
}

test("prepares a durable draft with the real worker and books only after a fresh native preview and confirmation", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await signIn(page);
  const order = await seedOrder(page);
  const followup = await waitForPrep(page, order.id, "prepared");
  const { draft } = followup;
  if (!draft) throw new Error("Missing prepared delivery input");
  expect(draft.lines).toEqual([{ lineId: order.lineId, quantity: 3 }]);
  expect(draft.destination).toEqual({ kind: "delivery", country: "DE" });
  expect(await inventory(page, order.stockId)).toMatchObject({
    onHand: 6,
    reserved: 0,
  });
  expect(await body(await page.request.get(order.path))).toMatchObject({
    deliveries: [],
  });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const detail = await openOrder(page, order.id);
    await selectProcess(page);
    await expect(detail.getByTestId(status)).toContainText(prepared);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (mode === "studio" && width === 390)
      await detail.getByTestId(status).screenshot({
        path: testInfo.outputPath("delivery-followup-mobile.png"),
      });
  }
  const detail = page.getByTestId("sales-order-detail");
  await revealDocumentActions(detail);
  await expect(
    detail.getByRole("button", { name: "Prepare delivery", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: openDraft, exact: true }).click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  await expect(assistant.getByLabel("Delivery date")).toHaveValue(
    draft.deliveredOn,
  );
  await expect(
    assistant.getByLabel("Destination country (ISO code)"),
  ).toHaveValue("DE");
  await expect(assistant.getByLabel("Fulfilment method")).toHaveValue(
    "delivery",
  );
  await expect(
    assistant.getByRole("textbox", { name: "Deliver now", exact: true }),
  ).toHaveValue("3");
  const book = assistant.getByRole("button", {
    name: "Book delivery",
    exact: true,
  });
  await expect(book).toHaveCount(0);
  const flow = `${order.path}/delivery-assistant`;
  const pendingPreview = responseFor(page, `${flow}/preview`, "POST");
  await assistant
    .getByRole("button", { name: "Preview delivery", exact: true })
    .click();
  const preview = await pendingPreview;
  expect(preview.request().postDataJSON()).toEqual(draft);
  await body(preview);
  await expect(book).toBeVisible();
  expect(await inventory(page, order.stockId)).toMatchObject({
    onHand: 6,
    reserved: 0,
  });
  expect((await orderRecord(page, order.id)).deliveryFollowup).toEqual(
    followup,
  );
  const booking = responseFor(page, `${flow}/book`, "POST");
  await book.click();
  const receipt = await body<SalesDeliveryBooking>(await booking);
  expect(receipt.lines).toEqual(draft.lines);
  await expect(
    assistant.getByText("Delivery booked", { exact: true }),
  ).toBeVisible();
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 3 });
  await openOrder(page, order.id);
  await selectProcess(page);
  await expect(detail.getByTestId(status)).toContainText(
    "Delivery draft no longer current",
  );
  await expect(
    detail.getByRole("button", {
      name: openDraft,
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  expect(
    (
      await page.request.get(
        `/api/projects/${fixture().siblingProjectId}/finance/sales/records/order/${order.id}`,
      )
    ).status(),
  ).toBe(404);
});

test("books five units as two and three, recovering a lost receipt without a second stock issue", async ({
  page,
}, testInfo) => {
  await signIn(page);
  const order = await seedOrder(page, 5, 5);
  const detail = await openOrder(page, order.id);
  const flow = `${order.path}/delivery-assistant`;
  const assistant = page.getByTestId("sales-delivery-assistant");
  const before = process.env.E2E_AP08_UX23_PHASE === "before";
  const prepare = "Prepare delivery";
  async function openAssistant() {
    await revealDocumentActions(detail, prepare);
    await detail.getByRole("button", { name: prepare, exact: true }).click();
  }
  async function preview() {
    const reply = responseFor(page, `${flow}/preview`, "POST");
    await assistant.getByRole("button", { name: "Preview delivery", exact: true }).click();
    const response = await body<{ orderRevision: number; lines: Array<{ remaining: number }> }>(await reply);
    await expect(assistant.getByTestId("sales-delivery-preview")).toBeVisible();
    if (!before) {
      const current = await orderRecord(page, order.id);
      expect(response.orderRevision).toBe(current.release?.revision);
      await expect(assistant.getByTestId("sales-delivery-preview")).toContainText(
        `Order revision ${response.orderRevision}`,
      );
    }
    return response.lines[0]!.remaining;
  }

  await openAssistant();
  await assistant.getByLabel("Choose quantities and delivery details").check();
  await assistant.getByRole("textbox", { name: "Deliver now", exact: true }).fill("2");
  await assistant.screenshot({
    path: testInfo.outputPath("delivery-selection-two-of-five.png"),
  });
  expect(await preview()).toBe(3);
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 5, reserved: 0 });
  const review = assistant.getByTestId("sales-delivery-preview");
  await review.getByText("Review stock and delivery positions", { exact: true }).click();
  if (!before) {
    await expect(review).toContainText("Stock issue on booking");
    await expect(review).toContainText("Stock locations");
  }
  await assistant.screenshot({ path: testInfo.outputPath("delivery-preview-two-of-five.png") });
  if (before) return;

  let receipt: SalesDeliveryBooking | undefined;
  let input: unknown;
  await page.route(`**${flow}/book`, async (route) => {
    input = route.request().postDataJSON();
    receipt = await body<SalesDeliveryBooking>(await route.fetch());
    await route.abort("connectionreset");
  }, { times: 1 });
  await assistant.getByRole("button", { name: "Book delivery", exact: true }).click();
  const retry = assistant.getByRole("button", { name: "Retry same booking", exact: true });
  await expect(retry).toBeVisible();
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 3, reserved: 0 });
  const reply = responseFor(page, `${flow}/book`, "POST");
  await retry.click();
  const replay = await reply;
  expect(replay.request().postDataJSON()).toEqual(input);
  const first = await body<SalesDeliveryBooking>(replay);
  expect(first).toEqual(receipt);
  const results = assistant.getByTestId("sales-booked-delivery-quantities");
  await expect(results).toContainText("2 piece");
  await expect(results).toContainText("3 piece");
  await assistant.screenshot({
    path: testInfo.outputPath("delivery-receipt-two-booked-three-outstanding.png"),
  });
  await expect(assistant.getByRole("link", { name: "Open delivery note", exact: true })).toHaveAttribute("href", new RegExp(first.id));
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 3, reserved: 0 });
  await assistant.getByRole("link", { name: "Open delivery note", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`kind=delivery&id=${first.id}`));
  await openOrder(page, order.id);

  await openAssistant();
  expect(await preview()).toBe(0);
  const lastReply = responseFor(page, `${flow}/book`, "POST");
  await assistant.getByRole("button", { name: "Book delivery", exact: true }).click();
  const second = await body<SalesDeliveryBooking>(await lastReply);
  expect(second.id).not.toBe(first.id);
  expect(second.lines).toEqual([{ lineId: order.lineId, quantity: 3 }]);
  await expect(results).toContainText("0 piece");
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 0, reserved: 0 });
  const persisted = await orderRecord(page, order.id);
  expect(persisted.relatedDocuments?.filter(({ kind }) => kind === "delivery")).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: first.id }), expect.objectContaining({ id: second.id })]),
  );
});

test("lets only the initiating actor retry a failed preparation with current module rights", async ({
  browser,
  page,
}) => {
  test.setTimeout(180_000);
  await signIn(page);
  const { editor, project } = fixture();
  const order = await seedOrder(page, 0);
  const failed = await waitForPrep(page, order.id, "retryable");
  expect(failed).toMatchObject({
    attempt: 1,
    errorCode: "DELIVERY_STOCK_UNAVAILABLE",
    canRetry: true,
  });
  const retryName = "Retry delivery preparation";
  const retryPath = `${order.path}/delivery-followup/retry`;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    const memberOrder = await openOrder(member, order.id);
    await selectProcess(member);
    await expect(memberOrder.getByTestId(status)).toContainText(
      "Preparation failed",
    );
    await expect(
      memberOrder.getByRole("button", {
        name: retryName,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    expect(
      (await mutate(member, retryPath, { expectedAttempt: 1 })).status(),
    ).toBe(403);
  } finally {
    await context.close();
  }
  const detail = await openOrder(page, order.id);
  await selectProcess(page);
  await expect(detail.getByTestId(status)).toContainText(
    "No stock is currently available",
  );
  await revealDocumentActions(detail, "Prepare delivery");
  await detail.getByRole("button", { name: "Prepare delivery", exact: true }).click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  await expect(assistant).toContainText("No quantity can be delivered");
  await expect(assistant.getByRole("button", { name: "Preview delivery", exact: true })).toBeDisabled();
  await expect(assistant.getByRole("button", { name: "Book delivery", exact: true })).toHaveCount(0);
  expect(await inventory(page, order.stockId)).toMatchObject({ onHand: 0, reserved: 0 });
  await page.keyboard.press("Escape");
  await expect(assistant).toHaveCount(0);
  await order.stockIn(3);
  const response = responseFor(page, retryPath, "POST");
  await revealDocumentActions(detail, retryName);
  await detail.getByRole("button", { name: retryName, exact: true }).click();
  const retried = await response;
  expect(retried.request().postDataJSON()).toEqual({ expectedAttempt: 1 });
  expect(await body(retried)).toMatchObject({
    id: failed.id,
    eventId: failed.eventId,
    attempt: 2,
  });
  const result = await waitForPrep(page, order.id, "prepared");
  expect(result).toMatchObject({
    id: failed.id,
    eventId: failed.eventId,
    attempt: 2,
  });
  expect(await inventory(page, order.stockId)).toMatchObject({
    onHand: 3,
    reserved: 0,
  });
  await body(
    await mutate(
      page,
      `${project}/modules/inventory`,
      { enabled: false },
      "PUT",
    ),
  );
  try {
    const disabled = await openOrder(page, order.id);
    await expect(
      disabled.getByRole("button", {
        name: openDraft,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    await expect(
      disabled.getByRole("button", {
        name: retryName,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    expect(
      (await orderRecord(page, order.id)).deliveryFollowup?.draft,
    ).toBeUndefined();
  } finally {
    await body(
      await mutate(
        page,
        `${project}/modules/inventory`,
        { enabled: true },
        "PUT",
      ),
    );
  }
  const restored = await openOrder(page, order.id);
  await revealDocumentActions(restored, openDraft);
  await expect(
    restored.getByRole("button", { name: openDraft, exact: true }),
  ).toBeVisible();
});

test("shows the same native preparation in older publications, a profile and restored standard views", async ({
  page,
}) => {
  test.skip(mode !== "studio", "publication requires the Studio designer");
  test.setTimeout(160_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { project } = fixture();
  const order = await seedOrder(page);
  const followup = await waitForPrep(page, order.id, "prepared");
  const { reference } = await orderRecord(page, order.id);
  const views = ["sales.order.quick", "sales.order.detail"];
  const paths = views.map((view) => `${project}/studio/views/${view}`);
  const label = "Profile delivery preparation";
  type Node = StudioLayout["nodes"][number];
  function editNodes(nodes: Node[], legacy: boolean): Node[] {
    return nodes.flatMap<Node>((node) => {
      if (legacy && node.id === "processStatus") return [];
      if (!("children" in node)) return [node];
      return [
        {
          ...node,
          children: editNodes(node.children, legacy),
          ...(!legacy && node.id === "processStatus" && { title: label }),
        },
      ];
    });
  }
  const standards = await Promise.all(
    paths.map(async (path) =>
      body<{ layout: StudioLayout }>(await page.request.get(`${path}/active`)),
    ),
  );
  for (const [i, path] of paths.entries()) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    const standard = standards[i]!.layout;
    const saved = await body<{ revision: number }>(
      await mutate(
        page,
        `${path}/draft`,
        {
          expectedRevision: revision,
          name: "Earlier order layout",
          layout: { ...standard, nodes: editNodes(standard.nodes, true) },
        },
        "PUT",
      ),
    );
    await body(
      await mutate(page, `${path}/publish`, {
        expectedRevision: saved.revision,
      }),
    );
  }
  for (const open of [
    () => openQuick(page, reference),
    () => openOrder(page, order.id),
  ]) {
    const view = await open();
    const fallback = view.getByTestId("sales-order-process-status-fallback");
    await fallback.locator(":scope > summary").click();
    await expect(fallback.getByTestId(status)).toContainText(prepared);
    await revealDocumentActions(view, openDraft);
    await expect(
      view.getByRole("button", { name: openDraft, exact: true }),
    ).toBeVisible();
  }
  const profiles = `${project}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await mutate(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "Synthetic preparation profile",
        defaultForProject: true,
        views: views.map((viewKey, i) => ({
          viewKey,
          kind: "form",
          source: "configuration",
          configuration: {
            ...standards[i]!.layout,
            nodes: editNodes(standards[i]!.layout.nodes, false),
          },
        })),
      },
    }),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, `${profiles}/${profile.id}/publish`, {
      expectedRevision: profile.revision,
    }),
  );
  const quick = await openQuick(page, reference);
  await quick.getByRole("tab", { name: label, exact: true }).click();
  await expect(quick.getByTestId(status)).toContainText(prepared);
  const detail = await openOrder(page, order.id);
  await selectProcess(page, label);
  await expect(detail.getByTestId(status)).toContainText(prepared);
  expect(
    await body(
      await mutate(page, `${paths[0]}/validate`, {
        layout: {
          schemaVersion: 2,
          layoutType: "tabs",
          nodes: [
            {
              id: "forbidden",
              kind: "registered",
              componentId: "sales.order.delivery-followup.retry",
              span: 12,
            },
          ],
        },
      }),
    ),
  ).toMatchObject({ valid: false });
  await body(
    await mutate(page, `${profiles}/${profile.id}/archive`, {
      expectedRevision: published.revision,
    }),
  );
  for (const path of paths) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    await body(
      await mutate(page, `${path}/restore-standard`, {
        expectedRevision: revision,
      }),
    );
    expect(await body(await page.request.get(`${path}/active`))).toMatchObject({
      source: "standard",
    });
  }
  const restored = await openQuick(page, reference);
  await restored.getByRole("tab", { name: processTitle, exact: true }).click();
  await expect(restored.getByTestId(status)).toContainText(prepared);
  expect((await orderRecord(page, order.id)).deliveryFollowup).toEqual(
    followup,
  );
  expect(await inventory(page, order.stockId)).toMatchObject({
    onHand: 6,
    reserved: 0,
  });
  expect(await body(await page.request.get(order.path))).toMatchObject({
    deliveries: [],
  });
});
