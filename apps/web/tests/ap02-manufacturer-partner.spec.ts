import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Inventory, CRM, Sales and Purchasing fixtures",
);

test("reuses an Inventory manufacturer's partner for both customer and supplier profiles", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const partnerName = `AP02 Synthetic Manufacturer ${id}`;
  const contactName = `Inventory contact ${id}`;
  const billingLabel = `CRM billing ${id}`;
  const api = `/api/projects/${projectId}`;
  const project = `/p/${projectId}`;

  await signIn(page);
  const origin = new URL(page.url()).origin;
  const created = await page.request.post(`${api}/inventory/manufacturers`, {
    headers: { origin },
    data: {
      partnerName,
      contacts: [{ name: contactName, kind: "contact", preferred: true }],
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const manufacturer = (await created.json()) as {
    id: string;
    partnerId: string;
    contacts: Array<{ name: string }>;
  };
  expect(manufacturer.contacts).toEqual([
    expect.objectContaining({ name: contactName }),
  ]);

  const crmRecord = `${api}/crm/partners/${manufacturer.partnerId}`;
  const initialCrm = await page.request.get(crmRecord);
  expect(initialCrm.status(), await initialCrm.text()).toBe(200);
  expect(await initialCrm.json()).toMatchObject({
    id: manufacturer.partnerId,
    name: partnerName,
    contacts: [],
  });

  await page.goto(`${project}/sales/customers`);
  await page
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  const customer = page.getByRole("dialog", {
    name: "Create customer profile",
  });
  await customer
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await customer.getByRole("button", { name: "Search", exact: true }).click();
  await customer
    .getByRole("combobox", { name: "Partner", exact: true })
    .selectOption(manufacturer.partnerId);
  const salesWrite = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${api}/sales/customers`,
  );
  await customer.getByRole("button", { name: "Create", exact: true }).click();
  const salesProfile = await salesWrite;
  expect(salesProfile.status(), await salesProfile.text()).toBe(200);
  expect(await salesProfile.json()).toMatchObject({
    partnerId: manufacturer.partnerId,
  });
  await expect(customer).toBeHidden();
  await expect(
    page.getByRole("button", { name: partnerName, exact: true }),
  ).toBeVisible();

  await page.goto(`${project}/purchasing`);
  await page
    .getByRole("button", { name: "Register supplier", exact: true })
    .click();
  const supplier = page.getByRole("dialog", { name: "Register supplier" });
  await supplier
    .getByRole("textbox", { name: "Find business partner", exact: true })
    .fill(partnerName);
  await supplier.getByRole("button", { name: "Search", exact: true }).click();
  await supplier
    .getByRole("combobox", { name: "Business partner", exact: true })
    .selectOption(manufacturer.partnerId);
  const purchasingWrite = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${api}/purchasing/suppliers`,
  );
  await supplier.getByRole("button", { name: "Register", exact: true }).click();
  const supplierProfile = await purchasingWrite;
  expect(supplierProfile.status(), await supplierProfile.text()).toBe(200);
  expect(await supplierProfile.json()).toMatchObject({
    partnerId: manufacturer.partnerId,
  });
  await expect(supplier).toBeHidden();
  await expect(
    page.getByRole("button", { name: partnerName, exact: true }),
  ).toBeVisible();

  await page.goto(`${project}/crm/partners`);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const row = page.getByRole("button", { name: partnerName, exact: true });
  await expect(row).toHaveCount(1);
  await row.click();
  await page.getByRole("tab", { name: "Addresses", exact: true }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Purpose", exact: true })
    .selectOption("billing");
  await page.getByLabel("Label", { exact: true }).fill(billingLabel);
  await page
    .getByLabel("Street", { exact: true })
    .fill("Synthetic Billing Street");
  await page.getByLabel("City", { exact: true }).fill("Berlin");
  await page.getByLabel("Postcode", { exact: true }).fill("10115");
  await page
    .getByLabel("Country code (ISO, 2 letters)", { exact: true })
    .fill("DE");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(billingLabel, { exact: false })).toBeVisible();

  const crm = await page.request.get(crmRecord);
  expect(crm.status(), await crm.text()).toBe(200);
  expect(await crm.json()).toMatchObject({
    id: manufacturer.partnerId,
    contacts: [],
    addresses: [
      expect.objectContaining({ kind: "billing", label: billingLabel }),
    ],
  });
  const inventory = await page.request.get(
    `${api}/inventory/manufacturers/${manufacturer.id}`,
  );
  expect(inventory.status(), await inventory.text()).toBe(200);
  expect(await inventory.json()).toMatchObject({
    partnerId: manufacturer.partnerId,
    addresses: [],
    contacts: manufacturer.contacts,
  });
  await page.screenshot({
    path: testInfo.outputPath("ap02-manufacturer-crm-billing.png"),
  });
});
