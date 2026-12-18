import { expectSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionPreview,
} from "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesPartnerMetrics } from "../../../packages/schemas/src/sales-partner-history";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  customerDetailStudioView,
  customerQuickStudioView,
  customerStudioFieldIds,
} from "../../../packages/studio/src/sales-customer";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_SETTLEMENT !== "1" || !existsSync(SEED),
  "needs the isolated AP08.32 fixture",
);

const projectApi = () => fixture().api.replace(/\/finance\/sales$/u, "");
const totals = (page: Page) => page.getByTestId("sales-customer-metrics");
const documents = (page: Page) =>
  page.getByRole("region", { name: "Sales history", exact: true });

async function openCustomer(
  page: Page,
  quick: boolean,
  title = "Documents",
  showMetrics = true,
) {
  const { sales, customerId } = fixture();
  await page.goto(
    `${sales}/customers?${quick ? "quickCustomer" : "customer"}=${customerId}`,
  );
  await openDocuments(page, quick, title, showMetrics);
}

async function openDocuments(
  page: Page,
  quick: boolean,
  title: string,
  showMetrics = true,
) {
  const control = quick
    ? page.getByRole("tab", { name: title, exact: true })
    : mode !== "native"
      ? page
          .getByRole("navigation", { name: "Layout sections", exact: true })
          .getByRole("button", { name: title, exact: true })
      : page.getByRole("button", { name: title, exact: true });
  await control.press("Enter");
  if (quick) await expect(control).toHaveAttribute("aria-selected", "true");
  await expect(documents(page)).toBeVisible();
  if (showMetrics) await expect(totals(page)).toBeVisible();
  else await expect(totals(page)).toHaveCount(0);
}

async function nativeCustomerSales(page: Page) {
  const { api, customerId, issuerId } = fixture();
  const finance = projectApi() + "/finance";
  const { partnerId } = await body<{ partnerId: string }>(
    await page.request.get(projectApi() + "/sales/customers/" + customerId),
  );
  expect(partnerId).toBeTruthy();
  await body(await mutate(page, finance + "/setup", {}));
  await body(
    await mutate(page, finance + "/fx-rates", {
      date: "2026-12-12",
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
  const bank = (
    await body<{ items: { id: string; code: string }[] }>(
      await page.request.get(finance + "/accounts"),
    )
  ).items.find(({ code }) => code === "1000")!;
  const { deliveries, lineId, order } = await createDeliveries(page, [6, 4], {
    unitNet: "10.00",
  });
  await createDeliveries(page, [1], { currency: "USD", unitNet: "15.00" });
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      deliveryId: deliveries[0]!.id,
      deliveryIds: deliveries.map(({ id }) => id),
      requestId: randomUUID(),
      currency: "EUR",
      lines: deliveries.map(({ id }, index) => ({
        deliveryId: id,
        lineId,
        quantity: index === 0 ? 6 : 4,
      })),
    }),
  );
  const path = api + "/invoice-drafts/" + draft.id;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, path + "/issue-preview", input),
  );
  expect(reviewed.totals.gross).toBe("119.00");
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, path + "/issue", {
      ...input,
      confirmed: true,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
    }),
  );
  const record = await body<{ invoiceFinanceCategoryNeeds: { id: string }[] }>(
    await page.request.get(`${api}/records/invoice/${invoice.id}`),
  );
  const { invoiceId } = await body<{ invoiceId: string }>(
    await mutate(page, `${api}/invoices/${invoice.id}/accounting`, {
      categories: Object.fromEntries(
        record.invoiceFinanceCategoryNeeds.map(({ id }) => [id, revenue.id]),
      ),
    }),
  );
  await body(
    await mutate(page, finance + "/payments", {
      direction: "incoming",
      accountId: bank.id,
      date: input.issueDate,
      currency: "EUR",
      amountMicros: "40000000",
      allocations: [{ invoiceId, amountMicros: "40000000" }],
    }),
  );
  return { order, invoice, invoiceId, partnerId, finance };
}

