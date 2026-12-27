import { test as browserTest } from "@playwright/test";
import {
  attachAccessibilityEvidence,
  compareAccessibilityFindings,
  expectAccessibility,
  expectCategoryDialogFocusReturn,
  expectMobileTarget,
  expectNoPageOverflow,
  expectVisibleFocus,
  focusedPresentation,
  renderedFocusContrast,
  renderedTextContrast,
  revealCategoryNavigation,
  scanAccessibility,
} from "./accessibility";
import { expect, openOrbit, openQuickEdit, settle, test } from "./fixtures";

test("mobile navigation keeps named targets and returns keyboard focus @quick", async ({
  page,
  orbit,
  browserName,
}, info) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openOrbit(page, orbit.home);
  const nav = page.getByRole("navigation", { name: "Mobile workspace" });
  const more = nav.getByRole("button", { name: /^More/ });
  await expectMobileTarget(more, 48);
  await expectNoPageOverflow(page);
  await expectAccessibility(page, info, "shell-mobile-light", browserName);

  await page.keyboard.press("Tab");
  await more.focus();
  await expectVisibleFocus(more);
  await more.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  const first = drawer.getByRole("link", { name: "EDS Orbit home" });
  const last = drawer.getByRole("button", { name: "Sign out" });
  await expectVisibleFocus(first);
  await expectAccessibility(
    page,
    info,
    "shell-mobile-drawer",
    browserName,
    "#workspace-navigation",
  );

  await first.press("Shift+Tab");
  await expectVisibleFocus(last);
  await last.press("Tab");
  await expectVisibleFocus(first);
  await first.press("Escape");
  await expect(drawer).toBeHidden();
  await expectVisibleFocus(more);
});

test("ERP category dialog exposes its form, validation and closing behavior", async ({
  page,
  orbit,
  browserName,
}, info) => {
  await openOrbit(page, orbit.articles);
  await revealCategoryNavigation(page);
  const trigger = page.getByRole("button", {
    name: "Create category",
    exact: true,
  });
  await page.keyboard.press("Tab");
  await expect(trigger).toBeVisible();
  await trigger.focus({ timeout: 5000 });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Create category",
    exact: true,
  });
  const close = dialog.getByRole("button", {
    name: "Close dialog",
    exact: true,
  });
  const name = dialog.getByRole("textbox", {
    name: "Category name",
    exact: true,
  });
  const parent = dialog.getByRole("combobox", {
    name: "Parent category",
    exact: true,
  });
  await expectVisibleFocus(close);
  await expect(name).toHaveAttribute("required", "");
  await expect(parent).toBeVisible();
  await expectAccessibility(
    page,
    info,
    "inventory-category-dialog",
    browserName,
    "dialog[open]",
  );
  await close.press("Tab");
  await expectVisibleFocus(name);
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .press("Enter");
  await expectVisibleFocus(name);
  expect(
    await name.evaluate(
      (element) => (element as HTMLInputElement).validity.valueMissing,
    ),
  ).toBe(true);
  await name.press("Escape");
  await expect(dialog).toBeHidden();
  await expectCategoryDialogFocusReturn(trigger, info, browserName);
});

