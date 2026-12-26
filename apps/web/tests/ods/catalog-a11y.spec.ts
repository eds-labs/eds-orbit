import type { Identity } from "../../src/lib/api";
import {
  attachAccessibilityEvidence,
  expectAccessibility,
  expectMobileTarget,
  expectVisibleFocus,
  renderedFocusContrast,
  renderedTextContrast,
} from "./accessibility";
import { expect, openOrbit, settle, test } from "./fixtures";
import { expectNoHorizontalOverflow } from "./geometry";

const path = "/design-system";
const catalogHeading = "Orbit Design System";

test.describe("catalog without a session", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("opens the sign-in flow without rendering the catalog", async ({
    page,
  }) => {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: catalogHeading }),
    ).toHaveCount(0);
  });
});

test(
  "catalog opens in the signed-in shell for a read-only role",
  { tag: "@quick" },
  async ({ page }) => {
    await page.route("**/api/me", async (route) => {
      const response = await route.fetch();
      const identity: Identity = await response.json();
      await route.fulfill({
        response,
        json: {
          ...identity,
          systemAdmin: false,
          projects: identity.projects.map((project) => ({
            ...project,
            role: "viewer",
          })),
          workspaces: identity.workspaces.map((workspace) => ({
            ...workspace,
            role: "member",
            canManage: false,
          })),
        },
      });
    });
    await openOrbit(page, path);
    await expect(
      page.getByRole("heading", { name: catalogHeading, level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Components", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Example records" }),
    ).toBeVisible();
  },
);

for (const appearance of ["light", "dark"] as const) {
  test(
    "catalog controls meet WCAG in " + appearance,
    async ({ page, browserName }, info) => {
      const locale = appearance === "light" ? "de" : "en";
      await openOrbit(page, path, { locale, appearance });
      const name =
        locale === "de" ? "Beispieldatensatz erstellen" : "Create example";
      const primary = page.getByRole("button", { name, exact: true });
      const label = primary.getByText(name, { exact: true });
      const samples: Array<{
        state: string;
        ratio: number;
        threshold: number;
      }> = [];
      async function sample(state: string) {
        const contrast = await renderedTextContrast(label);
        samples.push({ state, ...contrast });
        expect(contrast.ratio, state).toBeGreaterThanOrEqual(4.5);
      }
      await sample("default");
      await primary.hover();
      await settle(page);
      expect(await primary.evaluate((button) => button.matches(":hover"))).toBe(
        true,
      );
      await sample("hover");
      await page.mouse.down();
      await settle(page);
      try {
        expect(
          await primary.evaluate((button) => button.matches(":active")),
        ).toBe(true);
        await sample("active");
      } finally {
        await page.mouse.up();
      }
      await page.mouse.move(0, 0);
      // Enter the focus-visible modality through the keyboard, then check the
      // ring against the actual adjoining panel background.
      await page.keyboard.press("Tab");
      await primary.focus();
      await expectVisibleFocus(primary);
      await sample("focus");
      const focus = await renderedFocusContrast(primary);
      samples.push({ state: "focus ring", ...focus });
      expect(focus.ratio).toBeGreaterThanOrEqual(focus.threshold);
      await attachAccessibilityEvidence(
        info,
        "catalog-primary-" + appearance,
        samples,
      );
      await expectAccessibility(
        page,
        info,
        "catalog-controls-" + appearance,
        browserName,
        "#controls",
      );
      if (appearance === "dark") {
        await expectAccessibility(
          page,
          info,
          "catalog-layout-patterns-dark",
          browserName,
          "#patterns",
        );
      }
    },
  );
}

test("catalog appearance selection persists and System follows the browser", async ({
  page,
}) => {
  await openOrbit(page, path);
  const preference = page.getByRole("combobox", {
    name: "Appearance",
    exact: true,
  });
  const root = page.locator("html");
  const bodyColor = () =>
    page.locator("body").evaluate((body) => getComputedStyle(body).color);
  const light = await bodyColor();
  await preference.selectOption("dark");
  await expect(root).toHaveAttribute("data-appearance", "dark");
  const dark = await bodyColor();
  expect(dark).not.toBe(light);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: catalogHeading }),
  ).toBeVisible();
  await expect(preference).toHaveValue("dark");
  await preference.selectOption("system");
  await expect(root).not.toHaveAttribute("data-appearance", /.+/);
  await expect.poll(bodyColor).toBe(light);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(bodyColor).toBe(dark);
  await expect(preference).toHaveValue("system");
});

