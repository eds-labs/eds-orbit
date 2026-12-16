import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import type {
  FinanceAdvanceReceiptView,
  SalesOrderAdvanceView,
} from "../../../packages/schemas/src/sales-order-advance";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_ADVANCES !== "1" || !existsSync(SEED),
  "needs the isolated F06 advance-payment fixture",
);

const projection = "sales-invoice-advance-application";
const fallback = `${projection}-fallback`;
const amounts = {
  total: { net: "1000.00", tax: "190.00", gross: "1190.00" },
  applied: { net: "300.00", tax: "57.00", gross: "357.00" },
  remaining: { net: "700.00", tax: "133.00", gross: "833.00" },
};

async function createFundedDelivery(page: Page) {
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const finance = api.replace(/\/sales$/u, "");
  await body(await mutate(page, `${finance}/setup`, {}));
  const { items } = await body<{
    items: { id: string; kind: string; name: string }[];
  }>(await page.request.get(`${finance}/categories`));
  const revenue = items.find(
    ({ kind, name }) => kind === "income" && name === "Revenue",
  );
  if (!revenue) throw new Error("Missing synthetic income category");
  const article = `Synthetic F06 goods ${randomUUID().slice(0, 8)}`;
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${projectApi}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 F06 Store",
    }),
  );
  await body(
    await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 10,
      reason: "Synthetic final invoice stock",
    }),
  );
  const offer = await body<{ id: string }>(
    await mutate(page, `${api}/offers`, {
      customerId,
      externalKey: randomUUID(),
      lifecycle: "draft",
      revision: 1,
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        destination: { kind: "delivery", country: "DE" },
        recipient: {
          name: "Synthetic F06 customer",
          address: "1 Test Street\n10115 Berlin",
          country: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            itemId,
            description: article,
            unit: "piece",
            quantity: 10,
            unitNet: "100.00",
            taxBasisPoints: 1900,
            categoryId: revenue.id,
          },
        ],
      },
    }),
  );
  const offerPath = `${api}/offers/${offer.id}`;
  await body(await mutate(page, `${offerPath}/release`, { confirmed: true }));
  await body(await mutate(page, `${offerPath}/accept`, { confirmed: true }));
  const order = await body<{
    id: string;
    version: number;
    lines: [{ id: string }];
  }>(await mutate(page, `${offerPath}/order`, {}));
  const orderPath = `${api}/orders/${order.id}`;
  const advance = await body<SalesOrderAdvanceView>(
    await mutate(page, `${orderPath}/advance-request`, {
      expectedVersion: order.version,
      required: "357.00",
    }),
  );
  if (!advance.request) throw new Error("Missing F06 advance request");
  const path = `${finance}/order-advances/${advance.request.id}/receipts`;
  const receipts: FinanceAdvanceReceiptView[] = [];
  for (const [amount, valueDate] of [
    ["100.00", "2026-12-10"],
    ["257.00", "2026-12-11"],
  ]) {
    const receipt = await body<FinanceAdvanceReceiptView>(
      await mutate(page, path, {
        sourceReference: `F06-final-invoice-${randomUUID()}`,
        valueDate,
        currency: "EUR",
        amount,
      }),
    );
    receipts.push(receipt);
    await body(
      await mutate(page, `${path}/${receipt.id}/actions`, {
        kind: "allocate",
        requestKey: randomUUID(),
      }),
    );
  }
  const lineId = order.lines[0].id;
  const selection = {
    deliveredOn: "2026-12-11",
    lines: [{ lineId, quantity: 10 }],
  };
  const assistant = `${orderPath}/delivery-assistant`;
  const preview = await body<{ approvalHash: string }>(
    await mutate(page, `${assistant}/preview`, selection),
  );
  const delivery = await body<{ id: string; reference: string }>(
    await mutate(page, `${assistant}/book`, {
      ...selection,
      approvalHash: preview.approvalHash,
      confirmed: true,
      externalKey: randomUUID(),
    }),
  );
  return { delivery, article, lineId, order, receipts };
}

function detail(page: Page, id: string, draft = false) {
  const { sales } = fixture();
  return page.goto(
    `${sales}/record?kind=invoice${draft ? "&mode=draft" : ""}&id=${id}`,
  );
}

async function openQuick(
  page: Page,
  query: string,
  status: "draft" | "issued",
) {
  const { sales } = fixture();
  await page.goto(`${sales}/invoices`);
  await page.getByRole("searchbox", { name: "Search invoices" }).fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const rows = page.getByTestId("sales-invoices-table").getByRole("row");
  await rows
    .getByRole("button", {
      name: status === "draft" ? /^Draft [A-F0-9]{8}$/u : query,
      exact: status === "issued",
    })
    .click();
  return page.getByTestId(
    status === "draft" ? "sales-invoice-draft" : "sales-invoice-quick",
  );
}

