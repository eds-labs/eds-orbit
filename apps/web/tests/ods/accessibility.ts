import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

type AxeResults = Awaited<ReturnType<AxeBuilder["analyze"]>>;
type Rule = AxeResults["violations"][number];
type Target = Rule["nodes"][number]["target"];
type Impact = Exclude<Rule["impact"], undefined>;
type BrowserName = "chromium" | "firefox" | "webkit";

export interface AccessibilityFinding {
  rule: string;
  impact: Impact;
  target: Target;
  contrastRatio?: number;
}

interface KnownFinding extends AccessibilityFinding {
  scene: string;
  browser: BrowserName;
  count: number;
  minimumContrast?: number;
  criterion: string;
  observed: string;
  reproduction: string;
  owner: string;
  issue: string;
}

const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const impacts = [null, "minor", "moderate", "serious", "critical"];

function findingKey(finding: AccessibilityFinding) {
  return JSON.stringify([finding.rule, finding.target, finding.impact]);
}

function registryKey(finding: KnownFinding) {
  return JSON.stringify([finding.scene, finding.browser, findingKey(finding)]);
}

function validTarget(target: unknown): target is Target {
  return (
    Array.isArray(target) &&
    target.length > 0 &&
    target.every(
      (part) =>
        (typeof part === "string" && part.trim().length > 0) ||
        validTarget(part),
    )
  );
}

function readKnownFindings(input: unknown): KnownFinding[] {
  if (
    typeof input !== "object" ||
    !input ||
    !("version" in input) ||
    input.version !== 1 ||
    !("findings" in input) ||
    !Array.isArray(input.findings)
  ) {
    throw new Error("Expected version 1 accessibility findings register.");
  }

  const findings = input.findings as KnownFinding[];
  const required = [
    "scene",
    "rule",
    "criterion",
    "observed",
    "reproduction",
    "owner",
    "issue",
  ] as const;
  const seen = new Set<string>();
  for (const finding of findings) {
    if (
      !finding ||
      !required.every(
        (field) =>
          typeof finding[field] === "string" &&
          finding[field].trim().length > 0,
      ) ||
      !["chromium", "firefox", "webkit"].includes(finding.browser) ||
      !validTarget(finding.target) ||
      !impacts.includes(finding.impact) ||
      (finding.minimumContrast !== undefined &&
        (finding.rule !== "color-contrast" ||
          !Number.isFinite(finding.minimumContrast) ||
          finding.minimumContrast < 1)) ||
      !Number.isSafeInteger(finding.count) ||
      finding.count < 1
    ) {
      throw new Error(
        "Each known accessibility finding needs its exact scope, observed result, criterion, owner and issue.",
      );
    }
    const key = registryKey(finding);
    if (seen.has(key)) {
      throw new Error(`Duplicate known accessibility finding ${key}`);
    }
    seen.add(key);
  }
  return findings;
}

const registry = readKnownFindings(
  JSON.parse(
    readFileSync(
      new URL("./known-a11y-findings.json", import.meta.url),
      "utf8",
    ),
  ),
);

export function compareAccessibilityFindings(
  actual: AccessibilityFinding[],
  known: Pick<
    KnownFinding,
    "rule" | "impact" | "target" | "count" | "minimumContrast"
  >[],
) {
  const remaining = new Map(
    known.map((finding) => [
      findingKey(finding),
      { count: finding.count, minimumContrast: finding.minimumContrast },
    ]),
  );
  const unexpected: AccessibilityFinding[] = [];
  for (const finding of actual) {
    const allowance = remaining.get(findingKey(finding));
    if (
      !allowance ||
      allowance.count === 0 ||
      (allowance.minimumContrast !== undefined &&
        (finding.contrastRatio ?? 0) < allowance.minimumContrast)
    ) {
      unexpected.push(finding);
    } else allowance.count--;
  }
  return {
    unexpected,
    stale: known.flatMap((finding) => {
      const remainingCount = remaining.get(findingKey(finding))?.count ?? 0;
      return remainingCount ? [{ ...finding, remainingCount }] : [];
    }),
  };
}

function ruleNodes(rules: Rule[]) {
  return rules.flatMap(({ id, impact, nodes }) =>
    nodes.map((node) => {
      const ratios = node.any.flatMap(({ data }) =>
        data &&
        typeof data.contrastRatio === "number" &&
        Number.isFinite(data.contrastRatio)
          ? [data.contrastRatio]
          : [],
      );
      return {
        rule: id,
        impact: node.impact ?? impact ?? null,
        target: node.target,
        ...(ratios.length > 0 ? { contrastRatio: Math.min(...ratios) } : {}),
      };
    }),
  );
}

