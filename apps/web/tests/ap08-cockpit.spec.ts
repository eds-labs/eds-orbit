import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  salesCockpitView,
  type SalesCockpit,
  type SalesCockpitQuery,
} from "../../../packages/schemas/src/sales-cockpit";
import type { SalesOrderReservations } from "../../../packages/schemas/src/sales-order-reservation";
import { salesCockpitTable } from "../../../packages/studio/src/sales-cockpit";
import type { StudioTableLayout } from "../../../packages/studio/src/table";
import {
  body,
  createDeliveries,
  createPaidIssuedInvoice,
  fixture,
  mutate,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || !existsSync(SEED),
  "needs the isolated Sales cockpit fixture",
);

const cockpit = (page: Page) => page.getByTestId("sales-cockpit");
const table = (page: Page) =>
  cockpit(page).getByRole("table", { name: "Sales tasks", exact: true });
const deliveryMetric = (page: Page) =>
  cockpit(page).getByTestId("sales-cockpit-count-delivery_available");

function daysAhead(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function projectApi() {
  return fixture().api.replace(/\/finance\/sales$/u, "");
}

async function tasks(page: Page, query: Partial<SalesCockpitQuery> = {}) {
  const params = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)]),
  );
  const result = await page.request.get(fixture().api + "/cockpit", { params });
  expect(result.headers()["cache-control"]).toContain("no-store");
  return salesCockpitView.parse(await body<SalesCockpit>(result));
}

async function filterSearch(page: Page, q: string) {
  const search = cockpit(page).getByRole("searchbox", {
    name: "Search tasks",
    exact: true,
  });
  await search.fill(q);
  await search.press("Enter");
}

async function stockItem(page: Page, description: string) {
  return body<{ id: string }>(
    await mutate(page, projectApi() + "/inventory/items", {
      sku: randomUUID(),
      variant: description,
      unit: "piece",
      location: "AP31 synthetic stock",
    }),
  );
}

async function stockDemand(page: Page) {
  const { api, customerId } = fixture();
  const suffix = randomUUID().slice(0, 8);
  const descriptions = ["First demand", "Second demand"].map(
    (label) => `${label} ${suffix}`,
  );
  const [first, second] = await Promise.all(
    descriptions.map((description) => stockItem(page, description)),
  );
  const promisedDeliveryOn = daysAhead(3);
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      promisedDeliveryOn,
      address: {
        street: "31 Synthetic Cockpit Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [first!, second!].map(({ id }, index) => ({
        id: randomUUID(),
        itemId: id,
        description: descriptions[index],
        unit: "piece",
        quantity: index === 0 ? 2 : 3,
        unitNet: "30.00",
        taxBasisPoints: 1900,
      })),
    }),
  );
  const path = `${api}/orders/${draft.id}`;
  const release = async () => {
    const { approvalHash } = await body<{ approvalHash: string }>(
      await page.request.get(path + "/release-preview"),
    );
    return body<{
      id: string;
      externalKey: string;
      lines: [{ id: string }, { id: string }];
    }>(
      await mutate(page, path + "/release", {
        expectedVersion: draft.version,
        approvalHash,
        confirmed: true,
      }),
    );
  };
  const intake = async () => {
    await body(
      await mutate(
        page,
        `${projectApi()}/inventory/items/${first!.id}/movements`,
        {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 2,
          reason: "Synthetic arrival for the first cockpit task",
        },
      ),
    );
  };
  return { draft, path, release, intake, promisedDeliveryOn, descriptions };
}

