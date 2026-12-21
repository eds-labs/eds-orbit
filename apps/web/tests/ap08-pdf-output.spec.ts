import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type * as PdfJs from "pdfjs-dist";
import type { SalesOutput, SalesOutputKind } from "../../../packages/schemas/src/sales-document-output";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssuePreview, SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const ready = Boolean(
  process.env.E2E_AP08_MODE &&
  process.env.E2E_AP08_INVOICE_ISSUANCE === "1" &&
  existsSync(SEED),
);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const customer = "Käufer Müller & Söhne";
const lineLabel = "Prüfposition – Qualitätsprüfung";

async function createPdfChain(page: Page) {
  const { api, customerId, issuerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const lineCount = 34;
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, projectApi + "/inventory/items", {
      sku: randomUUID(),
      variant: lineLabel,
      unit: "piece",
      location: "AP08 PDF evidence",
    }),
  );
  await body(await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: lineCount,
    reason: "Synthetic multipage PDF evidence",
  }));

  const offer = await body<{ id: string }>(await mutate(page, api + "/offers", {
    customerId,
    externalKey: "PDF-" + randomUUID().slice(0, 12),
    lifecycle: "draft",
    revision: 1,
    snapshot: {
      recipient: {
        name: customer,
        address: "Musterstraße 8, 10115 Berlin",
        country: "DE",
      },
      businessType: "B2B",
      currency: "EUR",
      contentLanguage: "en",
      lines: Array.from({ length: lineCount }, () => ({
        id: randomUUID(),
        description: lineLabel,
        itemId,
        quantity: 1,
        unitNet: "30.00",
        taxBasisPoints: 1900,
        unit: "piece",
      })),
    },
  }));
  const offerPath = `${api}/offers/${offer.id}`;
  for (const action of ["release", "accept"])
    await body(await mutate(page, offerPath + "/" + action, { confirmed: true }));
  const order = await body<{ id: string; orderRevision: number; lines: { id: string }[] }>(
    await mutate(page, offerPath + "/order", {}),
  );
  const { orderRevision } = await body<{ orderRevision: number }>(
    await page.request.get(`${api}/orders/${order.id}`),
  );
  const confirmation = await body<SalesOrderConfirmation>(
    await mutate(page, `${api}/orders/${order.id}/confirmations`, {
      expectedRevision: orderRevision,
      issuerReleaseId: issuerId,
      confirmed: true,
    }),
  );
  const lines = order.lines.map(({ id }) => ({ lineId: id, quantity: 1 }));
  await body(await mutate(page, `${api}/orders/${order.id}/reserve`, {
    externalKey: randomUUID(),
    lines,
  }));
  const delivery = await body<{ id: string }>(
    await mutate(page, `${api}/orders/${order.id}/deliver`, {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines,
    }),
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines,
    }),
  );
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
  };
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", input),
  );
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
      ...input,
      requestId: randomUUID(),
      confirmed: true,
      approvalHash: reviewed.approvalHash,
    }),
  );
  return { offer, confirmation, delivery, invoice };
}

