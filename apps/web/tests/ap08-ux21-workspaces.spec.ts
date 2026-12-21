import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const before = process.env.E2E_AP08_UX21_PHASE === "before";

test.skip(
  process.env.E2E_AP08_UX21 !== "1" || !existsSync(SEED),
  "needs the sales-list scale fixture",
);

const cases = [
  {
    list: "offers",
    label: "Offer",
    search: "Search offers",
    filter: /^Accepted\b/,
    filterQuery: ["status", "accepted"],
    reference: "AP08-ORDER-126",
    open: "Open offer",
    back: "Back to offers",
  },
  {
    list: "orders",
    label: "Order",
    search: "Search orders",
    filter: /^Closed\b/,
    filterQuery: ["orderStatus", "closed"],
    reference: "AP08-ORDER-126",
    open: "Open order",
    back: "Back to orders",
  },
  {
    list: "deliveries",
    label: "Delivery note",
    search: "Search delivery notes",
    filter: /^Service completion\b/,
    filterQuery: ["kind", "service"],
    reference: "AP08-DELIVERY-126",
    open: "Open delivery note",
    back: "Back to delivery notes",
  },
  {
    list: "invoices",
    label: "Invoice",
    search: "Search invoices",
    filter: /^Issued invoices\b/,
    filterQuery: ["documentStatus", "issued"],
    reference: "AP08-INVOICE-126",
    open: "Open invoice",
    back: "Back to invoices",
  },
] as const;

async function search(page: Page, name: string, value: string) {
  const input = page.getByRole("searchbox", { name, exact: true });
  await input.fill(value);
  await input.press("Enter");
}

for (const item of cases) {
  test(`${item.list} keep filters and record context across pages and views`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
      projectId: string;
    };
    await signIn(page);
    const api = `/api/projects/${projectId}/finance/sales/${item.list}`;
    const list = `/p/${projectId}/sales/${item.list}`;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(list);

    const data = await page.request.get(api);
    expect(data.ok()).toBe(true);
    expect((await data.json()).total).toBeGreaterThan(100);
    const table = page.getByTestId(`sales-${item.list}-table`);
    const referenceColumn = table.getByRole("columnheader", {
      name: item.label,
      exact: true,
    });
    await expect(table.getByRole("row").nth(1)).toBeVisible();
    if (process.env.E2E_AP08_MODE === "unlicensed") {
      await expect(
        page.getByText("Edit table layout", { exact: true }),
      ).toHaveCount(0);
      if (item.list === "deliveries")
        await expect(
          table.getByRole("columnheader", { name: "Customer", exact: true }),
        ).toBeVisible();
    }
    if (before) {
      await page.getByRole("button", { name: item.filter }).click();
      await search(page, item.search, item.reference);
      await table
        .getByRole("button", { name: item.reference, exact: true })
        .press("Enter");
      await expect(
        page.getByTestId("sales-document-header").getByRole("heading", {
          name: item.reference,
          exact: true,
        }),
      ).toBeVisible();
      await capture(page, item.list, info.outputPath.bind(info));
      return;
    }
    const currentSort = await referenceColumn.getAttribute("aria-sort");
    const direction = currentSort === "ascending" ? "desc" : "asc";
    const sortLabel = direction === "asc" ? "ascending" : "descending";
    const sorted = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === api &&
        url.searchParams.get("sort") ===
          (item.list === "orders" ? "orderNumber" : "reference") &&
        url.searchParams.get("direction") === direction &&
        response.ok()
      );
    });
    await referenceColumn.getByRole("button").click();
    await sorted;
    await expect(referenceColumn).toHaveAttribute("aria-sort", sortLabel);
    const pageTwo = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === api &&
        url.searchParams.get("page") === "2" &&
        url.searchParams.get("direction") === direction &&
        response.ok()
      );
    });
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    expect((await (await pageTwo).json()).page).toBe(2);

    const filter = page.getByRole("button", { name: item.filter });
    await expect(filter).toHaveCount(1);
    const area = page.getByRole("main");
    await expect(area.getByRole("button", { name: item.filter })).toBeVisible();
    const bounds = await filter.boundingBox();
    const tableBounds = await table.boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(tableBounds!.y);
    await filter.click();
    const [key, value] = item.filterQuery;
    const matches = (q: string) =>
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === api &&
          url.searchParams.get(key) === value &&
          url.searchParams.get("q") === q &&
          url.searchParams.get("direction") === direction &&
          response.ok()
        );
      });
    const emptyResult = matches("ux21-no-matching-document");
    await search(page, item.search, "ux21-no-matching-document");
    expect(await (await emptyResult).json()).toMatchObject({
      total: 0,
      items: [],
    });

    const found = matches(item.reference);
    await search(page, item.search, item.reference);
    expect(await (await found).json()).toMatchObject({ total: 1, page: 1 });
    const row = table.getByRole("button", {
      name: item.reference,
      exact: true,
    });
    await row.press("Enter");
    const recordHeader = page.getByTestId("sales-document-header");
    await expect(
      recordHeader.getByRole("heading", { name: item.reference, exact: true }),
    ).toBeVisible();

    const collapse = page.getByRole("button", {
      name: "Collapse quick details",
    });
    await collapse.press("Enter");
    await page
      .getByRole("button", { name: "Expand quick details" })
      .press("Enter");
    await page
      .getByRole("button", { name: "Maximize quick details" })
      .press("Enter");
    await page
      .getByRole("button", { name: "Restore split view" })
      .press("Enter");
    const divider = page.getByRole("separator", {
      name: /Resize .*quick view/,
    });
    const height = await divider.getAttribute("aria-valuenow");
    await divider.press("ArrowUp");
    await expect(divider).not.toHaveAttribute("aria-valuenow", height!);

    const open = recordHeader.getByRole("link", {
      name: item.open,
      exact: true,
    });
    await open.click();
    await expect(
      recordHeader.getByRole("heading", { name: item.reference, exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: item.back, exact: true }).click();
    await expect(
      page.getByRole("searchbox", { name: item.search }),
    ).toHaveValue(item.reference);
    await expect(row).toBeFocused();
    await expect(filter).toHaveAttribute("aria-pressed", "true");
    await expect(referenceColumn).toHaveAttribute("aria-sort", sortLabel);

    const referenceLink = table.getByRole("link", {
      name: item.reference,
      exact: true,
    });
    await referenceLink.press("Enter");
    await expect(
      recordHeader.getByRole("heading", { name: item.reference, exact: true }),
    ).toBeFocused();
    await page.getByRole("link", { name: item.back, exact: true }).click();
    await expect(referenceLink).toBeFocused();

    await capture(page, item.list, info.outputPath.bind(info));
  });
}

async function capture(
  page: Page,
  list: string,
  outputPath: (file: string) => string,
) {
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const appearance = width === 1440 ? "light" : "dark";
    await page.emulateMedia({ colorScheme: appearance });
    await expect
      .poll(() =>
        page
          .locator("html")
          .evaluate((root) => getComputedStyle(root).backgroundColor),
      )
      .toBe(appearance === "dark" ? "rgb(11, 23, 36)" : "rgb(247, 252, 255)");
    if (!before)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const { scrollWidth, clientWidth } = document.documentElement;
            return scrollWidth - clientWidth;
          }),
        )
        .toBeLessThanOrEqual(0);
    await page.screenshot({
      path: outputPath(`${list}-${width}-${appearance}.png`),
    });
    if (width === 390) {
      await page.getByTestId("sales-document-header").scrollIntoViewIfNeeded();
      await page.screenshot({ path: outputPath(`${list}-quick-mobile.png`) });
    }
  }
}
