import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  FinanceRefundActionReceipt,
  FinanceRefundContext,
} from "../../../packages/schemas/src/finance-refunds";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionContext,
  SalesInvoiceCorrectionPreview,
  SalesInvoiceCorrectionPreviewInput,
} from "../../../packages/schemas/src/sales-invoice-correction";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  body,
  createPaidIssuedInvoice,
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
  "needs the isolated AP08 correction fixture",
);

function section(page: Page, label: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: label, exact: true });
}

async function refundableCredit(page: Page) {
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const source = await createPaidIssuedInvoice(page, "1190000000", date);
  const { lines } = await body<SalesInvoiceCorrectionContext>(
    await page.request.get(source.path),
  );
  const proposal: SalesInvoiceCorrectionPreviewInput = {
    kind: "value",
    taxTreatment: "original_tax",
    issueDate: date,
    reason: "Synthetic approved correction to a fully paid invoice",
    lines: [{ positionId: lines[0]!.positionId, netAmount: "200.00" }],
  };
  const reviewed = await body<SalesInvoiceCorrectionPreview>(
    await mutate(page, source.path + "/preview", proposal),
  );
  const correction = await body<SalesInvoiceCorrection>(
    await mutate(page, source.path, {
      ...proposal,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
      confirmed: true,
    }),
  );
  expect(correction).toMatchObject({
    appliedAmountMicros: "0",
    customerCreditAmountMicros: "238000000",
  });
  const creditId = correction.customerCreditInvoiceId!;
  const financeRoot = sales.replace(/\/sales$/u, "/finance");
  return {
    ...source,
    sales,
    projectApi,
    correction,
    creditId,
    salesUrl: `${sales}/record?kind=invoice&id=${source.invoice.id}`,
    financeUrl: `${financeRoot}/invoices?invoice=${creditId}`,
    creditApi: `${source.finance}/invoices/${creditId}`,
    refundApi: `${source.finance}/invoices/${creditId}/refunds`,
  };
}

function settlement(page: Page, creditApi: string) {
  return page.request.get(creditApi).then(
    body<{
      openAmountMicros: string;
      status: string;
      allocations: {
        paymentId: string;
        amountMicros: string;
        voidedAt: string | null;
      }[];
    }>,
  );
}

async function refundContext(page: Page, refundApi: string) {
  return body<FinanceRefundContext>(await page.request.get(refundApi));
}

