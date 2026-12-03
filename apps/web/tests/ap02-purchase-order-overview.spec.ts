import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture and order overview",
);

test("filters and pages orders, restores record focus and persists personal columns", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = randomUUID().slice(0, 8);
  const supplierName = `North Supply ${suffix}`;
  const articleName = `Warehouse carton ${suffix}`;
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const workspace = `/p/${projectId}/purchasing`;
  const overview = `${workspace}/orders`;
  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, {
      headers: { origin },
      data,
    });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }
  const partner = await create<{ id: string }>("/crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create<{ id: string }>("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const article = await create<{ id: string; positions: { id: string }[] }>(
    "/inventory/articles",
    {
      sku: `PO-LIST-${suffix}`,
      name: articleName,
      baseUnitCode: "piece",
      location: "Overview stock",
      activate: true,
    },
  );
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create<{ id: string; version: number }>(sources, {
    articleId: article.id,
    supplierSku: `OVERVIEW-${suffix}`,
  });
  const price = await create<{ id: string; sourceVersion: number }>(
    `${sources}/${source.id}/prices`,
    {
      version: source.version,
      unitCode: "piece",
      currency: "EUR",
      net: "12.5",
      validFrom: "2020-01-01",
    },
  );
  const day = new Date().toISOString().slice(0, 10);
  async function issue() {
    const draft = await create<{ id: string }>("/purchasing/order-drafts", {
      requestId: randomUUID(),
      supplierId: supplier.id,
      currency: "EUR",
      priceOn: day,
      lines: [
        {
          sourceId: source.id,
          expectedSourceVersion: price.sourceVersion,
          expectedPriceId: price.id,
          unitCode: "piece",
          quantity: "1",
        },
      ],
    });
    return create<PurchaseOrder>(`/purchasing/order-drafts/${draft.id}/issue`, {
      requestId: randomUUID(),
      shipTo: {
        name: "Synthetic warehouse",
        street: "14 Fixture Lane",
        postalCode: "10115",
        city: "Berlin",
        country: "DE",
      },
    });
  }
  const completed = await issue();
  await create(`/purchasing/orders/${completed.id}/receipts`, {
    requestId: randomUUID(),
    lines: [
      {
        orderLineId: completed.lines[0]!.id,
        stockPositionId: article.positions[0]!.id,
        quantity: "1",
      },
    ],
  });
  // Enough rows to exercise the real 10-row server page and a one-row next page.
  const open = await Promise.all(Array.from({ length: 10 }, () => issue()));
  const newest = open.reduce((left, right) =>
    left.number > right.number ? left : right,
  );
  const previous = await page.request.get(
    `${purchasing}/order-list-preference`,
  );
  expect(previous.ok(), await previous.text()).toBe(true);
  const originalView = await previous.json();

  try {
    await page.goto(workspace);
    await page
      .getByRole("link", { name: "Purchase orders", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Purchase orders", exact: true }),
    ).toBeVisible();

    const settings = page.getByText("Columns and sorting", { exact: true });
    await settings.click();
    await page.getByRole("button", { name: "Restore default columns" }).click();
    await settings.click();

    const table = page.getByRole("table", { name: "Purchase orders" });
    const row = (number: number) =>
      table.getByRole("button", { name: `Order ${number}`, exact: true });
    const filter = page.getByRole("form", { name: "Filter purchase orders" });
    await filter
      .getByRole("textbox", { name: "Supplier", exact: true })
      .fill(supplierName);
    await filter
      .getByRole("textbox", { name: "Article name or SKU" })
      .fill(articleName);
    await filter.getByLabel("Ordered from (UTC)", { exact: true }).fill(day);
    await filter.getByLabel("Ordered through (UTC)", { exact: true }).fill(day);
    await filter.getByRole("button", { name: "Apply filters" }).click();
    await expect(row(newest.number)).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(11);
    await expect(page.getByText("1 / 2", { exact: true })).toBeVisible();

    await page
      .getByRole("button", { name: "Outstanding quantities", exact: true })
      .click();
    await expect(row(newest.number)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Next", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "All purchase orders", exact: true })
      .click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const selected = row(completed.number);
    await expect(page.getByText("2 / 2", { exact: true })).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(2);
    await selected.press("Enter");
    await expect(selected).toBeFocused();
    const pane = page.getByRole("tabpanel", { name: "Overview" });
    await expect(pane.getByText("Synthetic warehouse")).toBeVisible();
    await pane.scrollIntoViewIfNeeded();
    await page.getByRole("tab", { name: "Items", exact: true }).click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Items" })
        .getByRole("link", { name: articleName }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open full view" }).click();
    await expect(page).toHaveURL(new RegExp(`order=${completed.id}`));
    await expect(
      page.getByRole("heading", {
        name: `Order ${completed.number}`,
        exact: true,
      }),
    ).toBeFocused();
    await page
      .getByRole("button", { name: "Transactions", exact: true })
      .click();
    await expect(
      page.getByText("Goods receipts", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(`${articleName} · 1 piece`, { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to purchase orders" }).click();
    await expect(selected).toBeFocused();
    await expect(
      filter.getByRole("textbox", { name: "Supplier", exact: true }),
    ).toHaveValue(supplierName);
    await expect(page.getByText("2 / 2", { exact: true })).toBeVisible();

    await settings.click();
    const viewSaved = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().endsWith("/purchasing/order-list-preference") &&
        response.request().postDataJSON().preference.sort.direction === "asc",
    );
    await page.getByRole("checkbox", { name: "Currency", exact: true }).check();
    await page.getByLabel("Sort direction").selectOption("asc");
    expect((await viewSaved).ok()).toBe(true);
    await page.reload();
    await expect(
      table.getByRole("columnheader", { name: "Currency", exact: false }),
    ).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Order number", exact: false }),
    ).toHaveAttribute("aria-sort", "ascending");

    await page.goto(`${workspace}?supplier=${supplier.id}`);
    await page.getByRole("link", { name: "Supplier purchase orders" }).click();
    await expect(page).toHaveURL(new RegExp(`supplierId=${supplier.id}`));
    await expect(
      page.getByRole("button", { name: "Remove linked supplier filter" }),
    ).toBeVisible();
    await expect(row(completed.number)).toBeVisible();

    await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
    await page.getByRole("link", { name: "Article purchase orders" }).click();
    await expect(page).toHaveURL(new RegExp(`articleId=${article.id}`));
    await expect(
      page.getByRole("button", { name: "Remove linked article filter" }),
    ).toBeVisible();
    await expect(row(completed.number)).toBeVisible();

    await filter
      .getByRole("combobox", { name: "Status", exact: true })
      .selectOption("completed");
    await filter.getByRole("button", { name: "Apply filters" }).click();
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(row(completed.number)).toBeVisible();
    await row(completed.number).click();

    for (const width of [2560, 1440, 761, 760, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      if (width <= 760)
        await expect(
          page.getByRole("combobox", { name: "Order view", exact: true }),
        ).toBeVisible();
      else
        await expect(
          page.getByRole("button", {
            name: "Outstanding quantities",
            exact: true,
          }),
        ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      if (width === 2560)
        expect((await table.boundingBox())!.width).toBeGreaterThan(1100);
      await row(completed.number).scrollIntoViewIfNeeded();
      await expect(row(completed.number)).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath(`purchase-order-overview-${width}.png`),
      });
    }
  } finally {
    const restored = await page.request.put(
      `${purchasing}/order-list-preference`,
      { headers: { origin }, data: originalView },
    );
    expect(restored.ok(), await restored.text()).toBe(true);
  }
});
