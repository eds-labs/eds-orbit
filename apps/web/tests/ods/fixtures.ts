import { readFile } from "node:fs/promises";
import type { BrowserContext } from "@playwright/test";
import { quickArticleStudioViewKey } from "../../../../packages/studio/src/inventory-quick";
import { expect, test as base, type Page } from "../fixtures";
import { signIn } from "../settings-center-helpers";
import { seedInventory, seedStudio } from "./seed";

export { expect } from "../fixtures";
export type { Locator, Page } from "../fixtures";
export {
  articleSku,
  orbitRequest,
  personalProfileName,
  quickLayoutName,
  savedSkuWidth,
} from "./seed";

type ColorScheme = "light" | "dark";
type Appearance = ColorScheme | "system";
type Locale = "en" | "de";
type Seed = {
  email: string;
  password: string;
  projectId: string;
  userId: string;
};
type Orbit = Awaited<ReturnType<typeof seedInventory>> & {
  projectId: string;
  api: string;
  home: string;
  settings: string;
  articles: string;
  studio: string;
  studioEnabled: boolean;
};
type Workspace = {
  orbit: Orbit;
  storage: Awaited<ReturnType<BrowserContext["storageState"]>>;
};

const fixedDate = new Date("2026-03-16T12:00:00Z");
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4340";

function assertLocalOrigin(): string {
  const address = new URL(baseURL);
  if (
    address.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
    !address.port ||
    address.username ||
    address.password
  ) {
    throw new Error("ODS requires an isolated local Orbit web origin.");
  }
  return address.origin;
}

async function restrictNetwork(context: BrowserContext, origin: string) {
  await context.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === origin
      ? route.fallback()
      : route.abort("blockedbyclient"),
  );
}

export const test = base.extend<{ orbit: Orbit }, { workspace: Workspace }>({
  workspace: [
    async ({ browser }, use) => {
      const origin = assertLocalOrigin();
      const seed = JSON.parse(
        await readFile(
          process.env.E2E_SEED ?? ".runtime/ods04-e2e-user.json",
          "utf8",
        ),
      ) as Seed;
      const studioEnabled = process.env.ODS04_STUDIO !== "off";
      if (
        !seed.email?.endsWith("@example.invalid") ||
        !seed.password ||
        !seed.projectId ||
        (studioEnabled && !seed.userId)
      )
        throw new Error("The ODS fixture requires a synthetic Orbit account.");
      const projectId = seed.projectId;
      const api = "/api/projects/" + projectId;
      const home = "/p/" + projectId;
      const context = await browser.newContext({
        baseURL: origin,
        locale: "en-US",
        timezoneId: "UTC",
        serviceWorkers: "block",
      });
      const workspace = await (async (): Promise<Workspace> => {
        try {
          await restrictNetwork(context, origin);
          const page = await context.newPage();
          await signIn(page, seed);
          const inventory = await seedInventory(page, api);
          if (studioEnabled) {
            await seedStudio(page, api, seed.userId);
          } else {
            const response = await page.request.get(
              `${api}/studio/views/${quickArticleStudioViewKey}/active`,
            );
            expect(response.status(), "the server must disable Studio").toBe(
              404,
            );
          }
          return {
            orbit: {
              ...inventory,
              projectId,
              api,
              home,
              settings: "/manage/me/profile",
              articles: home + "/inventory?erpView=articles",
              studio: home + "/studio/" + quickArticleStudioViewKey,
              studioEnabled,
            },
            storage: await context.storageState(),
          };
        } finally {
          await context.close();
        }
      })();
      await use(workspace);
    },
    { scope: "worker", timeout: 120_000 },
  ],
  orbit: async ({ workspace }, use) => {
    await use(workspace.orbit);
  },
  storageState: async ({ workspace }, use) => {
    await use(workspace.storage);
  },
  page: async ({ page }, use) => {
    await restrictNetwork(page.context(), assertLocalOrigin());
    await page.clock.setFixedTime(fixedDate);
    await use(page);
  },
});

export async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((complete) => {
      requestAnimationFrame(() => requestAnimationFrame(() => complete()));
    });
  });
}

export async function openOrbit(
  page: Page,
  path: string,
  {
    locale = "en",
    appearance = "light",
    colorScheme = appearance === "dark" ? "dark" : "light",
  }: {
    locale?: Locale;
    appearance?: Appearance;
    colorScheme?: ColorScheme;
  } = {},
) {
  const origin = assertLocalOrigin();
  const target = new URL(path, origin);
  if (target.origin !== origin)
    throw new Error(
      "ODS scenarios can only navigate to the fixture application.",
    );

  if (page.url() === "about:blank") {
    await page.addInitScript(
      ({ locale, appearance, currentOrigin }) => {
        if (
          window === window.top &&
          window.location.origin === currentOrigin &&
          !sessionStorage.getItem("ods04-presentation-initialized")
        ) {
          sessionStorage.setItem("ods04-presentation-initialized", "true");
          localStorage.setItem("orbit.locale", locale);
          localStorage.setItem("orbit.appearance", appearance);
        }
      },
      { locale, appearance, currentOrigin: origin },
    );
  } else {
    await page.evaluate(
      ({ locale, appearance }) => {
        localStorage.setItem("orbit.locale", locale);
        localStorage.setItem("orbit.appearance", appearance);
      },
      { locale, appearance },
    );
  }
  await page.emulateMedia({ colorScheme });
  await page.goto(target.toString(), { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("main")).toBeVisible({ timeout: 30_000 });
  const root = page.locator("html");
  if (appearance === "system") {
    await expect(root).not.toHaveAttribute("data-appearance");
    await expect
      .poll(() =>
        page.evaluate(
          (scheme) => matchMedia(`(prefers-color-scheme: ${scheme})`).matches,
          colorScheme,
        ),
      )
      .toBe(true);
  } else {
    await expect(root).toHaveAttribute("data-appearance", appearance);
  }
  await settle(page);
}

export async function openQuickEdit(page: Page, orbit: Orbit) {
  if (!orbit.studioEnabled)
    throw new Error("Quick edit requires the Studio-enabled fixture.");
  const article = page.getByRole("button", {
    name: `${orbit.article.sku} · ${orbit.article.name}`,
    exact: true,
  });
  await article.click();
  await expect(
    page.getByRole("tab", { name: /^(Master data|Stammdaten)$/ }),
  ).toBeVisible();
  await settle(page);
}

export async function openStudioPreview(page: Page, orbit: Orbit) {
  if (!orbit.studioEnabled)
    throw new Error("Studio preview requires the Studio-enabled fixture.");
  if (new URL(page.url()).pathname !== orbit.studio)
    await openOrbit(page, orbit.studio);
  await page.getByRole("button", { name: /^(Preview|Vorschau)$/ }).click();
  const preview = page.getByRole("region", {
    name: /^(Layout preview|Layoutvorschau)$/,
  });
  await expect(preview).toBeVisible();
  await settle(page);
  return preview;
}