test("tracks an uncertain refund and records exactly one evidenced disbursement", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await refundableCredit(page);
  expect(await refundContext(page, source.refundApi)).toMatchObject({
    openMicros: "238000000",
    reservedMicros: "0",
    availableMicros: "238000000",
    intents: [],
  });

  await page.goto(source.salesUrl);
  const salesRecord = page.getByTestId("sales-invoice-detail");
  await section(page, "Overview").click();
  const salesProgress = salesRecord.getByTestId("sales-invoice-refunds");
  await expect(salesProgress).toBeVisible();
  await expect(
    salesProgress.getByText("Executed", { exact: true }),
  ).toHaveCount(0);
  await salesRecord
    .getByRole("link", { name: "Open credit in Finance", exact: true })
    .click();

  const finance = page.getByTestId("finance-credit-refunds");
  await expect(finance).toBeVisible();
  await finance
    .getByRole("button", { name: "Prepare refund", exact: true })
    .click();
  const form = page.getByTestId("finance-refund-form");
  await form.getByLabel("Refund amount", { exact: true }).fill("238.00");
  await form
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic external customer credit");
  const preparing = responseFor(page, source.refundApi, "POST");
  await form
    .getByRole("button", { name: "Prepare refund", exact: true })
    .click();
  const prepared = await body<FinanceRefundActionReceipt>(await preparing);
  expect(prepared).toMatchObject({ status: "prepared", paymentId: null });

  const intent = `${source.refundApi}/${prepared.refundIntentId}`;
  await finance
    .getByRole("button", { name: "Approve refund", exact: true })
    .click();
  const approving = responseFor(page, intent + "/approve", "POST");
  await form.getByRole("checkbox").check();
  await form
    .getByRole("button", { name: "Approve refund", exact: true })
    .click();
  expect(await body<FinanceRefundActionReceipt>(await approving)).toMatchObject(
    { status: "approved", paymentId: null },
  );

  await finance
    .getByRole("button", { name: "Report unknown outcome", exact: true })
    .click();
  await form
    .getByLabel("Evidence reference", { exact: true })
    .fill("SYNTHETIC-UNKNOWN-AP29");
  await form
    .getByLabel("Reason", { exact: true })
    .fill("External bank confirmation is pending");
  await form.getByRole("checkbox").check();
  const unknown = responseFor(page, intent + "/outcome", "POST");
  await form
    .getByRole("button", { name: "Report unknown outcome", exact: true })
    .click();
  expect(await body<FinanceRefundActionReceipt>(await unknown)).toMatchObject({
    status: "unknown",
    paymentId: null,
  });
  expect(await refundContext(page, source.refundApi)).toMatchObject({
    openMicros: "238000000",
    reservedMicros: "238000000",
    availableMicros: "0",
    intents: [{ status: "unknown", paymentId: null }],
  });
  expect(await settlement(page, source.creditApi)).toMatchObject({
    allocations: [],
  });
  const blocked = await mutate(page, source.finance + "/payments", {
    direction: "outgoing",
    accountId: source.accountId,
    date,
    currency: "EUR",
    amountMicros: "238000000",
    allocations: [{ invoiceId: source.creditId, amountMicros: "238000000" }],
  });
  expect(blocked.status()).toBe(409);

  await page.goto(source.salesUrl);
  await section(page, "Overview").click();
  await expect(salesProgress).toContainText("Outcome unknown");
  await expect(salesProgress).not.toContainText("SYNTHETIC-UNKNOWN-AP29");
  await page.goto(source.financeUrl);

  await finance
    .getByRole("button", { name: "Confirm refund", exact: true })
    .click();
  await form
    .getByRole("combobox", { name: "Payment account", exact: true })
    .selectOption(source.accountId);
  await form.getByLabel("Execution date", { exact: true }).fill(date);
  const reference = "SYNTHETIC-AP29-" + randomUUID();
  await form.getByLabel("External reference", { exact: true }).fill(reference);
  await form.getByRole("checkbox").check();
  await page.setViewportSize({ width: 390, height: 840 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(391);
  const executing = responseFor(page, intent + "/outcome", "POST");
  await form
    .getByRole("button", { name: "Confirm refund", exact: true })
    .click();
  const confirmedResponse = await executing;
  const confirmed = await body<FinanceRefundActionReceipt>(confirmedResponse);
  expect(confirmed).toMatchObject({
    status: "executed",
    paymentId: expect.any(String),
  });
  expect(
    await body<FinanceRefundActionReceipt>(
      await mutate(
        page,
        intent + "/outcome",
        confirmedResponse.request().postDataJSON(),
      ),
    ),
  ).toEqual(confirmed);
  expect(await settlement(page, source.creditApi)).toMatchObject({
    openAmountMicros: "0",
    status: "paid",
    allocations: [
      {
        paymentId: confirmed.paymentId,
        amountMicros: "238000000",
        voidedAt: null,
      },
    ],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(source.salesUrl);
  await section(page, "Overview").click();
  await expect(salesProgress).toContainText("Executed");
  await expect(salesProgress).not.toContainText(reference);

  const { editor } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { id: string; email: string; password: string };
  };
  const roles = `${source.projectApi}/members/${editor.id}`;
  const limited = await browser.newContext({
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
    const salesperson = await limited.newPage();
    await signIn(salesperson, editor);
    await salesperson.goto(source.salesUrl);
    await expect(salesperson.getByTestId("sales-invoice-detail")).toBeVisible();
    await expect(salesperson.getByTestId("sales-invoice-refunds")).toHaveCount(
      0,
    );
    expect((await salesperson.request.get(source.refundApi)).status()).toBe(
      404,
    );
  } finally {
    await limited.close();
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

test("keeps the Finance refund status visible through older Sales layouts, profiles and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await refundableCredit(page);
  await body<FinanceRefundActionReceipt>(
    await mutate(page, source.refundApi, {
      requestId: randomUUID(),
      reason: "Synthetic proof of an authorized preparation",
      amountMicros: "238000000",
    }),
  );

  async function verify(label = "Overview") {
    await page.goto(`${source.sales}/invoices`);
    await page
      .getByRole("searchbox", { name: "Search invoices" })
      .fill(source.invoice.number);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByTestId("sales-invoices-table")
      .getByRole("button", { name: source.invoice.number, exact: true })
      .click();
    const quick = page.getByTestId("sales-invoice-quick");
    await quick.getByRole("tab", { name: label, exact: true }).click();
    await expect(quick.getByTestId("sales-invoice-refunds")).toContainText(
      "Prepared",
    );

    await page.goto(source.salesUrl);
    await section(page, label).click();
    const full = page.getByTestId("sales-invoice-detail");
    await expect(full.getByTestId("sales-invoice-refunds")).toContainText(
      "Prepared",
    );
    await expect(
      full.getByRole("button", {
        name: "Approve refund",
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
  }

  await verify();
  const views: StudioProfileView[] = [];
  const published: { path: string; revision: number }[] = [];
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
          node.componentId === "sales.invoice.refunds",
      );
      const sectionNode = placement?.ancestors.find(
        ({ kind }) => kind === "tab" || kind === "navItem",
      );
      const parent = placement?.ancestors.at(-1);
      if (!placement || !sectionNode || !parent || !("children" in parent))
        throw new Error(
          `Missing stable refund placement for ${definition.key}`,
        );
      sectionNode.title = "Profile refunds";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration: structuredClone(configuration),
      });
      sectionNode.title = "Published refunds";
      parent.children = parent.children.filter(
        ({ id }) => id !== placement.node.id,
      );
      const path = `${source.projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const draft = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          { expectedRevision: revision, layout: configuration },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: draft.revision,
        }),
      );
      published.push({ path, revision: active.revision });
    }
    await verify("Published refunds");
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, source.projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic refund profile",
          defaultForProject: true,
          views,
        },
      }),
    );
    const profilePath = `${source.projectApi}/studio/profiles/${saved.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    profile = { path: profilePath, revision: active.revision };
    await verify("Profile refunds");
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
  expect(await refundContext(page, source.refundApi)).toMatchObject({
    openMicros: "238000000",
    availableMicros: "0",
    intents: [{ status: "prepared", paymentId: null }],
  });
  expect(await settlement(page, source.creditApi)).toMatchObject({
    allocations: [],
  });
});
