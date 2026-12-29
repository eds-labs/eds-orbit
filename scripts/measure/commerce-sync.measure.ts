import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, expect, it, vi } from "vitest";
import { authDb, closeDatabase, lockObserver, scoped } from "../../packages/db/src/index.ts";
import type { Scope } from "../../packages/schemas/src/index.ts";
import { buildServer } from "../../apps/api/src/server.ts";
import { issueCommerceKey } from "../../apps/api/src/modules/commerce/key-management.ts";
import { materializeBaseUnit } from "../../apps/api/src/modules/inventory/units.ts";
import { Connector } from "../../apps/connector-simulator/src/connector.ts";
import { asObject, asString, OrbitClient } from "../../apps/connector-simulator/src/protocol.ts";
import { Store } from "../../apps/connector-simulator/src/state.ts";
import { createPublicationList, provisionPublication, verifyPublication } from "./commerce-publication.fixture.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../../apps/api/src/platform/entitlements/entitlements.ts";

const publicationOnly = process.env.AP0610_PUBLICATION === "1";
const importLoad = Number(process.env.AP0610_IMPORT_LOAD ?? 0);
const deltaTargets = Number(process.env.AP0610_DELTA_TARGETS ?? 0);
const capabilities = [
  "channel.read", "sync.read", "sync.report", "catalog.read", "listing.read",
  "stock.read", "shipments.read", ...(importLoad ? ["orders.write"] : []),
  ...(publicationOnly ? ["taxonomy.read", "pricing.read"] : []),
];
const scopes = [...capabilities.map(capability => capability === "pricing.read" ? "sales:commerce_pricing.read" : "commerce:" + capability), "commerce:installation.read"];

const profiles = (process.env.AP0610_PROFILES ?? "1000,5000,10000").split(",").map(Number);
const sampledPages = Number(process.env.AP0610_SAMPLE_PAGES ?? 3);
const verify = process.env.AP0610_VERIFY_EXTERNAL === "1";
const evidencePath = process.env.AP0610_MEASURE_OUTPUT ?? ".runtime/ap0610-commerce-scale.json";
const publicationOperations = [
  { stream: "price", route: "price-sync", status: 202, pageSize: 100 },
  { stream: "content", route: "content-sync", status: 202, pageSize: 100 },
] as const;
const stockOperations = [
  { stream: "catalog", route: "catalog-sync", status: 202, pageSize: 100 },
  { stream: "stock", route: "stock-sync", status: 201, pageSize: 25 },
  { stream: "shipments", route: "lifecycle-sync/shipments", status: 201, pageSize: 100 },
] as const;
const operations = publicationOnly ? publicationOperations : stockOperations;

const workspaces: string[] = [];
const users: string[] = [];
let server: Awaited<ReturnType<typeof buildServer>> | undefined;
const measurement = new AsyncLocalStorage<{ wait: number[]; hold: number[] }>();

afterAll(async () => {
  lockObserver.observe = undefined;
  await server?.close();
  for (const id of workspaces) await authDb.workspace.delete({ where: { id } });
  await authDb.user.deleteMany({ where: { id: { in: users } } });
  setEntitlementsResolver();
  vi.unstubAllEnvs();
  await closeDatabase();
});

type Channel = {
  id: string; token: string; size: number; orders: number; scope: Scope; positionId: string;
  listId?: string; installationId: string; label: string; expectedArticles: string[]; expectedListings: string[]; expectedOrders: string[];
};

