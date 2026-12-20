import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_SALES_COUNTRY_VAT !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and a synthetic Sales and Inventory project",
);

test("applies German and Austrian rates in the order editor and reopens the saved tax context", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const api = `/api/projects/${projectId}`;
  const sales = `${api}/finance/sales`;
  const suffix = randomUUID().slice(0, 8);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  const { items: classes } = await body<{
    items: { id: string; managedKind: string | null }[];
  }>(await page.request.get(`${api}/inventory/tax-classes`));
  const taxClassId = classes.find(
    ({ managedKind }) => managedKind === "standard",
  )?.id;
  expect(taxClassId).toBeTruthy();
  const customer = await body<{ id: string }>(
    await mutate(page, `${api}/sales/customers`, {
      partnerName: "Synthetic VAT customer " + suffix,
      partnerKind: "business",
    }),
  );
  const article = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/articles`, {
      sku: "VAT-SALES-" + suffix,
      name: "Synthetic VAT article",
      baseUnitCode: "piece",
      activate: true,
      master: { taxClassId },
    }),
  );
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: {
        street: "1 Synthetic Street",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic VAT article",
          articleId: article.id,
          quantity: 1,
          unit: "piece",
          unitNet: "100.00",
          taxBasisPoints: 0,
        },
      ],
    }),
  );

  const draftUrl = `/p/${projectId}/sales/record?kind=order&mode=edit&id=${draft.id}`;
  await page.goto(draftUrl);
  const editor = page.getByTestId("sales-order-draft");
  const tax = editor.getByRole("group", { name: "VAT", exact: true });
  const treatment = tax.getByRole("combobox", {
    name: "Tax treatment",
    exact: true,
  });
  await expect(treatment).toHaveValue("manual");
  await treatment.selectOption("taxable");
  await expect(
    tax.getByRole("combobox", { name: "Tax country", exact: true }),
  ).toHaveValue("DE");
  await tax.getByLabel("Tax date", { exact: true }).fill("2026-12-20");
  const review = tax.getByRole("button", {
    name: "Confirm tax treatment and apply rates",
    exact: true,
  });
  const german = responseFor(page, `${sales}/tax-preview`, "POST");
  await review.click();
  expect(await body(await german)).toMatchObject({
    lines: [
      {
        taxBasisPoints: 1900,
        taxEvidence: { status: "resolved", countryCode: "DE" },
      },
    ],
  });
  await expect(tax.getByRole("status")).toHaveText("Tax rates checked.");

  await page.setViewportSize({ width: 390, height: 844 });
  await tax
    .getByRole("combobox", { name: "Tax country", exact: true })
    .selectOption("AT");
  const austrian = responseFor(page, `${sales}/tax-preview`, "POST");
  await review.click();
  expect(await body(await austrian)).toMatchObject({
    lines: [
      {
        taxBasisPoints: 2000,
        taxEvidence: { status: "resolved", countryCode: "AT" },
      },
    ],
  });
  await expect(tax.getByRole("status")).toHaveText("Tax rates checked.");

  const saved = responseFor(page, `${sales}/order-drafts/${draft.id}`, "PATCH");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  expect(await body(await saved)).toMatchObject({
    taxContext: { countryCode: "AT", on: "2026-12-20", treatment: "taxable" },
    lines: [
      {
        taxBasisPoints: 2000,
        taxEvidence: { status: "resolved", countryCode: "AT" },
      },
    ],
  });
  await page.goto(draftUrl);
  await expect(
    tax.getByRole("combobox", { name: "Tax country", exact: true }),
  ).toHaveValue("AT");
  await expect(tax.getByLabel("Tax date", { exact: true })).toHaveValue(
    "2026-12-20",
  );
});
