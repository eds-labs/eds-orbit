import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_07 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.07 Inventory browser fixture",
);

test("plans a blind inventory count, recounts after conflicting stock changes and approves once", async ({ page }) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const base = `/api/projects/${projectId}/inventory`;
  const headers = { origin: new URL(page.url()).origin };
  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  const warehouse = randomUUID();
  const bin = randomUUID();
  await book(`${base}/warehouses`, { id: warehouse, code: "COUNT", name: "Synthetic count warehouse" });
  await book(`${base}/warehouses/${warehouse}/locations`, {
    id: bin, code: "COUNT-BIN", name: "Count bin", zone: "storage",
  });
  const article = await book<{ id: string }>(`${base}/articles`, {
    sku: "AP04-07-FIXTURE", name: "Synthetic counted article", baseUnitCode: "piece", activate: true,
  });
  const articleApi = `${base}/articles/${article.id}`;
  const { positions } = await book<{ positions: { id: string }[] }>(`${articleApi}/positions`, { locationId: bin });
  const itemId = positions[0]!.id;
  const stockPath = `${base}/items/${itemId}/movements`;
  await book(stockPath, {
    externalKey: randomUUID(), kind: "receipt", delta: 8, reason: "Synthetic initial count stock",
  });

  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", { name: /^(Article sections|Layout sections)$/ });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();
  await page.getByRole("button", { name: "Stock counts", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Stock counts" });
  await dialog.getByRole("combobox", { name: "Count warehouse" }).selectOption(warehouse);
  await expect(dialog.getByText("Unvalued. The valuation method is awaiting approval.")).toBeVisible();
  await dialog.getByRole("button", { name: "Plan stock count" }).click();
  await dialog.getByLabel("Count date").fill("2026-01-01");
  await dialog.getByRole("checkbox", { name: "Blind count" }).check();
  await dialog.getByRole("checkbox", { name: /COUNT-BIN/ }).check();
  await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Annual fixture inventory");
  await dialog.getByRole("button", { name: "Save count plan" }).click();

  async function runAction(action: string, reason: string, count?: number, inspection = 0) {
    await dialog.getByRole("button", { name: action, exact: true }).click();
    if (count !== undefined) {
      await dialog.getByRole("spinbutton", { name: "Counted stock", exact: true }).fill(String(count));
      await dialog.getByRole("spinbutton", { name: "Counted inspection stock", exact: true }).fill(String(inspection));
    }
    await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill(reason);
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  }

  await runAction("Start count", "Freeze inventory snapshot");
  await expect(dialog.getByText(/^Expected 8/)).toHaveCount(0);
  await runAction("Record count", "Physical count one unit short", 7);
  await expect(dialog.getByText("Expected 8 · Inspection 0")).toBeVisible();
  await expect(dialog.getByText("Observed 7 · Inspection 0")).toBeVisible();

  await book(stockPath, {
    externalKey: randomUUID(), kind: "receipt", delta: 1, reason: "Synthetic concurrent receipt",
  });
  await book(stockPath, {
    externalKey: randomUUID(), kind: "withdrawal", delta: -1, reason: "Synthetic concurrent withdrawal",
  });
  await runAction("Approve stock count", "Attempt stale approval");
  await expect(dialog.getByRole("alert")).toContainText("request a recount");
  await runAction("Request recount", "A stock movement superseded the snapshot");
  await runAction("Record count", "Recount confirms seven units", 7);

  await dialog.getByRole("button", { name: "Approve stock count", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Approved recount evidence");
  const [approval] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/approve"),
    ),
    dialog.getByRole("button", { name: "Confirm", exact: true }).click(),
  ]);
  expect(approval.ok(), await approval.text()).toBe(true);
  await expect(dialog.getByRole("heading", { name: /^Closed/ })).toBeVisible();
  await expect(dialog.getByText(/^Correction movement /)).toBeVisible();
  await expect(dialog.getByText("Approved recount evidence")).toBeVisible();
  const original = await approval.json();
  const replay = await book(new URL(approval.url()).pathname, approval.request().postDataJSON());
  expect(replay).toEqual(original);

  const details = await page.request.get(articleApi);
  expect(details.ok(), await details.text()).toBe(true);
  expect(await details.json()).toMatchObject({ positions: [{ id: itemId, onHand: 7 }] });
  await expect(dialog.getByRole("button", { name: "Approve stock count", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back to stock count history" }).click();
  await dialog.getByRole("button", { name: "Plan stock count" }).click();
  await dialog.getByRole("combobox", { name: "Count type" }).selectOption("cycle");
  await dialog.getByLabel("Count date").fill("2026-01-02");
  await dialog.getByRole("spinbutton", { name: "Frequency in days" }).fill("14");
  await dialog.getByRole("checkbox", { name: /COUNT-BIN/ }).check();
  await dialog.getByRole("combobox", { name: "Assigned to" }).selectOption({ label: "Synthetic inventory counter" });
  await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Scheduled recurring fixture count");
  await dialog.getByRole("button", { name: "Save count plan" }).click();
  await expect(dialog.getByText(/Frequency 14 days · Assigned to Synthetic inventory counter/)).toBeVisible();
  await dialog.getByRole("button", { name: "Reassign count", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Assigned to" }).selectOption({ label: "Synthetic sidebar owner" });
  await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Owner takes over the cycle count");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog.getByText(/Frequency 14 days · Assigned to Synthetic sidebar owner/)).toBeVisible();
  await expect(dialog.getByText("Owner takes over the cycle count")).toBeVisible();
  await runAction("Start count", "Cycle count begins");
  await runAction("Record count", "Inspection has one unidentified unit", 7, 1);
  await runAction("Approve stock count", "Reject unsupported inspection adjustment");
  await expect(dialog.getByRole("alert")).toContainText("existing return disposition");
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});
