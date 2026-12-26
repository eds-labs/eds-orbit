import { expect, type Locator, type Page } from "@playwright/test";

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export async function box(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  return locator.evaluate((element) => {
    const { left, top, right, bottom, width, height } =
      element.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  });
}

export async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      }),
    )
    .toBeLessThanOrEqual(0);
}

export async function expectHorizontallyContained(
  child: Locator,
  parent: Locator,
  name: string,
) {
  const [a, b] = await Promise.all([box(child), box(parent)]);
  // One CSS pixel accommodates sub-pixel rounding of borders.
  expect(a.left, name).toBeGreaterThanOrEqual(b.left - 1);
  expect(a.right, name).toBeLessThanOrEqual(b.right + 1);
}

export async function expectNoOverlap(a: Locator, b: Locator, name: string) {
  const [first, second] = await Promise.all([box(a), box(b)]);
  const horizontal =
    Math.min(first.right, second.right) - Math.max(first.left, second.left);
  const vertical =
    Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
  expect(horizontal > 0 && vertical > 0, name).toBe(false);
}

export async function expectFitsInline(locator: Locator, name: string) {
  await expect
    .poll(
      () =>
        locator.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      { message: name },
    )
    .toBeLessThanOrEqual(1);
}

export async function expectTapTarget(
  locator: Locator,
  size: number,
  name: string,
) {
  const { width, height } = await box(locator);
  expect(Math.min(width, height), name).toBeGreaterThanOrEqual(size);
}

export async function expectGridTracks(locator: Locator, tracks: number) {
  await expect
    .poll(() =>
      locator.evaluate((element) => {
        const columns = getComputedStyle(element).gridTemplateColumns;
        return columns === "none" ? 0 : columns.trim().split(/\s+/).length;
      }),
    )
    .toBe(tracks);
}

export async function expectMedia(
  page: Page,
  expression: string,
  matches: boolean,
) {
  await expect
    .poll(
      () => page.evaluate((query) => matchMedia(query).matches, expression),
      {
        message: expression,
      },
    )
    .toBe(matches);
}

export function queryLimit(expression: string, unit: "px" | "rem") {
  const match = new RegExp(`^\\((min|max)-width: ([0-9.]+)${unit}\\)$`).exec(
    expression,
  );
  if (!match) throw new Error(`Unsupported ODS query boundary: ${expression}`);
  return Number(match[2]);
}

export async function containerLimit(locator: Locator, expression: string) {
  if (expression.endsWith("px)")) return queryLimit(expression, "px");
  const rem = await locator.evaluate((element) =>
    parseFloat(
      getComputedStyle(element.ownerDocument.documentElement).fontSize,
    ),
  );
  return queryLimit(expression, "rem") * rem;
}

export async function setContainerWidth(locator: Locator, width: number) {
  await locator.evaluate((element, size) => {
    if (!(element instanceof HTMLElement))
      throw new Error("Expected an HTML query container");
    element.style.boxSizing = "content-box";
    element.style.inlineSize = `${size}px`;
    element.style.maxInlineSize = "none";
  }, width);
  await expect
    .poll(() =>
      locator.evaluate(
        (element, expectedWidth) =>
          Math.abs(
            parseFloat(getComputedStyle(element).inlineSize) - expectedWidth,
          ),
        width,
      ),
    )
    .toBeLessThan(0.1);
}
