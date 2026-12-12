import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionInput,
  SalesInvoiceCorrectionPreview,
  SalesInvoiceCorrectionPreviewInput,
} from "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const date = "2026-12-12";
const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_CORRECTION !== "1" || !existsSync(SEED),
  "needs the isolated AP08.25 fixture",
);

async function paidInvoice(page: Page, amountMicros: string) {
  const { api, issuerId } = fixture();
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
  const { deliveries, lineId, article } = await createDeliveries(page, [5], {
    unitNet: "200.00",
  });
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      deliveryId: deliveries[0]!.id,
      currency: "EUR",
      requestId: randomUUID(),
      lines: [{ lineId, quantity: 5 }],
    }),
  );
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: date,
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", input),
  );
  expect(reviewed.totals.gross).toBe("1190.00");
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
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
  const { items: accounts } = await body<{
    items: { id: string; code: string }[];
  }>(await page.request.get(finance + "/accounts"));
  const accountId = accounts.find(({ code }) => code === "1000")!.id;
  const { paymentId } = await body<{ paymentId: string }>(
    await mutate(page, finance + "/payments", {
      direction: "incoming",
      accountId,
      date,
      currency: "EUR",
      amountMicros,
      allocations: [{ invoiceId, amountMicros }],
    }),
  );
  return {
    finance,
    invoice,
    invoiceId,
    article,
    paymentId,
    path: `${api}/invoices/${invoice.id}/corrections`,
    pdf: `${api}/invoices/${invoice.id}/pdf`,
  };
}

type Settlement = {
  status: string;
  openAmountMicros: string;
  allocations: {
    paymentId: string;
    amountMicros: string;
    voidedAt: string | null;
  }[];
};

async function archivedDigest(page: Page, path: string) {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  return createHash("sha256")
    .update(await response.body())
    .digest("hex");
}

