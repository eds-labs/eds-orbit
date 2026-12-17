import { expect, type Locator, type Page } from "./fixtures";

export function positionLine(scope: Page | Locator, number = 1) {
  return scope.getByRole("group", { name: `Line ${number}`, exact: true });
}

export async function openPositionDetails(line: Locator) {
  const panel = line.locator("details:has(> [data-position-details-toggle])");
  await expect(panel).toBeAttached();
  if ((await panel.getAttribute("open")) === null) {
    await panel.locator("[data-position-details-toggle]").click();
    await expect(panel).toHaveAttribute("open", "");
  }
}
