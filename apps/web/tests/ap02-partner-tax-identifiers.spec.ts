import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM, Sales and Purchasing fixtures",
);

test("updates one protected set of tax identifiers for a shared customer and supplier", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = `/api/projects/${projectId}`;
  const name = `AP02 Tax Partner ${randomUUID().slice(0, 8)}`;
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(api + "/crm/counterparties", {
    headers,
    data: { name, roles: ["customer", "supplier"] },
  });
  expect(created.status(), await created.text()).toBe(200);
  const partner = await created.json();
  expect(partner.roles).toEqual(["customer", "supplier"]);
  const partnerId: string = partner.id;
  const customer = await page.request.post(api + "/sales/customers", {
    headers,
    data: { partnerId },
  });
  expect(customer.status(), await customer.text()).toBe(200);
  const supplier = await page.request.post(api + "/purchasing/suppliers", {
    headers,
    data: { partnerId },
  });
  expect(supplier.status(), await supplier.text()).toBe(200);

  await page.goto(`/p/${projectId}/crm/partners`);
  await page.getByRole("searchbox", { name: "Search partners" }).fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await openPartnerSection(page, "Tax identifiers");
  const region = page.getByRole("region", { name: "Tax identifiers" });

  await region
    .getByRole("button", { name: "Edit VAT identification number" })
    .click();
  const vat = page.getByRole("dialog", {
    name: "Edit VAT identification number",
  });
  await vat.getByLabel("Issuing country").selectOption("DE");
  await vat.getByLabel("VAT identification number").fill("FR000000001");
  await vat.getByRole("button", { name: "Save", exact: true }).click();
  await expect(vat.getByRole("alert")).toContainText(
    "Check the issuing country",
  );
  await vat.getByLabel("VAT identification number").fill("de 000000001");
  await vat.getByRole("button", { name: "Save", exact: true }).click();
  await expect(region.getByText("DE000000001 · Germany")).toBeVisible();

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(region.getByText("DE000000001 · Germany")).toBeVisible();
  await region
    .getByRole("button", { name: "Edit National tax number" })
    .click();
  const national = page.getByRole("dialog", {
    name: "Edit National tax number",
  });
  await national.getByLabel("Issuing country").selectOption("DE");
  await national.getByLabel("National tax number").fill("00/000/00001");
  await national.getByRole("button", { name: "Save", exact: true }).click();
  await expect(region.getByText("00/000/00001 · Germany")).toBeVisible();
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }

  const stored = await page.request.get(
    `${api}/crm/partners/${partnerId}/tax-identifiers`,
  );
  expect(stored.status(), await stored.text()).toBe(200);
  expect(await stored.json()).toEqual({
    version: 2,
    vatId: { countryCode: "DE", number: "DE000000001" },
    nationalTaxNumber: { countryCode: "DE", number: "00/000/00001" },
  });

  await region
    .getByRole("button", { name: "Edit VAT identification number" })
    .click();
  await vat.getByRole("button", { name: "Remove identifier" }).click();
  await expect(region.getByText("DE000000001 · Germany")).toBeHidden();
  await expect(region.getByText("00/000/00001 · Germany")).toBeVisible();
});
