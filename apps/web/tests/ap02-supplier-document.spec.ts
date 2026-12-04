import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and purchasable article fixture",
);

test("selects scoped supplier contacts and an ordering address and keeps both on the issued order", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  async function send(method: "POST" | "PATCH", path: string, data: object) {
    const response = await page.request.fetch(api + path, {
      method,
      headers: { origin },
      data,
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }

  const name = `AP02 Document Vendor ${randomUUID().slice(0, 8)}`;
  let partner = await send("POST", "/crm/partners", { name, kind: "business" });
  const supplier = await send("POST", "/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const crm = `/crm/partners/${partner.id}`;
  const contacts = [
    { kind: "sales", name: "Synthetic company sales" },
    { kind: "inside_sales", name: "Synthetic inside sales" },
    { kind: "accounting", name: "Synthetic vendor accounts" },
    { kind: "support", name: "Synthetic technical support" },
  ];
  for (const contact of contacts) {
    partner = await send("PATCH", crm, {
      version: partner.version,
      operation: "save_contact",
      contact: { ...contact, preferred: false },
    });
  }
  const address = {
    kind: "ordering",
    street: "Original vendor address",
    houseNumber: "16",
    city: "Bern",
    postalCode: "3027",
    countryCode: "CH",
    isDefault: true,
  };
  partner = await send("PATCH", crm, {
    version: partner.version,
    operation: "save_address",
    address,
  });
  const result = await page.request.get(
    `${api}/purchasing/articles?q=AP02-SOURCE-ARTICLE`,
  );
  expect(result.ok(), await result.text()).toBeTruthy();
  const [article] = (await result.json()).items;
  const supplierPath = `/purchasing/suppliers/${supplier.id}`;
  const source = await send("POST", supplierPath + "/sources", {
    articleId: article.id,
    supplierSku: "FIXTURE-SUPPLIER-DOC",
  });
  await send("POST", supplierPath + `/sources/${source.id}/prices`, {
    version: source.version,
    currency: "EUR",
    unitCode: "piece",
    net: "12.5",
    validFrom: "2026-01-01",
  });

  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  const navigation = page.getByRole("navigation", { name: "Detail sections" });
  await navigation
    .getByRole("button", { name: "Order contacts and addresses", exact: true })
    .click();
  for (const contact of contacts) {
    await expect(page.getByText(contact.name, { exact: false })).toBeVisible();
  }
  const filter = page.getByRole("searchbox", {
    name: "Filter contacts and addresses",
  });
  await filter.fill("accounts");
  await expect(
    page.getByText("Synthetic vendor accounts", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("Synthetic company sales", { exact: false }),
  ).toHaveCount(0);

  await navigation
    .getByRole("button", { name: "Sources", exact: true })
    .click();
  await page.getByRole("button", { name: "Prices", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  await dialog.getByText("Purchase order drafts", { exact: true }).click();
  const form = dialog.getByRole("form", {
    name: "Purchase order draft",
    exact: true,
  });
  await form
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await form
    .getByRole("combobox", { name: "Purchasing unit", exact: true })
    .selectOption("piece");
  await form.getByLabel("Price date", { exact: true }).fill("2026-12-01");
  const section = form.getByText("Order contact and supplier address", {
    exact: true,
  });
  await section.click();
  const contactSelect = form.getByRole("combobox", {
    name: "Supplier order contact",
    exact: true,
  });
  await contactSelect.selectOption({
    label: "Sales · Synthetic company sales",
  });
  await form
    .getByRole("combobox", { name: "Supplier ordering address", exact: true })
    .selectOption({
      label: "Ordering address · Original vendor address · Bern",
    });
  await section.click();
  const save = form.getByRole("button", {
    name: "Save order draft",
    exact: true,
  });
  await expect(save).toBeEnabled();
  const [draftResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `${api}/purchasing/order-drafts` &&
        response.request().method() === "POST",
    ),
    save.click(),
  ]);
  expect(draftResponse.ok(), await draftResponse.text()).toBeTruthy();
  const draft = await draftResponse.json();
  await expect(
    dialog.getByText("Saved supplier ordering address", { exact: true }),
  ).toBeVisible();
  expect(draft.supplierDocument).toMatchObject({
    address: { countryCode: "CH", street: address.street },
    contact: { name: contacts[0]!.name, kind: "sales" },
  });
  await send("PATCH", crm, {
    version: partner.version,
    operation: "save_address",
    id: draft.supplierDocument.address.id,
    address: { ...address, street: "Updated CRM street" },
  });
  const issued = await send(
    "POST",
    `/purchasing/order-drafts/${draft.id}/issue`,
    {
      requestId: randomUUID(),
      shipTo: {
        name: "AP02 Receiving",
        street: "Synthetic Warehouse Street",
        city: "Berlin",
        postalCode: "10115",
        country: "DE",
      },
    },
  );
  expect(issued.supplierDocument).toEqual(draft.supplierDocument);
  await page.goto(`/p/${projectId}/purchasing/orders?order=${issued.id}`);
  const savedAddress = page.getByText(address.street, { exact: false });
  await expect(savedAddress).toBeVisible();
  await expect(
    page.getByText("Synthetic Warehouse Street", { exact: false }),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await savedAddress.evaluate((node) =>
      node.scrollIntoView({ block: "center" }),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(`ap02-supplier-document-order-${width}.png`),
      });
    }
  }
});
