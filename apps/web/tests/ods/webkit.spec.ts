import {
  expectCategoryDialogFocusReturn,
  expectMobileTarget,
  expectNoPageOverflow,
} from "./accessibility";
import {
  expect,
  openOrbit,
  openQuickEdit,
  openStudioPreview,
  test,
} from "./fixtures";

test("WebKit closes and restores the mobile navigation without keeping the scroll lock", async ({
  page,
  orbit,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOrbit(page, orbit.home, { appearance: "dark" });
  const more = page
    .getByRole("navigation", { name: "Mobile workspace" })
    .getByRole("button", { name: /^More/ });
  await expectMobileTarget(more, 48);
  await more.focus();
  await more.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  const first = drawer.getByRole("link", { name: "EDS Orbit home" });
  await expect(first).toBeFocused();
  await first.press("Shift+Tab");
  await expect(drawer.getByRole("button", { name: "Sign out" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(more).toBeFocused();
  await expectNoPageOverflow(page);

  await more.press("Enter");
  await expect(drawer).toBeVisible();
  await page.setViewportSize({ width: 761, height: 844 });
  await expect(drawer).toBeHidden();
  await expect(page.locator("#workspace-navigation")).toBeVisible();
  await expect
    .poll(() => page.locator("body").evaluate((body) => body.style.overflow))
    .toBe("");
  await expectNoPageOverflow(page);
});

test("WebKit activates category actions and a native select, then reflows Quick Edit", async ({
  page,
  orbit,
  browserName,
}, info) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openOrbit(page, orbit.articles);
  const tree = page.getByRole("navigation", {
    name: "Category tree",
    exact: true,
  });
  await expect(tree).toBeVisible();
  const branch = tree
    .getByRole("button", { name: `Expand ${orbit.category.name}`, exact: true })
    .or(
      tree.getByRole("button", {
        name: `Collapse ${orbit.category.name}`,
        exact: true,
      }),
    );
  if ((await branch.getAttribute("aria-expanded")) !== "true")
    await branch.press("Space");
  await expect(branch).toHaveAttribute("aria-expanded", "true");
  await expect(
    tree.getByText(orbit.subcategory.name, { exact: true }),
  ).toBeVisible();

  const create = page.getByRole("button", {
    name: "Create category",
    exact: true,
  });
  await create.focus();
  await create.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Create category",
    exact: true,
  });
  const parent = dialog.getByRole("combobox", {
    name: "Parent category",
    exact: true,
  });
  await parent.selectOption(orbit.category.id);
  await expect(parent).toHaveValue(orbit.category.id);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expectCategoryDialogFocusReturn(create, info, browserName);

  await openQuickEdit(page, orbit);
  const master = page.getByRole("tab", { name: "Master data", exact: true });
  const stock = page.getByRole("tab", { name: "Stock", exact: true });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveValue(orbit.article.name);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoPageOverflow(page);
  const commercial = page.getByRole("tab", {
    name: "Commercial data",
    exact: true,
  });
  const prices = page.getByRole("tab", { name: "Prices", exact: true });
  await master.press("ArrowRight");
  await expect(commercial).toBeFocused();
  await commercial.press("ArrowRight");
  await expect(prices).toBeFocused();
  await prices.press("ArrowRight");
  await expect(stock).toBeFocused();
  await expect(stock).toHaveAttribute("aria-selected", "true");
  const positions = page.getByRole("heading", {
    name: "Stock positions at all locations",
    exact: true,
  });
  await expect(positions).toBeVisible();
  await stock.press("Home");
  await expect(master).toBeFocused();
  await expect(name).toHaveValue(orbit.article.name);
  await name.scrollIntoViewIfNeeded();
  await expect(name).toBeInViewport();
});

test("WebKit reflows the Studio preview after a native device change", async ({
  page,
  orbit,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openStudioPreview(page, orbit);
  const preview = page.getByRole("region", {
    name: "Layout preview",
    exact: true,
  });
  const devices = preview.getByRole("combobox", {
    name: "Preview device",
    exact: true,
  });
  await expect(preview).toBeVisible();
  await devices.selectOption("desktop");
  const desktop = await preview
    .locator('[data-device="desktop"]')
    .boundingBox();
  await devices.selectOption("phone");
  await expect(devices).toHaveValue("phone");
  const phone = preview.locator('[data-device="phone"]');
  await expect(phone).toBeVisible();
  expect((await phone.boundingBox())?.width).toBeLessThan(desktop?.width ?? 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoPageOverflow(page);
  await expect(phone).toBeVisible();
});