test("menu, tooltip, tabs and dialog use their keyboard interaction", async ({
  page,
  browserName,
}, info) => {
  await openOrbit(page, path);
  const tooltipTrigger = page.getByRole("button", { name: "Example help" });
  await tooltipTrigger.focus();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Shows help for this example.",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();

  const menuButton = page.getByRole("button", { name: "More actions" });
  await menuButton.focus();
  await page.keyboard.press("Enter");
  await expect(menuButton).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("menuitem", { name: "Duplicate example" }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("menuitem", { name: "Clear selection" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuButton).toBeFocused();
  await expect(page.getByRole("menu")).toBeHidden();

  const overview = page.getByRole("tab", { name: "Overview" });
  const notes = page.getByRole("tab", { name: "Notes" });
  await overview.focus();
  await page.keyboard.press("ArrowRight");
  await expect(notes).toBeFocused();
  await expect(notes).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Notes" })).toBeVisible();

  const disclosure = page.locator("summary", { hasText: "Advanced options" });
  await disclosure.press("Space");
  await expect(
    page.getByText(
      "Use a disclosure for optional content on the current page.",
    ),
  ).toBeVisible();

  const comparePrice = page.getByRole("button", { name: "Price", exact: true });
  await comparePrice.press("Enter");
  await expect(comparePrice).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("region", { name: "Price", exact: true }),
  ).toBeVisible();

  const dialogTrigger = page.getByRole("button", { name: "Open dialog" });
  await dialogTrigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Example dialog" });
  await expect(dialog).toBeVisible();
  const complete = dialog.getByRole("button", { name: "Done" });
  await complete.focus();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Close dialog" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(complete).toBeFocused();
  await expectAccessibility(
    page,
    info,
    "catalog-open-dialog",
    browserName,
    "dialog[open]",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(dialogTrigger).toBeFocused();
});

test("disabled link actions stay named and skip keyboard and pointer activation", async ({
  page,
}) => {
  await openOrbit(page, path);
  const enabled = page.getByRole("link", {
    name: "View patterns",
    exact: true,
  });
  const disabled = page.getByRole("link", { name: "Patterns unavailable" });
  await expect(disabled).toHaveAttribute("aria-disabled", "true");
  await expect(disabled).not.toHaveAttribute("href");
  await enabled.focus();
  await page.keyboard.press("Tab");
  await expect(disabled).not.toBeFocused();
  await disabled.scrollIntoViewIfNeeded();
  const bounds = await disabled.boundingBox();
  expect(bounds).not.toBeNull();
  const { x, y, width, height } = bounds!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.mouse.click(x + width / 2, y + height / 2, { button: "middle" });
  await expect(page).toHaveURL(/\/design-system$/);
  expect(page.context().pages()).toHaveLength(1);
  await enabled.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#patterns$/);
});

test("validation and quick–full editing preserve keyboard access and draft", async ({
  page,
}) => {
  await openOrbit(page, path);
  const itemCode = page.getByRole("textbox", { name: "Item code" });
  await page.getByRole("button", { name: "Save example" }).click();
  await expect(itemCode).toBeFocused();
  await expect(itemCode).toHaveAttribute("aria-invalid", "true");
  await expect(itemCode).toHaveAccessibleDescription(/Enter an item code/);
  await itemCode.fill("ODS-204");
  await page.getByRole("button", { name: "Save example" }).click();
  await expect(page.getByText("Example saved.")).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(itemCode).toHaveValue("");

  const search = page.getByRole("searchbox", { name: "Search records" });
  const table = page.getByRole("table", { name: "Example records" });
  await search.fill("module");
  await expect(table.getByRole("row")).toHaveCount(2);
  await table.getByRole("button", { name: "LED module" }).click();
  const recordName = page.getByRole("textbox", { name: "Record name" });
  await expect(recordName).toHaveValue("LED module");
  await recordName.fill("Draft module");
  await page.getByRole("button", { name: "Open full detail" }).click();
  await expect(
    page.getByRole("heading", { name: /Full detail/ }),
  ).toBeVisible();
  await expect(recordName).toHaveValue("Draft module");
  await expect(recordName).toBeFocused();
  await page.getByRole("button", { name: "Close detail" }).click();
  await expect(recordName).toHaveValue("Draft module");
  await expect(
    page.getByRole("button", { name: "Open full detail" }),
  ).toBeFocused();
  await expect(search).toHaveValue("module");
});

test.describe("touch catalog", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("reflows at 320px and supports labelled touch controls", async ({
    page,
  }) => {
    await openOrbit(page, path);
    for (const width of [320, 390, 760, 761]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const trigger = page.getByRole("button", { name: "Open drawer" });
    await expectMobileTarget(trigger, 44);
    const help = page.getByRole("button", { name: "Example help" });
    await expectMobileTarget(help, 44);
    await trigger.tap();
    const close = page.getByRole("button", { name: "Close drawer" });
    await expect(close).toBeVisible();
    await expectMobileTarget(close, 44);
    await close.tap();
    await expect(close).toBeHidden();
    const visible = page.getByRole("switch", { name: "Visible in list" });
    await visible.tap();
    await expect(visible).not.toBeChecked();
  });
});

test("catalog respects reduced motion and forced colors", async ({ page }) => {
  await openOrbit(page, path);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  expect(
    await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => matchMedia("(forced-colors: active)").matches),
  ).toBe(true);
  const primary = page.getByRole("button", { name: "Create example" });
  await primary.focus();
  await expectVisibleFocus(primary);
  const spinner = page.getByRole("button", { name: "Saving…" }).locator("svg");
  await expect(spinner).toHaveCSS("animation-name", "none");
});
