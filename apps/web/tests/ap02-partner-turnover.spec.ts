import { existsSync, readFileSync } from "node:fs";
import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and Finance partner fixtures",
);

function amount(row: Locator, label: string) {
  return row.getByText(label, { exact: true }).locator("..").locator("dd");
}

test("shows partner turnover by posting period and currency with Finance access", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`/p/${projectId}/crm/partners`);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill("AP02 Synthetic Customer");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByRole("button", { name: "AP02 Synthetic Customer", exact: true })
    .click();
  await openPartnerSection(page, "Finance history");
  const panel = page.getByRole("region", {
    name: "Finance history",
    exact: true,
  });
  const view = panel.getByRole("combobox", { name: "View", exact: true });
  const from = panel.getByLabel("From", { exact: true });
  const through = panel.getByLabel("Through", { exact: true });
  const apply = panel.getByRole("button", { name: "Apply date range" });

  await view.selectOption("payment");
  await from.fill("2025-01-15");
  await through.fill("2025-01-15");
  await apply.click();
  await expect(
    panel
      .getByRole("list", { name: "Payment allocations" })
      .getByRole("listitem"),
  ).toHaveCount(1);

  await view.selectOption("turnover");
  const calendarYear = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin",
    year: "numeric",
  }).format(new Date());
  await expect(from).toHaveValue(`${calendarYear}-01-01`);
  await expect(through).toHaveValue(`${calendarYear}-12-31`);

  const turnover = panel.getByRole("list", { name: "Turnover overview" });
  const usd = turnover.getByRole("listitem").filter({
    has: page.getByText("USD", { exact: true }),
  });
  const eur = turnover.getByRole("listitem").filter({
    has: page.getByText("EUR", { exact: true }),
  });

  await from.fill("2025-01-01");
  await through.fill("2025-01-31");
  await apply.click();
  await expect(turnover.getByRole("listitem")).toHaveCount(2);
  await expect(amount(usd, "Sales before tax")).toHaveText("$235.00");
  await expect(amount(usd, "Less credit notes")).toHaveText("$10.00");
  await expect(amount(usd, "Reversal adjustment")).toHaveText("$0.00");
  await expect(amount(usd, "Net turnover")).toHaveText("$225.00");
  await expect(amount(eur, "Net turnover")).toHaveText("€25.00");

  await view.selectOption("payment");
  await expect(from).toHaveValue("2025-01-15");
  await expect(through).toHaveValue("2025-01-15");
  await view.selectOption("turnover");
  await expect(from).toHaveValue("2025-01-01");
  await expect(amount(usd, "Net turnover")).toHaveText("$225.00");

  await from.fill("2023-01-01");
  await through.fill("2023-01-31");
  await apply.click();
  await expect(turnover).toHaveCount(0);
  await expect(
    panel.getByText("There are no turnover postings in this date range."),
  ).toBeVisible();

  await through.fill(new Date().toISOString().slice(0, 10));
  await from.fill("2024-12-01");
  await apply.click();
  await expect(amount(usd, "Sales before tax")).toHaveText("$275.00");
  await expect(amount(usd, "Reversal adjustment")).toHaveText("-$40.00");
  await expect(amount(usd, "Net turnover")).toHaveText("$225.00");
  await expect(amount(eur, "Net turnover")).toHaveText("€25.00");
  await turnover.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({
    path: testInfo.outputPath("crm-partner-turnover-1440.png"),
  });

  const headers = { origin: new URL(page.url()).origin };
  const financeToggle = `/api/projects/${projectId}/modules/finance`;
  expect(
    (
      await page.request.put(financeToggle, {
        headers,
        data: { enabled: false },
      })
    ).ok(),
  ).toBeTruthy();
  try {
    await panel
      .getByRole("button", { name: "Refresh finance history" })
      .click();
    await expect(
      panel.getByText("Finance history is unavailable to you in this project."),
    ).toBeVisible();
    await expect(turnover).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(financeToggle, {
          headers,
          data: { enabled: true },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await panel.getByRole("button", { name: "Refresh finance history" }).click();
  await expect(amount(usd, "Net turnover")).toHaveText("$225.00");

  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = page.getByRole("list", { name: "Umsatzübersicht" });
  const germanUsd = localized.getByRole("listitem").filter({
    has: page.getByText("USD", { exact: true }),
  });
  await expect(amount(germanUsd, "Netto-Umsatz")).toHaveText(/225,00/);
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await localized.evaluate((node) =>
      node.scrollIntoView({ block: "center" }),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-partner-turnover-390.png"),
      });
  }
});
