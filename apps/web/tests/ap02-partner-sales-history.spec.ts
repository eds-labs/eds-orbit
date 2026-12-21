import { openPdfPreview } from "./ap08-pdf-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { legacyCrmHistory, openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner Sales history fixtures",
);

test("opens exact authorized Sales documents from both CRM partner entry points", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const crm = `/p/${projectId}/crm`;
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(testInfo.project.use.baseURL!).origin };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(crm);
  await expect(
    page.getByRole("heading", { name: "Contacts & documents", exact: true }),
  ).toBeVisible();
  const history = legacyCrmHistory(
    page,
    "AP02 Synthetic Customer",
    "Sales history",
  );
  await history.getByText("Sales history", { exact: true }).click();
  await expect(
    history.getByText("AP02-SALES-ORDER-01", { exact: true }),
  ).toBeVisible();
  const orderLink = history.getByRole("link", {
    name: "Open order AP02-SALES-ORDER-01",
  });
  await expect(orderLink).toBeVisible();
  const orderHref = await orderLink.getAttribute("href");
  const type = history.getByRole("combobox", { name: "Document type" });
  await type.selectOption("offer");
  const next = history.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeEnabled();
  await expect(history.locator("li")).toHaveCount(10);
  await next.click();
  await expect(history.locator("li")).toHaveCount(2);
  await expect(
    history.getByRole("link", { name: /^Open offer AP02-OFFER-/ }),
  ).toHaveCount(2);
  await history.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(history.locator("li")).toHaveCount(10);
  await type.selectOption("delivery");
  await expect(
    history.getByText("AP02-DELIVERY-01", { exact: true }),
  ).toBeVisible();
  const deliveryLink = history.getByRole("link", {
    name: "Open delivery note AP02-DELIVERY-01",
  });
  await expect(deliveryLink).toBeVisible();
  const deliveryHref = await deliveryLink.getAttribute("href");
  await type.selectOption("invoice");
  const pdf = history.getByRole("link", {
    name: "Invoice PDF AP02-INVOICE-01",
  });
  await expect(pdf).toBeVisible();
  const pdfHref = (await pdf.getAttribute("href"))!;
  const response = await page.request.get(pdfHref);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  const invoiceLink = history.getByRole("link", {
    name: "Open invoice AP02-INVOICE-01",
  });
  await expect(invoiceLink).toBeVisible();
  const invoiceHref = (await invoiceLink.getAttribute("href"))!;
  expect(invoiceHref).toMatch(/\/sales\/record\?kind=invoice&id=/);
  await invoiceLink.click();
  const invoice = page.getByRole("heading", {
    name: "AP02-INVOICE-01",
    exact: true,
  });
  await expect(invoice).toBeVisible();
  await expect(invoice).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Sales overview" }),
  ).toBeVisible();
  const preview = await openPdfPreview(page, page.getByTestId("sales-invoice-detail"));
  expect(await preview.body()).toEqual(await response.body());
  await page.screenshot({
    path: testInfo.outputPath("crm-sales-invoice-native-1440.png"),
  });

  const previous = page.getByRole("link", {
    name: "Delivery note AP02-DELIVERY-01",
  });
  await expect(previous).toHaveAttribute("href", deliveryHref!);
  await previous.click();
  await expect(
    page.getByRole("heading", { name: "AP02-DELIVERY-01", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Delivered on", { exact: true })).toBeVisible();
  const order = page.getByRole("link", { name: "Order AP02-SALES-ORDER-01" });
  await expect(order).toHaveAttribute("href", orderHref!);
  await order.click();
  await expect(
    page.getByRole("heading", { name: "AP02-SALES-ORDER-01", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Offer AP02-OFFER-01" }).click();
  await expect(
    page.getByRole("heading", { name: "AP02-OFFER-01", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Revision", { exact: true })).toBeVisible();

  const missing = new URL(invoiceHref, "http://local.invalid");
  missing.searchParams.set("id", randomUUID());
  await page.goto(missing.pathname + missing.search);
  await expect(
    page.getByText("This sales document is unavailable to you.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View PDF", exact: true }),
  ).toHaveCount(0);

  const full = `/p/${projectId}/crm/partners?partner=${partnerId}`;
  await page.goto(full);
  await expect(
    page.getByRole("heading", { name: "AP02 Synthetic Customer", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  await openPartnerSection(page, "Sales history");
  const panel = page.getByRole("region", {
    name: "Sales history",
    exact: true,
  });
  await expect(
    panel.getByRole("link", { name: "Open order AP02-SALES-ORDER-01" }),
  ).toHaveAttribute("href", orderHref!);

  const toggle = `${api}/modules/sales`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await page.reload();
    if (new URL(page.url()).searchParams.has("partner")) {
      await page
        .getByRole("button", { name: "Back to list", exact: true })
        .click();
    }
    await page.getByRole("tab", { name: "More", exact: true }).click();
    const availableSections = page.getByRole("combobox", {
      name: "More partner sections",
      exact: true,
    });
    await expect(availableSections).toBeVisible();
    await expect(
      availableSections.locator('option[value="sales"]'),
    ).toHaveCount(0);
    await page.goto(crm);
    await history.getByText("Sales history", { exact: true }).click();
    await expect(
      history.getByText("Sales history is unavailable to you in this project."),
    ).toBeVisible();
    await expect(history.getByRole("link")).toHaveCount(0);
    await page.goto(invoiceHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(invoice).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "View PDF", exact: true }),
    ).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(deliveryHref!);
  await expect(
    page.getByRole("heading", { name: "AP02-DELIVERY-01", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Lieferschein", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("link", { name: "Auftrag AP02-SALES-ORDER-01" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 390) {
      await page.screenshot({
        path: testInfo.outputPath("crm-sales-delivery-native-390.png"),
      });
    }
  }
});
