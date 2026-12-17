import { chooseSalesCustomerByName } from "./ap08-search-helpers";
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM and Sales fixtures",
);

test("edits delivery defaults and shows the chosen delivery details in the Sales offer", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const customerName = `AP02 Delivery Customer ${id}`;
  const defaultTerms = "Deliver on a weekday";
  const selectedTerms = "Deliver on a Friday";
  const dispatch = "Call reception before unloading";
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
        `AP02-DELIVERY-${id},${customerName},${partnerId},AP02 Contact,ap02-${id}@example.invalid`,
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

  await page.goto(`${project}/sales/customers`);
  const search = page.getByRole("searchbox", {
    name: "Name or customer number",
  });
  await search.fill(customerName);
  await search.press("Enter");
  await page.getByRole("button", { name: customerName, exact: true }).click();
  await page.getByRole("tab", { name: "Terms", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Delivery terms", exact: true })
    .fill(defaultTerms);
  await page
    .getByRole("textbox", {
      name: "Internal dispatch instructions",
      exact: true,
    })
    .fill(dispatch);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(dispatch, { exact: true })).toBeVisible();

  await page.goto(`${project}/sales?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomerByName(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customerName,
  );
  await expect(form.getByText(defaultTerms, { exact: true })).toBeVisible();
  await expect(form.getByText(dispatch, { exact: true })).toBeVisible();
  await form
    .getByRole("combobox", { name: "Delivery terms", exact: true })
    .selectOption("custom");
  await form
    .getByRole("textbox", { name: "Delivery terms text", exact: true })
    .fill(selectedTerms);
  await form.getByLabel("Recipient name", { exact: true }).fill(customerName);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Synthetic Lane");
  await form.getByLabel("Country code", { exact: true }).fill("DE");
  await form
    .getByLabel("Service / description", { exact: true })
    .fill("Synthetic Sales service");
  await openPositionDetails(positionLine(form));
  await form.getByLabel("Tax rate (%)", { exact: true }).fill("0");
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/finance/sales/offers"),
  );
  await form.getByRole("button", { name: "Save offer", exact: true }).click();
  const created = await save;
  expect(created.status(), await created.text()).toBe(200);
  const { id: offerId } = (await created.json()) as { id: string };

  await page.goto(`${project}/sales/record?kind=offer&id=${offerId}`);
  const instructions = page.getByText(dispatch, { exact: true });
  await expect(instructions).toBeVisible();
  await expect(page.getByText(selectedTerms, { exact: true })).toBeVisible();
  await expect(page.getByText(defaultTerms, { exact: true })).toHaveCount(0);
  for (const width of [1440, 761, 760, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await instructions.scrollIntoViewIfNeeded();
    await expect(instructions).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.screenshot({
    path: testInfo.outputPath("ap02-sales-delivery-details-390.png"),
  });
});