async function provision(size: number, labels: readonly string[], totalOrders: number): Promise<Channel[]> {
  const name = "Synthetic AP06.10 " + labels.join(" ");
  const { id: userId } = await authDb.user.create({ data: {
    id: randomUUID(), email: randomUUID() + "@example.invalid", name,
  } });
  users.push(userId);
  const { id: workspaceId } = await authDb.workspace.create({ data: {
    name, members: { create: { userId, role: "owner" } },
  } });
  workspaces.push(workspaceId);
  await authDb.organizationModule.create({ data: { workspaceId, moduleId: "commerce", enabled: true } });
  const { id: projectId } = await authDb.project.create({ data: { workspaceId, name } });
  const tenant = { workspaceId, projectId };
  const scope: Scope = { ...tenant, userId, role: "owner" };
  const { installation, account, channels, warehouse, bin } = await scoped(workspaceId, projectId, async tx => {
    await tx.projectModule.createMany({ data: ["commerce", "inventory", "sales", "logistics"].map(moduleId => ({
      ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true,
    })) });
    await materializeBaseUnit(tx, scope, "piece");
    const warehouse = await tx.inventoryWarehouse.create({ data: {
      ...tenant, id: randomUUID(), code: "SCALE", name,
    } });
    const bin = await tx.inventoryStockLocation.create({ data: {
      ...tenant, id: randomUUID(), warehouseId: warehouse.id, code: "SCALE", name, legacyKey: "scale-bin",
    } });
    const installation = await tx.commerceInstallation.create({ data: {
      ...tenant, name, connectorType: "test-fixture", status: "active", capabilities,
    } });
    const account = await tx.commercePlatformAccount.create({ data: {
      ...tenant, installationId: installation.id, platformType: "test-fixture",
      providerNamespace: "orbit-scale", externalAccountId: "scale", name, status: "active",
    } });
    const channels = [];
    for (const label of labels) {
      const row = await tx.commerceChannel.create({ data: {
        ...tenant, accountId: account.id, externalChannelId: label, name: label, kind: label === "marketplace" ? "marketplace" : "shop",
        currency: "EUR", locale: "en", status: "active", capabilities,
      } });
      await tx.commerceOrderPolicy.create({ data: {
        ...tenant, id: randomUUID(), channelId: row.id, policy: { enabled: true },
      } });
      channels.push({ id: row.id, label, expectedListings: [] as string[] });
    }
    return { installation, account, channels, warehouse, bin };
  });
  // Keep the number of unique products reproducible while exercising many independent channel listings.
  const productCount = Math.min(size, Number(process.env.AP0610_PRODUCTS ?? 1000));
  const articles: { id: string; sku: string; positionId: string }[] = [];
  for (let offset = 0; offset < productCount; offset += 100) {
    await scoped(workspaceId, projectId, async tx => {
      const current = Array.from({ length: Math.min(100, productCount - offset) }, (_, index) => {
        const sku = "AP0610-" + (offset + index);
        return { id: randomUUID(), sku, positionId: randomUUID() };
      });
      await tx.inventoryArticle.createMany({ data: current.map(({ id, sku }) => ({
        ...tenant, id, sku, name: sku, unit: "piece", baseUnitCode: "piece",
      })) });
      await tx.financeStockItem.createMany({ data: current.map(article => ({
        ...tenant, id: article.positionId, articleId: article.id, sku: article.sku, variant: "",
        unit: "piece", stockLocationId: bin.id, location: bin.legacyKey, onHand: channels.length * Math.ceil(size / productCount) + 2,
      })) });
      for (const channel of channels) {
        await tx.commerceArticleAssignment.createMany({ data: current.map(article => ({
          ...tenant, channelId: channel.id, subjectKind: "article", subjectId: article.id,
        })) });
      }
      articles.push(...current);
    });
  }
  for (let offset = 0; offset < size; offset += 100) {
    for (const channel of channels) {
      await scoped(workspaceId, projectId, async tx => {
        const listings = Array.from({ length: Math.min(100, size - offset) }, (_, index) => {
          const article = articles[(offset + index) % articles.length]!;
          return {
            ...tenant, id: randomUUID(), channelId: channel.id, articleId: article.id, externalIdentifiers: [],
            externalListingId: channel.label + "-" + (offset + index), desiredState: "published",
          };
        });
        await tx.commerceListing.createMany({ data: listings });
        channel.expectedListings.push(...listings.map(listing => listing.id));
        const allocations = listings.map(listing => ({
          ...tenant, id: randomUUID(), channelId: channel.id, listingId: listing.id, articleId: listing.articleId,
          warehouseId: warehouse.id, requestRef: listing.id, requestHash: "0".repeat(64), unitCode: "piece", quantity: 1,
        }));
        await tx.inventoryChannelAllocation.createMany({ data: allocations });
        await tx.inventoryChannelAllocationLine.createMany({ data: allocations.map((allocation, index) => ({
          ...tenant, id: randomUUID(), allocationId: allocation.id,
          itemId: articles[(offset + index) % articles.length]!.positionId, quantity: 1,
        })) });
      });
    }
  }
  const access: Channel[] = [];
  for (const [index, channel] of channels.entries()) {
    const listId = publicationOnly ? randomUUID() : undefined;
    if (listId) await createPublicationList(scope, channel.label, listId);
    const { id: keyId, token } = await issueCommerceKey(scope, installation.id, {
      name: "Synthetic " + channel.label, expectedRevision: installation.revision,
      scopes, grants: [{ channelId: channel.id, capabilities, ...(listId && { salesPriceListIds: [listId] }) }], confirmWrite: true,
    });
    // The skewed fixture puts 501 of the 1,000 order records on one stream.
    const orders = channels.length === 2 ? (index === 0 ? 501 : 249) : totalOrders;
    const expectedOrders: string[] = [];
    await scoped(workspaceId, projectId, async tx => {
      const receipts = Array.from({ length: orders }, (_, number) => ({
        ...tenant, id: randomUUID(), installationId: installation.id, channelId: channel.id, keyId,
        kind: "order_import", requestRef: channel.label + "-" + number, payloadHash: "0".repeat(64), state: "applied",
      }));
      await tx.commerceInboxReceipt.createMany({ data: receipts });
      const imports = receipts.map(receipt => ({
        ...tenant, id: randomUUID(), channelId: channel.id, accountId: account.id, currentReceiptId: receipt.id,
        externalOrderId: receipt.requestRef, externalOrderNumber: receipt.requestRef, inventoryAuthority: "orbit",
      }));
      await tx.commerceOrderImport.createMany({ data: imports });
      expectedOrders.push(...imports.map(row => row.id));
    });
    access.push({ id: channel.id, token, size, orders, scope, listId, positionId: articles[0]!.positionId,
      installationId: installation.id, label: channel.label, expectedOrders, expectedListings: channel.expectedListings,
      expectedArticles: articles.map(row => row.id),
    });
  }
  return access;
}

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1]!.toFixed(3)) : null;
}

