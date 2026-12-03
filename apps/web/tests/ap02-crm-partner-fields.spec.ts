import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM and Inventory fixtures",
);

async function fixture(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const url = `/p/${projectId}/crm/partners`;
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8);
  return { api, url, headers, id };
}

async function save(page: Page) {
  const button = page.getByRole("button", { name: "Save", exact: true });
  await button.click();
  await expect(button).toBeHidden();
}

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

test("renames one shared partner and retains its manufacturer, customer and supplier identities", async ({
  page,
}) => {
  const { api, url, headers, id } = await fixture(page);
  const before = `AP02 Original Name ${id}`;
  const after = `AP02 Renamed Société ${id}`;
  const manufacturer = await page.request.post(
    `${api}/inventory/manufacturers`,
    {
      headers,
      data: { partnerName: before },
    },
  );
  expect(manufacturer.status(), await manufacturer.text()).toBe(200);
  const maker = await manufacturer.json();
  const partnerId: string = maker.partnerId;
  const customer = await page.request.post(`${api}/sales/customers`, {
    headers,
    data: { partnerId },
  });
  expect(customer.status(), await customer.text()).toBe(200);
  const buyer = await customer.json();
  const supplier = await page.request.post(`${api}/purchasing/suppliers`, {
    headers,
    data: { partnerId },
  });
  expect(supplier.status(), await supplier.text()).toBe(200);
  const vendor = await supplier.json();

  await page.goto(`${url}?partner=${partnerId}`);
  await expect(
    page.getByRole("heading", { name: before, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(after);
  await save(page);
  await expect(
    page.getByRole("heading", { name: after, exact: true }),
  ).toBeVisible();

  const crm = await read(page, `${api}/crm/partners/${partnerId}`);
  expect(crm).toMatchObject({ id: partnerId, name: after });
  const result = await read(
    page,
    `${api}/crm/partners?${new URLSearchParams({ q: after.toLowerCase() })}`,
  );
  expect(result.items).toEqual([
    expect.objectContaining({ id: partnerId, name: after }),
  ]);
  const prior = await read(
    page,
    `${api}/crm/partners?${new URLSearchParams({ q: before })}`,
  );
  expect(prior.items).toEqual([]);
  expect(
    await read(page, `${api}/inventory/manufacturers/${maker.id}`),
  ).toMatchObject({
    id: maker.id,
    partnerId,
    partnerName: after,
  });
  expect(await read(page, `${api}/sales/customers/${buyer.id}`)).toMatchObject({
    id: buyer.id,
    partnerId,
    name: after,
  });
  expect(
    await read(page, `${api}/purchasing/suppliers/${vendor.id}`),
  ).toMatchObject({
    id: vendor.id,
    partnerId,
    name: after,
  });
});

test("roundtrips separate contact fields and keeps Inventory-only contacts out of CRM", async ({
  page,
}, testInfo) => {
  const { api, url, headers, id } = await fixture(page);
  const name = `AP02 Contact Partner ${id}`;
  const inventoryContact = `Inventory contact ${id}`;
  const created = await page.request.post(`${api}/inventory/manufacturers`, {
    headers,
    data: {
      partnerName: name,
      contacts: [{ name: inventoryContact, kind: "contact", preferred: true }],
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const maker = await created.json();
  const path = `${api}/crm/partners/${maker.partnerId}`;
  const initial = await read(page, path);
  expect(initial.contacts).toEqual([]);

  await page.goto(url);
  await page.getByRole("searchbox", { name: "Search partners" }).fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("tab", { name: "Contacts", exact: true }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();

  const contact = {
    name: `Alex Dubois ${id}`,
    salutation: "Mx.",
    title: "Dr.",
    firstName: "Alex",
    lastName: "Dubois",
    department: "International Sales",
    jobTitle: "Account engineer",
    email: `alex-${id}@example.invalid`,
    phone: "+33 1 11 22 33 44",
    mobile: "+33 6 11 22 33 44",
  };
  const values = {
    "Display name": contact.name,
    Salutation: contact.salutation,
    Title: contact.title,
    "First name": contact.firstName,
    "Last name": contact.lastName,
    Department: contact.department,
    "Job title": contact.jobTitle,
    Email: contact.email,
    Phone: contact.phone,
    Mobile: contact.mobile,
  };
  await page
    .getByRole("combobox", { name: "Function", exact: true })
    .selectOption("sales");
  for (const [label, value] of Object.entries(values))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page
    .getByRole("combobox", { name: "Preferred contact channel", exact: true })
    .selectOption("mobile");
  await page
    .getByRole("checkbox", { name: "Preferred contact", exact: true })
    .check();

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeFocused();
  for (const [label, value] of Object.entries(values))
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
  await save(page);
  await expect(
    page.getByText(`Sales · ${contact.name} (Default)`, { exact: true }),
  ).toBeVisible();

  for (const [kind, label] of [
    ["inside_sales", "Inside sales"],
    ["accounting", "Accounting"],
    ["support", "Support"],
  ]) {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Function", exact: true })
      .selectOption(kind);
    await page
      .getByLabel("Display name", { exact: true })
      .fill(`${label} ${id}`);
    if (kind === "accounting")
      await page
        .getByRole("checkbox", { name: "Preferred contact", exact: true })
        .check();
    await save(page);
  }
  expect(await read(page, path)).toMatchObject({
    contacts: expect.arrayContaining([
      expect.objectContaining({
        ...contact,
        kind: "sales",
        preferred: false,
        preferredChannel: "mobile",
      }),
      expect.objectContaining({
        kind: "inside_sales",
        name: `Inside sales ${id}`,
      }),
      expect.objectContaining({
        kind: "accounting",
        name: `Accounting ${id}`,
        preferred: true,
      }),
      expect.objectContaining({ kind: "support", name: `Support ${id}` }),
    ]),
  });
  const first = await read(page, path);
  expect(first.contacts).toHaveLength(4);
  const salesContact = first.contacts.find(
    (row: { kind: string }) => row.kind === "sales",
  );
  const saveSparse = (version: number, patch: object) =>
    page.request.patch(path, {
      headers,
      data: {
        version,
        operation: "save_contact",
        id: salesContact.id,
        contact: { kind: "sales", preferred: false, ...patch },
      },
    });
  const updated = await saveSparse(first.version, {
    title: "Prof.",
    preferredChannel: "phone",
  });
  expect(updated.status(), await updated.text()).toBe(200);
  const snapshot = await updated.json();
  expect(snapshot.contacts).toHaveLength(4);
  expect(snapshot.contacts).toContainEqual(
    expect.objectContaining({
      ...contact,
      title: "Prof.",
      id: salesContact.id,
      preferredChannel: "phone",
    }),
  );
  const invalid = await saveSparse(snapshot.version, { phone: null });
  expect(invalid.status()).toBe(400);
  const againstInventory = await page.request.patch(path, {
    headers,
    data: {
      version: snapshot.version,
      operation: "remove_contact",
      id: maker.contacts[0].id,
    },
  });
  expect(againstInventory.status()).toBe(404);
  const afterFailures = await read(page, path);
  expect(afterFailures.version).toBe(snapshot.version);
  expect(afterFailures.contacts).toEqual(snapshot.contacts);
  expect(
    (await read(page, `${api}/inventory/manufacturers/${maker.id}`)).contacts,
  ).toEqual(maker.contacts);

  await page.goto(`${url}?partner=${maker.partnerId}`);
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("combobox", { name: "Partnerabschnitte" })
    .selectOption("contacts");
  await page
    .getByRole("button", {
      name: `Bearbeiten Vertrieb · ${contact.name}`,
      exact: true,
    })
    .click();
  await expect(page.getByLabel("Anrede", { exact: true })).toHaveValue(
    contact.salutation,
  );
  await expect(page.getByLabel("Titel", { exact: true })).toHaveValue("Prof.");
  await expect(page.getByLabel("Telefon", { exact: true })).toHaveValue(
    contact.phone,
  );
  await expect(
    page.getByRole("combobox", { name: "Bevorzugter Kontaktweg" }),
  ).toHaveValue("phone");
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-contact-fields-de-390.png"),
      });
  }
});

test("keeps multiple billing and shipping addresses and switches their defaults independently", async ({
  page,
}, testInfo) => {
  const { api, url, headers, id } = await fixture(page);
  const name = `AP02 Address Partner ${id}`;
  const created = await page.request.post(`${api}/crm/partners`, {
    headers,
    data: { name, kind: "business" },
  });
  expect(created.status(), await created.text()).toBe(200);
  const partner = await created.json();
  const path = `${api}/crm/partners/${partner.id}`;

  await page.goto(`${url}?partner=${partner.id}`);
  await page.getByRole("button", { name: "Addresses", exact: true }).click();
  for (const [kind, label, postalCode, countryCode, isDefault] of [
    ["main", "Head office", "D02", "IE", true],
    ["billing", "Billing Dublin", "", "ie", true],
    ["billing", "Billing London", "SW1A 1AA", "GB", false],
    ["shipping", "Dock 1", "H2Y 1C6", "CA", true],
    ["shipping", "Dock 2", "H2Y 1C7", "CA", false],
  ] as const) {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Purpose", exact: true })
      .selectOption(kind);
    await page.getByLabel("Label", { exact: true }).fill(label);
    await page.getByLabel("Street", { exact: true }).fill("Rue Saint-Paul");
    await page.getByLabel("House number", { exact: true }).fill("10bis");
    await page.getByLabel("Address line", { exact: true }).fill("Étage B");
    await page.getByLabel("City", { exact: true }).fill("Montréal");
    await page.getByLabel("Region", { exact: true }).fill("Québec");
    await page.getByLabel("Postcode", { exact: true }).fill(postalCode);
    await page
      .getByLabel("Country code (ISO, 2 letters)", { exact: true })
      .fill(countryCode);
    if (isDefault)
      await page
        .getByRole("checkbox", {
          name: "Default for this purpose",
          exact: true,
        })
        .check();
    await save(page);
  }
  const before = await read(page, path);
  expect(before.addresses).toHaveLength(5);
  expect(before.addresses).toContainEqual(
    expect.objectContaining({
      kind: "billing",
      label: "Billing Dublin",
      countryCode: "IE",
      postalCode: "",
      houseNumber: "10bis",
      extra: "Étage B",
      region: "Québec",
      isDefault: true,
    }),
  );

  for (const label of ["Billing London", "Dock 2"]) {
    await page
      .getByRole("button", {
        name: new RegExp(`^Edit (Billing|Shipping) · ${label} ·`),
      })
      .click();
    await page
      .getByRole("checkbox", { name: "Default for this purpose", exact: true })
      .check();
    await save(page);
  }
  const after = await read(page, path);
  expect(after.addresses).toHaveLength(5);
  expect(
    after.addresses
      .filter((row: { isDefault: boolean }) => row.isDefault)
      .map((row: { label: string }) => row.label)
      .sort(),
  ).toEqual(["Billing London", "Dock 2", "Head office"]);
  expect(after.addresses.map((row: { id: string }) => row.id).sort()).toEqual(
    before.addresses.map((row: { id: string }) => row.id).sort(),
  );
  const stale = await page.request.patch(path, {
    headers,
    data: {
      version: before.version,
      operation: "remove_address",
      id: before.addresses[0].id,
    },
  });
  expect(stale.status()).toBe(409);
  expect((await read(page, path)).addresses).toEqual(after.addresses);
  await expect(
    page.getByText(/Billing · Billing London .* \(Default\)/),
  ).toBeVisible();
  await expect(
    page.getByText(/Shipping · Dock 2 .* \(Default\)/),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("crm-address-defaults-1440.png"),
  });
});
