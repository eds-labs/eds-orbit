import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOutput } from "../../../packages/schemas/src/sales-document-output";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { createPdfChain } from "./ap08-pdf-chain";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const ready = Boolean(
  process.env.E2E_AP08_MODE &&
    process.env.E2E_AP08_INVOICE_ISSUANCE === "1" &&
    existsSync(SEED),
);
test.skip(!ready, "needs the isolated AP08 fixture");

const capturePath = ".runtime/ap08/email-capture.jsonl";
type Capture = {
  from: { address: string };
  to: string[];
  subject: string;
  text: string;
  messageId: string;
  attachment?: { filename: string; sha256: string; contentType: string };
};

function capturedFor(recipient: string, subject: string): Capture[] {
  if (!existsSync(capturePath)) return [];
  return readFileSync(capturePath, "utf8")
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Capture)
    .filter((record) => record.to.includes(recipient) && record.subject === subject);
}

function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("reviews and sends the pinned PDF through the same composer for all four document kinds", async ({
  page,
}, info) => {
  test.skip(
    process.env.E2E_AP08_OUTPUT !== "1" || process.env.E2E_AP08_COMPOSER !== "1",
    "needs the synthetic Sales mailboxes and capture worker",
  );
  test.setTimeout(180_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const documents = await createPdfChain(page, 4);
  const templatesPath = `${api}/document-email-templates`;
  type Template = { kind: string; language: string; subject: string; text: string };
  type TemplateSettings = { version: number; templates: Template[] };
  const initialTemplates = await body<TemplateSettings>(await page.request.get(templatesPath));
  const customTemplate = {
    kind: "offer",
    language: "en",
    subject: "Configured offer {{reference}}",
    text: "Hello {{recipient}}, this is a synthetic quote.",
  };
  const configured = await body<TemplateSettings>(await mutate(page, templatesPath, {
    expectedVersion: initialTemplates.version,
    templates: [
      ...initialTemplates.templates.filter(({ kind, language }) => kind !== "offer" || language !== "en"),
      customTemplate,
    ],
  }, "PUT"));
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(api + "/") && !["GET", "HEAD"].includes(request.method()))
      writes.push(path);
  });

  try {
    for (const [kind, { id }] of Object.entries(documents)) {
      const path = `${api}/output/${kind}/${id}`;
      const initial = await body<SalesOutput>(await page.request.get(path));
      expect(initial.canSend).toBe(true);
      const selectedSender = initial.composer?.senders.find(({ address }) => address === "documents@example.invalid");
      expect(selectedSender).toBeTruthy();
      const contacts: Record<string, string> = {
        offer: "purchasing@example.invalid",
        confirmation: "purchasing@example.invalid",
        delivery: "delivery@example.invalid",
        invoice: "accounting@example.invalid",
      };
      expect(initial.composer?.recipient).toBe(contacts[kind]);
      if (kind === "offer") {
        expect(initial.composer?.subject).toBe(`Configured offer ${initial.document.reference}`);
        expect(initial.composer?.text).toBe(`Hello ${initial.document.recipient}, this is a synthetic quote.`);
      } else {
        expect(initial.composer?.text).toContain("Please find the document");
      }
      const original = await page.request.get(`${path}/pdf`);
      expect(original.ok()).toBe(true);
      const expectedHash = initial.document.sha256;
      expect(digest(await original.body())).toBe(expectedHash);
      expect(initial.sends).toEqual([]);

      await page.goto(`${sales}/record?kind=${kind}&id=${id}`);
      await revealDocumentActions(page);
      await page.getByTestId("sales-document-output").click();
      const composer = page.getByRole("dialog", { name: "Send by email", exact: true });
      const recipient = composer.getByRole("textbox", { name: "Email recipient", exact: true });
      const sender = composer.getByLabel("Sender", { exact: true });
      const subject = composer.getByRole("textbox", { name: "Subject", exact: true });
      const message = composer.getByRole("textbox", { name: "Message", exact: true });

      await expect(subject).toHaveValue(new RegExp(initial.document.reference));
      await expect(message).not.toHaveValue("");
      await expect(recipient).toHaveValue(contacts[kind]!);
      await sender.selectOption(selectedSender!.id);
      const preview = composer.getByRole("link", { name: "Open PDF preview", exact: true });
      await expect(preview).toHaveAttribute("href", `${path}/pdf?sha256=${expectedHash}`);
      await expect(composer).toContainText(initial.document.filename);

      const email = `checked-${kind}@example.invalid`;
      const finalSubject = `Synthetic ${kind} · ${initial.document.reference}`;
      const draftText = "Synthetic preview before further edit.";
      const finalText = "Synthetic AP08 delivery.\nPlease use the attached PDF.";

      await recipient.fill("not-an-email");
      expect(await recipient.evaluate((element: HTMLInputElement) => element.checkValidity())).toBe(false);
      await recipient.fill(email);
      await subject.fill(finalSubject);
      await message.fill(draftText);
      if (kind === "invoice") {
        await page.keyboard.press("Escape");
        await expect(composer.getByText("Discard the edited email?", { exact: true })).toBeVisible();
        await composer.getByRole("button", { name: "Keep editing", exact: true }).click();
        await expect(message).toHaveValue(draftText);
      }
      await composer.getByRole("button", { name: "Review email", exact: true }).click();
      const review = composer.getByTestId("sales-document-email-review");
      await expect(review).toContainText(draftText);
      await expect(review).toContainText(email);
      expect((await body<SalesOutput>(await page.request.get(path))).sends).toEqual([]);

      await composer.getByRole("button", { name: "Edit email", exact: true }).click();
      await message.fill(finalText);
      await composer.getByRole("button", { name: "Review email", exact: true }).click();
      await expect(review).toContainText("Please use the attached PDF.");
      await expect(review).not.toContainText(draftText);
      await expect(review).toContainText(finalSubject);
      await expect(review).toContainText(selectedSender!.address);
      await expect(composer).toContainText(initial.document.filename);

      if (kind === "invoice") {
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(review).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
        await composer.screenshot({ path: info.outputPath("invoice-email-review-mobile.png") });
        await page.setViewportSize({ width: 1440, height: 900 });
      }

      const request = page.waitForRequest((req) =>
        req.method() === "POST" && new URL(req.url()).pathname === `${path}/sends`,
      );
      const result = page.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === `${path}/sends`,
      );
      await composer.getByRole("button", { name: "Send email now", exact: true }).click();
      const payload = (await request).postDataJSON();
      expect(payload).toMatchObject({
        recipient: email,
        subject: finalSubject,
        text: finalText,
        senderId: selectedSender!.id,
        approvalHash: expect.any(String),
        sha256: expectedHash,
        confirmed: true,
      });
      const receipt = await body<{ id: string; resultRef: string }>(await result);
      expect(receipt.id).toBe(payload.idempotencyKey);
      await expect.poll(async () => {
        const current = await body<SalesOutput>(await page.request.get(path));
        return current.sends.map(({ recipient, resultRef }) => ({ recipient, resultRef }));
      }).toEqual([{ recipient: email, resultRef: receipt.resultRef }]);
      await expect.poll(() => capturedFor(email, finalSubject), { timeout: 45_000 }).toMatchObject([
        {
          from: {
            address: selectedSender!.address,
            ...(selectedSender!.label && { name: selectedSender!.label }),
          },
          to: [email],
          subject: finalSubject,
          text: finalText,
          messageId: expect.any(String),
          attachment: { filename: initial.document.filename, sha256: expectedHash, contentType: "application/pdf" },
        },
      ]);
      await expect.poll(async () => (await body<SalesOutput>(await page.request.get(path))).sends[0]?.status)
        .toBe("test");
      const final = await body<SalesOutput>(await page.request.get(path));
      expect(final.sends).toMatchObject([
        {
          id: receipt.id,
          subject: finalSubject,
          senderId: selectedSender!.id,
          senderAddress: selectedSender!.address,
          actorId: expect.any(String),
          documentSha256: expectedHash,
          filename: initial.document.filename,
          revision: initial.document.revision,
        },
      ]);
      expect(digest(await (await page.request.get(`${path}/pdf`)).body())).toBe(expectedHash);

      await page.goto(`${sales}/record?kind=${kind}&id=${id}`);
      await revealDocumentActions(page);
      await page.getByTestId("sales-document-history-open").click();
      const history = page.getByRole("dialog", { name: "Email dispatch history", exact: true });
      await expect(history).toContainText(email);
      await expect(history).toContainText(finalSubject);
      if (kind !== "invoice") continue;
      await expect(history.getByTestId("sales-document-send-test")).toHaveCount(1);
      await history.screenshot({ path: info.outputPath("invoice-email-history.png") });

      await page.goto(`${sales}/record?kind=${kind}&id=${id}`);
      await revealDocumentActions(page);
      await page.getByTestId("sales-document-output").click();
      await recipient.fill(email);
      await sender.selectOption(selectedSender!.id);
      await subject.fill(finalSubject);
      await message.fill(finalText);
      const repeat = composer.getByRole("checkbox", {
        name: "A previous email to this recipient was handed off or tested. Send again intentionally.",
        exact: true,
      });
      await expect(repeat).toBeVisible();
      await expect(repeat).not.toBeChecked();
      expect(capturedFor(email, finalSubject)).toHaveLength(1);
      await repeat.check();
      await composer.getByRole("button", { name: "Review email", exact: true }).click();
      await expect(review).toContainText("This sends another email with the same document.");

      const repeatedResponse = page.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === `${path}/sends`,
      );
      await composer.getByRole("button", { name: "Send email now", exact: true }).click();
      const repeated = await repeatedResponse;
      expect(repeated.request().postDataJSON().sendAgain).toBe(true);
      const secondReceipt = await body<{ id: string; resultRef: string }>(repeated);
      expect(secondReceipt.id).not.toBe(receipt.id);
      expect(secondReceipt.resultRef).not.toBe(receipt.resultRef);
      await expect.poll(() => capturedFor(email, finalSubject), { timeout: 45_000 }).toHaveLength(2);
      const repeatedMail = capturedFor(email, finalSubject);
      expect(new Set(repeatedMail.map(({ messageId }) => messageId)).size).toBe(2);
      for (const mail of repeatedMail) expect(mail.attachment?.sha256).toBe(expectedHash);
    }
    expect(writes).toHaveLength(14);
    for (const path of writes)
      expect(path).toMatch(/\/sales\/output\/[^/]+\/[^/]+\/sends(?:\/preview)?$/u);
    const persisted = await body<TemplateSettings>(await page.request.get(templatesPath));
    expect(persisted).toEqual(configured);
  } finally {
    const current = await body<TemplateSettings>(await page.request.get(templatesPath));
    await body<TemplateSettings>(await mutate(page, templatesPath, {
      expectedVersion: current.version,
      templates: initialTemplates.templates,
    }, "PUT"));
  }
});

