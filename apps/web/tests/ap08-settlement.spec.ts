import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  customerDetailStudioView,
  customerQuickStudioView,
} from "../../../packages/studio/src/sales-customer";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_SETTLEMENT !== "1" || !existsSync(SEED),
  "needs the isolated AP08.22 fixture",
);

async function issuedReceivable(page: Page) {
  const { api, issuerId } = fixture();
  const finance = api.replace(/\/sales$/u, "");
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
  );
  expect(revenue?.id).toBeTruthy();
  const { deliveries, lineId, order } = await createDeliveries(page, [4], {
    unitNet: "25.00",
  });
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      deliveryId: deliveries[0]!.id,
      currency: "EUR",
      requestId: randomUUID(),
      lines: [{ lineId, quantity: 4 }],
    }),
  );
  const path = `${api}/invoice-drafts/${draft.id}`;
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
  const accounting = `${api}/invoices/${invoice.id}/accounting`;
  return {
    finance,
    invoice,
    order,
    async handoff() {
      const record = await body<{
        invoiceFinanceCategoryNeeds: { id: string }[];
      }>(await page.request.get(`${api}/records/invoice/${invoice.id}`));
      return await body<{ invoiceId: string }>(
        await mutate(page, accounting, {
          categories: Object.fromEntries(
            record.invoiceFinanceCategoryNeeds.map(({ id }) => [
              id,
              revenue!.id,
            ]),
          ),
        }),
      );
    },
  };
}

function settlement(page: Page) {
  return page.getByTestId("sales-invoice-settlement");
}

function section(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name, exact: true });
}

async function orderPayments(page: Page, orderId: string) {
  await page.goto(`${fixture().sales}/record?kind=order&id=${orderId}`);
  await section(page, "Payments").click();
}

async function customerInvoices(
  page: Page,
  label = "Documents",
  quick = false,
) {
  const { sales, customerId } = fixture();
  await page.goto(
    `${sales}/customers?${quick ? "quickCustomer" : "customer"}=${customerId}`,
  );
  const navigation = quick
    ? page
        .getByRole("tablist", { name: "Form tabs", exact: true })
        .getByRole("tab", { name: label, exact: true })
    : mode === "native"
      ? page.getByRole("button", { name: label, exact: true })
      : section(page, label);
  await navigation.click();
  await page
    .getByRole("combobox", { name: "Document type", exact: true })
    .selectOption("invoice");
}