test("turns actual stock receipt into an exact native allocation and removes only the booked need", async ({
  page,
}, info) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const source = await stockDemand(page);
  const beforeRelease = await tasks(page, {
    kind: "order_clarification",
    pageSize: 100,
  });
  expect(beforeRelease.items).toContainEqual(
    expect.objectContaining({
      cause: "draft_needs_release",
      action: expect.objectContaining({ id: source.draft.id }),
    }),
  );
  const order = await source.release();
  const q = order.externalKey;
  const before = await tasks(page, { q });
  expect(before.items.map(({ cause }) => cause)).toEqual([
    "stock_shortage",
    "stock_shortage",
  ]);
  expect(before.counts.delivery_available).toBe(0);
  expect(
    before.items.some(({ cause }) => cause === "draft_needs_release"),
  ).toBe(false);
  await page.goto(sales);
  await filterSearch(page, q);
  await expect(table(page).getByRole("row").filter({ hasText: q })).toHaveCount(
    2,
  );
  await expect(deliveryMetric(page)).toContainText("0");

  await source.intake();
  await cockpit(page)
    .getByRole("button", { name: "Refresh tasks", exact: true })
    .click();
  await expect(deliveryMetric(page)).toContainText("1");
  const after = await tasks(page, { q, sort: "due", pageSize: 1 });
  expect(after.total).toBe(2);
  expect(after.items).toHaveLength(1);
  expect(after.counts).toMatchObject({
    order_clarification: 1,
    delivery_available: 1,
  });
  const next = await tasks(page, { q, sort: "due", pageSize: 1, page: 2 });
  expect(next.items[0]?.id).not.toBe(after.items[0]?.id);
  const available = await tasks(page, {
    q,
    kind: "delivery_available",
    team: "warehouse",
  });
  expect(available.total).toBe(1);
  const allocation = available.items[0]!;
  expect(allocation).toMatchObject({
    dueOn: source.promisedDeliveryOn,
    reference: q,
    action: { kind: "allocate", id: order.id, lineId: order.lines[0].id },
    quantity: { value: 2, unit: "piece" },
  });
  const other = (await tasks(page, { q, kind: "order_clarification" }))
    .items[0]!;
  expect(other.id).not.toBe(allocation.id);
  expect(other.reference).toBe(q);

  for (const width of [2560, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    await expect(deliveryMetric(page)).toBeVisible();
    if (width === 390 || width === 2560)
      await page.screenshot({
        path: info.outputPath(`sales-cockpit-${width}.png`),
        animations: "disabled",
      });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await deliveryMetric(page).press("Enter");
  const action = table(page).getByRole("button", {
    name: "Preview allocation",
    exact: true,
  });
  await action.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Inventory allocation",
    exact: true,
  });
  await expect(dialog).toContainText(source.descriptions[0]!);
  await expect(dialog).not.toContainText(source.descriptions[1]!);
  const released = await body<SalesOrderReservations>(
    await page.request.get(source.path + "/reservations"),
  );
  expect(
    released.lines.find(({ lineId }) => lineId === order.lines[0].id)?.bound,
  ).toBe(0);

  const booked = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === api + "/backlog/allocation/book" &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm allocation", exact: true })
    .click();
  expect((await booked).status()).toBe(200);
  await expect(
    dialog.getByText("Stock allocated.", { exact: true }),
  ).toBeVisible();
  await expect(deliveryMetric(page)).toContainText("0");
  const remaining = await tasks(page, { q });
  expect(remaining.items.map(({ id }) => id)).toEqual([other.id]);
  const reserved = await body<SalesOrderReservations>(
    await page.request.get(source.path + "/reservations"),
  );
  expect(reserved.lines.map(({ bound }) => bound)).toEqual([2, 0]);

  const delivery = await body<{ id: string; externalKey: string }>(
    await mutate(page, source.path + "/deliver", {
      externalKey: randomUUID(),
      deliveredOn: daysAhead(0),
      lines: [{ lineId: order.lines[0].id, quantity: 2 }],
    }),
  );
  expect((await tasks(page, { q: delivery.externalKey })).items).toMatchObject([
    {
      kind: "billing_open",
      cause: "delivery_unbilled",
      action: { kind: "invoice_draft", id: delivery.id },
    },
  ]);
  await page.goto(sales);
  await filterSearch(page, delivery.externalKey);
  const invoiceDraft = table(page).getByRole("link", {
    name: "Open invoice draft",
    exact: true,
  });
  await expect(invoiceDraft).toHaveAttribute(
    "href",
    new RegExp(`delivery=${delivery.id}`, "u"),
  );
  await invoiceDraft.press("Enter");
  await expect(page.getByTestId("sales-invoice-draft")).toBeVisible();
});

