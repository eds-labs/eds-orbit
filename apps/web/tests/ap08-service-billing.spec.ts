import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftPreview,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesInvoiceList } from "../../../packages/schemas/src/sales-invoice-list";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type {
  SalesServiceProof,
  SalesServiceProofs,
} from "../../../packages/schemas/src/sales-service-proof";
import {
  walkStudioNodes,
  type StudioLayout,
} from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const issueDate = "2026-12-12";
const performedOn = "2026-12-11";
const dueDate = "2027-01-11";
test.skip(
  !mode || process.env.E2E_AP08_SERVICE_BILLING !== "1" || !existsSync(SEED),
  "needs the isolated service billing fixture",
);

test.beforeEach(async ({ page }) => {
  await signIn(page);
  const projectApi = fixture().api.replace(/\/finance\/sales$/u, "");
  await body(
    await mutate(
      page,
      projectApi + "/modules/inventory",
      { enabled: false },
      "PUT",
    ),
  );
});

async function serviceOrder(page: Page) {
  const { api, customerId } = fixture();
  const description = "Project consulting " + randomUUID().slice(0, 8);
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "21 Service Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description,
          unit: "hour",
          quantity: "1.5",
          unitNet: "60.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const path = `${api}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(path + "/release-preview"),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, path + "/release", {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  return { order, path, description, lineId: order.lines[0].id };
}

async function sourceProof(page: Page) {
  const source = await serviceOrder(page);
  const proof = await body<SalesServiceProof>(
    await mutate(page, source.path + "/service-proofs", {
      requestId: randomUUID(),
      lineId: source.lineId,
      quantity: "1.5",
      performedOn,
    }),
  );
  return { ...source, proof };
}

async function saveDraft(page: Page, proof: SalesServiceProof) {
  const { api } = fixture();
  return body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      requestId: randomUUID(),
      serviceProofId: proof.id,
      currency: "EUR",
      lines: [{ lineId: proof.orderLineId, quantity: proof.quantity }],
    }),
  );
}

async function apiIssue(page: Page, draft: SalesInvoiceDraft) {
  const { api, issuerId } = fixture();
  const path = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate,
    dueDate,
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, path + "/issue-preview", input),
  );
  return body<SalesInvoiceIssueReceipt>(
    await mutate(page, path + "/issue", {
      ...input,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
      confirmed: true,
    }),
  );
}

function layoutSection(page: Page, label: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: label, exact: true });
}