test("records and reverses the linked payment in native Finance and refreshes all Sales records", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { finance, invoice, order, handoff } = await issuedReceivable(page);
  const salesInvoice = `${sales}/record?kind=invoice&id=${invoice.id}`;
  await page.goto(salesInvoice);
  await expect(settlement(page)).toBeVisible();
  await expect(settlement(page).getByTestId("sales-open-amount")).toHaveCount(
    0,
  );

  const { invoiceId } = await handoff();
  await page.goto(salesInvoice);
  await expect(settlement(page).getByTestId("sales-open-amount")).toContainText(
    /119[.,]00/u,
  );
  const financeLink = settlement(page).getByRole("link", {
    name: "Record payment in Finance",
    exact: true,
  });
  await expect(financeLink).toHaveAttribute(
    "href",
    new RegExp(`invoice=${invoiceId}$`, "u"),
  );
  const nativeHref = (await financeLink.getAttribute("href"))!;
  await financeLink.click();
  const detail = page.getByTestId("finance-invoice-detail");
  await expect(
    detail.getByRole("heading", { name: invoice.number, exact: true }),
  ).toBeVisible();
  await detail
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  const form = detail.getByRole("form", {
    name: "Record payment",
    exact: true,
  });
  const bank = (
    await body<{ items: { id: string; code: string }[] }>(
      await page.request.get(finance + "/accounts"),
    )
  ).items.find(({ code }) => code === "1000")!;
  await form.locator("#finance-payment-account").selectOption(bank.id);
  await form.locator("#finance-payment-date").fill("2026-12-12");
  await form.locator("#finance-payment-amount").fill("40.00");
  await form.locator("#finance-payment-allocation-0").fill("40.00");
  const recorded = responseFor(page, finance + "/payments", "POST");
  await form
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  const result = await recorded;
  const { paymentId } = await body<{ paymentId: string }>(result);
  expect(result.request().postDataJSON()).toMatchObject({
    amountMicros: "40000000",
    allocations: [{ invoiceId, amountMicros: "40000000" }],
  });

  await page.goto(salesInvoice);
  await expect(settlement(page).getByTestId("sales-open-amount")).toContainText(
    /79[.,]00/u,
  );
  await expect(
    settlement(page).getByTestId("sales-invoice-payment-history"),
  ).toContainText(/40[.,]00/u);
  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      settlement(page).getByTestId("sales-open-amount"),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await orderPayments(page, order.id);
  await expect(settlement(page).getByTestId("sales-open-amount")).toContainText(
    /79[.,]00/u,
  );
  await customerInvoices(page);
  const customerInvoice = page
    .getByTestId("partner-sales-history-table")
    .getByRole("row")
    .filter({
      has: page.getByRole("rowheader", { name: invoice.number, exact: true }),
    });
  await expect(customerInvoice.getByTestId("sales-open-amount")).toContainText(
    /79[.,]00/u,
  );

  await page.goto(nativeHref);
  await detail
    .getByRole("button", { name: "Void payment", exact: true })
    .click();
  const correction = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Void this payment?", exact: true }),
  });
  await correction
    .getByRole("textbox", { name: /^Reason/u })
    .fill("Synthetic AP08.22 reversal");
  const reversed = responseFor(
    page,
    `${finance}/payments/${paymentId}/void`,
    "POST",
  );
  await correction
    .getByRole("button", { name: "Void payment", exact: true })
    .click();
  await body(await reversed);
  await page.goto(salesInvoice);
  await expect(settlement(page).getByTestId("sales-open-amount")).toContainText(
    /119[.,]00/u,
  );
  const history = settlement(page).getByTestId("sales-invoice-payment-history");
  await expect(history).toContainText(/40[.,]00/u);
  await expect(history).toContainText(/reversed|voided/iu);

  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const baseURL = new URL(page.url()).origin;
  const roles = api.replace(/\/finance\/sales$/u, "") + `/members/${editor.id}`;
  const context = await browser.newContext({ baseURL });
  try {
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: "none" } },
        "PUT",
      ),
    );
    const seller = await context.newPage();
    await signIn(seller, editor);
    await seller.goto(salesInvoice);
    await expect(settlement(seller)).toContainText(
      "Payment information unavailable",
    );
    await expect(
      settlement(seller).getByTestId("sales-open-amount"),
    ).toHaveCount(0);
    await expect(settlement(seller).getByRole("link")).toHaveCount(0);
    const record = await body<{ settlement: unknown }>(
      await seller.request.get(`${api}/records/invoice/${invoice.id}`),
    );
    expect(record.settlement).toEqual({
      status: "unavailable",
      canRecordPayment: false,
    });
    expect(
      (await seller.request.get(`${finance}/invoices/${invoiceId}`)).status(),
    ).toBe(404);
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