test("corrects a partially paid invoice, preserves the payment and shows its usable customer credit", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { finance, invoice, invoiceId, article, path, pdf, paymentId } =
    await paidInvoice(page, "1000000000");
  const invoiceUrl = `${sales}/record?kind=invoice&id=${invoice.id}`;
  const originalDigest = await archivedDigest(page, pdf);
  expect(originalDigest).toBe(invoice.sha256);
  await page.goto(invoiceUrl);
  const record = page.getByTestId("sales-invoice-detail");
  await record
    .getByRole("button", { name: "Correct invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Correct invoice", exact: true }),
  });
  await dialog
    .getByLabel("Correction type", { exact: true })
    .selectOption("quantity");
  await dialog.getByLabel("Correction date", { exact: true }).fill(date);
  await dialog
    .getByLabel(/^Reason/u)
    .fill("Synthetic AP08.25 quantity correction");
  await dialog
    .getByLabel(`Correction quantity: ${article}`, { exact: true })
    .fill("1");

  const review = responseFor(page, path + "/preview", "POST");
  await dialog
    .getByRole("button", { name: "Review correction", exact: true })
    .click();
  expect(await body<SalesInvoiceCorrectionPreview>(await review)).toMatchObject(
    {
      netMicros: "200000000",
      taxMicros: "38000000",
      totalMicros: "238000000",
    },
  );
  await expect(
    dialog.getByTestId("sales-invoice-correction-preview"),
  ).toContainText(/238[.,]00/u);
  let retained: SalesInvoiceCorrection | undefined;
  let originalRequest: SalesInvoiceCorrectionInput | undefined;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (retained || route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      originalRequest = route
        .request()
        .postDataJSON() as SalesInvoiceCorrectionInput;
      retained = await body<SalesInvoiceCorrection>(await route.fetch());
      await route.fulfill({
        status: 502,
        json: { error: { code: "SYNTHETIC_REPLY_LOST" } },
      });
    },
  );
  await dialog
    .getByRole("button", { name: "Book correction", exact: true })
    .click();
  const retry = dialog.getByRole("button", {
    name: "Retry the same booking",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  expect(retained?.id).toBeTruthy();
  const booked = responseFor(page, path, "POST");
  await retry.click();
  const response = await booked;
  const correction = await body<SalesInvoiceCorrection>(response);
  expect(response.request().postDataJSON()).toEqual(originalRequest);
  expect(correction).toEqual(retained);
  expect(correction).toMatchObject({
    originalInvoiceId: invoice.id,
    kind: "quantity",
    taxTreatment: "original_tax",
    appliedAmountMicros: "190000000",
    customerCreditAmountMicros: "48000000",
    appliedCreditInvoiceId: expect.any(String),
    customerCreditInvoiceId: expect.any(String),
  });
  const projection = record.getByTestId("sales-invoice-corrections");
  await expect(projection).toContainText(correction.number);
  await expect(projection).toContainText(/48[.,]00/u);
  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      projection.getByTestId("sales-invoice-customer-credit"),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await archivedDigest(page, pdf)).toBe(originalDigest);
  const original = await body<Settlement>(
    await page.request.get(`${finance}/invoices/${invoiceId}`),
  );
  expect(original).toMatchObject({
    status: "paid",
    openAmountMicros: "0",
    allocations: [{ paymentId, amountMicros: "1000000000", voidedAt: null }],
  });
  const customerCredit = await body<Settlement>(
    await page.request.get(
      `${finance}/invoices/${correction.customerCreditInvoiceId}`,
    ),
  );
  expect(customerCredit).toMatchObject({
    status: "open",
    openAmountMicros: "48000000",
    allocations: [],
  });
  const link = projection.getByRole("link", {
    name: "Open credit in Finance",
    exact: true,
  });
  await expect(link).toHaveAttribute(
    "href",
    new RegExp(`invoice=${correction.customerCreditInvoiceId}$`, "u"),
  );
  await link.click();
  await expect(page.getByTestId("finance-invoice-detail")).toContainText(
    /48[.,]00/u,
  );
  await expect(
    page.getByTestId("finance-invoice-detail").getByRole("button", {
      name: "Void invoice",
      exact: true,
    }),
  ).toHaveCount(0);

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
    await seller.goto(invoiceUrl);
    const denied = seller.getByTestId("sales-invoice-detail");
    await expect(
      denied.getByRole("heading", { name: invoice.number, exact: true }),
    ).toBeVisible();
    await expect(
      denied.getByRole("button", { name: "Correct invoice", exact: true }),
    ).toHaveCount(0);
    await expect(denied.getByTestId("sales-invoice-corrections")).toHaveCount(
      0,
    );
    expect((await seller.request.get(path)).status()).toBe(404);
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

test("shows a paid-invoice correction in registered quick and detail layouts", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { invoice, path } = await paidInvoice(page, "1190000000");
  const { lines } = await body<{ lines: [{ positionId: string }] }>(
    await page.request.get(path),
  );
  const input: SalesInvoiceCorrectionPreviewInput = {
    kind: "value",
    taxTreatment: "original_tax",
    issueDate: date,
    reason: "Synthetic AP08.25 value correction",
    lines: [{ positionId: lines[0].positionId, netAmount: "200.00" }],
  };
  const review = await body<SalesInvoiceCorrectionPreview>(
    await mutate(page, path + "/preview", input),
  );
  const correction = await body<SalesInvoiceCorrection>(
    await mutate(page, path, {
      ...input,
      confirmed: true,
      requestId: randomUUID(),
      approvalHash: review.approvalHash,
    }),
  );
  expect(correction).toMatchObject({
    appliedAmountMicros: "0",
    appliedCreditInvoiceId: null,
    customerCreditAmountMicros: "238000000",
  });

  async function verify(label: string) {
    await page.goto(`${sales}/invoices`);
    await page
      .getByRole("searchbox", { name: "Search invoices" })
      .fill(invoice.number);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByTestId("sales-invoices-table")
      .getByRole("button", { name: invoice.number, exact: true })
      .click();
    const quick = page.getByTestId("sales-invoice-quick");
    await quick.getByRole("tab", { name: label, exact: true }).click();
    await expect(quick.getByTestId("sales-invoice-corrections")).toContainText(
      correction.number,
    );
    await page.goto(`${sales}/record?kind=invoice&id=${invoice.id}`);
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(page.getByTestId("sales-invoice-corrections")).toContainText(
      correction.number,
    );
  }

  await verify("Overview");
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const published: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;
  try {
    for (const definition of [
      salesInvoiceQuickStudioView,
      salesInvoiceDetailStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const placement = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "sales.invoice.corrections",
      );
      const section = placement?.ancestors.find(
        ({ kind }) => kind === "tab" || kind === "navItem",
      );
      if (!section)
        throw new Error(`Missing correction placement in ${definition.key}`);
      section.title = "Corrections overview";
      const url = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(url),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          url + "/draft",
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, url + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path: url, revision: active.revision });
      section.title = "Profile corrections";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Corrections overview");
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic correction layout",
          defaultForProject: true,
          views,
        },
      }),
    );
    const url = `${projectApi}/studio/profiles/${saved.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, url + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    profile = { path: url, revision: active.revision };
    await verify("Profile corrections");
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path: url, revision } of published)
      await body(
        await mutate(page, url + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify("Overview");

  const legacyView = salesInvoiceDetailStudioView;
  const legacyLayout = structuredClone(legacyView.standardLayout);
  const oldPlacement = [...walkStudioNodes(legacyLayout.nodes)].find(
    ({ node }) =>
      node.kind === "registered" &&
      node.componentId === "sales.invoice.corrections",
  );
  const oldContainer = oldPlacement?.ancestors.at(-1);
  if (!oldPlacement || !oldContainer)
    throw new Error("Missing correction placement");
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
    await verify("Overview");
  } finally {
    await body(
      await mutate(page, legacyPath + "/restore-standard", {
        expectedRevision: active.revision,
      }),
    );
  }
});
