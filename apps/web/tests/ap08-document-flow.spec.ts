import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  salesDocumentFlowView,
  type SalesDocumentFlow,
} from "../../../packages/schemas/src/sales-document-flow";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionContext,
  SalesInvoiceCorrectionPreview,
  SalesInvoiceCorrectionPreviewInput,
} from "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const date = "2026-12-12";

test.skip(
  !mode ||
    process.env.E2E_AP08_INVOICE_ISSUANCE !== "1" ||
    process.env.E2E_AP08_CORRECTION !== "1" ||
    !existsSync(SEED),
  "needs the isolated AP08 document flow fixture",
);

function node(page: Page, kind: string, id: string) {
  return page
    .getByTestId("sales-document-flow-node")
    .and(page.locator(`[data-node-kind="${kind}"][data-node-id="${id}"]`));
}

function section(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name, exact: true });
}

function inspector(page: Page) {
  return page.getByTestId("sales-document-flow-inspector");
}

async function splitInvoice(page: Page) {
  const { api, issuerId } = fixture();
  const source = await createDeliveries(page, [6, 4]);
  const { deliveries, lineId, order } = source;
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      requestId: randomUUID(),
      deliveryId: deliveries[0]!.id,
      deliveryIds: deliveries.map(({ id }) => id),
      currency: "EUR",
      lines: deliveries.map(({ id }, index) => ({
        deliveryId: id,
        lineId,
        quantity: index === 0 ? 6 : 4,
      })),
    }),
  );
  const path = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: date,
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, path + "/issue-preview", input),
  );
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, path + "/issue", {
      ...input,
      confirmed: true,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
    }),
  );
  return {
    ...source,
    invoice,
    path: `${api}/orders/${order.id}/document-flow`,
  };
}

async function flow(page: Page, path: string, lineId?: string) {
  const response = await page.request.get(path, {
    params: lineId ? { lineId } : {},
  });
  expect(response.headers()["cache-control"]).toContain("no-store");
  return salesDocumentFlowView.parse(await body<SalesDocumentFlow>(response));
}

async function quick(page: Page, reference: string) {
  const { sales } = fixture();
  await page.goto(sales + "/orders");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(reference);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: reference, exact: true })
    .press("Enter");
  const record = page.getByTestId("sales-order-quick");
  await expect(
    record.getByRole("heading", { name: reference, exact: true }),
  ).toBeVisible();
  return record;
}

async function correctionWithPayment(
  page: Page,
  invoice: SalesInvoiceIssueReceipt,
) {
  const { api } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  await body(await mutate(page, finance + "/setup", {}));
  await body(
    await mutate(page, finance + "/fx-rates", {
      date,
      currency: "USD",
      perEur: "1.100000",
    }),
  );
  const categories = await body<{
    items: { id: string; kind: string; name: string }[];
  }>(await page.request.get(finance + "/categories"));
  const revenue = categories.items.find(
    ({ kind, name }) => kind === "income" && name === "Revenue",
  )!;
  const record = await body<SalesRecord>(
    await page.request.get(`${api}/records/invoice/${invoice.id}`),
  );
  const { invoiceId } = await body<{ invoiceId: string }>(
    await mutate(page, `${api}/invoices/${invoice.id}/accounting`, {
      categories: Object.fromEntries(
        record.invoiceFinanceCategoryNeeds!.map(({ id }) => [id, revenue.id]),
      ),
    }),
  );
  const { items: accounts } = await body<{
    items: { id: string; code: string }[];
  }>(await page.request.get(finance + "/accounts"));
  const amountMicros = "357000000";
  const { paymentId } = await body<{ paymentId: string }>(
    await mutate(page, finance + "/payments", {
      direction: "incoming",
      accountId: accounts.find(({ code }) => code === "1000")!.id,
      date,
      currency: "EUR",
      amountMicros,
      allocations: [{ invoiceId, amountMicros }],
    }),
  );
  const correctionPath = `${api}/invoices/${invoice.id}/corrections`;
  const { lines } = await body<SalesInvoiceCorrectionContext>(
    await page.request.get(correctionPath),
  );
  const input: SalesInvoiceCorrectionPreviewInput = {
    kind: "quantity",
    taxTreatment: "original_tax",
    issueDate: date,
    reason: "Synthetic partial quantity correction for the flow test",
    lines: [{ positionId: lines[0]!.positionId, quantity: "1" }],
  };
  const preview = await body<SalesInvoiceCorrectionPreview>(
    await mutate(page, correctionPath + "/preview", input),
  );
  const correction = await body<SalesInvoiceCorrection>(
    await mutate(page, correctionPath, {
      ...input,
      requestId: randomUUID(),
      approvalHash: preview.approvalHash,
      confirmed: true,
    }),
  );
  return { correction, paymentId };
}