test("category actions restore the menu trigger after dismissal and editing", async ({
  page,
  orbit,
}) => {
  await openOrbit(page, orbit.articles);
  const tree = await revealCategoryNavigation(page);
  const trigger = tree.getByRole("button", {
    name: `Actions for ${orbit.category.name}`,
    exact: true,
  });
  const menu = tree.getByRole("menu");
  const edit = menu.getByRole("menuitem", {
    name: "Edit category",
    exact: true,
  });
  await trigger.focus();
  await trigger.press("ArrowDown");
  await expectVisibleFocus(edit);
  await edit.press("End");
  await expect(
    menu.getByRole("menuitem", { name: "Deactivate category" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expectVisibleFocus(trigger);
  await trigger.press("Enter");
  await edit.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Edit category",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expectVisibleFocus(trigger);
});

test.describe("touch Inventory", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test(
    "opens and dismisses category actions using touch",
    { tag: "@quick" },
    async ({ page, orbit }) => {
      await openOrbit(page, orbit.articles);
      const categories = page.getByRole("region", {
        name: "Categories",
        exact: true,
      });
      if (!(await categories.isVisible())) {
        await page
          .getByRole("button", { name: "Workspace context", exact: true })
          .tap();
      }
      await categories
        .getByRole("combobox", { name: "Choose category", exact: true })
        .selectOption(orbit.category.id);
      const trigger = categories.getByRole("button", {
        name: `Actions for ${orbit.category.name}`,
        exact: true,
      });
      await expectMobileTarget(trigger, 44);
      await trigger.tap();
      await categories
        .getByRole("menuitem", { name: "Edit category", exact: true })
        .tap();
      const dialog = page.getByRole("dialog", {
        name: "Edit category",
        exact: true,
      });
      const close = dialog.getByRole("button", {
        name: "Close dialog",
        exact: true,
      });
      await expectMobileTarget(close, 44);
      await close.tap();
      await expect(dialog).toBeHidden();
      await expectNoPageOverflow(page);
    },
  );
});

test("quick article tabs keep the active panel reachable by keyboard", async ({
  page,
  orbit,
  browserName,
}, info) => {
  await openOrbit(page, orbit.articles);
  await openQuickEdit(page, orbit);
  const tree = page.getByRole("navigation", { name: "Category tree" });
  await expect(
    tree.getByRole("button", { name: /^All articles [\d,]+$/ }),
  ).toBeVisible();
  await expect(
    tree.getByRole("button", { name: /^Uncategorized [\d,]+$/ }),
  ).toBeVisible();
  const stock = page.getByRole("tab", { name: "Stock", exact: true });
  const master = page.getByRole("tab", { name: "Master data", exact: true });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const table = page.getByRole("heading", {
    name: "Stock positions at all locations",
    exact: true,
  });
  await expect(name).toHaveValue(orbit.article.name);
  await expect(master).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await master.focus();
  const commercial = page.getByRole("tab", {
    name: "Commercial data",
    exact: true,
  });
  const prices = page.getByRole("tab", { name: "Prices", exact: true });
  await master.press("ArrowRight");
  await expectVisibleFocus(commercial);
  await commercial.press("ArrowRight");
  await expectVisibleFocus(prices);
  await prices.press("ArrowRight");
  await expectVisibleFocus(stock);
  await expect(stock).toHaveAttribute("aria-selected", "true");
  await expect(table).toBeVisible();
  await expect(name).toBeHidden();
  await stock.press("Home");
  await expectVisibleFocus(master);
  await expect(master).toHaveAttribute("aria-selected", "true");
  await expect(name).toHaveValue(orbit.article.name);
  await expectAccessibility(
    page,
    info,
    "inventory-studio-quick",
    browserName,
    "main",
  );
});

test("article actions have readable text over actual button and table surfaces", async ({
  page,
  orbit,
}, info) => {
  const cases = [
    { appearance: "light", colorScheme: "light" },
    { appearance: "dark", colorScheme: "dark" },
    { appearance: "system", colorScheme: "light" },
    { appearance: "system", colorScheme: "dark" },
  ] as const;
  const samples = [];
  for (const { appearance, colorScheme } of cases) {
    await openOrbit(page, orbit.articles, { appearance, colorScheme });
    await openQuickEdit(page, orbit);
    const sort = page
      .getByRole("table", { name: "Articles", exact: true })
      .getByRole("button", { name: "SKU", exact: true });
    const sortContrast = await renderedTextContrast(
      sort.getByText("SKU", { exact: true }),
    );
    expect(
      sortContrast.ratio,
      `sort · ${appearance}/${colorScheme}`,
    ).toBeGreaterThanOrEqual(4.5);
    samples.push({ appearance, colorScheme, control: "sort", ...sortContrast });

    const pane = page.getByRole("region", { name: "Article quick details" });
    const field = pane.getByRole("textbox", { name: "Name", exact: true });
    await field.fill(orbit.article.name + " contrast");
    const save = pane.getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    const label = save.getByText("Save changes", { exact: true });
    await expect(save).toBeEnabled();
    await expect(label).toHaveJSProperty("tagName", "SPAN");
    async function revealSave() {
      await save.evaluate((element) =>
        element.scrollIntoView({ block: "center", inline: "nearest" }),
      );
      await settle(page);
      await expect
        .poll(() =>
          label.evaluate((element) => {
            const { left, right, top, bottom } =
              element.getBoundingClientRect();
            return [
              [left + 1, top + 1],
              [right - 1, bottom - 1],
            ].every(([x, y]) => document.elementFromPoint(x!, y!) === element);
          }),
        )
        .toBe(true);
    }
    await page.mouse.move(0, 0);
    await revealSave();
    async function sample(state: string) {
      const contrast = await renderedTextContrast(label);
      expect(
        contrast.ratio,
        `save · ${appearance}/${colorScheme} · ${state}`,
      ).toBeGreaterThanOrEqual(4.5);
      samples.push({
        appearance,
        colorScheme,
        control: "save",
        state,
        ...contrast,
      });
    }
    await sample("default");
    await save.hover();
    await expect
      .poll(() => save.evaluate((element) => element.matches(":hover")))
      .toBe(true);
    await sample("hover");
    await page.mouse.down();
    try {
      await expect
        .poll(() => save.evaluate((element) => element.matches(":active")))
        .toBe(true);
      await sample("active");
    } finally {
      // Move outside the control before releasing so the fixture is never saved.
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
    await field.focus();
    await page.keyboard.press("Tab");
    await save.focus();
    await revealSave();
    await expectVisibleFocus(save);
    await sample("focus");
    const focus = await renderedFocusContrast(save);
    expect(focus.ratio).toBeGreaterThanOrEqual(focus.threshold);
    samples.push({
      appearance,
      colorScheme,
      control: "save focus ring",
      ...focus,
    });
    await field.fill(orbit.article.name);
  }
  await attachAccessibilityEvidence(info, "inventory-action-contrast", samples);
});

test("article full detail reflows and preserves the visible section controls", async ({
  page,
  orbit,
  browserName,
}, info) => {
  const full = orbit.home + "/inventory/articles/" + orbit.article.id;
  await openOrbit(page, full, {
    appearance: "system",
    colorScheme: "dark",
    locale: "de",
  });
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: orbit.article.name, level: 1 }),
  ).toBeVisible();
  for (const width of [
    320, 390, 760, 761, 820, 900, 901, 1020, 1021, 1440, 2560,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoPageOverflow(page);
  }
  await expectAccessibility(
    page,
    info,
    "inventory-full-studio",
    browserName,
    "main",
  );
});

test("profile controls reflow and stay reachable at 200 percent text size", async ({
  page,
  orbit,
  browserName,
}, info) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await openOrbit(page, orbit.settings);
  const profile = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Profile", exact: true }),
  });
  const language = profile.getByRole("combobox", {
    name: "Language",
    exact: true,
  });
  const save = profile.getByRole("button", { name: "Save", exact: true });
  await expectAccessibility(page, info, "account-profile", browserName, "main");
  const fontSize = (target: HTMLElement | SVGElement) =>
    Number.parseFloat(window.getComputedStyle(target).fontSize);
  const originalLabelSize = await language.evaluate(fontSize);
  await profile.evaluate((panel) => {
    const text = [
      ...panel.querySelectorAll<HTMLElement>(
        "h2, label, input, select, button",
      ),
    ];
    const sizes = text.map((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize),
    );
    text.forEach((element, index) => {
      element.style.setProperty(
        "font-size",
        `${2 * sizes[index]!}px`,
        "important",
      );
    });
  });
  expect(await language.evaluate(fontSize)).toBe(originalLabelSize * 2);
  await expectNoPageOverflow(page);
  await page.keyboard.press("Tab");
  await language.focus();
  await expectVisibleFocus(language);
  await language.press("Tab");
  await expectVisibleFocus(save);
  await page.setViewportSize({ width: 320, height: 844 });
  await openOrbit(page, orbit.settings);

  await expectNoPageOverflow(page);
  await expect(save).toBeEnabled();
});