function latency(values: number[]) {
  return { samples: values.length, p50: percentile(values, .5), p95: percentile(values, .95), p99: percentile(values, .99) };
}

async function timed(channel: Channel, suffix: string, method: "GET" | "POST" = "GET", payload?: object) {
  const scope = { wait: [] as number[], hold: [] as number[] };
  const started = performance.now();
  const response = await measurement.run(scope, () => server!.inject({
    method, url: "/api/v1/commerce/channels/" + channel.id + "/" + suffix, payload,
    headers: {
      authorization: "Bearer " + channel.token,
      ...(payload ? { "idempotency-key": randomUUID() } : {}),
    },
  }));
  const timeMs = performance.now() - started;
  const json = response.json();
  return { status: response.statusCode, json, timeMs, wait: scope.wait, hold: scope.hold };
}

function summarize(rows: Awaited<ReturnType<typeof timed>>[]) {
  return {
    latencyMs: latency(rows.map(row => row.timeMs)),
    waitMs: latency(rows.flatMap(row => row.wait)), holdMs: latency(rows.flatMap(row => row.hold)),
    statuses: rows.map(row => row.status >= 400 ? [row.status, row.json.error?.code ?? null] : [row.status]),
  };
}

async function measure(channel: Channel, operation: typeof operations[number]) {
  const route = operation.route;
  const stream = operation.stream === "catalog" ? "article-listing" : operation.stream;
  const body = operation.stream === "shipments" ? { schemaRevision: 1 }
    : operation.stream === "content" ? { stream } : { schemaRevision: 1, stream };
  const snapshot = await timed(channel, route + "/snapshots", "POST", body);
  const pages = [];
  const deltas = [];
  let visible = 0;
  let nativeWriteMs: number | null = null;
  let nextCursor: string | null = null;
  if (snapshot.status === operation.status) {
    const pageRoute = route + "/snapshots/" + snapshot.json.id + (operation.stream === "stock" ? "" : "/items");
    for (let pageNumber = 0; pageNumber < sampledPages; pageNumber++) {
      const query = new URLSearchParams({ limit: String(operation.pageSize) });
      if (nextCursor) query.set(operation.stream === "shipments" ? "after" : "cursor", nextCursor);
      const page = await timed(channel, pageRoute + "?" + query);
      pages.push(page);
      if (page.status !== 200) break;
      visible += page.json.items.length;
      nextCursor = page.json.nextCursor;
      if (!nextCursor) break;
    }
    if (operation.stream === "stock") {
      const start = performance.now();
      await scoped(channel.scope.workspaceId, channel.scope.projectId, tx => tx.financeStockItem.update({
        where: { id: channel.positionId }, data: { reserved: { increment: 1 }, version: { increment: 1 } },
      }));
      nativeWriteMs = performance.now() - start;
    }
    const query = new URLSearchParams({ cursor: snapshot.json.baseCursor, limit: String(operation.pageSize) });
    if (["catalog", "price", "content"].includes(operation.stream)) query.set("stream", stream);
    deltas.push(await timed(channel, route + "/changes?" + query));
  }
  return { operation: operation.stream, channelSize: channel.size, seededOrders: channel.orders, visible,
    hasMorePages: nextCursor !== null, nativeWriteMs, snapshot: summarize([snapshot]), pages: summarize(pages), deltas: summarize(deltas) };
}

