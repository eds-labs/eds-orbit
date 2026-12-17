import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesDocumentAddressChoices } from "../../../packages/schemas/src/sales-document-addresses";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionPreview,
} from "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type {
  SalesXRechnungArtifact,
  SalesXRechnungView,
} from "../../../packages/schemas/src/sales-xrechnung";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const date = "2026-12-12";
const xrechnung = {
  buyerReference: "TEST-EINKAUF-01",
  issuerEmail: "seller@example.invalid",
  buyerEmail: "buyer@example.invalid",
  issuerContactName: "Synthetic Seller Accounts",
  issuerContactPhone: "+49 30 555 0100",
  paymentIban: "DE79000000001234567890",
};

test.skip(
  !mode || process.env.E2E_AP08_XRECHNUNG !== "1" || !existsSync(SEED),
  "needs the isolated AP08.37 XRechnung fixture and official KoSIT validator",
);

function digest(content: Buffer) {
  return createHash("sha256").update(content).digest("hex");
}

function xrechnungBase(invoiceId: string) {
  return `${fixture().api}/invoices/${invoiceId}/xrechnung`;
}

function invoiceRecordHref(invoiceId: string) {
  return `${fixture().sales}/record?kind=invoice&id=${invoiceId}`;
}

async function draftForPilot(page: Page) {
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const finance = projectApi + "/finance";
  await body(await mutate(page, `${finance}/setup`, {}));
  await body(
    await mutate(page, `${finance}/fx-rates`, {
      date,
      currency: "USD",
      perEur: "1.100000",
    }),
  );
  const { items } = await body<{
    items: { id: string; kind: string; name: string }[];
  }>(await page.request.get(`${finance}/categories`));
  const revenue = items.find(
    ({ kind, name }) => kind === "income" && name === "Revenue",
  );
  if (!revenue) throw new Error("Missing synthetic revenue category");

  const article = "Synthetic AP08 XRechnung goods " + randomUUID().slice(0, 8);
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${projectApi}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 XRechnung Store",
    }),
  );
  await body(
    await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 10,
      reason: "Synthetic XRechnung sale stock",
    }),
  );
  const addresses = await body<SalesDocumentAddressChoices>(
    await page.request.get(`${api}/offer-addresses?customerId=${customerId}`),
  );
  const address = addresses.items.find((item) => item.kind === "billing");
  if (!address) throw new Error("Missing synthetic German billing address");

  const offer = await body<{ id: string }>(
    await mutate(page, `${api}/offers`, {
      customerId,
      externalKey: randomUUID(),
      lifecycle: "draft",
      revision: 1,
      addressSelection: { version: addresses.version, billing: address.id },
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        destination: { kind: "delivery", country: "DE" },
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
  await body(await mutate(page, offerPath + "/release", { confirmed: true }));
  await body(await mutate(page, offerPath + "/accept", { confirmed: true }));
  const order = await body<{ id: string; lines: [{ id: string }] }>(
    await mutate(page, offerPath + "/order", {}),
  );
  const lineId = order.lines[0].id;
  const lines = [{ lineId, quantity: 10 }];
  const orderPath = `${api}/orders/${order.id}`;
  await body(
    await mutate(page, orderPath + "/reserve", {
      externalKey: randomUUID(),
      lines,
    }),
  );
  const delivery = await body<{ id: string }>(
    await mutate(page, orderPath + "/deliver", {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines,
    }),
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      deliveryId: delivery.id,
      currency: "EUR",
      requestId: randomUUID(),
      lines,
    }),
  );
  return { draft, article, revenueId: revenue.id };
}

async function issueFromApi(page: Page, draft: SalesInvoiceDraft) {
  const { api, issuerId } = fixture();
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: date,
    dueDate: "2027-01-11",
    xrechnung,
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", input),
  );
  return body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
      ...input,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
      confirmed: true,
    }),
  );
}