test("settings text and focus rings have readable rendered contrast in both appearances", async ({
  page,
  orbit,
}, info) => {
  const values = [];
  for (const appearance of ["light", "dark"] as const) {
    await openOrbit(page, orbit.settings, { appearance });
    const main = page.getByRole("main");
    const pageTitle = main.getByRole("heading", {
      name: "Your account",
      exact: true,
    });
    const profile = main.locator("section").filter({
      has: page.getByRole("heading", { name: "Profile", exact: true }),
    });
    const panelTitle = profile.getByRole("heading", {
      name: "Profile",
      exact: true,
    });
    for (const [label, heading] of [
      ["Your account", pageTitle],
      ["Profile", panelTitle],
    ] as const) {
      const contrast = await renderedTextContrast(heading);
      values.push({ appearance, label, ...contrast });
      expect
        .soft(contrast.ratio, `${label} on the rendered ${appearance} surface`)
        .toBeGreaterThanOrEqual(contrast.threshold);
    }
    const language = main.getByRole("combobox", {
      name: "Language",
      exact: true,
    });
    await page.keyboard.press("Tab");
    await language.focus();
    await expectVisibleFocus(language);
    const outline = await renderedFocusContrast(language);
    const label = "Language select focus ring";
    values.push({ appearance, label, ...outline });
    expect
      .soft(outline.ratio, `${label} on the rendered ${appearance} surface`)
      .toBeGreaterThanOrEqual(outline.threshold);
  }
  await attachAccessibilityEvidence(info, "rendered-text-contrast", values);
});

