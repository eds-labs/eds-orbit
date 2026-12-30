import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import { Connector, type Channel } from "../../connector-simulator/src/connector";
import { Store } from "../../connector-simulator/src/state";
import type { Json, Role } from "../../connector-simulator/src/protocol";
import type { commerceOrderReceipt, CommerceOrderImport } from "../../../packages/schemas/src/commerce-orders";
import { expect, type APIResponse, type Page } from "./fixtures";
import { SEED } from "./settings-center-helpers";

type Origin = {
  installation: { id: string; revision: number };
  capabilities: string[];
  channels: Pick<Channel, "channelId" | "externalChannelId" | "type">[];
};

export type ImportReceipt = z.infer<typeof commerceOrderReceipt>;
export const address = { street: "Synthetic Lane", houseNumber: "14", postalCode: "10115", city: "Berlin", countryCode: "DE" };

export function loadFixture() {
  return JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    siblingProjectId: string;
    commerceOrigin: Origin;
    email: string;
    password: string;
    positions: { issuerId: string; customerId: string };
    editor: { id: string; email: string; password: string };
  };
}

export async function result<T>(response: Pick<APIResponse, "status" | "ok" | "url" | "json">, expected?: number): Promise<T> {
  const hint = new URL(response.url()).pathname;
  if (expected !== undefined) expect(response.status(), hint).toBe(expected);
  else expect(response.ok(), hint + " HTTP " + response.status()).toBe(true);
  return response.json();
}

