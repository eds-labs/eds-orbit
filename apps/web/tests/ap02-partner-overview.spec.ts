import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM, Sales and Purchasing fixtures",
);

test("shows shared partner details in both profiles and links to the owning editors", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const partnerName = `AP02 Partner Overview ${id}`;
  const email = `records-${id}@example.invalid`;
  const api = `/api/projects/${projectId}`;
  const project = `/p/${projectId}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const create = async (path: string, data: object) => {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const partner = await create("/crm/partners", {
    name: partnerName,
    kind: "business",
  });
  const partnerPath = `${api}/crm/partners/${partner.id}`;
  const update = async (data: object) => {
    const response = await page.request.patch(partnerPath, { headers, data });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const addressed = await update({
    version: partner.version,
    operation: "save_address",
    address: {
      kind: "main",
      street: "Musterstraße",
      houseNumber: "18a",
      postalCode: "10115",
      city: "Berlin",
      countryCode: "DE",
      isDefault: true,
    },
  });
  await update({
    version: addressed.version,
    operation: "save_contact",
    contact: {
      kind: "contact",
      name: `Alex ${id}`,
      email,
      phone: "+49 30 555 120",
      preferred: true,
    },
  });
  const customer = await create("/sales/customers", { partnerId: partner.id });
  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });

  await page.goto(project + "/sales/customers");
  const search = page.getByRole("searchbox", {
    name: "Name or customer number",
  });
  await search.fill(partnerName);
  await search.press("Enter");
  await page.getByRole("button", { name: partnerName, exact: true }).click();

  const overview = page.getByRole("region", { name: "Shared partner details" });
  await expect(
    overview.getByText("Musterstraße 18a", { exact: true }),
  ).toBeVisible();
  await expect(overview.getByText(email, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  for (const width of [320, 390, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      overview.getByText("10115 Berlin", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(`customer-partner-overview-${width}.png`),
      });
    }
  }

  await overview.getByRole("link", { name: "Addresses", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`partner=${partner.id}&section=addresses`),
  );
  await expect(
    page.getByRole("heading", { name: "Addresses", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Musterstraße/)).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Addresses", exact: true }),
  ).toBeVisible();

  await page.goto(`${project}/purchasing?supplier=${supplier.id}`);
  await expect(
    overview.getByText("Musterstraße 18a", { exact: true }),
  ).toBeVisible();
  await overview.getByRole("link", { name: "Contacts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Contacts", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(new RegExp(`Alex ${id}`))).toBeVisible();

  await page.goto(`${project}/sales/customers?customer=${customer.id}`);
  await overview
    .getByRole("link", { name: "Name and type", exact: true })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(partnerName);

  const crmToggle = `${api}/modules/crm`;
  const setCrm = async (enabled: boolean) => {
    const response = await page.request.put(crmToggle, {
      headers,
      data: { enabled },
    });
    expect(response.status(), await response.text()).toBe(200);
  };
  await setCrm(false);
  try {
    let crmReads = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === partnerPath) crmReads += 1;
    });
    await page.goto(`${project}/sales/customers?customer=${customer.id}`);
    await expect(
      page.getByRole("heading", { name: partnerName, exact: true }),
    ).toBeVisible();
    await expect(overview).toHaveCount(0);
    expect(crmReads).toBe(0);
  } finally {
    await setCrm(true);
  }
});
