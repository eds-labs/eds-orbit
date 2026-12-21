import {
  closeDraftBillingAddress,
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import {
  salesOrderQuickDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    positions,
    editor,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; itemId: string };
    editor: { id: string; email: string; password: string };
  };
  return {
    root: `/p/${id}/sales`,
    api: `/api/projects/${id}`,
    ...positions,
    editor,
  };
}

const draft = (page: Page) => page.getByTestId("sales-order-draft");
const work = (page: Page) =>
  page.getByRole("navigation", { name: "Open sales documents" });

async function newOrder(page: Page) {
  await page.goto(`${fixture().root}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  await expect(draft(page)).toBeVisible();
}

async function fillOrder(page: Page, description: string, street: string) {
  await chooseSalesCustomer(
    draft(page).getByRole("combobox", { name: "Customer", exact: true }),
    fixture().customerId,
  );
  await revealDraftBillingAddress(draft(page));
  for (const [label, value] of [
    ["Street", street],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await draft(page).getByLabel(label!, { exact: true }).fill(value!);
  }
  await revealDraftPositions(page);
  await draft(page)
    .getByLabel("Description", { exact: true })
    .fill(description);
  await draft(page).getByLabel("Unit", { exact: true }).fill("h");
  await draft(page).getByLabel("Net unit price", { exact: true }).fill("30.00");
  await openPositionDetails(positionLine(draft(page)));
  await draft(page).getByLabel("Tax rate (%)", { exact: true }).fill("19");
}

function responseTo(page: Page, path: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

test("keeps two order tabs independent through history and keyboard close, then shares quick and full editing", async ({
  page,
}, testInfo) => {
  const { api } = fixture();
  const drafts = `${api}/finance/sales/order-drafts`;
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === drafts &&
      request.method() === "POST"
    )
      writes.push("create");
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await newOrder(page);
  const a = new URL(page.url()).searchParams.get("work");
  expect(a).toMatch(/^[a-f0-9-]{36}$/u);
  await fillOrder(page, "First work tab text", "First Tab Street");
  await work(page)
    .getByRole("button", { name: "New order", exact: true })
    .press("Enter");
  await expect(page).not.toHaveURL(new RegExp(`work=${a}`));
  await revealDraftBillingAddress(draft(page));
  await expect(draft(page).getByLabel("Street", { exact: true })).toHaveValue(
    "",
  );
  await closeDraftBillingAddress(draft(page));
  const b = new URL(page.url()).searchParams.get("work");
  expect(b).toMatch(/^[a-f0-9-]{36}$/u);
  await fillOrder(page, "Second work tab text", "Second Tab Street");

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`work=${a}`));
  await revealDraftBillingAddress(draft(page));
  await expect(draft(page).getByLabel("Street", { exact: true })).toHaveValue(
    "First Tab Street",
  );
  await closeDraftBillingAddress(draft(page));
  await revealDraftPositions(page);
  await expect(
    draft(page).getByLabel("Description", { exact: true }),
  ).toHaveValue("First work tab text");
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`work=${b}`));
  await revealDraftBillingAddress(draft(page));
  await expect(draft(page).getByLabel("Street", { exact: true })).toHaveValue(
    "Second Tab Street",
  );
  await closeDraftBillingAddress(draft(page));
  await revealDraftPositions(page);
  await expect(
    draft(page).getByLabel("Description", { exact: true }),
  ).toHaveValue("Second work tab text");
  const tabs = work(page).getByRole("button", {
    name: /New order draft.*unsaved/,
  });
  await expect(tabs).toHaveCount(2);
  await tabs.nth(1).press("ArrowLeft");
  await expect(tabs.nth(0)).toBeFocused();
  await tabs.nth(0).press("Enter");
  await expect(page).toHaveURL(new RegExp(`work=${a}`));
  await tabs.nth(1).press("Delete");
  const confirm = page.getByRole("dialog", { name: "Unsaved changes" });
  await confirm
    .getByRole("button", { name: "Keep editing", exact: true })
    .press("Enter");
  await expect(tabs).toHaveCount(2);
  await tabs.nth(1).press("Delete");
  await confirm
    .getByRole("button", { name: "Discard", exact: true })
    .press("Enter");
  await expect(tabs).toHaveCount(1);
  expect(writes).toEqual([]);

  const creation = responseTo(page, drafts, "POST");
  await draft(page)
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const created = await creation;
  expect(created.status()).toBe(200);
  const order = (await created.json()) as SalesOrderDraftView;
  expect(order).toMatchObject({
    address: { street: "First Tab Street" },
    lines: [{ description: "First work tab text" }],
  });
  expect(writes).toEqual(["create"]);
  await expect(draft(page)).toBeVisible();
  await revealDraftPositions(page);
  await draft(page)
    .getByLabel("Description", { exact: true })
    .fill("Full to quick unsaved");
  const quickLayout = `${api}/studio/views/sales.order.quick`;
  const studioHeaders = { origin: new URL(page.url()).origin };
  let publishedRevision: number | undefined;
  if (mode === "studio") {
    const current = await page.request.get(quickLayout);
    const { revision } = (await current.json()) as { revision: number };
    const layout = salesOrderQuickDraftStandardLayout("en");
    const currency = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) =>
        node.kind === "field" &&
        node.fieldId === salesOrderDraftStudioFieldIds.currency,
    )?.node;
    if (currency?.kind !== "field")
      throw new Error("Missing registered Quick draft currency");
    currency.label = "Quick document currency";
    const pending = await page.request.put(quickLayout + "/draft", {
      headers: studioHeaders,
      data: { expectedRevision: revision, layout },
    });
    expect(pending.status()).toBe(200);
    const publish = await page.request.post(quickLayout + "/publish", {
      headers: studioHeaders,
      data: {
        expectedRevision: ((await pending.json()) as { revision: number })
          .revision,
      },
    });
    expect(publish.status()).toBe(200);
    publishedRevision = ((await publish.json()) as { revision: number })
      .revision;
  }
  await draft(page).getByRole("button", { name: "More actions", exact: true }).click();
  await draft(page).getByRole("link", { name: "Open quick editor" }).click();
  const quick = page.getByRole("region", { name: "Order quick view" });
  await expect(quick.getByTestId("sales-order-draft")).toBeVisible();
  const positionsTab = quick.getByRole("tab", {
    name: "Line items",
    exact: true,
  });
  await expect(positionsTab).toHaveAttribute("aria-selected", "true");
  if (publishedRevision !== undefined) {
    await quick.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(
      quick.getByRole("combobox", {
        name: "Quick document currency",
        exact: true,
      }),
    ).toBeVisible();
    await positionsTab.click();
  }
  const description = quick.getByLabel("Description", { exact: true });
  await expect(description).toHaveValue("Full to quick unsaved");
  await description.fill("Quick to full unsaved");
  await quick.getByRole("link", { name: "Open full editor" }).click();
  await expect(page).toHaveURL(/mode=edit/u);
  await revealDraftPositions(page);
  await expect(
    draft(page).getByLabel("Description", { exact: true }),
  ).toHaveValue("Quick to full unsaved");
  const pending = await page.request.get(`${drafts}/${order.id}`);
  expect(((await pending.json()) as SalesOrderDraftView).version).toBe(1);
  const update = responseTo(page, `${drafts}/${order.id}`, "PATCH");
  await draft(page)
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  expect(await (await update).json()).toMatchObject({
    version: 2,
    lines: [{ id: order.lines[0]!.id, description: "Quick to full unsaved" }],
  });

  if (publishedRevision !== undefined) {
    const restored = await page.request.post(
      quickLayout + "/restore-standard",
      {
        headers: studioHeaders,
        data: { expectedRevision: publishedRevision },
      },
    );
    expect(restored.status()).toBe(200);
  }

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
    await expect(work(page)).toBeVisible();
    const closeTab = await work(page)
      .getByRole("button", { name: /^Close ENT-/ })
      .boundingBox();
    expect(closeTab!.x + closeTab!.width).toBeLessThanOrEqual(width + 1);
    if (mode === "studio" && (width === 390 || width === 2560))
      await page.screenshot({
        path: testInfo.outputPath(`work-tabs-${width}.png`),
      });
  }
});

test("adopts the returned customer and item in the originating draft and keeps it on cancel or error", async ({
  page,
}) => {
  const { api, customerId } = fixture();
  await signIn(page);
  await newOrder(page);
  const scope = draft(page);
  const customer = scope.getByRole("combobox", {
    name: "Customer",
    exact: true,
  });
  await chooseSalesCustomer(customer, customerId);
  await revealDraftBillingAddress(scope);
  await scope
    .getByLabel("Street", { exact: true })
    .fill("Keep this billing input");
  await closeDraftBillingAddress(scope);
  await scope.getByTestId("sales-create-customer").click();
  const customerDialog = page.getByRole("dialog", {
    name: "Create customer",
    exact: true,
  });
  await customerDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(customer).toBeFocused();
  await expect(customer).toHaveValue(/AP08 Position Customer/);

  await scope.getByTestId("sales-create-customer").click();
  const contactName = `AP08 Contact ${randomUUID().slice(0, 8)}`;
  await customerDialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(contactName);
  const createdCustomer = responseTo(
    page,
    `${api}/sales/customers/contextual`,
    "POST",
  );
  await customerDialog
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  const cr = await createdCustomer;
  expect(cr.ok()).toBe(true);
  await expect(customerDialog).toHaveCount(0);
  await expect(customer).toHaveValue(new RegExp(contactName));
  await expect(customer).toBeFocused();
  await revealDraftBillingAddress(scope);
  await expect(scope.getByLabel("Street", { exact: true })).toHaveValue(
    "Keep this billing input",
  );
  await closeDraftBillingAddress(scope);

  await revealDraftPositions(page);
  await scope
    .getByRole("button", { name: "Add manual line", exact: true })
    .click();
  const row = scope.getByRole("group", { name: "Line 2", exact: true });
  // Let the new row receive its initial focus before typing into another cell.
  await expect(row.getByLabel("Description", { exact: true })).toBeFocused();
  await row.getByLabel("Quantity", { exact: true }).fill("4");
  await expect(row.getByLabel("Quantity", { exact: true })).toHaveValue("4");
  await openPositionDetails(row);
  await row.getByTestId("sales-create-item").click();
  const itemDialog = page.getByRole("dialog", {
    name: "Create item",
    exact: true,
  });
  const itemNumber = `GRID-${randomUUID().slice(0, 8)}`;
  await itemDialog.getByLabel("SKU", { exact: true }).fill(itemNumber);
  await itemDialog.getByLabel("Name", { exact: true }).fill("Contextual kit");
  await itemDialog
    .getByRole("combobox", { name: "Base unit", exact: true })
    .selectOption("piece");
  await itemDialog.getByLabel("Location", { exact: true }).fill("AP08 Hamburg");
  const savedItem = responseTo(page, `${api}/inventory/articles`, "POST");
  await itemDialog
    .getByRole("button", { name: "Save and select item" })
    .click();
  const ir = await savedItem;
  expect(ir.ok()).toBe(true);
  const picker = row.getByRole("combobox", { name: "Item or service" });
  await expect(itemDialog).toHaveCount(0);
  await expect(picker).toHaveValue(new RegExp(itemNumber));
  await expect(picker).toBeFocused();
  await expect(row.getByLabel("Quantity", { exact: true })).toHaveValue("4");
  await expect(
    scope
      .getByRole("group", { name: "Line 1", exact: true })
      .getByRole("combobox", { name: "Item or service" }),
  ).toHaveValue("");

  await row.getByTestId("sales-create-item").click();
  await itemDialog.getByLabel("SKU", { exact: true }).fill(itemNumber);
  await itemDialog.getByLabel("Name", { exact: true }).fill("Duplicate kit");
  await itemDialog
    .getByRole("combobox", { name: "Base unit", exact: true })
    .selectOption("piece");
  await itemDialog.getByLabel("Location", { exact: true }).fill("AP08 Hamburg");
  const rejected = responseTo(page, `${api}/inventory/articles`, "POST");
  await itemDialog
    .getByRole("button", { name: "Save and select item" })
    .click();
  expect((await rejected).status()).toBe(409);
  await expect(itemDialog.getByRole("alert")).toBeVisible();
  await expect(itemDialog.getByLabel("Name", { exact: true })).toHaveValue(
    "Duplicate kit",
  );
  await itemDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(picker).toHaveValue(new RegExp(itemNumber));
  await expect(picker).toBeFocused();
});

test("keeps Sales selection usable when CRM and Inventory creation are denied", async ({
  page,
  browser,
}) => {
  const { root, api, customerId, editor } = fixture();
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const roles = `${api}/members/${editor.id}`;
  const restrictions = await page.request.put(roles, {
    headers,
    data: { role: "editor", moduleRoles: { crm: "viewer", inventory: "none" } },
  });
  expect(restrictions.status()).toBe(200);
  const context = await browser.newContext({ baseURL: headers.origin });
  try {
    const seller = await context.newPage();
    await signIn(seller, editor);
    await newOrder(seller);
    const order = draft(seller);
    await chooseSalesCustomer(
      order.getByRole("combobox", { name: "Customer", exact: true }),
      customerId,
    );
    await expect(order.getByTestId("sales-create-customer")).toHaveCount(0);
    await revealDraftPositions(seller);
    await order.getByRole("combobox", { name: "Item or service" }).press("F2");
    await expect(order.getByTestId("sales-create-item")).toHaveCount(0);
    await order
      .getByRole("combobox", { name: "Item or service", exact: true })
      .fill("Unavailable");
    await expect(
      order.getByText("You do not have permission to use this search.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      order.getByText("No matching items.", { exact: true }),
    ).toHaveCount(0);
    await order
      .getByLabel("Description", { exact: true })
      .fill("Available manual service");
    expect(new URL(seller.url()).pathname).toBe(`${root}/record`);
    const customer = await seller.request.post(
      `${api}/sales/customers/contextual`,
      {
        headers,
        data: { partnerName: "Synthetic rejected new contact" },
      },
    );
    expect(customer.status()).toBe(403);
    const inventory = await seller.request.post(`${api}/inventory/articles`, {
      headers,
      data: {
        sku: "AP08-REJECTED",
        name: "Synthetic forbidden article",
        baseUnitCode: "piece",
        activate: true,
      },
    });
    expect(inventory.status()).toBe(404);
    await expect(order.getByLabel("Description", { exact: true })).toHaveValue(
      "Available manual service",
    );
  } finally {
    await context.close();
    expect(
      (
        await page.request.put(roles, {
          headers,
          data: { role: "editor", moduleRoles: { crm: null, inventory: null } },
        })
      ).status(),
    ).toBe(200);
  }
});

test("asks before leaving a project with an unsaved background work tab", async ({
  page,
}) => {
  const { root } = fixture();
  const { siblingProjectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    siblingProjectId: string;
  };
  await signIn(page);
  await newOrder(page);
  const id = new URL(page.url()).searchParams.get("work");
  await revealDraftBillingAddress(draft(page));
  await draft(page)
    .getByLabel("Street", { exact: true })
    .fill("Keep this background draft");
  await closeDraftBillingAddress(draft(page));
  await work(page)
    .getByRole("button", { name: "New order", exact: true })
    .click();
  await expect(page).not.toHaveURL(new RegExp(`work=${id}`));
  await revealDraftBillingAddress(draft(page));
  await expect(draft(page).getByLabel("Street", { exact: true })).toHaveValue(
    "",
  );
  await closeDraftBillingAddress(draft(page));
  const switchArea = page.getByRole("button", { name: "Switch Orbit area" });
  const switcher = page.getByRole("dialog", { name: "Switch Orbit area" });
  async function selectSibling() {
    if (!(await switcher.isVisible())) await switchArea.click();
    await switcher
      .getByRole("combobox", { name: "Project", exact: true })
      .selectOption(siblingProjectId);
  }
  const guard = page.getByRole("dialog", { name: "Unsaved changes" });
  await selectSibling();
  await expect(guard).toBeVisible();
  await guard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(root));
  if (await switcher.isVisible())
    await switcher.getByRole("button", { name: "Close", exact: true }).click();
  await work(page)
    .getByRole("button", { name: /New order draft.*unsaved/ })
    .click();
  await revealDraftBillingAddress(draft(page));
  await expect(draft(page).getByLabel("Street", { exact: true })).toHaveValue(
    "Keep this background draft",
  );
  await closeDraftBillingAddress(draft(page));
  await selectSibling();
  await guard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${siblingProjectId}/`));
  await expect(work(page)).toHaveCount(0);
});
