import AxeBuilder from "@axe-core/playwright";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { AwaitingOwnerDraft } from "../src/modules/marketing/assignments";

test.skip(!existsSync(SEED), "needs the seeded e2e installation");

async function bounds(locator: Locator) {
  await expect(locator).toBeVisible();
  return (await locator.boundingBox())!;
}

test("keeps the draft preview and both channel actions inside the approval panel", async ({
  page,
}) => {
  await signIn(page);
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const prefix = `**/api/projects/${projectId}`;
  const draft: AwaitingOwnerDraft = {
    id: "draft-instagram",
    version: 1,
    channel: "instagram",
    channelName: null,
    slotAt: "2026-11-29T17:30:00.000Z",
    excerpt:
      "Welche Orte gehören zum Alltag eurer Familie? Nach der Schule geht es für ein Kind zum Sportplatz, während ihr mit dem anderen in die Bücherei möchtet. Welche Orte sind heute für euch wichtig?",
    assetId: "draft-preview",
    assignmentId: "family-week",
    assignmentName: "Familienalltag",
    agentApproved: true,
    problems: [],
  };
  await page.route(`${prefix}/modules?*`, async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    await route.fulfill({
      response,
      json: { ...state, features: { ...state.features, creativeStudio: true } },
    });
  });
  await page.route(`${prefix}/assignment-drafts?*`, (route) =>
    route.fulfill({
      json: {
        items: [
          draft,
          {
            ...draft,
            id: "draft-facebook",
            channel: "facebook",
            baseId: draft.id,
          },
        ],
      },
    }),
  );
  await page.route(`${prefix}/marketing/channels`, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: "instagram", name: "@familienalltag", platform: "instagram" },
          { id: "facebook", name: "Familienalltag", platform: "facebook" },
        ],
      },
    }),
  );
  await page.route(`${prefix}/assets/${draft.assetId}/content`, (route) =>
    route.fulfill({
      path: resolve("apps/web/tests/fixtures/lumora-screenshot.png"),
    }),
  );

  const path = `/p/${projectId}/approvals`;
  await page.goto(path);
  await expect(page).toHaveURL(path);
  await expect(
    page.getByRole("heading", { name: "Freigaben", exact: true }),
  ).toBeVisible();
  const panel = page.locator("section.panel").filter({
    has: page.getByRole("heading", { name: "Wartet auf deine Freigabe" }),
  });
  const title = panel.getByRole("heading");
  const status = panel.getByText("Ausstehend", { exact: true });
  const image = panel.getByRole("img", { name: "Bild des Entwurfs" });
  const copy = panel.getByText(draft.excerpt, { exact: true });
  const note = panel.getByText(/^Vom Review-Agenten geprüft/);
  const edit = panel.getByRole("button", { name: "Bearbeiten", exact: true });
  const rows = panel.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  for (const width of [390, 320, 760, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: width <= 760 ? "dark" : "light" });
    const card = await bounds(panel);
    const heading = await bounds(title);
    const inset = heading.x - card.x;
    expect(inset).toBeGreaterThanOrEqual(16);
    for (const element of [
      status,
      image,
      copy,
      note,
      edit,
      rows.first(),
      rows.last(),
    ]) {
      const box = await bounds(element);
      expect(box.x, `content inset at ${width}px`).toBeCloseTo(heading.x, 0);
      expect(box.x + box.width).toBeLessThanOrEqual(
        card.x + card.width - inset,
      );
    }
    const first = await bounds(rows.first());
    const last = await bounds(rows.last());
    expect(last.y - first.y - first.height).toBeGreaterThanOrEqual(12);
    expect(card.y + card.height - last.y - last.height).toBeGreaterThanOrEqual(
      16,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    for (const row of [rows.first(), rows.last()]) {
      const release = await bounds(
        row.getByRole("button", { name: /^Freigeben:/ }),
      );
      const discard = await bounds(
        row.getByRole("button", { name: /^Verwerfen:/ }),
      );
      if (width <= 760) {
        const rowBox = await bounds(row);
        expect(release.x).toBeCloseTo(rowBox.x, 0);
        expect(discard.x + discard.width).toBeCloseTo(
          rowBox.x + rowBox.width,
          0,
        );
        expect(release.height).toBeGreaterThanOrEqual(44);
        expect(discard.height).toBeGreaterThanOrEqual(44);
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 850 });
  await edit.focus();
  await edit.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Entwurf bearbeiten" });
  await expect(dialog.getByLabel("Text")).toHaveValue(draft.excerpt);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  await rows
    .last()
    .getByRole("button", { name: "Verwerfen: Familienalltag" })
    .click();
  const discard = page.getByRole("dialog", { name: "Entwurf verwerfen?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Abbrechen" }).click();
  await expect(discard).toBeHidden();
  let releaseAttempts = 0;
  await page.route(
    `${prefix}/assignment-drafts/draft-facebook/release`,
    (route) => {
      releaseAttempts++;
      return route.fulfill({
        status: 409,
        json: { error: { code: "LIVE_RAG_EVAL_REQUIRED" } },
      });
    },
  );
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await rows
      .last()
      .getByRole("button", { name: "Freigeben: Familienalltag" })
      .press("Enter");
    const release = page.getByRole("dialog", { name: "Beitrag freigeben?" });
    await expect(release).toBeVisible();
    const before = releaseAttempts;
    await release
      .getByRole("button", { name: "Freigeben", exact: true })
      .press("Enter");
    await expect(release.getByRole("alert")).toContainText(
      "Der aktive Wissensindex braucht eine aktuelle, bestandene Live-Evaluation.",
    );
    expect(releaseAttempts).toBe(before + 1);
    expect(
      (
        await new AxeBuilder({ page })
          .include("dialog[open]")
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await release.getByRole("button", { name: "Abbrechen" }).click();
    await expect(release).toBeHidden();
  }
  await expect(rows).toHaveCount(2);
});
