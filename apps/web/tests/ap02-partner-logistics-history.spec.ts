import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner Logistics fixtures",
);

test("opens authorized shipment and return history and stops reads after Logistics is disabled", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const partnerName = "AP02 Synthetic Customer";
  const outbound = "AP02-LH-OUTBOUND-01";
  const returnCase = "AP02-LH-RETURN-01";
  const activeErpLink = page
    .getByRole("navigation", { name: "ERP navigation", exact: true })
    .locator('a[aria-current="page"]');
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await signIn(page);
  await page.goto(`/p/${projectId}/crm/partners`);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: partnerName, exact: true }).click();
  await openPartnerSection(page, "Logistics history");

  const history = page.getByRole("region", { name: "Logistics history" });
  const shipments = history.getByRole("list", { name: "Shipments" });
  const shipped = shipments.getByRole("listitem").filter({ hasText: outbound });
  await expect(shipped.getByText("Delivered", { exact: true })).toBeVisible();
  await expect(shipments.getByRole("listitem")).toHaveCount(10);
  await expect(shipments.getByText("AP02-LH-INBOUND-01")).toHaveCount(0);
  const next = history.getByRole("button", { name: "Next page", exact: true });
  await next.focus();
  await next.press("Enter");
  await expect(shipments.getByRole("listitem")).toHaveCount(1);
  await expect(
    shipments.getByText("AP02-LH-OUTBOUND-11", { exact: true }),
  ).toBeVisible();
  await expect(shipments.getByText("AP02-LH-INBOUND-01")).toHaveCount(0);
  await history
    .getByRole("button", { name: "Previous page", exact: true })
    .click();

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  await expect(shipped).toBeVisible();
  await history.getByRole("combobox", { name: "View" }).selectOption("return");
  const returns = history.getByRole("list", { name: "Returns" });
  await expect(returns.getByRole("listitem")).toHaveCount(1);
  await expect(
    returns.getByText("Return received", { exact: true }),
  ).toBeVisible();
  const returnLink = returns.getByRole("link", {
    name: `Open return ${returnCase}`,
  });
  const returnHref = (await returnLink.getAttribute("href"))!;
  expect(returnHref).toContain("/logistics/record?");
  expect(new URL(returnHref, page.url()).searchParams.get("kind")).toBe(
    "return",
  );
  await returnLink.click();
  await expect(
    page.getByRole("heading", { name: "Return details", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: returnCase, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Tracking history", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
  await expect(page.getByText(/PRIVATE-SYNTHETIC/)).toHaveCount(0);
  await page.goto(returnHref);
  await expect(
    page.getByRole("heading", { name: returnCase, exact: true }),
  ).toBeVisible();
  await expect(activeErpLink).toHaveAccessibleName("Customer returns");
  await expect(breadcrumb).toContainText("Returns / Customer returns");
  await page.screenshot({
    path: testInfo.outputPath("crm-logistics-return-desktop.png"),
  });

  const originShipment = page.getByRole("link", {
    name: outbound,
    exact: true,
  });
  await originShipment.click();
  await expect(
    page.getByRole("heading", { name: "Shipment details", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: outbound, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/PRIVATE-SYNTHETIC|AP02-LH-INBOUND-01/),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: outbound, exact: true }),
  ).toBeVisible();
  await expect(activeErpLink).toHaveAccessibleName("Shipments");
  await expect(breadcrumb).toContainText("Shipping / Shipments");

  const crm = `/p/${projectId}/crm`;
  await page.goto(crm);
  const customerCard = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: partnerName,
      level: 2,
      exact: true,
    }),
  });
  const account = customerCard.locator("details").filter({
    has: page.getByText("Logistics history", { exact: true }),
  });
  const summary = account.getByText("Logistics history", { exact: true });
  await summary.click();
  await expect(account.getByText(outbound, { exact: true })).toBeVisible();
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/projects/${projectId}`;
  const toggle = `${api}/modules/logistics`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await account
      .getByRole("button", { name: "Refresh Logistics history" })
      .click();
    await expect(
      account.getByText(
        "Logistics history is unavailable to you in this project.",
      ),
    ).toBeVisible();
    await expect(account.getByText(outbound)).toHaveCount(0);
    await expect(account.getByRole("link")).toHaveCount(0);

    const finance = customerCard.locator("details").filter({
      has: page.getByText("Finance history", { exact: true }),
    });
    await finance.getByText("Finance history", { exact: true }).click();
    await expect(
      finance.getByText("AP02-FH-USD", { exact: true }),
    ).toBeVisible();

    await page.goto(returnHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(returnCase)).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(crm);
  await summary.click();
  await account.getByRole("combobox", { name: "View" }).selectOption("return");
  await expect(account.getByText(returnCase, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = customerCard.locator("details").filter({
    has: page.getByText("Logistikhistorie", { exact: true }),
  });
  const localizedReturn = localized.getByRole("link", {
    name: `Retoure öffnen ${returnCase}`,
  });
  await expect(localized.getByRole("list", { name: "Retouren" })).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await localizedReturn.evaluate((node) =>
      node.scrollIntoView({ block: "center" }),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-logistics-history-390.png"),
      });
  }
});
