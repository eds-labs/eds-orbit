import { expect, type Locator, type Page } from "./fixtures";

export async function openArticleListOption(page: Page, name: string | RegExp) {
  const button = page.getByRole("button", { name, exact: true });
  await expect(button).toBeVisible();
  if (await button.getAttribute("aria-expanded") === "false") await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
}

export async function openArticleFilterGroup(page: Page, title: string) {
  const group = page.locator("summary").filter({ hasText: title });
  const button = page.getByRole("button", { name: "More filters", exact: true });
  await expect.poll(async () => await group.isVisible() || await button.isVisible()).toBe(true);
  if (!(await group.isVisible())) await openArticleListOption(page, "More filters");
  await group.click();
}


export async function openArticleQuickLayoutOptions(pane: Locator) {
  const options = pane.locator("details[data-article-layout-options]");
  await expect(options).toBeVisible();
  if (await options.getAttribute("open") === null) await options.locator("summary").click();
  await expect(options).toHaveAttribute("open", "");
}
