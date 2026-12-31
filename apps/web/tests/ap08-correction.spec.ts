import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { LogisticsReturnDetail } from "../../../packages/schemas/src/logistics-return";
import type { SalesDocumentFlow } from "../../../packages/schemas/src/sales-document-flow";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionContext,
  SalesInvoiceCorrectionInput,
  SalesInvoiceCorrectionPreview,
  SalesInvoiceCorrectionPreviewInput,
} from "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import { revealDocumentActions } from "./ap08-header-helpers";
import {
  body,
  createPaidIssuedInvoice,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import {
  bookFixtureShipment,
  makeReturn,
  recordReceipt,
  returnPath,
} from "./ap08-return-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const date = "2026-12-12";
const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_CORRECTION !== "1" || !existsSync(SEED),
  "needs the isolated AP08.25 fixture",
);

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
}, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { finance, invoice, invoiceId, article, path, pdf, paymentId } =
    await createPaidIssuedInvoice(page, "1000000000", date);
  const invoiceUrl = `${sales}/record?kind=invoice&id=${invoice.id}`;
  const originalDigest = await archivedDigest(page, pdf);
  expect(originalDigest).toBe(invoice.sha256);

  let originalReturn:
    | {
        record: LogisticsReturnDetail;
        orderId: string;
        deliveryId: string;
        logistics: string;
      }
    | undefined;
  if (process.env.E2E_AP08_RETURNS === "1") {
    const sale = await body<SalesRecord>(
      await page.request.get(`${api}/records/invoice/${invoice.id}`),
    );
    const allocation = sale.invoiceAllocations?.[0];
    if (!allocation?.deliveryId)
      throw new Error("Missing original invoice delivery");
    const logistics = sales.replace(/\/sales$/u, "/logistics");
    const shipment = await bookFixtureShipment(
      page,
      finance,
      allocation.deliveryId,
      allocation.orderLineId,
      5,
    );
    const source = { logistics, finance, shipment, article };
    const requested = await makeReturn(page, source, 1);
    expect(requested).toMatchObject({
      originShipmentId: shipment.id,
      state: "requested",
      lines: [
        {
          lineId: allocation.orderLineId,
          requestedQuantity: 1,
          receivedQuantity: 0,
        },
      ],
    });
    const receipt = await recordReceipt(page, source, requested.id);
    expect(receipt).toMatchObject({
      returnCaseId: requested.id,
      lines: [{ lineId: allocation.orderLineId, quantity: 1 }],
    });
    const returned = await body<LogisticsReturnDetail>(
      await page.request.get(`${finance}/returns/${requested.id}`),
    );
    expect(returned).toMatchObject({
      state: "received",
      lines: [{ requestedQuantity: 1, receivedQuantity: 1 }],
    });
    await expect(
      page
        .getByTestId("logistics-return-detail")
        .getByRole("heading", { name: requested.reference, exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("case-e-return-received-1440.png"),
      animations: "disabled",
    });
    expect(
      await body<SalesInvoiceCorrectionContext>(await page.request.get(path)),
    ).toMatchObject({ originalInvoiceId: invoice.id, corrections: [] });
    originalReturn = {
      record: returned,
      orderId: allocation.orderId,
      deliveryId: allocation.deliveryId,
      logistics,
    };
  }
  await page.goto(invoiceUrl);
  const record = page.getByTestId("sales-invoice-detail");
  await revealDocumentActions(record);
  await record
    .getByRole("button", { name: "Correct invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Correct invoice", exact: true }),
  });
  await dialog
    .getByLabel("Correction type", { exact: true })
    .selectOption("quantity");
  const correctionDate =
    originalReturn?.record.receivedAt?.slice(0, 10) ?? date;
  if (correctionDate !== date) {
    await body(
      await mutate(page, finance + "/fx-rates", {
        date: correctionDate,
        currency: "USD",
        perEur: "1.100000",
      }),
    );
  }
  await dialog
    .getByLabel("Correction date", { exact: true })
    .fill(correctionDate);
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
    issueDate: correctionDate,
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
  await page.screenshot({
    path: testInfo.outputPath("case-e-correction-balance-1440.png"),
    animations: "disabled",
  });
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

  if (originalReturn) {
    const { record: returned, orderId, deliveryId, logistics } = originalReturn;
    const flow = await body<SalesDocumentFlow>(
      await page.request.get(`${api}/orders/${orderId}/document-flow`),
    );
    expect(flow.edges.map(({ from, to }) => [from, to])).toEqual(
      expect.arrayContaining([
        [`delivery:${deliveryId}`, `invoice:${invoice.id}`],
        [`invoice:${invoice.id}`, `correction:${correction.id}`],
        [`invoice:${invoice.id}`, `payment:${paymentId}`],
      ]),
    );
    await page.goto(`${sales}/record?kind=order&id=${orderId}`);
    const tree = page.getByRole("navigation", { name: "Layout sections" });
    await tree.getByRole("button", { name: "Documents", exact: true }).click();
    const returnLink = page.getByRole("link", {
      name: `Return ${returned.reference}`,
      exact: true,
    });
    await expect(returnLink).toHaveAttribute(
      "href",
      returnPath(logistics, returned.id),
    );
    await tree
      .getByRole("button", { name: "Document flow", exact: true })
      .click();
    await page
      .locator(`[data-node-kind="correction"][data-node-id="${correction.id}"]`)
      .click();
    const open = page.getByTestId("sales-document-flow-open");
    await expect(open).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("case-e-order-document-flow-1440.png"),
      animations: "disabled",
    });
    await open.click();
    await expect(
      page
        .getByTestId("sales-invoice-correction-detail")
        .getByRole("heading", { name: correction.number, exact: true }),
    ).toBeFocused();
    expect(
      await body<LogisticsReturnDetail>(
        await page.request.get(`${finance}/returns/${returned.id}`),
      ),
    ).toEqual(returned);
  }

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
      denied.getByRole("button", {
        name: "Correct invoice",
        exact: true,
        includeHidden: true,
      }),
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
  const { invoice, path } = await createPaidIssuedInvoice(
    page,
    "1190000000",
    date,
  );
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
