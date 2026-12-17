import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderAdvanceView } from "../../../packages/schemas/src/sales-order-advance";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import { salesOrderStudioComponentIds } from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_ADVANCES !== "1" || !existsSync(SEED),
  "needs the isolated AP08 advance-payment fixture",
);
const title = "Advance payment";
const reference = "sales-order-advance";
const modalName = "Advance receipts in Finance";

function fixture() {
  const {
    positionProjectId: id,
    positions,
    editor,
    siblingProjectId,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; cartonItemId: string };
    editor: { email: string; password: string };
    siblingProjectId: string;
  };
  return {
    api: `/api/projects/${id}`,
    sales: `/p/${id}/sales`,
    siblingProjectId,
    editor,
    ...positions,
  };
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    ...(data && { data }),
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(
    200,
  );
  return response.json();
}

async function createOrder(page: Page) {
  const state = fixture();
  const base = `${state.api}/finance/sales`;
  const saved = await request<{ id: string; version: number }>(
    page,
    "POST",
    `${base}/order-drafts`,
    {
      id: randomUUID(),
      customerId: state.customerId,
      address: {
        street: "1 Synthetic Road",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      currency: "EUR",
      lines: [
        {
          id: randomUUID(),
          itemId: state.cartonItemId,
          description: "Synthetic F06 goods",
          unit: "carton",
          unitCode: "carton",
          quantity: 10,
          unitNet: "100.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const preview = await request<{ approvalHash: string }>(
    page,
    "GET",
    `${base}/orders/${saved.id}/release-preview?destinationKind=delivery`,
  );
  return request<{ id: string; externalKey: string }>(
    page,
    "POST",
    `${base}/orders/${saved.id}/release`,
    {
      destinationKind: "delivery",
      expectedVersion: saved.version,
      approvalHash: preview.approvalHash,
      confirmed: true,
    },
  );
}

async function openQuick(page: Page, sales: string, number: string) {
  await page.goto(`${sales}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(number);
  await search.press("Enter");
  await page.getByRole("button", { name: number, exact: true }).click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByRole("heading", { name: number, exact: true }),
  ).toBeVisible();
  return quick;
}

async function openDetail(page: Page, sales: string, id: string) {
  await page.goto(`${sales}/record?kind=order&id=${id}`);
  const detail = page.getByTestId("sales-order-detail");
  await expect(detail.getByRole("heading", { level: 2 }).first()).toBeVisible();
  return detail;
}

async function openAdvanceDetail(
  page: Page,
  sales: string,
  id: string,
  section = title,
) {
  const full = await openDetail(page, sales, id);
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    await rail
      .getByRole("combobox", { name: "Layout sections" })
      .selectOption({ label: section });
  } else {
    await rail.getByRole("button", { name: section, exact: true }).click();
  }
  return full.getByTestId(reference);
}

async function requestAdvance(
  page: Page,
  order: ReturnType<Page["getByTestId"]>,
  name = "Request advance",
) {
  await revealDocumentActions(order, name);
  await order.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name, exact: true });
  await dialog.getByLabel("Amount (EUR)", { exact: true }).fill("357.00");
  await dialog
    .getByRole("button", { name: "Save request", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await revealDocumentActions(order, modalName);
  await expect(order.getByRole("button", { name: modalName })).toBeVisible();
}

async function assignReceipt(
  dialog: ReturnType<Page["getByRole"]>,
  row: ReturnType<Page["getByRole"]>,
) {
  await row
    .getByRole("button", { name: "Assign receipt", exact: true })
    .click();
  await dialog
    .getByRole("form", { name: "Assign receipt" })
    .getByRole("button", { name: "Assign receipt", exact: true })
    .click();
  await expect(row).toContainText("Assigned");
}

async function prepareReceipt(
  dialog: ReturnType<Page["getByRole"]>,
  source: string,
  amount: string,
  valueDate: string,
) {
  const row = dialog.getByRole("listitem").filter({ hasText: source });
  await dialog
    .getByRole("button", { name: "Confirm receipt", exact: true })
    .click();
  const receiptForm = dialog.getByRole("form", { name: "Confirm receipt" });
  await receiptForm
    .getByLabel("Bank transaction reference", { exact: true })
    .fill(source);
  await receiptForm.getByLabel("Value date", { exact: true }).fill(valueDate);
  await receiptForm.getByLabel("Amount (EUR)", { exact: true }).fill(amount);
  await receiptForm
    .getByRole("button", { name: "Confirm receipt", exact: true })
    .click();
  await expect(row).toContainText("Unassigned");
  await assignReceipt(dialog, row);
  return row;
}

test("requests and assigns the native F06 advance, then reverses it and protects Finance details", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const { api, sales, editor, siblingProjectId } = fixture();
  await signIn(page);
  const { id, externalKey } = await createOrder(page);
  const recordPath = `${api}/finance/sales/records/order/${id}`;
  const projection = async () =>
    (
      await request<{ orderAdvance: SalesOrderAdvanceView }>(
        page,
        "GET",
        recordPath,
      )
    ).orderAdvance;
  const quick = await openQuick(page, sales, externalKey);
  await quick.getByRole("tab", { name: title, exact: true }).click();
  await expect(quick.getByTestId(reference)).toContainText(
    "No advance requested",
  );
  await requestAdvance(page, quick);

  expect(await projection()).toMatchObject({
    status: "held",
    request: { required: "357.00", currency: "EUR" },
    effective: "0.00",
  });
  await expect(quick.getByTestId("sales-document-blocker")).toContainText(
    "Prepayment outstanding",
  );
  await quick
    .getByTestId("sales-document-primary")
    .getByRole("button", { name: modalName, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: modalName, exact: true });
  const first = `F06-first-${randomUUID()}`;
  const second = `F06-second-${randomUUID()}`;
  await prepareReceipt(dialog, first, "100.00", "2026-12-10");
  expect(await projection()).toMatchObject({
    status: "held",
    effective: "100.00",
  });
  const secondRow = await prepareReceipt(
    dialog,
    second,
    "257.00",
    "2026-12-11",
  );
  const pdfPath = await secondRow
    .getByRole("link", { name: /^Receipt PDF/ })
    .getAttribute("href");
  if (!pdfPath) throw new Error("Missing native Finance PDF link");
  const pdf = await page.request.get(pdfPath);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  expect(await projection()).toMatchObject({
    status: "satisfied",
    effective: "357.00",
    available: "357.00",
  });

  for (const width of [1280, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const panel = await openAdvanceDetail(page, sales, id);
    await expect(panel).toContainText("Prepayment condition met");
    await expect(panel).toContainText("Unapplied advance balance");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  if (mode === "studio") {
    await page
      .getByTestId(reference)
      .screenshot({ path: testInfo.outputPath("mobile-f06-advance.png") });
  }
  await revealDocumentActions(page, modalName);
  await page
    .getByTestId("sales-order-detail")
    .getByRole("button", { name: modalName, exact: true })
    .click();
  await dialog
    .getByRole("listitem")
    .filter({ hasText: second })
    .getByRole("button", { name: "Reverse receipt", exact: true })
    .click();
  const reversal = dialog.getByRole("form", { name: "Reverse receipt" });
  await reversal.getByLabel("Value date", { exact: true }).fill("2026-12-12");
  await reversal
    .getByLabel("Reversal reference", { exact: true })
    .fill(`F06-reversal-${randomUUID()}`);
  await reversal
    .getByRole("button", { name: "Reverse receipt", exact: true })
    .click();
  await expect(
    dialog.getByRole("listitem").filter({ hasText: second }),
  ).toContainText("Reversed");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  expect(await projection()).toMatchObject({
    status: "held",
    effective: "100.00",
    available: "100.00",
  });
  await expect(await openAdvanceDetail(page, sales, id)).toContainText(
    "Delivery blocked",
  );

  const financeModule = `${api}/modules/finance`;
  await request(page, "PUT", financeModule, { enabled: false });
  try {
    expect(await projection()).toMatchObject({
      status: "unavailable",
      canReadFinance: false,
      effective: null,
    });
    const panel = await openAdvanceDetail(page, sales, id);
    await expect(panel).toContainText("Advance payment status unavailable");
    await expect(
      page.getByRole("button", { name: modalName, includeHidden: true }),
    ).toHaveCount(0);
  } finally {
    await request(page, "PUT", financeModule, { enabled: true });
  }

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    expect(await request(member, "GET", recordPath)).toMatchObject({
      orderAdvance: {
        status: "held",
        effective: null,
        available: null,
        canReadFinance: false,
      },
    });
    const panel = await openAdvanceDetail(member, sales, id);
    await expect(panel).toContainText("Requested advance");
    await expect(panel).not.toContainText("Unapplied advance balance");
    await expect(
      member.getByRole("button", {
        name: modalName,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    expect((await member.request.get(pdfPath)).status()).toBe(404);
  } finally {
    await context.close();
  }
  const outside = await page.request.get(
    `/api/projects/${siblingProjectId}/finance/sales/records/order/${id}`,
  );
  expect(outside.status()).toBe(404);
});

test("moves an existing advance receipt to a newly reviewed order revision", async ({
  browser,
  page,
}) => {
  const { api, sales, editor } = fixture();
  await signIn(page);
  const { id } = await createOrder(page);
  let detail = await openDetail(page, sales, id);
  await requestAdvance(page, detail);
  await detail.getByRole("button", { name: modalName, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: modalName, exact: true });
  const source = `F06-revision-${randomUUID()}`;
  const receipt = await prepareReceipt(dialog, source, "357.00", "2026-12-10");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  const recordPath = `${api}/finance/sales/records/order/${id}`;
  const record = await request<SalesRecord>(page, "GET", recordPath);
  const original = record.orderAdvance?.request;
  if (!original || !record.orderVersion || !record.lines[0]?.id)
    throw new Error("Missing order or advance revision data");
  const amendment = {
    kind: "amendment",
    expectedVersion: record.orderVersion,
    reason: "Synthetic F06 quantity reduction",
    lines: [{ lineId: record.lines[0].id, openQuantity: 9 }],
  };
  const revision = `${api}/finance/sales/orders/${id}/revisions`;
  const preview = await request<{ approvalHash: string }>(
    page,
    "POST",
    `${revision}/preview`,
    amendment,
  );
  await request(page, "POST", revision, {
    ...amendment,
    approvalHash: preview.approvalHash,
    externalKey: randomUUID(),
    confirmed: true,
  });

  detail = await openDetail(page, sales, id);
  await revealDocumentActions(detail, modalName);
  await detail.getByRole("button", { name: modalName, exact: true }).click();
  await expect(receipt).toContainText("Assigned");
  await expect(
    dialog.getByRole("button", { name: "Confirm receipt" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await requestAdvance(page, detail, "Renew advance request");
  const updated = (await request<SalesRecord>(page, "GET", recordPath))
    .orderAdvance;
  if (!updated?.request) throw new Error("Missing renewed advance request");
  expect(updated).toMatchObject({
    status: "held",
    effective: "0.00",
    previousRequests: [
      { id: original.id, orderVersion: original.orderVersion },
    ],
  });

  await detail.getByRole("button", { name: modalName, exact: true }).click();
  const selector = dialog.getByRole("combobox", {
    name: "Advance request revision",
  });
  await expect(selector).toHaveValue(updated.request.id);
  await selector.selectOption(original.id);
  await expect(
    receipt.getByRole("link", { name: /^Receipt PDF/ }),
  ).toBeVisible();
  await expect(
    receipt.getByRole("button", { name: "Reverse receipt", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Confirm receipt" }),
  ).toHaveCount(0);
  const remove = "Remove assignment";
  await receipt.getByRole("button", { name: remove, exact: true }).click();
  await dialog
    .getByRole("form", { name: remove })
    .getByRole("button", { name: remove, exact: true })
    .click();
  await expect(receipt).toContainText("Unassigned");
  await expect(
    receipt.getByRole("button", { name: "Assign receipt", exact: true }),
  ).toHaveCount(0);

  await selector.selectOption(updated.request.id);
  await assignReceipt(dialog, receipt);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  expect(
    (await request<SalesRecord>(page, "GET", recordPath)).orderAdvance,
  ).toMatchObject({ status: "satisfied", effective: "357.00" });

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    const advance = (await request<SalesRecord>(member, "GET", recordPath))
      .orderAdvance;
    expect(advance).toMatchObject({
      status: "satisfied",
      canReadFinance: false,
    });
    expect(advance?.previousRequests).toBeUndefined();
  } finally {
    await context.close();
  }
});

test("uses a native disclosure for earlier publications and resolves profile and restored placements", async ({
  page,
}) => {
  test.skip(
    mode !== "studio",
    "layout publication requires the Studio designer",
  );
  test.setTimeout(150_000);
  const { api, sales } = fixture();
  await signIn(page);
  const { id, externalKey } = await createOrder(page);
  const views = ["sales.order.quick", "sales.order.detail"] as const;
  const paths = views.map((view) => `${api}/studio/views/${view}`);
  const component = salesOrderStudioComponentIds.advance;
  const standard = await Promise.all(
    paths.map((path) =>
      request<{ layout: StudioLayout }>(page, "GET", `${path}/active`),
    ),
  );
  function editNodes(
    nodes: StudioLayout["nodes"],
    hide: boolean,
  ): StudioLayout["nodes"] {
    return nodes.flatMap<StudioLayout["nodes"][number]>((node) => {
      if (!("children" in node)) return [node];
      if (node.id === "advance") {
        return hide ? [] : [{ ...node, title: "Profile advance payment" }];
      }
      return [{ ...node, children: editNodes(node.children, hide) }];
    });
  }
  for (const [i, path] of paths.entries()) {
    const { revision } = await request<{ revision: number }>(page, "GET", path);
    const draft = await request<{ revision: number }>(
      page,
      "PUT",
      `${path}/draft`,
      {
        expectedRevision: revision,
        name: "Synthetic prior order layout",
        layout: {
          ...standard[i]!.layout,
          nodes: editNodes(standard[i]!.layout.nodes, true),
        },
      },
    );
    await request(page, "POST", `${path}/publish`, {
      expectedRevision: draft.revision,
    });
  }
  const quick = await openQuick(page, sales, externalKey);
  const quickFallback = quick.getByTestId("sales-order-advance-fallback");
  await quickFallback.getByText(title, { exact: true }).click();
  await expect(quickFallback.getByTestId(reference)).toContainText(
    "No advance requested",
  );
  await revealDocumentActions(quick, "Request advance");
  await expect(
    quick.getByRole("button", { name: "Request advance", exact: true }),
  ).toBeVisible();

  const detail = await openDetail(page, sales, id);
  const detailFallback = detail.getByTestId("sales-order-advance-fallback");
  await detailFallback.getByText(title, { exact: true }).click();
  await expect(detailFallback.getByTestId(reference)).toContainText(
    "No advance requested",
  );
  await requestAdvance(page, detail);

  const profilesPath = `${api}/studio/profiles`;
  const profile = await request<{ id: string; revision: number }>(
    page,
    "POST",
    profilesPath,
    {
      document: {
        schemaVersion: 1,
        name: "Synthetic advance profile",
        defaultForProject: true,
        views: views.map((viewKey, i) => ({
          viewKey,
          kind: "form",
          source: "configuration",
          configuration: {
            ...standard[i]!.layout,
            nodes: editNodes(standard[i]!.layout.nodes, false),
          },
        })),
      },
    },
  );
  const published = await request<{ revision: number }>(
    page,
    "POST",
    `${profilesPath}/${profile.id}/publish`,
    {
      expectedRevision: profile.revision,
    },
  );
  const profiledQuick = await openQuick(page, sales, externalKey);
  await profiledQuick
    .getByRole("tab", { name: "Profile advance payment", exact: true })
    .click();
  await expect(profiledQuick.getByTestId(reference)).toContainText(
    "Delivery blocked",
  );
  await expect(
    await openAdvanceDetail(page, sales, id, "Profile advance payment"),
  ).toContainText("Delivery blocked");
  expect(
    await request(page, "POST", `${paths[0]}/validate`, {
      layout: {
        schemaVersion: 2,
        layoutType: "form",
        nodes: [
          {
            id: "forbidden",
            kind: "registered",
            componentId: `${component}.write`,
            span: 12,
          },
        ],
      },
    }),
  ).toMatchObject({ valid: false });

  await request(page, "POST", `${profilesPath}/${profile.id}/archive`, {
    expectedRevision: published.revision,
  });
  for (const path of paths) {
    const { revision } = await request<{ revision: number }>(page, "GET", path);
    await request(page, "POST", `${path}/restore-standard`, {
      expectedRevision: revision,
    });
    expect(await request(page, "GET", `${path}/active`)).toMatchObject({
      source: "standard",
    });
  }
  const restored = await openQuick(page, sales, externalKey);
  await restored.getByRole("tab", { name: title, exact: true }).click();
  await expect(restored.getByTestId(reference)).toContainText(
    "Delivery blocked",
  );
  await expect(await openAdvanceDetail(page, sales, id)).toContainText(
    "Requested advance",
  );
});
