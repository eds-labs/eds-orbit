import {
  attachAccessibilityEvidence,
  expectMobileTarget,
  expectNoPageOverflow,
  renderedTextContrast,
} from "./accessibility";
import { expect, openOrbit, openQuickEdit, settle, test } from "./fixtures";

const assistantTitle = "Orbit Assistant";
const assistantLauncher = /^Open Orbit Assistant/;

async function stubAssistantLauncher(page: Parameters<typeof openOrbit>[0]) {
  await page.route(/\/api\/assistant(?:\?.*)?$/, async (route) => {
    const workspaceId = new URL(route.request().url()).searchParams.get(
      "workspaceId",
    );
    await route.fulfill({
      json: {
        enabled: false,
        workspaceId,
        reason: "ASSISTANT_DISABLED_FOR_MEMBER",
      },
    });
  });
}

test("ERP Save stays reachable with the Assistant open and closed", async ({
  page,
  orbit,
}, info) => {
  await stubAssistantLauncher(page);
  await page.setViewportSize({ width: 1363, height: 926 });
  await openOrbit(page, orbit.articles);
  await openQuickEdit(page, orbit);
  const pane = page.getByRole("region", { name: "Article quick details" });
  const name = pane.getByRole("textbox", { name: "Name", exact: true });
  const save = pane.getByRole("button", { name: "Save changes", exact: true });
  const launcher = page
    .getByRole("banner")
    .getByRole("button", { name: assistantLauncher });
  const panel = page.getByRole("dialog", { name: assistantTitle, exact: true });
  await expect(launcher).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  const screenshot = info.outputPath("erp-quick-1363x926.png");
  await page.screenshot({ path: screenshot, animations: "disabled" });
  await info.attach("erp-quick-1363x926", {
    path: screenshot,
    contentType: "image/png",
  });

  await name.fill(`${orbit.article.name} draft`);
  await expect(save).toBeEnabled();
  await save.click({ trial: true });
  await launcher.focus();
  await launcher.press("Enter");
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();
  await expect
    .poll(async () => {
      const main = await page.getByRole("main").boundingBox();
      const sheet = await panel.boundingBox();
      return main && sheet
        ? main.x + main.width - sheet.x
        : Number.POSITIVE_INFINITY;
    })
    .toBeLessThanOrEqual(1);
  await save.click({ trial: true });
  await expectNoPageOverflow(page);
  await panel.press("Escape");
  await expect(launcher).toBeFocused();
  await expect(name).toHaveValue(`${orbit.article.name} draft`);

  await page.setViewportSize({ width: 320, height: 844 });
  await expectMobileTarget(launcher, 44);
  await launcher.press("Enter");
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();
  await expectNoPageOverflow(page);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
  await save.click({ trial: true });
});

test("ERP list, Quick Edit and full details stay within their workspace", async ({
  page,
  orbit,
}) => {
  await page.setViewportSize({ width: 1363, height: 926 });
  await openOrbit(page, orbit.articles);
  await openQuickEdit(page, orbit);
  const name = page
    .getByRole("region", { name: "Article quick details" })
    .getByRole("textbox", { name: "Name", exact: true });
  for (const [width, height] of [
    [320, 844],
    [390, 844],
    [760, 900],
    [761, 900],
    [900, 900],
    [901, 900],
    [1020, 900],
    [1021, 900],
    [1280, 768],
    [1363, 926],
    [1366, 900],
    [1440, 1080],
    [1920, 1080],
    [2560, 1080],
  ] as const) {
    await test.step(`list and Quick Edit at ${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      await settle(page);
      await expectNoPageOverflow(page);
      await expect(name).toHaveValue(orbit.article.name);
    });
  }
  await openOrbit(page, `${orbit.home}/inventory/articles/${orbit.article.id}`);
  for (const [width, height] of [
    [320, 844],
    [390, 844],
    [760, 900],
    [761, 900],
    [900, 900],
    [901, 900],
    [1280, 768],
    [1366, 900],
    [1440, 1080],
    [1920, 1080],
    [2560, 1080],
  ] as const) {
    await test.step(`full article at ${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      await settle(page);
      await expectNoPageOverflow(page);
      await expect(
        page
          .getByRole("heading", { name: orbit.article.name, exact: true })
          .first(),
      ).toBeVisible();
    });
  }
});

test("the six historical contrast targets remain readable in both appearances", async ({
  page,
  orbit,
}, info) => {
  const samples = [];
  for (const appearance of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 320, height: 844 });
    await openOrbit(page, orbit.home, { appearance });
    const language = page
      .locator('.language-control button[aria-pressed="true"]:visible')
      .first();
    await expect(language).toHaveText("EN");
    const selected = await renderedTextContrast(language);
    expect(
      selected.ratio,
      `selected language · ${appearance}`,
    ).toBeGreaterThanOrEqual(selected.threshold);
    samples.push({ appearance, target: "selected language", ...selected });

    await page.setViewportSize({ width: 1366, height: 900 });
    await openOrbit(page, orbit.articles, { appearance });
    await openQuickEdit(page, orbit);
    const headers = page
      .getByRole("table", { name: "Articles" })
      .getByRole("columnheader");
    for (const target of ["SKU", "Name", "On hand", "Reserved", "Available"]) {
      const header = headers.filter({
        has: page.getByText(target, { exact: true }),
      });
      const contrast = await renderedTextContrast(
        header.getByText(target, { exact: true }),
      );
      expect(
        contrast.ratio,
        `${target} · ${appearance}`,
      ).toBeGreaterThanOrEqual(contrast.threshold);
      samples.push({ appearance, target, ...contrast });
    }
  }
  await attachAccessibilityEvidence(info, "historical-contrast-targets", samples);
});