async function issueFromDialog(page: Page, draft: SalesInvoiceDraft) {
  const { api, sales, issuerId } = fixture();
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
  await page
    .getByTestId("sales-invoice-draft")
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: /issuer/iu })
    .selectOption(issuerId);
  await dialog.getByLabel("Issue date", { exact: true }).fill(date);
  await dialog.getByLabel(/^Due date/u).fill("2027-01-11");
  await dialog
    .getByLabel("Prepare synthetic XRechnung", { exact: true })
    .check();
  const fields = dialog.getByTestId("sales-xrechnung-inputs");
  for (const [field, value] of Object.entries(xrechnung)) {
    await fields.locator(`input[name="${field}"]`).fill(value);
  }
  const preview = responseFor(page, draftPath + "/issue-preview", "POST");
  await dialog.getByRole("button", { name: "Preview issuance" }).click();
  expect(await body<SalesInvoiceIssuePreview>(await preview)).toMatchObject({
    xrechnung,
    totals: { net: "1000.00", tax: "190.00", gross: "1190.00" },
  });
  await expect(
    dialog.getByTestId("sales-xrechnung-issue-preview"),
  ).toContainText(xrechnung.buyerReference);
  const issued = responseFor(page, draftPath + "/issue", "POST");
  await dialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  return body<SalesInvoiceIssueReceipt>(await issued);
}

async function bookCorrection(
  page: Page,
  invoice: SalesInvoiceIssueReceipt,
  article: string,
  revenueId: string,
) {
  const { api } = fixture();
  const record = await body<{ invoiceFinanceCategoryNeeds: { id: string }[] }>(
    await page.request.get(`${api}/records/invoice/${invoice.id}`),
  );
  await body(
    await mutate(page, `${api}/invoices/${invoice.id}/accounting`, {
      categories: Object.fromEntries(
        record.invoiceFinanceCategoryNeeds.map(({ id }) => [id, revenueId]),
      ),
    }),
  );
  const invoiceUrl = invoiceRecordHref(invoice.id);
  await page.goto(invoiceUrl);
  const detail = page.getByTestId("sales-invoice-detail");
  await revealDocumentActions(detail);
  await detail
    .getByRole("button", { name: "Correct invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Correct invoice",
    exact: true,
  });
  await dialog
    .getByLabel("Correction type", { exact: true })
    .selectOption("quantity");
  await dialog.getByLabel("Correction date", { exact: true }).fill(date);
  await dialog
    .getByLabel(/^Reason/u)
    .fill("Synthetic AP08.37 quantity correction");
  await dialog
    .getByLabel(`Correction quantity: ${article}`, { exact: true })
    .fill("2");

  const path = `${api}/invoices/${invoice.id}/corrections`;
  const preview = responseFor(page, path + "/preview", "POST");
  await dialog
    .getByRole("button", { name: "Review correction", exact: true })
    .click();
  expect(
    await body<SalesInvoiceCorrectionPreview>(await preview),
  ).toMatchObject({
    netMicros: "200000000",
    taxMicros: "38000000",
    totalMicros: "238000000",
  });
  const result = responseFor(page, path, "POST");
  await dialog
    .getByRole("button", { name: "Book correction", exact: true })
    .click();
  const correction = await body<SalesInvoiceCorrection>(await result);
  await expect(detail.getByTestId("sales-invoice-corrections")).toContainText(
    correction.number,
  );
  return correction;
}

async function downloadXml(page: Page, path: string, hash: string) {
  const response = await page.request.get(path);
  expect(response.status(), await response.text()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/xml/u);
  expect(response.headers()["content-disposition"]).toMatch(/^attachment;/u);
  const bytes = await response.body();
  expect(digest(bytes)).toBe(hash);
  return bytes;
}

