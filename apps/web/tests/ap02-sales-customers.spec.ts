import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture",
);

test("registers a Sales customer using a CRM partner and retains archived group history", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
  const partnerName = `AP02 Synthetic Profile ${suffix}`;
  const groupName = `AP02 Synthetic Group ${suffix}`;
  const customerSince = "2024-02-29";
  const website = "https://example.invalid/synthetic-sales";
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const crm = await page.request.post(
    `/api/projects/${projectId}/crm/partners`,
    {
      headers: { origin },
      data: { name: partnerName, kind: "business" },
    },
  );
  expect(crm.status()).toBe(200);
  const { id: partnerId } = (await crm.json()) as { id: string };
  await page.goto(`/p/${projectId}/sales/customers`);
  await expect(
    page.getByRole("heading", { name: "Customers", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Create group", exact: true }).click();
  const newGroup = page.getByRole("dialog", { name: "Create customer group" });
  await newGroup
    .getByRole("textbox", { name: "Code", exact: true })
    .fill(`BROWSER-${suffix}`);
  await newGroup
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(groupName);
  await newGroup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(newGroup).toBeHidden();
  const filters = page.getByRole("complementary", { name: "Customer filters" });
  const groupFilter = filters.getByRole("combobox", {
    name: "Group",
    exact: true,
  });
  await expect(
    groupFilter.getByRole("option", { name: groupName }),
  ).toHaveCount(1);

  await page
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  const newCustomer = page.getByRole("dialog", {
    name: "Create customer profile",
  });
  await newCustomer
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await newCustomer
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await newCustomer
    .getByRole("combobox", { name: "Partner", exact: true })
    .selectOption({ label: partnerName });
  await newCustomer
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await expect(newCustomer).toBeHidden();
  await expect(
    page.getByRole("button", { name: partnerName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Legal form", exact: true })
    .fill("GmbH");
  await page
    .getByRole("textbox", { name: "Industry", exact: true })
    .fill("Synthetic components");
  await page.getByLabel("Customer since", { exact: true }).fill(customerSince);
  await page
    .getByRole("textbox", { name: "Website", exact: true })
    .fill(website);
  await page
    .getByRole("combobox", { name: "Group", exact: true })
    .last()
    .selectOption({ label: groupName });
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Legal form", exact: true }),
  ).toHaveValue("GmbH");
  await expect(page.getByLabel("Customer since", { exact: true })).toHaveValue(
    customerSince,
  );
  await expect(
    page.getByRole("textbox", { name: "Website", exact: true }),
  ).toHaveValue(website);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Synthetic components", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(groupName, { exact: true })).toBeVisible();
  await expect(page.getByText(customerSince, { exact: true })).toBeVisible();
  await expect(page.getByText(website, { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("sales-customer-full-desktop.png"),
  });

  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  await groupFilter.selectOption({ label: groupName });
  await filters
    .getByRole("button", { name: "Edit group", exact: true })
    .click();
  const editGroup = page.getByRole("dialog", { name: "Edit customer group" });
  await editGroup
    .getByRole("checkbox", { name: "Group active", exact: true })
    .uncheck();
  await editGroup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editGroup).toBeHidden();
  await expect(
    page.getByRole("button", { name: partnerName, exact: true }),
  ).toBeVisible();
  const result = await page.request.get(
    `/api/projects/${projectId}/sales/customers?${new URLSearchParams({ q: partnerName })}`,
  );
  expect(result.status()).toBe(200);
  expect((await result.json()).items).toEqual([
    expect.objectContaining({
      partnerId,
      groupName,
      legalForm: "GmbH",
      industry: "Synthetic components",
      customerSince: `${customerSince}T00:00:00.000Z`,
      website,
    }),
  ]);
  await filters
    .getByRole("button", { name: "Edit group", exact: true })
    .click();
  await expect(
    editGroup.getByRole("checkbox", { name: "Group active", exact: true }),
  ).not.toBeChecked();
  await page.keyboard.press("Escape");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByRole("button", { name: "Full record", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: testInfo.outputPath(`sales-customer-list-${width}.png`),
    });
  }
});

test("edits optional international customer registry fields", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const partnerName = `AP02 Synthetic Registered Company ${Date.now()}`;
  const api = `/api/projects/${projectId}/sales/customers`;
  const registration = "CHE-123.456.789";
  const authority = "Registre du commerce de Genève";
  await signIn(page);
  const created = await page.request.post(api, {
    headers: { origin: new URL(page.url()).origin },
    data: { partnerName },
  });
  expect(created.status(), await created.text()).toBe(200);
  const profile = await created.json();
  expect(profile).toMatchObject({
    registryNumber: null,
    registryCountry: null,
    registryAuthority: null,
  });

  await page.goto(`/p/${projectId}/sales/customers`);
  const search = page.getByRole("searchbox", {
    name: "Name or customer number",
  });
  await search.fill(partnerName);
  await search.press("Enter");
  await page.getByRole("button", { name: partnerName, exact: true }).click();
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const country = page.getByRole("combobox", {
    name: "Register country",
    exact: true,
  });
  const registrationNumber = page.getByRole("textbox", {
    name: "Registration number",
    exact: true,
  });
  const registeringAuthority = page.getByRole("textbox", {
    name: "Register authority",
    exact: true,
  });
  await edit.click();
  await registrationNumber.fill(registration);
  await country.selectOption("CH");
  await registeringAuthority.fill(authority);
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(country).toHaveValue("CH");
  await expect(registeringAuthority).toHaveValue(authority);
  await save.click();
  await expect(
    page.getByText("Switzerland (CH)", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(registration, { exact: true })).toBeVisible();
  const savedAuthority = page.getByText(authority, { exact: true });
  await expect(savedAuthority).toBeVisible();

  for (const width of [1440, 761, 760, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await savedAuthority.scrollIntoViewIfNeeded();
    await expect(savedAuthority).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.screenshot({
    path: testInfo.outputPath("ap02-customer-register-390.png"),
  });

  await edit.click();
  await expect(registrationNumber).toHaveValue(registration);
  await expect(country).toHaveValue("CH");
  await expect(registeringAuthority).toHaveValue(authority);
  await country.selectOption("");
  await registeringAuthority.clear();
  await save.click();
  await expect(page.getByText("Switzerland (CH)", { exact: true })).toHaveCount(
    0,
  );
  await expect(savedAuthority).toHaveCount(0);
  const read = await page.request.get(`${api}/${profile.id}`);
  expect(read.status(), await read.text()).toBe(200);
  expect(await read.json()).toMatchObject({
    registryNumber: registration,
    registryCountry: null,
    registryAuthority: null,
  });
});

test("manages a reusable sales territory and retains its archived assignment", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const timestamp = Date.now();
  const customerName = `AP02 Territory Customer ${timestamp}`;
  const territoryName = `AP02 Metro ${timestamp}`;
  const api = `/api/projects/${projectId}/sales`;
  const origin = new URL(page.url()).origin;
  const customer = await page.request.post(api + "/customers", {
    headers: { origin },
    data: { partnerName: customerName },
  });
  expect(customer.ok(), await customer.text()).toBeTruthy();
  const customerId = (await customer.json()).id;
  await page.goto(`/p/${projectId}/sales/customers`);
  const manage = page.getByRole("button", {
    name: "Manage sales territories",
    exact: true,
  });
  await manage.click();
  const dialog = page.getByRole("dialog", { name: "Manage sales territories" });
  await dialog
    .getByLabel("Territory code", { exact: true })
    .fill(`METRO-${timestamp}`);
  await dialog
    .getByLabel("Territory name", { exact: true })
    .fill(territoryName);
  await dialog
    .getByRole("button", { name: "Create territory", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: new RegExp(territoryName) }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const search = page.getByRole("searchbox", {
    name: "Name or customer number",
  });
  await search.fill(customerName);
  await search.press("Enter");
  await page.getByRole("button", { name: customerName, exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByRole("searchbox", { name: "Find sales territory" })
    .fill(territoryName);
  await page
    .getByRole("combobox", { name: "Sales territory", exact: true })
    .selectOption({ label: `${territoryName} (METRO-${timestamp})` });
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Sales territory", exact: true }),
  ).not.toHaveValue("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(territoryName, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to list", exact: true }).click();

  await manage.click();
  await dialog.getByRole("button", { name: new RegExp(territoryName) }).click();
  await dialog
    .getByRole("checkbox", { name: "Sales territory active" })
    .uncheck();
  await dialog
    .getByRole("button", { name: "Save territory", exact: true })
    .click();
  await expect(dialog.getByRole("button", { name: /Archived/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await search.fill(customerName);
  await search.press("Enter");
  await page.getByRole("button", { name: customerName, exact: true }).click();
  await expect(
    page.getByText(`${territoryName} (archived)`, { exact: true }),
  ).toBeVisible();
  const stored = await page.request.get(`${api}/customers/${customerId}`);
  expect(await stored.json()).toMatchObject({
    territoryName,
    territoryActive: false,
  });
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("ap02-sales-territory-390.png"),
      });
  }
});