async function searchDocuments(page: Page, value: string) {
  const history = documents(page);
  await history
    .getByRole("searchbox", { name: "Search sales documents" })
    .fill(value);
  await history.getByRole("button", { name: "Search", exact: true }).click();
}

test("finds an order during a customer call and returns from the invoice to the same selection", async ({
  page,
}, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, customerId } = fixture();
  const { order, invoice, partnerId } = await nativeCustomerSales(page);
  const metrics = await body<SalesPartnerMetrics>(
    await page.request.get(`${api}/partners/${partnerId}/metrics`),
  );
  expect(metrics.orderVolume).toEqual([
    { currency: "EUR", grossMicros: "119000000" },
    { currency: "USD", grossMicros: "17850000" },
  ]);
  expect(metrics.finance).toEqual([
    {
      currency: "EUR",
      bookedRevenueNetMicros: "100000000",
      openReceivableMicros: "79000000",
    },
  ]);

  await page.goto(`${sales}/customers`);
  const customerRow = page.getByRole("button", {
    name: "AP08 Position Customer",
    exact: true,
  });
  await expect(customerRow).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Name or customer number", exact: true })
    .fill("AP08 Position Customer");
  const filteredCustomers = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === projectApi() + "/sales/customers" &&
      new URL(response.url()).searchParams.get("q") ===
        "AP08 Position Customer",
  );
  await page
    .getByRole("button", { name: "Search", exact: true })
    .press("Enter");
  expect((await filteredCustomers).ok()).toBe(true);
  await customerRow.press("Enter");
  const customerQuick = page.getByRole("region", {
    name: "Customer quick edit",
  });
  const divider = page.getByRole("separator", { name: "Resize quick details" });
  await expect(divider).toBeVisible();
  await divider.press("Home");
  const originalHeight = Number(await divider.getAttribute("aria-valuenow"));
  await divider.press("ArrowUp");
  const resizedHeight = String(originalHeight + 24);
  await expect(divider).toHaveAttribute("aria-valuenow", resizedHeight);
  await customerQuick
    .getByRole("button", { name: "Collapse quick details" })
    .click();
  await expect(divider).toHaveCount(0);
  await customerQuick
    .getByRole("button", { name: "Expand quick details" })
    .click();
  await expect(divider).toHaveAttribute("aria-valuenow", resizedHeight);
  // Leave the pane tall enough to capture an actual window offset.
  await divider.press("End");

  await page.setViewportSize({ width: 1440, height: 480 });
  const fullCustomer = customerQuick.getByRole("button", {
    name: "Full record",
  });
  await expect(fullCustomer).toBeEnabled();
  await fullCustomer.focus();
  const listTop = await page.evaluate(() => {
    window.scrollTo(0, 100);
    return window.scrollY;
  });
  expect(listTop).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "AP08 Position Customer" }),
  ).toBeFocused();
  const backToList = page.getByRole("button", {
    name: "Back to list",
    exact: true,
  });
  await backToList.focus();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.keyboard.press("Enter");
  await expect(customerRow).toBeFocused();
  await expect(customerRow).toHaveAttribute("aria-current", "true");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(listTop);
  await expect(divider).toHaveAttribute(
    "aria-valuenow",
    (await divider.getAttribute("aria-valuemax"))!,
  );
  await divider.press("Home");
  await divider.press("ArrowUp");
  await page.setViewportSize({ width: 1440, height: 900 });

  await openDocuments(page, true, "Documents");
  if (mode !== "studio") {
    await expect(
      page.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
  const history = documents(page);
  const table = history.getByTestId("partner-sales-history-table");
  const invoiceRow = table.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: invoice.number, exact: true }),
  });
  const settlement = invoiceRow.getByTestId("sales-invoice-settlement");
  const amounts = settlement.locator("dd");
  await expect(amounts).toHaveText([/119[.,]00.+EUR/u, /79[.,]00.+EUR/u]);
  const invoiceAction = invoiceRow.getByRole("link", {
    name: `Open invoice ${invoice.number}`,
    exact: true,
  });
  await expect(invoiceAction).toBeVisible();
  const geometry = await invoiceRow.evaluate((row) => {
    const tableViewport = row.closest(".table-wrap");
    const action = row.querySelector("td:last-child a");
    if (!tableViewport || !action) throw new Error("Missing invoice action");
    const viewport = tableViewport.getBoundingClientRect();
    const link = action.getBoundingClientRect();
    return {
      tableOverflow: tableViewport.scrollWidth - tableViewport.clientWidth,
      actionFits: link.left >= viewport.left && link.right <= viewport.right,
    };
  });
  expect(geometry.tableOverflow).toBeLessThanOrEqual(1);
  expect(geometry.actionFits).toBe(true);
  for (const amount of await amounts.all()) {
    expect(
      await amount.evaluate((element) => {
        const text = document.createRange();
        text.selectNodeContents(element);
        return new Set(Array.from(text.getClientRects(), ({ top }) => top))
          .size;
      }),
    ).toBe(1);
  }
  await invoiceRow.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("customer-sales-invoice-desktop.png"),
    animations: "disabled",
  });
  await expect(totals(page).getByTestId("customer-order-volume")).toHaveText([
    /119[.,]00.+EUR/u,
    /17[.,]85.+USD/u,
  ]);
  await expect(
    totals(page).getByTestId("customer-booked-revenue"),
  ).toContainText(/100[.,]00/u);
  await expect(
    totals(page).getByTestId("customer-open-receivables"),
  ).toContainText(/79[.,]00/u);

  for (const width of [320, 390, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      history.getByRole("combobox", { name: "Document type" }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (width === 390) {
      await totals(page).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath("customer-sales-mobile.png"),
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await history
    .getByRole("combobox", { name: "Document type" })
    .selectOption("order");
  await searchDocuments(page, order.externalKey);
  await expect(table.getByRole("rowheader")).toHaveCount(1);
  await history
    .getByRole("button", { name: `Inspect order ${order.externalKey}` })
    .click();
  const quickOrder = history.getByTestId("sales-order-quick");
  await expect(quickOrder).toBeVisible();
  const orderDocuments = quickOrder
    .getByRole("tab", { name: "Documents", exact: true })
    .or(quickOrder.getByRole("button", { name: "Documents", exact: true }));
  await orderDocuments.press("Enter");
  const linkedInvoice = quickOrder.getByRole("link", {
    name: `Invoice ${invoice.number}`,
    exact: true,
  });
  await linkedInvoice.press("Enter");
  await expect(page.getByTestId("sales-open-amount")).toContainText(
    /79[.,]00/u,
  );
  await page
    .getByRole("link", { name: "Back to customer sales" })
    .press("Enter");
  await expect(
    history.getByRole("combobox", { name: "Document type" }),
  ).toHaveValue("order");
  await expect(
    history.getByRole("searchbox", { name: "Search sales documents" }),
  ).toHaveValue(order.externalKey);
  await expect(quickOrder).toBeVisible();

  await history
    .getByRole("combobox", { name: "Document type" })
    .selectOption("invoice");
  await searchDocuments(page, invoice.number);
  const openInvoice = history.getByRole("link", {
    name: `Open invoice ${invoice.number}`,
  });
  await openInvoice.press("Enter");
  await expect(page.getByTestId("sales-open-amount")).toContainText(
    /79[.,]00/u,
  );
  await page
    .getByRole("link", { name: "Back to customer sales" })
    .press("Enter");
  await expect(page).toHaveURL(new RegExp(`quickCustomer=${customerId}`, "u"));
  await expect(
    page.getByRole("searchbox", {
      name: "Name or customer number",
      exact: true,
    }),
  ).toHaveValue("AP08 Position Customer");

  await expect(
    history.getByRole("combobox", { name: "Document type" }),
  ).toHaveValue("invoice");
  await expect(
    history.getByRole("searchbox", { name: "Search sales documents" }),
  ).toHaveValue(invoice.number);
  await expect(openInvoice).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("customer-sales-return.png"),
  });

  const correctionPath = `${api}/invoices/${invoice.id}/corrections`;
  const { lines } = await body<{ lines: [{ positionId: string }] }>(
    await page.request.get(correctionPath),
  );
  const correctionInput = {
    kind: "value",
    taxTreatment: "original_tax",
    issueDate: "2026-12-12",
    reason: "Synthetic customer sales correction",
    lines: [{ positionId: lines[0].positionId, netAmount: "10.00" }],
  };
  const reviewed = await body<SalesInvoiceCorrectionPreview>(
    await mutate(page, correctionPath + "/preview", correctionInput),
  );
  const correction = await body<SalesInvoiceCorrection>(
    await mutate(page, correctionPath, {
      ...correctionInput,
      confirmed: true,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
    }),
  );
  expect(
    (
      await body<SalesPartnerMetrics>(
        await page.request.get(`${api}/partners/${partnerId}/metrics`),
      )
    ).finance,
  ).toEqual([
    {
      currency: "EUR",
      bookedRevenueNetMicros: "90000000",
      openReceivableMicros: "67100000",
    },
  ]);
  await openCustomer(page, true);
  await history
    .getByRole("combobox", { name: "Document type" })
    .selectOption("correction");
  await searchDocuments(page, invoice.number);
  const openCorrection = history.getByRole("link", {
    name: `Open correction ${correction.number}`,
  });
  await openCorrection.press("Enter");
  await expect(
    page.getByTestId("sales-invoice-correction-detail"),
  ).toContainText(correction.number);
  await page
    .getByRole("link", { name: "Back to customer sales" })
    .press("Enter");

  await expect(openCorrection).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Create offer", exact: true }),
  ).toHaveAttribute("href", new RegExp(`customer=${customerId}`, "u"));
  await page
    .getByRole("button", { name: "New order", exact: true })
    .press("Enter");
  const draft = page.getByTestId("sales-order-draft");
  await expect(draft).toBeVisible();
  await expectSalesCustomer(
    draft.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await openCustomer(page, true);
  await page
    .getByRole("link", { name: "Create offer", exact: true })
    .press("Enter");
  await expectSalesCustomer(
    page.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
});

test("finds an order draft by both references in customer history", async ({ page }) => {
  await signIn(page);
  const { api, customerId } = fixture();
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "Synthetic draft history",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic draft reference history",
          quantity: 1,
          unit: "h",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  expect(draft.draftReference).toMatch(/^ENT-\d{4}-\d{6,}$/u);
  await openCustomer(page, true);
  const history = documents(page);
  await history.getByRole("combobox", { name: "Document type" }).selectOption("order");
  const order = history.getByRole("link", {
    name: `Open order ${draft.draftReference}`,
    exact: true,
  });
  for (const reference of [draft.reference, draft.draftReference!]) {
    const searched = page.waitForResponse((response) =>
      new URL(response.url()).searchParams.get("q") === reference && response.ok(),
    );
    await searchDocuments(page, reference);
    await searched;
    await expect(order).toBeVisible();
  }
  await order.click();
  await expect(page.getByTestId("sales-order-draft").getByRole("heading", {
    name: draft.draftReference,
    exact: true,
  })).toBeVisible();
});

test("enforces independent Sales, Finance and CRM rights in the customer record", async ({
  page,
  browser,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  const { api, sales, customerId } = fixture();
  const { invoice, invoiceId, partnerId, finance } =
    await nativeCustomerSales(page);
  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const member = `${projectApi()}/members/${editor.id}`;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  const setRights = async (moduleRoles: Record<string, string | null>) => {
    await body(
      await mutate(page, member, { role: "editor", moduleRoles }, "PUT"),
    );
  };
  try {
    await setRights({ finance: "none", crm: "none" });
    const seller = await context.newPage();
    await signIn(seller, editor);
    await openCustomer(seller, false);
    await expect(
      totals(seller)
        .getByTestId("customer-order-volume")
        .filter({ hasText: "EUR" }),
    ).toBeVisible();
    await expect(
      totals(seller).getByTestId("customer-booked-revenue"),
    ).toHaveCount(0);
    await expect(
      totals(seller).getByTestId("customer-open-receivables"),
    ).toHaveCount(0);
    await expect(
      seller.getByRole("link", { name: "Open business partner" }),
    ).toHaveCount(0);
    await expect(
      documents(seller).getByRole("option", { name: "Corrections" }),
    ).toHaveCount(0);
    await expect(
      documents(seller).getByRole("columnheader", { name: "Payment status" }),
    ).toHaveCount(0);
    await expect(
      documents(seller).getByTestId("sales-invoice-settlement"),
    ).toHaveCount(0);
    const metrics = await body<SalesPartnerMetrics>(
      await seller.request.get(`${api}/partners/${partnerId}/metrics`),
    );
    expect(metrics).not.toHaveProperty("finance");
    const partner = `${projectApi()}/crm/partners/${partnerId}`;
    expect((await seller.request.get(partner)).status()).toBe(404);
    await documents(seller)
      .getByRole("link", { name: `Open invoice ${invoice.number}` })
      .click();
    await expect(seller.getByTestId("sales-open-amount")).toHaveCount(0);
    expect(
      (await seller.request.get(`${finance}/invoices/${invoiceId}`)).status(),
    ).toBe(404);

    await setRights({ sales: "none", crm: null, finance: null });
    expect((await seller.request.get(partner)).status()).toBe(200);
    await seller.goto(`${sales}/customers?customer=${customerId}`);
    expect(
      (
        await seller.request.get(
          `${api}/partners/${partnerId}/history?kind=all`,
        )
      ).status(),
    ).toBe(404);
    expect(
      (
        await seller.request.get(`${api}/partners/${partnerId}/metrics`)
      ).status(),
    ).toBe(404);
    expect(
      (
        await seller.request.get(`${api}/records/invoice/${invoice.id}`)
      ).status(),
    ).toBe(404);
    expect(
      (await seller.request.get(`${finance}/invoices/${invoiceId}`)).status(),
    ).toBe(200);
  } finally {
    await context.close();
    await setRights({ sales: null, finance: null, crm: null });
  }
});

test("renders live metrics and native history in published and profiled customer layouts", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const published: { path: string; revision: number }[] = [];
  let profile: { path: string; revision: number } | undefined;
  const views: StudioProfileView[] = [];
  await openCustomer(page, false);
  await openCustomer(page, true);
  try {
    for (const definition of [
      customerDetailStudioView,
      customerQuickStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const placements = [...walkStudioNodes(configuration.nodes)];
      const history = placements.find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "sales.customer.sales-history",
      );
      const section = history?.ancestors.find(
        ({ kind }) => kind === "tab" || kind === "navItem",
      );
      if (!section || (section.kind !== "tab" && section.kind !== "navItem")) {
        throw new Error(
          `Missing customer history section in ${definition.key}`,
        );
      }
      section.title = "Published documents";
      // Exercise layouts published before the metrics binding was introduced.
      const legacy = structuredClone(configuration);
      const metrics = [...walkStudioNodes(legacy.nodes)].find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "sales.customer.sales-metrics",
      );
      if (!metrics)
        throw new Error(`Missing customer metrics in ${definition.key}`);
      const parent = metrics.ancestors.at(-1);
      if (!parent || !("children" in parent))
        throw new Error("Missing metrics parent");
      parent.children = parent.children.filter(
        ({ id }) => id !== metrics.node.id,
      );
      const path = `${projectApi()}/studio/views/${definition.key}`;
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
      published.push({ path, revision: active.revision });
      section.title = "Profile documents";
      if (definition.key === customerQuickStudioView.key) {
        const profileMetrics = placements.find(
          ({ node }) =>
            node.kind === "registered" &&
            node.componentId === "sales.customer.sales-metrics",
        );
        if (profileMetrics?.node.kind !== "registered")
          throw new Error("Missing profile metrics placement");
        profileMetrics.node.rule = {
          op: "eq",
          sourceId: customerStudioFieldIds.active,
          value: false,
        };
      }
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await openCustomer(page, false, "Published documents", false);
    await openCustomer(page, true, "Published documents", false);
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, projectApi() + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic customer sales",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${projectApi()}/studio/profiles/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: draft.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await openCustomer(page, false, "Profile documents");
    await openCustomer(page, true, "Profile documents", false);
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of published) {
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
    }
  }
  await openCustomer(page, false);
  await openCustomer(page, true);
});