test("keeps the PDF available with Email disabled and exposes the composer reason", async ({ page }, info) => {
  test.skip(process.env.E2E_AP08_OUTPUT === "1", "run with the native Sales fixture and Email disabled");
  await signIn(page);
  const { projectId, orderRecord } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: { offerId: string };
  };
  const path = `/api/projects/${projectId}/finance/sales/output/offer/${orderRecord.offerId}`;
  const output = await body<SalesOutput>(await page.request.get(path));
  expect(output.canSend).toBe(false);
  await page.goto(`/p/${projectId}/sales/record?kind=offer&id=${orderRecord.offerId}`);
  await revealDocumentActions(page);
  await page.getByTestId("sales-document-output").click();
  const composer = page.getByRole("dialog", { name: "Send by email", exact: true });
  await expect(composer.getByText("Email is unavailable for this project.", { exact: true })).toBeVisible();
  await expect(composer.getByRole("button", { name: "Send email now", exact: true })).toHaveCount(0);
  await expect(composer.getByRole("link", { name: "Open PDF preview", exact: true }))
    .toHaveAttribute("href", `${path}/pdf?sha256=${output.document.sha256}`);
  const pdf = await page.request.get(`${path}/pdf?sha256=${output.document.sha256}`);
  expect(pdf.ok()).toBe(true);
  expect(digest(await pdf.body())).toBe(output.document.sha256);
  expect((await body<SalesOutput>(await page.request.get(path))).sends).toEqual([]);
  await composer.screenshot({ path: info.outputPath("email-disabled-pdf-fallback.png") });
});
