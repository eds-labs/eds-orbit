import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner fixtures",
);

test("searches the partner directory and preserves an address draft between CRM record views", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const partnerName = "AP02 Synthetic Customer";
  await signIn(page);
  await page.goto(`/p/${projectId}/crm/partners`);
  await expect(
    page.getByRole("heading", { name: "Business partners", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const row = page.getByRole("button", { name: partnerName, exact: true });
  await row.click();
  await page.getByRole("tab", { name: "Addresses", exact: true }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const label = `Synthetic shipping ${Date.now()}`;
  await page
    .getByRole("combobox", { name: "Purpose", exact: true })
    .selectOption("shipping");
  await page.getByLabel("Label", { exact: true }).fill(label);
  await page.getByLabel("Street", { exact: true }).fill("Test Street");
  await page.getByLabel("City", { exact: true }).fill("Test City");
  await page.getByLabel("Postcode", { exact: true }).fill("10115");
  await page
    .getByLabel("Country code (ISO, 2 letters)", { exact: true })
    .fill("DE");
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("Label", { exact: true })).toHaveValue(label);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(label, { exact: false })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("crm-partner-full-desktop.png"),
  });
  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  await expect(
    page.getByRole("searchbox", { name: "Search partners" }),
  ).toHaveValue(partnerName);
  await expect(
    page.getByRole("button", { name: "Full record", exact: true }),
  ).toBeFocused();
  await expect(page.getByText(label, { exact: false })).toBeVisible();
  await openPartnerSection(page, "Change history");
  const changes = page.getByRole("region", {
    name: "Change history",
    exact: true,
  });
  await expect(
    changes.getByText("Address saved", { exact: true }).first(),
  ).toBeVisible();
  await expect(changes.getByText(label, { exact: false })).toHaveCount(0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByRole("button", { name: "Full record", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: testInfo.outputPath(`crm-partner-quick-${width}.png`),
    });
  }
});

test("shows Sales and Purchasing profile events in the exact partner history", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const partnerName = `AP02 Audit Partner ${Date.now()}`;
  const created = await page.request.post(`${base}/crm/partners`, {
    headers,
    data: { name: partnerName, kind: "business" },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id: partnerId } = await created.json();
  const sales = await page.request.post(`${base}/sales/customers`, {
    headers,
    data: { partnerId },
  });
  expect(sales.ok(), await sales.text()).toBeTruthy();
  const buying = await page.request.post(`${base}/purchasing/suppliers`, {
    headers,
    data: { partnerId },
  });
  expect(buying.ok(), await buying.text()).toBeTruthy();
  const { id, version } = await buying.json();
  const edited = await page.request.patch(
    `${base}/purchasing/suppliers/${id}`,
    {
      headers,
      data: { version, ownCustomerNumber: "AP02-SYNTHETIC-PRIVATE-REFERENCE" },
    },
  );
  expect(edited.ok(), await edited.text()).toBeTruthy();

  await page.goto(`/p/${projectId}/crm/partners`);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: partnerName, exact: true }).click();
  await openPartnerSection(page, "Change history");
  const history = page.getByRole("region", {
    name: "Change history",
    exact: true,
  });
  for (const label of [
    "Sales customer profile created",
    "Supplier profile created",
    "Supplier profile updated",
  ]) {
    await expect(history.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(
    history.getByText(/AP02-SYNTHETIC-PRIVATE-REFERENCE/),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  await expect(
    history.getByText("Supplier profile updated", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = page.getByRole("region", {
    name: "Änderungshistorie",
    exact: true,
  });
  const change = localized.getByText("Lieferantenprofil aktualisiert", {
    exact: true,
  });
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(change).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390) {
      await page.screenshot({
        path: testInfo.outputPath("ap02-partner-cross-source-audit-390.png"),
      });
    }
  }
});
