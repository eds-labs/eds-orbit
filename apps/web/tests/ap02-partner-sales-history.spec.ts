import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner Sales history fixtures",
);

test("shows native partner history and invoice access in the CRM workspace", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.goto(`/p/${projectId}/crm`);
  await expect(
    page.getByRole("heading", { name: "Customer records", exact: true }),
  ).toBeVisible();
  const history = page
    .locator("details")
    .filter({ has: page.getByText("Sales history", { exact: true }) });
  await history.getByText("Sales history", { exact: true }).click();
  await expect(
    history.getByText("AP02-SALES-ORDER-01", { exact: true }),
  ).toBeVisible();
  const type = history.getByRole("combobox", { name: "Document type" });
  await type.selectOption("offer");
  const next = history.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeEnabled();
  await expect(history.locator("li")).toHaveCount(10);
  await next.click();
  await expect(history.locator("li")).toHaveCount(2);
  await history.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(history.locator("li")).toHaveCount(10);
  await type.selectOption("delivery");
  await expect(
    history.getByText("AP02-DELIVERY-01", { exact: true }),
  ).toBeVisible();
  await type.selectOption("invoice");
  const pdf = history.getByRole("link", {
    name: "Invoice PDF AP02-INVOICE-01",
  });
  await expect(pdf).toBeVisible();
  const response = await page.request.get((await pdf.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  await history.screenshot({
    path: testInfo.outputPath("crm-history-desktop.png"),
  });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(pdf).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await history.screenshot({
      path: testInfo.outputPath(`crm-history-${width}.png`),
    });
  }
});