test("reduced motion and forced colors preserve usable shell controls", async ({
  page,
  orbit,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOrbit(page, orbit.home);
  const button = page
    .getByRole("navigation", { name: "Mobile workspace" })
    .getByRole("button", { name: /^More/ });
  await expect(button).toBeVisible();
  // Give the existing nav control a transition so the application-wide
  // reduced-motion rule has an observable transition to turn off.
  await button.evaluate((element) => {
    (element as HTMLElement).style.transition = "opacity 400ms";
  });
  await expect
    .poll(() =>
      button.evaluate(
        (element) => getComputedStyle(element).transitionDuration,
      ),
    )
    .toBe("0.4s");
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  expect(
    await page.evaluate(() => ({
      motion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      colors: matchMedia("(forced-colors: active)").matches,
    })),
  ).toEqual({ motion: true, colors: true });
  await expect
    .poll(() =>
      button.evaluate(
        (element) => getComputedStyle(element).transitionDuration,
      ),
    )
    .toBe("0s");
  await page.keyboard.press("Tab");
  await button.focus();
  await expectVisibleFocus(button);
  await button.press("Space");
  await expect(
    page.getByRole("dialog", { name: "Workspace navigation" }),
  ).toBeVisible();
});

test("ERP Quick Edit keeps keyboard actions visible with forced colors and reduced motion", async ({
  page,
  orbit,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await openOrbit(page, orbit.articles);
  await openQuickEdit(page, orbit);
  const pane = page.getByRole("region", { name: "Article quick details" });
  const field = pane.getByRole("textbox", { name: "Name", exact: true });
  await field.fill(`${orbit.article.name} draft`);
  const save = pane.getByRole("button", { name: "Save changes", exact: true });
  await expect(save).toBeEnabled();
  await expect(save).toHaveCSS("transition-duration", "0s");
  await page.keyboard.press("Tab");
  await save.focus();
  await expectVisibleFocus(save);
  await save.click({ trial: true });
  await expectNoPageOverflow(page);
});

test("reduced transparency replaces the shell glass with opaque readable surfaces", async ({
  page,
  orbit,
  context,
}, info) => {
  await openOrbit(page, orbit.home);
  const topbar = page.locator(".topbar");
  await expect(topbar).toBeVisible();
  const cdp = await context.newCDPSession(page);
  try {
    try {
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
      });
    } catch (error) {
      await info.attach("reduced-transparency-cdp-error", {
        body: error instanceof Error ? error.message : String(error),
        contentType: "text/plain",
      });
    }
    const emulated = await page.evaluate(
      () => matchMedia("(prefers-reduced-transparency: reduce)").matches,
    );
    let activated: number | undefined;
    if (!emulated) {
      activated = await page.evaluate(() => {
        let count = 0;
        const sheets = [...document.styleSheets].filter(
          (sheet) =>
            !sheet.href || new URL(sheet.href).origin === location.origin,
        );
        const seen = new Set<CSSStyleSheet>();
        for (const sheet of sheets) {
          if (
            seen.has(sheet) ||
            (sheet.href && new URL(sheet.href).origin !== location.origin)
          )
            continue;
          seen.add(sheet);
          const pending = [...sheet.cssRules];
          for (const rule of pending) {
            if (rule instanceof CSSImportRule && rule.styleSheet) {
              sheets.push(rule.styleSheet);
            } else if (rule instanceof CSSGroupingRule) {
              if (
                rule instanceof CSSMediaRule &&
                rule.conditionText.includes("prefers-reduced-transparency")
              ) {
                rule.media.mediaText = rule.conditionText.replace(
                  /\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)/g,
                  "(min-width: 0px)",
                );
                count++;
              }
              pending.push(...rule.cssRules);
            }
          }
        }
        return count;
      });
      expect(
        activated,
        "The original application stylesheet has a reduced-transparency branch",
      ).toBeGreaterThan(0);
    }
    await attachAccessibilityEvidence(info, "reduced-transparency-capability", {
      emulated,
      activated,
      method: emulated
        ? "CDP media preference"
        : "test-only CSS branch activation; verify the OS preference in Safari",
    });
    await expect
      .poll(() =>
        topbar.evaluate((element) => {
          const style = getComputedStyle(element);
          const canvas = new OffscreenCanvas(1, 1);
          const paint = canvas.getContext("2d")!;
          paint.fillStyle = style.backgroundColor;
          paint.fillRect(0, 0, 1, 1);
          return {
            blur: style.backdropFilter,
            image: style.backgroundImage,
            alpha: paint.getImageData(0, 0, 1, 1).data[3],
          };
        }),
      )
      .toEqual({ blur: "none", image: "none", alpha: 255 });
    await settle(page);
    const title = page.getByRole("main").getByRole("heading", { level: 1 });
    const { ratio, threshold } = await renderedTextContrast(title);
    expect(ratio).toBeGreaterThanOrEqual(threshold);
  } finally {
    await cdp.detach();
  }
});