async function verifyCatalogDelta(simulator: Connector, channel: Channel) {
  const modified = channel.expectedListings.slice(0, Math.min(deltaTargets, channel.size));
  const withdrawn = new Set(modified.slice(0, Math.floor(modified.length / 2)));
  const updated = new Set(modified.filter(id => !withdrawn.has(id)));
  await scoped(channel.scope.workspaceId, channel.scope.projectId, async tx => {
    await tx.commerceListing.updateMany({ where: { id: { in: [...withdrawn] }, channelId: channel.id },
      data: { status: "archived", desiredState: "unpublished", revision: { increment: 1 } } });
    await tx.commerceListing.updateMany({ where: { id: { in: [...updated] }, channelId: channel.id },
      data: { desiredState: "unpublished", revision: { increment: 1 }, intentRevision: { increment: 1 } } });
  });
  const started = performance.now();
  const result = await simulator.sync("article-listing");
  expect(result.complete).toBe(true);
  expect(await simulator.reconcile("article-listing")).toEqual({ complete: true, pages: 0 });
  const actual = simulator.dump("article-listing");
  const listings = new Map(actual.filter(row => row.resource.startsWith("listing:")).map(item => [item.resource.slice(8), item.value]));
  expect([...listings.keys()].sort()).toEqual(channel.expectedListings.filter(id => !withdrawn.has(id)).sort());
  for (const id of updated) expect(listings.get(id)).toMatchObject({ data: { desiredState: "unpublished" } });
  return { pages: result.pages, withdrawn: withdrawn.size, updated: updated.size, elapsedMs: performance.now() - started };
}

async function verifyExternal(endpoint: string, channel: Channel, index: number,
  publication?: Awaited<ReturnType<typeof provisionPublication>>) {
  const credential = "AP0610_SIMULATOR_KEY_" + index;
  vi.stubEnv(credential, channel.token);
  const channelSpecs = {
    project: channel.scope.projectId, installationId: channel.installationId, channelId: channel.id,
    externalChannelId: channel.label, type: channel.label === "B2B" ? "b2b" : channel.label === "B2C" ? "b2c" : "marketplace",
    keys: { publication: credential, stockAndIntake: credential, followUp: credential },
  } as const;
  const stateFile = ".runtime/ap0610-external-" + randomUUID() + ".sqlite";
  let store = new Store(stateFile);
  try {
    let simulator = new Connector(store, endpoint, channelSpecs);
    await simulator.confirmIdentity();
    const started = performance.now();
    const actual: Record<string, number> = {};
    const feeds = publication ? ["price", "content"] as const : ["article-listing", "shipments", "stock"] as const;
    for (const feed of feeds) {
      expect(await simulator.sync(feed, { pageBudget: 1 })).toMatchObject({ complete: false });
      store.close();
      store = new Store(stateFile);
      simulator = new Connector(store, endpoint, channelSpecs);
      expect(await simulator.sync(feed)).toMatchObject({ complete: true });
      const observed = simulator.dump(feed);
      const expected = feed === "article-listing"
        ? [...channel.expectedArticles.map(id => "article:" + id), ...channel.expectedListings.map(id => "listing:" + id)]
        : feed === "stock" ? channel.expectedListings.map(id => "stock:" + id) : channel.expectedOrders.map(id => "shipments:" + id);
      if (!publication) expect(observed.map(item => item.resource).sort()).toEqual(expected.sort());
      if (feed === "stock") {
        expect(observed.every(item => {
          const value = item.value as { data: { status: string; publishableQuantity: number } };
          return value.data.status === "available" && value.data.publishableQuantity === 1;
        })).toBe(true);
      }
      actual[feed] = observed.length;
    }
    const elapsedMs = performance.now() - started;
    const delta = publication ? await verifyPublication(simulator, channel, publication)
      : deltaTargets ? await verifyCatalogDelta(simulator, channel) : undefined;
    return { type: channelSpecs.type, listings: channel.size, elapsedMs, actual, delta };
  } finally {
    store.close();
    for (const extension of ["", "-wal", "-shm"]) rmSync(stateFile + extension, { force: true });
  }
}

