import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_SALES_EXPORT_EVIDENCE !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and the synthetic export evidence project",
);

test("blocks export invoice review until transport evidence is confirmed", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const api = `/api/projects/${projectId}`;
  const sales = `${api}/finance/sales`;
  const day = new Date().toISOString().slice(0, 10);
  const suffix = randomUUID().slice(0, 8);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  const companyData = `/api/management/projects/${projectId}/company-data`;
  const { version } = await body<{ version: number }>(
    await page.request.get(companyData),
  );
  await body(
    await mutate(
      page,
      companyData,
      {
        version,
        profile: {
          ...emptyCompanyProfile,
          legalName: "Synthetic German exporter",
          vatId: "DE000000001",
          address: {
            ...emptyCompanyProfile.address,
            street: "1 Synthetic Street",
            postalCode: "10115",
            city: "Berlin",
            country: "DE",
          },
        },
      },
      "PUT",
    ),
  );
  const issuer = await body<{ id: string }>(
    await mutate(page, `${sales}/issuer-releases`, {
      profileVersion: version + 1,
      confirmed: true,
      fields: ["legalName", "address", "vatId"],
    }),
  );
  const customer = await body<{ id: string }>(
    await mutate(page, `${api}/sales/customers`, {
      partnerName: "Synthetic export customer " + suffix,
      partnerKind: "business",
    }),
  );
  const stock = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/items`, {
      sku: "EXPORT-QA-" + suffix,
      variant: "Synthetic export article",
      unit: "piece",
      location: "Synthetic export warehouse",
    }),
  );
  await body(
    await mutate(page, `${api}/inventory/items/${stock.id}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 2,
      reason: "Synthetic export acceptance",
    }),
  );

  const orderDraft = await body<SalesOrderDraftView>(
    await mutate(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      taxContext: {
        countryCode: "CH",
        on: day,
        treatment: "export",
        dispatchCountry: "DE",
      },
      address: {
        street: "1 Synthetic Street",
        postalCode: "8001",
        city: "Zürich",
        countryCode: "CH",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic export article",
          itemId: stock.id,
          quantity: 2,
          unit: "piece",
          unitNet: "100.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  expect(orderDraft.lines[0]).toMatchObject({ taxBasisPoints: 0 });
  const orderPath = `${sales}/orders/${orderDraft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(orderPath + "/release-preview"),
  );
  const order = await body<{ lines: [{ id: string }] }>(
    await mutate(page, orderPath + "/release", {
      expectedVersion: orderDraft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  const lines = [{ lineId: order.lines[0].id, quantity: 2 }];
  await body(
    await mutate(page, orderPath + "/reserve", {
      externalKey: randomUUID(),
      lines,
    }),
  );
  const delivery = await body<{ id: string }>(
    await mutate(page, orderPath + "/deliver", {
      externalKey: randomUUID(),
      deliveredOn: day,
      lines,
    }),
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, sales + "/invoice-drafts", {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines,
    }),
  );
  const draftApi = `${sales}/invoice-drafts/${draft.id}`;
  await page.goto(
    `/p/${projectId}/sales/record?kind=invoice&mode=draft&id=${draft.id}`,
  );
  await page
    .getByTestId("sales-invoice-draft")
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  const evidence = dialog.getByRole("region", {
    name: "VAT exemption evidence",
    exact: true,
  });
  await expect(
    evidence.getByRole("heading", { name: "Export", exact: true }),
  ).toBeVisible();
  await expect(
    evidence.getByText("Delivery evidence pending", { exact: true }),
  ).toBeVisible();
  await expect(
    evidence.getByRole("button", { name: "Check VAT ID with VIES" }),
  ).toHaveCount(0);
  await dialog
    .getByRole("combobox", { name: "Approved issuer" })
    .selectOption(issuer.id);
  await dialog.getByLabel("Issue date", { exact: true }).fill(day);
  await dialog.getByLabel(/^Due date/).fill(day);
  const preview = dialog.getByRole("button", {
    name: "Preview issuance",
    exact: true,
  });
  await preview.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "The VAT-exempt final invoice needs confirmed evidence.",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await evidence
    .getByLabel("Evidence reference", { exact: true })
    .fill("SYNTHETIC-EXPORT-" + suffix);
  await evidence.getByLabel("Evidence as PDF", { exact: true }).setInputFiles({
    name: "synthetic-export.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 Synthetic export proof"),
  });
  const save = evidence.getByRole("button", {
    name: "Save evidence",
    exact: true,
  });
  await expect(save).toBeDisabled();
  await evidence.getByRole("checkbox").check();
  const uploaded = responseFor(
    page,
    `${sales}/deliveries/${delivery.id}/cross-border-evidence`,
    "POST",
  );
  await save.click();
  expect(await body(await uploaded)).toMatchObject({ status: "recorded" });
  await expect(
    evidence.getByText("Delivery evidence confirmed", { exact: true }),
  ).toBeVisible();
  await expect(
    evidence.getByRole("link", {
      name: "Download delivery evidence",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("combobox", { name: "Approved issuer" }),
  ).toHaveValue(issuer.id);
  await expect(dialog.getByLabel(/^Due date/)).toHaveValue(day);

  const approved = responseFor(page, draftApi + "/issue-preview", "POST");
  await preview.click();
  expect(await body(await approved)).toMatchObject({
    totals: { net: "200.00", tax: "0.00", gross: "200.00" },
  });
  await expect(
    dialog.getByRole("button", { name: "Confirm issue", exact: true }),
  ).toBeEnabled();
});
