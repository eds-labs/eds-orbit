import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  CreatePlanningProposal,
  PlanningProposal,
  PlanningView,
} from "../../../packages/schemas/src/inventory-planning";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_03 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.03 Inventory browser fixture",
);

test("plans at the reorder threshold and keeps the proposal tied to its warehouse", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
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
  const otherWarehouse = randomUUID();
  const bin = randomUUID();
  await book(`${base}/warehouses`, {
    id: warehouse,
    code: "PLAN-MAIN",
    name: "Synthetic planning warehouse",
  });
  await book(`${base}/warehouses`, {
    id: otherWarehouse,
    code: "PLAN-OTHER",
    name: "Synthetic spare warehouse",
  });
  await book(`${base}/warehouses/${warehouse}/locations`, {
    id: bin,
    code: "PLAN-BIN",
    name: "Planning bin",
    zone: "storage",
  });
  const article = await book<{ id: string }>(`${base}/articles`, {
    sku: "AP04-03-FIXTURE",
    name: "Synthetic replenishment article",
    baseUnitCode: "piece",
    activate: true,
  });
  const articleApi = `${base}/articles/${article.id}`;
  const { positions } = await book<{ positions: { id: string }[] }>(
    `${articleApi}/positions`,
    { locationId: bin },
  );
  await book(`${base}/items/${positions[0]!.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 8,
    reason: "Synthetic planning balance",
  });

  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", {
    name: /^(Article sections|Layout sections)$/,
  });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();
  const title = "Replenishment and stock coverage";
  await page.getByRole("button", { name: title }).click();
  const dialog = page.getByRole("dialog", { name: title });
  const warehouseSelect = dialog.getByRole("combobox", {
    name: "Planning warehouse",
  });
  await warehouseSelect.selectOption(warehouse);
  const policyPath = `${articleApi}/warehouses/${warehouse}/planning`;
  async function view(): Promise<PlanningView> {
    const response = await page.request.get(policyPath);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  for (const [label, value] of [
    ["Minimum stock (piece)", "4"],
    ["Reorder point (piece)", "8"],
    ["Target maximum (piece)", "19"],
    ["Safety stock (piece)", "2"],
    ["Minimum order quantity (piece)", "5"],
    ["Order multiple (piece)", "4"],
    ["Sales window in days", "30"],
  ]) {
    await dialog
      .getByRole("spinbutton", { name: label, exact: true })
      .fill(value!);
  }
  await dialog.getByRole("button", { name: "Save policy" }).click();
  await expect(
    dialog.getByText("Replenishment policy saved.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("Unknown – no sales")).toBeVisible();
  await expect(
    dialog.getByText("At or below reorder point · 12 piece"),
  ).toBeVisible();
  await expect(
    dialog.getByText("The suggested order would exceed the target maximum."),
  ).toBeVisible();
  const firstPreview = await view();
  await dialog.getByRole("button", { name: "Save proposal" }).click();
  await expect(dialog.getByText("Open proposal · 12 piece")).toBeVisible();
  const saved = await view();
  const repeated: CreatePlanningProposal = {
    requestId: randomUUID(),
    previewToken: firstPreview.previewToken!,
  };
  expect(
    await book<PlanningProposal>(`${policyPath}/proposals`, repeated),
  ).toMatchObject({
    id: saved.proposal?.id,
  });
  expect(saved).toMatchObject({
    free: 8,
    projected: 8,
    threshold: "at_or_below_reorder",
    coverageState: "no_sales",
    proposal: { quantity: 12, status: "open" },
  });
  await warehouseSelect.selectOption(otherWarehouse);
  await expect(dialog.getByText(/No replenishment policy set/)).toBeVisible();
  await expect(dialog.getByText(/Open proposal/)).toHaveCount(0);
  await warehouseSelect.selectOption(warehouse);
  await expect(dialog.getByText("Open proposal · 12 piece")).toBeVisible();
  expect((await view()).proposal?.id).toBe(saved.proposal?.id);
  await dialog.getByRole("button", { name: "Dismiss proposal" }).click();
  await expect(
    dialog.getByText("Proposal dismissed.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText(/Open proposal/)).toHaveCount(0);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);

  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const partner = await book<{ id: string }>(`${api}/crm/partners`, {
    name: "Synthetic replenishment supplier",
    kind: "business",
  });
  const supplier = await book<{ id: string }>(`${purchasing}/suppliers`, {
    partnerId: partner.id,
  });
  const sources = `${purchasing}/suppliers/${supplier.id}/sources`;
  const source = await book<{ id: string; version: number }>(sources, {
    articleId: article.id,
    supplierSku: "PLAN-PRICE-FIXTURE",
  });
  const price = await book<{ id: string }>(`${sources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "12.5",
    validFrom: "2020-01-01",
  });

  await dialog.getByRole("button", { name: "Save proposal" }).click();
  await expect(dialog.getByText("Open proposal · 12 piece")).toBeVisible();
  expect((await view()).proposal?.id).not.toBe(saved.proposal?.id);
  await dialog
    .getByRole("button", { name: "Review purchasing sources" })
    .click();
  await dialog
    .getByRole("combobox", { name: "Purchasing source", exact: true })
    .selectOption(price.id);
  const adoptionRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/adopt"),
  );
  await dialog
    .getByRole("button", { name: "Create purchase order draft" })
    .click();
  await expect(
    dialog.getByText("Purchase order draft created.", { exact: true }),
  ).toBeVisible();
  const accepted = await view();
  expect(accepted.proposal).toMatchObject({
    status: "accepted",
    purchasingDraftId: expect.any(String),
  });
  const draftId = accepted.proposal!.purchasingDraftId!;
  const adoption = await adoptionRequest;
  const adoptionUrl = new URL(adoption.url()).pathname;
  const adoptionPayload = adoption.postDataJSON();
  expect(await book<{ draftId: string }>(adoptionUrl, adoptionPayload)).toEqual(
    { draftId },
  );
  const changedRequest = await page.request.post(adoptionUrl, {
    headers,
    data: { ...adoptionPayload, requestId: randomUUID() },
  });
  expect(changedRequest.status(), await changedRequest.text()).toBe(409);
  const issued = await page.request.get(
    `${purchasing}/orders?draftId=${encodeURIComponent(draftId)}`,
  );
  expect(issued.ok(), await issued.text()).toBe(true);
  expect(await issued.json()).toMatchObject({ items: [] });
  await dialog.getByRole("link", { name: "Open purchase order draft" }).click();
  await expect(
    page.getByRole("heading", { name: "Purchase order draft", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Destination warehouse.*Synthetic planning warehouse/),
  ).toBeVisible();
});