async function measureOrderIntake(endpoint: string, channel: Channel, count: number) {
  const statuses = new Map<number, number>();
  const client = new OrbitClient(endpoint, channel.token, async (input, init) => {
    const response = await fetch(input, init);
    statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
    return response;
  });
  const address = { street: "Fixture Street", houseNumber: "1", postalCode: "10115", city: "Berlin", countryCode: "DE" };
  const orderedAt = new Date().toISOString();
  const orderRefs = new Set<string>();
  const timings = [];
  const started = performance.now();
  for (let index = 0; index < count; index++) {
    const orderId = "ap0610-intake-" + index;
    const start = performance.now();
    const receipt = asObject(await client.send("/api/v1/commerce/channels/" + channel.id + "/orders/imports", {
      method: "POST", idempotencyKey: orderId,
      body: {
        schemaRevision: 1, externalOrderId: orderId, externalOrderNumber: orderId, destination: "delivery", discounts: [],
        sourceRevision: "r1", sequence: 1, orderedAt, currency: "EUR",
        customer: { kind: "consumer", name: "Synthetic buyer", email: "intake@example.invalid", externalCustomerId: "fixture-buyer" },
        billingAddress: address, shippingAddress: "billing", shippingMethodRef: "delivery", paymentMethodRef: "invoice",
        shipping: { net: "0", tax: "0", gross: "0" }, totals: { net: "10.00", tax: "1.90", gross: "11.90" },
        lines: [{ externalLineId: "line-1", article: { listingId: channel.expectedListings[index % channel.size]! }, quantity: "1",
          unitCode: "piece", unitNet: "10.00", taxBasisPoints: 1900, discounts: [], stock: [],
          amounts: { net: "10.00", tax: "1.90", gross: "11.90" } }],
      },
    }));
    timings.push(performance.now() - start);
    expect(receipt).toMatchObject({ status: "accepted", sourceRevision: "r1", sequence: 1, orderId: null });
    orderRefs.add(asString(receipt.orderRef));
  }
  expect(orderRefs.size).toBe(count);
  expect(statuses.get(202) ?? 0).toBe(count);
  return { channel: channel.label, count, elapsedMs: performance.now() - started,
    latencyMs: latency(timings), statuses: Object.fromEntries(statuses) };
}

