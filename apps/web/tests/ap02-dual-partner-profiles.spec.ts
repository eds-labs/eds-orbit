import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

type Profile = {
  id: string;
  partnerId: string;
  number: number;
  active: boolean;
};

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 browser fixture",
);

test("registers both profiles on one partner and resolves existing roles", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const party = `AP02 Dual Profile ${randomUUID().slice(0, 8)} GmbH`;
  const base = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  await signIn(page);
  await page.goto(base + "/purchasing");
  await page
    .getByRole("button", { name: "Create supplier", exact: true })
    .click();
  const supplierDialog = page.getByRole("dialog", { name: "Create supplier" });
  await supplierDialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(party);
  await supplierDialog
    .getByText("No matching business partners found.", { exact: true })
    .waitFor();
  const supplierResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === api + "/purchasing/suppliers",
  );
  await supplierDialog
    .getByRole("button", { name: "Create supplier", exact: true })
    .click();
  const supplier = (await (await supplierResponse).json()) as Profile;
  expect(supplier.number).toBeGreaterThan(0);
  await expect(page).toHaveURL(new RegExp(`supplier=${supplier.id}`));
  await page
    .getByRole("link", { name: "Open business partner", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`partner=${supplier.partnerId}`));

  const customerResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === api + "/sales/customers",
  );
  await page
    .getByRole("link", { name: "Set up as customer", exact: true })
    .click();
  const customerDialog = page.getByRole("dialog", { name: "Create customer" });
  await expect(
    customerDialog.getByText(party, { exact: true }).first(),
  ).toBeVisible();
  await customerDialog
    .getByRole("button", { name: `Use as customer: ${party}`, exact: true })
    .click();
  const customer = (await (await customerResponse).json()) as Profile;
  expect(customer).toMatchObject({
    partnerId: supplier.partnerId,
    active: true,
  });
  expect(customer.id).not.toBe(supplier.id);
  expect(customer.number).toBeGreaterThan(0);
  await expect(page).toHaveURL(new RegExp(`customer=${customer.id}`));

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Customer profile active", exact: true })
    .uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Customer archived", { exact: true }).first(),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Open business partner", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Open customer profile", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open supplier profile", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("dual-profile-partner-1280.png"),
    fullPage: true,
  });

  await page
    .getByRole("link", { name: "Open supplier profile", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`supplier=${supplier.id}`));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByText("Supplier active", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("dual-profile-supplier-390.png"),
    fullPage: true,
  });

  await page.goto(base + "/purchasing");
  await page
    .getByRole("button", { name: "Create supplier", exact: true })
    .click();
  await supplierDialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(party);
  await expect(
    supplierDialog.getByRole("button", {
      name: "Create supplier",
      exact: true,
    }),
  ).toBeDisabled();
  await supplierDialog
    .getByRole("button", { name: "Open supplier", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`supplier=${supplier.id}`));
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    page.getByText("Lieferant aktiv", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Geschäftspartner öffnen", exact: true })
    .click();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "Kundenprofil" })
      .filter({ hasText: "Archiviert" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Lieferantenprofil öffnen", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("dual-profile-partner-de-390.png"),
    fullPage: true,
  });
});
