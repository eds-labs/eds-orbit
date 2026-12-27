import { verifyArticleDatePresentation } from "./date-presentation";
import { verifyDisabledActionContract } from "./button-contract";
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


test("disabled actions preserve the native and slotted contracts in WebKit", async ({ browserName, page }) => {
  await verifyDisabledActionContract(page, browserName);
});


test("article keeps the ISO date and localizes the readout independently from the browser locale", async ({ browser, orbit, storageState }) => {
  // The worker has seeded an authorized synthetic article and storage state.
  await verifyArticleDatePresentation(
    browser,
    storageState,
    `${orbit.home}/inventory/articles/${orbit.article.id}`,
    orbit.articles,
  );
});
