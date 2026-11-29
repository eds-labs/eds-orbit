import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(!existsSync(SEED), "needs the seeded e2e installation");

const title =
  "Welche Orte gehören zu eurem Alltag und wie organisiert ihr den Familiennachmittag?";
const audience =
  "Eltern und Erziehungsberechtigte im DACH-Raum mit mehreren Kindern, Schule, Kindergarten und gemeinsamer Haushaltsorganisation.";
const date = "2026-11-29T17:30:00.000Z";

async function setup(page: Page) {
  await signIn(page);
  await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
  await page.emulateMedia({ colorScheme: "dark" });
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    projectId,
    base: `/p/${projectId}`,
    api: `**/api/projects/${projectId}`,
  };
}

async function fullWidth(cell: Locator, row: Locator) {
  await expect(cell).toBeVisible();
  expect((await cell.boundingBox())!.width).toBeGreaterThan(
    (await row.boundingBox())!.width * 0.85,
  );
}

function noPageOverflow(page: Page) {
  return expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
}

test("missions and grouped content use readable mobile rows", async ({
  page,
}) => {
  const { base, api } = await setup(page);
  const mission = {
    id: "mobile-mission",
    kind: "missions",
    version: 1,
    createdAt: date,
    updatedAt: date,
    data: { title, audience, status: "completed" },
  };
  const content = {
    id: "mobile-content",
    kind: "content",
    version: 1,
    createdAt: date,
    updatedAt: date,
    data: { title, type: "social", status: "reviewed", channel: "instagram" },
  };
  await page.route(`${api}/missions?*`, (route) =>
    route.fulfill({ json: { items: [mission] } }),
  );
  await page.route(`${api}/content?*`, (route) =>
    route.fulfill({
      json: {
        items: [
          content,
          {
            ...content,
            id: "facebook-copy",
            data: {
              ...content.data,
              channel: "facebook",
              sharedFrom: { contentId: content.id },
            },
          },
        ],
      },
    }),
  );
  await page.route(`${api}/marketing/channels`, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: "instagram", name: "@familienalltag", platform: "instagram" },
          { id: "facebook", name: "Familienalltag", platform: "facebook" },
        ],
      },
    }),
  );

  for (const path of ["missions", "content"]) {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`${base}/marketing/${path}`);
    const table = page.getByRole("table");
    const row = table.getByRole("row").filter({ hasText: title });
    const open = row.getByRole("button", { name: title, exact: true });
    for (const width of [320, 390, 760, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(open).toBeVisible();
      await expect(row).toHaveCSS(
        "display",
        width <= 760 ? "grid" : "table-row",
      );
      if (width <= 760) {
        await fullWidth(row.getByRole("cell").first(), row);
        if (path === "missions") await fullWidth(row.getByText(audience), row);
        const status = row.getByText(
          path === "missions" ? "Abgeschlossen" : /Geprüft.*2/,
        );
        await expect(status).toBeVisible();
        expect((await status.boundingBox())!.height).toBeLessThan(30);
        expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await noPageOverflow(page);
    }

    await page.setViewportSize({ width: 390, height: 800 });
    if (path === "content") {
      const group = row.getByRole("button", { name: /2 Kanäle/ });
      await group.click();
      await expect(group).toHaveAttribute("aria-expanded", "true");
      await expect(
        table.getByRole("button", { name: /@familienalltag/ }),
      ).toBeVisible();
      await group.click();
      await expect(group).toHaveAttribute("aria-expanded", "false");
    }
    await open.focus();
    await open.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});

test("social calendar prefers a dated list on phones and honors explicit month links", async ({
  page,
}) => {
  const { projectId, base, api } = await setup(page);
  await page.route(`${api}/modules?*`, async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    await route.fulfill({
      response,
      json: {
        ...state,
        modules: [
          ...state.modules.filter(
            (module: { id: string }) => module.id !== "social",
          ),
          { id: "social", enabled: true, access: "owner" },
        ],
      },
    });
  });
  const post = {
    id: "mobile-calendar-post",
    projectId,
    status: "published",
    title,
    excerpt: title,
    origin: "marketing",
    schedule: {
      at: date,
      local: "2026-11-29T18:30",
      timeZone: "Europe/Berlin",
    },
    accounts: [
      { accountId: "account", platform: "facebook", handle: "Familienalltag" },
    ],
    publications: {
      total: 1,
      published: 1,
      failed: 0,
      unknown: 0,
      test: false,
    },
  };
  await page.route(`${api}/social/calendar?*`, (route) =>
    route.fulfill({ json: { items: [post], truncated: false } }),
  );
  await page.route(`${api}/social/posts?*`, (route) =>
    route.fulfill({ json: { items: [post], nextCursor: null } }),
  );
  await page.route(`${api}/social/accounts`, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  const path = `${base}/social/calendar?anchor=2026-11-29`;
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(path);
  const list = page.getByRole("tab", { name: "Liste" });
  const month = page.getByRole("tab", { name: "Monat" });
  await expect(list).toHaveAttribute("aria-selected", "true");
  const postButton = page.getByRole("button", {
    name: new RegExp(title.replace("?", "\\?")),
  });
  await expect(postButton).toContainText(/29\.11\.2026.*18:30/);
  await expect(postButton).toContainText("Veröffentlicht");
  await expect(page.getByRole("grid")).toHaveCount(0);
  await noPageOverflow(page);

  await month.click();
  await expect(page).toHaveURL(/view=month/);
  const grid = page.getByRole("grid");
  await expect(grid).toBeVisible();
  await expect(grid.getByText("Veröffentlicht")).toBeVisible();
  expect((await grid.boundingBox())!.width).toBeGreaterThanOrEqual(1050);
  expect(
    (await grid.getByText("Veröffentlicht").boundingBox())!.height,
  ).toBeLessThan(30);
  await noPageOverflow(page);
  await page.reload();
  await expect(month).toHaveAttribute("aria-selected", "true");

  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto(path);
  await expect(month).toHaveAttribute("aria-selected", "true");
  await expect(grid).toBeVisible();
});
