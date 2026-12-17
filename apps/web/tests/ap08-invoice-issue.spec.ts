import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftContext,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssueBookInput,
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
  createDelivery,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_INVOICE_ISSUANCE !== "1" || !existsSync(SEED),
  "needs the isolated invoice issuance fixture",
);

async function seedDraft(page: Page) {
  const { api } = fixture();
  const { delivery, article, lineId } = await createDelivery(page);
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines: [{ lineId, quantity: 4 }],
    }),
  );
  return { draft, article, lineId, delivery };
}

async function nativeIssue(page: Page, draft: SalesInvoiceDraft) {
  const { api, issuerId } = fixture();
  const path = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, `${path}/issue-preview`, input),
  );
  return await body<SalesInvoiceIssueReceipt>(
    await mutate(page, `${path}/issue`, {
      ...input,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
      confirmed: true,
    }),
  );
}

test("retries an uncertain invoice response and separately hands off the issued document", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, issuerId } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  await body(await mutate(page, `${finance}/setup`, {}));
  await body(
    await mutate(page, `${finance}/fx-rates`, {
      date: "2026-12-12",
      currency: "USD",
      perEur: "1.100000",
    }),
  );
  const categories = await body<{
    items: { id: string; kind: string; name: string }[];
  }>(await page.request.get(`${finance}/categories`));
  const revenue = categories.items.find(
    ({ kind, name }) => kind === "income" && name === "Revenue",
  );
  expect(revenue?.id).toBeTruthy();

  const { draft, delivery, lineId, article } = await seedDraft(page);
  const draftPath = `${api}/invoice-drafts/${draft.id}`;
  // A saved single-source draft also needs a fresh, authorized balance.
  const source = `${api}/deliveries/${delivery.id}/invoice-draft-context`;
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const requested = page.waitForRequest((url) => url.url().endsWith(source));
  await page.route(
    (url) => url.pathname === source,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
  const editor = page.getByTestId("sales-invoice-draft");
  try {
    await requested;
    await expect(
      editor.getByRole("button", { name: "Issue invoice", exact: true }),
    ).toBeDisabled();
  } finally {
    resume();
  }
  await editor
    .getByTestId("sales-document-primary")
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await dialog.getByLabel("Issue date", { exact: true }).fill("2026-12-12");
  await dialog.getByLabel(/^Due date/).fill("2027-01-11");

  const preview = responseFor(page, `${draftPath}/issue-preview`, "POST");
  await dialog
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  expect(await body<SalesInvoiceIssuePreview>(await preview)).toMatchObject({
    draftId: draft.id,
    draftVersion: 1,
    totals: { net: "120.00", tax: "22.80", gross: "142.80" },
    lines: [{ lineId, quantity: 4 }],
  });
  await expect(dialog.getByText("142.80 EUR", { exact: true })).toBeVisible();
  const positions = dialog.getByRole("region", {
    name: "Invoice positions",
    exact: true,
  });
  await expect(positions).toBeHidden();
  await page.setViewportSize({ width: 390, height: 900 });
  const disclosure = dialog.getByText("Review invoice positions (1)", {
    exact: true,
  });
  await disclosure.press("Enter");
  await expect(
    positions.getByRole("rowheader", { name: new RegExp(article) }),
  ).toBeVisible();
  await expect(
    positions.getByRole("cell", { name: "4 piece", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      positions.evaluate((area) => area.scrollWidth - area.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await disclosure.press("Enter");
  await expect(positions).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });

  const before = await body<SalesInvoiceDraftContext>(
    await page.request.get(
      `${api}/deliveries/${delivery.id}/invoice-draft-context`,
    ),
  );
  expect(before.lines[0]).toMatchObject({
    delivered: 6,
    invoiced: 0,
    available: 6,
  });

  let firstReceipt: SalesInvoiceIssueReceipt | undefined;
  let sent: SalesInvoiceIssueBookInput | undefined;
  await page.route(
    (url) => url.pathname === `${draftPath}/issue`,
    async (route) => {
      sent = route.request().postDataJSON() as SalesInvoiceIssueBookInput;
      firstReceipt = await body<SalesInvoiceIssueReceipt>(await route.fetch());
      await route.fulfill({
        status: 502,
        json: { error: { code: "SYNTHETIC_REPLY_LOST" } },
      });
    },
    { times: 1 },
  );
  await dialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Retry issuance", exact: true }),
  ).toBeEnabled();
  expect(firstReceipt?.id).toBeTruthy();
  const retried = responseFor(page, `${draftPath}/issue`, "POST");
  await dialog
    .getByRole("button", { name: "Retry issuance", exact: true })
    .click();
  const response = await retried;
  const receipt = await body<SalesInvoiceIssueReceipt>(response);
  expect(receipt).toEqual(firstReceipt);
  expect(response.request().postDataJSON()).toEqual(sent);

  const recordView = page.getByTestId("sales-invoice-detail");
  await expect(
    recordView.getByRole("heading", { name: receipt.number, exact: true }),
  ).toBeVisible();
  const result = recordView.getByTestId("sales-invoice-issue-receipt");
  await expect(
    result.getByText("Invoice issued", { exact: true }),
  ).toBeVisible();
  await expect(
    result.getByRole("link", {
      name: `Open invoice ${receipt.number}`,
      exact: true,
    }),
  ).toHaveAttribute("href", `${sales}/record?kind=invoice&id=${receipt.id}`);
  await expect(
    recordView.getByText("Accounting handoff pending", { exact: true }).first(),
  ).toBeVisible();
  const openDraft = await body<SalesInvoiceDraft>(
    await page.request.get(draftPath),
  );
  expect(openDraft).toMatchObject({
    status: "issued",
    issuedInvoiceId: receipt.id,
    version: 2,
  });
  const current = await body<SalesInvoiceDraftContext>(
    await page.request.get(
      `${api}/deliveries/${delivery.id}/invoice-draft-context`,
    ),
  );
  expect(current.lines[0]).toMatchObject({
    delivered: 6,
    invoiced: 4,
    available: 2,
  });

  const filename = await recordView
    .getByRole("link", { name: "Invoice PDF", exact: true })
    .getAttribute("href");
  expect(filename).toBeTruthy();
  const pdf = await page.request.get(new URL(filename!, page.url()).href);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(receipt.sha256);

  await recordView
    .getByRole("button", { name: "Hand off to Finance", exact: true })
    .click();
  const handoff = page.getByRole("dialog", {
    name: "Hand off to Finance",
    exact: true,
  });
  await handoff
    .getByRole("combobox", {
      name: `Income category for ${article}`,
      exact: true,
    })
    .selectOption(revenue!.id);
  const posting = responseFor(
    page,
    `${api}/invoices/${receipt.id}/accounting`,
    "POST",
  );
  await handoff
    .getByRole("button", { name: "Confirm Finance handoff", exact: true })
    .click();
  expect(await body(await posting)).toMatchObject({
    id: receipt.id,
    accountingStatus: "posted",
  });
  await expect(
    recordView.getByText("Posted to Finance", { exact: true }).first(),
  ).toBeVisible();
  const posted = await body<SalesRecord>(
    await page.request.get(`${api}/records/invoice/${receipt.id}`),
  );
  expect(posted).toMatchObject({
    accountingStatus: "posted",
    financeHandoffAvailable: false,
  });

  await page.goto(`${sales}/record?kind=delivery&id=${delivery.id}`);
  await page
    .getByRole("link", { name: "Create invoice draft", exact: true })
    .click();
  await expect(
    editor.getByLabel(`Invoice quantity for ${article}`, { exact: true }),
  ).toHaveValue("2");
  await expect(
    editor.getByTestId("sales-invoice-draft-totals").getByText("71.40 EUR"),
  ).toBeVisible();
});

