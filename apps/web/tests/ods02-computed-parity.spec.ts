import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  quickArticleStandardLayout,
  quickArticleStudioViewKey,
} from "../../../packages/studio/src/inventory-quick.ts";
import { walkStudioNodes } from "../../../packages/studio/src/layout.ts";
import { openArticleListOption, openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_ODS02_PARITY;
test.skip(!mode, "requires the isolated ODS 02 comparison runner");
test.use({
  viewport: { width: 1440, height: 900 },
  locale: "en-US",
  timezoneId: "Europe/Berlin",
});

const properties = [
  "animation-duration",
  "animation-name",
  "backdrop-filter",
  "background-color",
  "background-image",
  "border-color",
  "border-radius",
  "border-width",
  "box-shadow",
  "color",
  "color-scheme",
  "display",
  "font-family",
  "font-size",
  "font-weight",
  "gap",
  "grid-column",
  "grid-template-columns",
  "letter-spacing",
  "line-height",
  "margin",
  "max-width",
  "min-height",
  "outline-color",
  "outline-style",
  "outline-width",
  "padding",
  "transition-duration",
  "transition-property",
  "visibility",
];

type Sample = {
  css: Record<string, string>;
  box: { width: number; height: number } | null;
};

const rootProperties = [
  "--background",
  "--border",
  "--control-radius",
  "--foreground",
  "--muted-foreground",
  "--page-gutter",
  "--panel",
  "--primary",
  "--radius",
  "--surface",
];

function sample(
  locator: Locator,
  geometry: boolean,
  customProperties: string[],
) {
  return locator.evaluate(
    (element, { names, geometry }) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        css: Object.fromEntries(
          names.map((name) => [name, style.getPropertyValue(name).trim()]),
        ),
        box: geometry ? { width: rect.width, height: rect.height } : null,
      };
    },
    { names: [...properties, ...customProperties], geometry },
  );
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => {
          const endTime = animation.effect?.getComputedTiming().endTime;
          return (
            animation.playState === "running" &&
            typeof endTime === "number" &&
            endTime <= 1000
          );
        })
        .map((animation) => animation.finished),
    );
  });
}

async function chooseAppearance(page: Page, name: "Light" | "Dark" | "System") {
  await page.getByLabel(/^Account menu/).click();
  const choice = page.getByRole("menuitemradio", { name, exact: true });
  await choice.click();
  if (name === "System") {
    await expect(page.locator("html")).not.toHaveAttribute("data-appearance");
  } else {
    await expect(page.locator("html")).toHaveAttribute(
      "data-appearance",
      name.toLowerCase(),
    );
  }
  await choice.press("Escape");
  await expect(choice).toBeHidden();
  await settle(page);
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  const result = await response.text();
  expect(response.status(), `${method} ${path}: ${result}`).toBe(200);
  return JSON.parse(result) as T;
}

async function publishResponsiveLayout(page: Page, api: string) {
  const path = `${api}/studio/views/${quickArticleStudioViewKey}`;
  const layout = quickArticleStandardLayout("en");
  const group = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) => node.id === "master-identity",
  )?.node;
  if (group?.kind !== "group")
    throw new Error(
      "Missing the article identity group in the Studio fixture.",
    );
  group.span = 3;
  group.appearance = { ...group.appearance, mobileSpan: 8, tabletSpan: 4 };
  const draft = await request<{ revision: number }>(
    page,
    "PUT",
    path + "/draft",
    {
      expectedRevision: 0,
      layout,
    },
  );
  await request(page, "POST", path + "/publish", {
    expectedRevision: draft.revision,
  });
  expect(await request(page, "GET", path + "/active")).toMatchObject({
    source: "published",
    layout,
  });
}

function containerSamples(locator: Locator, widths: number[]) {
  return locator.evaluate((element, widths) => {
    let container = element.parentElement;
    while (container && getComputedStyle(container).containerType === "normal")
      container = container.parentElement;
    if (!container) throw new Error("A real CSS query container is required.");
    const style = container.getAttribute("style");
    const dimensions = {
      boxSizing: "content-box",
      minInlineSize: "0",
      maxInlineSize: "none",
    };
    try {
      Object.assign(container.style, dimensions);
      return widths.map((width) => {
        container.style.inlineSize = `${width}rem`;
        const computed = getComputedStyle(element);
        return {
          requestedRem: width,
          containerWidth: container.getBoundingClientRect().width,
          gridColumn: computed.gridColumn,
          gridTemplateColumns: getComputedStyle(element.parentElement!)
            .gridTemplateColumns,
        };
      });
    } finally {
      if (style === null) container.removeAttribute("style");
      else container.setAttribute("style", style);
    }
  }, widths);
}

