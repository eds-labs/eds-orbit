import type { Browser, BrowserContextOptions } from "@playwright/test";
import { expect, openOrbit } from "./fixtures";

export async function verifyArticleDatePresentation(
  browser: Browser,
  storageState: BrowserContextOptions["storageState"],
  fullArticle: string,
) {
  const origin = new URL(
    process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4340",
  ).origin;
  for (const [browserLocale, locale, label, dateText] of [
    ["en-US", "de", "Erscheinungsdatum", "Datum in Orbit: 16.03.2035"],
    ["de-DE", "en", "Release date", "Date in Orbit: Mar 16, 2035"],
  ] as const) {
    const context = await browser.newContext({
      baseURL: origin,
      locale: browserLocale,
      storageState,
      serviceWorkers: "block",
    });
    try {
      await context.route(/^https?:\/\//, (route) =>
        new URL(route.request().url()).origin === origin
          ? route.fallback()
          : route.abort("blockedbyclient"),
      );
      const page = await context.newPage();
      await openOrbit(page, fullArticle, { locale });
      const input = page.getByLabel(label, { exact: true });
      await expect(input).toHaveAttribute("type", "date");
      await input.fill("2035-03-16");
      await expect(input).toHaveValue("2035-03-16");
      await expect(input).toHaveAccessibleDescription(
        new RegExp(dateText.replaceAll(".", "\\.")),
      );
    } finally {
      await context.close();
    }
  }
}