test("issues the synthetic XRechnung invoice and correction through the native workflow", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api } = fixture();
  const { draft, article, revenueId } = await draftForPilot(page);
  const invoice = await issueFromDialog(page, draft);
  const invoiceUrl = invoiceRecordHref(invoice.id);
  const invoicePdf = `${api}/invoices/${invoice.id}/pdf`;
  const pdfBefore = await page.request.get(invoicePdf);
  expect(pdfBefore.status()).toBe(200);
  const originalPdf = await pdfBefore.body();
  expect(digest(originalPdf)).toBe(invoice.sha256);
  const correction = await bookCorrection(page, invoice, article, revenueId);
  const base = xrechnungBase(invoice.id);
  const stateBefore = await body<SalesXRechnungView>(
    await page.request.get(base),
  );
  expect(stateBefore).toMatchObject({
    active: true,
    invoice: { documentId: invoice.id, status: "not_exported" },
    corrections: [{ documentId: correction.id, status: "not_exported" }],
  });

  async function exportInDialog(kind: "invoice" | "correction", id: string) {
    if (kind === "invoice") await revealDocumentActions(page);
    await page.getByTestId(`sales-xrechnung-open-${kind}`).click();
    const modal = page.getByRole("dialog");
    const path = `${base}/${kind}/${id}`;
    const status = modal.getByTestId("sales-xrechnung-document-status");
    await expect(status).toHaveAttribute(
      "data-xrechnung-status",
      "not_exported",
    );
    const exported = responseFor(page, path, "POST");
    await modal.getByTestId("sales-xrechnung-export").click();
    const receipt = await body<SalesXRechnungArtifact>(await exported);
    expect(receipt).toMatchObject({
      kind,
      documentId: id,
      status: "valid",
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    await expect(status).toHaveAttribute("data-xrechnung-status", "valid");
    const downloadLink = modal.getByTestId("sales-xrechnung-xml");
    await expect(downloadLink).toHaveAttribute("href", path + "/xml");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      downloadLink.click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.xml$/u);
    const archived = await downloadXml(page, path + "/xml", receipt.sha256!);
    expect(readFileSync(await download.path())).toEqual(archived);
    expect(
      await body<SalesXRechnungArtifact>(await mutate(page, path, {})),
    ).toEqual(receipt);
    expect(await downloadXml(page, path + "/xml", receipt.sha256!)).toEqual(
      archived,
    );
    if (kind === "correction") {
      for (const width of [320, 390, 759, 761, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(status).toBeVisible();
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width + 1);
        if (width === 390)
          await page.screenshot({
            path: testInfo.outputPath("xrechnung-correction-mobile.png"),
          });
      }
    }
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    return archived.toString("utf8");
  }

  const invoiceXml = await exportInDialog("invoice", invoice.id);
  expect(invoiceXml).toContain(
    "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  );
  expect(invoiceXml).toMatch(
    /<cbc:PayableAmount currencyID="EUR">1190\.00<\/cbc:PayableAmount>/u,
  );
  expect(invoiceXml).toContain(xrechnung.buyerReference);
  expect(invoiceXml).toContain("14 Synthetic Accounts Avenue");

  await page.goto(`${invoiceUrl}&correction=${correction.id}`);
  const correctionXml = await exportInDialog("correction", correction.id);
  expect(correctionXml).toContain(
    "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  );
  expect(correctionXml).toMatch(
    /<cbc:PayableAmount currencyID="EUR">238\.00<\/cbc:PayableAmount>/u,
  );
  expect(correctionXml).toContain(`<cbc:ID>${invoice.number}</cbc:ID>`);
  expect(correctionXml).toContain(`<cbc:ID>${correction.number}</cbc:ID>`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(invoiceUrl);
  expect(await (await page.request.get(invoicePdf)).body()).toEqual(
    originalPdf,
  );
  const persisted = await body<SalesXRechnungView>(
    await page.request.get(base),
  );
  expect(persisted).toMatchObject({
    invoice: { status: "valid" },
    corrections: [{ status: "valid" }],
  });
  if (mode !== "studio") {
    await expect(
      page.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
    return;
  }

  await page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: "Overview", exact: true })
    .press("Enter");
  const projection = page.getByTestId("sales-xrechnung-studio-status");
  await expect(projection).toContainText(persisted.profile);
  await expect(projection).toContainText(correction.number);
  await expect(
    projection.locator('[data-xrechnung-status="valid"]'),
  ).toHaveCount(2);

  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const roles = api.replace(/\/finance\/sales$/u, "") + `/members/${editor.id}`;
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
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
    const limited = await body<SalesXRechnungView>(
      await seller.request.get(base),
    );
    expect(limited.invoice.status).toBe("valid");
    expect(limited.corrections).toEqual([]);
    const creditPath = `${base}/correction/${correction.id}`;
    expect((await seller.request.get(creditPath + "/xml")).status()).toBe(404);
    expect((await mutate(seller, creditPath, {})).status()).toBe(404);

    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { sales: "none" } },
        "PUT",
      ),
    );
    expect((await seller.request.get(base)).status()).toBe(404);
    expect(
      (await seller.request.get(`${base}/invoice/${invoice.id}/xml`)).status(),
    ).toBe(404);
  } finally {
    await context.close();
    await body(
      await mutate(
        page,
        roles,
        { role: "editor", moduleRoles: { finance: null, sales: null } },
        "PUT",
      ),
    );
  }
});

