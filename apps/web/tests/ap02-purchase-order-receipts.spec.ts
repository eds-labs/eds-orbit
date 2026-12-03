import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture and Purchase receipts",
);

test("approves a scoped purchase order and receives four plus six pieces in the real UI", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = Date.now();
  const supplierName = `AP02 Receipt Vendor ${suffix}`;
  const articleName = `Synthetic receipt item ${suffix}`;
  const location = "Receipt bay";
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const api = `/api/projects/${projectId}`;
  async function create(path: string, data: object) {
    const response = await page.request.post(api + path, {
      headers: { origin },
      data,
    });
    const raw = await response.text();
    expect(response.status(), raw).toBe(200);
    return JSON.parse(raw);
  }
  async function read(path: string) {
    const response = await page.request.get(api + path);
    const raw = await response.text();
    expect(response.status(), raw).toBe(200);
    return JSON.parse(raw);
  }
  const partner = await create("/crm/partners", {
    name: supplierName,
    kind: "business",
  });
  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  const article = await create("/inventory/articles", {
    sku: `DRAFT-RECEIPT-${suffix}`,
    name: articleName,
    baseUnitCode: "piece",
    location,
    activate: true,
  });
  const sources = `/purchasing/suppliers/${supplier.id}/sources`;
  const source = await create(sources, {
    articleId: article.id,
    supplierSku: "AP02-RECEIPT-01",
  });
  const price = await create(`${sources}/${source.id}/prices`, {
    version: source.version,
    unitCode: "piece",
    currency: "EUR",
    net: "23.450001",
    validFrom: "2026-01-01",
  });
  const draft = await create("/purchasing/order-drafts", {
    requestId: randomUUID(),
    supplierId: supplier.id,
    currency: "EUR",
    priceOn: "2026-12-01",
    language: "en",
    lines: [
      {
        sourceId: source.id,
        expectedSourceVersion: price.sourceVersion,
        expectedPriceId: price.id,
        unitCode: "piece",
        quantity: "10",
      },
    ],
  });

  const modal = page.getByRole("dialog", {
    name: "Purchase prices",
    exact: true,
  });
  async function openDraft() {
    await page.goto(`/p/${projectId}/purchasing`);
    await page.getByRole("button", { name: supplierName, exact: true }).click();
    await page.getByRole("tab", { name: "Sources", exact: true }).click();
    await page.getByRole("button", { name: "Prices", exact: true }).click();
    await modal.getByText("Purchase order drafts", { exact: true }).click();
    await modal
      .getByRole("button", {
        name: `Draft ${draft.id.slice(0, 8)}`,
        exact: true,
      })
      .click();
  }
  await openDraft();
  const recipient = modal.getByRole("textbox", {
    name: "Recipient",
    exact: true,
  });
  await recipient.fill("Synthetic warehouse");
  await modal
    .getByRole("textbox", { name: "Street", exact: true })
    .fill("7 Fixture Road");
  await modal
    .getByRole("textbox", { name: "Postal code", exact: true })
    .fill("10115");
  await modal
    .getByRole("textbox", { name: "City", exact: true })
    .fill("Berlin");
  await modal
    .getByRole("textbox", { name: "Country code", exact: true })
    .fill("DE");
  const approval = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/purchasing/order-drafts/${draft.id}/issue`),
  );
  await modal
    .getByRole("button", { name: "Approve order", exact: true })
    .click();
  const issueResponse = await approval;
  expect(issueResponse.status(), await issueResponse.text()).toBe(200);
  const order = await issueResponse.json();
  const path = `/purchasing/orders/${order.id}`;
  const position = modal.getByRole("combobox", { name: /^Stock position/ });
  const quantity = modal.getByLabel(/^Received quantity/);
  const receive = modal.getByRole("button", {
    name: "Record receipt",
    exact: true,
  });
  const firstPost = `**${api}${path}/receipts`;
  const retry = modal.getByRole("button", {
    name: "Retry receipt",
    exact: true,
  });
  async function postAndLoseResponse(amount: string) {
    const lost: {
      committed?: { payload: { requestId: string }; receipt: unknown };
    } = {};
    await page.route(firstPost, async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(200);
      lost.committed = {
        payload: route.request().postDataJSON() as { requestId: string },
        receipt: await response.json(),
      };
      await route.abort("failed");
    });
    try {
      await position.selectOption({ label: location });
      await quantity.fill(amount);
      await receive.click();
      await expect(retry).toBeVisible();
      expect(lost.committed).toBeDefined();
      return lost.committed!;
    } finally {
      await page.unroute(firstPost);
    }
  }
  const first = await postAndLoseResponse("4");
  expect((await read(`${path}/receipts`)).total).toBe(1);
  const retried = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`${path}/receipts`),
  );
  await retry.click();
  const replay = await retried;
  expect(replay.status(), await replay.text()).toBe(200);
  expect(replay.request().postDataJSON()).toEqual(first.payload);
  expect(await replay.json()).toEqual(first.receipt);
  expect((await read(`${path}/receipts`)).total).toBe(1);
  await expect(
    modal.getByText("Partially received", { exact: true }),
  ).toBeVisible();
  expect((await read(path)).lines[0]).toMatchObject({
    receivedBaseQuantity: 4,
    remainingBaseQuantity: 6,
  });
  const second = await postAndLoseResponse("6");
  expect(
    await page.evaluate(
      (orderPath) =>
        Object.keys(sessionStorage)
          .filter(
            (key) =>
              key.startsWith("orbit.purchase-receipt:") &&
              key.endsWith(orderPath),
          )
          .map((key) => sessionStorage.getItem(key)),
      `${api.slice(4)}${path}`,
    ),
  ).toEqual([second.payload.requestId]);
  await openDraft();
  const resolved = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().endsWith(`${path}/receipts/${second.payload.requestId}`),
  );
  await modal
    .getByRole("button", { name: "Check receipt status", exact: true })
    .click();
  const recovery = await resolved;
  expect(recovery.status(), await recovery.text()).toBe(200);
  expect(await recovery.json()).toEqual(second.receipt);
  await expect(modal.getByText("Completed", { exact: true })).toBeVisible();
  await expect(
    modal.getByText(`${articleName} · 4 piece`, { exact: true }),
  ).toBeVisible();
  await expect(
    modal.getByText(`${articleName} · 6 piece`, { exact: true }),
  ).toBeVisible();
  expect((await read(path)).lines[0]).toMatchObject({
    receivedBaseQuantity: 10,
    remainingBaseQuantity: 0,
  });
  expect(
    (await read(`/inventory/articles/${article.id}`)).positions[0],
  ).toMatchObject({ onHand: 10, reserved: 0 });
  expect((await read(`${path}/receipts`)).total).toBe(2);

  const completed = modal.getByText("Completed", { exact: true });
  const firstReceived = modal.getByText(`${articleName} · 4 piece`, {
    exact: true,
  });
  const secondReceived = modal.getByText(`${articleName} · 6 piece`, {
    exact: true,
  });
  async function capture(name: string) {
    await completed.scrollIntoViewIfNeeded();
    await firstReceived.scrollIntoViewIfNeeded();
    await expect(completed).toBeInViewport();
    await expect(firstReceived).toBeInViewport();
    await expect(secondReceived).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(name) });
  }
  await capture("purchase-receipts-desktop.png");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await capture(`purchase-receipts-${width}.png`);
  }
  await expect(receive).not.toBeVisible();
});
