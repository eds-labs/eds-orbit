import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and Finance fixtures",
);

test("assigns and reopens separate debtor and creditor numbers on one partner", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const sequence = Date.now();
  const name = `AP02 Finance Number Partner ${sequence}`;
  const creditorCode = `000-CR-${sequence}`;
  const origin = new URL(page.url()).origin;
  const root = `/api/projects/${projectId}`;
  const created = await page.request.post(root + "/crm/partners", {
    headers: { origin },
    data: { name, kind: "business" },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = await created.json();

  await page.goto(`/p/${projectId}/crm/partners`);
  const search = page.getByRole("searchbox", { name: "Search partners" });
  await search.fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await openPartnerSection(page, "Finance history");
  const finance = page.getByRole("region", { name: "Finance history" });
  const toggle = finance.getByText("Debtor and creditor", { exact: true });
  await toggle.click();
  const debtor = finance.getByRole("region", {
    name: "Debtor number",
    exact: true,
  });
  const creditor = finance.getByRole("region", {
    name: "Creditor number",
    exact: true,
  });
  await debtor
    .getByRole("button", { name: "Assign number", exact: true })
    .click();
  const debtorNumber = debtor.getByText(/^D-\d{6,}$/);
  await expect(debtorNumber).toBeVisible();
  await creditor
    .getByLabel("Creditor number", { exact: true })
    .fill(creditorCode);
  await creditor
    .getByRole("button", { name: "Assign number", exact: true })
    .click();
  await expect(creditor.getByText(creditorCode, { exact: true })).toBeVisible();
  const numberPath = `${root}/finance/partners/${id}/accounting-numbers`;
  const result = await page.request.get(numberPath);
  expect(result.ok()).toBeTruthy();
  expect(await result.json()).toEqual({
    debtor: await debtorNumber.innerText(),
    creditor: creditorCode,
  });

  await page.getByRole("button", { name: "Full record", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeFocused();
  if (!(await creditor.isVisible())) await toggle.click();
  await expect(creditor.getByText(creditorCode, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Kreditorennummer", exact: true })
      .getByText(creditorCode),
  ).toBeVisible();
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("ap02-accounting-numbers-390.png"),
      });
  }
});
