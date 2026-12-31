import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { closeDraftBillingAddress, revealDraftBillingAddress } from "./ap08-order-workspace-helpers";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_SALES_COUNTRY_VAT !== "1" || !existsSync(SEED),
  "needs an isolated AP08 project with a synthetic issuer and taxable service",
);

test("applies automatic domestic VAT, reports cross-border review and reopens the saved tax context", async ({
  page,
}) => {
  const { positionProjectId: projectId, positions: { customerId, serviceArticleId } } =
    JSON.parse(readFileSync(SEED, "utf8")) as {
      positionProjectId: string;
      positions: { customerId: string; serviceArticleId: string };
    };
  const sales = `/api/projects/${projectId}/finance/sales`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  const line = {
    id: randomUUID(),
    articleId: serviceArticleId,
    description: "Synthetic VAT service",
    quantity: 1,
    unit: "hour",
    unitNet: "100.00",
    taxBasisPoints: 0,
  };
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "1 Synthetic Street",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [line],
    }),
  );

  const draftUrl = `/p/${projectId}/sales/record?kind=order&mode=edit&id=${draft.id}`;
  await page.goto(draftUrl);
  const editor = page.getByTestId("sales-order-draft");
  const tax = editor.getByRole("group", { name: "VAT", exact: true });
  const position = positionLine(editor);
  await expect(tax).toContainText("DE → DE · Domestic VAT");
  await openPositionDetails(position);
  const taxRate = position.getByLabel("Tax rate (%)", { exact: true });
  await expect(taxRate).toHaveValue("19");
  await expect(taxRate).not.toBeEditable();

  await page.setViewportSize({ width: 390, height: 844 });
  await revealDraftBillingAddress(editor);
  const billing = editor.getByRole("dialog", { name: "Billing address", exact: true });
  const country = billing.getByLabel("Country code", { exact: true });
  await country.fill("AT");
  await closeDraftBillingAddress(editor);
  await expect(tax.getByRole("alert")).toContainText("Review reverse charge");
  const save = editor.getByRole("button", { name: "Save draft", exact: true });
  await expect(save).toBeDisabled();

  await revealDraftBillingAddress(editor);
  await country.fill("DE");
  await closeDraftBillingAddress(editor);
  await expect(tax.getByRole("alert")).toHaveCount(0);
  await expect(save).toBeEnabled();
  const saved = responseFor(page, `${sales}/order-drafts/${draft.id}`, "PATCH");
  await save.click();
  expect(await body(await saved)).toMatchObject({
    taxContext: {
      countryCode: "DE",
      dispatchCountry: "DE",
      treatment: "taxable",
      automatic: true,
    },
    lines: [{
      taxBasisPoints: 1900,
      taxEvidence: { status: "resolved", countryCode: "DE" },
    }],
  });
  await page.goto(draftUrl);
  await expect(tax).toContainText("DE → DE · Domestic VAT");

  // A rate lookup does not claim that a cross-border service can be booked.
  expect(await body(await mutate(page, `${sales}/tax-preview`, {
    reference: { customerId },
    taxContext: { countryCode: "AT", on: "2026-12-20", treatment: "taxable" },
    lines: [{ id: line.id, articleId: serviceArticleId, taxBasisPoints: 0 }],
  }))).toMatchObject({
    lines: [{ taxBasisPoints: 2000, taxEvidence: { status: "resolved", countryCode: "AT" } }],
  });
});