test("draws the two booked portions, supports a keyboard source list, and opens an exact delivery", async ({
  page,
  browserName,
}, info) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { sales } = fixture();
  const { order, lineId, deliveries, invoice, path, article } =
    await splitInvoice(page);
  const { nodes, edges, deliveryStatus, partial } = await flow(
    page,
    path,
    lineId,
  );
  expect(deliveryStatus).toBe("delivered");
  expect(partial).toBe(false);
  expect(nodes.map(({ kind }) => kind).sort()).toEqual([
    "delivery",
    "delivery",
    "invoice",
    "order",
  ]);
  for (const [index, delivery] of deliveries.entries()) {
    const quantity = index === 0 ? 6 : 4;
    for (const [from, to] of [
      [`order:${order.id}`, `delivery:${delivery.id}`],
      [`delivery:${delivery.id}`, `invoice:${invoice.id}`],
    ]) {
      const match = edges.find((edge) => edge.from === from && edge.to === to);
      expect(
        match?.positions.map((entry) => ({
          line: entry.orderLineId,
          quantity: Number(entry.quantity),
        })),
      ).toEqual([{ line: lineId, quantity }]);
    }
  }

  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === path) requests.push(request.url());
  });
  const quickRecord = await quick(page, order.externalKey);
  expect(requests).toHaveLength(0);
  await quickRecord
    .getByRole("tab", { name: "Document flow", exact: true })
    .press("Enter");
  const graph = page.getByTestId("sales-order-document-flow");
  await expect(graph).toBeVisible();
  await expect(node(page, "delivery", deliveries[0]!.id)).toBeVisible();
  expect(requests).toHaveLength(1);
  await expect(
    page.getByTestId("sales-document-flow-delivery-status"),
  ).toContainText(/delivered/i);
  const diagram = graph.locator("svg").filter({
    has: page.getByTestId("sales-document-flow-edge"),
  });
  await expect(diagram.getByTestId("sales-document-flow-edge")).toHaveCount(4);
  const canvas = await diagram.evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    const parent = element.parentElement!.getBoundingClientRect();
    return {
      width,
      height,
      expectedWidth: parent.width,
      expectedHeight: parent.height,
    };
  });
  expect(canvas.width).toBeGreaterThan(300);
  expect(canvas.width).toBe(canvas.expectedWidth);
  expect(canvas.height).toBe(canvas.expectedHeight);
  const delivery = deliveries[0]!;
  const deliveryNode = node(page, "delivery", delivery.id);
  await deliveryNode.press("Enter");
  await expect(inspector(page)).toContainText(delivery.externalKey);
  await expect(inspector(page)).toContainText(article);
  const deliveryLink = graph
    .getByRole("region", { name: "Document flow", exact: true })
    .getByRole("link", {
      name: `Open document · Delivery note ${delivery.externalKey}`,
      exact: true,
    });
  await expect(deliveryLink).toHaveAttribute(
    "href",
    new RegExp(`kind=delivery&id=${delivery.id}`, "u"),
  );
  // WebKit's default macOS tab behavior includes links with Option-Tab.
  await deliveryNode.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(deliveryLink).toBeFocused();
  const position = page.getByTestId("sales-document-flow-position");
  await position.selectOption(lineId);
  await expect
    .poll(() => new URL(requests.at(-1)!).searchParams.get("lineId"))
    .toBe(lineId);
  await expect(node(page, "invoice", invoice.id)).toBeVisible();

  await quickRecord
    .getByRole("tab", { name: "Source list", exact: true })
    .press("Enter");
  const sources = page.getByTestId("sales-order-document-flow-sources");
  await expect(sources).toBeVisible();
  await expect(
    sources.locator(":scope > ul").getByTestId("sales-document-flow-edge"),
  ).toHaveCount(4);
  await expect(position).toHaveValue(lineId);
  expect(requests.length).toBeLessThanOrEqual(3);
  await node(page, "invoice", invoice.id).press("Enter");
  await expect(inspector(page)).toContainText(invoice.number);
  const invoiceLink = sources.locator(":scope > ul").getByRole("link", {
    name: `Open document · Invoice ${invoice.number}`,
    exact: true,
  });
  await invoiceLink.press("Enter");
  await expect(page.getByTestId("sales-invoice-detail")).toContainText(
    invoice.number,
  );

  await page.goto(`${sales}/record?kind=order&id=${order.id}`);
  await section(page, "Document flow").click();
  await expect(node(page, "delivery", deliveries[1]!.id)).toBeVisible();
  for (const width of [2560, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    await expect(graph).toBeVisible();
    if (width === 390 || width === 2560)
      await page.screenshot({
        path: info.outputPath(`document-flow-${width}.png`),
        animations: "disabled",
      });
  }
  await node(page, "delivery", deliveries[1]!.id).press("Enter");
  const opener = page.getByTestId("sales-document-flow-open");
  await expect(opener).toHaveAttribute(
    "href",
    new RegExp(`kind=delivery&id=${deliveries[1]!.id}`, "u"),
  );
  await opener.press("Enter");
  await expect(page.getByTestId("sales-delivery-detail")).toContainText(
    deliveries[1]!.externalKey,
  );
});

