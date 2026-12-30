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
  expect(response.status()).toBe(200);
  const dialog = page.getByRole("dialog", { name: "PDF preview", exact: true });
  const open = dialog.getByRole("link", { name: "Open PDF in new tab", exact: true });
  await expect(open).toBeVisible();
  const href = await open.getAttribute("href");
  expect(href).toBeTruthy();
  expect(new URL(href!, page.url()).href).toBe(response.url());
  // Read the same pinned URL through the authenticated request context. The
  // native viewer can consume the response body before Chromium exposes it.
  const file = await page.request.get(response.url());
  await page.keyboard.press("Escape");
  return file;
}