test("resolves XRechnung status in both Studio views through publication, profile and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { draft } = await draftForPilot(page);
  const invoice = await issueFromApi(page, draft);
  const base = xrechnungBase(invoice.id);
  const path = `${base}/invoice/${invoice.id}`;
  const verified = await body<SalesXRechnungArtifact>(
    await mutate(page, path, {}),
  );
  expect(verified.status).toBe("valid");

  async function verify(visible: boolean) {
    await page.goto(invoiceRecordHref(invoice.id));
    const detail = page.getByTestId("sales-invoice-detail");
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: "Overview", exact: true })
      .press("Enter");
    await expect(
      detail.getByTestId("sales-xrechnung-studio-status"),
    ).toHaveCount(visible ? 1 : 0);
    await revealDocumentActions(detail);
    await detail.getByTestId("sales-xrechnung-open-invoice").click();
    await expect(
      page.getByRole("dialog").getByTestId("sales-xrechnung-document-status"),
    ).toHaveAttribute("data-xrechnung-status", "valid");
    await page.keyboard.press("Escape");

    await page.goto(sales + "/invoices");
    await page
      .getByRole("searchbox", { name: "Search invoices" })
      .fill(invoice.number);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByTestId("sales-invoices-table")
      .getByRole("button", { name: invoice.number, exact: true })
      .press("Enter");
    const quick = page.getByTestId("sales-invoice-quick");
    await quick
      .getByRole("tab", { name: "Overview", exact: true })
      .press("Enter");
    await expect(
      quick.getByTestId("sales-xrechnung-studio-status"),
    ).toHaveCount(visible ? 1 : 0);
    await revealDocumentActions(quick);
    await quick.getByTestId("sales-xrechnung-open-invoice").click();
    await expect(
      page.getByRole("dialog").getByTestId("sales-xrechnung-document-status"),
    ).toHaveAttribute("data-xrechnung-status", "valid");
    await page.keyboard.press("Escape");
  }

  const definitions = [
    salesInvoiceDetailStudioView,
    salesInvoiceQuickStudioView,
  ];
  const published: { path: string; revision: number }[] = [];
  let activeProfile: { path: string; revision: number } | undefined;
  await verify(true);
  try {
    for (const definition of definitions) {
      const layout = structuredClone(definition.standardLayout);
      const placement = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "sales.invoice.xrechnung-status",
      );
      if (!placement)
        throw new Error(`Missing XRechnung component in ${definition.key}`);
      const parent = placement.ancestors.at(-1);
      if (parent)
        parent.children = parent.children.filter(
          ({ id }) => id !== placement.node.id,
        );
      else
        layout.nodes = layout.nodes.filter(
          ({ id }) => id !== placement.node.id,
        );

      const viewPath = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(viewPath),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          viewPath + "/draft",
          { expectedRevision: revision, layout },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, viewPath + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path: viewPath, revision: active.revision });
    }
    await verify(false);
    const views: StudioProfileView[] = definitions.map(
      ({ key, standardLayout }) => ({
        viewKey: key,
        kind: "form",
        source: "configuration",
        configuration: standardLayout,
      }),
    );
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic XRechnung layout",
          defaultForProject: true,
          views,
        },
      }),
    );
    const profilePath = `${projectApi}/studio/profiles/${saved.id}`;
    const profile = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    activeProfile = { path: profilePath, revision: profile.revision };
    await verify(true);
  } finally {
    if (activeProfile)
      await body(
        await mutate(page, activeProfile.path + "/archive", {
          expectedRevision: activeProfile.revision,
        }),
      );
    for (const publication of published)
      await body(
        await mutate(page, publication.path + "/restore-standard", {
          expectedRevision: publication.revision,
        }),
      );
  }
  await verify(true);
  expect(
    (await body<SalesXRechnungView>(await page.request.get(base))).invoice,
  ).toEqual(verified);
  const { siblingProjectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    siblingProjectId: string;
  };
  const outsideProject = base.replace(
    /(?<=\/api\/projects\/)[^/]+/u,
    siblingProjectId,
  );
  expect((await page.request.get(outsideProject)).status()).toBe(404);
});