test("separates the retained correction and Finance payment and removes both after a Finance-rights change", async ({
  page,
  browser,
}) => {
  await signIn(page);
  const { api, sales } = fixture();
  const { order, invoice, path } = await splitInvoice(page);
  const { correction, paymentId } = await correctionWithPayment(page, invoice);
  const data = await flow(page, path);
  const payment = data.nodes.find(
    ({ id, kind }) => kind === "payment" && id === paymentId,
  );
  expect(payment?.paymentEntryId).toBeTruthy();
  expect(data.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "invoice",
        id: invoice.id,
        reference: invoice.number,
      }),
      expect.objectContaining({
        kind: "correction",
        id: correction.id,
        reference: correction.number,
      }),
    ]),
  );
  expect(data.edges.map(({ from, to }) => [from, to])).toEqual(
    expect.arrayContaining([
      [`invoice:${invoice.id}`, `correction:${correction.id}`],
      [`invoice:${invoice.id}`, `payment:${paymentId}`],
    ]),
  );
  const pdf = await page.request.get(`${api}/invoices/${invoice.id}/pdf`);
  expect(pdf.ok()).toBe(true);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(invoice.sha256);
  const url = `${sales}/record?kind=order&id=${order.id}`;
  await page.goto(url);
  await section(page, "Document flow").click();
  await node(page, "payment", paymentId).click();
  await expect(page.getByTestId("sales-document-flow-open")).toHaveAttribute(
    "href",
    new RegExp(`/finance/bookings\\?entry=${payment!.paymentEntryId}$`, "u"),
  );
  await page.getByTestId("sales-document-flow-open").click();
  await expect(
    page.getByText(payment!.reference, { exact: true }).first(),
  ).toBeVisible();

  await page.goto(url);
  await section(page, "Document flow").click();
  await node(page, "correction", correction.id).click();
  await page.getByTestId("sales-document-flow-open").click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("correction"))
    .toBe(correction.id);
  await expect(
    page
      .getByTestId("sales-invoice-correction-detail")
      .getByRole("heading", { name: correction.number, exact: true }),
  ).toBeFocused();

  const { editor, siblingProjectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    editor: { id: string; email: string; password: string };
    siblingProjectId: string;
  };
  const roles = api.replace(/\/finance\/sales$/u, "") + `/members/${editor.id}`;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const seller = await context.newPage();
    await signIn(seller, editor);
    await seller.goto(url);
    await section(seller, "Document flow").click();
    await expect(node(seller, "payment", paymentId)).toBeVisible();
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: "none" } },
        "PUT",
      ),
    );
    const denied = await flow(seller, path);
    expect(denied).toEqual({
      ...data,
      nodes: data.nodes.filter(
        ({ kind }) => kind !== "correction" && kind !== "payment",
      ),
      edges: data.edges.filter(
        ({ to }) => !to.startsWith("correction:") && !to.startsWith("payment:"),
      ),
    });
    const text = JSON.stringify(denied);
    for (const secret of [
      correction.number,
      correction.id,
      paymentId,
      payment!.paymentEntryId!,
      "357000000",
    ])
      expect(text).not.toContain(secret);
    const foreign = `/api/projects/${siblingProjectId}/finance/sales/orders/${order.id}/document-flow`;
    expect((await seller.request.get(foreign)).status()).toBe(404);

    const reloading = seller.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path &&
        response.request().method() === "GET",
    );
    await seller.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
    expect((await reloading).status()).toBe(200);
    await expect(node(seller, "payment", paymentId)).toHaveCount(0);
    await expect(node(seller, "invoice", invoice.id)).toBeVisible();
    await expect(node(seller, "correction", correction.id)).toHaveCount(0);
    await expect(node(seller, "payment", paymentId)).toHaveCount(0);
    await section(seller, "Source list").click();
    await expect(
      seller.getByTestId("sales-order-document-flow-sources"),
    ).toBeVisible();
    await expect(
      seller.getByText(correction.number, { exact: true }),
    ).toHaveCount(0);
    await expect(
      seller.locator(`a[href*="${payment!.paymentEntryId}"]`),
    ).toHaveCount(0);
  } finally {
    await context.close();
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: null } },
        "PUT",
      ),
    );
  }
});

