import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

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
  await page.getByRole("tab", { name: "Change history", exact: true }).click();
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
