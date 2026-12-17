import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { existsSync, readFileSync } from "node:fs";
import type { seedAp08Search } from "../../../scripts/ap08-search-fixture";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  salesOrderDetailStudioView,
  salesOrderDetailStandardLayout,
} from "../../../packages/studio/src/sales-order-record";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, mutate } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const phase = process.env.E2E_AP08_SEARCH_VISUAL;

type Fixture = {
  positionProjectId: string;
  search: Awaited<ReturnType<typeof seedAp08Search>>;
  editor: { id: string; email: string; password: string };
};

function fixture() {
  const { positionProjectId, search, editor } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as Fixture;
  const projectApi = `/api/projects/${positionProjectId}`;
  return {
    projectApi,
    base: `${projectApi}/finance/sales`,
    root: `/p/${positionProjectId}/sales`,
    search,
    editor,
  };
}

test.skip(
  !mode || !existsSync(SEED) || !fixture().search,
  "needs the isolated AP08 search fixture",
);

async function createOrder(page: Page) {
  await page.goto(`${fixture().root}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  return page.getByTestId("sales-order-draft");
}

async function orderSection(page: Page, name: string) {
  const navigation = page.getByRole("navigation", { name: "Layout sections" });
  if (page.viewportSize()!.width <= 760) {
    await navigation.getByRole("combobox").selectOption({ label: name });
  } else {
    await navigation.getByRole("button", { name, exact: true }).click();
  }
}

function customerPicker(editor: Locator) {
  return editor.getByRole("combobox", { name: "Customer", exact: true });
}

function articlePicker(editor: Locator, row = 1) {
  return positionLine(editor, row).getByRole("combobox", {
    name: "Item or service",
    exact: true,
  });
}

async function assertViewport(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
}

async function assertPickerPosition(input: Locator) {
  await expect
    .poll(() =>
      input.evaluate((control) => {
        const popup = control.parentElement?.querySelector(
          "[popover]:popover-open",
        );
        if (!popup) return false;
        const anchor = control.getBoundingClientRect();
        const menu = popup.getBoundingClientRect();
        const navigation = document.querySelector(".mobile-nav");
        const navTop = navigation?.getClientRects().length
          ? navigation.getBoundingClientRect().top
          : window.innerHeight;
        return (
          (menu.bottom <= anchor.top + 1 || menu.top >= anchor.bottom - 1) &&
          menu.top >= 0 &&
          menu.bottom <= navTop + 1 &&
          anchor.bottom <= navTop + 1
        );
      }),
    )
    .toBe(true);
}

test("captures the search UI against the same seeded customers and articles", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in screenshot matrix",
  );
  test.setTimeout(180_000);
  const { search } = fixture();
  await signIn(page);
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [1920, 1080],
    [390, 844],
    [320, 740],
    [760, 900],
    [761, 900],
  ] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      const order = await createOrder(page);
      await expect(
        order.getByText("Orbit standard", { exact: true }),
      ).toBeVisible();
      const customer = customerPicker(order);
      if (phase === "before") {
        await expect(
          customer.locator("option").filter({ hasText: search.customer.name }),
        ).toHaveCount(1);
        await customer.focus();
      } else {
        await customer.fill(search.customer.city);
        await expect(
          page.getByRole("option", { name: new RegExp(search.customer.name) }),
        ).toBeVisible();
      }
      await customer.scrollIntoViewIfNeeded();
      if (phase === "after") await assertPickerPosition(customer);
      await assertViewport(page);
      const suffix = `${width}x${height}-${colorScheme}`;
      await page.screenshot({
        path: `.runtime/ap08-ux11/browser/${phase}-customer-${suffix}.png`,
      });
      await customer.press("Escape");

      await orderSection(page, "Line items");
      const article = articlePicker(order);
      await article.press("F2");
      if (phase === "before") {
        const input = order.getByRole("searchbox", {
          name: "Search items",
          exact: true,
        });
        await input.fill(search.unassigned.ean.slice(-9));
        await expect(
          order.getByText("No matching items.", { exact: true }),
        ).toBeVisible();
        await input.scrollIntoViewIfNeeded();
      } else {
        await article.fill(search.unassigned.ean.slice(-9));
        await expect(
          page.getByRole("option", { name: new RegExp(search.unassigned.sku) }),
        ).toBeVisible();
        await article.scrollIntoViewIfNeeded();
        await assertPickerPosition(article);
      }
      await assertViewport(page);
      await page.screenshot({
        path: `.runtime/ap08-ux11/browser/${phase}-article-${suffix}.png`,
      });
    }
  }
});

function namedOption(page: Page, text: string) {
  return page
    .getByRole("listbox")
    .getByRole("option", { name: new RegExp(text, "i") });
}

async function pick(
  page: Page,
  input: Locator,
  query: string,
  match: string,
  keyboard = false,
) {
  await input.fill(query);
  const option = namedOption(page, match);
  await expect(option).toBeVisible();
  if (keyboard) {
    await input.press("ArrowDown");
    await expect(input).toHaveAttribute(
      "aria-activedescendant",
      (await option.getAttribute("id"))!,
    );
    await input.press("Enter");
  } else {
    await option.click();
  }
  await expect(input).toHaveAttribute("aria-expanded", "false");
}

async function createOffer(page: Page) {
  await page.goto(`${fixture().root}/record?kind=offer&mode=create`);
  return page.getByRole("form", { name: "offer", exact: true });
}

function savedAt(page: Page, pathname: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === pathname &&
      response.request().method() === "POST",
  );
}

async function fillOrderAddress(order: Locator) {
  await revealDraftBillingAddress(order);
  for (const [label, value] of Object.entries({
    Street: "Synthetic search street",
    "Postal code": "10115",
    City: "Berlin",
    "Country code": "DE",
  })) {
    await order.getByLabel(label, { exact: true }).fill(value);
  }
}

test.describe("live search and draft persistence", () => {
  test.skip(Boolean(phase), "separate from the screenshot matrix");

  test("finds native customers and articles in a large catalogue and reopens their exact IDs", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const { base, root, search } = fixture();
    const catalogueReads: string[] = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname.startsWith(base))
        catalogueReads.push(url.pathname + url.search);
    });
    const readSearch = (path: string, query: string) =>
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === base + path && url.searchParams.get("q") === query
        );
      });
    const order = await createOrder(page);
    const customer = customerPicker(order);
    const customers = readSearch("/customer-search", "UX11 Search Company");
    await customer.fill("UX11 Search Company");
    const firstCustomerPage = await body<{
      items: unknown[];
      hasMore: boolean;
    }>(await customers);
    expect(firstCustomerPage.items.length).toBeGreaterThan(0);
    expect(firstCustomerPage.items.length).toBeLessThanOrEqual(50);
    expect(firstCustomerPage.hasMore).toBe(true);
    await pick(
      page,
      customer,
      search.customer.city,
      search.customer.name,
      true,
    );
    await expect(customer).toHaveValue(new RegExp(search.customer.name));
    await customer.fill("UX11 Foreign Customer");
    await expect(
      page.getByText("No matching customers.", { exact: true }),
    ).toBeVisible();
    await customer.press("Escape");
    await expect(customer).toHaveValue(new RegExp(search.customer.name));
    await fillOrderAddress(order);
    await revealDraftPositions(page);
    const first = articlePicker(order);
    await first.press("F2");
    await expect(first).toBeFocused();
    const articles = readSearch("/line-catalog/search", "UX11-BULK");
    await first.fill("UX11-BULK");
    const firstArticlePage = await body<{ items: unknown[]; hasMore: boolean }>(
      await articles,
    );
    expect(firstArticlePage.items.length).toBeGreaterThan(0);
    expect(firstArticlePage.items.length).toBeLessThanOrEqual(50);
    expect(firstArticlePage.hasMore).toBe(true);
    const nextPage = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === base + "/line-catalog/search" &&
        url.searchParams.get("q") === "UX11-BULK" &&
        url.searchParams.get("page") === "2"
      );
    });
    await expect(
      page.getByRole("button", { name: "Next", exact: true }),
    ).toBeVisible();
    await first.press("PageDown");
    const secondArticlePage = await body<{
      items: Array<{ id: string }>;
      hasMore: boolean;
    }>(await nextPage);
    expect(secondArticlePage.items.map(({ id }) => id)).not.toContain(
      (firstArticlePage.items[0] as { id: string }).id,
    );

    for (const code of [
      search.unassigned.sku,
      search.unassigned.sku.slice(-9),
      search.unassigned.ean,
      search.unassigned.ean.slice(-9),
      search.unassigned.manufacturerPartNumber,
      search.alternate,
    ]) {
      await first.fill(code);
      await expect(namedOption(page, search.unassigned.sku)).toBeVisible();
    }
    for (const { sku } of [search.blocked, search.foreign]) {
      await first.fill(sku);
      await expect(
        page.getByText("No matching items.", { exact: true }),
      ).toBeVisible();
    }

    const expected = [
      search.unassigned,
      search.zero,
      search.available,
      search.service,
      search.set,
    ];
    async function fillLines(editor: Locator, isOffer: boolean) {
      for (const [index, entry] of expected.entries()) {
        if (index > 0)
          await editor
            .getByRole("button", {
              name: isOffer ? "Add line" : "Add manual line",
              exact: true,
            })
            .click();
        const article = articlePicker(editor, index + 1);
        const line = positionLine(editor, index + 1);
        if (index > 0) {
          const description = isOffer ? "Service / description" : "Description";
          await expect(
            line.getByLabel(description, { exact: true }),
          ).toBeFocused();
        }
        const query = index === 0 ? search.unassigned.ean : entry.sku;
        await article.fill(query);
        const option = namedOption(page, entry.sku);
        await expect(option).toBeVisible();
        if (entry.id === search.zero.id) {
          await expect(option).toContainText(/variant/i);
          await expect(option).toContainText("Available: 0");
        }
        if (entry.id === search.available.id)
          await expect(option).toContainText("Available: 9");
        if (entry.id === search.unassigned.id)
          await expect(option).not.toContainText("Available:");
        if (entry.id === search.service.id)
          await expect(option).toContainText("Service");
        if (entry.id === search.set.id)
          await expect(option).toContainText("Bundle");
        await pick(page, article, query, entry.sku, index === 0);
        await expect(article).toHaveValue(new RegExp(entry.sku));
        await line.getByLabel("Quantity", { exact: true }).fill("1");
        const price = line.getByLabel("Net unit price", { exact: true });
        await price.press("ControlOrMeta+a");
        await price.pressSequentially("10.00");
        await expect(price).toHaveValue("10.00");
        if (isOffer) {
          await expect(
            line.getByLabel("Item name on document", { exact: true }),
          ).toHaveValue(entry.name);
          await openPositionDetails(line);
          await line.getByLabel("Tax rate (%)", { exact: true }).fill("0");
        } else {
          await expect(
            line.getByLabel("Description", { exact: true }),
          ).toHaveValue(entry.name);
        }
      }
    }

    await fillLines(order, false);
    const orderSaved = savedAt(page, `${base}/order-drafts`);
    await order
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const { id } = await body<SalesOrderDraftView>(await orderSaved);
    const savedOrder = await body<SalesOrderDraftView>(
      await page.request.get(`${base}/order-drafts/${id}`),
    );
    expect(savedOrder.customerId).toBe(search.customer.customerId);
    expect(
      savedOrder.lines.map(({ articleId, itemId, unit }) => ({
        articleId,
        itemId: itemId ?? null,
        unit,
      })),
    ).toEqual(
      expected.map(({ id: articleId, unit }) => ({
        articleId,
        itemId: null,
        unit,
      })),
    );
    await page.goto(`${root}/record?kind=order&mode=edit&id=${id}`);
    await expect(customerPicker(order)).toHaveValue(
      new RegExp(search.customer.name),
    );
    await revealDraftPositions(page);
    for (const [index, { sku }] of expected.entries())
      await expect(articlePicker(order, index + 1)).toHaveValue(
        new RegExp(sku),
      );

    const offer = await createOffer(page);
    await pick(
      page,
      customerPicker(offer),
      String(search.customer.number),
      search.customer.name,
      true,
    );
    await expect(
      offer
        .getByRole("combobox", { name: "Customer billing address" })
        .locator("option:checked"),
    ).toContainText(search.customer.city);
    await fillLines(offer, true);
    const offerSaved = savedAt(page, `${base}/offers`);
    await offer
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const savedOffer = await body<{
      id: string;
      customerId?: string;
      snapshot: {
        lines: Array<{
          articleId: string;
          itemId?: string | null;
          unit: string;
        }>;
      };
    }>(await offerSaved);
    expect(
      savedOffer.snapshot.lines.map(({ articleId, itemId, unit }) => ({
        articleId,
        itemId: itemId ?? null,
        unit,
      })),
    ).toEqual(
      expected.map(({ id: articleId, unit }) => ({
        articleId,
        itemId: null,
        unit,
      })),
    );
    const history = await body<{ items: Array<{ id: string }> }>(
      await page.request.get(
        `${base}/partners/${search.customer.partnerId}/history?kind=offer`,
      ),
    );
    expect(history.items).toContainEqual(
      expect.objectContaining({ id: savedOffer.id }),
    );
    await page.goto(`${root}/record?kind=offer&mode=edit&id=${savedOffer.id}`);
    const revision = page.getByRole("form", {
      name: "Edit offer draft",
      exact: true,
    });
    for (const [index, { sku }] of expected.entries())
      await expect(articlePicker(revision, index + 1)).toHaveValue(
        new RegExp(sku),
      );
    expect(catalogueReads).not.toContain(`${base}/line-catalog`);
    expect(catalogueReads).not.toContain(`${base}/context`);
  });
});

test("uses the registered customer and lines in a published layout and falls back when that layout omits them", async ({
  page,
}) => {
  test.skip(Boolean(phase), "separate from the screenshot matrix");
  const { projectApi, search } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const view = `${projectApi}/studio/views/${salesOrderDetailStudioView.key}`;
  if (mode !== "studio") {
    const order = await createOrder(page);
    await expect(
      order.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
    await pick(
      page,
      customerPicker(order),
      search.customer.city,
      search.customer.name,
    );
    await revealDraftPositions(page);
    await pick(
      page,
      articlePicker(order),
      search.alternate,
      search.unassigned.sku,
    );
    return;
  }
  const publishedLayout = salesOrderDetailStandardLayout("en");
  for (const { node } of walkStudioNodes(publishedLayout.nodes)) {
    if (node.kind === "navItem" && node.id === "overview")
      node.title = "Published customer";
    if (node.kind === "navItem" && node.id === "positions")
      node.title = "Published lines";
  }
  const { revision: standardRevision } = await body<{ revision: number }>(
    await page.request.get(view),
  );
  let revision = standardRevision;
  async function publish(layout: typeof publishedLayout) {
    ({ revision } = await body<{ revision: number }>(
      await mutate(
        page,
        `${view}/draft`,
        { expectedRevision: revision, layout },
        "PUT",
      ),
    ));
    ({ revision } = await body<{ revision: number }>(
      await mutate(page, `${view}/publish`, { expectedRevision: revision }),
    ));
  }
  try {
    await publish(publishedLayout);
    const order = await createOrder(page);
    await orderSection(page, "Published customer");
    await pick(
      page,
      customerPicker(order),
      search.customer.city,
      search.customer.name,
    );
    await orderSection(page, "Published lines");
    await pick(
      page,
      articlePicker(order),
      search.alternate,
      search.unassigned.sku,
    );
    const incomplete = structuredClone(publishedLayout);
    for (const { node } of walkStudioNodes(incomplete.nodes)) {
      if (node.kind === "navItem" && node.id === "overview") {
        node.children = node.children.filter(
          ({ id }) => id !== "field-customerId",
        );
      }
    }
    await publish(incomplete);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Published customer", exact: true }),
    ).toHaveCount(0);
    await pick(
      page,
      customerPicker(order),
      search.customer.city,
      search.customer.name,
    );
    await revealDraftPositions(page);
    await pick(
      page,
      articlePicker(order),
      search.alternate,
      search.unassigned.sku,
    );
  } finally {
    if (revision !== standardRevision)
      await body(
        await mutate(page, `${view}/restore-standard`, {
          expectedRevision: revision,
        }),
      );
  }
});