test("returns to the current source quantities after a competing invoice consumes the balance", async ({
  page,
}) => {
  await signIn(page);
  const { api, sales, issuerId } = fixture();
  const { draft, article, delivery, lineId } = await seedDraft(page);
  const competitor = await body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines: [{ lineId, quantity: 4 }],
    }),
  );

  await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
  const editor = page.getByTestId("sales-invoice-draft");
  await editor
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await dialog.getByLabel("Issue date", { exact: true }).fill("2026-12-12");
  await dialog.getByLabel(/^Due date/).fill("2027-01-11");
  await dialog.getByRole("button", { name: "Preview issuance" }).click();
  await expect(
    dialog.getByRole("heading", { name: "Review invoice details" }),
  ).toBeVisible();

  await nativeIssue(page, competitor);
  const attempted = responseFor(
    page,
    `${api}/invoice-drafts/${draft.id}/issue`,
    "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  expect((await attempted).status()).toBe(409);
  await expect(dialog.getByRole("alert")).toContainText(
    "The delivery source or billable quantity has changed.",
  );
  await dialog
    .getByRole("button", { name: "Load latest version", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(
    editor.getByLabel(`Invoice quantity for ${article}`, { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(
    editor.getByRole("button", { name: "Issue invoice", exact: true }),
  ).toBeDisabled();
});

test("shows the accounting status field through issued invoice publication and profile restoration", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { draft } = await seedDraft(page);
  const invoice = await nativeIssue(page, draft);
  const published: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;

  const verify = async (label: string) => {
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
    await quick.getByRole("tab", { name: "Overview", exact: true }).click();
    await expect(quick.getByText(label, { exact: true })).toBeVisible();
    await page.goto(`${sales}/record?kind=invoice&id=${invoice.id}`);
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    const detail = page.getByTestId("sales-invoice-detail");
    await expect(detail.getByText(label, { exact: true })).toBeVisible();
    await expect(
      detail.getByRole("link", { name: "Invoice PDF", exact: true }),
    ).toBeVisible();
  };

  const defaultLabel = "Accounting status";
  await verify(defaultLabel);
  try {
    for (const definition of [
      salesInvoiceQuickStudioView,
      salesInvoiceDetailStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const field = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) => node.id === "field-accountingStatus",
      )?.node;
      if (!field || field.kind !== "field")
        throw new Error("Missing registered accounting status field");
      field.label = "Ledger status";
      const path = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          `${path}/draft`,
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, `${path}/publish`, {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path, revision: active.revision });
      field.label = "Profile ledger status";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Ledger status");
    const profiles = `${projectApi}/studio/profiles`;
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic issuance status",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${profiles}/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, `${path}/publish`, {
        expectedRevision: draft.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify("Profile ledger status");
  } finally {
    if (profile)
      await body(
        await mutate(page, `${profile.path}/archive`, {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, `${path}/restore-standard`, {
          expectedRevision: revision,
        }),
      );
  }
  await verify(defaultLabel);
});
