import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import {
  body,
  createDeliveries,
  createDelivery,
  fixture,
  mutate,
} from "./ap08-invoice-helpers";

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED),
  "needs the isolated AP08 order fixture",
);

test("keeps the next step and net basis in sync across quick, detail and booked quantities", async ({
  page,
}) => {
  test.setTimeout(150000);
  await signIn(page);
  const { api, sales, customerId } = fixture();
  const project = api.replace(/\/finance\/sales$/u, "");
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, project + "/inventory/items", {
      sku: randomUUID(),
      variant: "Header test",
      unit: "piece",
      location: "Berlin",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "Teststraße 1",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Case",
          itemId,
          unit: "piece",
          quantity: 10,
          unitNet: "126.50",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const url = api + "/orders/" + draft.id;
  const detail = sales + "/record?kind=order&id=" + draft.id;
  const header = page.getByTestId("sales-document-header");
  const primary = header.getByTestId("sales-document-primary");
  await page.goto(detail);
  await expect(
    page.getByTestId("sales-order-draft").getByRole("button", { name: "Save & release" }),
  ).toBeVisible();
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(url + "/release-preview"),
  );
  const order = await body<{ externalKey: string; lines: [{ id: string }] }>(
    await mutate(page, url + "/release", {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  await page.reload();
  await expect(
    primary.getByRole("button", { name: "Manage reservations" }),
  ).toBeVisible();
  await expect(header.getByRole("status")).toContainText("insufficient");
  await body(
    await mutate(page, project + "/inventory/items/" + itemId + "/movements", {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 10,
      reason: "Synthetic sale stock",
    }),
  );
  const lineId = order.lines[0].id;
  await body(
    await mutate(page, url + "/reserve", {
      externalKey: randomUUID(),
      lines: [{ lineId, quantity: 10 }],
    }),
  );
  const delivery = await body<{ id: string }>(
    await mutate(page, url + "/deliver", {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines: [{ lineId, quantity: 6 }],
    }),
  );
  const read = async (path: string) =>
    body<SalesRecord>(await page.request.get(api + "/records/" + path));
  expect((await read("order/" + draft.id)).netValue).toEqual({
    basis: "net",
    currency: "EUR",
    amount: "1265.00",
  });
  expect((await read("delivery/" + delivery.id)).netValue).toEqual({
    basis: "net",
    currency: "EUR",
    amount: "759.00",
  });
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto(sales + "/orders");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(order.externalKey);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: order.externalKey, exact: true })
    .press("Enter");
  const check = async (quick: boolean) => {
    await expect(header).toHaveAttribute("data-quick", String(quick));
    await expect(
      primary.getByRole("button", { name: "Prepare delivery" }),
    ).toBeVisible();
    await expect(header).toContainText("Partly delivered");
    await expect(header).toContainText("Reserved");
    const toggle = header.getByTestId("sales-document-more");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.press("Enter");
    const action = header.getByRole("button", { name: "Manage reservations" });
    await expect(action).toBeVisible();
    await action.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(action).toBeHidden();
    const commonFacts = ["Order date", "Net value", "Delivery", "Availability"];
    return header.locator("dl > div").evaluateAll((items, labels) =>
      items.flatMap((item) => {
        const label = item.querySelector("dt")?.textContent?.trim();
        if (!label || !labels.includes(label)) return [];
        return [[label, item.querySelector("dd")?.textContent?.trim()]];
      }), commonFacts);
  };
  const quickFacts = await check(true);
  expect(quickFacts).toHaveLength(4);
  await page.goto(detail);
  expect(await check(false)).toEqual(quickFacts);
  await expect(header).toContainText("240.35 EUR");
  await expect(header).toContainText("1,505.35 EUR");
  for (const width of [320, 390, 760, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        header.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      )
      .toBe(true);
  }
  await page.goto(sales + "/record?kind=delivery&id=" + delivery.id);
  await expect(
    primary.getByRole("link", { name: "Create invoice draft" }),
  ).toBeVisible();
  await expect(header).toContainText("759");
});

test("opens only the verified billing source and keeps historical invoices immutable", async ({
  page,
}) => {
  await signIn(page);
  const { sales } = fixture();
  const { order, delivery } = await createDelivery(page);
  await page.goto(sales + "/record?kind=order&id=" + order.id);
  const header = page.getByTestId("sales-document-header");
  const primary = header.getByTestId("sales-document-primary");
  const create = primary.getByRole("link", { name: "Create invoice draft" });
  await expect(create).toBeVisible();
  expect(
    new URL((await create.getAttribute("href"))!, page.url()).searchParams.get(
      "delivery",
    ),
  ).toBe(delivery.id);
  await create.click();
  await expect(page.getByTestId("sales-invoice-draft")).toBeVisible();
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: { invoiceId: string };
  };
  await page.goto(
    "/p/" +
      seed.projectId +
      "/sales/record?kind=invoice&id=" +
      seed.orderRecord.invoiceId,
  );
  await expect(header.getByTestId("sales-document-blocker")).toContainText(
    "historical",
  );
  await expect(
    header.getByRole("button", {
      name: /post to finance|edit invoice|issue invoice/i,
      includeHidden: true,
    }),
  ).toHaveCount(0);
});

test("keeps multiple deliveries separate and opens the native document list", async ({
  page,
}) => {
  await signIn(page);
  const { sales } = fixture();
  const { order, deliveries } = await createDeliveries(page, [6, 4]);
  await page.goto(sales + "/record?kind=order&id=" + order.id);
  const header = page.getByTestId("sales-document-header");
  await expect(header.getByRole("button", { name: "Create invoice draft" })).toBeVisible();
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  const region = page.getByRole("region", {
    name: "Related documents",
    exact: true,
  });
  await expect(region).toBeVisible();
  for (const delivery of deliveries)
    await expect(
      region.getByRole("link", {
        name: "Delivery note " + delivery.externalKey,
      }),
    ).toBeVisible();
});
