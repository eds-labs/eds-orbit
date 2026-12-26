import { expect, openOrbit, test } from "./fixtures";
import { expectNoHorizontalOverflow } from "./geometry";

test("catalog controls work in WebKit at mobile width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOrbit(page, "/design-system", { appearance: "dark" });
  await expectNoHorizontalOverflow(page);
  const location = page.getByRole("combobox", { name: "Location" });
  await location.selectOption("south");
  await expect(location).toHaveValue("south");

  const drawer = page.getByRole("button", { name: "Open drawer" });
  await drawer.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Example drawer" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Example drawer" }),
  ).toBeHidden();
  await expect(drawer).toBeFocused();

  const dialog = page.getByRole("button", { name: "Open dialog" });
  await dialog.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Example dialog" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Example dialog" }),
  ).toBeHidden();
  await expect(dialog).toBeFocused();
});
