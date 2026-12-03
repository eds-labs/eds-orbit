import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and CRM observation fixtures",
);

test("shows native supplier orders, price points and due-order calculation under Purchasing access", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const path = `/p/${projectId}/crm/partners?partner=${partnerId}`;
  const base = `/api/projects/${projectId}`;
  const headers = { origin: new URL(testInfo.project.use.baseURL!).origin };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const showPurchasing = () =>
    page
      .getByRole("button", { name: "Purchasing history", exact: true })
      .click();
  await showPurchasing();
  const order = page
    .getByRole("list", { name: "Purchase orders", exact: true })
    .getByRole("link");
  await expect(order).toHaveCount(1);
  const nativeHref = (await order.getAttribute("href"))!;
  expect(nativeHref).toMatch(/\/purchasing\/orders\?order=/);
  await order.click();
  await expect(
    page.getByRole("heading", { name: /^Order \d+$/ }),
  ).toBeVisible();
  await expect(
    page.getByText("Synthetic warehouse", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("crm-purchasing-order-native-1440.png"),
  });

  await page.goto(path);
  await showPurchasing();
  const type = page.getByRole("combobox", { name: "Purchasing view" });
  await type.selectOption("prices");
  await expect(
    page.getByText("12.123456 USD / piece", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("11.250000 EUR / piece", { exact: true }),
  ).toBeVisible();
  const currencyRow = page
    .getByRole("list", { name: "Price history", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "12.123456 USD / piece" });
  const priceLink = currencyRow.getByRole("link", {
    name: "Open price revision",
  });
  const priceHref = (await priceLink.getAttribute("href"))!;
  expect(priceHref).toMatch(/\/purchasing\?supplier=.*&source=.*&price=/);
  await priceLink.click();
  await expect(
    page.getByRole("heading", { name: "Price revision", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("AP02-NATIVE-PRICE", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("12.123456 USD / piece", { exact: true }),
  ).toBeVisible();

  await page.goto(path);
  await showPurchasing();
  await type.selectOption("reliability");
  const reliability = page.getByRole("region", {
    name: "Delivery reliability",
  });
  await expect(reliability.getByText("0%", { exact: true })).toBeVisible();
  await expect(
    reliability.getByText("Overdue, no receipt", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("From (UTC)", { exact: true }).fill("2026-03-08");
  await page.getByRole("button", { name: "Apply period" }).click();
  await expect(
    page.getByText("No eligible orders in this period."),
  ).toBeVisible();
  await expect(page.getByText("0%", { exact: true })).toHaveCount(0);

  await type.selectOption("prices");
  await page.getByLabel("From (UTC)", { exact: true }).fill("");
  await page.getByRole("button", { name: "Apply period" }).click();
  await expect(
    page.getByText("12.123456 USD / piece", { exact: true }),
  ).toBeVisible();

  const modules = `${base}/modules/purchasing`;
  expect(
    (
      await page.request.put(modules, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(
      page.getByText("12.123456 USD / piece", { exact: true }),
    ).toHaveCount(0);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(
      page.getByText("Purchasing data is unavailable for this partner."),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Purchase orders", exact: true }),
    ).toHaveCount(0);
    const orderId = new URL(nativeHref, headers.origin).searchParams.get(
      "order",
    );
    expect(
      (
        await page.request.get(`${base}/purchasing/orders/${orderId}`, {
          headers,
        })
      ).status(),
    ).toBe(404);
    const priceParams = new URL(priceHref, headers.origin).searchParams;
    expect(
      (
        await page.request.get(
          `${base}/purchasing/suppliers/${priceParams.get("supplier")}/sources/${priceParams.get("source")}/prices/${priceParams.get("price")}`,
          { headers },
        )
      ).status(),
    ).toBe(404);
    await page.goto(nativeHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
  } finally {
    expect(
      (
        await page.request.put(modules, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(path);
  await showPurchasing();
  await type.selectOption("prices");
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const sections = page.getByRole("combobox", { name: "Partnerabschnitte" });
  await expect(sections).toHaveValue("purchasing");
  await sections.selectOption("identity");
  await expect(
    page.getByRole("heading", { name: "Allgemein", exact: true }),
  ).toBeVisible();
  await sections.selectOption("purchasing");
  await page
    .getByRole("combobox", { name: "Einkaufsansicht" })
    .selectOption("prices");

  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByText("12,123456 USD / piece", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-purchasing-prices-390.png"),
      });
  }
});
