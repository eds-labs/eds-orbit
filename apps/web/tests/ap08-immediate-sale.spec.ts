import { chooseSalesCustomer } from "./ap08-search-helpers";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { SalesImmediateSale } from "../../../packages/schemas/src/sales-immediate-sale";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  salesOrderDraftStandardLayout,
  salesOrderDetailStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const soldOn = "2026-12-11";
test.skip(
  !mode || process.env.E2E_AP08_SERVICE_BILLING !== "1" || !existsSync(SEED),
  "needs the isolated direct sale fixture",
);

function orderDraft(page: Page) {
  return page.getByTestId("sales-order-draft");
}

test("books a direct sale from the native order editor and recovers a lost booking response", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, customerId, issuerId } = fixture();
  const description = "Synthetic counter service " + randomUUID().slice(0, 8);
  expect(
    (
      await page.request.get(
        api.replace(/\/finance\/sales$/u, "/inventory/items"),
      )
    ).status(),
  ).toBe(404);

  await page.goto(`${sales}/orders`);
  await page
    .getByRole("link", { name: "New direct sale", exact: true })
    .click();
  const editor = orderDraft(page);
  await expect(editor.getByRole("heading", { name: "New direct sale draft", exact: true })).toBeVisible();
  await chooseSalesCustomer(
    editor.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await editor
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await revealDraftBillingAddress(editor);
  await editor.getByLabel("Street", { exact: true }).fill("Direct Sale Lane");
  await editor.getByLabel("Postal code", { exact: true }).fill("10115");
  await editor.getByLabel("City", { exact: true }).fill("Berlin");
  await editor.getByLabel("Country code", { exact: true }).fill("DE");
  await revealDraftPositions(page);
  await editor.getByLabel("Description", { exact: true }).fill(description);
  await editor.getByLabel("Quantity", { exact: true }).fill("2");
  await editor.getByLabel("Unit", { exact: true }).fill("hour");
  await editor.getByLabel("Net unit price", { exact: true }).fill("30.00");
  await openPositionDetails(positionLine(editor));
  await editor.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  const save = responseFor(page, api + "/order-drafts", "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesOrderDraftView>(await save);
  expect(draft.draftReference).toMatch(/^ENT-\d{4}-\d{6,}$/u);
  expect(draft).toMatchObject({
    immediateSale: true,
    status: "draft",
    lines: [{ description, quantity: 2 }],
  });

  await editor
    .getByRole("link", { name: "Open direct sale", exact: true })
    .click();
  const orderView = page.getByTestId("sales-order-detail");
  await expect(
    orderView.getByRole("heading", { name: draft.draftReference, exact: true }),
  ).toBeVisible();
  expect(
    await body<SalesRecord>(
      await page.request.get(`${api}/records/order/${draft.id}`),
    ),
  ).toMatchObject({ immediateSale: true, draftReference: draft.draftReference, state: "draft" });
  await expect(
    orderView.getByRole("button", {
      name: "Release order",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await orderView
    .getByTestId("sales-document-primary")
    .getByRole("button", { name: "Book direct sale", exact: true })
    .click();
  const booking = page.getByTestId("sales-immediate-sale-form");
  await booking.getByLabel("Sold on", { exact: true }).fill(soldOn);
  const apiPath = `${api}/orders/${draft.id}/immediate-sale`;
  const original: { sale?: SalesImmediateSale; input?: unknown } = {};
  await page.route(
    (url) => url.pathname === apiPath,
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      original.input = route.request().postDataJSON();
      original.sale = await body<SalesImmediateSale>(await route.fetch());
      await route.fulfill({
        status: 502,
        json: { error: { code: "SYNTHETIC_REPLY_LOST" } },
      });
    },
    { times: 1 },
  );
  await booking
    .getByRole("button", { name: "Confirm direct sale", exact: true })
    .click();
  const retry = booking.getByRole("button", {
    name: "Retry direct sale",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  expect(original.sale).toMatchObject({
    orderId: draft.id,
    status: "invoicing",
    soldOn,
  });
  const response = responseFor(page, apiPath, "POST");
  await retry.click();
  const retried = await response;
  const sale = await body<SalesImmediateSale>(retried);
  expect(retried.request().postDataJSON()).toEqual(original.input);
  expect(sale).toEqual(original.sale);
  expect(sale.deliveryId).toBeUndefined();

  const invoice = page.getByTestId("sales-invoice-draft");
  const sources = invoice.getByTestId("sales-invoice-draft-immediate-sale");
  await expect(sources).toBeVisible();
  const saved = await body<SalesInvoiceDraft>(
    await page.request.get(`${api}/invoice-drafts/${sale.invoiceDraftId}`),
  );
  expect(saved).toMatchObject({
    immediateSale: { id: sale.saleId, orderId: draft.id, soldOn },
    lines: [{ quantity: 2, serviceProofId: expect.any(String) }],
    totals: { net: "60.00", tax: "11.40", gross: "71.40" },
  });
  const bookedOrderReference = saved.immediateSale!.orderReference;
  expect(bookedOrderReference).not.toBe(draft.draftReference);
  const tabs = page.getByRole("navigation", { name: "Open sales documents" });
  await expect(tabs.getByRole("button", { name: bookedOrderReference, exact: true })).toBeVisible();
  await expect(tabs.getByRole("button", { name: draft.draftReference, exact: true })).toHaveCount(0);
  await expect(
    invoice.getByRole("button", { name: "Discard draft", exact: true }),
  ).toHaveCount(0);
  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(sources).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await invoice
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await review
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await review.getByLabel("Issue date", { exact: true }).fill("2026-12-12");
  await review.getByLabel(/^Due date/).fill("2027-01-11");
  await review
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  const issueResult = responseFor(
    page,
    `${api}/invoice-drafts/${saved.id}/issue`,
    "POST",
  );
  await review
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const issued = await body<SalesInvoiceIssueReceipt>(await issueResult);
  const result = page.getByTestId("sales-invoice-detail");
  await expect(
    result.getByRole("heading", { name: issued.number, exact: true }),
  ).toBeVisible();
  expect(
    await body<SalesRecord>(
      await page.request.get(`${api}/records/invoice/${issued.id}`),
    ),
  ).toMatchObject({
    invoiceImmediateSale: { id: sale.saleId, orderId: draft.id, soldOn },
    invoiceAllocations: [
      {
        orderId: draft.id,
        deliveryId: null,
        quantity: 2,
        serviceProofId: expect.any(String),
      },
    ],
  });
  const pdf = await page.request.get(`${api}/invoices/${issued.id}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(issued.sha256);
  await page.goto(`${sales}/record?kind=order&id=${draft.id}`);
  await expect(
    orderView.getByRole("link", { name: "Open issued invoice", exact: true }),
  ).toBeVisible();
  expect(
    await body<SalesImmediateSale>(await page.request.get(apiPath)),
  ).toMatchObject({
    status: "issued",
    saleId: sale.saleId,
    invoiceDraftId: saved.id,
    issuedInvoiceId: issued.id,
  });
});

test("keeps the native direct sale booking reachable through published, profiled and restored order layouts", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, customerId } = fixture();
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      immediateSale: true,
      currency: "EUR",
      address: {
        street: "Direct sale fixture",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic consultation",
          quantity: 2,
          unit: "hour",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const key = salesOrderDetailStudioView.key;
  const path = `${projectApi}/studio/views/${key}`;
  let revision: number | undefined;
  let activeProfile: { path: string; revision: number } | undefined;

  const verify = async (label?: string) => {
    await page.goto(`${sales}/record?kind=order&mode=edit&id=${draft.id}`);
    const editor = orderDraft(page);
    await expect(editor).toBeVisible();
    if (label)
      await expect(
        editor.getByRole("group", { name: label, exact: true }),
      ).toBeVisible();
    await revealDraftPositions(page);
    await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
      "Synthetic consultation",
    );
    await expect(
      editor.getByRole("link", { name: "Open direct sale", exact: true }),
    ).toBeVisible();
    await editor
      .getByRole("link", { name: "Open direct sale", exact: true })
      .click();
    await expect(
      page
        .getByTestId("sales-order-detail")
        .getByRole("button", { name: "Book direct sale", exact: true }),
    ).toBeEnabled();
  };
  await verify();
  try {
    const configuration = salesOrderDraftStandardLayout("en");
    const placement = [...walkStudioNodes(configuration.nodes)].find(
      ({ node }) => node.id === "order-parties",
    )?.node;
    if (!placement || placement.kind !== "group")
      throw new Error("Missing registered order customer and address group");
    placement.title = "Counter sale lines";
    const current = await body<{ revision: number }>(
      await page.request.get(path),
    );
    const saved = await body<{ revision: number }>(
      await mutate(
        page,
        path + "/draft",
        {
          expectedRevision: current.revision,
          layout: configuration,
        },
        "PUT",
      ),
    );
    revision = (
      await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      )
    ).revision;
    await verify("Counter sale lines");
    placement.title = "Profile counter sale";
    const profileRoot = `${projectApi}/studio/profiles`;
    const profile = await body<{ id: string; revision: number }>(
      await mutate(page, profileRoot, {
        document: {
          schemaVersion: 1,
          name: "Synthetic direct sale layout",
          defaultForProject: true,
          views: [
            {
              viewKey: key,
              kind: "form",
              source: "configuration",
              configuration,
            },
          ],
        },
      }),
    );
    const profilePath = `${profileRoot}/${profile.id}`;
    const published = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: profile.revision,
      }),
    );
    activeProfile = { path: profilePath, revision: published.revision };
    await verify("Profile counter sale");
    expect(
      await body<SalesImmediateSale>(
        await page.request.get(`${api}/orders/${draft.id}/immediate-sale`),
      ),
    ).toEqual({
      orderId: draft.id,
      status: "draft",
    });
  } finally {
    if (activeProfile)
      await body(
        await mutate(page, activeProfile.path + "/archive", {
          expectedRevision: activeProfile.revision,
        }),
      );
    if (revision !== undefined)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify();
});