async function verifyResponsive(
  page: Page,
  anchor: ReturnType<Page["getByTestId"]>,
) {
  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(anchor).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("records and invoices 1.5 hours through the native Sales flow without Inventory or delivery", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, issuerId } = fixture();
  const { order, path, description, lineId } = await serviceOrder(page);
  const inventory = api.replace(/\/finance\/sales$/u, "/inventory/items");
  expect((await page.request.get(inventory)).status()).toBe(404);

  await page.goto(`${sales}/record?kind=order&id=${order.id}`);
  const orderRecord = page.getByTestId("sales-order-detail");
  await expect(orderRecord).toBeVisible();
  expect(
    await body<SalesRecord>(
      await page.request.get(`${api}/records/order/${order.id}`),
    ),
  ).toMatchObject({
    serviceOnly: true,
    reservationAvailable: false,
    lines: [{ id: lineId, serviceEligible: true, performed: 0 }],
  });
  await expect(
    orderRecord.getByRole("button", {
      name: /delivery assistant|reserve stock|create delivery|deliver order|book delivery/i,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await expect(
    orderRecord
      .getByTestId("sales-document-primary")
      .getByRole("button", { name: "Record service", exact: true }),
  ).toBeVisible();
  await orderRecord
    .getByRole("button", { name: "Record service", exact: true })
    .click();
  const modal = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Record service", exact: true }),
  });
  const titleRef = await modal.getAttribute("aria-labelledby");
  expect(titleRef).toBeTruthy();
  await expect(modal.getByRole("heading")).toHaveAttribute(
    "id",
    titleRef ?? "",
  );
  await modal
    .getByRole("combobox", { name: "Service line", exact: true })
    .selectOption(lineId);
  await modal.getByLabel("Performed quantity", { exact: true }).fill("1.5");
  await modal.getByLabel("Performed on", { exact: true }).fill(performedOn);

  // Send a quantity above the real balance once. The native refresh must
  // preserve the open modal, entered data and the server rejection.
  const proofPath = path + "/service-proofs";
  await page.route(
    (url) => url.pathname === proofPath,
    (route) =>
      route.continue({
        postData: JSON.stringify({
          ...route.request().postDataJSON(),
          quantity: 2,
        }),
      }),
    { times: 1 },
  );
  const rejected = responseFor(page, proofPath, "POST");
  const refreshed = responseFor(page, proofPath, "GET");
  await modal
    .getByRole("button", { name: "Confirm service recording", exact: true })
    .click();
  expect((await rejected).status()).toBe(409);
  expect((await refreshed).status()).toBe(200);
  await expect(modal.getByRole("alert")).toContainText("could not be recorded");
  await expect(
    modal.getByLabel("Performed quantity", { exact: true }),
  ).toHaveValue("1.5");

  const first: { proof?: SalesServiceProof; input?: unknown } = {};
  await page.route(
    (url) => url.pathname === path + "/service-proofs",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      first.input = route.request().postDataJSON();
      first.proof = await body<SalesServiceProof>(await route.fetch());
      await route.fulfill({
        status: 502,
        json: { error: { code: "SYNTHETIC_REPLY_LOST" } },
      });
    },
    { times: 1 },
  );
  await modal
    .getByRole("button", { name: "Confirm service recording", exact: true })
    .click();
  const retry = modal.getByRole("button", {
    name: "Retry service recording",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  expect(first.proof?.id).toBeTruthy();
  const proofResponse = responseFor(page, path + "/service-proofs", "POST");
  await retry.click();
  const returned = await proofResponse;
  const proof = await body<SalesServiceProof>(returned);
  expect(returned.request().postDataJSON()).toEqual(first.input);
  expect(proof).toEqual(first.proof);
  expect(proof).toMatchObject({
    orderId: order.id,
    orderLineId: lineId,
    quantity: "1.5",
    unitCode: "hour",
    performedOn,
    invoiced: 0,
    availableToInvoice: "1.5",
  });
  await expect(modal).toBeHidden();
  const proofs = orderRecord.getByTestId("sales-order-service-proofs");
  await layoutSection(page, "Service proofs").click();
  const start = proofs.getByRole("link", {
    name: `Create invoice draft for ${proof.reference}`,
    exact: true,
  });
  await expect(start).toBeVisible();
  await verifyResponsive(page, proofs);
  const preview = responseFor(
    page,
    `${api}/service-proofs/${proof.id}/invoice-draft-preview`,
    "POST",
  );
  await page.screenshot({
    path: testInfo.outputPath("case-d-service-proof-1440.png"),
    animations: "disabled",
  });
  await start.click();

  const editor = page.getByTestId("sales-invoice-draft");
  const source = editor.getByTestId("sales-invoice-draft-service-proof");
  await expect(
    source.getByText(proof.reference, { exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByRole("columnheader", { name: "Performed", exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByLabel(`Invoice quantity for ${description}`, { exact: true }),
  ).toHaveValue("1.5");
  await expect(
    editor.getByTestId("sales-invoice-draft-totals").getByText("107.10 EUR"),
  ).toBeVisible();
  expect(await body<SalesInvoiceDraftPreview>(await preview)).toMatchObject({
    context: { serviceProof: { id: proof.id, orderId: order.id } },
    lines: [{ lineId, quantity: "1.5", remaining: 0 }],
    totals: { net: "90.00", tax: "17.10", gross: "107.10" },
  });
  const draftResponse = responseFor(page, `${api}/invoice-drafts`, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesInvoiceDraft>(await draftResponse);
  expect(draft.serviceProof?.id).toBe(proof.id);
  expect(draft.deliveryId).toBeUndefined();

  await editor
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const approval = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await approval
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await approval.getByLabel("Issue date", { exact: true }).fill(issueDate);
  await approval.getByLabel(/^Due date/).fill(dueDate);
  const issuePath = `${api}/invoice-drafts/${draft.id}`;
  const reviewed = responseFor(page, issuePath + "/issue-preview", "POST");
  await approval
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  expect(await body<SalesInvoiceIssuePreview>(await reviewed)).toMatchObject({
    serviceProof: { id: proof.id, performedOn },
    totals: { gross: "107.10" },
  });
  await expect(
    approval.getByTestId("sales-invoice-issue-preview"),
  ).toContainText(proof.reference);
  const issuance = responseFor(page, issuePath + "/issue", "POST");
  await approval
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const receipt = await body<SalesInvoiceIssueReceipt>(await issuance);
  const detail = page.getByTestId("sales-invoice-detail");
  await expect(
    detail.getByRole("heading", { name: receipt.number, exact: true }),
  ).toBeVisible();
  await layoutSection(page, "Source allocations").click();
  await expect(
    detail
      .getByTestId("sales-invoice-service-proofs")
      .getByText(proof.reference, { exact: true }),
  ).toBeVisible();
  expect(
    await body<SalesRecord>(
      await page.request.get(`${api}/records/invoice/${receipt.id}`),
    ),
  ).toMatchObject({
    invoiceAllocations: [
      {
        orderId: order.id,
        orderLineId: lineId,
        serviceProofId: proof.id,
        serviceProofReference: proof.reference,
        performedOn,
        quantity: "1.5",
        deliveryId: null,
        deliveryReference: null,
      },
    ],
  });
  await page.screenshot({
    path: testInfo.outputPath("case-d-invoice-source-1440.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 900 });
  const billedService = detail.getByTestId("sales-invoice-service-proofs");
  await billedService.evaluate((section) =>
    section.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(billedService).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("case-d-invoice-source-390.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const pdf = await page.request.get(`${api}/invoices/${receipt.id}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(receipt.sha256);
  const orderResult = await body<{ lines: unknown[]; deliveries: unknown[] }>(
    await page.request.get(path),
  );
  expect(orderResult).toMatchObject({
    deliveries: [],
    lines: [{ delivered: 0, performed: "1.5", outstanding: 0 }],
  });
  await detail
    .getByRole("link", { name: "Back to order", exact: true })
    .click();
  await expect(proofs).toBeVisible();
  await expect(
    proofs.getByRole("link", {
      name: `Create invoice draft for ${proof.reference}`,
      exact: true,
    }),
  ).toHaveCount(0);
  const openInvoice = proofs.getByRole("link", {
    name: `Open invoice · ${receipt.number}`,
    exact: true,
  });
  await expect(openInvoice).toBeVisible();
  expect(
    new URL((await openInvoice.getAttribute("href"))!, page.url()).searchParams.get("id"),
  ).toBe(receipt.id);
  const progress = await body<SalesServiceProofs>(
    await page.request.get(path + "/service-proofs"),
  );
  expect(progress.proofs).toMatchObject([
    { id: proof.id, invoiced: "1.5", availableToInvoice: 0 },
  ]);
  const register = await body<SalesInvoiceList>(
    await page.request.get(`${api}/invoices`, {
      params: { q: proof.reference, documentStatus: "issued" },
    }),
  );
  expect(register.items).toMatchObject([
    {
      id: receipt.id,
      deliveryReferences: [],
      serviceProofReferences: [proof.reference],
    },
  ]);
});

type Placement = {
  key: string;
  section: string;
  standard: (locale: "en") => StudioLayout;
};

async function verifyPublication(
  page: Page,
  placements: Placement[],
  labels: [string, string, string],
  verify: (label: string) => Promise<void>,
) {
  const projectApi = fixture().api.replace(/\/finance\/sales$/u, "");
  const published: { path: string; revision: number }[] = [];
  const variants: StudioProfileView[] = [];
  let activeProfile: { path: string; revision: number } | undefined;
  await verify(labels[0]);
  try {
    for (const placement of placements) {
      const configuration = placement.standard("en");
      const section = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) => node.id === placement.section,
      )?.node;
      if (!section || (section.kind !== "tab" && section.kind !== "navItem")) {
        throw new Error("Missing registered service proof section");
      }
      section.title = labels[1];
      const path = `${projectApi}/studio/views/${placement.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path, revision: active.revision });
      section.title = labels[2];
      variants.push({
        viewKey: placement.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify(labels[1]);
    const profiles = `${projectApi}/studio/profiles`;
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic " + labels[0],
          defaultForProject: true,
          views: variants,
        },
      }),
    );
    const path = `${profiles}/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, path + "/publish", {
        expectedRevision: draft.revision,
      }),
    );
    activeProfile = { path, revision: active.revision };
    await verify(labels[2]);
  } finally {
    if (activeProfile)
      await body(
        await mutate(page, activeProfile.path + "/archive", {
          expectedRevision: activeProfile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify(labels[0]);
}

test("preserves order Quick and detail proof projections through publication, profile and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { sales } = fixture();
  const { order, proof } = await sourceProof(page);
  await verifyPublication(
    page,
    [
      {
        key: salesOrderQuickStudioView.key,
        section: "serviceProofs",
        standard: salesOrderQuickStandardLayout,
      },
      {
        key: salesOrderDetailStudioView.key,
        section: "serviceProofs",
        standard: salesOrderDetailStandardLayout,
      },
    ],
    ["Service proofs", "Performed work", "Profile service records"],
    async (label) => {
      await page.goto(`${sales}/orders`);
      await page
        .getByRole("searchbox", { name: "Search orders" })
        .fill(order.externalKey);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page
        .getByTestId("sales-orders-table")
        .getByRole("button", { name: order.externalKey, exact: true })
        .click();
      const quick = page.getByTestId("sales-order-quick");
      await quick.getByRole("tab", { name: label, exact: true }).click();
      await expect(
        quick
          .getByTestId("sales-order-service-proofs")
          .getByRole("rowheader", { name: new RegExp(proof.reference) }),
      ).toBeVisible();
      await page.goto(`${sales}/record?kind=order&id=${order.id}`);
      await layoutSection(page, label).click();
      await expect(
        page
          .getByTestId("sales-order-detail")
          .getByTestId("sales-order-service-proofs")
          .getByRole("rowheader", { name: new RegExp(proof.reference) }),
      ).toBeVisible();
    },
  );
});

test("resolves issued service allocations and shared draft source through Studio layouts", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { sales } = fixture();
  const { proof } = await sourceProof(page);
  const draft = await saveDraft(page, proof);
  const issuedSource = await sourceProof(page);
  const issued = await apiIssue(
    page,
    await saveDraft(page, issuedSource.proof),
  );
  let sourceColumnConfigured = false;
  const select = async (term: string, reference: string) => {
    await page.goto(`${sales}/invoices`);
    await page.getByRole("searchbox", { name: "Search invoices" }).fill(term);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const invoices = page.getByTestId("sales-invoices-table");
    const proofColumn = invoices.getByRole("columnheader", {
      name: "Service proofs",
      exact: true,
    });
    if (!sourceColumnConfigured) {
      await expect(proofColumn).toHaveCount(0);
      await page.getByRole("button", { name: "Customize columns" }).click();
      const columns = page.getByRole("dialog", { name: "Customize columns" });
      await columns
        .getByRole("checkbox", { name: "Service proofs", exact: true })
        .check();
      await columns
        .getByRole("button", { name: "Save personal changes", exact: true })
        .click();
      sourceColumnConfigured = true;
    }
    await expect(proofColumn).toBeVisible();
    await invoices
      .getByRole("button", { name: reference, exact: true })
      .click();
  };
  await verifyPublication(
    page,
    [
      {
        key: salesInvoiceQuickStudioView.key,
        section: "allocations",
        standard: salesInvoiceQuickDraftStandardLayout,
      },
      {
        key: salesInvoiceDetailStudioView.key,
        section: "allocations",
        standard: salesInvoiceDetailDraftStandardLayout,
      },
    ],
    [
      "Source allocations",
      "Service source trace",
      "Profile invoice service sources",
    ],
    async (label) => {
      await select(
        proof.reference,
        "Draft " + draft.id.slice(0, 8).toUpperCase(),
      );
      const draftView = page.getByTestId("sales-invoice-draft");
      await draftView
        .getByRole("tab", { name: "Line items", exact: true })
        .click();
      await expect(
        draftView
          .getByTestId("sales-invoice-draft-service-proof")
          .getByText(proof.reference, { exact: true }),
      ).toBeVisible();
      await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
      await layoutSection(page, "Line items").click();
      await expect(
        draftView
          .getByTestId("sales-invoice-draft-service-proof")
          .getByText(proof.reference, { exact: true }),
      ).toBeVisible();
      await select(issuedSource.proof.reference, issued.number);
      const quick = page.getByTestId("sales-invoice-quick");
      await quick.getByRole("tab", { name: label, exact: true }).click();
      await expect(
        quick.locator(`[data-service-proof-id="${issuedSource.proof.id}"]`),
      ).toBeVisible();
      await page.goto(`${sales}/record?kind=invoice&id=${issued.id}`);
      await layoutSection(page, label).click();
      await expect(
        page
          .getByTestId("sales-invoice-detail")
          .locator(`[data-service-proof-id="${issuedSource.proof.id}"]`),
      ).toBeVisible();
    },
  );
});
