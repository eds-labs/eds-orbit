import { expect, type Locator, type Page } from "./fixtures";

export async function openPdfPreview(page: Page, scope: Locator) {
  const view = scope.getByRole("button", { name: "View PDF", exact: true });
  if (!(await view.isVisible())) {
    await scope.getByRole("button", { name: "Output", exact: true }).click();
  }
  const bytes = page.waitForResponse((response) =>
    /\/sales\/output\/[^/]+\/[^/]+\/pdf$/u.test(new URL(response.url()).pathname),
  );
  await view.click();
  const response = await bytes;
  const dialog = page.getByRole("dialog", { name: "PDF preview", exact: true });
  await expect(dialog.getByRole("link", { name: "Open PDF in new tab", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  return response;
}
