import { expect, type Locator, type Page } from "./fixtures";

export async function revealDraftBillingAddress(editor: Locator) {
  const street = editor.getByLabel("Street", { exact: true });
  const disclosure = editor
    .locator("summary")
    .filter({ hasText: "Billing address" });
  await expect(
    street.or(disclosure).filter({ visible: true }).first(),
  ).toBeVisible();
  if ((await disclosure.isVisible()) && !(await street.isVisible()))
    await disclosure.click();
  await expect(street).toBeVisible();
}

export async function revealDraftPositions(page: Page) {
  const editor = page.getByTestId("sales-order-draft");
  const positions = editor.getByTestId("sales-position-editor");
  const sections = page.getByRole("navigation", { name: "Layout sections" });
  const section =
    page.viewportSize()!.width <= 760
      ? sections.getByRole("combobox")
      : sections.getByRole("button", { name: "Line items", exact: true });
  await expect(
    positions.or(section).filter({ visible: true }).first(),
  ).toBeVisible();
  if ((await section.isVisible()) && !(await positions.isVisible())) {
    if (page.viewportSize()!.width <= 760)
      await section.selectOption({ label: "Line items" });
    else await section.click();
  }
  await expect(positions).toBeVisible();
}
