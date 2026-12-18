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

test("selects customer addresses and reads their frozen values on the Sales offer", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const customerName = `AP02 Address Customer ${id}`;
  const api = `/api/projects/${projectId}`;
  const project = `/p/${projectId}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(`${api}/crm/partners`, {
    headers,
    data: { name: customerName, kind: "business" },
  });
  expect(created.status(), await created.text()).toBe(200);
  const { id: partnerId } = (await created.json()) as { id: string };
  const imported = await page.request.post(`${api}/crm/clients/import`, {
    headers,
    data: {
      csv: [
        "externalKey,company,counterpartyId,contact,email",
        `AP02-ADDRESS-${id},${customerName},${partnerId},AP02 Contact,ap02-${id}@example.invalid`,
      ].join("\n"),
      confirm: true,
    },
  });
  expect(imported.status(), await imported.text()).toBe(200);
  const partnerPath = `${api}/crm/partners/${partnerId}`;
  async function saveAddress(address: {
    kind: "main" | "billing" | "shipping";
    label: string;
    street: string;
    isDefault: boolean;
  }) {
    const current = await page.request.get(partnerPath);
    expect(current.status()).toBe(200);
    const { version } = await current.json();
    const response = await page.request.patch(partnerPath, {
      headers,
      data: {
        operation: "save_address",
        version,
        address: {
          ...address,
          city: "Ottawa",
          countryCode: "CA",
          postalCode: "K1A 0B1",
        },
      },
    });
    expect(response.status(), await response.text()).toBe(200);
  }
  await saveAddress({
    kind: "main",
    label: "Main office",
    street: "Original Main Street",
    isDefault: true,
  });
  await saveAddress({
    kind: "billing",
    label: "Accounting",
    street: "Accounts Avenue",
    isDefault: false,
  });
  await saveAddress({
    kind: "shipping",
    label: "Usual dock",
    street: "Usual Dock Lane",
    isDefault: true,
  });
  await saveAddress({
    kind: "shipping",
    label: "Alternate depot",
    street: "Alternate Depot Road",
    isDefault: false,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${project}/sales?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomerByName(
    form.getByRole("combobox", { name: "Customer", exact: true }),
    customerName,
  );
  const billing = form.getByRole("combobox", {
    name: "Customer billing address",
    exact: true,
  });
  const shipping = form.getByRole("combobox", {
    name: "Customer shipping address",
    exact: true,
  });
  await expect(billing.locator("option:checked")).toHaveText(
    "Default address · Main office",
  );
  await billing.selectOption({
    label: "Accounting · Accounts Avenue · Ottawa · CA",
  });
  await expect(shipping.locator("option:checked")).toHaveText(
    "Default address · Usual dock",
  );
  await shipping.selectOption({
    label: "Alternate depot · Alternate Depot Road · Ottawa · CA",
  });
  await form
    .getByLabel("Service / description", { exact: true })
    .fill("Synthetic Sales addresses");
  await openPositionDetails(positionLine(form));
  await form.getByLabel("Tax rate (%)", { exact: true }).fill("0");
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/finance/sales/offers"),
  );
  await form.getByRole("button", { name: "Save offer", exact: true }).click();
  const response = await save;
  expect(response.status(), await response.text()).toBe(200);
  const offer = await response.json();
  expect(offer.snapshot).toMatchObject({
    recipient: { address: "Accounts Avenue\nK1A 0B1 Ottawa", country: "CA" },
    documentAddresses: {
      billing: { street: "Accounts Avenue" },
      shipping: { street: "Alternate Depot Road" },
    },
    destination: { kind: "delivery", country: "CA" },
  });
  await page.goto(`${project}/sales/record?kind=offer&id=${offer.id}`);
  const address = page
    .getByRole("definition")
    .filter({ hasText: "Alternate Depot Road" });
  await expect(address).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await address.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath(`ap02-sales-document-addresses-${width}.png`),
      });
  }
});