export async function commerceFixture(page: Page) {
  const fixture = loadFixture();
  const origin = new URL(page.url()).origin;
  const projectId = fixture.positionProjectId;
  const api = "/api/projects/" + projectId;
  const sales = api + "/finance/sales";
  const shipping = api + "/finance/shipping";
  const root = "/p/" + projectId;
  const member = (path: string, method: "POST" | "PUT" | "GET" | "PATCH" = "GET", data?: object) =>
    page.request.fetch(path, { method, headers: { origin }, data });
  const create = async <T>(path: string, data: object) => result<T>(await member(path, "POST", data));
  const tag = randomUUID().slice(0, 8);
  const payment = await create<{ id: string }>(api + "/finance/payment-conditions", {
    kind: "method", code: "INV-" + tag, name: "Synthetic invoice " + tag, validFrom: null, validUntil: null,
  });
  const carrier = await create<{ id: string }>(shipping + "/master/carriers", {
    code: "CARRIER-" + tag, name: "WF.09.1 synthetic carrier", logoFileId: null, trackingUrlTemplate: null,
  });
  const account = await create<{ id: string }>(shipping + "/master/accounts", {
    code: "ACCOUNT-" + tag, name: "WF.09.1 synthetic account", carrierId: carrier.id,
    customerNumber: null, contractReference: null, connectionId: null, environment: "manual",
    productCodes: ["STANDARD"], capabilities: { tracking: true, pdfLabel: true, insurance: false },
  });
  const sender = await create<{ id: string }>(shipping + "/master/senders", {
    code: "SENDER-" + tag, name: "Synthetic sender",
    address: { name: "Synthetic sender", street: address.street, city: address.city, postalCode: address.postalCode, country: "DE" },
  });
  const method = await create<{ id: string }>(shipping + "/master/methods", {
    code: "METHOD-" + tag, name: "Synthetic manual " + tag, type: "standard",
    accountId: account.id, senderProfileId: sender.id, productCode: "STANDARD",
    baseAmount: null, baseCurrency: null, taxClassId: null, transitDays: null, insuranceText: null,
    trackingRequired: true, mailEnabled: false, labelFormat: "pdf", defaultPackagingId: null,
  });
  const { installation, capabilities, channels } = fixture.commerceOrigin;
  const key = await create<{ token: string }>(api + "/commerce/installations/" + installation.id + "/keys", {
    name: "WF.09.1 simulator", expectedRevision: installation.revision,
    scopes: capabilities.map(cap => "commerce:" + cap), confirmWrite: true,
    grants: channels.map(({ channelId }) => ({ channelId, capabilities })),
  });
  for (const { channelId } of channels) {
    const channel = api + "/commerce/channels/" + channelId + "/orders";
    type Policy = { version: number };
    const prior = await result<Policy>(await member(channel + "/policy"));
    await result(await member(channel + "/policy", "PUT", {
      expectedRevision: prior.version, enabled: true, createConsumer: true, createBusiness: true, createGuest: true,
      inventoryAuthority: "orbit",
    }));
    for (const mapping of [
      { kind: "shipping", name: "delivery", id: method.id },
      { kind: "payment", name: "invoice", id: payment.id },
    ]) {
      await result(await member(channel + "/mappings", "PUT", {
        kind: mapping.kind, externalRef: mapping.name + tag, targetId: mapping.id, expectedRevision: 0,
      }));
    }
  }
  async function publishReviewRule(
    scope: { kind: "project" } | { kind: "source"; key: string },
    settings: { stock: "full" | "backorder"; partialDelivery: boolean },
  ) {
    const rules = sales + "/order-review-rules";
    const { items } = await result<{ items: { scope: typeof scope; version: number }[] }>(await member(rules));
    const prior = items.find(row => row.scope.kind === scope.kind &&
      (scope.kind === "project" || (row.scope.kind === "source" && row.scope.key === scope.key)));
    const rule = await create<{ id: string; version: number }>(rules, {
      scope, expectedVersion: prior?.version ?? 0,
      conditions: { mode: "review", ...settings, payments: [{ methodId: payment.id, kind: "invoice" }] },
    });
    await create(rules + "/" + rule.id + "/publish", { expectedVersion: rule.version });
  }
  await publishReviewRule({ kind: "project" }, { stock: "full", partialDelivery: false });

  async function stock(quantity: number) {
    const { items } = await result<{ items: { id: string; managedKind?: string }[] }>(await member(api + "/inventory/tax-classes"));
    const taxClassId = items.find(row => row.managedKind === "standard")?.id;
    expect(taxClassId).toBeTruthy();
    const sku = "WF091-" + randomUUID().slice(0, 8);
    const article = await create<{ id: string; positions: [{ id: string }] }>(api + "/inventory/articles", {
      sku, name: "WF.09.1 " + sku, baseUnitCode: "piece", location: "Synthetic warehouse", activate: true, master: { taxClassId },
    });
    const item = article.positions[0];
    const receive = (delta: number) => create(api + "/inventory/items/" + item.id + "/movements", {
      externalKey: randomUUID(), kind: "receipt", delta, reason: "Synthetic Commerce stock",
    });
    if (quantity) await receive(quantity);
    await create(api + "/commerce/catalog/assignments", {
      subjects: [{ kind: "article", id: article.id }], channels: channels.map(c => c.channelId), status: "active",
    });
    const listings: Record<string, string> = {};
    for (const channel of channels) {
      const listing = await create<{ id: string; revision: number }>(api + "/commerce/catalog/listings", {
        articleId: article.id, channelId: channel.channelId, references: { externalSku: sku, externalListingId: sku + "-" + channel.type },
      });
      await result(await member(api + "/commerce/catalog/listings/" + listing.id, "PATCH", {
        expectedRevision: listing.revision, status: "active", desiredState: "published",
      }));
      listings[channel.type] = listing.id;
    }
    return { sku, articleId: article.id, itemId: item.id, listings, receive };
  }

  const configured = process.env.ORBIT_API_ORIGIN;
  if (!configured || new URL(configured).hostname !== "127.0.0.1")
    throw new Error("WF.09.1 requires the isolated loopback API");
  const directory = mkdtempSync(join(tmpdir(), "orbit-wf091-"));
  const store = new Store(join(directory, "connector.sqlite"));
  process.env.WF091_LOCAL_SIMULATOR_KEY = key.token;
  const connectors = Object.fromEntries(channels.map(channel => [channel.type, new Connector(store, configured, {
    project: projectId, installationId: installation.id, ...channel,
    keys: { stockAndIntake: "WF091_LOCAL_SIMULATOR_KEY", followUp: "WF091_LOCAL_SIMULATOR_KEY" },
  })])) as Record<Channel["type"], Connector>;
  async function send(connector: Connector, role: Role, path: string, body: object) {
    const id = randomUUID();
    connector.enqueue({ id, role, path, body: JSON.parse(JSON.stringify(body)) as Json, method: "POST" });
    const response = (await connector.drain()).find(command => command.id === id)?.response;
    expect(response, "simulator receipt").toBeTruthy();
    return response;
  }

  function order(listingId: string, quantity: number, kind: "business" | "consumer" | "guest" = "consumer"): CommerceOrderImport {
    const externalOrderId = "WF091-" + randomUUID().slice(0, 8);
    const amounts = {
      net: (quantity * 10).toFixed(2), tax: (quantity * 190 / 100).toFixed(2), gross: (quantity * 1190 / 100).toFixed(2),
    };
    return {
      schemaRevision: 1, externalOrderId, externalOrderNumber: externalOrderId, sourceRevision: "r1", sequence: 1,
      orderedAt: new Date().toISOString(), currency: "EUR", destination: "delivery",
      customer: { kind, name: "WF.09.1 " + externalOrderId, email: externalOrderId.toLowerCase() + "@example.invalid",
        ...(kind !== "guest" && { externalCustomerId: externalOrderId }),
        ...(kind === "business" && { companyName: "Synthetic Company " + externalOrderId }) },
      billingAddress: address, shippingAddress: "billing", paymentMethodRef: "invoice" + tag, shippingMethodRef: "delivery" + tag,
      shipping: { net: "0", tax: "0", gross: "0" }, totals: amounts, discounts: [],
      lines: [{ externalLineId: "line-1", article: { listingId }, quantity: String(quantity), unitCode: "piece",
        unitNet: "10.00", taxBasisPoints: 1900, amounts, discounts: [], stock: [] }],
    };
  }
  async function submit(type: Channel["type"], input: CommerceOrderImport): Promise<ImportReceipt> {
    return await send(connectors[type], "stockAndIntake", "/orders/imports", input) as ImportReceipt;
  }
  async function settled(type: Channel["type"], receipt: ImportReceipt, state: ImportReceipt["status"] = "draft_created") {
    const read = async () => await connectors[type].read("stockAndIntake", "/orders/imports/" + receipt.id) as ImportReceipt;
    await expect.poll(async () => (await read()).status, { timeout: 55_000 }).not.toBe("accepted");
    const final = await read();
    expect(final.status, final.issues.map(issue => issue.code).join(", ")).toBe(state);
    return final;
  }
  function close() {
    store.close();
    rmSync(directory, { recursive: true, force: true });
    delete process.env.WF091_LOCAL_SIMULATOR_KEY;
  }
  return { ...fixture, api, sales, shipping, root, method, payment, stock, order, submit, settled, close, member,
    connectors, send, publishReviewRule };
}
