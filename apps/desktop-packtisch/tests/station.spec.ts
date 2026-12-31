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
  await expect(page.getByLabel("Gewicht (kg)")).toHaveValue("0.84");
  await page.getByRole("button", { name: "Packstück hinzufügen" }).click();
  await page
    .getByRole("button", { name: "Verbindungskabel testscannen" })
    .click();
  await page.getByLabel("Gewicht (kg)").fill("0.55");

  await page.getByRole("button", { name: "Demo-Versand prüfen" }).click();
  await expect(
    page.getByRole("heading", { name: "Demo-Versand bestätigen" }),
  ).toBeFocused();
  await expect(page.getByText("Packstück 2 · 550 g")).toBeVisible();
  await page.getByRole("button", { name: "Simulation bestätigen" }).click();
  await page.getByRole("button", { name: "Testetikett ausgeben" }).click();
  await expect(page.getByText("Druckstatus · Simuliert")).toBeVisible();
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

test("offline device management keeps an isolated error and records distinct test print attempts", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Verbindung trennen" }).click();
  await page
    .getByRole("button", { name: "Geräteeinstellungen", exact: true })
    .click();
  const settings = page.getByRole("region", { name: "Geräteeinstellungen" });
  await settings.getByRole("button", { name: "Paketwaagen" }).click();
  await settings.getByRole("button", { name: "Testen" }).click();
  await settings.getByRole("button", { name: "Testdaten senden" }).click();
  await expect(settings.getByText("0,84 kg · Stabil")).toBeVisible();
  await settings
    .getByRole("button", { name: "Verbindungsfehler simulieren" })
    .click();
  await expect(settings.getByText(/Simuliert · Fehler/).first()).toBeVisible();

  await settings.getByRole("button", { name: "Drucker", exact: true }).click();
  await settings.getByRole("button", { name: "Testen" }).click();
  await settings
    .getByRole("button", { name: "PDF-Testetikett drucken" })
    .click();
  await expect(settings.getByText("Versandetikett · Simuliert")).toBeVisible();
  await settings.getByRole("button", { name: "Nachdruck vorbereiten" }).click();
  await settings
    .getByLabel("Nachdruckgrund")
    .fill("Testetikett kontrolliert wiederholen");
  await settings.getByRole("button", { name: "Nachdruck bestätigen" }).click();
  await expect(settings.getByText("Versandetikett · Simuliert")).toHaveCount(2);
  await expect(
    settings.getByText(/Nachdruckgrund · Testetikett kontrolliert wiederholen/),
  ).toBeVisible();
});

test("keyboard wedge accepts consecutive identical scans while focus stays in the capture field", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Geräteeinstellungen", exact: true })
    .click();
  const settings = page.getByRole("region", { name: "Geräteeinstellungen" });
  await settings
    .getByRole("button", { name: "Barcodescanner", exact: true })
    .click();
  await settings.getByRole("button", { name: "Gerät hinzufügen" }).click();
  const enabled = settings.getByRole("checkbox", { name: "Gerät aktiviert" });
  const rootFontSize = await page.locator("html").evaluate((root) =>
    parseFloat(getComputedStyle(root).fontSize),
  );
  const checkboxSize = `${rootFontSize * 1.25}px`;
  await expect(enabled).toHaveCSS("inline-size", checkboxSize);
  await expect(enabled).toHaveCSS("min-block-size", checkboxSize);
  await expect(enabled.locator("..")).toHaveCSS("min-block-size", "44px");
  await page.setViewportSize({ width: 320, height: 900 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 900 });
  await settings.getByLabel("Gerätename").fill("Wedge Test");
  await settings
    .getByRole("combobox", { name: "Geräteprofil", exact: true })
    .selectOption({ label: "Keyboard-Wedge · v1" });
  await settings.getByRole("button", { name: "Gerät speichern" }).click();
  const device = settings
    .getByRole("listitem")
    .filter({ hasText: "Wedge Test" });
  await device.getByRole("button", { name: "Als Standard" }).click();
  await expect(device.getByText(/Standardgerät/)).toBeVisible();
  await settings.getByRole("button", { name: "Zurück zum Packtisch" }).click();

  await page.getByRole("button", { name: "DEMO-101 öffnen" }).click();
  await page.getByRole("button", { name: "Scanmodus starten" }).click();
  const capture = page.getByLabel("Scanner-Eingabe aktiv", { exact: false });
  await expect(capture).toBeFocused();
  await page.keyboard.type("0040101");
  await page.keyboard.press("Enter");
  await page.keyboard.type("0040101");
  await page.keyboard.press("Enter");
  await expect(page.getByText("2 von 2 gepackt")).toBeVisible();
  await expect(capture).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Scanmodus starten" }),
  ).toBeFocused();
  await expect(page.getByLabel("Artikelcode")).toHaveValue("");
});