test("shows only the current released offer and opens its exact native record", async ({
  page,
}) => {
  await signIn(page);
  const { api, sales, customerId } = fixture();
  const externalKey = "AP31-" + randomUUID();
  const validThrough = daysAhead(10);
  const snapshot = {
    currency: "EUR",
    businessType: "B2B",
    recipient: {
      name: "Synthetic follow-up",
      address: "31 Offer Lane, Berlin",
      country: "DE",
    },
    lines: [
      {
        id: randomUUID(),
        description: "Synthetic follow-up service",
        unit: "hour",
        quantity: 1,
        unitNet: "85.00",
        taxBasisPoints: 1900,
      },
    ],
  };
  const input = {
    customerId,
    externalKey,
    lifecycle: "draft",
    validThrough,
    snapshot,
  };
  const first = await body<{ id: string }>(
    await mutate(page, api + "/offers", { ...input, revision: 1 }),
  );
  const selected = { q: externalKey, kind: "offer_follow_up" as const };
  expect((await tasks(page, selected)).total).toBe(0);
  await body(
    await mutate(page, `${api}/offers/${first.id}/release`, {
      confirmed: true,
    }),
  );
  expect((await tasks(page, selected)).items).toMatchObject([
    { action: { id: first.id }, dueOn: validThrough },
  ]);
  const next = await body<{ id: string }>(
    await mutate(page, api + "/offers", {
      ...input,
      revision: 2,
      previousOfferId: first.id,
    }),
  );
  expect((await tasks(page, selected)).total).toBe(0);
  await body(
    await mutate(page, `${api}/offers/${next.id}/release`, { confirmed: true }),
  );
  expect((await tasks(page, selected)).items).toMatchObject([
    { action: { id: next.id } },
  ]);
  await page.goto(sales);
  await filterSearch(page, externalKey);
  const open = table(page).getByRole("link", {
    name: "Review offer",
    exact: true,
  });
  await expect(open).toHaveAttribute(
    "href",
    new RegExp(`kind=offer&id=${next.id}`, "u"),
  );
  await open.press("Enter");
  await expect(page.getByTestId("sales-offer-detail")).toBeVisible();
  await body(
    await mutate(page, `${api}/offers/${next.id}/accept`, { confirmed: true }),
  );
  expect((await tasks(page, selected)).total).toBe(0);
});

test("protects the open Finance task, counts and exact invoice link and closes it from the ledger", async ({
  page,
  browser,
}) => {
  test.skip(process.env.E2E_AP08_INVOICE_ISSUANCE !== "1");
  await signIn(page);
  const { api, sales } = fixture();
  const source = await createPaidIssuedInvoice(
    page,
    "1000000000",
    "2026-12-12",
  );
  const q = source.invoice.number;
  const { deliveries } = await createDeliveries(page, [1]);
  const pendingDelivery = deliveries[0]!;
  const financeTask = await tasks(page, { q });
  expect(financeTask.counts.billing_open).toBe(1);
  expect(financeTask.items).toMatchObject([
    {
      kind: "billing_open",
      cause: "receivable_partially_paid",
      action: { kind: "finance_invoice", id: source.invoiceId },
    },
  ]);
  await page.goto(sales);
  await filterSearch(page, q);
  const opener = table(page).getByRole("link", {
    name: "Open invoice",
    exact: true,
  });
  await expect(opener).toHaveAttribute(
    "href",
    new RegExp(`/finance/invoices\\?invoice=${source.invoiceId}$`, "u"),
  );
  await opener.click();
  await expect(page.getByTestId("finance-invoice-detail")).toBeVisible();

  const { editor, siblingProjectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    editor: { id: string; email: string; password: string };
    siblingProjectId: string;
  };
  const roles = projectApi() + `/members/${editor.id}`;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: "none" } },
        "PUT",
      ),
    );
    const seller = await context.newPage();
    await signIn(seller, editor);
    const denied = await tasks(seller, { q });
    expect(denied).toMatchObject({ items: [], total: 0 });
    expect(denied.counts).not.toHaveProperty("billing_open");
    expect(JSON.stringify(denied)).not.toContain(source.invoiceId);
    expect(JSON.stringify(denied)).not.toContain(q);
    const forged = await tasks(seller, {
      q: source.invoiceId,
      kind: "billing_open",
      team: "finance",
    });
    expect(forged).toMatchObject({ items: [], total: 0 });
    expect(forged.counts).not.toHaveProperty("billing_open");
    const foreign = `/api/projects/${siblingProjectId}/finance/sales/cockpit`;
    const foreignData = await body<SalesCockpit>(
      await seller.request.get(foreign, { params: { q } }),
    );
    expect(foreignData.items).toHaveLength(0);
    await seller.goto(sales);
    await expect(
      cockpit(seller).getByRole("searchbox", { name: "Search tasks" }),
    ).toBeVisible();
    await filterSearch(seller, pendingDelivery.externalKey);
    await expect(
      table(seller).getByRole("link", {
        name: "Open invoice draft",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      cockpit(seller).getByTestId("sales-cockpit-count-billing_open"),
    ).toContainText("1");
    await filterSearch(seller, q);
    await expect(
      cockpit(seller).getByTestId("sales-cockpit-count-billing_open"),
    ).toHaveCount(0);
    await expect(
      cockpit(seller).locator(`a[href*="${source.invoiceId}"]`),
    ).toHaveCount(0);
  } finally {
    await context.close();
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: null } },
        "PUT",
      ),
    );
  }

  const amountMicros = "190000000";
  await body(
    await mutate(page, source.finance + "/payments", {
      direction: "incoming",
      accountId: source.accountId,
      date: "2026-12-12",
      currency: "EUR",
      amountMicros,
      allocations: [{ invoiceId: source.invoiceId, amountMicros }],
    }),
  );
  const settled = await tasks(page, { q });
  expect(settled).toMatchObject({
    items: [],
    total: 0,
    counts: { billing_open: 0 },
  });
  expect(
    (
      await page.request.get(api + "/cockpit", { params: { sort: "amount" } })
    ).status(),
  ).toBe(400);
});

