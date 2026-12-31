import {
  closeDraftBillingAddress,
  createTaxedDraftService,
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import {
  chooseSalesCustomer,
  expectSalesCustomer,
} from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

function fixture(commercial = false) {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    draftProjectId: string;
    positionProjectId: string;
    positions: { customerId: string; serviceArticleId: string };
    draftCustomer: { id: string; name: string };
    editor: { id: string; email: string; password: string };
    orderRecord: { id: string; number: string };
  };
  const project = commercial ? seed.positionProjectId : seed.draftProjectId;
  const root = `/p/${project}/sales`;
  const api = `/api/projects/${project}`;
  return {
    ...seed,
    root,
    api,
    list: `${root}/orders`,
    drafts: `${api}/finance/sales/order-drafts`,
  };
}

const draftAddress = {
  street: "Synthetic Commerce Lane",
  houseNumber: "7A",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};

function editor(page: Page) {
  return page.getByTestId("sales-order-draft");
}

function rail(page: Page) {
  return page.getByRole("navigation", { name: "Layout sections" });
}

async function newDraft(page: Page, list = fixture().list) {
  await page.goto(list);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

async function fillHeader(page: Page, customerId: string) {
  const form = editor(page);
  await chooseSalesCustomer(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(form);
  for (const [label, value] of [
    ["Street", draftAddress.street],
    ["House number", draftAddress.houseNumber],
    ["Postal code", draftAddress.postalCode],
    ["City", draftAddress.city],
    ["Country code", draftAddress.countryCode],
  ] as const) {
    await form.getByLabel(label, { exact: true }).fill(value);
  }
  await closeDraftBillingAddress(form);
}

async function fillLine(page: Page, description: string, article: { id: string; sku: string }) {
  const line = positionLine(editor(page));
  await line
    .getByRole("combobox", { name: "Item or service" })
    .fill(article.sku);
  await page
    .locator(`[role="option"][data-choice-id="article:${article.id}"]`)
    .click();
  await line.getByLabel("Description", { exact: true }).fill(description);
  await line.getByLabel("Quantity", { exact: true }).fill("3");
  await line.getByLabel("Net unit price", { exact: true }).fill("92.50");
  await openPositionDetails(line);
  const taxRate = line.getByLabel("Tax rate (%)", { exact: true });
  await expect(taxRate).toHaveValue("19");
  await expect(taxRate).not.toBeEditable();
}

async function write<T>(
  page: Page,
  path: string,
  method: "PUT" | "POST" | "PATCH",
  data: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function read<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json();
}

function saveResponse(page: Page, url: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === url &&
      response.request().method() === method,
  );
}

async function apiDraft(page: Page, description: string, articleId: string) {
  const { drafts, draftCustomer } = fixture();
  return write<SalesOrderDraftView>(page, drafts, "POST", {
    id: randomUUID(),
    customerId: draftCustomer.id,
    currency: "EUR",
    address: draftAddress,
    lines: [
      {
        id: randomUUID(),
        articleId,
        description,
        quantity: 3,
        unit: "h",
        unitNet: "92.50",
        taxBasisPoints: 1900,
      },
    ],
  });
}

test("creates, closes and reopens a direct order draft and keeps concurrent edits safe", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { api, drafts, draftCustomer } = fixture();
  const customerId = draftCustomer.id;
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  const article = await createTaxedDraftService(page, fixture().draftProjectId, draftAddress);
  await newDraft(page);
  await expect(
    editor(page).getByRole("heading", { name: "New order draft", exact: true }),
  ).toBeVisible();
  await expect(editor(page).getByRole("button", { name: "Save draft", exact: true })).toBeDisabled();
  await expect(editor(page).getByText("Enter the delivery or recipient country.", { exact: true })).toBeVisible();
  await fillHeader(page, draftCustomer.id);
  const promisedDeliveryOn = new Date(Date.now() + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const promisedDate = editor(page).getByLabel("Promised delivery date", {
    exact: true,
  });
  await promisedDate.fill(promisedDeliveryOn);
  await revealDraftPositions(page);
  const description = "AP08 drafting service " + randomUUID().slice(0, 8);
  await fillLine(page, description, article);
  if (mode === "studio")
    await page.screenshot({
      path: testInfo.outputPath("direct-order-editor.png"),
      animations: "disabled",
    });

  const creation = saveResponse(page, drafts, "POST");
  await editor(page)
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const createdResponse = await creation;
  expect(createdResponse.status()).toBe(200);
  const created = (await createdResponse.json()) as SalesOrderDraftView;
  expect(created.reference).toBe(`DRAFT-${created.id.toUpperCase()}`);
  expect(created.draftReference).toMatch(/^ENT-\d{4}-\d{6,}$/u);
  expect(created).toMatchObject({
    version: 1,
    status: "draft",
    customerId,
    promisedDeliveryOn,
    address: draftAddress,
    currency: "EUR",
    lines: [
      {
        description,
        quantity: 3,
        unit: "h",
        unitNet: "92.50",
        taxBasisPoints: 1900,
      },
    ],
  });
  expect(created).not.toHaveProperty("offerId");
  const reference = created.draftReference!;
  const heading = editor(page).getByRole("heading", { name: reference, exact: true });
  const tabs = page.getByRole("navigation", { name: "Open sales documents" });
  await expect(heading).toBeVisible();
  await expect(tabs.getByRole("button", { name: reference, exact: true })).toBeVisible();
  await expect(editor(page).getByText(created.reference)).toHaveCount(0);

  const more = editor(page).getByRole("button", { name: "More actions", exact: true });
  if (await more.isVisible()) await more.click();
  await editor(page).getByRole("button", { name: "Technical details", exact: true }).click();
  const technical = page.getByRole("dialog", { name: "Technical details", exact: true });
  await expect(technical.getByText(created.id, { exact: true })).toBeVisible();
  await expect(technical.getByText(created.reference, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(technical).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get("id")).toBe(created.id);
  await page.reload();
  await expect(heading).toBeVisible();
  expect(
    await read(page, `${api}/finance/sales/records/order/${created.id}`),
  ).toMatchObject({
    state: "draft",
    reference: created.reference,
    draftReference: reference,
    revision: 1,
    draftAddress: created.address,
    promisedDeliveryOn,
    lines: [
      { id: created.lines[0]?.id, description, unit: "h", taxBasisPoints: 1900 },
    ],
  });

  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  const status = page.getByRole("group", { name: "Order status" });
  await status.getByRole("button", { name: /^Draft/ }).click();
  const search = page.getByRole("searchbox", { name: "Search orders" });
  const table = page.getByTestId("sales-orders-table");
  const link = table.getByRole("link", { name: reference, exact: true });
  for (const query of [reference, created.reference, description]) {
    const result = page.waitForResponse((response) =>
      new URL(response.url()).searchParams.get("q") === query && response.ok(),
    );
    await search.fill(query);
    await search.press("Enter");
    await result;
    await expect(link).toHaveText(reference);
  }

  const visibleReference = link.locator("span").filter({ hasText: reference });
  for (const width of [1366, 1440, 1920, 760, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(visibleReference).toBeVisible();
    await expect.poll(
      () => visibleReference.evaluate((element) => element.scrollWidth - element.clientWidth),
      { message: `The order reference fits its column at ${width}px` },
    ).toBeLessThanOrEqual(1);
  }
  await link.click({ trial: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await link.click();
  await expect(heading).toBeVisible();
  await page.setViewportSize({ width: 1536, height: 900 });
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();

  const row = table.getByRole("button", { name: reference, exact: true });
  await row.click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByRole("heading", { name: reference, exact: true }),
  ).toBeVisible();
  await expect(
    quick.getByRole("table", { name: "Order line items" }),
  ).toContainText(description);
  await expect(
    quick.getByRole("tab", { name: "Documents", exact: true }),
  ).toHaveCount(0);
  const pane = page.getByRole("region", { name: "Order quick view", exact: true });
  await pane.getByRole("button", { name: "Collapse quick details" }).click();
  await expect(pane.getByText(reference, { exact: false }).filter({ visible: true })).toBeVisible();
  await pane.getByRole("button", { name: "Expand quick details" }).click();
  await page.getByRole("link", { name: "Open order", exact: true }).click();
  const form = editor(page);
  await expectSalesCustomer(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(form);
  await expect(form.getByLabel("Street", { exact: true })).toHaveValue(
    created.address.street,
  );
  await expect(
    form.getByRole("combobox", { name: "Currency", exact: true }),
  ).toHaveValue("EUR");
  await expect(promisedDate).toHaveValue(promisedDeliveryOn);
  await revealDraftPositions(page);
  await expect(form.getByLabel("Net unit price", { exact: true })).toHaveValue(
    "92.50",
  );
  await openPositionDetails(positionLine(form));
  await expect(form.getByLabel("Tax rate (%)", { exact: true })).toHaveValue(
    "19",
  );
  await form.getByLabel("Quantity", { exact: true }).fill("4");
  const update = saveResponse(page, `${drafts}/${created.id}`, "PATCH");
  await form.getByRole("button", { name: "Save draft", exact: true }).click();
  const saved = await update;
  expect(saved.status()).toBe(200);
  const { unitSnapshot, taxEvidence, ...editableLine } = created.lines[0]!;
  expect(taxEvidence?.status).toBe("resolved");
  expect(saved.request().postDataJSON()).toEqual({
    expectedVersion: 1,
    lines: [{ ...editableLine, quantity: 4 }],
  });
  expect(await saved.json()).toMatchObject({
    promisedDeliveryOn,
    lines: [{ quantity: 4, unitSnapshot }],
  });
  await expect(form.getByText("Draft saved.", { exact: true })).toBeVisible();

  await form.getByLabel("Description", { exact: true }).fill("Unsaved outline");
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  const guard = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(guard).toBeVisible();
  await guard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(form.getByLabel("Description", { exact: true })).toHaveValue(
    "Unsaved outline",
  );

  const other = await write<SalesOrderDraftView>(
    page,
    `${drafts}/${created.id}`,
    "PATCH",
    {
      expectedVersion: 2,
      address: { ...created.address, city: "Potsdam" },
    },
  );
  const rejected = saveResponse(page, `${drafts}/${created.id}`, "PATCH");
  await form.getByRole("button", { name: "Save draft", exact: true }).click();
  expect((await rejected).status()).toBe(409);
  await expect(
    form.getByText(
      "The order draft changed in the meantime. Your edits are still here.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(form.getByLabel("Description", { exact: true })).toHaveValue(
    "Unsaved outline",
  );
  expect(await read(page, `${drafts}/${created.id}`)).toEqual(other);
  await form
    .getByRole("button", { name: "Load latest version", exact: true })
    .click();
  await guard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(guard).toHaveCount(0);
  await expect(
    form.getByText("Latest draft loaded.", { exact: true }),
  ).toBeVisible();
  await expect(form.getByLabel("Description", { exact: true })).toHaveValue(
    description,
  );
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  await expect(row).toBeFocused();
  await expect(search).toHaveValue(description);
});

test("rejects a revoked editor's write and preserves the old offered-order record", async ({
  page,
  browser,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const {
    api,
    drafts,
    root,
    editor: credentials,
    projectId,
    orderRecord,
  } = fixture();
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  const article = await createTaxedDraftService(page, fixture().draftProjectId, draftAddress);
  const initial = await apiDraft(page, "Original access-control fixture", article.id);
  const other = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1536, height: 900 },
  });
  const member = `${api}/members/${credentials.id}`;
  try {
    await write(page, member, "PUT", { role: "editor", moduleRoles: { sales: "editor" } });
    const user = await other.newPage();
    await signIn(user, credentials);
    await user.goto(`${root}/record?kind=order&id=${initial.id}&mode=edit`);
    await expect(editor(user)).toBeVisible();
    await revealDraftPositions(user);
    await editor(user)
      .getByLabel("Description", { exact: true })
      .fill("Keep this local edit");
    await expect(editor(user).getByRole("button", { name: "Save draft", exact: true })).toBeEnabled();
    await write(page, member, "PUT", {
      role: "editor",
      moduleRoles: { sales: "viewer" },
    });
    const denied = await user.request.patch(`${drafts}/${initial.id}`, {
      headers: { origin: new URL(page.url()).origin },
      data: {
        expectedVersion: initial.version,
        lines: initial.lines.map((line) => ({
          id: line.id,
          description: "Keep this local edit",
          quantity: line.quantity,
          unit: line.unit,
          unitNet: line.unitNet,
          taxBasisPoints: line.taxBasisPoints,
        })),
      },
    });
    expect(denied.status()).toBe(403);
    expect(await read(page, `${drafts}/${initial.id}`)).toEqual(initial);

    const viewer = await other.newPage();
    for (const path of [
      fixture().list,
      `${root}/record?kind=order&id=${initial.id}`,
    ]) {
      await viewer.goto(path);
      await expect(
        viewer.getByText("No access", { exact: true }).or(
          viewer.getByRole("heading", { name: "Choose a project", exact: true }),
        ),
      ).toBeVisible();
      await expect(viewer.getByTestId("sales-document-header")).toHaveCount(0);
      await expect(viewer.getByTestId("sales-orders-table")).toHaveCount(0);
      await expect(viewer.getByText(initial.reference)).toHaveCount(0);
      await expect(viewer.getByText(initial.draftReference!)).toHaveCount(0);
    }
  } finally {
    await other.close();
    await write(page, member, "PUT", {
      role: "editor",
      moduleRoles: { sales: null },
    });
  }

  await page.goto(
    `/p/${projectId}/sales/record?kind=order&id=${orderRecord.id}`,
  );
  const detail = page.getByTestId("sales-order-detail");
  await expect(
    detail.getByRole("heading", { name: orderRecord.number, exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByRole("link", {
      name: "Edit draft",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await rail(page)
    .getByRole("button", { name: "Overview", exact: true })
    .click();
  await expect(
    detail.getByText("Historical AP08 Lane 26", { exact: false }),
  ).toBeVisible();
  await rail(page)
    .getByRole("button", { name: "Documents", exact: true })
    .click();
  await expect(
    detail.getByRole("link", { name: /^Offer AP08-ORDER-026/ }),
  ).toBeVisible();
  await expect(
    detail.getByRole("link", { name: /^Invoice AP08-SYNTHETIC-INVOICE/ }),
  ).toBeVisible();
});

test("uses a compatible published Studio edit layout and restores required controls", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(120_000);
  const { api } = fixture();
  await page.setViewportSize({ width: 1536, height: 900 });
  await signIn(page);
  const key = `${api}/studio/views/sales.order.detail`;
  await newDraft(page);
  await editor(page).getByRole("button", { name: "More actions", exact: true }).click();
  await expect(
    editor(page).getByRole("link", { name: "Edit layout", exact: true }),
  ).toBeVisible();
  const revision = await read<{ revision: number }>(page, key);
  const layout = salesOrderDraftStandardLayout("en");
  const currency = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) =>
      node.kind === "field" &&
      node.fieldId === salesOrderDraftStudioFieldIds.currency,
  )?.node;
  if (currency?.kind !== "field")
    throw new Error("Missing registered currency field");
  currency.label = "Order document currency";
  const saved = await write<{ revision: number }>(page, key + "/draft", "PUT", {
    expectedRevision: revision.revision,
    layout,
  });
  const published = await write<{ revision: number }>(
    page,
    key + "/publish",
    "POST",
    {
      expectedRevision: saved.revision,
    },
  );
  await newDraft(page);
  await expect(
    editor(page).getByRole("combobox", {
      name: "Order document currency",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    editor(page).getByRole("button", { name: "Save draft", exact: true }),
  ).toBeVisible();
  await expect(
    editor(page).getByRole("button", { name: "Discard changes", exact: true }),
  ).toBeVisible();
  const article = await createTaxedDraftService(page, fixture().draftProjectId, draftAddress);
  const persisted = await apiDraft(page, "Studio published draft reference", article.id);
  await page.goto(`${fixture().root}/record?kind=order&mode=edit&id=${persisted.id}`);
  await expect(editor(page).getByRole("heading", {
    name: persisted.draftReference,
    exact: true,
  })).toBeVisible();
  await editor(page).getByRole("button", { name: "Technical details", exact: true }).click();
  const technical = page.getByRole("dialog", { name: "Technical details", exact: true });
  await expect(technical.getByText(persisted.id, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await write(page, key + "/restore-standard", "POST", {
    expectedRevision: published.revision,
  });
  await newDraft(page);
  await expect(
    editor(page).getByRole("combobox", { name: "Currency", exact: true }),
  ).toBeVisible();

  const profiles = `${api}/studio/profiles`;
  const starter = await write<{ id: string; revision: number }>(
    page,
    profiles,
    "POST",
    {
      document: {
        schemaVersion: 1,
        name: "Synthetic dispatch draft layout",
        selectable: true,
        views: [
          {
            viewKey: "sales.order.detail",
            kind: "form",
            source: "configuration",
            configuration: layout,
          },
        ],
      },
    },
  );
  const activated = await write<{ revision: number }>(
    page,
    `${profiles}/${starter.id}/publish`,
    "POST",
    {
      expectedRevision: starter.revision,
    },
  );
  await revealDraftBillingAddress(editor(page));
  const street = editor(page).getByLabel("Street", { exact: true });
  await street.fill("Keep during profile choice");
  await closeDraftBillingAddress(editor(page));
  await editor(page).getByRole("button", { name: "More actions", exact: true }).click();
  await page
    .getByRole("button", { name: "Layout profile", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Layout profile",
    exact: true,
  });
  await picker
    .getByLabel("Available profiles", { exact: true })
    .selectOption(starter.id);
  const transition = page.getByRole("dialog", { name: "Unsaved changes" });
  await picker
    .getByRole("button", { name: "Apply profile", exact: true })
    .click();
  await transition
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(
    editor(page).getByRole("button", { name: /^Billing address/ }),
  ).toContainText("Keep during profile choice");
  await expect(
    editor(page).getByRole("combobox", { name: "Currency", exact: true }),
  ).toBeVisible();
  await picker
    .getByRole("button", { name: "Apply profile", exact: true })
    .click();
  await transition
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(street).toHaveValue("");
  await expect(
    editor(page).getByRole("combobox", {
      name: "Order document currency",
      exact: true,
    }),
  ).toBeVisible();
  await write(page, `${profiles}/${starter.id}/archive`, "POST", {
    expectedRevision: activated.revision,
  });
});

test("keeps the native draft controls usable at 320 and 390 pixels", async ({
  page,
}, testInfo) => {
  test.setTimeout(100_000);
  const { list, draftCustomer } = fixture();
  await signIn(page);
  const article = await createTaxedDraftService(page, fixture().draftProjectId, draftAddress);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await newDraft(page, list);
    await fillHeader(page, draftCustomer.id);
    await revealDraftPositions(page);
    await fillLine(page, "Synthetic mobile service", article);
    await expect(
      editor(page).getByRole("button", { name: "Save draft", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
      }))
      .toBeLessThanOrEqual(1);
    if (mode === "studio")
      await page.screenshot({
        path: testInfo.outputPath(`direct-draft-${width}.png`),
        animations: "disabled",
      });
    await editor(page).getByRole("button", { name: "More actions", exact: true }).click();
    await editor(page)
      .getByRole("button", { name: "Discard changes", exact: true })
      .click();
    await expect(
      editor(page).getByRole("button", {
        name: "Discard changes",
        exact: true,
      }),
    ).toBeDisabled();
  }
});
