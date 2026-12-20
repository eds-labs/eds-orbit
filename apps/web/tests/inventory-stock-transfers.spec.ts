import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { ArticleDetail } from "../src/modules/inventory/api";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_05 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.05 Inventory browser fixture",
);

test("dispatches, receives and returns transit stock, then reviews direct transfer and correction", async ({ page }) => {
  test.setTimeout(100_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const stockApi = `/api/projects/${projectId}/inventory`;
  const headers = { origin: new URL(page.url()).origin };
  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }

  const warehouseId = randomUUID();
  await book(`${stockApi}/warehouses`, {
    id: warehouseId,
    code: `MOVE-${Date.now()}`,
    name: "Synthetic warehouse transfer",
  });
  const origin = randomUUID();
  const destination = randomUUID();
  for (const [id, code] of [[origin, "RACK-SOURCE"], [destination, "RACK-TARGET"]]) {
    await book(`${stockApi}/warehouses/${warehouseId}/locations`, {
      id, code, name: code, zone: "storage",
    });
  }
  const article = await book<{ id: string }>(`${stockApi}/articles`, {
    sku: `TRANSFER-${Date.now()}`,
    name: "Synthetic transfer article",
    baseUnitCode: "piece",
    activate: true,
  });
  const articleApi = `${stockApi}/articles/${article.id}`;
  for (const locationId of [origin, destination])
    await book(`${articleApi}/positions`, { locationId });

  async function details(): Promise<ArticleDetail> {
    const result = await page.request.get(articleApi);
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const source = (await details()).positions.find(({ locationId }) => locationId === origin)!;
  const target = (await details()).positions.find(({ locationId }) => locationId === destination)!;
  const path = `${stockApi}/stock-items/${source.id}/manual-movements`;
  const receipt = { kind: "receipt", expectedQuantity: 8, actualQuantity: 8, reason: "Synthetic fixture receipt" };
  const { previewToken } = await book<{ previewToken: string }>(`${path}/preview`, receipt);
  await book(path, { ...receipt, previewToken, externalKey: randomUUID() });

  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", { name: /^(Article sections|Layout sections)$/ });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();
  await page.getByRole("button", { name: "Transfers and corrections" }).click();
  const modal = page.getByRole("dialog", { name: "Transfers and corrections" });

  async function reviewAndConfirm(reason: string) {
    await modal.getByLabel("Reason", { exact: true }).fill(reason);
    await modal.getByRole("button", { name: "Review booking" }).click();
    await expect(modal.getByRole("heading", { name: "Review booking" })).toBeVisible();
    await modal.getByRole("button", { name: "Confirm booking" }).click();
  }
  async function fillTransfer(quantity: number, mode: "direct" | "transit" = "transit") {
    await modal.getByLabel("Transfer type").selectOption(mode);
    await modal.getByLabel("Source position").selectOption(source.id);
    await modal.getByLabel("Destination position").selectOption(target.id);
    await modal.getByRole("spinbutton", { name: "Quantity (piece)", exact: true }).fill(String(quantity));
  }
  async function balances(expected: [number, number, number, number]) {
    const current = await details();
    expect([
      current.positions.find(({ id }) => id === source.id)?.onHand,
      current.positions.find(({ id }) => id === target.id)?.onHand,
      current.inTransit,
      current.projectPhysicalOnHand,
    ]).toEqual(expected);
  }

  await fillTransfer(3);
  await expect(page.locator("button").filter({ hasText: /^Transfers and corrections$/ })).toHaveCount(1);
  await reviewAndConfirm("Move three through transit");
  const transfer = modal.getByRole("article").filter({ hasText: "Move three through transit" });
  await expect(transfer.getByText(/^Draft · 3 piece ·/)).toBeVisible();
  await balances([8, 0, 0, 8]);
  await transfer.getByRole("button", { name: "Dispatch" }).click();
  await reviewAndConfirm("Sent from source");
  await expect(transfer.getByText(/^Dispatched · 3 piece ·/)).toBeVisible();
  await balances([5, 0, 3, 8]);
  await transfer.getByRole("button", { name: "Receive", exact: true }).click();
  await modal.getByRole("spinbutton", { name: "Quantity (piece)", exact: true }).fill("2");
  await reviewAndConfirm("Confirmed two units at destination");
  await expect(transfer.getByText(/^Partially received · 3 piece ·/)).toBeVisible();
  await balances([5, 2, 1, 8]);
  await transfer.getByRole("button", { name: "Return to source" }).click();
  await modal.getByRole("spinbutton", { name: "Quantity (piece)", exact: true }).fill("1");
  await reviewAndConfirm("Returned the outstanding unit");
  await expect(transfer.getByText("Returned · 3 piece", { exact: false })).toBeVisible();
  await balances([6, 2, 0, 8]);

  await fillTransfer(1);
  await reviewAndConfirm("Draft for cancellation");
  const canceled = modal.getByRole("article").filter({ hasText: "Draft for cancellation" });
  await canceled.getByRole("button", { name: "Cancel draft" }).click();
  await reviewAndConfirm("Canceled before dispatch");
  await expect(canceled.getByText(/^Canceled · 1 piece ·/)).toBeVisible();
  await balances([6, 2, 0, 8]);

  await fillTransfer(2, "direct");
  await reviewAndConfirm("Move two directly");
  await expect(modal.getByRole("article").filter({ hasText: "Move two directly" })).toBeVisible();
  await balances([4, 4, 0, 8]);

  await modal.getByLabel("Operation").selectOption("correction");
  await modal.getByRole("combobox", { name: "Stock position", exact: true }).selectOption(target.id);
  await modal.getByRole("spinbutton", { name: "Stock change (piece)" }).fill("-1");
  await reviewAndConfirm("Correct the physical count");
  await expect(modal.getByText("Correction recorded.")).toBeVisible();
  await balances([4, 3, 0, 7]);

  const correction = modal.getByRole("combobox", { name: "Reverse an earlier correction" });
  await expect(correction.getByRole("option", { name: /Correct the physical count/ })).toHaveCount(1);
  await correction.selectOption({ label: await correction.getByRole("option", { name: /Correct the physical count/ }).innerText() });
  await reviewAndConfirm("Reverse the original correction");
  await expect(modal.getByText("Correction recorded.")).toBeVisible();
  await balances([4, 4, 0, 8]);
  expect(await modal.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
});