// Resolve this scene's table and tab controls by their product identity. Axe
// reports hashed CSS classes and generated React IDs for these nodes.
async function inventoryQuickTargets(
  page: Page,
  findings: AccessibilityFinding[],
): Promise<AccessibilityFinding[]> {
  const identities = await page.evaluate(
    (targets) =>
      targets.map((target) => {
        if (target.length !== 1 || typeof target[0] !== "string") return null;
        const elements = document.querySelectorAll(target[0]);
        if (elements.length !== 1) return null;
        const control = elements[0];
        if (!(control instanceof HTMLButtonElement)) return null;
        const name = control.innerText.trim().replace(/\s+/g, " ");
        if (!name) return null;

        const column = control.closest('th[scope="col"]');
        const table = column?.closest(
          'table[data-studio-table="inventory.article.list"]',
        );
        if (table)
          return [
            'table[data-studio-table="inventory.article.list"]',
            `role=columnheader >> role=button[name=${JSON.stringify(name)}]`,
          ];
        if (
          control.getAttribute("role") === "tab" &&
          control.closest('section[aria-label="Article quick details"]')
        )
          return [
            'section[aria-label="Article quick details"]',
            `role=tab[name=${JSON.stringify(name)}]`,
          ];
        return null;
      }),
    findings.map(({ target }) => target),
  );
  return findings.map((finding, i) => ({
    ...finding,
    target: identities[i] ?? finding.target,
  }));
}

export async function scanAccessibility(page: Page, scope?: string) {
  const builder = new AxeBuilder({ page }).withTags(wcagTags);
  return (scope ? builder.include(scope) : builder).analyze();
}