browserTest(
  "negative controls detect an unnamed action, lost focus ring and added occurrences @quick",
  async ({ page }) => {
    await page.setContent(`<!doctype html><html lang="en"><title>Accessibility control</title>
    <main><button type="button" aria-label="Continue"><span aria-hidden="true">→</span></button></main></html>`);
    const button = page.getByRole("button", { name: "Continue" });
    const snapshot = await scanAccessibility(page, "main");
    expect(snapshot.violations).toEqual([]);

    await page.keyboard.press("Tab");
    await expectVisibleFocus(button);
    await button.evaluate((element) => {
      (element as HTMLElement).style.outline = "none";
      (element as HTMLElement).style.boxShadow = "none";
    });
    expect(await focusedPresentation(button)).toMatchObject({
      focused: true,
      indicated: false,
    });

    await button.evaluate((element) => element.removeAttribute("aria-label"));
    const broken = await scanAccessibility(page, "main");
    const violation = broken.violations.find(({ id }) => id === "button-name");
    expect(violation?.nodes).toHaveLength(1);
    const finding = {
      rule: violation!.id,
      impact: violation!.nodes[0]!.impact ?? violation!.impact ?? null,
      target: violation!.nodes[0]!.target,
    };
    const existing = [{ ...finding, count: 1 }];
    expect(compareAccessibilityFindings([finding], existing)).toEqual({
      unexpected: [],
      stale: [],
    });
    expect(compareAccessibilityFindings([finding, finding], existing)).toEqual({
      unexpected: [finding],
      stale: [],
    });
    expect(compareAccessibilityFindings([], existing).stale).toHaveLength(1);
    expect(
      compareAccessibilityFindings([{ ...finding, impact: "minor" }], existing)
        .unexpected,
    ).toHaveLength(1);
    const contrast = { ...finding, rule: "color-contrast", contrastRatio: 4.1 };
    const existingContrast = [{ ...contrast, count: 1, minimumContrast: 4.1 }];
    expect(
      compareAccessibilityFindings([contrast], existingContrast).unexpected,
    ).toEqual([]);
    expect(
      compareAccessibilityFindings(
        [{ ...contrast, contrastRatio: 3.9 }],
        existingContrast,
      ).unexpected,
    ).toHaveLength(1);
  },
);
