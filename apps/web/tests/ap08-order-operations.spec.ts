import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

async function release(page: Page, description: string, stocked: boolean) {
  const { api, customerId } = fixture();
  const items = api.replace("/finance/sales", "/inventory/items");
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, items, {
      sku: randomUUID(),
      variant: description,
      unit: "piece",
      location: "Berlin",
    }),
  );
  if (stocked)
    await body(
      await mutate(page, items + "/" + itemId + "/movements", {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 4,
        reason: "Synthetic sale stock",
      }),
    );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      currency: stocked ? "EUR" : "USD",
      address: {
        street: "1 Test Lane",
        city: "Berlin",
        postalCode: "10115",
        countryCode: "DE",
      },
      ...(stocked && {
        promisedDeliveryOn: new Date(Date.now() + 7 * 86400000)
          .toISOString()
          .slice(0, 10),
      }),
      lines: [
        {
          id: randomUUID(),
          description,
          itemId,
          unit: "piece",
          quantity: 4,
          unitNet: "30.50",
          taxBasisPoints: 1900,
        },
        {
          id: randomUUID(),
          description: "Assembly",
          unit: "hour",
          quantity: 2,
          unitNet: "40.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const url = api + "/orders/" + draft.id;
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
  if (stocked) {
    const lineId = order.lines[0].id;
    await body(
      await mutate(page, url + "/reserve", {
        externalKey: randomUUID(),
        lines: [{ lineId, quantity: 4 }],
      }),
    );
    await body(
      await mutate(page, url + "/deliver", {
        externalKey: randomUUID(),
        deliveredOn: new Date().toISOString().slice(0, 10),
        lines: [{ lineId, quantity: 1 }],
      }),
    );
  }
  return order.externalKey;
}

test("prioritizes mixed-unit orders by shortage, clarification, partial delivery and coverage", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { sales, api } = fixture();
  const term = "Stock " + randomUUID().slice(0, 8);
  const reserved = await release(page, term + " A", true);
  const missing = await release(page, term + " B", false);
  await page.goto(sales + "/orders");
  const table = page.getByTestId("sales-orders-table");
  const header = (name: string) =>
    table.getByRole("columnheader", { name, exact: true });
  const row = (name: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name, exact: true }) });
  const groups = page.getByRole("group", { name: "Order work groups" });
  const group = (name: RegExp) => groups.getByRole("button", { name });
  const more = groups.getByRole("combobox", {
    name: "More work groups",
    exact: true,
  });
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(term);
  await search.press("Enter");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(row(reserved)).toContainText(/202\.00\s*EUR/);
  await expect(row(reserved)).toContainText("Reserved");
  await expect(row(reserved)).toContainText(
    "0 of 2 lines fulfilled, 1 partially fulfilled",
  );
  await expect(row(missing)).toContainText(/202\.00\s*USD/);
  await expect(row(missing)).toContainText("No date");
  await expect(
    row(missing).getByText("Missing stock", { exact: true }),
  ).toHaveCount(2);
  await header("Delivery date").getByRole("button").click();
  await expect(header("Delivery date")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect(table.locator("tbody tr").first()).toContainText(reserved);
  for (const [id, label, reference] of [
    ["clarification", "Needs clarification (1)", missing],
    ["partially_delivered", "Partially delivered (1)", reserved],
  ] as const) {
    await expect(more.locator(`option[value="${id}"]`)).toHaveText(label);
    await more.selectOption(id);
    await expect(more).toHaveValue(id);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(row(reference)).toBeVisible();
  }
  for (const [name, reference] of [
    [/^Missing stock/, missing],
    [/^Deliverable/, reserved],
  ] as const) {
    const button = group(name);
    await expect(button).toHaveText(/ 1$/);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(row(reference)).toBeVisible();
  }
  await expect(
    page.getByText(/Dispatch requires a separate check/),
  ).toBeVisible();
  await group(/^All work groups/).click();
  await row(reserved).getByRole("checkbox").check();
  const selection = page.getByTestId("sales-order-selection");
  const single = selection.getByRole("button", {
    name: "Prepare delivery for selected order",
  });
  await expect(single).toBeVisible();
  await row(missing).getByRole("checkbox").check();
  await expect(single).toHaveCount(0);
  await expect(
    selection.getByRole("button", { name: "Preview selected deliveries" }),
  ).toBeVisible();
  await selection.getByRole("button", { name: "Clear selection" }).click();
  if (mode !== "studio") return;
  await expect(header("Recorded shipments")).toHaveCount(0);
  await page.getByRole("button", { name: "Customize columns" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize columns" });
  for (const name of ["Source", "Recorded shipments"])
    await dialog.getByRole("checkbox", { name, exact: true }).check();
  await dialog.getByRole("button", { name: "Save personal changes" }).click();
  await expect(header("Recorded shipments")).toBeVisible();
  await page.reload();
  await expect(row(reserved)).toContainText("Order draft");
  await expect(row(reserved)).toContainText("Unavailable");

  const modules = api.replace("/finance/sales", "/modules/");
  const disabled: string[] = [];
  try {
    for (const id of ["logistics", "inventory", "finance"]) {
      if (id === "logistics" && process.env.E2E_AP08_RETURNS !== "1") continue;
      if (id === "finance" && process.env.E2E_AP08_INVOICE_ISSUANCE !== "1")
        continue;
      await body(await mutate(page, modules + id, { enabled: false }, "PUT"));
      disabled.push(id);
    }
    await page.reload();
    await expect(group(/^Missing stock/)).toBeDisabled();
    await expect(group(/^Deliverable/)).toHaveText(/N\/A/);
    await expect(header("Payment")).toHaveCount(0);
    await expect(row(reserved)).toContainText(/202\.00\s*EUR/);
    await expect(row(reserved)).not.toContainText("Reserved");
    await expect(row(missing)).not.toContainText("Missing stock");
    await expect(
      row(missing).getByText("Unavailable", { exact: true }),
    ).toHaveCount(3);
  } finally {
    for (const id of disabled.reverse())
      await body(await mutate(page, modules + id, { enabled: true }, "PUT"));
  }
});