test("renders all registered payment projections after publish, profile activation and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { invoice, order, handoff } = await issuedReceivable(page);
  await handoff();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const published: { path: string; revision: number }[] = [];
  let profile: { path: string; revision: number } | undefined;
  const views: StudioProfileView[] = [];
  const variants = [
    {
      definition: salesInvoiceDetailStudioView,
      binding: "sales.invoice.settlement",
      title: "Overview",
      async open(title: string) {
        await page.goto(`${sales}/record?kind=invoice&id=${invoice.id}`);
        await section(page, title).click();
      },
    },
    {
      definition: salesInvoiceQuickStudioView,
      binding: "sales.invoice.settlement",
      title: "Overview",
      async open(title: string) {
        await page.goto(`${sales}/invoices`);
        await page
          .getByRole("searchbox", { name: "Search invoices" })
          .fill(invoice.number);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page
          .getByTestId("sales-invoices-table")
          .getByRole("button", { name: invoice.number, exact: true })
          .click();
        await page
          .getByTestId("sales-invoice-quick")
          .getByRole("tab", { name: title, exact: true })
          .click();
      },
    },
    {
      definition: salesOrderDetailStudioView,
      binding: "sales.order.payments",
      title: "Payments",
      async open(title: string) {
        await page.goto(`${sales}/record?kind=order&id=${order.id}`);
        await section(page, title).click();
      },
    },
    {
      definition: salesOrderQuickStudioView,
      binding: "sales.order.payments",
      title: "Payments",
      async open(title: string) {
        await page.goto(`${sales}/orders`);
        await page
          .getByRole("searchbox", { name: "Search orders" })
          .fill(order.externalKey);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page
          .getByTestId("sales-orders-table")
          .getByRole("button", { name: order.externalKey, exact: true })
          .click();
        await page.getByRole("tab", { name: title, exact: true }).click();
      },
    },
    {
      definition: customerDetailStudioView,
      binding: "sales.customer.sales-history",
      title: "Documents",
      open: (title: string) => customerInvoices(page, title),
    },
    {
      definition: customerQuickStudioView,
      binding: "sales.customer.sales-history",
      title: "Documents",
      open: (title: string) => customerInvoices(page, title, true),
    },
  ];
  async function verify(mark = "") {
    for (const { title, open } of variants) {
      await open(mark + title);
      const amounts = settlement(page).getByTestId("sales-open-amount");
      await expect(
        amounts.filter({ hasText: /119[.,]00/u }).first(),
      ).toBeVisible();
    }
  }
  await verify();
  try {
    for (const { definition, binding, title } of variants) {
      const configuration = structuredClone(definition.standardLayout);
      const placement = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) =>
          node.kind === "registered" && node.componentId === binding,
      );
      const sectionNode = placement?.ancestors.find(
        ({ kind }) => kind === "navItem" || kind === "tab",
      );
      if (
        !sectionNode ||
        (sectionNode.kind !== "navItem" && sectionNode.kind !== "tab")
      )
        throw new Error(`Missing registered placement in ${definition.key}`);
      sectionNode.title = "Ledger " + title;
      const path = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path, revision: active.revision });
      sectionNode.title = "Profile " + title;
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Ledger ");
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, `${projectApi}/studio/profiles`, {
        document: {
          schemaVersion: 1,
          name: "Synthetic payment projections",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${projectApi}/studio/profiles/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: draft.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify("Profile ");
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify();

  const legacyView = salesInvoiceDetailStudioView;
  const legacyLayout = structuredClone(legacyView.standardLayout);
  const oldPlacement = [...walkStudioNodes(legacyLayout.nodes)].find(
    ({ node }) =>
      node.kind === "registered" &&
      node.componentId === "sales.invoice.settlement",
  );
  const oldContainer = oldPlacement?.ancestors.at(-1);
  if (!oldPlacement || !oldContainer)
    throw new Error("Missing invoice settlement placement");
  oldContainer.children = oldContainer.children.filter(
    ({ id }) => id !== oldPlacement.node.id,
  );
  const legacyPath = `${projectApi}/studio/views/${legacyView.key}`;
  const { revision } = await body<{ revision: number }>(
    await page.request.get(legacyPath),
  );
  const saved = await body<{ revision: number }>(
    await mutate(
      page,
      legacyPath + "/draft",
      {
        expectedRevision: revision,
        layout: legacyLayout,
      },
      "PUT",
    ),
  );
  const active = await body<{ revision: number }>(
    await mutate(page, legacyPath + "/publish", {
      expectedRevision: saved.revision,
    }),
  );
  try {
    await variants[0]!.open("Overview");
    await expect(
      settlement(page).getByTestId("sales-open-amount"),
    ).toContainText(/119[.,]00/u);
  } finally {
    await body(
      await mutate(page, legacyPath + "/restore-standard", {
        expectedRevision: active.revision,
      }),
    );
  }
});
