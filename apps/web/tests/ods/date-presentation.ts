import type { Browser, BrowserContextOptions } from "@playwright/test";
import { expect, openOrbit } from "./fixtures";

export async function verifyArticleDatePresentation(
  browser: Browser,
  storageState: BrowserContextOptions["storageState"],
  {
    home,
    articles,
    article,
  }: { home: string; articles: string; article: { id: string; sku: string; name: string } },
) {
  const origin = new URL(
    process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4340",
  ).origin;
  for (const [browserLocale, locale, label, dateText, changedDateText] of [
    [
      "en-US",
      "de",
      "Erscheinungsdatum",
      "Datum in Orbit: 16.03.2035",
      "Datum in Orbit: 02.01.2036",
    ],
    [
      "de-DE",
      "en",
      "Release date",
      "Date in Orbit: Mar 16, 2035",
      "Date in Orbit: Jan 2, 2036",
    ],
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
      await openOrbit(page, `${home}/inventory/articles/${article.id}`, { locale });
      const input = page.getByLabel(label, { exact: true });
      await expect(input).toHaveAttribute("type", "date");
      await input.fill("2035-03-16");
      await expect(input).toHaveValue("2035-03-16");
      await expect(input).toHaveAccessibleDescription(dateText);

      await openOrbit(page, articles, { locale });
      // The article rows load after the Studio view and its saved filters settle.
      await expect(
        page.getByRole("button", { name: `${article.sku} · ${article.name}`, exact: true }),
      ).toBeVisible();
      const moreFilters = page.getByRole("button", {
        name: locale === "de" ? "Weitere Filter" : "More filters",
        exact: true,
      });
      if ((await moreFilters.getAttribute("aria-expanded")) === "false") {
        await moreFilters.click();
      }
      const masterData = page.locator("summary").filter({
        hasText:
          locale === "de"
            ? "Allgemeine Stammdaten filtern"
            : "Filter general master data",
      });
      if (
        !(await masterData.evaluate((summary) =>
          summary.parentElement?.hasAttribute("open"),
        ))
      ) {
        await masterData.click();
      }
      const filterDate = page
        .getByLabel(label, { exact: true })
        .and(page.locator('input[type="date"][name="releaseDate"]'));
      const emptyHint =
        locale === "de" ? /^Das Datumsfeld folgt/ : /^The date field follows/;
      await expect(filterDate).toBeVisible();
      await expect(filterDate).toHaveValue("");
      await expect(filterDate).toHaveAccessibleDescription(emptyHint);
      await filterDate.fill("2035-03-16");
      await expect(filterDate).toHaveAccessibleDescription(dateText);

      // Applying the filter remounts the form with its selected date as defaultValue.
      await page
        .getByRole("button", {
          name:
            locale === "de"
              ? "Stammdatenfilter anwenden"
              : "Apply master data filters",
          exact: true,
        })
        .click();
      await expect(
        page.getByRole("button", {
          name:
            locale === "de"
              ? "Stammdatenfilter zurücksetzen"
              : "Reset master data filters",
          exact: true,
        }),
      ).toBeVisible();
      await expect(filterDate).toHaveValue("2035-03-16");
      await expect(filterDate).toHaveAccessibleDescription(dateText);

      await filterDate.fill("2036-01-02");
      await expect(filterDate).toHaveAccessibleDescription(changedDateText);
      const submittedValue = await filterDate.evaluate(
        (element: HTMLInputElement) =>
          element.form ? new FormData(element.form).get(element.name) : null,
      );
      expect(submittedValue).toBe("2036-01-02");

      await filterDate.evaluate((element: HTMLInputElement) =>
        element.form?.reset(),
      );
      await expect(filterDate).toHaveValue("2035-03-16");
      await expect(filterDate).toHaveAccessibleDescription(dateText);
      await filterDate.fill("");
      await expect(filterDate).toHaveAccessibleDescription(emptyHint);
    } finally {
      await context.close();
    }
  }
}