async function assertApplication(
  view: ReturnType<Page["getByTestId"]>,
  preview = false,
) {
  const panel = view.getByTestId(projection);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("1,190.00 EUR");
  await expect(panel).toContainText(
    preview ? "Planned advance application" : "Applied advance",
  );
  await expect(panel).toContainText("357.00 EUR");
  await expect(panel).toContainText(
    preview ? "Open remainder" : "Remaining at issue",
  );
  await expect(panel).toContainText("833.00 EUR");
  return panel;
}

async function issueFromEditor(page: Page, draftId: string) {
  const { api, issuerId } = fixture();
  await page
    .getByTestId("sales-invoice-draft")
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await dialog.getByLabel("Issue date", { exact: true }).fill("2026-12-12");
  await dialog.getByLabel(/^Due date/).fill("2027-01-11");
  await dialog
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  await assertApplication(dialog, true);
  const booked = responseFor(
    page,
    `${api}/invoice-drafts/${draftId}/issue`,
    "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const invoice = await body<SalesInvoiceIssueReceipt>(await booked);
  await expect(page).toHaveURL(new RegExp(`[?&]id=${invoice.id}(?:&|$)`, "u"));
  return invoice;
}

test("shows the same approved F06 totals in draft, issue review, issued invoice and Finance", async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { api, sales } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  const projectPath = sales.replace(/\/sales$/u, "");
  await signIn(page);
  const { delivery, article, order, receipts } =
    await createFundedDelivery(page);
  await page.goto(`${sales}/record?kind=delivery&id=${delivery.id}`);
  await page
    .getByRole("link", { name: "Create invoice draft", exact: true })
    .click();
  const editor = page.getByTestId("sales-invoice-draft");
  await editor
    .getByLabel(`Invoice quantity for ${article}`, { exact: true })
    .fill("10");
  const sources = await assertApplication(editor, true);
  await sources.getByText("Advance receipts", { exact: true }).click();
  for (const receipt of receipts) {
    await expect(sources).toContainText(receipt.documentNumber);
    await expect(sources).not.toContainText(receipt.sourceReference);
  }
  const created = responseFor(page, `${api}/invoice-drafts`, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesInvoiceDraft>(await created);
  expect(draft.advanceApplication).toMatchObject(amounts);
  await expect(page).toHaveURL(new RegExp(`[?&]id=${draft.id}(?:&|$)`, "u"));
  const draftQuick = await openQuick(page, delivery.reference, "draft");
  await assertApplication(draftQuick, true);
  await draftQuick
    .getByRole("link", { name: "Open full editor", exact: true })
    .click();
  await assertApplication(editor, true);

  const invoice = await issueFromEditor(page, draft.id);
  const issued = page.getByTestId("sales-invoice-detail");
  const panel = await assertApplication(issued);
  await panel.getByText("Advance receipts", { exact: true }).click();
  for (const receipt of receipts)
    await expect(panel).toContainText(receipt.documentNumber);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  if (mode === "studio") {
    await page.setViewportSize({ width: 390, height: 900 });
    await panel.screenshot({
      path: testInfo.outputPath("f06-invoice-remainder-mobile.png"),
    });
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  const pdfPath = await issued
    .getByRole("link", { name: "Invoice PDF", exact: true })
    .getAttribute("href");
  if (!pdfPath) throw new Error("Missing archive PDF link");
  const pdf = await page.request.get(pdfPath);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(invoice.sha256);

  const recordPath = `${api}/records/invoice/${invoice.id}`;
  const record = await body<SalesRecord>(await page.request.get(recordPath));
  expect(record.advanceApplication).toMatchObject(amounts);
  const settlement = record.settlement;
  if (!settlement || !("financeInvoiceId" in settlement))
    throw new Error("Missing posted invoice balance");
  expect(settlement.openAmountMicros).toBe("833000000");
  const salesOrder = await body<SalesRecord>(
    await page.request.get(`${api}/records/order/${order.id}`),
  );
  expect(salesOrder.orderAdvance).toMatchObject({
    status: "satisfied",
    effective: "357.00",
    available: "0.00",
  });
  const quick = await openQuick(page, invoice.number, "issued");
  await quick.getByRole("tab", { name: "Overview", exact: true }).click();
  await assertApplication(quick);

  await page.goto(
    `${projectPath}/finance/invoices?invoice=${settlement.financeInvoiceId}`,
  );
  const financeInvoice = page.getByTestId("finance-invoice-detail");
  await expect(
    financeInvoice.getByRole("heading", { name: invoice.number }),
  ).toBeVisible();
  await expect(
    financeInvoice.getByText("Applied advances", { exact: true }),
  ).toBeVisible();
  await expect(financeInvoice).toContainText(/(?:€\s*357\.00|357\.00\s*€)/u);
  await expect(financeInvoice).toContainText(/(?:€\s*833\.00|833\.00\s*€)/u);

  const { siblingProjectId, editor: salesMember } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    siblingProjectId: string;
    editor: { email: string; password: string };
  };
  const outside = await page.request.get(
    `/api/projects/${siblingProjectId}/finance/sales/records/invoice/${invoice.id}`,
  );
  expect(outside.status()).toBe(404);
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, salesMember);
    await detail(member, invoice.id);
    await assertApplication(member.getByTestId("sales-invoice-detail"));
    expect(
      (
        await member.request.get(
          `${finance}/invoices/${settlement.financeInvoiceId}`,
        )
      ).status(),
    ).toBe(404);
  } finally {
    await context.close();
  }
  const financeModule = `${finance.replace(/\/finance$/u, "")}/modules/finance`;
  await body(await mutate(page, financeModule, { enabled: false }, "PUT"));
  try {
    expect(
      (
        await page.request.get(
          `${finance}/invoices/${settlement.financeInvoiceId}`,
        )
      ).status(),
    ).toBe(404);
    await detail(page, invoice.id);
    await assertApplication(issued);
  } finally {
    await body(await mutate(page, financeModule, { enabled: true }, "PUT"));
  }
});

