import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";

test("keyboard and scanner feed the same pack draft, then review and print", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Versandbereite Aufträge" }),
  ).toBeVisible();

  await page.getByLabel("Auftrag filtern").fill("Nord");
  await expect(
    page.getByRole("button", { name: "DEMO-102 öffnen" }),
  ).toHaveCount(0);
  await page.getByLabel("Auftrag filtern").clear();
  await page.getByRole("button", { name: "DEMO-103 öffnen" }).click();
  await expect(page.getByRole("status")).toContainText("anderen Arbeitsplatz");
  await page.getByLabel("Auftragsbarcode").fill("DEMO-101");
  await page.getByLabel("Auftragsbarcode").press("Enter");
  await expect(
    page.getByRole("heading", { name: "Auftrag DEMO-101 packen" }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Demo-Versand prüfen" }),
  ).toBeDisabled();

  await page.getByLabel("Artikelcode").fill("0040101");
  await page.getByLabel("Artikelcode").press("Enter");
  await page.getByRole("button", { name: "Adapter A testscannen" }).click();
  await expect(page.getByText("2 von 2 gepackt")).toBeVisible();
  await page.getByRole("button", { name: "Adapter A testscannen" }).click();
  await expect(page.getByRole("status")).toContainText("bereits erfasst");
  await page
    .getByRole("button", { name: "Ungültigen Scan simulieren" })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "gehört nicht zum Auftrag",
  );
  await page.getByRole("button", { name: "Demo-Waage lesen" }).click();
  await expect(page.getByLabel("Gewicht (g)")).toHaveValue("840");
  await page.getByRole("button", { name: "Packstück hinzufügen" }).click();
  await page
    .getByRole("button", { name: "Verbindungskabel testscannen" })
    .click();
  await page.getByLabel("Gewicht (g)").fill("550");

  await page.getByRole("button", { name: "Demo-Versand prüfen" }).click();
  await expect(
    page.getByRole("heading", { name: "Demo-Versand bestätigen" }),
  ).toBeFocused();
  await expect(page.getByText("Packstück 2 · 550 g")).toBeVisible();
  await page.getByRole("button", { name: "Simulation bestätigen" }).click();
  await page.getByRole("button", { name: "Etikettendruck simulieren" }).click();
  await expect(
    page.getByText("Druckstatus · Simuliert · demo-label-101"),
  ).toBeVisible();
});

test("touch targets, appearance persistence, accessible labels and offline recovery", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const button = page.getByRole("button", { name: "DEMO-102 öffnen" });
  await expect(button).toHaveAttribute("data-slot", "button");
  expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light dark");
  await page.getByLabel("Darstellung").selectOption("light");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await page.getByLabel("Darstellung").selectOption("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.getByLabel("Darstellung").selectOption("system");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light dark");

  const axe = () =>
    new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
  expect((await axe()).violations).toEqual([]);
  await button.click();
  await page
    .getByRole("button", { name: "Verbindungskabel testscannen" })
    .click();
  await page.getByRole("button", { name: "Verbindung trennen" }).click();
  await expect(page.getByText("Orbit Core · Getrennt")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Demo-Waage lesen" }),
  ).toBeDisabled();
  await expect(page.getByText("1 von 1 gepackt")).toBeVisible();
  await page.getByRole("button", { name: "Verbindung herstellen" }).click();
  await expect(page.getByText("Orbit Core · Bereit")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Demo-Waage lesen" }),
  ).toBeEnabled();
  expect((await axe()).violations).toEqual([]);
});
