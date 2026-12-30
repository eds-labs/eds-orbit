import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type * as PdfJs from "pdfjs-dist";
import type { SalesOutput, SalesOutputKind } from "../../../packages/schemas/src/sales-document-output";
import { body, fixture } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { createPdfChain, lineLabel } from "./ap08-pdf-chain";
import { SEED, signIn } from "./settings-center-helpers";

const ready = Boolean(
  process.env.E2E_AP08_MODE &&
  process.env.E2E_AP08_INVOICE_ISSUANCE === "1" &&
  existsSync(SEED),
);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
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
    expect(response.status()).toBe(200);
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
      const source = (await frame.getAttribute("src"))!;
      const previewBytes = await page.evaluate(async (url) =>
        Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), source);
      expect(Buffer.from(previewBytes)).toEqual(originalBytes);
    } else {
      await expect(frame).toHaveCount(0);
      await expect(modal.getByText("This browser does not support embedded PDF preview.")).toBeVisible();
      const open = modal.getByRole("link", { name: "Open PDF in new tab", exact: true });
      await expect(open).toBeVisible();
      const href = (await open.getAttribute("href"))!;
      expect(new URL(href, page.url()).href).toBe(response.url());
      expect(await (await page.request.get(response.url())).body()).toEqual(originalBytes);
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
      const printResponse = context.waitForEvent("response", (response) =>
        response.url() === target.href && response.request().isNavigationRequest(),
      );
      await printLink.click();
      const pdfTab = await opened;
      const printed = await printResponse;
      expect(printed.status()).toBe(200);
      expect(printed.headers()["content-type"]).toContain("application/pdf");
      expect(printed.headers()["etag"]).toBe(`"${document.sha256}"`);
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
