import { expect, openOrbit, settle, test } from "./fixtures";

test("catalog-controls-light-en", { tag: "@visual" }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await openOrbit(page, "/design-system");
  const controls = page.getByRole("region", {
    name: "Components",
    exact: true,
  });
  await expect(
    controls.getByRole("button", { name: "Create example" }),
  ).toBeVisible();
  await settle(page);
  await expect(controls).toHaveScreenshot("catalog-controls-light-en.png");
});

test("catalog-patterns-dark-de", { tag: "@visual" }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await openOrbit(page, "/design-system", { appearance: "dark", locale: "de" });
  const patterns = page.getByRole("region", {
    name: "Layoutmuster",
    exact: true,
  });
  await expect(
    patterns.getByRole("table", { name: "Beispieldatensätze" }),
  ).toBeVisible();
  await settle(page);
  await expect(patterns).toHaveScreenshot("catalog-patterns-dark-de.png");
});

test("catalog-mobile-dialog-dark-en", { tag: "@visual" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOrbit(page, "/design-system", { appearance: "dark" });
  await page.getByRole("button", { name: "Open dialog" }).click();
  const dialog = page.getByRole("dialog", { name: "Example dialog" });
  await expect(dialog).toBeVisible();
  await settle(page);
  await expect(dialog).toHaveScreenshot("catalog-mobile-dialog-dark-en.png");
});
