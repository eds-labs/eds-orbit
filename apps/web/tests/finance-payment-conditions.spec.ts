import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PAYMENT_CONDITIONS !== "1" || !existsSync(SEED),
  "requires an isolated Finance-enabled project and synthetic owner",
);

test("manages versioned project payment definitions on desktop and mobile", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const code = `AP02-${randomUUID().slice(0, 8).toUpperCase()}`;
  const initialName = `Synthetic payment terms with an early-payment discount ${code}`;
  const revisedName = `Synthetic revised net payment terms ${code}`;
  await signIn(page);
  await page.goto(`/manage/p/${projectId}/modules/finance/payment-conditions`);
  const panel = page.getByRole("region", { name: "Payment methods and terms" });
  await expect(panel).toBeVisible();
  await panel.getByLabel("Definition type").selectOption("method");
  await panel.getByRole("button", { name: "New definition" }).click();
  await panel.getByLabel("Code", { exact: true }).fill(`${code}-METHOD`);
  const methodName = `Synthetic bank transfer method ${code}`;
  await panel.getByLabel("Name", { exact: true }).fill(methodName);
  await panel.getByRole("button", { name: "Save definition" }).click();
  await expect(panel.getByText(methodName, { exact: true })).toBeVisible();
  await panel.getByLabel("Definition type").selectOption("term");
  await panel.getByRole("button", { name: "New definition" }).click();
  await panel.getByLabel("Code", { exact: true }).fill(code);
  await panel.getByLabel("Name", { exact: true }).fill(initialName);
  await panel.getByLabel("Net payment days", { exact: true }).fill("30");
  await panel
    .getByRole("checkbox", { name: "Early-payment discount", exact: true })
    .check();
  await panel.getByLabel("Discount deadline in days").fill("10");
  await panel.getByLabel("Discount (%)", { exact: true }).fill("2.5");
  await panel.getByRole("button", { name: "Save definition" }).click();
  await expect(panel.getByText(initialName, { exact: true })).toBeVisible();
  await expect(panel.getByText("Definition saved.")).toBeVisible();
  await panel.getByRole("button", { name: `Edit ${initialName}` }).click();
  await expect(panel.getByLabel("Name", { exact: true })).toBeFocused();
  await panel.getByLabel("Name", { exact: true }).fill(revisedName);
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Keep editing" })
    .click();
  await expect(panel.getByLabel("Name", { exact: true })).toHaveValue(
    revisedName,
  );
  for (const width of [2560, 1280, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const save = panel.getByRole("button", { name: "Save definition" });
    await expect(save).toBeVisible();
    await save.scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if ([1280, 390].includes(width))
      await page.screenshot({
        path: testInfo.outputPath(`payment-conditions-${width}.png`),
      });
  }
  await panel.getByRole("button", { name: "Save definition" }).click();
  await expect(panel.getByText(revisedName, { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: `Archive ${revisedName}` }).click();
  await panel.getByRole("button", { name: "Confirm archive" }).click();
  await expect(panel.getByText("Definition archived.")).toBeVisible();
  await expect(panel.getByText(revisedName, { exact: true })).toHaveCount(0);
  await panel.getByLabel("Show archived").check();
  await expect(panel.getByText(revisedName, { exact: true })).toBeVisible();
});

test("validates and reopens a versioned installment plan", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const code = `PLAN-${randomUUID().slice(0, 8).toUpperCase()}`;
  const name = `Synthetic installment term ${code}`;
  await signIn(page);
  await page.goto(`/manage/p/${projectId}/modules/finance/payment-conditions`);
  const panel = page.getByRole("region", { name: "Payment methods and terms" });
  await panel.getByLabel("Definition type").selectOption("term");
  await panel.getByRole("button", { name: "New definition" }).click();
  await panel.getByLabel("Code", { exact: true }).fill(code);
  await panel.getByLabel("Name", { exact: true }).fill(name);
  await panel
    .getByRole("checkbox", { name: "Installment plan", exact: true })
    .check();
  await panel.getByLabel("2. Share (%)", { exact: true }).fill("40");
  await panel.getByRole("button", { name: "Save definition" }).click();
  await expect(
    panel.getByText("Enter increasing due days and shares that total 100%."),
  ).toBeVisible();
  await panel.getByLabel("2. Share (%)", { exact: true }).fill("50");
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/finance/payment-conditions"),
  );
  await panel.getByRole("button", { name: "Save definition" }).click();
  const response = await save;
  expect(response.ok(), await response.text()).toBeTruthy();
  expect(await response.json()).toMatchObject({
    dueDays: 30,
    discount: null,
    installments: [
      { days: 0, basisPoints: 5000 },
      { days: 30, basisPoints: 5000 },
    ],
  });
  const row = panel.getByRole("listitem").filter({ hasText: name });
  await row.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  await expect(panel.getByLabel("2. Days", { exact: true })).toHaveValue("30");
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390) {
      await page.screenshot({
        path: testInfo.outputPath("ap02-installment-plan-390.png"),
      });
    }
  }
});
