import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM, Sales and Finance fixtures",
);

test("edits customer currency and payment defaults and freezes them in the Sales offer", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const customerName = `AP02 Terms Customer ${id}`;
  const methodName = `AP02 Transfer ${id}`;
  const termName = `AP02 Net 30 ${id}`;
  const api = `/api/projects/${projectId}`;
  const project = `/p/${projectId}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const partner = await page.request.post(`${api}/crm/partners`, {
    headers,
    data: { name: customerName, kind: "business" },
  });
  expect(partner.status(), await partner.text()).toBe(200);
  const { id: partnerId } = (await partner.json()) as { id: string };
  const company = await page.request.post(`${api}/crm/clients/import`, {
    headers,
    data: {
      csv: [
        "externalKey,company,counterpartyId,contact,email",
        `AP02-TERMS-${id},${customerName},${partnerId},AP02 Contact,ap02-${id}@example.invalid`,
      ].join("\n"),
      confirm: true,
    },
  });
  expect(company.status(), await company.text()).toBe(200);
  const profile = await page.request.post(`${api}/sales/customers`, {
    headers,
    data: { partnerId },
  });
  expect(profile.status(), await profile.text()).toBe(200);
  const method = await page.request.post(`${api}/finance/payment-conditions`, {
    headers,
    data: {
      kind: "method",
      code: `TRANSFER-${id}`,
      name: methodName,
      validFrom: null,
      validUntil: null,
    },
  });
  expect(method.status(), await method.text()).toBe(200);
  const { id: methodId } = (await method.json()) as { id: string };
  const term = await page.request.post(`${api}/finance/payment-conditions`, {
    headers,
    data: {
      kind: "term",
      code: `NET30-${id}`,
      name: termName,
      validFrom: null,
      validUntil: null,
      dueDays: 30,
      discount: { days: 0, basisPoints: 150 },
    },
  });
  expect(term.status(), await term.text()).toBe(200);
  const { id: termId } = (await term.json()) as { id: string };

  await page.goto(`${project}/sales/customers`);
  const search = page.getByRole("searchbox", {
    name: "Name or customer number",
  });
  await search.fill(customerName);
  await search.press("Enter");
  await page.getByRole("button", { name: customerName, exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const currency = page.getByRole("combobox", { name: "Default currency" });
  const paymentMethod = page.getByRole("combobox", {
    name: "Default payment method",
  });
  const paymentTerm = page.getByRole("combobox", {
    name: "Default payment term",
  });
  await currency.selectOption("CHF");
  await paymentMethod.selectOption(methodId);
  await paymentTerm.selectOption(termId);
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(currency).toHaveValue("CHF");
  await expect(paymentMethod).toHaveValue(methodId);
  await expect(paymentTerm).toHaveValue(termId);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(
    page.getByText(`${termName} (NET30-${id})`, { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("sales-customer-defaults-1280.png"),
  });

  await page.goto(`${project}/sales`);
  await page.getByText("Create offer", { exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  await form
    .getByRole("combobox", { name: "CRM customer", exact: true })
    .selectOption({ label: customerName });
  await expect(
    form.getByRole("option", { name: "CHF · Customer default" }),
  ).toHaveCount(1);
  await form.getByLabel("Recipient name", { exact: true }).fill(customerName);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Synthetic Lane");
  await form.getByLabel("Country code", { exact: true }).fill("CH");
  await form
    .getByLabel("Service / description", { exact: true })
    .fill("Synthetic Sales service");
  await form.getByLabel("Quantity", { exact: true }).fill("1");
  await form.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await form.getByLabel("Tax rate (%)", { exact: true }).fill("0");
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/finance/sales/offers"),
  );
  await form.getByRole("button", { name: "Save offer", exact: true }).click();
  const created = await save;
  expect(created.status(), await created.text()).toBe(200);
  expect(await created.json()).toMatchObject({
    snapshot: {
      currency: "CHF",
      paymentConditions: {
        method: { id: methodId, version: 1 },
        term: {
          id: termId,
          version: 1,
          dueDays: 30,
          discount: { days: 0, basisPoints: 150 },
        },
      },
    },
  });
  await expect(
    page.getByRole("heading", { name: `${customerName} · B2B · CHF` }),
  ).toBeVisible();
  await expect(
    page.getByText(`Payment method: ${methodName}`, { exact: true }),
  ).toBeVisible();
});
