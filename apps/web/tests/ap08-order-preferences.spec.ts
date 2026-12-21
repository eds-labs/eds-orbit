import { existsSync, readFileSync } from "node:fs";
import type { StudioTablePreferences } from "../../../packages/studio/src/table";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

function fixture() {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    siblingProjectId: string;
    editor: { id: string; email: string; password: string };
    orderRecord: { id: string; number: string };
  };
  return {
    ...seed,
    api: `/api/projects/${seed.projectId}`,
    root: `/p/${seed.projectId}`,
    orders: `/p/${seed.projectId}/sales/orders`,
  };
}

function table(page: Page) {
  return page.getByTestId("sales-orders-table");
}

function workGroups(page: Page) {
  return page
    .getByRole("region", { name: "Order filters", exact: true })
    .getByRole("group", { name: "Order work groups", exact: true });
}

function orderButton(page: Page, reference: string) {
  return table(page).getByRole("button", { name: reference, exact: true });
}

function column(page: Page, name: string) {
  return table(page).getByRole("columnheader", { name, exact: true });
}

function moreWorkGroups(page: Page) {
  return workGroups(page).getByRole("combobox", {
    name: "More work groups",
    exact: true,
  });
}

async function read<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function write<T>(
  page: Page,
  pathname: string,
  method: "PUT" | "POST",
  data: object,
): Promise<T> {
  const response = await page.request.fetch(pathname, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
  expect(response.status(), pathname).toBe(200);
  return response.json();
}

function preferences(page: Page, projectId: string) {
  return read<{ revision: number; preferences: StudioTablePreferences }>(
    page,
    `/api/projects/${projectId}/studio/tables/sales.orders/preferences`,
  );
}

async function clearPreferences(page: Page, projectId: string) {
  const { revision } = await preferences(page, projectId);
  await write(
    page,
    `/api/projects/${projectId}/studio/tables/sales.orders/preferences`,
    "PUT",
    {
      expectedRevision: revision,
      preferences: {
        schemaVersion: 1,
        activeId: null,
        defaultId: null,
        views: [],
        quick: null,
      },
    },
  );
}

async function views(page: Page) {
  await page.getByRole("button", { name: "Saved views", exact: true }).click();
  return page.getByRole("dialog", { name: "Saved table views" });
}

async function addView(page: Page, name: string) {
  const dialog = await views(page);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog
    .getByRole("button", { name: "Create view", exact: true })
    .click();
  // Applying a view can remount the worklist. Its selection must survive either path.
  await expect
    .poll(async () =>
      (await preferences(page, fixture().projectId)).preferences.views.map(
        ({ name }) => name,
      ),
    )
    .toContain(name);
  if (!(await dialog.isVisible())) return views(page);
  return dialog;
}

test("saves personal columns, sort and a named filter against the full Orders query", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { orders, projectId } = fixture();
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  await page.goto(orders);
  await expect(column(page, "Availability")).toBeVisible();

  await page.getByRole("button", { name: "Customize columns" }).click();
  const columns = page.getByRole("dialog", { name: "Customize columns" });
  await columns
    .getByRole("checkbox", { name: "Availability", exact: true })
    .uncheck();
  await columns
    .getByRole("spinbutton", { name: "Customer · Width", exact: true })
    .fill("338");
  await columns
    .getByRole("button", { name: "Customer · Move up", exact: true })
    .click();
  await columns
    .getByRole("button", { name: "Save personal changes", exact: true })
    .click();
  await expect(column(page, "Availability")).toHaveCount(0);
  await expect(table(page).getByRole("columnheader").nth(1)).toHaveText(
    /Customer/,
  );
  const sort = column(page, "Order");
  await sort.getByRole("button").click();
  await expect(sort).toHaveAttribute("aria-sort", "ascending");
  await expect(orderButton(page, "AP08-ORDER-001")).toBeVisible();
  await expect(orderButton(page, "AP08-ORDER-125")).toHaveCount(0);

  const groups = moreWorkGroups(page);
  await expect(groups.locator('option[value="awaiting_delivery"]')).toHaveText(
    "Awaiting delivery (83)",
  );
  await expect(
    groups.locator('option[value="partially_delivered"]'),
  ).toHaveText("Partially delivered (1)");
  await expect(groups.locator('option[value="awaiting_invoice"]')).toHaveText(
    "Awaiting invoice (1)",
  );
  await groups.selectOption("awaiting_invoice");
  await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();
  await groups.selectOption("partially_delivered");
  await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(1);

  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill("Orders Customer");
  await search.press("Enter");
  await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();

  const name = "Synthetic dispatch filter";
  const named = await addView(page, name);
  await named.getByLabel("View", { exact: true }).selectOption({ label: name });
  await named
    .getByRole("button", { name: "Set as default", exact: true })
    .click();
  await expect
    .poll(
      async () => (await preferences(page, projectId)).preferences.defaultId,
    )
    .toBeTruthy();
  let state = await preferences(page, projectId);
  const saved = state.preferences.views.find((view) => view.name === name);
  expect(saved?.layout).toMatchObject({
    sorting: [{ id: "orderNumber", direction: "asc" }],
    filters: expect.arrayContaining([
      {
        id: "q",
        visible: true,
        value: { operator: "contains", value: "Orders Customer" },
      },
      {
        id: "workGroup",
        visible: true,
        value: { operator: "equals", value: "partially_delivered" },
      },
    ]),
  });
  expect(saved?.layout.columns.slice(0, 2).map(({ id }) => id)).toEqual([
    "customerName",
    "orderNumber",
  ]);
  expect(saved?.layout.columns).toContainEqual({
    id: "customerName",
    visible: true,
    width: 338,
  });
  expect(saved?.layout.columns).toContainEqual(
    expect.objectContaining({ id: "availability", visible: false }),
  );

  await page.reload();
  await expect(search).toHaveValue("Orders Customer");
  await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();
  await expect(groups).toHaveValue("partially_delivered");
  await expect(sort).toHaveAttribute("aria-sort", "ascending");
  await expect(column(page, "Availability")).toHaveCount(0);
  await orderButton(page, "AP08-ORDER-125").press("Enter");
  await page.getByRole("link", { name: "Open order", exact: true }).click();
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  await expect(orderButton(page, "AP08-ORDER-125")).toBeFocused();
  await expect(groups).toHaveValue("partially_delivered");
  await page.screenshot({
    path: testInfo.outputPath("saved-dispatch-view.png"),
    animations: "disabled",
  });

  const reset = await views(page);
  await reset.getByRole("button", { name: "Reset view", exact: true }).click();
  await expect(
    table(page).getByRole("button", { name: /^AP08-ORDER-/ }),
  ).toHaveCount(25);
  await expect(column(page, "Availability")).toBeVisible();
  state = await preferences(page, projectId);
  expect(
    state.preferences.views
      .find((view) => view.id === saved?.id)
      ?.layout.filters.find(({ id }) => id === "workGroup")?.value,
  ).toBeUndefined();
  const defaults = await views(page);
  await defaults
    .getByRole("button", { name: "Clear personal default", exact: true })
    .click();
  await defaults.getByLabel("View", { exact: true }).selectOption("");
  await defaults
    .getByRole("button", { name: "Apply view", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Reset personal table", exact: true })
    .click();
  await expect(column(page, "Order date")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect(column(page, "Availability")).toBeVisible();
  expect((await preferences(page, projectId)).preferences.quick).toBeNull();
  await clearPreferences(page, projectId);
});

test("scopes preferences by user and project and drops Finance columns after revocation", async ({
  page,
  browser,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { api, orders, editor, siblingProjectId, projectId } = fixture();
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  await page.goto(orders);
  const ownerBefore = await preferences(page, projectId);
  const editorContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1536, height: 900 },
  });
  const user = await editorContext.newPage();
  const membership = `${api}/members/${editor.id}`;
  try {
    await signIn(user, editor);
    await clearPreferences(user, projectId);
    await user.goto(orders);
    await expect(column(user, "Payment")).toBeVisible();
    await moreWorkGroups(user).selectOption("awaiting_invoice");
    const dialog = await addView(user, "Editor invoice work");
    await dialog
      .getByLabel("View", { exact: true })
      .selectOption({ label: "Editor invoice work" });
    await dialog
      .getByRole("button", { name: "Set as default", exact: true })
      .click();
    await expect
      .poll(
        async () => (await preferences(user, projectId)).preferences.defaultId,
      )
      .toBeTruthy();
    expect((await preferences(page, projectId)).preferences).toEqual(
      ownerBefore.preferences,
    );
    expect(
      (await preferences(user, siblingProjectId)).preferences.views,
    ).toEqual([]);
    await user.goto(`/p/${siblingProjectId}/sales/orders`);
    await expect(
      user.getByRole("heading", { name: "Orders", exact: true }),
    ).toBeVisible();
    await expect(
      workGroups(user).getByRole("button", {
        name: "All work groups",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await write(page, membership, "PUT", {
      role: "editor",
      moduleRoles: { finance: "none" },
    });
    await user.goto(orders);
    await expect(orderButton(user, "AP08-ORDER-125")).toBeVisible();
    await expect(column(user, "Payment")).toHaveCount(0);
    const after = await preferences(user, projectId);
    expect(after.preferences.views).toHaveLength(1);
    expect(
      after.preferences.views[0]?.layout.columns.map(({ id }) => id),
    ).not.toContain("paymentStatus");
    await expect(column(page, "Payment")).toBeVisible();
  } finally {
    await editorContext.close();
    await write(page, membership, "PUT", {
      role: "editor",
      moduleRoles: { finance: null },
    });
  }
});

test("renders selectable project profiles from all three Orders starters and restores the standard", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(180_000);
  const { api, root, orders, orderRecord } = fixture();
  await page.setViewportSize({ width: 1536, height: 960 });
  await signIn(page);
  const profiles = `${api}/studio/profiles`;
  await write(page, `${api}/modules/inventory`, "PUT", { enabled: true });
  const starts = [
    {
      key: "sales",
      name: "Orders · Sales",
      columnName: "Release source",
      section: "Overview",
      additionalViews: ["sales.offer.list", "sales.cockpit.list"],
      related: { list: "offers", table: "sales.offers" },
    },
    {
      key: "warehouse",
      name: "Orders · Warehouse and shipping",
      columnName: "Delivery",
      section: "Line items",
      additionalViews: ["sales.backlog.list", "sales.delivery.list"],
      related: { list: "deliveries", table: "sales.delivery-notes" },
    },
    {
      key: "accounting",
      name: "Orders · Accounting",
      columnName: "Invoice",
      section: "Documents",
      additionalViews: ["sales.invoice.list", "sales.delivery.list"],
      related: { list: "invoices", table: "sales.invoices" },
    },
  ] as const;
  const orderPath = `${api}/finance/sales/records/order/${orderRecord.id}`;
  const orderBefore = await read(page, orderPath);
  const businessWrites: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (
      request.method() !== "GET" &&
      pathname.startsWith(`${api}/finance/sales/`)
    )
      businessWrites.push(pathname);
  });
  const records = [];
  for (const reference of starts) {
    await page.goto(`${root}/studio/profiles`);
    await page
      .getByRole("button", { name: "Create layout profile", exact: true })
      .click();
    const create = page.getByRole("dialog", { name: "Create layout profile" });
    await create
      .getByRole("combobox", { name: "Starting layout" })
      .selectOption(reference.key);
    await create
      .getByRole("button", { name: "Create draft", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: reference.name, exact: true }),
    ).toBeVisible();
    const id = new URL(page.url()).pathname.split("/").at(-1)!;
    const saved = await read<{
      revision: number;
      draft: {
        document: {
          selectable: boolean;
          assignments: object;
          views: Array<{ viewKey: string }>;
        };
      };
    }>(page, `${profiles}/${id}`);
    expect(saved.draft.document).toMatchObject({
      selectable: false,
      assignments: { userIds: [], roles: [] },
    });
    expect(
      saved.draft.document.views.map(({ viewKey }) => viewKey).sort(),
    ).toEqual(
      [
        "sales.order.detail",
        "sales.order.list",
        "sales.order.quick",
        ...reference.additionalViews,
      ].sort(),
    );
    await page
      .getByRole("checkbox", {
        name: "Offer for personal profile selection",
        exact: true,
      })
      .check();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(
      page.getByText("Profile draft saved.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Publish profile", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Publish/ })
      .click();
    await expect(
      page.getByText("Layout profile published.", { exact: true }),
    ).toBeVisible();
    records.push({ ...reference, id });
  }

  async function selectProfile(id: string) {
    await page
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    const panel = page.getByRole("dialog", { name: "Layout profile" });
    await panel
      .getByLabel("Available profiles", { exact: true })
      .selectOption(id);
    await panel
      .getByRole("button", { name: "Apply profile", exact: true })
      .click();
    await expect(panel).toBeHidden();
  }

  await page.goto(orders);
  for (const reference of records) {
    await selectProfile(reference.id);
    await expect(
      table(page)
        .getByRole("columnheader")
        .nth(reference.key === "sales" ? 3 : 2),
    ).toHaveText(new RegExp(reference.columnName));
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill(orderRecord.number);
    await search.press("Enter");
    await orderButton(page, orderRecord.number).click();
    const quick = page.getByTestId("sales-order-quick");
    await expect(
      quick.getByRole("tab", { name: reference.section, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    if (reference.key === "accounting") {
      await expect(column(page, "Payment")).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("accounting-profile-orders.png"),
        animations: "disabled",
      });
    }
    await page.getByRole("link", { name: "Open order", exact: true }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Layout sections" })
        .getByRole("button", { name: reference.section, exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await page
      .getByRole("link", { name: "Back to orders", exact: true })
      .click();
    await expect(orderButton(page, orderRecord.number)).toBeFocused();

    await page.goto(`${root}/sales/${reference.related.list}`);
    await expect(
      page.getByTestId(`sales-${reference.related.list}-table`),
    ).toBeVisible();
    expect(
      await read(
        page,
        `${api}/studio/tables/${reference.related.table}/active`,
      ),
    ).toMatchObject({ profile: { level: "choice", profileId: reference.id } });
    await page.screenshot({
      path: testInfo.outputPath(
        `${reference.key}-profile-${reference.related.list}.png`,
      ),
      animations: "disabled",
    });
    await page.goto(orders);
  }
  await selectProfile("");
  await expect(column(page, "Availability")).toBeVisible();
  expect(
    await read(page, `${api}/studio/tables/sales.orders/active`),
  ).toMatchObject({
    source: "standard",
    profile: { level: "standard" },
  });
  expect(await read(page, orderPath)).toEqual(orderBefore);
  expect(businessWrites).toEqual([]);
  for (const { id } of records) {
    const { revision } = await read<{ revision: number }>(
      page,
      `${profiles}/${id}`,
    );
    await write(page, `${profiles}/${id}/archive`, "POST", {
      expectedRevision: revision,
    });
  }
});

test("keeps overlapping native work groups usable on narrow screens", async ({
  page,
}) => {
  const { orders } = fixture();
  await signIn(page);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(orders);
    const group = page.getByRole("combobox", {
      name: "Order work group",
      exact: true,
    });
    await group.selectOption("partially_delivered");
    await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();
    const scrollport = table(page).locator(".table-wrap");
    await expect
      .poll(() =>
        scrollport.evaluate((node) => node.scrollWidth - node.clientWidth),
      )
      .toBe(0);
    await group.selectOption("awaiting_invoice");
    await expect(orderButton(page, "AP08-ORDER-125")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
      }))
      .toBeLessThanOrEqual(0);
  }
  if (mode === "native")
    await expect(
      page.getByRole("button", { name: "Saved views", exact: true }),
    ).toHaveCount(0);
});
