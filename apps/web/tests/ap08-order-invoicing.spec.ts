import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import {
  body,
  createDeliveries,
  fixture,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(!process.env.E2E_AP08_MODE || !existsSync(SEED), "needs the isolated AP08 fixture");

test("selects order sources, resumes the saved draft and opens the archived invoice", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { api, sales, issuerId } = fixture();
  const { deliveries, itemId, order } = await createDeliveries(page, [2, 3]);
  const orderHref = `${sales}/record?kind=order&id=${order.id}`;
  const stockApi = api.replace(/\/finance\/sales$/u, "/inventory/items");
  const stock = async () => {
    const { items } = await body<{ items: { id: string; onHand: number; reserved: number }[] }>(
      await page.request.get(stockApi),
    );
    return items.find(({ id }) => id === itemId);
  };
  const afterDeliveries = await stock();
  expect(afterDeliveries).toMatchObject({ onHand: 0, reserved: 0 });

  await page.goto(orderHref);
  const record = page.getByTestId("sales-order-detail");
  await expect(record).toBeVisible();
  if (process.env.E2E_AP08_UX23_PHASE === "before") {
    await expect(record.getByRole("button", { name: "Create invoice draft", exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("order-invoicing-before.png") });
    return;
  }
  async function openBilling(workspace = record) {
    const create = workspace.getByRole("button", { name: "Create invoice draft", exact: true });
    if (!(await create.isVisible()))
      await workspace.getByRole("button", { name: "Follow-up documents", exact: true }).click();
    await create.click();
    return page.getByRole("dialog", { name: "Invoice sources", exact: true });
  }
  const sources = await openBilling();
  for (const delivery of deliveries) {
    await sources.getByRole("checkbox", {
      name: `Select delivery ${delivery.externalKey}`,
      exact: true,
    }).check();
  }
  await sources.getByRole("button", { name: "Review invoice groups", exact: true }).click();
  const groups = page.getByRole("dialog", { name: "Invoice groups", exact: true });
  await expect(groups.getByText(deliveries[0]!.externalKey, { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("order-invoicing-after.png") });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    if (width === 390)
      await groups.screenshot({ path: testInfo.outputPath("order-invoicing-mobile.png") });
  }
  await groups.getByRole("link", { name: "Create draft for group 1", exact: true }).click();
  const editor = page.getByTestId("sales-invoice-draft");
  const saved = responseFor(page, api + "/invoice-drafts", "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesInvoiceDraft>(await saved);
  expect(draft.lines).toEqual(expect.arrayContaining(deliveries.map(({ id }, index) =>
    expect.objectContaining({ deliveryId: id, quantity: [2, 3][index] }),
  )));
  expect(await stock()).toEqual(afterDeliveries);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${sales}/orders`);
  const query = page.getByRole("searchbox", { name: "Search orders" });
  await query.fill(order.externalKey);
  await query.press("Enter");
  await page.getByTestId("sales-orders-table").getByRole("button", {
    name: order.externalKey,
    exact: true,
  }).click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(quick).toBeVisible();
  const again = await openBilling(quick);
  await again.getByRole("link", { name: /^Open invoice draft/ }).click();
  await expect(page).toHaveURL(new RegExp(`id=${draft.id}`));
  await editor.getByRole("button", { name: "Issue invoice", exact: true }).click();
  const approval = page.getByRole("dialog", { name: "Issue invoice", exact: true });
  await approval.getByRole("combobox", { name: /issuer/i }).selectOption(issuerId);
  await approval.getByLabel("Issue date", { exact: true }).fill("2026-12-12");
  await approval.getByLabel(/^Due date/).fill("2027-01-11");
  await approval.getByRole("button", { name: "Preview issuance", exact: true }).click();
  const issued = responseFor(page, `${api}/invoice-drafts/${draft.id}/issue`, "POST");
  await approval.getByRole("button", { name: "Confirm issue", exact: true }).click();
  const posted = await body<SalesInvoiceIssueReceipt>(await issued);
  await expect(page).toHaveURL(new RegExp(`id=${posted.id}`));
  expect(await stock()).toEqual(afterDeliveries);
  const pdf = await page.request.get(`${api}/invoices/${posted.id}/pdf`);
  expect(pdf.ok()).toBe(true);
  expect(createHash("sha256").update(await pdf.body()).digest("hex")).toBe(posted.sha256);
  await page.getByRole("link", { name: "Back to order", exact: true }).click();
  await expect(record).toBeVisible();
  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  await expect(query).toHaveValue(order.externalKey);
  await expect(quick).toBeVisible();
});