async function completeChannels<T>(work: Promise<T>[]) {
  const results = await Promise.allSettled(work);
  return results.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

async function databaseCounters(client: Client) {
  const { rows } = await client.query(
    "SELECT pg_database_size(current_database())::float8 AS bytes, pg_current_wal_insert_lsn()::text AS wal, " +
    "(SELECT coalesce(sum(calls),0)::float8 FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname=current_database())) AS calls",
  );
  return rows[0] as { bytes: number; wal: string; calls: number };
}

it("records v1 snapshot, page and delta cost across three synthetic channels", async () => {
  expect(profiles.every(n => Number.isSafeInteger(n) && n > 0 && n <= 10_000)).toBe(true);
  expect(Number.isSafeInteger(Number(process.env.AP0610_PRODUCTS ?? 1000)) && Number(process.env.AP0610_PRODUCTS ?? 1000) > 0).toBe(true);
  expect(Number.isInteger(sampledPages) && sampledPages > 0 && sampledPages < 100).toBe(true);
  expect(Number.isInteger(importLoad) && importLoad >= 0 && importLoad <= 1000).toBe(true);
  expect(Number.isInteger(deltaTargets) && deltaTargets >= 0 && deltaTargets <= 2000).toBe(true);
  const dbUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL ?? "postgres://invalid.invalid");
  expect(dbUrl.hostname).toBe("127.0.0.1");
  expect(dbUrl.pathname.startsWith("/orbit_test_")).toBe(true);
  for (const flag of [
    "ORBIT_API_V1", "ORBIT_MODULES", "ORBIT_COMMERCE", "ORBIT_COMMERCE_CHANNEL_STOCK", "ORBIT_COMMERCE_ORDER_IMPORT",
    ...(publicationOnly ? ["ORBIT_COMMERCE_CHANNEL_PRICING", "ORBIT_COMMERCE_CHANNEL_CONTENT"] : []),
    "ORBIT_COMMERCE_ORDER_LIFECYCLE", "ORBIT_SALES_ORDER_REVIEW", "ORBIT_SALES", "ORBIT_INVENTORY", "ORBIT_LOGISTICS",
  ]) vi.stubEnv(flag, "true");
  vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
  vi.stubEnv("EXECUTION_MODE", "test");
  vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
  setEntitlementsResolver(() => {
    const defaults = defaultEntitlements();
    return { ...defaults, modulesAllowed: new Set([...defaults.modulesAllowed!, "commerce"]) };
  });
  server = await buildServer();
  const endpoint = verify || importLoad ? await server.listen({ host: "127.0.0.1", port: 0 }) : undefined;
  const admin = new Client({ connectionString: dbUrl.toString() });
  await admin.connect();
  lockObserver.observe = sample => {
    const current = measurement.getStore();
    current?.wait.push(sample.waitMs);
    current?.hold.push(sample.holdMs);
  };
  try {
    const results = [];
    for (const size of profiles) {
      const offset = workspaces.length;
      const channels = await completeChannels([provision(size, ["B2C", "marketplace"], 750), provision(size, ["B2B"], 250)]).then(batch => batch.flat());
      const publications = await completeChannels(channels.map(channel => channel.listId
        ? provisionPublication(channel, channel.listId) : Promise.resolve(undefined)));
      if (publicationOnly) {
        expect((await timed({ ...channels[2]!, id: channels[0]!.id }, "price-sync/snapshots", "POST", { stream: "price", schemaRevision: 1 })).status).toBe(404);
        expect((await timed({ ...channels[0]!, id: channels[2]!.id }, "content-sync/snapshots", "POST", { stream: "content" })).status).toBe(404);
      }
      const before = await databaseCounters(admin);
      const cpu = process.cpuUsage();
      const started = performance.now();
      // Keep calls per client below the existing rate limit in this sample.
      const perChannel = await completeChannels(channels.map(async channel => {
        const series = [];
        for (const phase of operations) {
          const sample = await measure(channel, phase);
          if (publicationOnly) {
            expect(sample.snapshot.statuses, `${size} ${channel.label} ${phase.stream} snapshot`).toEqual([[phase.status]]);
            expect(sample.pages.statuses, `${size} ${channel.label} ${phase.stream} pages`).toEqual(Array.from({ length: sampledPages }, () => [200]));
            expect(sample.deltas.statuses, `${size} ${channel.label} ${phase.stream} delta`).toEqual([[200]]);
          }
          series.push(sample);
        }
        return series;
      }));
      const timeMs = performance.now() - started;
      const after = await databaseCounters(admin);
      const wal = await admin.query("SELECT pg_wal_lsn_diff($1,$2)::float8 AS bytes", [after.wal, before.wal]);
      const samples = { size, channels: perChannel, timeMs, cpuMicros: process.cpuUsage(cpu), rss: process.memoryUsage().rss,
        calls: after.calls - before.calls, dbBytes: after.bytes - before.bytes, walBytes: wal.rows[0].bytes };
      const external = endpoint && verify
        ? await completeChannels(channels.map((channel, index) => verifyExternal(endpoint, channel, index, publications[index])))
        : [];
      let orderIntake;
      if (endpoint && importLoad) {
        const beforeIntake = await databaseCounters(admin);
        const intakeStarted = performance.now();
        const intakeChannels = await completeChannels(channels.map((channel, index) =>
          measureOrderIntake(endpoint, channel, Math.floor((importLoad + index) / channels.length))));
        const elapsedMs = performance.now() - intakeStarted;
        const afterIntake = await databaseCounters(admin);
        const intakeWal = await admin.query("SELECT pg_wal_lsn_diff($1,$2)::float8 AS bytes", [afterIntake.wal, beforeIntake.wal]);
        orderIntake = { elapsedMs, acceptedPerSecond: importLoad * 1000 / elapsedMs, channels: intakeChannels,
          calls: afterIntake.calls - beforeIntake.calls, dbBytes: afterIntake.bytes - beforeIntake.bytes, walBytes: intakeWal.rows[0].bytes };
      }
      results.push({ ...samples, external, ...(orderIntake && { orderIntake }) });
      mkdirSync(".runtime", { recursive: true });
      writeFileSync(evidencePath, JSON.stringify({ runtime: process.version,
        sampledPages, projects: 2, channels: 3, seededOrdersPerProfile: 1_000, results }, null, 2) + "\n", { mode: 0o600 });
      console.log("AP06.10 sampled " + size + " listings per channel across three channels");
      for (const id of workspaces.slice(offset)) await authDb.workspace.delete({ where: { id } });
      workspaces.splice(offset);
    }
  } finally {
    await admin.end();
  }
}, 15 * 60_000);
