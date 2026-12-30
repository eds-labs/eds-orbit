import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "./fixtures";

export async function openPdfPreview(page: Page, scope: Locator) {
  const view = scope.getByRole("button", { name: "View PDF", exact: true });
  if (!(await view.isVisible())) {
    await scope.getByRole("button", { name: "Output", exact: true }).click();
  }
  const bytes = page.waitForResponse((response) =>
    /\/sales\/output\/[^/]+\/[^/]+\/pdf$/u.test(new URL(response.url()).pathname),
  );
  await view.click();
  const response = await bytes;
  expect(response.status()).toBe(200);
  const dialog = page.getByRole("dialog", { name: "PDF preview", exact: true });
  const open = dialog.getByRole("link", { name: "Open PDF in new tab", exact: true });
  await expect(open).toBeVisible();
  const href = await open.getAttribute("href");
  expect(href).toBeTruthy();
  expect(new URL(href!, page.url()).href).toBe(response.url());
  // Read the same pinned URL through the authenticated request context. The
  // native viewer can consume the response body before Chromium exposes it.
  const file = await page.request.get(response.url());
  await page.keyboard.press("Escape");
  return file;
}

export async function expectPdfPreviewBytes(
  page: Page, dialog: Locator, url: string, originalBytes: Buffer,
) {
  const frame = dialog.getByTestId("sales-document-pdf-frame");
  if (await page.evaluate(() => navigator.pdfViewerEnabled)) {
    await expect(frame).toHaveAttribute("src", /^blob:/u);
    const source = (await frame.getAttribute("src"))!;
    const previewBytes = await page.evaluate(async (href) =>
      Array.from(new Uint8Array(await (await fetch(href)).arrayBuffer())), source);
    expect(Buffer.from(previewBytes)).toEqual(originalBytes);
  } else {
    await expect(frame).toHaveCount(0);
    await expect(dialog.getByText("This browser does not support embedded PDF preview.")).toBeVisible();
    const open = dialog.getByRole("link", { name: "Open PDF in new tab", exact: true });
    const href = await open.getAttribute("href");
    expect(new URL(href!, page.url()).href).toBe(url);
    expect(await (await page.request.get(url)).body()).toEqual(originalBytes);
  }
}

export async function expectNativePrint(
  page: Page, link: Locator, target: URL,
  document: { sha256: string; filename: string }, originalBytes: Buffer,
) {
  const context = page.context();
  const opened = context.waitForEvent("page");
  if (context.browser()?.browserType().name() === "webkit") {
    // WebKit exposes top-level inline PDFs through its download fallback.
    const fallback = page.waitForEvent("download", (item) => item.url() === target.href);
    await link.click();
    const received = await fallback;
    expect(received.suggestedFilename()).toBe(document.filename);
    expect(readFileSync((await received.path())!)).toEqual(originalBytes);
    await (await opened).close();
    return;
  }
  const printResponse = context.waitForEvent("response", (response) =>
    response.url() === target.href && response.request().isNavigationRequest(),
  );
  await link.click();
  const viewer = await opened;
  const printed = await printResponse;
  expect(printed.status()).toBe(200);
  expect(printed.headers()["content-type"]).toContain("application/pdf");
  expect(printed.headers()["etag"]).toBe(`"${document.sha256}"`);
  await viewer.close();
}
