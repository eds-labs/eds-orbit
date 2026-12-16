import { expect, type Locator, type Page } from "./fixtures";

/** The same business action can move between the primary slot and a group
 * after a save, a permission change or a reload. Resolve the current header
 * afresh and never close a group that a previous step already opened. */
export async function revealDocumentActions(
  scope: Locator | Page,
  name?: string,
  role: "button" | "link" = "button",
) {
  const header = scope.getByTestId("sales-document-header");
  if (name) {
    const action = header.getByRole(role, {
      name,
      exact: true,
      includeHidden: true,
    });
    await expect(action).toHaveCount(1);
    if (await action.isVisible()) return;
  }
  const toggle = header.getByTestId("sales-document-more");
  if ((await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