async function parsedPdf(bytes: Buffer) {
  const library = "pdfjs-dist/legacy/build/pdf.mjs";
  const { getDocument } = (await import(library)) as typeof PdfJs;
  const task = getDocument({ data: Uint8Array.from(bytes), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      pages.push(content.items.map((item) => "str" in item ? item.str : "").join(" "));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

test.skip(!ready, "needs the isolated AP08 fixture");

test("uses one exact multipage PDF for preview, download and native print entry", async ({ page, context, browserName }, info) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const documents = await createPdfChain(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/finance/sales/") && !["GET","HEAD"].includes(request.method()))
      writes.push(path);
  });
  const kindLabels = {
    offer: "Offer",
    confirmation: "Order confirmation",
    delivery: "Delivery note",
    invoice: "Invoice",
  } satisfies Record<SalesOutputKind, string>;
  for (const [kind, archived] of Object.entries(documents)) {
    const path = `${api}/output/${kind}/${archived.id}`;
    const model = await body<SalesOutput>(await page.request.get(path));
    const { document } = model;
    expect(document.language).toBe("en");
    const original = await page.request.get(path + "/pdf");
    const originalBytes = await original.body();
    expect(original.ok()).toBe(true);
    expect(original.headers()["etag"]).toBe(`"${document.sha256}"`);
    expect(digest(originalBytes)).toBe(document.sha256);
    if ("sha256" in archived) expect(document.sha256).toBe(archived.sha256);
    const pages = await parsedPdf(originalBytes);
    expect(pages.length, kind).toBeGreaterThan(1);
    expect(pages[0]).toContain(kindLabels[kind as SalesOutputKind]);
    expect(pages[0]).toContain(document.reference);
    expect(pages.join(" ")).toContain(document.recipient);
    expect(pages.join(" ")).toContain(lineLabel);
    if (kind !== "delivery") expect(pages.at(-1)).toContain("1213.80");

    await page.goto(`${sales}/record?kind=${kind}&id=${archived.id}`);
    const header = page.getByTestId("sales-document-header");
    const view = header.getByTestId("sales-document-pdf-view");
    const output = header.getByRole("button", { name: "Output", exact: true });
    const download = header.getByTestId("sales-document-pdf-download");
    if (!(await view.isVisible())) await output.click();
    await expect(view).toHaveCount(1);
    const previewResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === path + "/pdf",
    );
    await view.click();
    const modal = page.getByRole("dialog", { name: "PDF preview", exact: true });
    const response = await previewResponse;
    expect(await response.body()).toEqual(originalBytes);
    expect(new URL(response.url()).searchParams.get("sha256")).toBe(document.sha256);
    await expect(modal).toContainText(document.reference);
    await expect(modal).toContainText(document.language);
    if (document.revision !== null)
      await expect(modal).toContainText(`Revision ${document.revision}`);
    if (document.documentDate)
      await expect(modal.locator("time")).toHaveAttribute("datetime", document.documentDate);
    const frame = modal.getByTestId("sales-document-pdf-frame");
    if (await page.evaluate(() => navigator.pdfViewerEnabled)) {
      await expect(frame).toHaveAttribute("src", /^blob:/u);
    } else {
      await expect(frame).toHaveCount(0);
      await expect(modal.getByText("This browser does not support embedded PDF preview.")).toBeVisible();
      await expect(modal.getByRole("link", { name: "Open PDF in new tab", exact: true })).toBeVisible();
    }
    await modal.screenshot({ path: info.outputPath(`${kind}-viewer.png`) });
    await page.keyboard.press("Escape");

    if (!(await download.isVisible())) await output.click();
    const attachment = page.waitForEvent("download");
    await download.click();
    const saved = await attachment;
    expect(saved.suggestedFilename()).toBe(document.filename);
    const file = await saved.path();
    expect(file).toBeTruthy();
    expect(readFileSync(file!)).toEqual(originalBytes);

    const print = header.getByTestId("sales-document-pdf-print");
    if (!(await print.isVisible())) await output.click();
    await print.click();
    const printDialog = page.getByRole("dialog", { name: "Print PDF", exact: true });
    const printLink = printDialog.getByRole("link", { name: "Print in PDF viewer", exact: true });
    const target = new URL((await printLink.getAttribute("href"))!, page.url());
    expect(target.pathname).toBe(path + "/pdf");
    expect(target.searchParams.get("sha256")).toBe(document.sha256);
    const opened = context.waitForEvent("page");
    if (browserName === "webkit") {
      // Playwright's WebKit port hands the top-level inline PDF to its download
      // fallback. The registered browser download must contain the same PDF.
      const fallback = page.waitForEvent("download", (item) => item.url() === target.href);
      await printLink.click();
      const received = await fallback;
      expect(received.suggestedFilename()).toBe(document.filename);
      expect(readFileSync((await received.path())!)).toEqual(originalBytes);
      await (await opened).close();
    } else {
      await printLink.click();
      const pdfTab = await opened;
      await expect(pdfTab).toHaveURL(target.href);
      await pdfTab.close();
    }
    await page.keyboard.press("Escape");

    const after = await page.request.get(path + "/pdf");
    expect(await after.body()).toEqual(originalBytes);
    const wrongHash = await page.request.get(path + "/pdf?sha256=" + "0".repeat(64));
    expect(wrongHash.status()).toBe(409);
  }
  expect(writes).toEqual([]);
});