test("uses standard, published, profile and restored graph layouts in Quick and Detail", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { order, invoice } = await splitInvoice(page);
  const defaultLabels = ["Document flow", "Source list"] as const;
  const recordURL = `${sales}/record?kind=order&id=${order.id}`;
  const verify = async (
    [graph, list]: readonly [string, string],
    fallback = false,
  ) => {
    const record = await quick(page, order.externalKey);
    if (fallback) {
      await record
        .locator("summary")
        .filter({ hasText: new RegExp(`^${graph}$`) })
        .click();
    } else {
      await record
        .getByRole("tab", { name: graph, exact: true })
        .press("Enter");
    }
    await expect(node(page, "invoice", invoice.id)).toBeVisible();
    if (fallback) {
      await record
        .locator("summary")
        .filter({ hasText: new RegExp(`^${list}$`) })
        .click();
    } else {
      await record.getByRole("tab", { name: list, exact: true }).press("Enter");
    }
    await expect(
      page.getByTestId("sales-order-document-flow-sources"),
    ).toBeVisible();
    await page.goto(recordURL);
    if (fallback) {
      await page
        .locator("summary")
        .filter({ hasText: new RegExp(`^${graph}$`) })
        .click();
    } else {
      await section(page, graph).click();
    }
    await expect(node(page, "invoice", invoice.id)).toBeVisible();
    if (fallback) {
      await page
        .locator("summary")
        .filter({ hasText: new RegExp(`^${list}$`) })
        .click();
    } else {
      await section(page, list).click();
    }
    await expect(
      page.getByTestId("sales-order-document-flow-sources"),
    ).toBeVisible();
  };
  const publications: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;
  await verify(defaultLabels);

  try {
    for (const [view, standard] of [
      [salesOrderQuickStudioView, salesOrderQuickStandardLayout],
      [salesOrderDetailStudioView, salesOrderDetailStandardLayout],
    ] as const) {
      // Preserve a previously published placement with no flow component.
      const legacy = standard("en");
      const configuration = standard("en");
      function flowSections(nodes: typeof configuration.nodes) {
        return [...walkStudioNodes(nodes)]
          .map(({ node: entry }) => entry)
          .flatMap((entry) =>
            (entry.kind === "tab" || entry.kind === "navItem") &&
            (entry.title === defaultLabels[0] ||
              entry.title === defaultLabels[1])
              ? [entry]
              : [],
          );
      }
      const removed = new Set(flowSections(legacy.nodes).map(({ id }) => id));
      expect(removed.size).toBe(2);
      legacy.nodes = legacy.nodes.filter(({ id }) => !removed.has(id));
      for (const { node: entry } of walkStudioNodes(legacy.nodes))
        if ("children" in entry && entry.children)
          entry.children = entry.children.filter(({ id }) => !removed.has(id));
      for (const entry of flowSections(configuration.nodes))
        entry.title =
          entry.id === "documentFlow"
            ? "Profile document flow"
            : "Profile source list";
      const path = `${projectApi}/studio/views/${view.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          { expectedRevision: revision, layout: legacy },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      publications.push({ path, revision: active.revision });
      views.push({
        viewKey: view.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }

    await verify(defaultLabels, true);
    const profiles = projectApi + "/studio/profiles";
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic document flow",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${profiles}/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: draft.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify(["Profile document flow", "Profile source list"]);
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of publications)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify(defaultLabels);
});

test("edits and publishes registered flow placements in the actual Studio Designer", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 980 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { order, path, invoice } = await splitInvoice(page);
  const recordUrl = `${sales}/record?kind=order&id=${order.id}`;
  const graphReads: string[] = [];
  const publications: { path: string; revision: number }[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === path)
      graphReads.push(request.url());
  });
  async function publish(
    record: ReturnType<Page["getByTestId"]>,
    viewKey: string,
    title: string,
  ) {
    await record
      .getByRole("link", { name: "Edit layout", exact: true })
      .click();
    await expect(page.getByLabel("Layout name", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Outline", exact: true }).click();
    await page
      .getByRole("region", { name: "Layout outline" })
      .getByLabel("Select outline component")
      .selectOption("documentFlow");
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await page.getByLabel("Layout name", { exact: true }).click();
    const studio = `${projectApi}/studio/views/${viewKey}`;
    const saving = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === studio + "/draft" &&
        response.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    expect((await saving).status()).toBe(200);
    const publishing = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === studio + "/publish" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Publish layout", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Publish", exact: true })
      .click();
    const { revision } = await body<{ revision: number }>(await publishing);
    publications.push({ path: studio, revision });
    expect(graphReads).toHaveLength(0);
  }
  try {
    await publish(
      await quick(page, order.externalKey),
      "sales.order.quick",
      "Published quick trace",
    );
    await page.goto(recordUrl);
    const detail = page.getByTestId("sales-order-detail");
    await expect(section(page, "Document flow")).toBeVisible();
    await publish(detail, "sales.order.detail", "Published detail trace");
    const quickRecord = await quick(page, order.externalKey);
    await quickRecord
      .getByRole("tab", { name: "Published quick trace", exact: true })
      .press("Enter");
    await expect(node(page, "invoice", invoice.id)).toBeVisible();
    await page.goto(recordUrl);
    await section(page, "Published detail trace").click();
    await expect(node(page, "invoice", invoice.id)).toBeVisible();
    expect(graphReads).toHaveLength(2);
  } finally {
    for (const { path, revision } of publications)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
});
