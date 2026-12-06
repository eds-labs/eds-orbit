import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner contract fixtures",
);

async function showContract(
  container: Locator,
  title: string,
  previous = "Previous page",
  next = "Next page",
) {
  const rows = container.getByRole("listitem");
  const row = rows.filter({ hasText: title });
  await expect(rows.first()).toBeVisible();
  if (!(await row.isVisible())) {
    const nextPage = container.getByRole("button", { name: next, exact: true });
    const target = (await nextPage.isEnabled())
      ? nextPage
      : container.getByRole("button", { name: previous, exact: true });
    await target.click();
  }
  await expect(row).toBeVisible();
  return row;
}

test("pages reader-authorized contracts and opens the protected native record", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const partnerName = "AP02 Synthetic Customer";
  const supplier = "AP02-CH-SUPPLIER-01";
  const customer = "AP02-CH-CUSTOMER-01";
  const historyTitle = "Contract history";
  const crm = `/p/${projectId}/crm`;
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${crm}/partners`);
  await page
    .getByRole("searchbox", { name: "Search partners" })
    .fill(partnerName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: partnerName, exact: true }).click();
  await openPartnerSection(page, historyTitle);

  const history = page.getByRole("region", { name: historyTitle, exact: true });
  const list = history.getByRole("list", { name: historyTitle });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const firstTitles = await list.locator("li strong").allTextContents();

  const next = history.getByRole("button", { name: "Next page", exact: true });
  await next.focus();
  await next.press("Enter");
  await expect(history.getByText("Page 2", { exact: true })).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  const titles = [
    ...firstTitles,
    ...(await list.locator("li strong").allTextContents()),
  ];
  expect(titles).toHaveLength(new Set(titles).size);
  expect(titles).toContain(supplier);
  expect(titles).toContain(customer);
  expect(titles).not.toContain("PRIVATE-AP02-CH");

  const customerRow = await showContract(history, customer);
  await expect(
    customerRow.getByText("Customer contract", { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeFocused();
  const supplierRow = await showContract(history, supplier);
  await expect(
    supplierRow.getByText("Supplier contract", { exact: true }),
  ).toBeVisible();
  await expect(
    supplierRow.getByText("Current revision", { exact: true }),
  ).toBeVisible();
  await expect(supplierRow.getByText(/Synthetic.*wording/)).toHaveCount(0);
  const link = supplierRow.getByRole("link", {
    name: `Open contract ${supplier}`,
  });
  const nativeHref = (await link.getAttribute("href"))!;
  expect(nativeHref).toMatch(/\/contracts\/record\?contractId=/);
  await link.click();
  await expect(
    page.getByRole("heading", { name: "Contract details", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: supplier, exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "Contract revisions", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Revision \d+$/ }).first(),
  ).toBeVisible();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByText("Superseded", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Synthetic original contract wording.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Synthetic current contract wording.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("PRIVATE-AP02-CH")).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("crm-contract-history-native-1440.png"),
  });

  await page.goto(`${nativeHref.split("?")[0]}?contractId=${randomUUID()}`);
  await expect(
    page.getByText("This contract is unavailable to you.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(supplier, { exact: true })).toHaveCount(0);

  await page.goto(crm);
  const partner = page.locator("section.panel").filter({
    has: page.getByRole("heading", { name: partnerName, exact: true }),
  });
  const account = partner.locator("details").filter({
    has: page.getByText(historyTitle, { exact: true }),
  });
  const summary = account.locator("summary");
  await summary.click();
  await showContract(account, supplier);
  const headers = { origin: new URL(page.url()).origin };
  const toggle = `/api/projects/${projectId}/modules/contracts`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await account
      .getByRole("button", { name: "Refresh contract history" })
      .click();
    await expect(
      account.getByText(
        "Contract history is unavailable to you in this project.",
      ),
    ).toBeVisible();
    await expect(account.getByText(supplier)).toHaveCount(0);
    await expect(account.getByRole("link")).toHaveCount(0);

    const finance = partner.locator("details").filter({
      has: page.getByText("Finance history", { exact: true }),
    });
    await finance.locator("summary").click();
    await expect(
      finance.getByText("AP02-FH-USD", { exact: true }),
    ).toBeVisible();

    await page.goto(nativeHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(supplier, { exact: true })).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(crm);
  await summary.click();
  await showContract(account, supplier);
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = partner.locator("details").filter({
    has: page.getByText("Vertragshistorie", { exact: true }),
  });
  await showContract(localized, supplier, "Vorherige Seite", "Nächste Seite");
  const localizedLink = localized.getByRole("link", {
    name: `Vertrag öffnen ${supplier}`,
  });
  await expect(
    localized.getByText("Lieferantenvertrag", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await localizedLink.evaluate((node) =>
      node.scrollIntoView({ block: "center" }),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-contract-history-390.png"),
      });
  }
});

test("links the supplier to an approved agreement and shows its saved validity", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const supplierPath = `/api/projects/${projectId}/purchasing/suppliers`;
  const result = await page.request.get(
    `${supplierPath}?q=Synthetic%20Customer`,
  );
  expect(result.ok(), await result.text()).toBeTruthy();
  const { items } = (await result.json()) as {
    items: { id: string; partnerId: string }[];
  };
  const supplier = items.find((item) => item.partnerId === partnerId);
  expect(supplier).toBeDefined();
  const agreementPath = `${supplierPath}/${supplier!.id}/agreement`;
  const title = "AP02-CH-SUPPLIER-01";

  async function openTerms() {
    await page.goto(`/p/${projectId}/purchasing?supplier=${supplier!.id}`);
    await page
      .getByRole("navigation", { name: "Detail sections" })
      .getByRole("button", { name: "Order conditions", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Terms agreement" }),
    ).toBeVisible();
  }
  const previous = await page.request.get(agreementPath);
  expect(previous.ok()).toBeTruthy();
  const previousLink = (await previous.json()) as {
    linked: boolean;
    version: number;
  };
  if (previousLink.linked) {
    const cleared = await page.request.put(agreementPath, {
      headers: { origin: new URL(page.url()).origin },
      data: { version: previousLink.version, revisionId: null },
    });
    expect(cleared.ok(), await cleared.text()).toBeTruthy();
  }
  await openTerms();
  const picker = page.getByLabel("Select an approved agreement");
  const option = picker.getByRole("option", { name: new RegExp(title) });
  await expect(option).toHaveCount(1);
  const revision = (await option.getAttribute("value"))!;
  await picker.selectOption(revision);
  await page.getByLabel("Valid through").fill("2035-12-31");
  await expect(
    page.getByRole("button", { name: "Link agreement", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Valid from").fill("2035-01-01");
  await page
    .getByRole("button", { name: "Link agreement", exact: true })
    .click();
  const current = page.getByText(new RegExp(`^${title} · Revision \\d+ · `));
  await expect(current).toBeVisible();
  const stored = await page.request.get(agreementPath);
  expect(stored.ok()).toBeTruthy();
  expect(await stored.json()).toMatchObject({
    linked: true,
    current: {
      revisionId: revision,
      title,
      active: true,
      validFrom: "2035-01-01",
      validUntil: "2035-12-31",
      applicability: "scheduled",
    },
  });
  await openTerms();
  await expect(current).toBeVisible();
  await expect(page.getByText("Starts later", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Valid from")).toHaveValue("2035-01-01");
  await page.getByLabel("Valid through").fill("2036-12-31");
  await page
    .getByRole("button", { name: "Save validity", exact: true })
    .click();
  await expect(page.getByText("2036-12-31", { exact: true })).toBeVisible();

  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await current.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: testInfo.outputPath(`ap02-supplier-agreement-${width}.png`),
      });
  }
  await page.getByRole("button", { name: "Remove agreement link" }).click();
  await expect(
    page.getByText("No agreement linked.", { exact: true }),
  ).toBeVisible();
});
