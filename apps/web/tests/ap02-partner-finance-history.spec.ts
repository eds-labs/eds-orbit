import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and Finance partner fixtures",
);

test("shows partner documents, corrected balances and authorized Finance links", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const partnerName = "AP02 Synthetic Customer";
  await signIn(page);
  const partnerUrl = `/p/${projectId}/crm/partners`;
  await page.goto(partnerUrl);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: partnerName, exact: true }).click();
  await page.getByRole("tab", { name: "Finance history", exact: true }).click();
  const panel = page.getByRole("region", {
    name: "Finance history",
    exact: true,
  });
  const openItems = panel.getByRole("list", { name: "Open items" });
  const usd = openItems
    .getByRole("listitem")
    .filter({ hasText: "AP02-FH-USD" });
  const eur = openItems
    .getByRole("listitem")
    .filter({ hasText: "AP02-FH-EUR" });
  await expect(usd.getByText("$55.00", { exact: true })).toBeVisible();
  await expect(eur.getByText("€25.00", { exact: true }).first()).toBeVisible();
  await expect(openItems.getByRole("listitem")).toHaveCount(10);
  const next = panel.getByRole("button", { name: "Next page", exact: true });
  await next.focus();
  await next.press("Enter");
  await expect(openItems.getByRole("listitem")).toHaveCount(1);
  await expect(usd).toHaveCount(0);
  await panel
    .getByRole("button", { name: "Previous page", exact: true })
    .click();
  await expect(usd).toBeVisible();

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  await expect(usd).toBeVisible();
  const type = panel.getByRole("combobox", { name: "View", exact: true });
  await type.selectOption("document");
  const docs = panel.getByRole("list", { name: "Finance documents" });
  const credit = docs
    .getByRole("listitem")
    .filter({ hasText: "AP02-FH-CREDIT" });
  await expect(credit.getByText(/Credit note/)).toBeVisible();
  await expect(
    credit.getByRole("link", { name: "Open credited invoice" }),
  ).toHaveAttribute("href", /\/finance\/invoices\?invoice=/);

  await type.selectOption("payment");
  const payments = panel.getByRole("list", { name: "Payment allocations" });
  await expect(payments.getByRole("listitem")).toHaveCount(2);
  await expect(payments.getByText("$35.00", { exact: true })).toBeVisible();
  await expect(payments.getByText("Voided", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("PRIVATE-SYNTHETIC-PAYMENT-REFERENCE"),
  ).toHaveCount(0);
  await panel.getByLabel("From", { exact: true }).fill("2025-01-15");
  await panel.getByLabel("Through", { exact: true }).fill("2025-01-15");
  await panel.getByRole("button", { name: "Apply date range" }).click();
  await expect(payments.getByRole("listitem")).toHaveCount(1);
  const source = payments.getByRole("link", {
    name: "Open finance document AP02-FH-USD",
  });
  await source.click();
  await expect(page).toHaveURL(/\/finance\/invoices\?invoice=/);
  await expect(
    page.getByRole("heading", { name: "AP02-FH-USD" }),
  ).toBeVisible();

  await page.goto(`/p/${projectId}/crm`);
  const summary = page.getByText("Finance history", { exact: true });
  await summary.click();
  const account = page.locator("details").filter({ has: summary });
  await expect(account.getByText("AP02-FH-USD", { exact: true })).toBeVisible();
  await account.getByLabel("From", { exact: true }).fill("2024-01-01");
  await account.getByLabel("Through", { exact: true }).fill("2024-01-31");
  await account.getByRole("button", { name: "Apply date range" }).click();
  await expect(
    account.getByText("There are no open items in this date range."),
  ).toBeVisible();

  await account.getByLabel("From", { exact: true }).clear();
  await account.getByLabel("Through", { exact: true }).clear();
  await account.getByRole("button", { name: "Apply date range" }).click();
  await expect(account.getByText("AP02-FH-USD", { exact: true })).toBeVisible();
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
    await account
      .getByRole("button", { name: "Refresh finance history" })
      .click();
    await expect(
      account.getByText(
        "Finance history is unavailable to you in this project.",
      ),
    ).toBeVisible();
    await expect(account.getByText("AP02-FH-USD")).toHaveCount(0);
    await expect(account.getByRole("link")).toHaveCount(0);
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
  await account
    .getByRole("button", { name: "Refresh finance history" })
    .click();
  await expect(account.getByText("AP02-FH-USD", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = page
    .locator("details")
    .filter({ has: page.getByText("Finanzhistorie", { exact: true }) });
  await expect(
    localized.getByRole("list", { name: "Offene Posten" }),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await localized
      .getByText("AP02-FH-USD", { exact: true })
      .evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if ([1440, 390].includes(width))
      await page.screenshot({
        path: testInfo.outputPath(`crm-finance-history-${width}.png`),
      });
  }
});
