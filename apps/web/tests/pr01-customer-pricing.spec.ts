import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesPriceListInput } from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR01_PRICING !== "1" || !existsSync(SEED),
  "requires the isolated PR01 Sales owner fixture",
);

test("keeps customer group, price list override, and discount group independent", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const base = `/api/projects/${projectId}/sales`;
  const pricing = base + "/pricing";
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const groupName = "Händler " + suffix;
  const customerName = "PR01 Customer " + suffix;
  const discountGroup = "Premium " + suffix;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);

  const { id: groupId } = await body<{ id: string }>(
    await mutate(page, base + "/customer-groups", {
      code: "DEALER-" + suffix,
      name: groupName,
    }),
  );
  const { id: customerId } = await body<{ id: string }>(
    await mutate(page, base + "/customers", {
      partnerName: customerName,
      groupId,
    }),
  );
  const validity = {
    validFrom: "2020-01-01",
    validUntil: null,
    archived: false,
  };
  function makeList(code: string, name: string): SalesPriceListInput {
    return {
      ...validity,
      listId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      code: code + "-" + suffix,
      name,
      currency: "EUR",
      standard: false,
    };
  }
  const groupList = makeList("RETAIL", "Retail group list");
  const customerList = makeList("PARTNER", "Partner customer list");
  await body(await mutate(page, pricing + "/lists/publish", groupList));
  await body(await mutate(page, pricing + "/lists/publish", customerList));
  await body(
    await mutate(page, pricing + "/conditions/publish", {
      ...validity,
      ruleId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      scope: "group",
      currency: "EUR",
      articleId: null,
      unitCode: null,
      customerId: null,
      groupId,
      listId: groupList.listId,
      priority: 0,
      value: { kind: "assignment", exclusive: false },
    }),
  );
  const discountGroupId = randomUUID();
  await body(
    await mutate(page, pricing + "/drafts", {
      draftId: discountGroupId,
      requestId: randomUUID(),
      expectedVersion: null,
      archived: false,
      reason: "Synthetic customer browser fixture",
      value: {
        kind: "customerDiscountGroup",
        code: "PREMIUM-" + suffix,
        name: discountGroup,
      },
    }),
  );

  const url = `/p/${projectId}/sales/customers?customer=${customerId}`;
  const baseline = process.env.PR01_BASELINE_WEB_URL;
  if (baseline) {
    await page.goto(new URL(url, baseline).href);
    await expect(
      page.getByRole("heading", { name: customerName, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Customer pricing and discount group",
        exact: true,
      }),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("customer-pricing-before-1440-en-light.png"),
      animations: "disabled",
    });
  }
  await page.goto(url);
  const panel = page.getByRole("button", {
    name: "Customer pricing and discount group",
    exact: true,
  });
  await panel.focus();
  await panel.press("Enter");
  await expect(panel).toHaveAttribute("aria-expanded", "true");
  const details = page.locator("section").filter({ has: panel }).last();
  await expect(details.getByText(groupName, { exact: true })).toBeVisible();
  await expect(
    details.getByText(groupList.name, { exact: false }),
  ).toBeVisible();
  await expect(
    details.getByText("No customer price list assigned."),
  ).toBeVisible();

  await details
    .getByRole("button", { name: "Assign customer price list" })
    .click();
  const editor = page.getByRole("dialog", { name: "Assign price list" });
  await editor
    .getByRole("searchbox", { name: "Find price list" })
    .fill(customerList.code);
  await editor
    .getByRole("combobox", { name: "Price list", exact: true })
    .selectOption(customerList.listId);
  await editor.getByRole("button", { name: "Review change" }).click();
  await editor.getByRole("button", { name: "Publish revision" }).click();
  await expect(editor).toBeHidden();
  await expect(
    details.getByText(customerList.name, { exact: false }),
  ).toBeVisible();

  await details.getByRole("button", { name: "Assign discount group" }).click();
  const membershipEditor = page.getByRole("dialog", {
    name: "Create customer discount assignment",
  });
  await membershipEditor
    .getByLabel("Search customer discount group")
    .fill("PREMIUM-" + suffix);
  await membershipEditor
    .getByRole("combobox", { name: "Customer discount group", exact: true })
    .selectOption(discountGroupId);
  await membershipEditor
    .getByRole("textbox", { name: "Reason for change" })
    .fill("Synthetic independent membership");
  await membershipEditor.getByRole("button", { name: "Save draft" }).click();
  await expect(membershipEditor).toBeHidden();
  await expect(
    details.getByText(discountGroup, { exact: false }).first(),
  ).toBeVisible();
  await expect(
    details.getByText(groupList.name, { exact: false }),
  ).toBeVisible();
  await expect(
    details.getByText(customerList.name, { exact: false }),
  ).toBeVisible();
  await panel.evaluate((target) => {
    target.scrollIntoView({ block: "center" });
    window.scrollBy(0, target.getBoundingClientRect().top - 78);
  });
  await page.screenshot({
    path: testInfo.outputPath("customer-pricing-1440-en-light.png"),
    animations: "disabled",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(url);
  const germanLocale = page.getByRole("button", { name: "DE", exact: true });
  await germanLocale.click();
  await expect(germanLocale).toHaveAttribute("aria-pressed", "true");
  const mobilePanel = page.getByRole("button", {
    name: "Kundenpreise und Rabattgruppe",
    exact: true,
  });
  await mobilePanel.click();
  await expect(
    page.getByRole("heading", { name: "Eigene Preislisten" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Standardpreislisten der Kundengruppe" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  const mobileDetails = page
    .locator("section")
    .filter({ has: mobilePanel })
    .last();
  await expect(
    mobileDetails.getByText(customerList.name, { exact: false }),
  ).toBeVisible();
  await expect(
    mobileDetails.getByText(groupList.name, { exact: false }),
  ).toBeVisible();
  await expect(
    mobileDetails.getByText(discountGroup, { exact: false }),
  ).toBeVisible();
  await mobilePanel.evaluate((target) => {
    target.scrollIntoView({ block: "center" });
    window.scrollBy(0, target.getBoundingClientRect().top - 78);
  });
  await page.screenshot({
    path: testInfo.outputPath("customer-pricing-390-de-dark.png"),
    animations: "disabled",
  });
  await page
    .getByRole("heading", { name: "Kundenrabattgruppe", exact: true })
    .evaluate((target) => {
      target.scrollIntoView({ block: "center" });
      window.scrollBy(0, target.getBoundingClientRect().top - 78);
    });
  await page.screenshot({
    path: testInfo.outputPath("customer-discount-group-390-de-dark.png"),
    animations: "disabled",
  });
});