test("computed design and layout values match the reference production build", async ({
  page,
  browser,
  browserName,
}, info) => {
  test.setTimeout(180_000);
  const referenceFile = process.env.ODS02_BASELINE_FILE;
  if ((mode !== "record" && mode !== "compare") || !referenceFile) {
    throw new Error(
      "Use E2E_ODS02_PARITY=record or compare with the sidebar runner.",
    );
  }
  const reference =
    mode === "compare"
      ? (JSON.parse(await readFile(referenceFile, "utf8")) as unknown)
      : undefined;
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  const samples: Record<
    string,
    Sample | Awaited<ReturnType<typeof containerSamples>>
  > = {};
  async function capture(
    key: string,
    locator: Locator,
    { geometry = false, root = false } = {},
  ) {
    expect(samples[key], `duplicate comparison key ${key}`).toBeUndefined();
    await expect(locator, key).toHaveCount(1);
    samples[key] = await sample(locator, geometry, root ? rootProperties : []);
  }

  await page.addInitScript(() => {
    if (window === window.top) localStorage.setItem("orbit.locale", "en");
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const signInButton = page.getByRole("button", {
    name: "Sign in",
    exact: true,
  });
  const email = page.getByLabel(/^Email/);
  await expect(signInButton).toBeVisible();
  await settle(page);
  await capture("authentication/light/primary-button", signInButton, {
    geometry: true,
  });
  await signInButton.hover();
  await settle(page);
  await capture("authentication/light/primary-button-hover", signInButton);
  await email.focus();
  await capture("authentication/light/input-focus", email, { geometry: true });
  await signIn(page);
  const project = "/p/" + projectId;
  const api = "/api/projects/" + projectId;
  const home = page.locator(".project-home");
  const shell = page.locator(".topbar");
  const root = page.locator("html");
  const main = page.locator("#main");
  await page.goto(project);
  await expect(home).toBeVisible();

  for (const width of [
    320, 390, 759, 760, 761, 1199, 1200, 1201, 1440, 1599, 1600, 1601, 2560,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    await capture(`shell/light/${width}/root`, root, { root: true });
    await capture(`shell/light/${width}/topbar`, shell, { geometry: true });
    await capture(`shell/light/${width}/main`, main);
    await capture(
      `shell/light/${width}/sidebar`,
      page.locator("#workspace-navigation"),
    );
    if (width === 390 || width === 1440) {
      const name = `shell-light-${width}.png`;
      const path = info.outputPath(name);
      await page.screenshot({
        path,
        animations: "disabled",
        mask: [page.getByText(/^Retrieved /)],
      });
      await info.attach(name, { path, contentType: "image/png" });
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const appearance of ["Dark", "Light", "System"] as const) {
    await chooseAppearance(page, appearance);
    await capture(`shell/${appearance}/root`, root, { root: true });
    await capture(`shell/${appearance}/topbar`, shell, { geometry: true });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page);
  await capture("shell/system-dark/root", root, { root: true });
  await capture("shell/system-dark/topbar", shell);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await settle(page);
  await capture("shell/forced-colors-reduced-motion/topbar", shell);
  await page.emulateMedia({
    colorScheme: "light",
    reducedMotion: null,
    forcedColors: null,
  });

  const dashboard = page.locator('[data-dashboard-id="orbit.home"]');
  const widget = dashboard.locator('[data-widget-id="work.overview"]');
  await expect(widget).toBeVisible();
  samples["dashboard/widget-container-breakpoints"] = await containerSamples(
    widget,
    [33.99, 34, 34.01, 49.99, 50, 50.01],
  );

  await page.goto("/manage/system");
  const settings = page.locator(".settings-content");
  await expect(settings).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    await capture(`settings/${width}/content`, settings);
    await capture(
      `settings/${width}/heading`,
      page.getByRole("heading", { level: 1 }),
      { geometry: true },
    );
  }

  const article = await request<{ id: string; sku: string; name: string }>(
    page,
    "POST",
    api + "/inventory/articles",
    {
      sku: "ODS02-REFERENCE",
      name: "Synthetic design reference article",
      baseUnitCode: "piece",
      activate: true,
    },
  );
  await publishResponsiveLayout(page, api);
  await page.goto(project + "/inventory?erpView=articles");
  const search = page.getByLabel("Search articles", { exact: true });
  await expect(search).toBeVisible();
  const erpMenu = page.locator("#erp-menu-toggle");
  for (const width of [760, 761, 899, 900, 901, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // The drawer restores focus to its trigger. Reset the pointer and focus
    // so the measurement represents the resting style at every width.
    await page.mouse.move(width - 1, 899);
    await erpMenu.evaluate((trigger) => trigger.blur());
    await expect
      .poll(() =>
        erpMenu.evaluate((trigger) => trigger.matches(":hover, :focus")),
      )
      .toBe(false);
    await settle(page);
    await capture(`erp/${width}/main`, main);
    await capture(`erp/${width}/drawer-trigger`, erpMenu, { geometry: true });
    if (width <= 900) {
      await erpMenu.click();
      const drawer = page.getByRole("dialog", {
        name: "ERP navigation",
        exact: true,
      });
      await expect(drawer).toBeVisible();
      await settle(page);
      await capture(`erp/${width}/drawer`, drawer);
      await page.keyboard.press("Escape");
      await expect(erpMenu).toBeFocused();
    } else {
      await expect(erpMenu).toBeHidden();
      await capture(`erp/${width}/sidebar`, page.locator("#erp-navigation"));
    }
  }

  await openArticleListOption(page, /^(Columns and sorting|Orbit Studio)$/);
  await expect(
    page.getByRole("button", { name: "Customize columns", exact: true }),
  ).toBeVisible();
  await search.fill(article.sku);
  await search.press("Enter");
  await page
    .getByRole("button", {
      name: `${article.sku} · ${article.name}`,
      exact: true,
    })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  const label = quick.getByRole("textbox", { name: "Name", exact: true });
  const group = quick.locator('[data-studio-node="master-identity"]');
  await expect(group).toHaveAttribute("data-mobile-span", "8");
  await expect(label).toHaveValue(article.name);
  await settle(page);
  await capture("studio/quick/form", quick.locator("[data-studio-layout]"));
  await capture("studio/quick/name", label, { geometry: true });
  samples["studio/quick/form-container-breakpoints"] = await containerSamples(
    group,
    [31.99, 31.999, 32, 32.01, 48.99, 48.999, 49, 49.01],
  );

  const resize = page
    .getByRole("slider", { name: "Resize quick details" })
    .or(page.getByRole("separator", { name: "Resize quick details" }));
  await expect(resize).toBeVisible();
  const before = await resize.getAttribute("aria-valuenow");
  await resize.press("ArrowUp");
  await expect(resize).not.toHaveAttribute("aria-valuenow", before ?? "");
  await settle(page);
  await capture("studio/quick/resized-panel", quick, { geometry: true });

  if (await quick.locator("[data-article-layout-options]").count()) await openArticleQuickLayoutOptions(quick);
  await quick.getByRole("link", { name: "Edit layout", exact: true }).click();
  const frame = page
    .locator("[data-studio-designer-editor]")
    .frameLocator("iframe");
  const canvas = frame.getByTestId("dropzone:root:default-zone");
  await expect(canvas).toBeVisible();
  const editorRoot = frame.locator("html");
  const master = canvas.locator('[data-puck-component="master"]');
  await expect(
    master.getByRole("heading", { name: /^Master data/ }).first(),
  ).toBeVisible();
  for (const appearance of ["Light", "Dark"] as const) {
    await chooseAppearance(page, appearance);
    await expect(editorRoot).toHaveAttribute(
      "data-appearance",
      appearance.toLowerCase(),
    );
    await capture(`studio/editor/${appearance}/root`, editorRoot, {
      root: true,
    });
    await capture(`studio/editor/${appearance}/canvas`, canvas);
    await capture(`studio/editor/${appearance}/master`, master);
  }
  await page.goto(project + "/inventory/articles/" + article.id);
  const full = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(full).toHaveValue(article.name);
  await settle(page);
  await capture("studio/full/name", full, { geometry: true });

  const actual = {
    metadata: {
      browserName,
      browserVersion: browser.version(),
      locale: "en-US",
    },
    samples: Object.fromEntries(
      Object.keys(samples)
        .sort()
        .map((key) => [key, samples[key]]),
    ),
  };
  const body = JSON.stringify(actual, null, 2) + "\n";
  const actualFile = info.outputPath("computed-styles-and-geometry.json");
  await writeFile(actualFile, body);
  await info.attach("computed-styles-and-geometry.json", {
    path: actualFile,
    contentType: "application/json",
  });
  if (mode === "record") {
    await mkdir(dirname(referenceFile), { recursive: true });
    await writeFile(referenceFile, body, { flag: "wx" });
  } else {
    expect(actual).toEqual(reference);
  }
});
