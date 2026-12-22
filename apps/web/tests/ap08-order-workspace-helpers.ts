import { expect, type Locator, type Page } from "./fixtures";

export async function revealDraftBillingAddress(editor: Locator) {
  const street = editor.getByLabel("Street", { exact: true });
  const trigger = editor.locator("summary").filter({ hasText: "Billing address" })
    .or(editor.getByRole("button", { name: /^Billing address\b/i }));
  await expect(street.or(trigger).filter({ visible: true }).first()).toBeVisible();
  if (!(await street.isVisible())) await trigger.click();
  await expect(street).toBeVisible();
}

export async function closeDraftBillingAddress(editor: Locator) {
  const dialog = editor.getByRole("dialog", { name: "Billing address", exact: true });
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
}

export async function revealDraftPositions(page: Page) {
  const editor = page.getByTestId("sales-order-draft");
  await closeDraftBillingAddress(editor);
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

export async function saveAndCloseOrderDraft(editor: Locator) {
  const close = editor.getByRole("button", { name: "Save & close", exact: true });
  if (!(await close.isVisible())) {
    await editor.getByRole("button", { name: "More actions", exact: true }).click();
  }
  await close.click();
}