export async function attachAccessibilityEvidence(
  info: TestInfo,
  name: string,
  evidence: unknown,
) {
  const path = info.outputPath(`${name}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2) + "\n");
  await info.attach(name, { path, contentType: "application/json" });
}

export async function expectAccessibility(
  page: Page,
  info: TestInfo,
  scene: string,
  browser: BrowserName,
  scope?: string,
) {
  const results = await scanAccessibility(page, scope);
  const detected = ruleNodes(results.violations);
  const violations =
    scene === "inventory-studio-quick"
      ? await inventoryQuickTargets(page, detected)
      : detected;
  const incomplete = results.incomplete.flatMap(({ id, impact, nodes }) =>
    nodes.map(({ impact: nodeImpact, target, failureSummary }) => ({
      rule: id,
      impact: nodeImpact ?? impact ?? null,
      target,
      failureSummary,
    })),
  );
  const known = registry.filter(
    (finding) => finding.scene === scene && finding.browser === browser,
  );
  const changes = compareAccessibilityFindings(violations, known);
  await attachAccessibilityEvidence(info, `accessibility-${scene}`, {
    scene,
    browser,
    scope,
    violations,
    observations: results.violations.flatMap(({ id, nodes }) =>
      nodes.map(({ target, failureSummary }) => ({
        rule: id,
        target,
        failureSummary,
      })),
    ),
    incomplete,
    ...changes,
  });
  expect
    .soft(
      changes.unexpected,
      `New or worsened accessibility findings in ${scene}`,
    )
    .toEqual([]);
  expect
    .soft(
      changes.stale,
      `Known accessibility findings to remove or narrow in ${scene}`,
    )
    .toEqual([]);
}

export async function expectCategoryDialogFocusReturn(
  trigger: Locator,
  info: TestInfo,
  browser: BrowserName,
) {
  const scene = "inventory-category-dialog-close";
  const focus = await trigger.evaluate((element) => {
    const active = document.activeElement;
    return {
      restored: active === element,
      target: active?.tagName.toLowerCase() ?? "none",
    };
  });
  const findings: AccessibilityFinding[] = focus.restored
    ? []
    : [
        {
          rule: "dialog-focus-return",
          impact: "serious",
          target: ['role=button[name="Create category"]', focus.target],
        },
      ];
  const known = registry.filter(
    (finding) => finding.scene === scene && finding.browser === browser,
  );
  const changes = compareAccessibilityFindings(findings, known);
  await attachAccessibilityEvidence(info, `accessibility-${scene}`, {
    scene,
    browser,
    focus,
    ...changes,
  });
  expect(
    changes.unexpected,
    "Closing Create category restores focus to its button",
  ).toEqual([]);
  expect(
    changes.stale,
    "Remove the resolved category dialog focus finding",
  ).toEqual([]);
  if (focus.restored) await expectVisibleFocus(trigger);
}

export async function focusedPresentation(locator: Locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    const x = Math.max(
      0,
      Math.min(innerWidth - 1, (bounds.left + bounds.right) / 2),
    );
    const y = Math.max(
      0,
      Math.min(innerHeight - 1, (bounds.top + bounds.bottom) / 2),
    );
    const uppermost = document.elementFromPoint(x, y);
    const visibleOutline =
      !["none", "hidden"].includes(style.outlineStyle) &&
      Number.parseFloat(style.outlineWidth) > 0 &&
      style.outlineColor !== "transparent" &&
      style.outlineColor !== "rgba(0, 0, 0, 0)";
    return {
      focused: element.matches(":focus-visible"),
      indicated: visibleOutline,
      unobscured: element.contains(uppermost),
    };
  });
}

export async function expectVisibleFocus(locator: Locator) {
  await expect(locator).toBeFocused();
  await expect
    .poll(() => focusedPresentation(locator))
    .toEqual({
      focused: true,
      indicated: true,
      unobscured: true,
    });
}

export async function expectNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
}

export async function revealCategoryNavigation(page: Page) {
  const tree = page.getByRole("navigation", {
    name: "Category tree",
    exact: true,
  });
  const chooser = page.getByRole("button", {
    name: "Workspace context",
    exact: true,
  });
  await expect(tree.or(chooser).filter({ visible: true }).first()).toBeVisible();
  if (!(await tree.isVisible())) {
    try {
      await chooser.click({ timeout: 3000 });
    } catch (error) {
      // The desktop rail can open itself while the chooser is appearing.
      if (!(await tree.isVisible())) throw error;
    }
  }
  await expect(tree).toBeVisible();
  return tree;
}

export async function expectMobileTarget(locator: Locator, minimum = 24) {
  await expect(locator).toBeVisible();
  const bounds = await locator.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(minimum);
  expect(bounds?.height).toBeGreaterThanOrEqual(minimum);
}

// Sample the painted backdrop in the actual browser, including gradients and
// translucent layers, with the selected text made transparent for one capture.
export async function renderedTextContrast(locator: Locator) {
  const page = locator.page();
  const visual = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const target = element as HTMLElement;
    return {
      color: style.color,
      fontSize: Number.parseFloat(style.fontSize),
      fontWeight: Number.parseFloat(style.fontWeight),
      property: target.style.getPropertyValue("-webkit-text-fill-color"),
      priority: target.style.getPropertyPriority("-webkit-text-fill-color"),
    };
  });
  const image = await (async () => {
    await locator.evaluate((element) => {
      (element as HTMLElement).style.setProperty(
        "-webkit-text-fill-color",
        "transparent",
        "important",
      );
    });
    try {
      return await locator.screenshot({ animations: "disabled", scale: "css" });
    } finally {
      await locator.evaluate((element, { property, priority }) => {
        const { style } = element as HTMLElement;
        if (property)
          style.setProperty("-webkit-text-fill-color", property, priority);
        else style.removeProperty("-webkit-text-fill-color");
      }, visual);
    }
  })();
  const ratio = await renderedSwatchContrast(page, image, visual.color);
  const large =
    visual.fontSize >= 24 ||
    (visual.fontSize >= 18.67 && visual.fontWeight >= 700);
  return { ratio, threshold: large ? 3 : 4.5 };
}

// Sample the painted backdrop immediately outside the top focus ring edge.
export async function renderedFocusContrast(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const focus = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    const width = Number.parseFloat(style.outlineWidth);
    const offset = Number.parseFloat(style.outlineOffset);
    return {
      color: style.outlineColor,
      x: Math.floor((bounds.left + bounds.right) / 2),
      y: Math.floor(bounds.top - offset - width - 2),
    };
  });
  const image = await locator.page().screenshot({
    clip: { x: focus.x, y: focus.y, width: 1, height: 1 },
    animations: "disabled",
    scale: "css",
  });
  return {
    ratio: await renderedSwatchContrast(locator.page(), image, focus.color),
    threshold: 3,
  };
}

async function renderedSwatchContrast(
  page: Page,
  image: Buffer,
  color: string,
) {
  return page.evaluate(
    async ({ png, color }) => {
      const bytes = Uint8Array.from(atob(png), (value) => value.charCodeAt(0));
      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context)
        throw new Error("A canvas is required for the contrast sample.");
      context.drawImage(bitmap, 0, 0);
      const backdrop = context.getImageData(
        0,
        0,
        bitmap.width,
        bitmap.height,
      ).data;
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const solid = context.getImageData(0, 0, 1, 1).data;
      const weights = [0.2126, 0.7152, 0.0722];
      let minimum = Infinity;
      const alpha = solid[3]! / 255;
      for (let index = 0; index < backdrop.length; index += 4) {
        let back = 0;
        let text = 0;
        for (let channel = 0; channel < 3; channel++) {
          const surface = backdrop[index + channel]!;
          const composed = alpha * solid[channel]! + (1 - alpha) * surface;
          const backSrgb = surface / 255;
          const textSrgb = composed / 255;
          back +=
            weights[channel]! *
            (backSrgb <= 0.04045
              ? backSrgb / 12.92
              : ((backSrgb + 0.055) / 1.055) ** 2.4);
          text +=
            weights[channel]! *
            (textSrgb <= 0.04045
              ? textSrgb / 12.92
              : ((textSrgb + 0.055) / 1.055) ** 2.4);
        }
        minimum = Math.min(
          minimum,
          (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05),
        );
      }
      return minimum;
    },
    { png: image.toString("base64"), color },
  );
}
