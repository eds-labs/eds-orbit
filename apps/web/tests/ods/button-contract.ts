import { expect, openOrbit, type Locator, type Page } from "./fixtures";

async function pointerClick(
  page: Page,
  target: Locator,
  button: "left" | "middle",
) {
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox();
  expect(bounds).not.toBeNull();
  const { x, y, width, height } = bounds!;
  await page.mouse.click(x + width / 2, y + height / 2, { button });
}

export async function verifyDisabledActionContract(
  page: Page,
  browserName: string,
) {
  await openOrbit(page, "/design-system");
  const actions = page.locator('[data-catalog="actions"]');
  const output = actions.locator("output");
  const native = actions.getByRole("button", { name: "Disabled", exact: true });
  const loading = actions.getByRole("button", { name: "Saving…" });
  const enabled = actions.getByRole("link", {
    name: "View patterns",
    exact: true,
  });
  const disabled = actions.getByRole("link", { name: "Patterns unavailable" });
  await expect(native).toHaveAttribute("aria-disabled", "true");
  await expect(native).toHaveAccessibleDescription(/Use Primary/);
  await expect(native).not.toHaveAttribute("disabled");
  await expect(loading).toHaveAttribute("disabled", "");
  await expect(disabled).toHaveAttribute("aria-disabled", "true");
  await expect(disabled).toHaveAccessibleDescription(/Use Primary/);
  await expect(disabled).not.toHaveAttribute("href");

  const compact = actions.getByRole("button", { name: "Compact", exact: true });
  await compact.focus();
  await page.keyboard.press("Tab");
  if (
    browserName === "webkit" &&
    !(await native.evaluate((button) => button === document.activeElement))
  ) {
    // WebKit can use the platform's reduced tab order. Option-Tab traverses all controls.
    await compact.focus();
    await page.keyboard.press("Alt+Tab");
  }
  await expect(native).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await native.evaluate((button: HTMLButtonElement) => button.click());
  await pointerClick(page, native, "left");
  await pointerClick(page, native, "middle");
  await expect(output).toHaveText("");
  await native.focus();
  await page.keyboard.press("Tab");
  await expect(loading).not.toBeFocused();

  await enabled.focus();
  await page.keyboard.press("Tab");
  await expect(disabled).not.toBeFocused();
  await pointerClick(page, disabled, "left");
  await pointerClick(page, disabled, "middle");
  await disabled.evaluate((link: HTMLElement) => link.click());
  await expect(page).toHaveURL(/\/design-system$/);
  expect(page.context().pages()).toHaveLength(1);
  await compact.focus();
  await page.keyboard.press("Enter");
  await expect(output).toHaveText("Compact");
  await enabled.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#patterns$/);
}
