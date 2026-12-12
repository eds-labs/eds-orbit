import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page } from "./fixtures";
import { SEED } from "./settings-center-helpers";

export function fixture() {
  const {
    positionProjectId: id,
    positions: { customerId, issuerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; issuerId: string };
  };
  return {
    api: `/api/projects/${id}/finance/sales`,
    sales: `/p/${id}/sales`,
    customerId,
    issuerId,
  };
}

export async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

export function mutate(
  page: Page,
  path: string,
  data: object,
  method: "POST" | "PUT" = "POST",
) {
  return page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
}

export async function createDelivery(page: Page, quantity = 6) {
  const { deliveries, ...source } = await createDeliveries(page, [quantity]);
  return { ...source, delivery: deliveries[0]! };
}

export async function createDeliveries(
  page: Page,
  quantities: readonly number[],
  options: { currency?: "EUR" | "USD"; unitNet?: string } = {},
) {
  const quantity = quantities.reduce((total, batch) => total + batch, 0);
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const article = "Invoice draft position " + randomUUID().slice(0, 8);
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${projectApi}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 Invoice Store",
    }),
  );
  await body(
    await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: quantity,
      reason: "Synthetic sale stock",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: options.currency ?? "EUR",
      address: {
        street: "18 Draft Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: article,
          itemId,
          unit: "piece",
          quantity,
          unitNet: options.unitNet ?? "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const orderPath = `${api}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${orderPath}/release-preview`),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, `${orderPath}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  const lineId = order.lines[0].id;
  const lines = [{ lineId, quantity }];
  await body(
    await mutate(page, `${orderPath}/reserve`, {
      externalKey: randomUUID(),
      lines,
    }),
  );
  const deliveries = [];
  for (const [index, batch] of quantities.entries()) {
    deliveries.push(
      await body<{ id: string; externalKey: string }>(
        await mutate(page, `${orderPath}/deliver`, {
          externalKey: randomUUID(),
          deliveredOn:
            index === 0 && quantities.length > 1 ? "2026-12-10" : "2026-12-11",
          lines: [{ lineId, quantity: batch }],
        }),
      ),
    );
  }
  return { deliveries, article, itemId, lineId, order };
}

export function responseFor(page: Page, path: string, method: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}