test("keeps the native invoice projection available through old publications, profiles and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio", "publication requires the Studio designer");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { delivery, lineId } = await createFundedDelivery(page);
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      deliveryId: delivery.id,
      currency: "EUR",
      requestId: randomUUID(),
      lines: [{ lineId, quantity: 10 }],
    }),
  );
  const views = [salesInvoiceQuickStudioView, salesInvoiceDetailStudioView];
  const component = salesInvoiceComponentIds.advanceApplication;
  const profileTitle = "Profile invoice amounts";
  type Node = StudioLayout["nodes"][number];
  function editNodes(nodes: Node[], legacy: boolean): Node[] {
    return nodes.flatMap<Node>((node) => {
      if (
        legacy &&
        node.kind === "registered" &&
        node.componentId === component
      )
        return [];
      if (!("children" in node)) return [node];
      const children = editNodes(node.children, legacy);
      return [
        {
          ...node,
          children,
          ...(!legacy && node.id === "overview" && { title: profileTitle }),
        },
      ];
    });
  }
  const paths = views.map(({ key }) => `${projectApi}/studio/views/${key}`);
  for (const [index, path] of paths.entries()) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    const layout = views[index]!.standardLayout;
    const saved = await body<{ revision: number }>(
      await mutate(
        page,
        `${path}/draft`,
        {
          expectedRevision: revision,
          name: "Earlier invoice layout",
          layout: { ...layout, nodes: editNodes(layout.nodes, true) },
        },
        "PUT",
      ),
    );
    await body(
      await mutate(page, `${path}/publish`, {
        expectedRevision: saved.revision,
      }),
    );
  }
  const openFallback = async (
    view: ReturnType<Page["getByTestId"]>,
    preview = false,
  ) => {
    const native = view.getByTestId(fallback);
    await native.getByText("Advance application", { exact: true }).click();
    await assertApplication(native, preview);
  };
  const section = async (title: string) => {
    await page
      .getByRole("navigation", { name: "Layout sections" })
      .getByRole("button", { name: title, exact: true })
      .click();
  };
  const editor = page.getByTestId("sales-invoice-draft");
  const issued = page.getByTestId("sales-invoice-detail");
  await openFallback(await openQuick(page, delivery.reference, "draft"), true);
  await detail(page, draft.id, true);
  await openFallback(editor, true);

  const profiles = `${projectApi}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await mutate(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "F06 invoice profile",
        defaultForProject: true,
        views: views.map(({ key, standardLayout }) => ({
          viewKey: key,
          kind: "form",
          source: "configuration",
          configuration: {
            ...standardLayout,
            nodes: editNodes(standardLayout.nodes, false),
          },
        })),
      },
    }),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, `${profiles}/${profile.id}/publish`, {
      expectedRevision: profile.revision,
    }),
  );
  const draftQuick = await openQuick(page, delivery.reference, "draft");
  await draftQuick
    .getByRole("tab", { name: profileTitle, exact: true })
    .click();
  await assertApplication(draftQuick, true);
  await detail(page, draft.id, true);
  await section(profileTitle);
  await assertApplication(editor, true);

  const invoice = await issueFromEditor(page, draft.id);
  await section(profileTitle);
  await assertApplication(issued);
  const quick = await openQuick(page, invoice.number, "issued");
  await quick.getByRole("tab", { name: profileTitle, exact: true }).click();
  await assertApplication(quick);
  expect(
    await body(
      await mutate(page, `${paths[0]}/validate`, {
        layout: {
          schemaVersion: 2,
          layoutType: "tabs",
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
    ),
  ).toMatchObject({ valid: false });

  await body(
    await mutate(page, `${profiles}/${profile.id}/archive`, {
      expectedRevision: published.revision,
    }),
  );
  await openFallback(await openQuick(page, invoice.number, "issued"));
  await detail(page, invoice.id);
  await openFallback(issued);
  for (const path of paths) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    await body(
      await mutate(page, `${path}/restore-standard`, {
        expectedRevision: revision,
      }),
    );
    expect(await body(await page.request.get(`${path}/active`))).toMatchObject({
      source: "standard",
    });
  }
  const restored = await openQuick(page, invoice.number, "issued");
  await restored.getByRole("tab", { name: "Overview", exact: true }).click();
  await assertApplication(restored);
  await detail(page, invoice.id);
  await assertApplication(issued);
});
