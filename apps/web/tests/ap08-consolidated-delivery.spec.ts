import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ConsolidatedDeliveryBooking,
  ConsolidatedDeliveryOverview,
  ConsolidatedDeliveryPreview,
} from "../../../packages/schemas/src/sales-consolidated-delivery";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesDeliveryDetailStudioView,
  salesDeliveryQuickStudioView,
} from "../../../packages/studio/src/sales-deliveries";

import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId: other,
    positions: { customerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string };
  };
  const api = `/api/projects/${id}`;
  const sales = `${api}/finance/sales`;
  return {
    api,
    sales,
    root: `/p/${id}/sales`,
    other: `/api/projects/${other}/finance/sales`,
    consolidation: `${sales}/consolidated-deliveries`,
    customerId,
  };
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

function post(page: Page, url: string, data: object) {
  return page.request.post(url, {
    headers: { origin: new URL(page.url()).origin },
    data,
  });
}

async function seed(
  page: Page,
  {
    description,
    street,
    ordered,
  }: { description: string; street: string; ordered: number },
) {
  const { api, customerId, sales } = fixture();
  const stock = await body<{ id: string }>(
    await post(page, `${api}/inventory/items`, {
      sku: `AP14-${randomUUID().slice(0, 8).toUpperCase()}`,
      variant: description,
      unit: "piece",
      location: "AP08 assembly",
    }),
  );
  await body(
    await post(page, `${api}/inventory/items/${stock.id}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: ordered,
      reason: "Synthetic AP08.14 receipt",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await post(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street,
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description,
          itemId: stock.id,
          unit: "piece",
          quantity: ordered,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const path = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview`),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: Array<{ id: string }>;
  }>(
    await post(page, `${path}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  return { ...order, path, stockId: stock.id, description, ordered };
}

async function searchOrders(page: Page, query: string) {
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(query);
  await search.press("Enter");
}

const flow = (page: Page) => page.getByTestId("sales-consolidated-delivery");
const flowResponse = (page: Page, action: string) =>
  page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `${fixture().consolidation}/${action}` &&
      response.request().method() === "POST",
  );

async function stockOnHand(page: Page, itemId: string) {
  const { api } = fixture();
  const result = await body<{ items: Array<{ id: string; onHand: number }> }>(
    await page.request.get(`${api}/inventory/items`),
  );
  return result.items.find((row) => row.id === itemId)?.onHand;
}

test("groups incompatible addresses, books one delivery and retains its exact source positions", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const a = await seed(page, {
    description: "Synthetic packing frame",
    street: "14 Synthetic Dispatch Lane",
    ordered: 4,
  });
  const b = await seed(page, {
    description: "Synthetic packing handle",
    street: "14 Synthetic Dispatch Lane",
    ordered: 5,
  });
  const c = await seed(page, {
    description: "Synthetic different destination",
    street: "28 Synthetic Dispatch Lane",
    ordered: 5,
  });
  const { root, sales, other, consolidation } = fixture();
  await page.goto(`${root}/orders`);
  for (const order of [a, b, c]) {
    await searchOrders(page, order.externalKey);
    await page
      .getByRole("checkbox", {
        name: `Select order ${order.externalKey}`,
        exact: true,
      })
      .check();
  }

  const overviewResponse = flowResponse(page, "overview");
  await page
    .getByRole("button", { name: "Prepare combined delivery", exact: true })
    .click();
  const overview = await body<ConsolidatedDeliveryOverview>(
    await overviewResponse,
  );
  const together = overview.groups.find(
    ({ orderIds }) => orderIds.length === 2,
  );
  if (!together) throw new Error("Missing compatible order group");
  expect(together.orderIds).toEqual(expect.arrayContaining([a.id, b.id]));
  expect(
    overview.groups.find(({ orderIds }) => orderIds.includes(c.id))?.orderIds,
  ).toEqual([c.id]);
  expect(overview.groups.some(({ reasons }) => reasons.length > 0)).toBe(true);
  await expect(flow(page).getByTestId("sales-consolidation-group")).toHaveCount(
    2,
  );
  const group = flow(page).locator(
    `[data-testid="sales-consolidation-group"][data-group-id="${together.id}"]`,
  );
  await group.getByRole("radio", { name: new RegExp(a.externalKey) }).check();
  await expect(
    flow(page)
      .getByText(/Delivery address/)
      .first(),
  ).toBeVisible();

  const quantities = flow(page).getByText("Edit quantities by order", {
    exact: true,
  });
  const editors = flow(page).getByTestId("sales-consolidation-source");
  await expect(editors.first()).toBeHidden();
  await quantities.press("Enter");
  await expect(editors.first().getByRole("textbox").first()).toHaveValue(
    /^[45]$/u,
  );
  for (const [order, quantity] of [
    [a, "2"],
    [b, "3"],
  ] as const) {
    await flow(page)
      .locator(
        `[data-testid="sales-consolidation-source"][data-order-id="${order.id}"]`,
      )
      .getByRole("textbox", {
        name: `Deliver now · ${order.description}`,
        exact: true,
      })
      .fill(quantity);
  }
  const previewResponse = flowResponse(page, "preview");
  await flow(page)
    .getByRole("button", { name: "Preview combined delivery", exact: true })
    .click();
  const reviewed = await body<ConsolidatedDeliveryPreview>(
    await previewResponse,
  );
  expect(reviewed.orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        orderId: a.id,
        lines: [expect.objectContaining({ quantity: 2, remaining: 2 })],
      }),
      expect.objectContaining({
        orderId: b.id,
        lines: [expect.objectContaining({ quantity: 3, remaining: 2 })],
      }),
    ]),
  );
  const review = flow(page).getByTestId("sales-consolidation-preview");
  const reviewedOrders = review.getByTestId(
    "sales-consolidation-reviewed-order",
  );
  await expect(reviewedOrders.first()).toBeHidden();
  const details = review.getByText("Review delivery positions by order", {
    exact: true,
  });
  await details.press("Enter");
  await expect(reviewedOrders).toHaveCount(2);
  await expect(reviewedOrders.first()).toBeVisible();
  for (const order of [a, b, c])
    expect(await stockOnHand(page, order.stockId)).toBe(order.ordered);

  const bookingResponse = flowResponse(page, "book");
  await flow(page)
    .getByRole("button", { name: "Book combined delivery", exact: true })
    .click();
  const bookedResponse = await bookingResponse;
  const booked = await body<ConsolidatedDeliveryBooking>(bookedResponse);
  expect(booked.orders.map(({ orderId }) => orderId)).toEqual(
    expect.arrayContaining([a.id, b.id]),
  );
  expect(
    await body(
      await post(
        page,
        `${consolidation}/book`,
        bookedResponse.request().postDataJSON(),
      ),
    ),
  ).toEqual(booked);
  expect(await stockOnHand(page, a.stockId)).toBe(2);
  expect(await stockOnHand(page, b.stockId)).toBe(2);
  expect(await stockOnHand(page, c.stockId)).toBe(5);

  for (const order of [a, b]) {
    const source = await body<SalesRecord>(
      await page.request.get(`${sales}/records/order/${order.id}`),
    );
    expect(source.relatedDocuments).toContainEqual(
      expect.objectContaining({ kind: "delivery", id: booked.id }),
    );
  }
  const detailApi = `${sales}/records/delivery/${booked.id}`;
  const detail = await body<SalesRecord>(await page.request.get(detailApi));
  expect(detail.sources?.map(({ id }) => id)).toEqual(
    expect.arrayContaining([a.id, b.id]),
  );
  expect(detail.lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: a.lines[0]!.id,
        quantity: 2,
        source: expect.objectContaining({ id: a.id }),
      }),
      expect.objectContaining({
        id: b.lines[0]!.id,
        quantity: 3,
        source: expect.objectContaining({ id: b.id }),
      }),
    ]),
  );
  expect(
    (await page.request.get(`${other}/records/delivery/${booked.id}`)).status(),
  ).toBe(404);

  await flow(page)
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  const full = page.getByTestId("sales-delivery-detail");
  await expect(full).toBeVisible();
  for (const order of [a, b])
    await expect(
      full.getByRole("link", { name: new RegExp(order.externalKey) }).first(),
    ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 960 });
    await expect(full).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
    if (mode === "studio" && (width === 390 || width === 2560))
      await page.screenshot({
        path: testInfo.outputPath(`consolidated-delivery-${width}.png`),
        animations: "disabled",
      });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await full
    .getByRole("link", { name: "Back to delivery notes", exact: true })
    .click();
  async function openQuick() {
    await page.goto(`${root}/deliveries`);
    const search = page.getByRole("searchbox", {
      name: "Search delivery notes",
      exact: true,
    });
    await search.fill(b.externalKey);
    await search.press("Enter");
    await page
      .getByTestId("sales-deliveries-table")
      .getByRole("button", { name: booked.reference, exact: true })
      .click();
    const quick = page.getByTestId("sales-delivery-quick");
    await expect(quick).toBeVisible();
    return quick;
  }
  async function expectSourceLinks(container: ReturnType<Page["getByTestId"]>) {
    for (const order of [a, b])
      await expect(
        container
          .getByRole("link", { name: new RegExp(order.externalKey) })
          .first(),
      ).toBeVisible();
  }
  async function expectSourcePositions(
    container: ReturnType<Page["getByTestId"]>,
  ) {
    for (const [order, quantity] of [
      [a, 2],
      [b, 3],
    ] as const) {
      const row = container.locator(
        `[data-testid="sales-delivery-position"][data-order-id="${order.id}"]`,
      );
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(order.externalKey);
      await expect(row.getByRole("cell").last()).toHaveText(
        `${quantity} piece`,
      );
    }
  }
  const quickDefault = await openQuick();
  await expectSourceLinks(quickDefault);
  await expectSourcePositions(quickDefault);

  if (mode === "studio") {
    const { api } = fixture();
    const publications: Array<{ path: string; revision: number }> = [];
    const profileViews: StudioProfileView[] = [];
    let profile: { path: string; revision: number } | undefined;
    try {
      for (const [view, title] of [
        [salesDeliveryQuickStudioView, "Booked source positions"],
        [salesDeliveryDetailStudioView, "Document source positions"],
      ] as const) {
        const configuration = structuredClone(view.standardLayout);
        const positions = [...walkStudioNodes(configuration.nodes)].find(
          ({ node }) =>
            (node.kind === "tab" || node.kind === "navItem") &&
            node.id === "positions",
        )?.node;
        if (
          !positions ||
          (positions.kind !== "tab" && positions.kind !== "navItem")
        )
          throw new Error("Missing registered source positions section");
        positions.title = title;
        const path = `${api}/studio/views/${view.key}`;
        const initial = await body<{ revision: number }>(
          await page.request.get(path),
        );
        const draft = await body<{ revision: number }>(
          await page.request.put(`${path}/draft`, {
            headers: { origin: new URL(page.url()).origin },
            data: { expectedRevision: initial.revision, layout: configuration },
          }),
        );
        const published = await body<{ revision: number }>(
          await post(page, `${path}/publish`, {
            expectedRevision: draft.revision,
          }),
        );
        publications.push({ path, revision: published.revision });
        positions.title = `Profile ${title}`;
        profileViews.push({
          viewKey: view.key,
          kind: "form",
          source: "configuration",
          configuration,
        });
      }
      async function checkLayout(prefix = "") {
        const quick = await openQuick();
        await quick
          .getByRole("tab", {
            name: `${prefix}Booked source positions`,
            exact: true,
          })
          .click();
        await expectSourceLinks(quick.getByTestId("sales-delivery-sources"));
        await expectSourcePositions(quick);
        await quick
          .getByRole("link", { name: "Open delivery note", exact: true })
          .click();
        await page
          .getByRole("button", {
            name: `${prefix}Document source positions`,
            exact: true,
          })
          .click();
        await expectSourceLinks(full.getByTestId("sales-delivery-sources"));
        await expectSourcePositions(full);
      }
      await checkLayout();
      const profiles = `${api}/studio/profiles`;
      const draft = await body<{ id: string; revision: number }>(
        await post(page, profiles, {
          document: {
            schemaVersion: 1,
            name: "Synthetic consolidated deliveries",
            defaultForProject: true,
            views: profileViews,
          },
        }),
      );
      const path = `${profiles}/${draft.id}`;
      const published = await body<{ revision: number }>(
        await post(page, `${path}/publish`, {
          expectedRevision: draft.revision,
        }),
      );
      profile = { path, revision: published.revision };
      await checkLayout("Profile ");
    } finally {
      if (profile)
        await body(
          await post(page, `${profile.path}/archive`, {
            expectedRevision: profile.revision,
          }),
        );
      for (const view of publications)
        await body(
          await post(page, `${view.path}/restore-standard`, {
            expectedRevision: view.revision,
          }),
        );
    }
    const restored = await openQuick();
    await expect(
      restored.getByRole("tab", { name: "Line items", exact: true }),
    ).toBeVisible();
    await expectSourceLinks(restored.getByTestId("sales-delivery-sources"));
    await expectSourcePositions(restored);
  }
});
