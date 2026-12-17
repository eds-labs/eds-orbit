import { randomUUID } from "node:crypto";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import type {
  SalesBacklogAllocation,
  SalesBacklogAllocationReceipt,
  SalesBacklogList,
} from "../../../packages/schemas/src/sales-backlog";
import type { SalesOrderReservations } from "../../../packages/schemas/src/sales-order-reservation";
import { salesBacklogTable } from "../../../packages/studio/src/sales-backlog";
import type { StudioTableLayout } from "../../../packages/studio/src/table";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId,
    positions: { customerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string };
  };
  const api = `/api/projects/${id}`;
  return {
    api,
    root: `/p/${id}/sales`,
    other: `/api/projects/${projectId}`,
    customerId,
  };
}

function requestHeaders(page: Page) {
  return { origin: new URL(page.url()).origin };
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
  return page.request.post(url, { headers: requestHeaders(page), data });
}

async function seedDemand(page: Page) {
  const { api, customerId } = fixture();
  const sales = `${api}/finance/sales`;
  const variant = `Allocation test ${randomUUID().slice(0, 8)}`;
  const stock = await body<{ id: string }>(
    await post(page, `${api}/inventory/items`, {
      sku: `AP15-${randomUUID().slice(0, 8).toUpperCase()}`,
      variant,
      unit: "piece",
      location: "AP08 assembly",
    }),
  );
  const promisedDeliveryOn = new Date(Date.now() + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  async function createOrder(promised?: string) {
    const draft = await body<{ id: string; version: number }>(
      await post(page, `${sales}/order-drafts`, {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        ...(promised && { promisedDeliveryOn: promised }),
        address: {
          street: "15 Synthetic Allocation Lane",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: variant,
            itemId: stock.id,
            unit: "piece",
            quantity: 4,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      }),
    );
    const path = `${sales}/orders/${draft.id}`;
    const review = await body<{
      approvalHash: string;
      promisedDeliveryOn?: string;
    }>(await page.request.get(`${path}/release-preview`));
    expect(review.promisedDeliveryOn).toBe(promised);
    const order = await body<{
      id: string;
      externalKey: string;
      lines: [{ id: string }];
    }>(
      await post(page, `${path}/release`, {
        expectedVersion: draft.version,
        approvalHash: review.approvalHash,
        confirmed: true,
      }),
    );
    return { ...order, path };
  }
  const first = await createOrder(promisedDeliveryOn);
  const second = await createOrder();
  const intake = async () => {
    await body(
      await post(page, `${api}/inventory/items/${stock.id}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 5,
        reason: "Synthetic arrival for allocation",
      }),
    );
  };
  return { first, second, sales, variant, stock, intake, promisedDeliveryOn };
}

function responseFor(
  page: Page,
  pathname: string,
  method: "POST" | "GET" = "POST",
) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === pathname &&
      response.request().method() === method,
  );
}

test("shares backlog demand between groups and allocates only stock actually received", async ({
  page,
}, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, root, other } = fixture();
  const { first, second, sales, variant, intake, promisedDeliveryOn } =
    await seedDemand(page);
  const backlog = `${sales}/backlog`;
  async function readBacklog(groupBy: "article" | "order") {
    return await body<SalesBacklogList>(
      await page.request.get(backlog, { params: { q: variant, groupBy } }),
    );
  }
  const before = await readBacklog("order");
  expect(before.items.map(({ need, available }) => [need, available])).toEqual([
    [4, 0],
    [4, 0],
  ]);
  expect(
    before.items.find(({ orderId }) => orderId === first.id),
  ).toMatchObject({ promisedOn: promisedDeliveryOn });
  expect(
    before.items.find(({ orderId }) => orderId === second.id),
  ).toMatchObject({ promisedOn: null });

  await page.goto(`${root}/backlog`);
  const table = page.getByTestId("sales-backlog-table");
  await page.getByRole("searchbox", { name: "Search backlog" }).fill(variant);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const source = table.getByRole("link", {
    name: `Open order ${first.externalKey}`,
  });
  await expect(source).toBeVisible();
  await source.click();
  await page
    .getByRole("link", { name: "Back to backlog", exact: true })
    .click();
  await expect(source).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search backlog" }),
  ).toHaveValue(variant);

  const line = second.lines[0].id;
  const backlogItem = before.items.find(({ lineId }) => lineId === line);
  if (!backlogItem) throw new Error("Missing the second order's backlog item");
  const procurement = table.getByRole("link", {
    name: `Review purchasing for ${second.externalKey} · ${backlogItem.article}`,
    exact: true,
  });
  await expect(procurement).toHaveAttribute(
    "href",
    `${root}/record?kind=order&id=${second.id}&procurementLine=${line}&resumeBacklog=1`,
  );
  const scrollport = table.locator(".table-wrap");
  const tableViewport = await scrollport.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const columns = [...element.querySelectorAll("th[scope=col]")].map(
      (header) => {
        const rect = header.getBoundingClientRect();
        return {
          label: header.textContent?.trim(),
          width: Math.round(rect.width),
          visible:
            rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1,
        };
      },
    );
    return {
      width: element.clientWidth,
      contentWidth: element.scrollWidth,
      scrollLeft: element.scrollLeft,
      columns,
    };
  });
  const metricPath = testInfo.outputPath(
    "backlog-standard-table-viewport.json",
  );
  writeFileSync(metricPath, JSON.stringify(tableViewport, null, 2) + "\n");
  await testInfo.attach("backlog-standard-table-viewport", {
    path: metricPath,
    contentType: "application/json",
  });
  expect(tableViewport.scrollLeft).toBe(0);
  expect(
    tableViewport.columns
      .filter(({ visible }) => visible)
      .map(({ label }) => label),
  ).toEqual(
    expect.arrayContaining([
      "Order",
      "Item / position",
      "Unallocated",
      "Available",
      "Next action",
    ]),
  );
  await expect(procurement).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("backlog-unallocated-demand.png"),
    animations: "disabled",
  });
  await procurement.press("Enter");
  await expect(page.getByTestId("sales-order-procurement")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("procurementLine")).toBe(line);
  if (process.env.E2E_AP08_PROCUREMENT === "1") {
    await expect(
      page.locator(`[data-procurement-line="${line}"]`),
    ).toHaveAttribute("aria-current", "true");
  } else {
    await expect(page.getByTestId("sales-order-procurement")).toContainText(
      "Purchasing is unavailable in this project.",
    );
  }
  await page
    .getByRole("link", { name: "Back to backlog", exact: true })
    .click();
  await expect(
    page.getByRole("searchbox", { name: "Search backlog" }),
  ).toHaveValue(variant);

  if (mode === "native" || mode === "unlicensed") {
    const path = `${api}/studio/tables/${salesBacklogTable.id}`;
    expect([403, 404]).toContain((await page.request.get(path)).status());
    expect((await page.request.get(`${path}/active`)).status()).toBe(
      mode === "native" ? 404 : 200,
    );
  }

  const selectedArticle = table.getByRole("button", {
    name: `${second.externalKey} · ${backlogItem.article}`,
    exact: true,
  });
  await expect(selectedArticle).toBeInViewport();
  await selectedArticle.press("Enter");
  await expect(selectedArticle).toHaveAttribute("aria-current", "true");
  const quick = page.getByRole("region", { name: "Backlog position" });
  await expect(quick).toContainText("Insufficient stock");
  const quickProcurement = quick.getByRole("link", {
    name: "Review purchasing",
    exact: true,
  });
  await quickProcurement.scrollIntoViewIfNeeded();
  await expect(quickProcurement).toBeInViewport();
  await expect(quickProcurement).toHaveAttribute(
    "href",
    `${root}/record?kind=order&id=${second.id}&procurementLine=${line}&resumeBacklog=1`,
  );
  await page.screenshot({
    path: testInfo.outputPath("backlog-quick-procurement.png"),
    animations: "disabled",
  });

  await intake();
  const refreshed = responseFor(page, backlog, "GET");
  await page
    .getByRole("button", { name: "Refresh backlog", exact: true })
    .click();
  expect((await body<SalesBacklogList>(await refreshed)).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ orderId: first.id, available: 4 }),
    ]),
  );
  await page
    .getByRole("combobox", { name: "Group backlog by", exact: true })
    .selectOption("article");
  const grouped = await readBacklog("article");
  expect(new Set(grouped.items.map(({ groupKey }) => groupKey)).size).toBe(1);

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const order of [first, second])
    await table
      .getByRole("checkbox", {
        name: new RegExp(`Select for allocation ${order.externalKey}`),
      })
      .check();

  const proposed = responseFor(page, `${backlog}/allocation/preview`);
  await page
    .getByRole("button", { name: "Preview allocation", exact: true })
    .click();
  const plan = await body<SalesBacklogAllocation>(await proposed);
  expect(
    plan.items.map(({ orderId, allocate }) => [orderId, allocate]),
  ).toEqual([
    [first.id, 4],
    [second.id, 1],
  ]);

  const modal = page.getByRole("dialog", { name: "Inventory allocation" });
  await expect(modal).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("backlog-allocation-preview.png"),
  });
  expect(
    (await readBacklog("order")).items.every(({ reserved }) => reserved === 0),
  ).toBe(true);
  const firstReservation = await body<SalesOrderReservations>(
    await page.request.get(`${first.path}/reservations`),
  );
  const { lineId, version } = firstReservation.lines[0]!;
  await body(
    await post(page, `${first.path}/reservations`, {
      externalKey: randomUUID(),
      lineId,
      version,
      quantity: 1,
    }),
  );
  const stale = responseFor(page, `${backlog}/allocation/book`);
  await modal
    .getByRole("button", { name: "Confirm allocation", exact: true })
    .click();
  expect((await stale).status()).toBe(409);
  await expect(modal).toBeVisible();
  await expect(
    modal.getByText("Stock or demand changed. Review the allocation again.", {
      exact: true,
    }),
  ).toBeVisible();
  const unchanged = (await readBacklog("order")).items;
  expect(unchanged).toHaveLength(2);
  expect(unchanged).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ orderId: first.id, reserved: 1, need: 3 }),
      expect.objectContaining({ orderId: second.id, reserved: 0, need: 4 }),
    ]),
  );
  await page.screenshot({
    path: testInfo.outputPath("backlog-stale-allocation.png"),
    animations: "disabled",
  });
  const reconsidered = responseFor(page, `${backlog}/allocation/preview`);
  await modal
    .getByRole("button", { name: "Recalculate allocation", exact: true })
    .click();
  const updated = await body<SalesBacklogAllocation>(await reconsidered);
  expect(updated.items.map(({ allocate }) => allocate)).toEqual([3, 1]);

  const booking = responseFor(page, `${backlog}/allocation/book`);
  await modal
    .getByRole("button", { name: "Confirm allocation", exact: true })
    .click();
  const receipt = await body<SalesBacklogAllocationReceipt>(await booking);
  expect(receipt.items.map(({ orderId, target }) => [orderId, target])).toEqual(
    [
      [first.id, 4],
      [second.id, 1],
    ],
  );
  for (const group of ["order", "article"] as const) {
    const remaining = await readBacklog(group);
    expect(remaining.items).toMatchObject([
      { orderId: second.id, open: 4, reserved: 1, need: 3 },
    ]);
  }
  const reservedFirst = await body<SalesOrderReservations>(
    await page.request.get(`${first.path}/reservations`),
  );
  expect(reservedFirst.lines).toMatchObject([{ open: 4, bound: 4 }]);
  const reservedSecond = await body<SalesOrderReservations>(
    await page.request.get(`${second.path}/reservations`),
  );
  expect(reservedSecond.lines).toMatchObject([{ open: 4, bound: 1 }]);
  await expect(
    modal.getByText("Stock allocated.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("backlog-booked-allocation.png"),
    animations: "disabled",
  });
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(modal).toBeHidden();
  await expect(
    table
      .getByRole("row")
      .filter({ hasText: second.externalKey })
      .filter({
        has: page.getByRole("cell", { name: "3 piece", exact: true }),
      }),
  ).toBeVisible();
  const foreign = await body<SalesBacklogList>(
    await page.request.get(`${other}/finance/sales/backlog`, {
      params: { q: variant },
    }),
  );
  expect(foreign.items).toEqual([]);
});

test("renders the backlog through a published layout and its project profile", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, root } = fixture();
  await seedDemand(page);
  await page.goto(
    `${root.replace(/\/sales$/u, "")}/studio/tables/${salesBacklogTable.id}`,
  );
  const designerPreview = page.getByRole("region", { name: "Table preview" });
  await expect(designerPreview).toContainText("AU-2026-1042");
  await expect(
    designerPreview.getByRole("button", { name: "Confirm allocation" }),
  ).toHaveCount(0);
  const tablePath = `${api}/studio/tables/${salesBacklogTable.id}`;
  const detail = await body<{
    revision: number;
    standardLayout: StudioTableLayout;
  }>(await page.request.get(tablePath));
  const layout = structuredClone(detail.standardLayout);
  const date = layout.columns.find(({ id }) => id === "promisedOn");
  if (!date) throw new Error("Missing registered promised date column");
  date.visible = false;
  const action = layout.columns.find(({ id }) => id === "action");
  if (!action) throw new Error("Missing registered next action column");
  layout.columns = [
    ...layout.columns.filter(({ id }) => id !== "action"),
    action,
  ];
  const draft = await body<{ revision: number }>(
    await page.request.put(`${tablePath}/draft`, {
      headers: requestHeaders(page),
      data: {
        expectedRevision: detail.revision,
        layout,
        name: "Synthetic backlog layout",
      },
    }),
  );
  const publication = await body<{ revision: number }>(
    await post(page, `${tablePath}/publish`, {
      expectedRevision: draft.revision,
    }),
  );
  let profile: { path: string; revision: number } | undefined;
  const open = async () => {
    await page.goto(`${root}/backlog`);
    const table = page.getByTestId("sales-backlog-table");
    await expect(
      table.getByRole("columnheader", { name: "Order", exact: true }),
    ).toBeVisible();
    return table;
  };
  try {
    let table = await open();
    await expect(
      table.getByRole("columnheader", { name: "Promised on", exact: true }),
    ).toHaveCount(0);
    await expect(table.getByRole("columnheader").last()).toHaveText(
      "Next action",
    );
    const profiles = `${api}/studio/profiles`;
    const created = await body<{ id: string; revision: number }>(
      await post(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "AP08.15 Synthetic Backlog",
          defaultForProject: true,
          views: [
            {
              viewKey: salesBacklogTable.viewKey,
              kind: "table",
              source: "configuration",
              configuration: detail.standardLayout,
            },
          ],
        },
      }),
    );
    const published = await body<{ revision: number }>(
      await post(page, `${profiles}/${created.id}/publish`, {
        expectedRevision: created.revision,
      }),
    );
    profile = {
      path: `${profiles}/${created.id}`,
      revision: published.revision,
    };
    table = await open();
    await expect(
      table.getByRole("columnheader", { name: "Promised on", exact: true }),
    ).toBeVisible();
  } finally {
    if (profile)
      await body(
        await post(page, `${profile.path}/archive`, {
          expectedRevision: profile.revision,
        }),
      );
    await body(
      await post(page, `${tablePath}/restore-standard`, {
        expectedRevision: publication.revision,
      }),
    );
  }
  const restored = await open();
  await expect(
    restored.getByRole("columnheader", { name: "Promised on", exact: true }),
  ).toBeVisible();
  await expect(restored.getByRole("columnheader").nth(5)).toHaveText(
    "Next action",
  );
});
