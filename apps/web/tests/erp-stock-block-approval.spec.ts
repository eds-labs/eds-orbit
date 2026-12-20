import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_12 !== "1" || !existsSync(SEED),
  "requires the local AP04.12 browser fixture",
);

test("shows the exact stock block and asks for a fresh proposal on stale approval", async ({ page }) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  await signIn(page);
  const api = `**/api/projects/${projectId}/action-requests`;
  const decisions = `/p/${projectId}/decisions`;
  const approval = {
    id: randomUUID(),
    version: 3,
    actionType: "inventory.mcp.inventory_propose_stock_block",
    packageHash: "fixture-bound-preview",
    costCeilingMicros: 0,
    expiresAt: "2099-01-01T10:00:00.000Z",
    requestedBy: { kind: "mcp", userId: randomUUID(), clientId: "https://client.test/metadata.json" },
    presentation: { module: "inventory", effect: "internal", internal: true, mandatable: false },
    summary: {
      operation: {
        itemId: randomUUID(),
        articleId: randomUUID(),
        stockLocationId: randomUUID(),
        baseUnit: "piece",
        quantity: 2,
        freeBefore: 8,
        freeAfter: 6,
        expiresAt: "2099-01-01T12:00:00.000Z",
      },
    },
  };
  await page.route(api, (route) => route.fulfill({ json: { items: [approval] } }));
  await page.route(`${api}/${approval.id}/decide`, async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      version: approval.version,
      packageHash: approval.packageHash,
      decision: "approve",
    });
    await route.fulfill({ status: 409, json: { error: { code: "STOCK_HOLD_PREVIEW_CHANGED" } } });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(decisions);
  const desktop = page.getByRole("region", { name: "Open decisions", exact: true });
  await expect(desktop.getByText("Temporarily block stock", { exact: true })).toBeVisible();
  await expect(desktop.getByText("Quantity to block", { exact: true })).toBeVisible();
  await expect(desktop.getByText("Available after", { exact: true })).toBeVisible();

  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const mobile = page.getByRole("region", { name: "Offene Freigaben", exact: true });
  await expect(mobile.getByText("Bestand vorübergehend sperren", { exact: true })).toBeVisible();
  await expect(mobile.getByText("Sperrmenge", { exact: true })).toBeVisible();
  await expect(mobile.getByText("Nachher frei", { exact: true })).toBeVisible();
  await mobile.getByRole("button", { name: "Freigeben", exact: true }).press("Enter");
  await expect(mobile.getByRole("alert")).toContainText("Die Bestandsvorschau ist veraltet.");
  await expect(mobile.getByText("Bestand vorübergehend sperren", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