test("keeps its native tasks with a published layout, profile and restored Studio standard", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { sales } = fixture();
  const source = await stockDemand(page);
  const order = await source.release();
  const api = projectApi() + `/studio/tables/${salesCockpitTable.id}`;
  const designer =
    sales.replace(/\/sales$/u, "") + `/studio/tables/${salesCockpitTable.id}`;
  await page.goto(designer);
  const preview = page.getByRole("region", { name: "Table preview" });
  await expect(preview).toBeVisible();
  await expect(preview).not.toContainText(order.externalKey);
  await expect(
    preview.getByRole("button", { name: "Confirm allocation" }),
  ).toHaveCount(0);

  const { revision, standardLayout } = await body<{
    revision: number;
    standardLayout: StudioTableLayout;
  }>(await page.request.get(api));
  const layout = structuredClone(standardLayout);
  const due = layout.columns.find(({ id }) => id === "due");
  if (!due) throw new Error("Missing registered due column");
  due.visible = false;
  const draft = await body<{ revision: number }>(
    await mutate(
      page,
      api + "/draft",
      {
        expectedRevision: revision,
        layout,
        name: "Synthetic cockpit table",
      },
      "PUT",
    ),
  );
  const active = await body<{ revision: number }>(
    await mutate(page, api + "/publish", { expectedRevision: draft.revision }),
  );
  let profile: { path: string; revision: number } | undefined;
  async function check(visible: boolean) {
    await page.goto(sales);
    await filterSearch(page, order.externalKey);
    await expect(
      table(page).getByRole("row").filter({ hasText: order.externalKey }),
    ).toHaveCount(2);
    const column = table(page).getByRole("columnheader", {
      name: "Due date",
      exact: true,
    });
    if (visible) await expect(column).toBeVisible();
    else await expect(column).toHaveCount(0);
    await expect(
      table(page)
        .getByRole("link", { name: "Open order", exact: true })
        .first(),
    ).toBeVisible();
  }
  try {
    await check(false);
    const profiles = projectApi() + "/studio/profiles";
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic cockpit role profile",
          defaultForProject: true,
          views: [
            {
              viewKey: salesCockpitTable.viewKey,
              kind: "table",
              source: "configuration",
              configuration: standardLayout,
            },
          ],
        },
      }),
    );
    const path = `${profiles}/${saved.id}`;
    const published = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    profile = { path, revision: published.revision };
    await check(true);
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    await body(
      await mutate(page, api + "/restore-standard", {
        expectedRevision: active.revision,
      }),
    );
  }
  await check(true);
});
