import { existsSync, readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and synthetic Inventory project",
);

test("tracks lots and expiry and withdraws from the eligible lot on mobile", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const sku = `TRACE-${Date.now()}`;
  const create = await page.request.post(`${api}/articles`, {
    headers,
    data: {
      sku,
      name: "Synthetic traced article",
      unit: "piece",
      location: "Synthetic trace bin",
      activate: true,
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const { id, positions } = (await create.json()) as {
    id: string;
    positions: { id: string }[];
  };
  const positionId = positions[0]!.id;
  await page.goto(`${path}/articles/${id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", {
    name: /^(Article sections|Layout sections)$/,
  });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();
  await page
    .getByText("Lots, serial numbers and expiry", { exact: true })
    .press("Enter");
  await page
    .getByRole("combobox", { name: "Tracking mode", exact: true })
    .selectOption("lot");
  await page
    .getByRole("combobox", { name: "Allocation order", exact: true })
    .selectOption("fefo");
  await page.getByLabel("Require expiry date on receipt").check();
  await page
    .getByRole("button", { name: "Save tracking policy", exact: true })
    .click();

  const movement = page.getByRole("form", {
    name: "Record traceable stock movement",
  });
  await expect(movement).toBeVisible();
  for (const [lot, date] of [
    ["LOT-EXPIRED", "2000-12-01"],
    ["LOT-LATE", "2099-12-01"],
    ["LOT-EARLY", "2098-12-01"],
  ]) {
    await movement
      .getByRole("combobox", { name: "Stock position", exact: true })
      .selectOption(positionId);
    await movement.getByLabel("Quantity", { exact: true }).fill("2");
    await movement.getByLabel("Lot", { exact: true }).fill(lot!);
    await movement.getByLabel("Expiry date", { exact: true }).fill(date!);
    await movement
      .getByLabel("Reason", { exact: true })
      .fill("Synthetic receipt");
    const persisted = page.waitForResponse(
      (response) =>
        response.url().endsWith("/tracked-movements") &&
        response.request().method() === "POST",
    );
    await movement
      .getByRole("button", { name: "Record movement", exact: true })
      .click();
    const response = await persisted;
    expect(response.ok(), await response.text()).toBe(true);
    await expect(
      page
        .getByRole("region", { name: "Lot and serial stock" })
        .getByText(lot!, { exact: true }),
    ).toBeVisible();
  }

  await movement
    .getByRole("combobox", { name: "Stock position", exact: true })
    .selectOption(positionId);
  await movement
    .getByRole("combobox", { name: "Movement type", exact: true })
    .selectOption("withdrawal");
  await movement.getByLabel("Quantity", { exact: true }).fill("1");
  await movement
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic withdrawal");
  await movement
    .getByRole("button", { name: "Record movement", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Tracking history" })
      .getByText("Withdrawal", { exact: true }),
  ).toBeVisible();

  const tracked = await page.request.get(`${api}/articles/${id}/tracking`);
  expect(tracked.ok(), await tracked.text()).toBe(true);
  const { items } = (await tracked.json()) as {
    items: { lotCode: string; onHand: number; expired: boolean }[];
  };
  expect(items.find(({ lotCode }) => lotCode === "LOT-EARLY")?.onHand).toBe(1);
  expect(items.find(({ lotCode }) => lotCode === "LOT-LATE")?.onHand).toBe(2);
  expect(items.find(({ lotCode }) => lotCode === "LOT-EXPIRED")).toMatchObject({
    onHand: 2,
    expired: true,
  });
});
