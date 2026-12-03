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
