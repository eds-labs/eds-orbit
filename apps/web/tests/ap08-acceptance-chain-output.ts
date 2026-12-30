import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type * as PdfJs from "pdfjs-dist";
import type {
  SalesOutput,
  SalesOutputKind,
} from "../../../packages/schemas/src/sales-document-output";
import { revealDocumentActions } from "./ap08-header-helpers";
import { expectNativePrint, expectPdfPreviewBytes } from "./ap08-pdf-helpers";
import { body, fixture, responseFor } from "./ap08-invoice-helpers";
import { expect, type Page } from "./fixtures";

const capturePath = ".runtime/ap08/email-capture.jsonl";
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

async function documentText(bytes: Buffer) {
  const library = "pdfjs-dist/legacy/build/pdf.mjs";
  const { getDocument } = (await import(library)) as typeof PdfJs;
  const task = getDocument({ data: Uint8Array.from(bytes), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const content = await (await pdf.getPage(index)).getTextContent();
      pages.push(
        content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
      );
    }
    return pages.join(" ");
  } finally {
    await task.destroy();
  }
}

export async function inspectAndSend(
  page: Page,
  kind: SalesOutputKind,
  id: string,
  contents: readonly string[],
  screenshot: (scene: string) => Promise<void>,
) {
  const path = `${fixture().api}/output/${kind}/${id}`;
  const load = async () => body<SalesOutput>(await page.request.get(path));
  const { document, sends } = await load();
  const pdfPath = `${path}/pdf`;
  const original = await page.request.get(pdfPath);
  expect(original.status()).toBe(200);
  const bytes = await original.body();
  expect(digest(bytes)).toBe(document.sha256);
  const text = await documentText(bytes);
  // The renderer can wrap a long document reference between two text runs.
  expect(text.replace(/\s+/gu, "")).toContain(document.reference);
  for (const fragment of contents) expect(text).toContain(fragment);
  expect(sends).toEqual([]);

  const header = page.getByTestId("sales-document-header");
  const outputMenu = header.getByRole("button", {
    name: "Output",
    exact: true,
  });
  const view = header.getByTestId("sales-document-pdf-view");
  if (!(await view.isVisible())) await outputMenu.click();
  const preview = responseFor(page, pdfPath, "GET");
  await view.click();
  const shown = await preview;
  expect(shown.status()).toBe(200);
  const previewDialog = page.getByRole("dialog", { name: "PDF preview", exact: true });
  await expect(previewDialog).toContainText(document.reference);
  await expectPdfPreviewBytes(page, previewDialog, shown.url(), bytes);
  await screenshot(`${kind}-viewer`);
  await page.keyboard.press("Escape");

  const download = header.getByTestId("sales-document-pdf-download");
  if (!(await download.isVisible())) await outputMenu.click();
  const attachment = page.waitForEvent("download");
  await download.click();
  const saved = await attachment;
  expect(saved.suggestedFilename()).toBe(document.filename);
  expect(readFileSync((await saved.path())!)).toEqual(bytes);

  const print = header.getByTestId("sales-document-pdf-print");
  if (!(await print.isVisible())) await outputMenu.click();
  await print.click();
  const printLink = page.getByRole("link", {
    name: "Print in PDF viewer",
    exact: true,
  });
  const target = new URL((await printLink.getAttribute("href"))!, page.url());
  expect(target.pathname).toBe(pdfPath);
  expect(target.searchParams.get("sha256")).toBe(document.sha256);
  await expectNativePrint(page, printLink, target, document, bytes);
  await page.keyboard.press("Escape");

  await revealDocumentActions(page, "Send by email");
  await page.getByTestId("sales-document-output").click();
  const composer = page.getByRole("dialog", {
    name: "Send by email",
    exact: true,
  });
  const recipient = composer.getByRole("textbox", {
    name: "Email recipient",
    exact: true,
  });
  const addresses = {
    offer: "purchasing@example.invalid",
    confirmation: "purchasing@example.invalid",
    delivery: "delivery@example.invalid",
    invoice: "accounting@example.invalid",
  } satisfies Record<SalesOutputKind, string>;
  const to = addresses[kind];
  await expect(recipient).toHaveValue(to);
  const subject = `Acceptance ${kind} ${document.reference} (${id})`;
  await composer
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill(subject);
  const message = "Synthetic AP08 acceptance attachment.";
  await composer
    .getByRole("textbox", { name: "Message", exact: true })
    .fill(message);
  if (kind === "invoice") await screenshot("invoice-composer");

  await composer
    .getByRole("button", { name: "Review email", exact: true })
    .click();
  const review = composer.getByTestId("sales-document-email-review");
  await expect(review).toContainText(subject);
  await expect(review).toContainText(to);
  await expect(composer).toContainText(document.filename);
  expect((await load()).sends).toHaveLength(0);
  if (kind === "invoice") await screenshot("invoice-review");

  const sent = responseFor(page, `${path}/sends`, "POST");
  await composer
    .getByRole("button", { name: "Send email now", exact: true })
    .click();
  const receipt = await body<{ id: string; resultRef: string }>(await sent);
  await expect
    .poll(async () => (await load()).sends, { timeout: 45_000 })
    .toMatchObject([
      {
        id: receipt.id,
        resultRef: receipt.resultRef,
        status: "test",
        recipient: to,
        subject,
        documentSha256: document.sha256,
        filename: document.filename,
      },
    ]);
  const record = (await load()).sends[0]!;
  const captures: { subject?: string }[] = readFileSync(capturePath, "utf8")
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  expect(
    captures.filter((capture) => capture.subject === subject),
  ).toMatchObject([
    {
      from: { address: record.senderAddress },
      to: [to],
      text: message,
      attachment: {
        sha256: document.sha256,
        filename: document.filename,
        contentType: "application/pdf",
      },
    },
  ]);

  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();
  await revealDocumentActions(page, "Email dispatch history");
  await page.getByTestId("sales-document-history-open").click();
  const history = page.getByRole("dialog", {
    name: "Email dispatch history",
    exact: true,
  });
  await history
    .getByRole("button", { name: "Refresh status", exact: true })
    .click();
  await expect(history).toContainText(subject);
  await expect(history.getByTestId("sales-document-send-test")).toHaveCount(1);
  if (kind === "invoice") await screenshot("invoice-history");
  await page.keyboard.press("Escape");
  return { document, pdfPath };
}
