import { type Page } from "./fixtures";

export async function openPartnerSection(page: Page, label: string) {
  await page.getByRole("tab", { name: "More", exact: true }).click();
  await page
    .getByRole("combobox", { name: "More partner sections", exact: true })
    .selectOption({ label });
}

export function legacyCrmHistory(
  page: Page,
  companyName: string,
  label: string,
) {
  return page
    .getByRole("region", { name: companyName, exact: true })
    .locator("details")
    .filter({ has: page.getByText(label, { exact: true }) });
}
