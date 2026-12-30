import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connector, type Channel } from "../../connector-simulator/src/connector.ts";
import { Store } from "../../connector-simulator/src/state.ts";
import { expireNativeSalesReservations } from "../src/modules/sales/reservation-expiry.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import { authDb, scoped, scopedRead } from "../../../packages/db/src/index.ts";
import type { CommerceOrderImport } from "../../../packages/schemas/src/commerce-orders.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { commerceOrderJob } from "../src/modules/commerce/order-processing.ts";
import { commerceDiscoveryJob } from "../src/modules/commerce/discovery.ts";
import { commerceScopes, lifecycleScopes } from "../src/modules/commerce/scopes.ts";
import { priceScheduler } from "../src/modules/commerce/pricing-sync.ts";
import { commerceSyncRetention } from "../src/modules/commerce/sync.ts";
import { publishPriceList, publishPriceRule } from "../src/modules/sales/pricing-store.ts";
import { publishVariantPricePolicy } from "../src/modules/sales/variant-price-policy.ts";
import { applyStockDelta } from "../src/modules/inventory/service.ts";
import { applyFinanceTemplate } from "../src/modules/finance/setup.ts";
import { materializeBaseUnit } from "../src/modules/inventory/units.ts";
import { assertSalesPriceChannels } from "../src/modules/sales/pricing-channel.ts";
import { COMMERCE_PRICING_READ } from "../src/platform/api-keys/keys.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";
import { data, hash, list, update } from "../src/platform/shared.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL);
const prefix = "/api/v1/commerce";
const discovery = prefix + "/installation/discovery-reports";
const capabilities = ["channel.read", "sync.read", "sync.report", "pricing.read", "media.read"];
const keyScopes = [...Object.values(commerceScopes).filter(scope => ![commerceScopes.orderRead, commerceScopes.orderWrite, commerceScopes.orderRetry, commerceScopes.orderMappingRead].some(value => value === scope)), COMMERCE_PRICING_READ, "inventory:media.read"];
const accountIdentity = { platformType: "fixture-shop", providerNamespace: "commerce-test", externalAccountId: "account-a" } as const;

describe.skipIf(!enabled)("Commerce channel identity, authority and synchronization", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let endpoint: string | undefined;
  let primary: Scope;
  let foreign: Scope;
  const users: string[] = [];
  const workspaces: string[] = [];
  const cookies = { owner: "", editor: "" };
  const origin = process.env.APP_ORIGIN!;
  const ip = () => `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0] % 254 + 1}`;
  type RequestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  type Identity = { id: string; status: string; revision: number };
  type Key = { id: string; token: string };
  type Receipt = { id: string; revision: number; state: string };

  const member = (path: string, method: RequestMethod = "GET", payload?: object, scope = primary, who: keyof typeof cookies = "owner") =>
    app.inject({
      url: `/api/projects/${scope.projectId}${path}`, method, payload,
      headers: { origin, cookie: cookies[who], [CLIENT_IP_HEADER]: ip() },
    });
  const machine = (token: string, url: string, method: RequestMethod = "GET", payload?: object, idempotencyKey = payload ? randomUUID() : undefined) =>
    app.inject({
      method, url, payload,
      headers: {
        authorization: `Bearer ${token}`, [CLIENT_IP_HEADER]: ip(),
        ...(idempotencyKey && { "idempotency-key": idempotencyKey }),
      },
    });

  function expectStatus(response: Awaited<ReturnType<typeof member>>, status: number) {
    // Includes no tokens or request headers if an assertion fails.
    expect(response.statusCode, response.statusCode >= 400 ? (response.json()?.error?.code ?? response.body) : undefined).toBe(status);
  }

  async function activate(type: string, row: Identity, scope = primary) {
    expect(row.status).toBe("inactive");
    const response = await member(`/commerce/${type}/${row.id}/status`, "POST", { status: "active", expectedRevision: row.revision }, scope);
    expectStatus(response, 200);
    return response.json<Identity>();
  }

  async function setup() {
    const { id: workspaceId } = await authDb.workspace.create({
      data: { name: "Synthetic Commerce", members: { create: [{ userId: users[0]!, role: "owner" }, { userId: users[1]!, role: "viewer" }] } },
    });
    workspaces.push(workspaceId);
    await authDb.organizationModule.create({ data: { workspaceId, moduleId: "commerce", enabled: true } });
    const { id: projectId } = await authDb.project.create({ data: { workspaceId, name: "Synthetic Commerce" } });
    await authDb.projectMember.create({ data: { workspaceId, projectId, userId: users[1]!, role: "editor" } });
    await scoped(workspaceId, projectId, (tx) => tx.projectModule.createMany({
      data: ["commerce", "sales", "inventory", "crm", "finance", "logistics"].map((moduleId) => ({ moduleId, moduleVersion: "1.0.0", workspaceId, projectId, enabled: true })),
    }));
    return { workspaceId, projectId, userId: users[0]!, role: "owner" } as const;
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_API_V1: "true", ORBIT_MODULES: "true", ORBIT_COMMERCE: "true", ORBIT_COMMERCE_CHANNEL_CONTENT: "true", ORBIT_COMMERCE_CHANNEL_PRICING: "true", ORBIT_SALES: "true", ORBIT_INVENTORY: "true",
      ORBIT_ENTITLEMENT_MODE: "internal", ORBIT_FILES: "true", FILES_BACKEND: "database",
      FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"), EXECUTION_MODE: "test", ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    setEntitlementsResolver(() => {
      const defaults = defaultEntitlements();
      return { ...defaults, modulesAllowed: new Set([...defaults.modulesAllowed!, "commerce"]) };
    });
    app = await buildServer();
    for (const who of ["owner", "editor"] as const) {
      const email = `commerce-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      users.push((await makeAuth().api.signUpEmail({ body: { email, password, name: `Synthetic ${who}` } })).user.id);
      const signIn = await app.inject({
        method: "POST", url: "/api/auth/sign-in/email", headers: { origin, [CLIENT_IP_HEADER]: ip() }, payload: { email, password },
      });
      expectStatus(signIn, 200);
      const set = signIn.headers["set-cookie"];
      cookies[who] = (Array.isArray(set) ? set : [set]).map((value) => value!.split(";")[0]).join("; ");
    }
    primary = await setup();
    foreign = await setup();
  });

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({ where: { id: { in: users } } });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
  });

  async function installation(name: string, scope = primary) {
    const created = await member("/commerce/installations", "POST", { name, connectorType: "test-fixture" }, scope);
    expectStatus(created, 201);
    return activate("installations", created.json<Identity>(), scope);
  }

  const issue = async (target: Identity, channelIds: string[] = [], extras: object = {}, scope = primary) => {
    const response = await member(`/commerce/installations/${target.id}/keys`, "POST", {
      name: "Synthetic connector key", expectedRevision: target.revision,
      scopes: keyScopes, confirmWrite: true,
      grants: channelIds.map((channelId) => ({ channelId, capabilities })), ...extras,
    }, scope);
    expectStatus(response, 201);
    return response.json<Key>();
  };

  const processReceipt = async (receipt: Receipt) => {
    const job = await scopedRead(primary.workspaceId, primary.projectId, async (tx) =>
      (await list(tx, primary, "jobs")).find((row) => {
        const payload = data(row);
        return payload.topic === "commerce_discovery" && payload.resourceId === receipt.id && payload.revision === String(receipt.revision);
      }),
    );
    expect(job).toBeDefined();
    await commerceDiscoveryJob.handler({
      scope: { ...primary, userId: "worker" }, jobId: job!.id, job: data(job!), executionMode: "test",
    });
  };

  it("keeps decisions, channel data and sync receipts under live project and installation grants", async () => {
    const first = await installation("First installation");
    const second = await installation("Second installation");
    const other = await installation("Foreign installation", foreign);
    const discoveryKey = await issue(first);
    const otherKey = await issue(other, [], {}, foreign);

    const editorList = await member("/commerce/installations", "GET", undefined, primary, "editor");
    expectStatus(editorList, 200);
    expect(editorList.json().items).toHaveLength(2);
    expectStatus(await member("/commerce/installations", "POST", { name: "Denied", connectorType: "test-fixture" }, primary, "editor"), 403);
    expectStatus(await member(`/commerce/installations/${other.id}`), 404);
    expectStatus(await member("/api-keys", "POST", { name: "Denied", scopes: [commerceScopes.channelRead] }), 400);

    const request = {
      protocolVersion: "v1", connectorVersion: "1.0.0",
      expectedRevision: first.revision, capabilities,
    };
    const reported = await machine(discoveryKey.token, prefix + "/installation/capabilities", "PUT", request);
    expectStatus(reported, 200);
    expect(reported.json()).toMatchObject({ id: first.id, effectiveCapabilities: [] });
    const updated = reported.json<Identity>();
    expectStatus(await machine(discoveryKey.token, prefix + "/installation/capabilities", "PUT", request), 409);

    const report = {
      reportId: randomUUID(), sourceRevision: "source-1", sequence: 1, observedAt: new Date().toISOString(),
      items: [
        { ...accountIdentity, kind: "account", name: "Account A" },
        { ...accountIdentity, kind: "shop", externalChannelId: "shop-a", name: "Shop A", locale: "de-DE", currency: "EUR", capabilities },
        { ...accountIdentity, kind: "marketplace", externalChannelId: "market-a", name: "Market A", locale: "en-GB", currency: "GBP", capabilities },
        { ...accountIdentity, externalAccountId: "account-b", kind: "account", name: "Account B" },
      ],
    };
    const reportResponse = await machine(discoveryKey.token, discovery, "POST", report);
    expectStatus(reportResponse, 202);
    const receipt = reportResponse.json<Receipt>();
    expect(receipt.state).toBe("accepted");
    expectStatus(await machine(otherKey.token, `${discovery}/${receipt.id}`), 404);
    expect((await machine(discoveryKey.token, discovery, "POST", report)).json().id).toBe(receipt.id);
    await processReceipt(receipt);
    expect((await machine(discoveryKey.token, `${discovery}/${receipt.id}`)).json().state).toBe("applied");

    const proposals = (await member("/commerce/proposals")).json().items as (Identity & { kind: string; payload: { name: string } })[];
    expect(proposals).toHaveLength(4);
    const decide = (row: typeof proposals[number], who: keyof typeof cookies = "owner") =>
      member(`/commerce/proposals/${row.id}/decision`, "POST", { decision: "accept", expectedRevision: row.revision }, primary, who);
    const shopProposal = proposals.find((row) => row.kind === "shop")!;
    expectStatus(await decide(shopProposal), 409);
    expectStatus(await decide(shopProposal, "editor"), 403);
    for (const proposal of proposals.filter((row) => row.kind === "account")) {
      const accepted = await decide(proposal);
      expectStatus(accepted, 200);
      const account = await member(`/commerce/accounts/${accepted.json().targetId}`);
      await activate("accounts", account.json<Identity>());
    }
    const channelIds: string[] = [];
    for (const proposal of proposals.filter((row) => row.kind !== "account")) {
      const accepted = await decide(proposal);
      expectStatus(accepted, 200);
      const channel = await member(`/commerce/channels/${accepted.json().targetId}`);
      channelIds.push((await activate("channels", channel.json<Identity>())).id);
    }
    expect((await member("/commerce/proposals")).json().items).toEqual([]);
    expect((await member("/commerce/accounts")).json().items).toHaveLength(2);
    expectStatus(await member("/commerce/accounts", "POST", { ...accountIdentity, installationId: second.id, name: "Duplicate identity" }), 409);
    expect((await machine(discoveryKey.token, prefix + "/channels")).json().items).toEqual([]);
    const [channelId, alternate] = channelIds as [string, string];
    const channel = `${prefix}/channels/${channelId}`;
    const sync = channel + "/sync";
    const preGrant = await member(`/commerce/installations/${first.id}/keys`, "POST", {
      name: "Undeclared capability", expectedRevision: updated.revision, scopes: keyScopes, confirmWrite: true,
      grants: [{ channelId, capabilities: ["orders.write"] }],
    });
    expectStatus(preGrant, 422);
    expect(preGrant.json().error.code).toBe("COMMERCE_GRANT_UNDECLARED");
    const channelKey = await issue(updated, [channelId, alternate], { replacesKeyId: discoveryKey.id });
    expectStatus(await machine(discoveryKey.token, prefix + "/installation"), 404);
    expect((await machine(channelKey.token, discovery, "POST", report)).json()).toMatchObject({ id: receipt.id, state: "applied" });

    const page = await machine(channelKey.token, prefix + "/channels?limit=1");
    expectStatus(page, 200);
    expect(page.json().items).toHaveLength(1);
    expect((await machine(channelKey.token, prefix + `/channels?limit=1&cursor=${page.json().nextCursor}`)).json().items).toHaveLength(1);
    const profile = await machine(channelKey.token, channel);
    expectStatus(profile, 200);
    expect(profile.json().effectiveCapabilities).toEqual(["channel.read", "media.read", "sync.read", "sync.report"]);
    expectStatus(await machine(otherKey.token, channel), 404);
    expectStatus(await machine(channelKey.token, `/api/v1/inventory/media/${randomUUID()}?channelId=${channelId}`), 404);
    expectStatus(await machine(channelKey.token, `/api/v1/sales/commerce-pricing/lists?on=2026-12-27&currency=EUR&channelId=${channelId}`), 404);
    await scopedRead(primary.workspaceId, primary.projectId, (tx) => assertSalesPriceChannels(tx, primary, [channelId]));
    await expect(scopedRead(foreign.workspaceId, foreign.projectId, (tx) =>
      assertSalesPriceChannels(tx, foreign, [channelId]))).rejects.toMatchObject({ code: "SALES_PRICE_CHANNEL_UNAVAILABLE" });

    const snapshotRequest = { stream: "channel-profile", schemaRevision: 1 };
    const snapshotIdempotency = randomUUID();
    const snapshot = await machine(channelKey.token, sync + "/snapshots", "POST", snapshotRequest, snapshotIdempotency);
    expectStatus(snapshot, 202);
    const { id: snapshotId, baseCursor } = snapshot.json();
    const prior = profile.json();
    const patch = await member(`/commerce/channels/${channelId}`, "PATCH", {
      name: "Updated channel", locale: prior.locale, currency: prior.currency, expectedRevision: prior.revision,
    });
    expectStatus(patch, 200);
    const items = await machine(channelKey.token, sync + `/snapshots/${snapshotId}/items`);
    expect(items.json().items[0].payload.name).toBe(prior.name);
    const changesUrl = `${sync}/changes?stream=channel-profile&cursor=`;
    const changes = await machine(channelKey.token, changesUrl + baseCursor);
    expectStatus(changes, 200);
    expect(changes.json().items).toMatchObject([{ resourceId: channelId, operation: "upsert", revision: prior.revision + 1 }]);
    const appliedCursor = changes.json().highWatermark;
    expectStatus(await machine(channelKey.token,
      `${prefix}/channels/${alternate}/sync/changes?stream=channel-profile&cursor=${baseCursor}`), 410);
    const failure = {
      stream: "channel-profile", eventRef: randomUUID(), expectedRevision: prior.revision + 1,
      errorCode: "CONNECTOR_UNAVAILABLE", retryAfterSeconds: 30,
    };
    expectStatus(await machine(channelKey.token, sync + "/status", "PUT", failure), 200);
    expect((await machine(channelKey.token, channel)).json().sync).toMatchObject({
      errorCode: "CONNECTOR_UNAVAILABLE", nextRetryAt: expect.any(String),
    });
    expectStatus(await machine(channelKey.token, sync + "/checkpoints", "POST", {
      stream: "channel-profile", checkpointRef: randomUUID(), appliedCursor: baseCursor,
    }), 200);
    expect((await machine(channelKey.token, channel)).json().sync.errorCode).toBe("CONNECTOR_UNAVAILABLE");
    const checkpoint = { stream: "channel-profile", checkpointRef: randomUUID(), appliedCursor };
    expectStatus(await machine(channelKey.token, sync + "/checkpoints", "POST", checkpoint), 200);
    expectStatus(await machine(channelKey.token, sync + "/status", "PUT", { ...failure, eventRef: randomUUID() }), 409);
    expect((await machine(channelKey.token, channel)).json().sync).toMatchObject({ errorCode: null, nextRetryAt: null });

    const rotated = await issue(updated, channelIds, { replacesKeyId: channelKey.id, overlapHours: 1 });
    expectStatus(await machine(channelKey.token, channel), 200);
    expect((await machine(rotated.token, sync + "/snapshots", "POST", snapshotRequest, snapshotIdempotency)).json().id).toBe(snapshotId);
    expectStatus(await machine(rotated.token, sync + "/checkpoints", "POST", checkpoint), 200);
    const reconciliation = await machine(rotated.token, sync + "/reconciliations", "POST", {
      stream: "channel-profile", reconciliationRef: randomUUID(), appliedCursor,
    });
    expectStatus(reconciliation, 202);
    expect(reconciliation.json().result).toMatchObject({ behind: false, needsSnapshot: false });

    const inactive = await member(`/commerce/channels/${channelId}/status`, "POST", { status: "inactive", expectedRevision: prior.revision + 1 });
    expectStatus(inactive, 200);
    expectStatus(await machine(rotated.token, channel), 404);
    const withdrawal = await machine(rotated.token, changesUrl + baseCursor);
    expectStatus(withdrawal, 200);
    expect(withdrawal.json().items).toEqual([expect.objectContaining({ resourceId: channelId, operation: "tombstone" })]);
    expect(withdrawal.json().items[0]).not.toHaveProperty("payload");
    await activate("channels", inactive.json<Identity>());
    expectStatus(await machine(rotated.token, changesUrl + baseCursor), 410);

    const newReport = { ...report, reportId: randomUUID(), sourceRevision: "source-2", sequence: 2, items: [{ ...report.items[0], name: "New proposal" }] };
    const pending = await machine(rotated.token, discovery, "POST", newReport);
    expectStatus(pending, 202);
    expectStatus(await member(`/commerce/keys/${rotated.id}/channels/${channelId}/revoke`, "POST", { expectedRevision: 1 }), 200);
    expectStatus(await machine(rotated.token, channel), 404);
    expectStatus(await member(`/commerce/keys/${rotated.id}/revoke`, "POST", {}), 200);
    await processReceipt(pending.json<Receipt>());
    expect((await machine(channelKey.token, `${discovery}/${pending.json().id}`)).json()).toMatchObject({
      state: "rejected", reasonCodes: ["COMMERCE_AUTHORITY_UNAVAILABLE"],
    });
  });

  it("binds generic listings to eligible native articles and delivers revisioned withdrawals", async () => {
    const source = await installation("Catalog fixture");
    const enrollment = await issue(source);
    const declared = [...capabilities, "catalog.read", "listing.read", "listing.report", "taxonomy.read", "taxonomy.report"];
    const declaration = await machine(enrollment.token, prefix + "/installation/capabilities", "PUT", {
      protocolVersion: "v1", connectorVersion: "1.0", expectedRevision: source.revision, capabilities: declared,
    });
    expectStatus(declaration, 200);
    const install = declaration.json<Identity>();
    const accountResponse = await member("/commerce/accounts", "POST", {
      ...accountIdentity, externalAccountId: "catalog-account", installationId: install.id, name: "Catalog account",
    });
    expectStatus(accountResponse, 201);
    const account = await activate("accounts", accountResponse.json<Identity>());
    const channels: Identity[] = [];
    for (const n of [1, 2, 3]) {
      const row = await member("/commerce/channels", "POST", {
        accountId: account.id, externalChannelId: `catalog-shop-${n}`, name: `Catalog shop ${n}`,
        kind: "shop", locale: "de-DE", currency: "EUR", capabilities: declared,
      });
      expectStatus(row, 201);
      channels.push(await activate("channels", row.json<Identity>()));
    }
    const key = await issue(install, [], { grants: channels.map(({ id: channelId }) => ({ channelId, capabilities: declared })) });
    const isolatedKey = await issue(install, [], { grants: [{ channelId: channels[1]!.id, capabilities: declared }] });

    async function createArticle(sku: string) {
      const response = await member("/inventory/articles", "POST", { sku, name: sku, baseUnitCode: "piece", activate: true });
      expectStatus(response, 200);
      return response.json().id as string;
    }
    const articleId = await createArticle("AP06-03-BASE");
    const catalogGroup = async (path: string, data: object) => {
      const response = await member("/inventory/" + path, "POST", data);
      expectStatus(response, 200);
      return response.json();
    };
    const taxonomy = await catalogGroup("attribute-groups", { code: "CATALOG_TEST", name: "Synthetic catalog attributes" });
    const axis = await catalogGroup("attributes", {
      code: "CATALOG_SIZE", name: "Synthetic size", groupId: taxonomy.id, kind: "single", variantAxis: true,
    });
    const red = await catalogGroup(`attributes/${axis.id}/options`, { code: "SHORT", name: "Short" });
    const blue = await catalogGroup(`attributes/${axis.id}/options`, { code: "LONG", name: "Long" });
    const { group } = await catalogGroup("variant-groups", {
      code: "CATALOG_SHIRT", name: "Synthetic shirt", baseUnitCode: "piece", axisIds: [axis.id],
    });
    const groupId = group.id;
    const variantFixture = await catalogGroup(`variant-groups/${groupId}/apply`, {
      version: group.version, activate: true,
      variants: [{ sku: "AP06-03-VARIANT", optionIds: [red.id] }, { sku: "AP06-03-SIBLING", optionIds: [blue.id] }],
    });
    const variantId = variantFixture.variants.find(({ sku }: { sku: string }) => sku === "AP06-03-VARIANT").articleId as string;
    const siblingId = variantFixture.variants.find(({ sku }: { sku: string }) => sku === "AP06-03-SIBLING").articleId as string;
    const assignments = "/commerce/catalog/assignments";
    const channelIds = channels.map(({ id }) => id);
    const [first, second, third] = channelIds as [string, string, string];
    const nativeListings = "/commerce/catalog/listings";
    const mainPath = `${prefix}/channels/${first}`;
    const sync = mainPath + "/catalog-sync";
    const assign = (subjects: { kind: string; id: string }[], ids: string[], status = "active") =>
      member(assignments, "POST", { subjects, channels: ids, status });
    const article = { kind: "article", id: articleId };
    expectStatus(await assign([article], channelIds), 200);
    expect((await assign([article], channelIds)).json().changed).toBe(0);
    expectStatus(await assign([{ kind: "article", id: variantId }], [first]), 200);
    expectStatus(await machine(key.token, mainPath + `/articles/${siblingId}`), 404);
    expectStatus(await assign([{ kind: "variant-group", id: groupId }], [second]), 200);
    expect((await machine(key.token, `${prefix}/channels/${second}/articles/${groupId}/variants`)).json().items.length).toBe(2);
    expectStatus(await assign([{ kind: "article", id: siblingId }], [second], "inactive"), 200);
    expect((await machine(key.token, `${prefix}/channels/${second}/articles/${groupId}/variants`)).json().items).toMatchObject([
      { id: variantId, assignment: "inherited", variantGroupId: groupId },
    ]);
    const found = await machine(key.token, mainPath + "/articles?q=BASE&limit=1");
    expectStatus(found, 200);
    expect(found.json().items).toMatchObject([{ id: articleId, assignment: "direct" }]);
    expectStatus(await machine(isolatedKey.token, mainPath + "/articles"), 404);
    expectStatus(await member(assignments, "POST", { subjects: [article], channels: [first], status: "removed" }, primary, "editor"), 403);
    expect((await member(`/commerce/catalog/subjects/article/${articleId}`)).json().listings).toEqual([]);

    const create = async (target: string, remoteId: string, nativeId = articleId) => {
      const response = await member(nativeListings, "POST", {
        channelId: target, articleId: nativeId,
        references: { externalListingId: remoteId, externalSku: "SAME-SKU", externalProductId: "GROUPED" },
      });
      expectStatus(response, 201);
      return response.json();
    };
    const listing = await create(first, "remote-main");
    const parallel = await create(second, "remote-secondary");
    const variantListing = await create(first, "remote-variant", variantId);
    expect(listing.desiredState).toBe("unpublished");
    expect(parallel.references.externalListingId).toBe("remote-secondary");
    expectStatus(await machine(key.token, mainPath + "/listing-references?externalProductId=GROUPED"), 409);
    expect((await machine(key.token, mainPath + "/listing-references?externalProductId=GROUPED&externalListingId=remote-variant")).json().id).toBe(variantListing.id);
    expectStatus(await machine(key.token, mainPath + `/listings/${parallel.id}`), 404);
    const intended = await member(`${nativeListings}/${listing.id}`, "PATCH", { expectedRevision: listing.revision, desiredState: "published" });
    expectStatus(intended, 200);
    const publication = mainPath + `/listings/${listing.id}/publication-report`;
    const report = {
      eventRef: "published-1", expectedTargetRevision: intended.json().targetRevision, sourceRevision: "platform-1",
      sequence: 1, observedState: "published", references: { externalIdentifiers: [{ kind: "asin", value: "FICTITIOUS" }] },
    };
    const writeOnly = await issue(install, [], {
      scopes: [commerceScopes.channelRead, commerceScopes.listingReport],
      grants: [{ channelId: first, capabilities: ["channel.read", "listing.report"] }],
    });
    expectStatus(await machine(writeOnly.token, publication, "PUT", report), 403);
    const accepted = await machine(key.token, publication, "PUT", report);
    expectStatus(accepted, 200);
    expect(accepted.json()).toMatchObject({ desiredState: "published", observedState: "published", references: { externalIdentifiers: [{ kind: "asin", value: "FICTITIOUS" }] } });
    expectStatus(await machine(key.token, publication, "PUT", report), 200);
    expectStatus(await machine(key.token, publication, "PUT", { ...report, eventRef: "same-sequence" }), 409);
    expectStatus(await machine(key.token, publication, "PUT", { ...report, eventRef: "stale-target", sequence: 2, expectedTargetRevision: listing.targetRevision }), 409);
    expect((await machine(key.token, mainPath + "/listing-references?identifierKind=asin&identifierValue=FICTITIOUS")).json().id).toBe(listing.id);

    const nativeChannel = (id: string) => `/commerce/channels/${id}`;
    const contentPath = (channelId: string, id = articleId) => `${nativeChannel(channelId)}/content/article/${id}`;
    const machineContent = mainPath + `/articles/${articleId}/content`;
    const contentSync = mainPath + "/content-sync";
    await authDb.project.update({ where: { id: primary.projectId }, data: { language: "en", contentLanguages: ["en", "de"] } });
    expectStatus(await machine(key.token, machineContent), 404);
    for (const [index, channelId] of channelIds.entries()) {
      expectStatus(await member(contentPath(channelId), "PUT", {
        expectedRevision: 0, data: { texts: { en: { productTitle: `Channel title ${index}` } } },
      }), 200);
      const effective = await member(contentPath(channelId) + "?locale=en");
      expectStatus(effective, 200);
      expect(effective.json().content.fields.productTitle).toBe(`Channel title ${index}`);
    }
    expectStatus(await member(contentPath(first), "PUT", {
      expectedRevision: 0, data: { texts: { en: { productTitle: "Stale" } } },
    }), 409);
    expectStatus(await member(contentPath(first), "GET", undefined, foreign), 404);
    expectStatus(await member(`${nativeChannel(second)}/content/variant-group/${groupId}`, "PUT", {
      expectedRevision: 0, data: { texts: { en: { name: "Father channel name" } } },
    }), 200);
    const inherited = await member(contentPath(second, variantId) + "?locale=en");
    expectStatus(inherited, 200);
    expect(inherited.json().content).toMatchObject({ fields: { name: "Father channel name" }, sources: { name: { source: "inherited", locale: "en" } } });
    const nativeVariant = await member(contentPath(first, variantId) + "?locale=en");
    expectStatus(nativeVariant, 200);
    expect(nativeVariant.json().content.fields.name).not.toBe("Father channel name");
    expectStatus(await member(contentPath(second, variantId), "PUT", { expectedRevision: 0, data: { texts: { en: { name: null } } } }), 200);
    expect((await member(contentPath(second, variantId) + "?locale=en")).json().content.sources.name.source).toBe("empty");
    expectStatus(await member(contentPath(second, variantId), "PUT", { expectedRevision: 1, data: { texts: {} } }), 200);
    expect((await member(contentPath(second, variantId) + "?locale=en")).json().content.fields.name).toBe("Father channel name");
    expect((await member(contentPath(second, variantId) + "?locale=de")).json().content.fields.name).not.toBe("Father channel name");

    const reportId = randomUUID();
    const taxonomyReportPath = mainPath + "/taxonomy/reports";
    const proposal = { reportId, sourceRevision: "taxonomy-1", sequence: "1", mode: "full", baseRevision: null, parts: 2 };
    const part1 = { ...proposal, part: 1, categories: [{ id: "footwear", name: "Footwear" }, { id: "boots", name: "Boots", parentId: "footwear" }] };
    const part2 = { ...proposal, part: 2, attributes: [
      { id: "length", name: "Length", kind: "measurement", unitCode: "cm", required: true, categoryIds: ["boots"] },
    ] };
    expectStatus(await machine(isolatedKey.token, taxonomyReportPath, "POST", part1), 404);
    const secondTaxonomy = `${prefix}/channels/${second}/taxonomy/reports`;
    expectStatus(await machine(isolatedKey.token, secondTaxonomy, "POST", part1), 202);
    expect((await member(`${nativeChannel(second)}/taxonomy/reports/${reportId}`)).json().received).toBe(1);
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", part2), 202);
    expectStatus(await member(`${nativeChannel(first)}/taxonomy/reports/${reportId}/decision`, "POST", { accept: true }), 409);
    expect((await machine(key.token, mainPath + "/taxonomy/categories")).json().items).toEqual([]);
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", part1), 202);
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", part1), 202);
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", { ...part1, categories: [] }), 409);
    expectStatus(await member(`${nativeChannel(first)}/taxonomy/reports/${reportId}/decision`, "POST", { accept: true }, primary, "editor"), 403);
    expectStatus(await member(`${nativeChannel(first)}/taxonomy/reports/${reportId}/decision`, "POST", { accept: true }), 200);
    expect((await machine(key.token, mainPath + "/taxonomy/categories?limit=1")).json()).toMatchObject({
      items: [{ id: "boots", parentId: "footwear" }], revision: "taxonomy-1", nextCursor: expect.any(String),
    });
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", {
      ...part1, reportId: randomUUID(), sequence: "2", sourceRevision: "outdated", mode: "delta", baseRevision: "obsolete",
    }), 409);
    const category = await catalogGroup("categories", { name: "Synthetic category", parentId: null, sortOrder: 0 });
    const mapping = `${nativeChannel(first)}/taxonomy/mappings/category`;
    expectStatus(await member(mapping, "PUT", [{ nativeId: category.id, expectedRevision: 0, data: { ids: ["boots"], primaryId: "boots" } }]), 200);

    expectStatus(await member(`${nativeChannel(first)}/content-policy`, "PUT", {
      expectedRevision: 0, enabled: true, locales: ["en"], requiredFields: ["name", "productTitle"], requireCategory: true, requireMedia: false,
    }), 200);
    const photo = await solidRaster("#4a6b80", 24, 16);
    const mediaPath = `/inventory/articles/${articleId}/media`;
    const upload = await app.inject({
      method: "POST", url: `/api/projects/${primary.projectId}${mediaPath}/upload?kind=image&role=product`,
      headers: { origin, cookie: cookies.owner, [CLIENT_IP_HEADER]: ip(), "content-type": "application/octet-stream",
        "x-file-type": "image/png", "x-file-name": "synthetic.png" },
      payload: photo.bytes,
    });
    expectStatus(upload, 201);
    const asset = upload.json().item;
    const external = await member(`${mediaPath}/${asset.id}`, "PATCH", { version: asset.version, visibility: "external" });
    expectStatus(external, 200);
    const releaseInput = { assignmentId: asset.id, versionId: asset.currentVersion.id };
    expectStatus(await member(`${nativeChannel(first)}/media-releases`, "POST", releaseInput, primary, "editor"), 403);
    const channelRelease = await member(`${nativeChannel(first)}/media-releases`, "POST", releaseInput);
    expectStatus(channelRelease, 200);
    const releaseId = channelRelease.json().id;
    const mediaUrl = `/api/v1/inventory/media/${releaseId}?articleId=${articleId}&channelId=${first}&listingId=${listing.id}`;
    expectStatus(await machine(key.token, mediaUrl), 404);
    const updateDraft = (expectedRevision: number, title: string | null, unitCode: string) => member(contentPath(first), "PUT", {
      expectedRevision, data: { texts: { en: { productTitle: title, slug: "Trail Boot" } }, categories: { ids: ["boots"], primaryId: "boots" },
        attributes: [{ id: "length", value: { kind: "measurement", number: "2", unitCode } }],
        gallery: { items: [{ releaseId, captions: { en: { altText: "Synthetic only" } } }], mainId: releaseId } },
    });
    expectStatus(await updateDraft(1, "First valid content", "kg"), 200);
    const approve = (expectedRevision: number) => member(`${nativeListings}/${listing.id}`, "PATCH", {
      expectedRevision, desiredState: "published", approveContent: true,
    });
    const approvalRevision = accepted.json().revision;
    const invalid = await approve(approvalRevision);
    expectStatus(invalid, 409);
    expect(invalid.json().error.code).toBe("COMMERCE_CONTENT_NOT_READY");
    expectStatus(await updateDraft(2, "First valid content", "m"), 200);
    const approved = await approve(approvalRevision);
    expectStatus(approved, 200);
    const published = await machine(key.token, machineContent);
    expectStatus(published, 200);
    expect(published.json()).toMatchObject({
      fields: { name: "AP06-03-BASE", productTitle: "First valid content", slug: "trail-boot" },
      taxonomyRevision: "taxonomy-1", attributes: [{ id: "length", value: { kind: "measurement", number: "200", unitCode: "cm" } }],
      readiness: { ready: true, price: "not_evaluated", inventory: "not_evaluated" }, version: 1,
    });
    expect(published.json().media).toMatchObject([{ releaseId, versionId: asset.currentVersion.id, altText: "Synthetic only", main: true }]);
    const deliveredMedia = await machine(key.token, mediaUrl);
    expectStatus(deliveredMedia, 200);
    expect(deliveredMedia.headers["content-type"]).toMatch(/^image\//);
    expectStatus(await machine(key.token, mediaUrl.replace(`channelId=${first}`, `channelId=${second}`)), 404);
    expectStatus(await machine(isolatedKey.token, mediaUrl), 404);
    const nonCommerce = await member("/api-keys", "POST", { name: "Synthetic media reader", scopes: ["inventory:media.read"] });
    expectStatus(nonCommerce, 201);
    expectStatus(await machine(nonCommerce.json().token, mediaUrl), 404);
    const publicRelease = await member(`${mediaPath}/${asset.id}/release`, "POST", {
      version: external.json().version, versionId: asset.currentVersion.id, confirmed: true, scope: "public",
    });
    expectStatus(publicRelease, 200);
    const publicUrl = `/api/v1/inventory/media/${publicRelease.json().release.id}`;
    expectStatus(await machine(nonCommerce.json().token, publicUrl), 200);
    expectStatus(await machine(key.token, `${publicUrl}?articleId=${articleId}&channelId=${first}&listingId=${listing.id}`), 404);
    expectStatus(await machine(isolatedKey.token, machineContent), 404);
    expectStatus(await updateDraft(3, null, "m"), 200);
    expectStatus(await approve(approved.json().revision), 409);
    expect((await machine(key.token, machineContent)).json()).toEqual(published.json());
    const pinnedListing = await machine(key.token, mainPath + `/listings/${listing.id}`);
    expect(pinnedListing.json().targetRevision).toBe(approved.json().targetRevision);

    const receipt = await machine(key.token, contentSync + "/snapshots", "POST", { stream: "content" });
    expectStatus(receipt, 202);
    const contentBase = receipt.json().baseCursor as string;
    const feedPage = await machine(key.token, contentSync + `/snapshots/${receipt.json().id}/items`);
    expectStatus(feedPage, 200);
    expect(feedPage.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "content", resourceId: listing.id }), expect.objectContaining({ kind: "taxonomy", resourceId: first }),
    ]));
    const retirement = { ...proposal, reportId: randomUUID(), sourceRevision: "taxonomy-2", sequence: "2", mode: "delta",
      baseRevision: "taxonomy-1", parts: 1, part: 1, removedCategoryIds: ["boots"], removedAttributeIds: ["length"] };
    expectStatus(await machine(key.token, taxonomyReportPath, "POST", retirement), 202);
    expectStatus(await member(`${nativeChannel(first)}/taxonomy/reports/${retirement.reportId}/decision`, "POST", { accept: true }), 200);
    expect((await machine(key.token, mainPath + "/taxonomy/mappings?state=invalid")).json().items).toMatchObject([{ nativeId: category.id, valid: false }]);
    expect((await machine(key.token, machineContent)).json()).toEqual(published.json());
    expectStatus(await member(`${nativeChannel(first)}/media-releases/${releaseId}`, "DELETE"), 204);
    expectStatus(await machine(key.token, mediaUrl), 404);
    expect((await machine(key.token, machineContent)).json().media).toEqual([]);
    expectStatus(await machine(nonCommerce.json().token, publicUrl), 200);
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_CONTENT", "false");
    expectStatus(await machine(key.token, machineContent), 404);
    expectStatus(await machine(key.token, mainPath + "/articles/" + articleId), 200);
    expectStatus(await machine(nonCommerce.json().token, publicUrl), 200);
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_CONTENT", "true");
    const nativeCategories = Array.from({ length: 510 }, (_, index) => ({
      id: randomUUID(), workspaceId: primary.workspaceId, projectId: primary.projectId, name: `Synthetic bulk ${index}`,
    }));
    await scoped(primary.workspaceId, primary.projectId, (tx) => tx.inventoryCategory.createMany({ data: nativeCategories }));
    const foundCategories = new Set<string>();
    let cursor: string | null = null;
    do {
      const currentPage = await member(`${nativeChannel(first)}/taxonomy/mappings?kind=category&state=missing&q=Synthetic%20bulk&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      expectStatus(currentPage, 200);
      const result = currentPage.json<{ items: { id: string }[]; nextCursor: string | null }>();
      for (const row of result.items) {
        expect(foundCategories.has(row.id)).toBe(false);
        foundCategories.add(row.id);
      }
      cursor = result.nextCursor;
    } while (cursor);
    expect(foundCategories.size).toBe(nativeCategories.length);
    const ack = await machine(key.token, sync + "/snapshots", "POST", { stream: "article-listing", schemaRevision: 1 });
    expectStatus(ack, 202);
    const { id: snapshotId, baseCursor } = ack.json();
    const snapshotUrl = sync + `/snapshots/${snapshotId}/items`;
    const firstPage = await machine(key.token, snapshotUrl + "?limit=1");
    expectStatus(firstPage, 200);
    expect(firstPage.json().items).toHaveLength(1);
    expect(firstPage.json().nextCursor).toBeTruthy();

    expectStatus(await assign([article], [first], "removed"), 200);
    expectStatus(await machine(key.token, publication, "PUT", { ...report, sequence: 3, eventRef: "after-removal" }), 404);
    expectStatus(await machine(key.token, mainPath + `/listings/${listing.id}`), 404);
    expectStatus(await machine(key.token, machineContent), 404);
    const contentDelta = await machine(key.token, contentSync + `/changes?stream=content&cursor=${contentBase}`);
    expectStatus(contentDelta, 200);
    expect(contentDelta.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "content", resourceId: listing.id, operation: "tombstone" }),
      expect.objectContaining({ kind: "taxonomy", resourceId: first, operation: "upsert" }),
      expect.objectContaining({ kind: "category", externalId: "boots", operation: "tombstone" }),
      expect.objectContaining({ kind: "attribute", externalId: "length", operation: "tombstone" }),
    ]));
    expectStatus(await machine(key.token, contentSync + "/checkpoints", "POST", {
      stream: "content", checkpointRef: "content-applied", appliedCursor: contentDelta.json().highWatermark,
    }), 200);
    const contentReconciliation = await machine(key.token, contentSync + "/reconciliations", "POST", {
      stream: "content", reconciliationRef: "content-reconciled", appliedCursor: contentDelta.json().highWatermark,
    });
    expectStatus(contentReconciliation, 202);
    expect(contentReconciliation.json().result).toMatchObject({ behind: false, needsSnapshot: false });
    const snapshotAfter = await machine(key.token, snapshotUrl);
    expectStatus(snapshotAfter, 200);
    expect(snapshotAfter.json().items.map(({ resourceId }: { resourceId: string }) => resourceId)).not.toContain(articleId);
    const changes = await machine(key.token, sync + `/changes?stream=article-listing&cursor=${baseCursor}`);
    expectStatus(changes, 200);
    expect(changes.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "article", resourceId: articleId, operation: "tombstone" }),
      expect.objectContaining({ kind: "listing", resourceId: listing.id, operation: "tombstone" }),
    ]));
    expect(changes.json().items.every((item: { payload?: object }) => item.payload === undefined)).toBe(true);
    const appliedCursor = changes.json().highWatermark;
    expectStatus(await machine(key.token, sync + "/checkpoints", "POST", { stream: "article-listing", checkpointRef: "applied", appliedCursor }), 200);
    const reconciliation = await machine(key.token, sync + "/reconciliations", "POST", { stream: "article-listing", reconciliationRef: "reconciled", appliedCursor });
    expectStatus(reconciliation, 202);
    expect(reconciliation.json().result).toMatchObject({ behind: false, needsSnapshot: false });

    // A native sales block removes exposure even when the channel assignment is still active.
    const variantRecord = await member(`/inventory/articles/${variantId}`);
    expect(variantRecord.json().master.salesEnabled).toBe(true);
    await scoped(primary.workspaceId, primary.projectId, (tx) => tx.inventoryArticle.update({
      where: { id: variantId, workspaceId: primary.workspaceId, projectId: primary.projectId },
      data: { salesEnabled: false, version: { increment: 1 } },
    }));
    expectStatus(await machine(key.token, mainPath + `/articles/${variantId}`), 404);
    const blocked = await machine(key.token, sync + `/changes?stream=article-listing&cursor=${appliedCursor}`);
    expectStatus(blocked, 200);
    expect(blocked.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ resourceId: variantId, operation: "tombstone" }),
      expect.objectContaining({ resourceId: variantListing.id, operation: "tombstone" }),
    ]));

    const inactive = await member(`/commerce/channels/${third}/status`, "POST", { status: "inactive", expectedRevision: channels[2]!.revision });
    expectStatus(inactive, 200);
    expectStatus(await assign([article], [third]), 404);
    expectStatus(await machine(key.token, `${prefix}/channels/${third}/articles`), 404);
    const unchanged = await member(`/inventory/articles/${articleId}`);
    expectStatus(unchanged, 200);
    expect(unchanged.json()).toMatchObject({ sku: "AP06-03-BASE", name: "AP06-03-BASE" });
  });

  it("publishes independent channel price revisions through real Commerce grants", async () => {
    const source = await installation("Price installation");
    const enrollment = await issue(source);
    const declared = [...capabilities, "catalog.read", "listing.read", "pricing.report"];
    const declaration = await machine(enrollment.token, prefix + "/installation/capabilities", "PUT", {
      protocolVersion: "v1", connectorVersion: "1.0", expectedRevision: source.revision, capabilities: declared,
    });
    expectStatus(declaration, 200);
    const install = declaration.json<Identity>();
    const accountResponse = await member("/commerce/accounts", "POST", {
      ...accountIdentity, externalAccountId: "price-account", installationId: install.id, name: "Synthetic key price account",
    });
    expectStatus(accountResponse, 201);
    const account = await activate("accounts", accountResponse.json<Identity>());
    const channels: Identity[] = [];
    for (const index of [1, 2, 3]) {
      const row = await member("/commerce/channels", "POST", {
        accountId: account.id, externalChannelId: `price-shop-${index}`, name: `Price shop ${index}`,
        kind: "shop", locale: "de-DE", currency: "EUR", capabilities: declared,
      });
      expectStatus(row, 201);
      channels.push(await activate("channels", row.json<Identity>()));
    }
    const taxClass = await member("/inventory/tax-classes", "POST", { code: "AP0605VAT", name: "Synthetic VAT" });
    expectStatus(taxClass, 200);
    const vat = taxClass.json<{ id: string; version: number }>();
    expectStatus(await member(`/inventory/tax-classes/${vat.id}/rates`, "POST", {
      version: vat.version, countryCode: "DE", basisPoints: 1900, effectiveFrom: "2026-01-01",
    }), 200);
    await scoped(primary.workspaceId, primary.projectId, (tx) => tx.financeIssuerRelease.create({ data: {
      id: randomUUID(), workspaceId: primary.workspaceId, projectId: primary.projectId,
      profileVersion: 1, approvedBy: primary.userId, snapshot: {
        legalName: "Synthetic issuer", address: { country: "DE", street: "Fixture Street" },
      },
    } }));
    const article = await member("/inventory/articles", "POST", {
      sku: "AP06-05-PRICE", name: "Synthetic price", baseUnitCode: "piece", activate: true, master: { taxClassId: vat.id },
    });
    expectStatus(article, 200);
    const articleId = article.json<{ id: string }>().id;
    const listed = await member("/commerce/catalog/assignments", "POST", {
      subjects: [{ kind: "article", id: articleId }], channels: channels.map(({ id }) => id), status: "active",
    });
    expectStatus(listed, 200);

    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const tomorrow = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
    const afterwards = new Date(now.getTime() + 172_800_000).toISOString().slice(0, 10);
    const dates = { validFrom: day, validUntil: null, archived: false } as const;
    const standardList = randomUUID();
    const listIds = [randomUUID(), randomUUID(), standardList];
    const ruleIds = listIds.map(() => randomUUID());
    const rule = (index: number, net: string, version: number | null) => ({
      ...dates, ruleId: ruleIds[index]!, requestId: randomUUID(), expectedVersion: version,
      scope: "list" as const, articleId, listId: listIds[index]!, currency: "EUR" as const,
      unitCode: "piece", customerId: null, groupId: null, priority: 0,
      value: {
        kind: "price" as const, net, campaign: false, combinable: false, convert: false,
        ...(index === 0 && { channelId: channels[0]!.id, tiers: [{ minimum: "5", net: "80.00" }] }),
      },
    });
    await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      for (const [index, listId] of listIds.entries()) {
        await publishPriceList(tx, primary, {
          ...dates, listId, requestId: randomUUID(), code: `AP06-05-${index}`,
          name: `Synthetic list ${index}`, currency: "EUR", standard: index === 2, expectedVersion: null,
        });
        await publishPriceRule(tx, primary, rule(index, ["89.00", "95.00", "100.00"][index]!, null), false);
      }
    });
    const listingIds: string[] = [];
    const approvals = [];
    for (const [index, channel] of channels.entries()) {
      const listing = await member("/commerce/catalog/listings", "POST", { channelId: channel.id, articleId });
      expectStatus(listing, 201);
      const { id: listingId, revision } = listing.json<Identity>();
      listingIds.push(listingId);
      expectStatus(await member(`/commerce/catalog/listings/${listingId}`, "PATCH", {
        expectedRevision: revision, desiredState: "published",
      }), 200);
      const profile = await member(`/commerce/pricing/channels/${channel.id}/profile`, "PUT", {
        expectedRevision: null, audience: "B2C", currency: "EUR", listId: index === 2 ? null : listIds[index],
        allowStandardPrice: index === 2, destinationCountry: index === 1 ? "DE" : null, requireGross: index === 1, enabled: true,
      });
      expectStatus(profile, 200);
      const { id: profileId } = profile.json<Identity>();
      const preview = await member(`/commerce/pricing/listings/${listingId}/preview?profileId=${profileId}`);
      expectStatus(preview, 200);
      const draft = preview.json();
      expect(draft.draft.unitNet).toBe(["89.00", "95.00", "100.00"][index]);
      approvals.push({ listingId, profileId, digest: draft.digest,
        expectedProfileRevision: draft.profileRevision, expectedReleaseVersion: draft.releaseVersion });
    }
    const key = await issue(install, [], { grants: channels.map(({ id: channelId }, index) => ({
      channelId, capabilities: declared, salesPriceListIds: index === 2 ? [] : [listIds[index]], allowStandardPrice: index === 2,
    })) });
    const direct = (index: number) => `${prefix}/channels/${channels[index]!.id}/listings/${listingIds[index]}/price`;
    expectStatus(await machine(key.token, direct(0)), 404);
    expectStatus(await member("/commerce/pricing/approve", "POST", { items: approvals }, primary, "editor"), 403);
    expectStatus(await member("/commerce/pricing/approve", "POST", { items: approvals }, foreign), 404);
    expectStatus(await member("/commerce/pricing/approve", "POST", { items: approvals }), 200);
    for (const index of [0, 1, 2]) {
      const released = await machine(key.token, direct(index));
      expectStatus(released, 200);
      expect(released.json()).toMatchObject({
        unitNet: ["89.00", "95.00", "100.00"][index], unitGross: index === 1 ? "113.05" : null,
        grossStatus: index === 1 ? "resolved" : "checkout_required",
      });
      expect(Object.keys(released.json())).not.toEqual(expect.arrayContaining(["floorNet", "margin", "purchasePrice", "rule"]));
    }
    const tier = await machine(key.token, direct(0) + "?quantity=5");
    expectStatus(tier, 200);
    expect(tier.json().unitNet).toBe("80.00");
    const legacy = "/api/v1/sales/commerce-pricing";
    const boundQuote = await machine(key.token, legacy + "/quote", "POST", {
      articleId, channelId: channels[0]!.id, currency: "EUR", quantity: "1", on: day,
    });
    expectStatus(boundQuote, 200);
    expect(boundQuote.json().unitNet).toBe("89.00");
    expectStatus(await machine(key.token, legacy + "/quote", "POST", {
      articleId, currency: "EUR", quantity: "1", on: day,
    }), 404);
    const path = `${prefix}/channels/${channels[0]!.id}/price-sync`;
    const snapshot = await machine(key.token, path + "/snapshots", "POST", { stream: "price", schemaRevision: 1 });
    expectStatus(snapshot, 202);
    const current = snapshot.json();
    const page = await machine(key.token, `${path}/snapshots/${current.id}/items`);
    expectStatus(page, 200);
    expect(page.json().items).toMatchObject([{ listingId: listingIds[0], kind: "price" }]);
    expectStatus(await machine(key.token, path + "/checkpoints", "POST", {
      stream: "price", appliedCursor: current.baseCursor, checkpointRef: "price-one-applied",
    }), 200);
    const reported = await machine(key.token, direct(0) + "-report", "PUT", {
      profileId: approvals[0]!.profileId, expectedPriceRevision: page.json().items[0].priceRevision,
      eventRef: "price-observed-one", sequence: 1, sourceRevision: "platform-one", observedAt: now.toISOString(),
      currency: "EUR", unit: "piece", quantity: "1", basis: "net", amount: "87.00",
    });
    expectStatus(reported, 200);
    const observed = await member(`/commerce/pricing/listings/${listingIds[0]}/preview?profileId=${approvals[0]!.profileId}`);
    expectStatus(observed, 200);
    expect(observed.json()).toMatchObject({
      syncedRevision: page.json().items[0].priceRevision, observedPrice: { amount: "87.00" },
    });


    await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      await publishPriceRule(tx, primary, rule(0, "110.00", 1), false);
      const campaign = rule(0, "70.00", null);
      await publishPriceRule(tx, primary, {
        ...campaign, ruleId: randomUUID(), validFrom: tomorrow, validUntil: tomorrow, priority: 10,
        value: { ...campaign.value, campaign: true, tiers: [] },
      }, false);
    });
    expect((await machine(key.token, direct(0))).json().unitNet).toBe("89.00");
    const first = approvals[0]!;
    expectStatus(await member("/commerce/pricing/approve", "POST", { items: [first] }), 409);
    const pending = await member(`/commerce/pricing/listings/${listingIds[0]}/preview?profileId=${first.profileId}`);
    expectStatus(pending, 200);
    const { digest, releaseVersion } = pending.json();
    expect(pending.json().draft.unitNet).toBe("110.00");
    expectStatus(await member("/commerce/pricing/approve", "POST", {
      items: [{ ...first, digest, expectedReleaseVersion: releaseVersion }],
    }), 200);
    const update = await machine(key.token, direct(0));
    expectStatus(update, 200);
    expect(update.json().unitNet).toBe("110.00");
    const delta = await machine(key.token, `${path}/changes?stream=price&cursor=${current.baseCursor}`);
    expectStatus(delta, 200);
    expect(delta.json().items).toMatchObject([{ operation: "upsert", payload: { priceRevision: update.json().priceRevision } }]);
    const projected = await member(`/commerce/pricing/listings/${listingIds[0]}/preview?profileId=${first.profileId}&on=${tomorrow}`);
    expectStatus(projected, 200);
    expect(projected.json().approved.quote.unitNet).toBe("70.00");
    const sweep = (on: string) => scoped(primary.workspaceId, primary.projectId, (tx) =>
      priceScheduler.sweep(tx, primary, new Date(on)));
    const priceHead = () => scopedRead(primary.workspaceId, primary.projectId, async (tx) =>
      (await tx.commerceSyncState.findFirst({
        where: { workspaceId: primary.workspaceId, projectId: primary.projectId, channelId: channels[0]!.id, stream: "price" },
      }))!.sourceRevision);
    const head = await priceHead();
    await sweep(tomorrow);
    expect(await priceHead()).toBe(head + 1);
    await sweep(tomorrow);
    expect(await priceHead()).toBe(head + 1);
    await sweep(afterwards);
    expect(await priceHead()).toBe(head + 2);

    const removal = await member(`/commerce/pricing/keys/${key.id}/channels/${channels[0]!.id}/grant`, "PATCH", {
      expectedRevision: 1, salesPriceListIds: [], allowStandardPrice: false,
    });
    expectStatus(removal, 200);
    expectStatus(await machine(key.token, direct(0)), 404);
    expectStatus(await machine(key.token, direct(1)), 200);

    async function inventoryRecord(path: string, value: object) {
      const result = await member("/inventory/" + path, "POST", value);
      expectStatus(result, 200);
      return result.json();
    }
    const group = await inventoryRecord("attribute-groups", { code: "PRICE_VARIANT", name: "Synthetic variant attributes" });
    const axis = await inventoryRecord("attributes", {
      code: "PRICE_SIZE", name: "Synthetic size", groupId: group.id, kind: "single", variantAxis: true,
    });
    const option = await inventoryRecord(`attributes/${axis.id}/options`, { code: "ONE", name: "One" });
    const { group: variantGroup } = await inventoryRecord("variant-groups", {
      code: "AP0605-PACK", name: "Synthetic variant group", baseUnitCode: "piece", axisIds: [axis.id],
    });
    const variantData = await inventoryRecord(`variant-groups/${variantGroup.id}/apply`, {
      version: variantGroup.version, activate: true, variants: [{ sku: "AP0605-VARIANT", optionIds: [option.id] }],
    });
    const variantId: string = variantData.variants[0].articleId;
    const variantChannel = channels[2]!.id;
    const wholesaleList = randomUUID();
    await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      await publishPriceList(tx, primary, {
        ...dates, listId: wholesaleList, requestId: randomUUID(), code: "AP0605-B2B",
        name: "Synthetic wholesale", currency: "CHF", standard: false, expectedVersion: null,
      });
      const { value, ...ruleInput } = rule(1, "74.50", null);
      await publishPriceRule(tx, primary, {
        ...ruleInput, ruleId: randomUUID(), articleId: null, variantGroupId: variantGroup.id,
        listId: wholesaleList, currency: "CHF", value,
      }, false);
      await publishVariantPricePolicy(tx, primary, variantId, {
        kind: "price", mode: "inherit", currency: "CHF", listId: wholesaleList,
        validFrom: day, requestId: randomUUID(), expectedVersion: null, reason: "Synthetic inherited CHF price",
      });
    });
    expectStatus(await member("/commerce/catalog/assignments", "POST", {
      subjects: [{ kind: "variant-group", id: variantGroup.id }], channels: [variantChannel], status: "active",
    }), 200);
    const variantListing = await member("/commerce/catalog/listings", "POST", { channelId: variantChannel, articleId: variantId });
    expectStatus(variantListing, 201);
    const variant = variantListing.json<Identity>();
    expectStatus(await member(`/commerce/catalog/listings/${variant.id}`, "PATCH", {
      expectedRevision: variant.revision, desiredState: "published",
    }), 200);
    const wholesaleProfile = await member(`/commerce/pricing/channels/${variantChannel}/profile`, "PUT", {
      expectedRevision: null, audience: "B2B", currency: "CHF", listId: wholesaleList,
      allowStandardPrice: false, destinationCountry: null, requireGross: false, enabled: true,
    });
    expectStatus(wholesaleProfile, 200);
    const variantProfileId = wholesaleProfile.json<Identity>().id;
    const variantBase = `/commerce/pricing/listings/${variant.id}`;
    const variantPreview = await member(`${variantBase}/preview?profileId=${variantProfileId}`);
    expectStatus(variantPreview, 200);
    expect(variantPreview.json().draft.unitNet).toBe("74.50");
    expectStatus(await member(`${variantBase}/approve`, "POST", {
      profileId: variantProfileId, digest: variantPreview.json().digest, expectedProfileRevision: 1, expectedReleaseVersion: null,
    }), 200);
    const wholesale = await issue(install, [], { grants: [
      { channelId: variantChannel, capabilities: declared, salesPriceListIds: [wholesaleList] },
    ] });
    const variantPrice = `${prefix}/channels/${variantChannel}/listings/${variant.id}/price?audience=B2B&currency=CHF`;
    const inherited = await machine(wholesale.token, variantPrice);
    expectStatus(inherited, 200);
    expect(inherited.json()).toMatchObject({ articleId: variantId, unitNet: "74.50", currency: "CHF", audience: "B2B" });
    expectStatus(await machine(key.token, variantPrice), 404);

    const scheduledList = randomUUID();
    await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      await publishPriceList(tx, primary, {
        ...dates, validFrom: tomorrow, listId: scheduledList, requestId: randomUUID(), code: "AP0605-FUTURE",
        name: "Synthetic future price list", currency: "GBP", standard: false, expectedVersion: null,
      });
      const scheduledRule = rule(1, "60.00", null);
      await publishPriceRule(tx, primary, {
        ...scheduledRule, ruleId: randomUUID(), validFrom: tomorrow, listId: scheduledList, currency: "GBP",
      }, false);
    });
    const futureProfile = await member(`/commerce/pricing/channels/${variantChannel}/profile`, "PUT", {
      expectedRevision: null, audience: "B2C", currency: "GBP", listId: scheduledList,
      allowStandardPrice: false, destinationCountry: null, requireGross: false, enabled: true,
    });
    expectStatus(futureProfile, 200);
    const futureProfileId = futureProfile.json<Identity>().id;
    const futureBase = `/commerce/pricing/listings/${listingIds[2]}`;
    const future = await member(`${futureBase}/preview?profileId=${futureProfileId}&on=${tomorrow}`);
    expectStatus(future, 200);
    expect(future.json().draft.unitNet).toBe("60.00");
    const planned = await member(`${futureBase}/approve`, "POST", {
      profileId: futureProfileId, digest: future.json().digest, expectedProfileRevision: 1, expectedReleaseVersion: null,
    });
    expectStatus(planned, 200);
    const target = () => scopedRead(primary.workspaceId, primary.projectId, (tx) =>
      tx.commercePriceTarget.findFirstOrThrow({ where: { id: planned.json().targetId } }));
    expect((await target()).nextChangeOn?.toISOString().slice(0, 10)).toBe(tomorrow);
    expect((await target()).effectiveRevision).toBeNull();
    await sweep(tomorrow);
    expect((await target()).effectiveRevision).not.toBeNull();
    const shared = channels.slice(0, 2).map(({ id: channelId }) => ({
      channelId, expectedRevision: null, audience: "B2C", currency: "USD", listId: null,
      allowStandardPrice: true, destinationCountry: null, requireGross: false, enabled: true,
    }));
    const savedProfiles = await member("/commerce/pricing/profiles", "PUT", { items: shared });
    expectStatus(savedProfiles, 200);
    expect(savedProfiles.json().items).toHaveLength(2);
    expectStatus(await member("/commerce/pricing/profiles", "PUT", { items: shared }), 409);
    const scaleKey = await issue(install, [], { grants: [
      { channelId: channels[0]!.id, capabilities: declared, salesPriceListIds: [listIds[0]!] },
    ] });
    const extraListings = Array.from({ length: 2_000 }, (_, index) => ({
      id: randomUUID(), externalListingId: "scale-price-" + index,
    }));
    for (let offset = 0; offset < extraListings.length; offset += 200) {
      await scoped(primary.workspaceId, primary.projectId, async tx => {
        const channel = { workspaceId: primary.workspaceId, projectId: primary.projectId, channelId: channels[0]!.id };
        const release = await tx.commercePriceRelease.findFirstOrThrow({
          where: { ...channel, listingId: listingIds[0]!, profileId: first.profileId }, orderBy: { version: "desc" },
        });
        const rows = extraListings.slice(offset, offset + 200);
        await tx.commerceListing.createMany({ data: rows.map(listing => ({
          ...channel, ...listing, articleId, desiredState: "published", externalIdentifiers: [],
        })) });
        await tx.commercePriceRelease.createMany({ data: rows.map(listing => ({
          ...channel, listingId: listing.id, profileId: first.profileId, profileRevision: release.profileRevision,
          version: 1, digest: hash([listing.id, first.profileId, release.profileRevision, release.snapshot]),
          snapshot: release.snapshot ?? {},
          approvedBy: primary.userId,
        })) });
        await tx.commercePriceTarget.createMany({ data: rows.map(listing => ({
          ...channel, listingId: listing.id, profileId: first.profileId, releaseVersion: 1,
        })) });
      });
    }
    const large = await machine(scaleKey.token, path + "/snapshots", "POST", { stream: "price", schemaRevision: 1 });
    expectStatus(large, 202);
    const receivedPrices = new Set<string>();
    let cursor: string | null = null;
    do {
      const match = "/items?limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
      const response = await machine(scaleKey.token, path + "/snapshots/" + large.json().id + match);
      expectStatus(response, 200);
      const data = response.json<{ items: { listingId: string }[]; nextCursor: string | null }>();
      for (const item of data.items) receivedPrices.add(item.listingId);
      cursor = data.nextCursor;
    } while (cursor);
    expect(receivedPrices).toEqual(new Set([listingIds[0]!, ...extraListings.map(listing => listing.id)]));
  }, 120_000);


  it("imports scoped order revisions through the machine API and native Sales draft writer", async () => {
    vi.stubEnv("ORBIT_COMMERCE_ORDER_IMPORT", "true");
    vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
    vi.stubEnv("ORBIT_CRM", "true");
    vi.stubEnv("ORBIT_LOGISTICS", "true");
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "true");
    vi.stubEnv("ORBIT_COMMERCE_ORDER_HANDOFF", "true");
    vi.stubEnv("ORBIT_ERP_WORKFLOWS", "true");
    vi.stubEnv("ORBIT_FINANCE", "true");
    const caps = ["orders.read", "orders.write", "order_retry.write", "order_mappings.read", "stock.read", "stock.consume"];
    const followUpCaps = [
      "method_reports.write", "method_reports.read", "shipping_methods.read", "payment_methods.read",
      "payments.report", "payments.read", "shipments.read", "cancellations.write", "cancellations.read",
      "returns.write", "returns.read", "refunds.report", "sync.read", "sync.report",
    ] as const;
    caps.push(...followUpCaps);
    const declared = [...caps, "fees.report", "fees.read"];
    const address = { street: "Synthetic street", houseNumber: "16", postalCode: "10115", city: "Berlin", countryCode: "DE" };
    const fixture = await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      await materializeBaseUnit(tx, primary, "piece");
      const article = await tx.inventoryArticle.create({ data: {
        ...tenant, id: randomUUID(), sku: "AP06-IMPORT", name: "Synthetic import article", unit: "piece", baseUnitCode: "piece",
      } });
      const warehouse = await tx.inventoryWarehouse.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-IMPORT", name: "Synthetic warehouse",
      } });
      const bin = await tx.inventoryStockLocation.create({ data: {
        ...tenant, id: randomUUID(), warehouseId: warehouse.id, code: "IMPORT", name: "Import stock", legacyKey: "AP06-import-bin",
      } });
      const position = await tx.financeStockItem.create({ data: {
        ...tenant, id: randomUUID(), articleId: article.id, sku: article.sku, variant: "", unit: article.unit,
        stockLocationId: bin.id, location: bin.legacyKey, onHand: 2,
      } });
      const installation = await tx.commerceInstallation.create({ data: {
        ...tenant, name: "Order intake fixture", connectorType: "fixture-order", status: "active", capabilities: declared,
      } });
      const account = await tx.commercePlatformAccount.create({ data: {
        ...tenant, installationId: installation.id, platformType: "fixture-order", providerNamespace: "fixture",
        externalAccountId: "order-intake", name: "Order fixture", status: "active",
      } });
      const sender = await tx.logisticsSenderProfile.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-IMPORT", name: "Synthetic sender", address: { name: "Synthetic sender", street: address.street, city: address.city, postalCode: address.postalCode, country: "DE" },
      } });
      const carrier = await tx.logisticsCarrier.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-IMPORT", name: "Synthetic carrier",
      } });
      const carrierAccount = await tx.logisticsCarrierAccount.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-IMPORT", name: "Synthetic carrier account", carrierId: carrier.id,
        environment: "manual", productCodes: ["standard"],
        capabilities: { tracking: false, pdfLabel: false, insurance: false },
      } });
      const shipping = await tx.logisticsShippingMethod.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-IMPORT", name: "Synthetic shipping", type: "standard",
        senderProfileId: sender.id, accountId: carrierAccount.id, productCode: "standard",
      } });
      const payment = await tx.financePaymentCondition.create({ data: {
        ...tenant, id: randomUUID(), kind: "method", code: "AP06-IMPORT", name: "Synthetic invoice",
      } });
      const channels = [];
      for (const externalChannelId of ["intake-a", "intake-b", "intake-c"]) {
        const channel = await tx.commerceChannel.create({ data: {
          ...tenant, accountId: account.id, externalChannelId, name: externalChannelId, kind: externalChannelId === "intake-c" ? "marketplace" : "shop",
          locale: "en", currency: "EUR", status: "active", capabilities: declared,
        } });
        await tx.commerceArticleAssignment.create({ data: {
          ...tenant, channelId: channel.id, subjectKind: "article", subjectId: article.id, status: "active",
        } });
        const listing = await tx.commerceListing.create({ data: {
          ...tenant, channelId: channel.id, articleId: article.id, externalIdentifiers: [],
          externalListingId: externalChannelId, desiredState: "published",
        } });
        channels.push({ channelId: channel.id, listingId: listing.id, externalChannelId });
      }
      return { installation, account, channels, shipping, payment, position, warehouse };
    });
    const [first, second, third] = fixture.channels as [typeof fixture.channels[number], typeof fixture.channels[number], typeof fixture.channels[number]];
    const grants = fixture.channels.map(({ channelId }) => ({ channelId, capabilities: caps }));
    const scopes = [commerceScopes.orderRead, commerceScopes.orderWrite, commerceScopes.orderRetry, commerceScopes.orderMappingRead,
      commerceScopes.stockRead, commerceScopes.stockConsume, commerceScopes.syncRead, commerceScopes.syncReport,
      ...followUpCaps.filter(cap => cap !== "sync.read" && cap !== "sync.report").map(cap => lifecycleScopes[cap])];
    const key = await issue(fixture.installation, [], { scopes, grants });
    const rotated = await issue(fixture.installation, [], { scopes, grants: [grants[0]] });
    const sending = (channelId: string) => `${prefix}/channels/${channelId}/orders`;
    const native = (channelId: string) => `/commerce/channels/${channelId}/orders`;
    for (const channel of fixture.channels) {
      expectStatus(await member(native(channel.channelId) + "/policy", "PUT", {
        expectedRevision: 0, enabled: true, createBusiness: true, createConsumer: true, createGuest: true,
        inventoryAuthority: channel.channelId === third.channelId ? "channel_claim" : "orbit",
      }), 200);
      expectStatus(await member(native(channel.channelId) + "/mappings", "PUT", {
        kind: "payment", externalRef: "invoice", targetId: fixture.payment.id, expectedRevision: 0,
      }), 200);
    }
    const addShipping = (channelId: string) => member(native(channelId) + "/mappings", "PUT", {
      kind: "shipping", externalRef: "delivery", targetId: fixture.shipping.id, expectedRevision: 0,
    });
    expectStatus(await addShipping(first.channelId), 200);
    expectStatus(await addShipping(second.channelId), 200);
    const order = (listingId: string): CommerceOrderImport => ({
      schemaRevision: 1, externalOrderId: "external-1", externalOrderNumber: "AP06-070001", destination: "delivery", discounts: [],
      sourceRevision: "r1", sequence: 1, orderedAt: new Date().toISOString(), currency: "EUR",
      customer: { kind: "consumer", name: "Synthetic commerce buyer", email: "intake@example.invalid", externalCustomerId: "buyer-1" },
      billingAddress: address, shippingAddress: "billing", shippingMethodRef: "delivery", paymentMethodRef: "invoice",
      shipping: { net: "0", tax: "0", gross: "0" },
      totals: { net: "10.00", tax: "1.90", gross: "11.90" },
      lines: [{ externalLineId: "external-line-1", article: { listingId }, quantity: "1", unitCode: "piece",
        unitNet: "10.00", taxBasisPoints: 1900, discounts: [], stock: [], amounts: { net: "10.00", tax: "1.90", gross: "11.90" } }],
    });
    const processOrder = async (id: string, version: number) => {
      const scope = { ...primary, userId: "worker" };
      const job = await scoped(primary.workspaceId, primary.projectId, async (tx) => {
        const queued = await tx.entity.findFirstOrThrow({ where: {
          kind: "jobs", data: { path: ["idempotencyKey"], equals: `commerce-order:${id}:${version}` },
        } });
        return update(tx, scope, queued, {
          ...data(queued), status: "running", attempts: 1, worker: "ap06-07-integration",
          leaseUntil: new Date(Date.now() + 120_000).toISOString(),
        });
      });
      const context = { scope, jobId: job.id, job: data(job), executionMode: "test" as const };
      await Promise.all([commerceOrderJob.handler(context), commerceOrderJob.handler(context)]);
    };
    const submit = (channel: typeof first, body = order(channel.listingId), token = key.token) =>
      machine(token, sending(channel.channelId) + "/imports", "POST", body);
    const status = (channel: typeof first, id: string, token = key.token) =>
      machine(token, sending(channel.channelId) + "/imports/" + id);

    async function queueSimulated<T>(
      channel: typeof first, type: Channel["type"], role: "stockAndIntake" | "followUp",
      path: string, payload: object, token = key.token,
    ) {
      endpoint ??= await app.listen({ host: "127.0.0.1", port: 0 });
      const folder = mkdtempSync(join(tmpdir(), "orbit-ap0610-scenario-"));
      const store = new Store(join(folder, "connector.sqlite"));
      const variable = "ORBIT_AP0610_COMMERCE_FIXTURE_KEY";
      vi.stubEnv(variable, token);
      try {
        const connector = new Connector(store, endpoint, {
          project: primary.projectId, installationId: fixture.installation.id,
          channelId: channel.channelId, externalChannelId: channel.externalChannelId, type,
          keys: { stockAndIntake: variable, followUp: variable },
        });
        connector.enqueue({ id: randomUUID(), method: "POST", role, path, body: JSON.parse(JSON.stringify(payload)) });
        const [result] = await connector.drain();
        expect(result?.response).toBeTruthy();
        return result!.response as T;
      } finally {
        store.close();
        rmSync(folder, { recursive: true, force: true });
      }
    }

    const draftInput = order(first.listingId);
    vi.stubEnv("ORBIT_COMMERCE_ORDER_IMPORT", "false");
    expectStatus(await submit(first, draftInput), 404);
    vi.stubEnv("ORBIT_COMMERCE_ORDER_IMPORT", "true");
    const [accepted, replay] = await Promise.all([submit(first, draftInput), submit(first, draftInput, rotated.token)]);
    expectStatus(accepted, 202);
    expectStatus(replay, 202);
    const receipt = replay.json();
    expect(receipt.id).toBe(accepted.json().id);
    const latest = (await status(first, receipt.id)).json();
    await processOrder(receipt.id, latest.version);
    const drafted = await status(first, receipt.id);
    expectStatus(drafted, 200);
    expect(drafted.json(), JSON.stringify(drafted.json().issues)).toMatchObject({ status: "draft_created" });
    const { orderId, reviewId } = drafted.json();
    expect(orderId).toBeTruthy();
    expect(reviewId).toBeTruthy();

    const partner = await scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const imported = await tx.commerceOrderImport.findUniqueOrThrow({ where: { id: receipt.orderRef } });
      return tx.salesCustomerProfile.findUniqueOrThrow({ where: { id: imported.customerId! } });
    });
    const context = `/commerce/partners/${partner.partnerId}/customer-context`;
    const historyPath = `/finance/sales/partners/${partner.partnerId}/history`;
    const record = (id: string) => `/finance/sales/records/order/${id}`;
    const firstSource = { origin: "shop", externalOrderNumber: draftInput.externalOrderNumber,
      channelId: first.channelId, channelName: first.externalChannelId };
    const identities = await member(context + "?kind=identities");
    expectStatus(identities, 200);
    expect(identities.headers["cache-control"]).toBe("private, no-store");
    expect(identities.json()).toMatchObject({
      items: [{ externalCustomerId: "buyer-1", account: {
        id: fixture.account.id, name: "Order fixture", platformType: "fixture-order", status: "active",
      } }], next: null,
    });
    expect(identities.json().items[0].account).not.toHaveProperty("externalAccountId");
    const channels = await member(context + "?kind=channels");
    expectStatus(channels, 200);
    expect(channels.json().items.map((item: Identity) => item.id)).toEqual([first.channelId]);

    const draftHistory = await member(historyPath + "?kind=order&origin=shop");
    expectStatus(draftHistory, 200);
    expect(draftHistory.json().items).toMatchObject([{ id: orderId, state: "draft", commerce: firstSource }]);
    const draftRecord = await member(record(orderId));
    expectStatus(draftRecord, 200);
    expect(draftRecord.json()).toMatchObject({ id: orderId, state: "draft", commerce: firstSource });

    expectStatus(await member(context + "?kind=identities", "GET", undefined, foreign), 404);
    expectStatus(await member(historyPath + "?kind=order", "GET", undefined, foreign), 404);
    expectStatus(await member(record(orderId), "GET", undefined, foreign), 404);
    expectStatus(await machine(key.token, `/api/projects/${primary.projectId}${context}?kind=identities`), 401);
    const sibling = await authDb.project.create({
      data: { workspaceId: primary.workspaceId, name: "Synthetic sibling project" },
    });
    await scoped(primary.workspaceId, sibling.id, (tx) => tx.projectModule.createMany({
      data: ["commerce", "crm", "sales"].map((moduleId) => ({
        workspaceId: primary.workspaceId, projectId: sibling.id, moduleId, moduleVersion: "1.0.0", enabled: true,
      })),
    }));
    const siblingScope = { ...primary, projectId: sibling.id };
    expectStatus(await member(context + "?kind=channels", "GET", undefined, siblingScope), 404);
    expectStatus(await member(record(orderId), "GET", undefined, siblingScope), 404);

    vi.stubEnv("ORBIT_COMMERCE_ORDER_IMPORT", "false");
    expectStatus(await member(context + "?kind=identities"), 200);
    expect((await member(record(orderId))).json()).toMatchObject({ commerce: firstSource });
    vi.stubEnv("ORBIT_COMMERCE_ORDER_IMPORT", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    const editorScope = { workspaceId: primary.workspaceId, projectId: primary.projectId, userId: users[1]! };
    await authDb.projectMemberModuleRole.create({
      data: { ...editorScope, moduleId: "commerce", role: "none" },
    });
    const salesOnly = await member(historyPath + "?kind=order", "GET", undefined, primary, "editor");
    expectStatus(salesOnly, 200);
    expect(salesOnly.json().items).toMatchObject([{ id: orderId }]);
    expect(salesOnly.json().items[0]).not.toHaveProperty("commerce");
    const deniedFilter = await member(historyPath + "?kind=order&externalOrderNumber=AP06-07", "GET", undefined, primary, "editor");
    expectStatus(deniedFilter, 403);
    const deniedContext = await member(context + "?kind=identities", "GET", undefined, primary, "editor");
    expectStatus(deniedContext, 404);
    expect((await member(record(orderId), "GET", undefined, primary, "editor")).json()).not.toHaveProperty("commerce");
    await authDb.projectMemberModuleRole.deleteMany({ where: { ...editorScope, moduleId: "commerce" } });

    expectStatus(await status(second, receipt.id), 404);
    expectStatus(await submit(second, order(second.listingId), rotated.token), 404);
    expectStatus(await submit(first, { ...draftInput, externalOrderNumber: "changed-without-new-revision" }), 409);

    const editedDraft = await scoped(primary.workspaceId, primary.projectId, tx => tx.financeSaleOrder.update({
      where: { id: orderId }, data: { version: { increment: 1 } }, select: { version: true },
    }));
    const revised = await submit(first, { ...draftInput, sourceRevision: "r2", sequence: 2 });
    expectStatus(revised, 202);
    const duringRevision = await member(record(orderId));
    expectStatus(duringRevision, 200);
    expect(duringRevision.json()).toMatchObject({
      id: orderId, commerce: { ...firstSource, externalOrderNumber: null },
    });
    const virtualNumber = await member(historyPath + "?kind=order&externalOrderNumber=AP06-070001");
    expectStatus(virtualNumber, 200);
    expect(virtualNumber.json().items).toEqual([]);
    await processOrder(revised.json().id, revised.json().version);
    const conflicted = (await status(first, revised.json().id)).json();
    expect(conflicted).toMatchObject({ status: "needs_review", issues: [{ code: "COMMERCE_ORDER_NATIVE_DRAFT_CHANGED" }] });
    const retryConflict = native(first.channelId) + "/imports/" + conflicted.id + "/retry";
    expectStatus(await member(retryConflict, "POST", {
      expectedVersion: conflicted.version, replaceDraftVersion: editedDraft.version - 1,
    }), 409);
    const confirmed = await member(retryConflict, "POST", {
      expectedVersion: conflicted.version, replaceDraftVersion: editedDraft.version,
    });
    expectStatus(confirmed, 200);
    await processOrder(confirmed.json().id, confirmed.json().version);
    const latestDraft = await status(first, revised.json().id);
    expect(latestDraft.json(), JSON.stringify(latestDraft.json().issues)).toMatchObject({ orderId, reviewId, status: "draft_created" });
    expect((await status(first, receipt.id)).json().status).toBe("superseded");
    expectStatus(await submit(first, { ...draftInput, sourceRevision: "late-r1" }), 409);

    const queueReceipt = await queueSimulated<{ id: string; version: number; orderRef: string }>(
      second, "b2c", "stockAndIntake", "/orders/imports", order(second.listingId),
    );
    await processOrder(queueReceipt.id, queueReceipt.version);
    expect((await status(second, queueReceipt.id)).json()).toMatchObject({ status: "draft_created", orderId: expect.any(String) });
    expect(queueReceipt.orderRef).not.toBe(receipt.orderRef);
    const secondOrderId = (await status(second, queueReceipt.id)).json().orderId;
    const search = new URLSearchParams({ kind: "all", externalOrderNumber: "ap06-070001", limit: "1" });
    const firstPage = await member(historyPath + "?" + search);
    expectStatus(firstPage, 200);
    const { items: firstItems, next } = firstPage.json();
    expect(firstItems).toHaveLength(1);
    expect(next.kind).toBe("order");
    search.set("afterCreatedAt", next.createdAt);
    search.set("afterId", next.id);
    search.set("afterKind", next.kind);
    const secondPage = await member(historyPath + "?" + search);
    expectStatus(secondPage, 200);
    expect(secondPage.json().next).toBeNull();
    expect(new Set([firstItems[0].id, secondPage.json().items[0].id])).toEqual(new Set([orderId, secondOrderId]));
    const oneChannel = await member(historyPath + `?kind=all&channelId=${first.channelId}`);
    expect(oneChannel.json().items).toMatchObject([{ id: orderId, commerce: firstSource }]);


    const candidateOrder = order(first.listingId);
    candidateOrder.externalOrderId = "external-2";
    candidateOrder.customer.externalCustomerId = "buyer-2";
    const voucher = { kind: "voucher" as const, reference: "WELCOME", net: "1.00" };
    candidateOrder.discounts = [voucher];
    candidateOrder.lines[0]!.discounts = [voucher];
    candidateOrder.lines[0]!.amounts = candidateOrder.totals = { net: "9.00", tax: "1.71", gross: "10.71" };
    const unresolved = await submit(first, candidateOrder);
    expectStatus(unresolved, 202);
    await processOrder(unresolved.json().id, unresolved.json().version);
    const stuck = (await status(first, unresolved.json().id)).json();
    expect(stuck).toMatchObject({ status: "needs_review", issues: [{ code: "COMMERCE_CUSTOMER_MATCH_REVIEW_REQUIRED" }] });
    const importClarifications = await member(`/commerce/worklists/clarifications?source=import&channelId=${first.channelId}`);
    expectStatus(importClarifications, 200);
    expect(importClarifications.json().items).toMatchObject([{
      receiptId: stuck.id, source: "import", status: "needs_review", reason: "COMMERCE_CUSTOMER_MATCH_REVIEW_REQUIRED",
    }]);
    const exactImport = await member(`/commerce/order-imports?receiptId=${stuck.id}`);
    expectStatus(exactImport, 200);
    expect(exactImport.json().items).toMatchObject([{ id: stuck.id }]);
    const suggestions = await member(native(first.channelId) + "/" + stuck.orderRef + "/customer-clarification");
    expectStatus(suggestions, 200);
    expect(suggestions.json()).toMatchObject({ externalRef: "buyer-2", candidates: [{ name: draftInput.customer.name }] });
    const targetId = suggestions.json().candidates[0].id;
    expectStatus(await member(native(first.channelId) + "/mappings", "PUT", {
      kind: "customer", externalRef: "buyer-2", targetId, expectedRevision: 0,
    }), 200);
    await scoped(primary.workspaceId, primary.projectId, (tx) => tx.commerceOrderImport.update({
      where: { id: stuck.orderRef }, data: { customerId: targetId },
    }));
    const beforeDraft = await member(historyPath + "?kind=order&origin=shop");
    expectStatus(beforeDraft, 200);
    expect(beforeDraft.json().items.map((item: Identity) => item.id)).not.toContain(stuck.orderRef);
    const pagedIdentities = await member(context + "?kind=identities&limit=1");
    expectStatus(pagedIdentities, 200);
    const { next: identityCursor, items: [identity] } = pagedIdentities.json();
    expect(identityCursor).toBe(identity.id);
    const moreIdentities = await member(context + `?kind=identities&limit=1&after=${identityCursor}`);
    expectStatus(moreIdentities, 200);
    expect(moreIdentities.json().next).toBeNull();
    expect(new Set([identity.externalCustomerId, moreIdentities.json().items[0].externalCustomerId]))
      .toEqual(new Set(["buyer-1", "buyer-2"]));
    const queued = await member(native(first.channelId) + "/imports/" + stuck.id + "/retry", "POST", { expectedVersion: stuck.version });
    expectStatus(queued, 200);
    await processOrder(queued.json().id, queued.json().version);
    const voucherDraft = (await status(first, stuck.id)).json();
    expect(voucherDraft).toMatchObject({ status: "draft_created" });
    const afterDraft = await member(historyPath + `?kind=order&channelId=${first.channelId}`);
    expectStatus(afterDraft, 200);
    expect(afterDraft.json().items.map((item: Identity) => item.id).sort()).toEqual([orderId, voucherDraft.orderId].sort());

    await scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const row = await tx.financeSaleOrder.findUniqueOrThrow({ where: { id: voucherDraft.orderId } });
      expect(row.draftSnapshot).toMatchObject({ customerId: targetId,
        lines: [{ unitNet: "10.00", discountBasisPoints: 1000, effectiveUnitNet: "9.00" }],
      });
    });

    const stockHref = `/commerce/channels/${third.channelId}/stock`;
    const availability = await member(`${stockHref}/availability?${new URLSearchParams({ listingId: third.listingId, warehouseId: fixture.warehouse.id })}`);
    expectStatus(availability, 200);
    const allocation = await member(`${stockHref}/allocations`, "POST", {
      listingId: third.listingId, warehouseId: fixture.warehouse.id, expectedStockRevision: availability.json().stockRevision,
      quantity: 1, unitCode: "piece", requestRef: randomUUID(),
    });
    expectStatus(allocation, 201);
    const connectorStock = `${prefix}/channels/${third.channelId}/stock`;
    const consumption = {
      allocationId: allocation.json().id, expectedRevision: allocation.json().revision, requestRef: randomUUID(),
      externalOrderId: "external-1", externalLineId: "external-line-1", quantity: 1, unitCode: "piece", sequence: 1,
      occurredAt: new Date().toISOString(),
    };
    const stockReceipt = await machine(key.token, `${connectorStock}/consumptions`, "POST", consumption);
    expectStatus(stockReceipt, 200);
    const guest = order(third.listingId);
    guest.customer = { kind: "guest", name: "Synthetic guest", email: "guest@example.invalid" };
    guest.lines[0]!.stock = [{
      allocationId: consumption.allocationId, receiptId: stockReceipt.json().id, receiptRevision: stockReceipt.json().revision,
    }];
    const reviewable = await queueSimulated<{ id: string; version: number; orderRef: string }>(
      third, "marketplace", "stockAndIntake", "/orders/imports", guest,
    );
    await processOrder(reviewable.id, reviewable.version);
    expect((await status(third, reviewable.id)).json()).toMatchObject({
      status: "needs_review", issues: [{ code: "COMMERCE_ORDER_SHIPPING_UNMAPPED" }], orderId: null,
    });
    expectStatus(await addShipping(third.channelId), 200);
    const retry = await member(native(third.channelId) + "/imports/" + reviewable.id + "/retry", "POST", {
      expectedVersion: reviewable.version,
    });
    expectStatus(retry, 200);
    await processOrder(retry.json().id, retry.json().version);
    expect((await status(third, reviewable.id)).json()).toMatchObject({ status: "draft_created" });

    const guestOrder = (await status(third, reviewable.id)).json();
    const stockState = () => scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const row = await tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.position.id } });
      const [bound] = await tx.$queryRaw<{ quantity: bigint }[]>`
        SELECT inventory_channel_bound(${primary.workspaceId}::uuid, ${primary.projectId}::uuid, ${fixture.position.id}::uuid) AS quantity
      `;
      return { onHand: row.onHand, reserved: row.reserved, bound: Number(bound!.quantity) };
    });
    expect(await stockState()).toEqual({ onHand: 2, reserved: 0, bound: 1 });
    const policies = "/finance/sales/reservation-policies";
    expectStatus(await member(policies, "POST", {
      revision: 0, priority: 10, active: true,
      definition: { name: "Synthetic native expiry", mode: "duration", hours: 1, match: {} },
    }), 200);
    const automation = await member(policies);
    expectStatus(automation, 200);
    expectStatus(await member(policies, "PUT", { enabled: true, version: automation.json().version }), 200);
    const future = new Date(Date.now() + 2 * 3_600_000);
    const worker: Scope = { ...primary, userId: "worker", role: "owner" };
    await expireNativeSalesReservations(worker, future);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 0, bound: 1 });
    const rules = "/finance/sales/order-review-rules";
    const rule = await member(rules, "POST", {
      scope: { kind: "project" }, expectedVersion: 0,
      conditions: { mode: "automatic", stock: "full", payments: [{ methodId: fixture.payment.id, kind: "invoice" }] },
    });
    expectStatus(rule, 200);
    expectStatus(await member(`${rules}/${rule.json().id}/publish`, "POST", { expectedVersion: rule.json().version }), 200);
    const reviewPath = `/finance/sales/order-reviews/${guestOrder.reviewId}`;
    const pending = await member(reviewPath);
    expectStatus(pending, 200);
    const release = { expectedVersion: pending.json().version, reason: "Synthetic operator accepted source terms" };
    vi.stubEnv("ORBIT_COMMERCE_ORDER_HANDOFF", "false");
    const handoffOff = await member(`${reviewPath}/release`, "POST", release);
    expectStatus(handoffOff, 409);
    expect(handoffOff.json().error.code).toBe("COMMERCE_ORDER_HANDOFF_REQUIRED");
    expect(await stockState()).toEqual({ onHand: 2, reserved: 0, bound: 1 });
    vi.stubEnv("ORBIT_COMMERCE_ORDER_HANDOFF", "true");
    const released = await member(`${reviewPath}/release`, "POST", release);
    expectStatus(released, 200);
    expect(released.json()).toMatchObject({ status: "released", commerce: { reservationStatus: "bound" } });
    expectStatus(await member(`${reviewPath}/release`, "POST", release), 200);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 1, bound: 0 });
    const nativeStock = await machine(key.token, `${connectorStock}/reservations/${stockReceipt.json().id}`);
    expectStatus(nativeStock, 200);
    await expireNativeSalesReservations(worker, future);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 1, bound: 0 });
    expect(nativeStock.json()).toMatchObject({ handoffStatus: "native_bound", revision: stockReceipt.json().revision });
    expectStatus(await submit(third, { ...guest, sourceRevision: "r2", sequence: 2 }), 409);
    const cancelled = await machine(key.token, `${connectorStock}/consumptions`, "POST", {
      ...consumption, requestRef: randomUUID(), expectedRevision: stockReceipt.json().revision + 1,
      cancelOfRef: consumption.requestRef, sequence: 2,
    });
    expectStatus(cancelled, 409);
    expect(cancelled.json().error.code).toBe("COMMERCE_ORDER_NATIVE_RESERVATION_CHANGED");

    const review = await member("/finance/sales/order-reviews/" + reviewId);
    expectStatus(review, 200);
    expect(review.json()).toMatchObject({
      orderId, commerce: { externalOrderNumber: draftInput.externalOrderNumber, channelName: first.externalChannelId, reservationStatus: "native" },
    });
    await scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const row = await tx.financeSaleOrder.findUniqueOrThrow({ where: { id: orderId } });
      expect(row.draftSnapshot).toMatchObject({ lines: [{ unitNet: "10.00", taxBasisPoints: 1900 }] });
      expect(await tx.financeSaleLine.count({ where: { orderId } })).toBe(0);
    });
    const nativeRelease = await member("/finance/sales/order-reviews/" + reviewId + "/release", "POST", {
      expectedVersion: review.json().version, reason: "Synthetic operator accepted source terms",
    });
    expectStatus(nativeRelease, 200);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 2, bound: 0 });
    const releasedHistory = await member(historyPath + `?kind=order&channelId=${first.channelId}`);
    expectStatus(releasedHistory, 200);
    expect(releasedHistory.json().items.filter((item: Identity) => item.id === orderId))
      .toMatchObject([{ id: orderId, reference: expect.stringMatching(/^ORD-/), state: "open", commerce: firstSource }]);
    const releasedRecord = await member(record(orderId));
    expectStatus(releasedRecord, 200);
    expect(releasedRecord.json()).toMatchObject({ id: orderId, commerce: firstSource });

    const guestProfile = await scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const head = await tx.commerceOrderImport.findUniqueOrThrow({ where: { id: reviewable.orderRef } });
      return tx.salesCustomerProfile.findUniqueOrThrow({ where: { id: head.customerId! } });
    });
    const guestContext = `/commerce/partners/${guestProfile.partnerId}/customer-context`;
    expect((await member(guestContext + "?kind=identities")).json()).toEqual({ items: [], next: null });
    expect((await member(guestContext + "?kind=channels")).json().items).toMatchObject([{ id: third.channelId }]);

    await scopedRead(primary.workspaceId, primary.projectId, async (tx) => {
      const head = await tx.commerceOrderImport.findUniqueOrThrow({ where: { id: receipt.orderRef } });
      expect(await tx.commerceCustomerIdentity.count({ where: { accountId: fixture.account.id, externalRef: "buyer-1" } })).toBe(1);
      expect(await tx.financeSaleOrder.count({ where: { draftRequestId: receipt.orderRef } })).toBe(1);
      expect(await tx.financeSaleLine.count({ where: { orderId } })).toBe(1);
      expect(await tx.commerceOrderLineLink.count({ where: { importId: head.id } })).toBe(1);
      const nativeLine = await tx.financeSaleLine.findFirstOrThrow({ where: { orderId } });
      expect(nativeLine.unitNet).toBe("10.00");
      expect(nativeLine.taxBasisPoints).toBe(1900);
      const events = await tx.domainEvent.findMany({
        where: { subjectId: { in: [orderId, reviewId, guestOrder.orderId, guestOrder.reviewId] },
          type: { in: ["sales.erp_order_created.v1", "sales.erp_order_imported.v1", "sales.erp_order_released.v1"] },
        },
        select: { subjectId: true, type: true, actorKind: true },
      });
      expect(events.filter(event => event.type === "sales.erp_order_imported.v1")).toHaveLength(2);
      expect(events.filter(event => event.type === "sales.erp_order_created.v1" && event.actorKind === "system")).toHaveLength(2);
      expect(events.filter(event => event.type === "sales.erp_order_released.v1")).toEqual(expect.arrayContaining([
        { subjectId: guestOrder.orderId, type: "sales.erp_order_released.v1", actorKind: "user" },
        { subjectId: orderId, type: "sales.erp_order_released.v1", actorKind: "user" },
      ]));
    });

    const path = (channelId: string) => `${prefix}/channels/${channelId}`;
    const ownerPath = (channelId: string) => `/commerce/channels/${channelId}/lifecycle`;
    const incoming = {
      externalRef: "detected-express", sourceRevision: "shipping-v1", sequence: 1,
      occurredAt: new Date().toISOString(), method: "shipping", name: "Synthetic express", available: true,
    };
    const business = await queueSimulated<{ id: string; version: number }>(
      first, "b2b", "stockAndIntake", "/orders/imports", {
        ...order(first.listingId), externalOrderId: "business-order-1", externalOrderNumber: "AP0610-B2B",
        customer: { kind: "business", externalCustomerId: "business-account-1", name: "Synthetic company contact",
          companyName: "Synthetic wholesaler", email: "wholesale@example.invalid" },
      },
    );
    await processOrder(business.id, business.version);
    expect((await status(first, business.id)).json()).toMatchObject({ status: "draft_created", orderId: expect.any(String) });
    vi.stubEnv("ORBIT_COMMERCE_ORDER_LIFECYCLE", "false");
    expectStatus(await machine(key.token, path(first.channelId) + "/method-reports", "POST", incoming), 404);
    vi.stubEnv("ORBIT_COMMERCE_ORDER_LIFECYCLE", "true");
    const proposed = await machine(key.token, path(first.channelId) + "/method-reports", "POST", incoming);
    expectStatus(proposed, 202);
    expect(proposed.json()).toMatchObject({ status: "needs_review", issueCode: "COMMERCE_METHOD_APPROVAL_REQUIRED" });
    const secondProposal = await machine(key.token, path(first.channelId) + "/method-reports", "POST", {
      ...incoming, externalRef: "detected-standard",
    });
    expectStatus(secondProposal, 202);
    const queuePath = `/commerce/worklists/clarifications?source=lifecycle&channelId=${first.channelId}&limit=1&sort=reference&direction=asc`;
    const firstClarificationPage = await member(queuePath);
    expectStatus(firstClarificationPage, 200);
    expect(firstClarificationPage.json().items).toMatchObject([{ receiptId: proposed.json().id }]);
    expect(firstClarificationPage.json().nextCursor).toBeTruthy();
    const nextClarificationPage = await member(`${queuePath}&cursor=${encodeURIComponent(firstClarificationPage.json().nextCursor)}`);
    expectStatus(nextClarificationPage, 200);
    expect(nextClarificationPage.json().items).toMatchObject([{ receiptId: secondProposal.json().id }]);
    expect(nextClarificationPage.json().nextCursor).toBeNull();
    const filteredPage = await member(`${queuePath}&q=detected-standard`);
    expectStatus(filteredPage, 200);
    expect(filteredPage.json().items).toMatchObject([{ receiptId: secondProposal.json().id }]);
    const lifecycleClarifications = await member(`/commerce/worklists/clarifications?source=lifecycle&channelId=${first.channelId}`);
    expectStatus(lifecycleClarifications, 200);
    expect(lifecycleClarifications.json().items).toMatchObject([{
      receiptId: expect.any(String), source: "lifecycle", kind: "method", status: "needs_review",
    }, {
      receiptId: expect.any(String), source: "lifecycle", kind: "method", status: "needs_review",
    }]);
    const clarificationWidget = await member("/commerce/dashboard/clarifications");
    expectStatus(clarificationWidget, 200);
    expect(clarificationWidget.json().items[0].value).toBeGreaterThanOrEqual(1);
    const foreignClarifications = await member(`/commerce/worklists/clarifications?channelId=${first.channelId}`, "GET", undefined, foreign);
    expectStatus(foreignClarifications, 200);
    expect(foreignClarifications.json().items).toEqual([]);
    const detectAgain = await machine(rotated.token, path(first.channelId) + "/method-reports", "POST", incoming);
    expectStatus(detectAgain, 202);
    expect(detectAgain.json().id).toBe(proposed.json().id);
    const approved = await member(ownerPath(first.channelId) + "/methods/shipping/detected-express", "PUT", {
      expectedRevision: 0, targetId: fixture.shipping.id, receiptId: proposed.json().id, standard: true,
    });
    expectStatus(approved, 200);
    expect(approved.json()).toMatchObject({ active: true, version: 1, standard: true });
    const currentClarifications = await member(`/commerce/worklists/clarifications?source=lifecycle&channelId=${first.channelId}`);
    expectStatus(currentClarifications, 200);
    expect(currentClarifications.json().items).not.toEqual(expect.arrayContaining([expect.objectContaining({ receiptId: proposed.json().id })]));

    const alternateMethods = await scoped(primary.workspaceId, primary.projectId, async tx => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      const shipping = await tx.logisticsShippingMethod.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-ALTERNATE", name: "Synthetic alternate shipping", type: "standard",
        senderProfileId: fixture.shipping.senderProfileId, accountId: fixture.shipping.accountId, productCode: "standard",
      } });
      const payment = await tx.financePaymentCondition.create({ data: {
        ...tenant, id: randomUUID(), kind: "method", code: "AP06-ALTERNATE", name: "Synthetic alternate payment",
      } });
      return { shipping, payment };
    });
    for (const [kind, ref, targetId] of [
      ["shipping", "delivery", alternateMethods.shipping.id],
      ["payment", "invoice", alternateMethods.payment.id],
    ] as const) {
      expectStatus(await member(ownerPath(second.channelId) + `/methods/${kind}/${ref}`, "PUT", {
        expectedRevision: 1, targetId, standard: true,
      }), 200);
      const mapped = await machine(key.token, path(second.channelId) + `/${kind}-method-mappings`);
      expectStatus(mapped, 200);
      expect(mapped.json()).toContainEqual(expect.objectContaining({ externalRef: ref, targetId, version: 2, active: true }));
    }
    const methodReceipt = await machine(key.token, path(first.channelId) + "/method-reports/" + proposed.json().id);
    expectStatus(methodReceipt, 200);
    expect(methodReceipt.json().receipt.status).toBe("applied");
    const otherMappings = await machine(key.token, path(second.channelId) + "/shipping-method-mappings");
    expectStatus(otherMappings, 200);
    expect(otherMappings.json()).not.toEqual(expect.arrayContaining([expect.objectContaining({ externalRef: incoming.externalRef })]));
    const otherMethod = await machine(key.token, path(second.channelId) + "/method-reports/" + proposed.json().id);
    expectStatus(otherMethod, 404);

    const facts = {
      externalRef: "payment-1", sourceRevision: "payment-v1", sequence: 1, occurredAt: incoming.occurredAt,
      status: "paid", orderRef: receipt.orderRef, amount: "11.90", currency: "EUR", methodRef: "invoice",
    };
    const [paymentFirst, paymentReplay] = await Promise.all([
      machine(key.token, path(first.channelId) + "/payment-evidence", "POST", facts),
      machine(rotated.token, path(first.channelId) + "/payment-evidence", "POST", facts),
    ]);
    expectStatus(paymentFirst, 202);
    expectStatus(paymentReplay, 202);
    expect(paymentFirst.json().id).toBe(paymentReplay.json().id);
    expectStatus(await machine(key.token, path(first.channelId) + "/payment-evidence", "POST", { ...facts, amount: "12.90" }), 409);
    expectStatus(await machine(key.token, path(first.channelId) + "/payment-evidence", "POST", {
      ...facts, sourceRevision: "payment-gap", sequence: 3,
    }), 409);
    expectStatus(await machine(key.token, path(second.channelId) + "/payment-evidence", "POST", facts), 404);
    const paymentStatus = await machine(key.token, path(first.channelId) + `/orders/${receipt.orderRef}/payment-status`);
    expectStatus(paymentStatus, 200);
    expect(paymentStatus.json().items).toHaveLength(1);
    expect(paymentStatus.json().items[0]).toMatchObject({ reportedStatus: "paid", nativeStatus: null, amount: "11.90" });
    const decision = { expectedVersion: 1, confirmed: true, reason: "Synthetic finance review", outcome: "confirm", nativeRef: randomUUID() };
    expectStatus(await member(ownerPath(first.channelId) + `/receipts/${paymentFirst.json().id}/decision`, "POST", decision, primary, "editor"), 403);
    expectStatus(await member(ownerPath(first.channelId) + `/receipts/${paymentFirst.json().id}/decision`, "POST", decision), 409);

    const sync = path(first.channelId) + "/lifecycle-sync/payments";
    const baseline = await machine(key.token, sync + "/snapshots", "POST", { schemaRevision: 1 });
    expectStatus(baseline, 201);
    const snapshot = await machine(key.token, sync + `/snapshots/${baseline.json().id}/items`);
    expectStatus(snapshot, 200);
    expect(snapshot.json().items).toHaveLength(1);
    const revisedPayment = await machine(rotated.token, path(first.channelId) + "/payment-evidence", "POST", {
      ...facts, status: "reversed", sourceRevision: "payment-v2", sequence: 2,
    });
    expectStatus(revisedPayment, 202);
    expect(revisedPayment.json().objectRef).toBe(paymentFirst.json().objectRef);
    expectStatus(await machine(key.token, path(first.channelId) + "/payment-evidence", "POST", {
      ...facts, sourceRevision: "payment-stale", sequence: 3, occurredAt: "2020-01-01T00:00:00Z",
    }), 409);
    const page = await machine(key.token, sync + `/changes?cursor=${baseline.json().baseCursor}`);
    expectStatus(page, 200);
    expect(page.json().items).toHaveLength(1);
    expect(page.json().items[0].payload.data.reportedStatus).toBe("reversed");

    const guestVersion = await scopedRead(primary.workspaceId, primary.projectId, tx => tx.financeSaleOrder.findUniqueOrThrow({
      where: { id: guestOrder.orderId }, select: { version: true },
    }));
    const cancellation = await machine(key.token, path(third.channelId) + "/cancellation-requests", "POST", {
      externalRef: "cancel-transferred-1", sourceRevision: "cancel-v1", sequence: 1, occurredAt: incoming.occurredAt,
      orderRef: guestOrder.orderRef, reason: "Synthetic cancellation",
    });
    expectStatus(cancellation, 202);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 2, bound: 0 });
    const cancelPath = ownerPath(third.channelId) + `/receipts/${cancellation.json().id}/decision`;
    const cancelDecision = {
      expectedVersion: 1, expectedOrderVersion: guestVersion.version, confirmed: true, reason: "Native Sales approval", outcome: "confirm",
    };
    expectStatus(await member(cancelPath, "POST", cancelDecision), 200);
    expectStatus(await member(cancelPath, "POST", cancelDecision), 200);
    expect(await stockState()).toEqual({ onHand: 2, reserved: 1, bound: 0 });
    const nativeDraft = await scopedRead(primary.workspaceId, primary.projectId, tx => tx.financeSaleOrder.findUniqueOrThrow({
      where: { id: voucherDraft.orderId }, select: { version: true },
    }));
    const draftCancel = await machine(key.token, path(first.channelId) + "/cancellation-requests", "POST", {
      externalRef: "cancel-draft-1", sourceRevision: "cancel-v1", sequence: 1, occurredAt: incoming.occurredAt,
      orderRef: voucherDraft.orderRef, reason: "Synthetic draft cancellation",
    });
    expectStatus(draftCancel, 202);
    expectStatus(await member(ownerPath(first.channelId) + `/receipts/${draftCancel.json().id}/decision`, "POST", {
      expectedVersion: 1, expectedOrderVersion: nativeDraft.version, confirmed: true, reason: "Native Sales approval", outcome: "confirm",
    }), 200);
    expectStatus(await submit(first, { ...candidateOrder, sourceRevision: "r2", sequence: 2 }), 409);
    const cancelledRetry = await member(native(first.channelId) + `/imports/${voucherDraft.id}/retry`, "POST", {
      expectedVersion: voucherDraft.version,
    });
    expectStatus(cancelledRetry, 409);
    expect(cancelledRetry.json().error.code).toBe("COMMERCE_ORDER_CANCELLED");
    expect(await stockState()).toEqual({ onHand: 2, reserved: 1, bound: 0 });

    const shipmentPath = path(first.channelId) + `/orders/${receipt.orderRef}/shipments`;
    const shippingPath = "/finance/shipping";
    expectStatus(await member(ownerPath(first.channelId) + "/methods/shipping/delivery", "PUT", {
      expectedRevision: 1, targetId: fixture.shipping.id,
    }), 200);
    const ruleFields = {
      name: "Synthetic channel tariff", methodId: fixture.shipping.id, zoneId: null,
      priority: 10, validFrom: "2020-01-01T00:00:00Z", validUntil: null, enabled: true,
      conditions: {}, effect: { eligibility: "allow", price: { kind: "fixed", amount: "3.20", currency: "EUR" } },
    };
    expectStatus(await member(shippingPath + "/tariffs/rules", "POST", {
      ...ruleFields, code: "FOREIGN-CHANNEL", channelId: randomUUID(),
    }), 404);
    const tariff = await member(shippingPath + "/tariffs/rules", "POST", {
      ...ruleFields, code: "INTAKE-A", channelId: first.channelId,
    });
    expectStatus(tariff, 200);
    const delivery = await scoped(primary.workspaceId, primary.projectId, async tx => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      const line = await tx.financeSaleLine.findFirstOrThrow({ where: { orderId } });
      return tx.financeDelivery.create({ data: {
        ...tenant, id: randomUUID(), orderId, externalKey: "lifecycle-testing", requestHash: "fixture",
        deliveredOn: new Date(), lines: [{ lineId: line.id, quantity: 1 }],
      } });
    });
    const lines = delivery.lines as { lineId: string; quantity: number }[];
    const recipient = { name: "Synthetic recipient", street: address.street,
      city: address.city, postalCode: address.postalCode, country: "DE" };
    const draft = { deliveryId: delivery.id, lines, parcel: {
      weightGrams: 250, lengthMm: 200, widthMm: 100, heightMm: 80, recipient,
    } };
    expectStatus(await member(shippingPath, "POST", {
      ...draft, externalKey: randomUUID(), carrier: "manual", service: "standard",
      parcel: { ...draft.parcel, sender: recipient },
    }), 409);
    const preview = await member(shippingPath + "/tariffs/preview", "POST", draft);
    expectStatus(preview, 200);
    expect(preview.json().options).toMatchObject([{
      decision: { ruleId: tariff.json().id, price: { amount: "3.20", currency: "EUR" } },
    }]);
    const created = await member(shippingPath + "/managed", "POST", {
      ...draft, externalKey: randomUUID(), methodId: fixture.shipping.id, methodVersion: fixture.shipping.version,
      tariffDecisionKey: preview.json().options[0].decisionKey,
    });
    expectStatus(created, 200);
    const shipmentId = created.json().shipmentId;
    const channelRead = shippingPath + `/${shipmentId}/commerce-eligibility`;
    const resolved = await member(channelRead);
    expectStatus(resolved, 200);
    expect(resolved.json().channel).toMatchObject({ status: "mapped", mapping: "approved", reasonCode: "RULE_APPLIED" });
    expect((await member(channelRead + "?channelId=" + second.channelId)).json().channel)
      .toMatchObject({ status: "blocked", reasonCode: "COMMERCE_SHIPMENT_CHANNEL_MISMATCH" });
    expectStatus(await member(channelRead, "GET", undefined, foreign), 404);
    expectStatus(await member(shippingPath + "/tariffs/rules/" + tariff.json().id, "PATCH", {
      ...ruleFields, version: 1, priority: 11,
    }), 200);
    const stale = await member(shippingPath + `/${shipmentId}/dispatch`, "POST", {
      externalKey: randomUUID(), confirmed: true,
    });
    expectStatus(stale, 409);
    expect(stale.json().error.code).toBe("SHIPPING_TARIFF_PREVIEW_CHANGED");
    expect((await member(channelRead)).json().revision).not.toBe(resolved.json().revision);
    // Retain the AP06.08 fixture for an already booked external shipment.
    const shipment = await scoped(primary.workspaceId, primary.projectId, async tx => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      const label = await tx.file.create({ data: {
        ...tenant, id: randomUUID(), moduleId: "logistics", key: randomUUID(), mime: "application/pdf",
        size: 0, sha256: "0".repeat(64), encryption: "fixture", createdBy: primary.userId,
      } });
      return tx.financeShipment.update({ where: { id: shipmentId }, data: {
        bookingId: "fixture-booking", labelFileId: label.id, bookingState: "booked",
        trackingNumber: "NO-EXPORT-BEFORE-HANDOFF", status: "label_created",
      } });
    });
    const booked = await machine(key.token, shipmentPath);
    expectStatus(booked, 200);
    expect(booked.json()).toMatchObject({ fulfillment: "none", items: [{ state: "booked", trackingNumber: null, shippedAt: null }] });
    const returned = await machine(key.token, path(first.channelId) + "/return-requests", "POST", {
      externalRef: "return-1", sourceRevision: "return-v1", sequence: 1, occurredAt: incoming.occurredAt,
      orderRef: receipt.orderRef, reason: "Synthetic return",
      lines: [{ externalLineId: "external-line-1", quantity: "1", shipmentRef: shipment.id }],
    });
    expectStatus(returned, 202);
    const followUpList = `/commerce/worklists/open-follow-up?channelId=${first.channelId}&q=return-1`;
    const editorFollowUp = await member(followUpList, "GET", undefined, primary, "editor");
    expectStatus(editorFollowUp, 200);
    expect(editorFollowUp.json().items).toMatchObject([{ receiptId: returned.json().id, kind: "return" }]);
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    const logisticsRole = { projectId: primary.projectId, workspaceId: primary.workspaceId, userId: users[1]!, moduleId: "logistics" };
    await authDb.projectMemberModuleRole.create({ data: { ...logisticsRole, role: "none" } });
    try {
      const afterRevocation = await member(followUpList, "GET", undefined, primary, "editor");
      expectStatus(afterRevocation, 200);
      expect(afterRevocation.json().items).toEqual([]);
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({ where: logisticsRole });
      vi.stubEnv("ORBIT_MODULE_ROLES", "false");
    }

    const returnDecision = {
      expectedVersion: 1, confirmed: true, outcome: "confirm", reason: "Synthetic logistics review",
      returnTransport: { carrier: "manual", service: "standard", mode: "road", packaging: "box", condition: "normal",
        weightGrams: 250, lengthMm: 200, widthMm: 100, heightMm: 80 },
    };
    const returnDecisionPath = ownerPath(first.channelId) + `/receipts/${returned.json().id}/decision`;
    expectStatus(await member(returnDecisionPath, "POST", returnDecision), 409);
    await scoped(primary.workspaceId, primary.projectId, tx => tx.financeShipment.update({
      where: { id: shipment.id }, data: { handedOverAt: new Date(), status: "in_transit" },
    }));
    const handedOver = await machine(key.token, shipmentPath);
    expectStatus(handedOver, 200);
    expect(handedOver.json()).toMatchObject({ fulfillment: "complete", items: [{ state: "shipped", trackingNumber: shipment.trackingNumber }] });
    expectStatus(await machine(key.token, path(second.channelId) + `/orders/${receipt.orderRef}/shipments`), 404);
    expectStatus(await member(returnDecisionPath, "POST", returnDecision), 200);
    expectStatus(await member(returnDecisionPath, "POST", returnDecision), 200);
    const nativeReturn = await machine(key.token, path(first.channelId) + `/returns/${returned.json().objectRef}`);
    expectStatus(nativeReturn, 200);
    expect(nativeReturn.json().returns).toMatchObject([{ state: "requested", received: 0, disposed: 0, replacements: 0 }]);
    const nativeRecords = await member(`/commerce/order-imports/${receipt.orderRef}/native-records`);
    expectStatus(nativeRecords, 200);
    expect(nativeRecords.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "shipment", id: shipment.id }),
      expect.objectContaining({ kind: "return", id: nativeReturn.json().returns[0].returnRef }),
    ]));
    const nativeSource = await member(`/commerce/lifecycle-context/return/${nativeReturn.json().returns[0].returnRef}`);
    expectStatus(nativeSource, 200);
    expect(nativeSource.json().items).toMatchObject([{
      id: receipt.orderRef, receiptId: expect.any(String), externalOrderNumber: draftInput.externalOrderNumber,
    }]);

    expect(await stockState()).toEqual({ onHand: 2, reserved: 1, bound: 0 });
    const feeKey = await issue(fixture.installation, [], {
      scopes: [lifecycleScopes["fees.report"], lifecycleScopes["fees.read"], commerceScopes.syncRead, commerceScopes.syncReport],
      grants: [{ channelId: third.channelId, capabilities: ["fees.report", "fees.read", "sync.read", "sync.report"] }],
    });
    const fee = await queueSimulated<{ id: string; status: string; version: number }>(
      third, "marketplace", "followUp", "/fee-evidence", {
        externalRef: "fee-commission-1", sourceRevision: "fee-v1", sequence: 1, occurredAt: incoming.occurredAt,
        orderRef: guestOrder.orderRef, settlementRef: "synthetic-settlement", feeType: "commission",
        effect: "charge", amount: "1.00", tax: "0.19", gross: "1.19", currency: "EUR",
      }, feeKey.token,
    );
    expect(fee.status).toBe("accepted");
    const feeStatus = await machine(feeKey.token, path(third.channelId) + "/fee-evidence/" + fee.id);
    expectStatus(feeStatus, 200);
    expect(feeStatus.json()).toMatchObject({ nativeStatus: null, fee: { type: "commission", effect: "charge" } });
    const feeDecisionPath = ownerPath(third.channelId) + `/receipts/${fee.id}/decision`;
    const feeDecision = { expectedVersion: fee.version, outcome: "confirm", confirmed: true,
      reason: "Synthetic Finance operator matched the posted commission" };
    const [expense, bank] = await scoped(primary.workspaceId, primary.projectId, async tx => {
      await applyFinanceTemplate(tx, primary);
      return Promise.all(["6000", "1000"].map(code => tx.financeAccount.findFirstOrThrow({
        where: { code }, select: { id: true },
      })));
    });
    const accounts = (amount: string) => [
      { accountId: expense!.id, side: "debit", amount }, { accountId: bank!.id, side: "credit", amount },
    ];
    const manualEntry = (amount: string) => member("/finance/entries", "POST", {
      kind: "adjustment", currency: "EUR", date: new Date().toISOString().slice(0, 10), rateOverride: "1",
      memo: "Synthetic marketplace commission", lines: accounts(amount),
    });
    const mismatchedFee = await manualEntry("1.01");
    expectStatus(mismatchedFee, 200);
    const deniedFee = await member(feeDecisionPath, "POST", { ...feeDecision, nativeRef: mismatchedFee.json().entryId });
    expectStatus(deniedFee, 409);
    expect(deniedFee.json().error.code).toBe("COMMERCE_FEE_NATIVE_MISMATCH");
    const postedFee = await manualEntry("1.00");
    expectStatus(postedFee, 200);
    const nativeFeeId = postedFee.json().entryId as string;
    const matchFee = { ...feeDecision, nativeRef: nativeFeeId };
    const initialMatch = await member(feeDecisionPath, "POST", matchFee);
    expectStatus(initialMatch, 200);
    expect(initialMatch.json()).toMatchObject({ status: "applied" });
    const appliedFee = await machine(feeKey.token, path(third.channelId) + "/fee-evidence/" + fee.id);
    expectStatus(appliedFee, 200);
    expect(appliedFee.json()).toMatchObject({ nativeStatus: "posted", receipt: { status: "applied" } });
    const replayFee = await member(feeDecisionPath, "POST", matchFee);
    expectStatus(replayFee, 200);
    expect(replayFee.json()).toEqual(initialMatch.json());
    const feeLedger = await scopedRead(primary.workspaceId, primary.projectId, async tx => Promise.all([
      tx.financeJournalEntry.count({ where: { memo: "Synthetic marketplace commission" } }),
      tx.commerceLifecycleEffect.findMany({ where: { kind: "fee", receiptId: fee.id }, select: { nativeRef: true } }),
      tx.financeJournalLine.findMany({ where: { entryId: nativeFeeId }, select: { side: true, amountMicros: true } }),
    ]));
    expect(feeLedger).toEqual([
      2, [{ nativeRef: nativeFeeId }],
      expect.arrayContaining([ { side: "debit", amountMicros: 1_000_000n }, { side: "credit", amountMicros: 1_000_000n } ]),
    ]);
    const refundEvidence = await machine(key.token, path(first.channelId) + "/refund-evidence", "POST", {
      externalRef: "refund-1", sourceRevision: "refund-v1", sequence: 1, occurredAt: incoming.occurredAt,
      orderRef: receipt.orderRef, paymentRef: "payment-1", returnRef: returned.json().objectRef, amount: "11.90",
      currency: "EUR", status: "refunded",
    });
    expectStatus(refundEvidence, 202);
    await scopedRead(primary.workspaceId, primary.projectId, async tx => {
      expect(await tx.financePayment.count()).toBe(0);
      expect(await tx.commerceLifecycleEvent.count({ where: { kind: "payment" } })).toBe(2);
      expect(await tx.commerceLifecycleEffect.count({ where: { kind: "payment" } })).toBe(0);
    });
    async function catalogFixture(route: string, value: object) {
      const response = await member("/inventory/" + route, "POST", value);
      expectStatus(response, 200);
      return response.json();
    }
    const attributes = await catalogFixture("attribute-groups", { code: "WF091", name: "Synthetic variant attributes" });
    const attribute = await catalogFixture("attributes", {
      groupId: attributes.id, code: "WF091_SIZE", name: "Synthetic size", kind: "single", variantAxis: true,
    });
    const option = await catalogFixture(`attributes/${attribute.id}/options`, { code: "SMALL", name: "Small" });
    const { group } = await catalogFixture("variant-groups", {
      code: "WF091_VARIANT", name: "Synthetic Commerce variant", baseUnitCode: "piece", axisIds: [attribute.id],
    });
    const { variants } = await catalogFixture(`variant-groups/${group.id}/apply`, {
      version: group.version, activate: true, variants: [{ sku: "WF091-VARIANT", optionIds: [option.id] }],
    });
    const variantId: string = variants[0].articleId;
    const taxClasses = await member("/inventory/tax-classes");
    expectStatus(taxClasses, 200);
    const taxClassId = taxClasses.json().items.find((row: { managedKind: string }) => row.managedKind === "standard").id;
    const components = await Promise.all(["A", "B"].map(code => catalogFixture("articles", {
      sku: "WF091-COMPONENT-" + code, name: "Synthetic set component " + code, baseUnitCode: "piece", activate: true,
      master: { taxClassId }, location: "WF091 synthetic warehouse",
    })));
    for (const component of components) {
      expectStatus(await member(`/inventory/items/${component.positions[0].id}/movements`, "POST", {
        externalKey: randomUUID(), kind: "receipt", delta: 3, reason: "Synthetic set fixture receipt",
      }), 200);
    }
    const bundle = await catalogFixture("articles", {
      sku: "WF091-SET", name: "Synthetic Commerce set", baseUnitCode: "piece", master: { articleType: "bundle", taxClassId },
    });
    const bomPath = `/inventory/articles/${bundle.id}/bom`;
    const bom = await member(bomPath, "PUT", {
      description: null, validUntil: null, components: [
        { articleId: components[0].id, quantity: "2", unitCode: "piece", note: null },
        { articleId: components[1].id, quantity: "1", unitCode: "piece", note: null },
      ],
    });
    expectStatus(bom, 200);
    expectStatus(await member(bomPath + "/activate", "POST", {
      version: bom.json().versions.find((version: { status: string }) => version.status === "draft").revision,
    }), 200);
    const currentBundle = await member(`/inventory/articles/${bundle.id}`);
    expectStatus(currentBundle, 200);
    const activation = await member(`/inventory/articles/${bundle.id}/lifecycle`, "POST", {
      target: "active", version: currentBundle.json().version,
    });
    expectStatus(activation, 200);

    async function mappedOrder(articleId: string, sku: string) {
      expectStatus(await member("/commerce/catalog/assignments", "POST", {
        subjects: [{ kind: "article", id: articleId }], channels: [first.channelId], status: "active",
      }), 200);
      const listing = await member("/commerce/catalog/listings", "POST", {
        articleId, channelId: first.channelId, references: { externalListingId: sku, externalSku: sku },
      });
      expectStatus(listing, 201);
      expectStatus(await member("/commerce/catalog/listings/" + listing.json().id, "PATCH", {
        expectedRevision: listing.json().revision, status: "active", desiredState: "published",
      }), 200);
      const input = {
        ...order(listing.json().id), externalOrderId: sku, externalOrderNumber: sku,
        customer: { ...draftInput.customer },
      };
      const accepted = await queueSimulated<{ id: string; version: number }>(
        first, "b2c", "stockAndIntake", "/orders/imports", input,
      );
      await processOrder(accepted.id, accepted.version);
      const imported = await status(first, accepted.id);
      expectStatus(imported, 200);
      expect(imported.json(), JSON.stringify(imported.json().issues)).toMatchObject({ status: "draft_created", orderId: expect.any(String) });
      const draft = await scopedRead(primary.workspaceId, primary.projectId, tx => tx.financeSaleOrder.findUniqueOrThrow({
        where: { id: imported.json().orderId }, select: { draftSnapshot: true },
      }));
      expect(draft.draftSnapshot).toMatchObject({ lines: [{ articleId }] });
      return { input, receipt: imported.json(), snapshot: draft.draftSnapshot };
    }

    const mapped = await mappedOrder(variantId, "WF091-VARIANT");
    const mismatched = await queueSimulated<{ id: string; version: number }>(
      first, "b2c", "stockAndIntake", "/orders/imports", {
        ...mapped.input, externalOrderId: "WF091-MISMATCH", externalOrderNumber: "WF091-MISMATCH",
        lines: mapped.input.lines.map(line => ({ ...line, article: { ...line.article, externalSku: "WF091-SET" } })),
      },
    );
    await processOrder(mismatched.id, mismatched.version);
    expect((await status(first, mismatched.id)).json()).toMatchObject({
      status: "needs_review", orderId: null, issues: [{ code: "COMMERCE_ORDER_ARTICLE_UNMAPPED" }],
    });
    const importedSet = await mappedOrder(bundle.id, "WF091-SET");
    expect(importedSet.snapshot).toMatchObject({ lines: [{ articleId: bundle.id, setComposition: {
      components: [{ articleId: components[0].id }, { articleId: components[1].id }],
    } }] });
    const setReviewPath = "/finance/sales/order-reviews/" + importedSet.receipt.reviewId;
    const setReview = await member(setReviewPath);
    expectStatus(setReview, 200);
    expectStatus(await member(setReviewPath + "/release", "POST", {
      expectedVersion: setReview.json().version, reason: "Synthetic operator accepted pinned trade-set components",
    }), 200);
    const stockEffects = await scopedRead(primary.workspaceId, primary.projectId, tx => tx.financeStockItem.findMany({
      where: { id: { in: components.map(row => row.positions[0].id) } }, orderBy: { sku: "asc" },
      select: { onHand: true, reserved: true },
    }));
    expect(stockEffects.map(row => [Number(row.onHand), Number(row.reserved)])).toEqual([[3, 2], [3, 1]]);

    const prepaidRule = await member(rules, "POST", {
      scope: { kind: "source", key: first.channelId }, expectedVersion: 0,
      conditions: { mode: "review", stock: "full", payments: [{ methodId: fixture.payment.id, kind: "prepaid" }] },
    });
    expectStatus(prepaidRule, 200);
    expectStatus(await member(`${rules}/${prepaidRule.json().id}/publish`, "POST", {
      expectedVersion: prepaidRule.json().version,
    }), 200);
    const prepaidStock = await stockState();
    const prepaidReceipt = await queueSimulated<{ id: string; version: number }>(
      first, "b2c", "stockAndIntake", "/orders/imports", {
        ...order(first.listingId), externalOrderId: "WF091-PREPAID", externalOrderNumber: "WF091-PREPAID",
        payment: { reference: "unverified-payment", state: "paid", amount: "11.90", currency: "EUR", observedAt: incoming.occurredAt },
      },
    );
    await processOrder(prepaidReceipt.id, prepaidReceipt.version);
    const prepaid = await status(first, prepaidReceipt.id);
    expectStatus(prepaid, 200);
    expect(prepaid.json()).toMatchObject({ status: "draft_created", reviewId: expect.any(String) });
    const prepaidPath = "/finance/sales/order-reviews/" + prepaid.json().reviewId;
    const prepaidReview = await member(prepaidPath);
    expectStatus(prepaidReview, 200);
    const prerelease = await member(prepaidPath + "/release", "POST", {
      expectedVersion: prepaidReview.json().version, reason: "Synthetic imported payment still requires independent confirmation",
    });
    expectStatus(prerelease, 409);
    expect(prerelease.json().error.code).toBe("ORDER_REVIEW_PAYMENT_REQUIRED");
    expect(await stockState()).toEqual(prepaidStock);
    await scopedRead(primary.workspaceId, primary.projectId, async tx => {
      expect(await tx.financePayment.count()).toBe(0);
    });

    vi.stubEnv("ORBIT_COMMERCE_ORDER_LIFECYCLE", "false");
  }, 60_000);

  it("serializes three channels and native demand on the same position", async () => {
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "true");
    const stockCapabilities = ["stock.read", "stock.consume", "stock.publication.report", "stock.reconcile", "sync.read", "sync.report"];
    const fixture = await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      await materializeBaseUnit(tx, primary, "piece");
      const article = await tx.inventoryArticle.create({ data: {
        ...tenant, id: randomUUID(), sku: "AP06-STOCK", name: "Synthetic stock article", unit: "piece", baseUnitCode: "piece",
      } });
      const warehouse = await tx.inventoryWarehouse.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-STOCK", name: "Synthetic stock warehouse",
      } });
      const bin = await tx.inventoryStockLocation.create({ data: {
        ...tenant, id: randomUUID(), warehouseId: warehouse.id, code: "STOCK", name: "Stock", legacyKey: "AP06-stock-bin",
      } });
      const position = await tx.financeStockItem.create({ data: {
        ...tenant, id: randomUUID(), articleId: article.id, sku: article.sku, variant: "", unit: article.unit,
        stockLocationId: bin.id, location: bin.legacyKey, onHand: 1,
      } });
      const installation = await tx.commerceInstallation.create({ data: {
        ...tenant, name: "Stock fixture", connectorType: "fixture-stock", status: "active", capabilities: stockCapabilities,
      } });
      const account = await tx.commercePlatformAccount.create({ data: {
        ...tenant, installationId: installation.id, platformType: "fixture-stock", providerNamespace: "fixture",
        externalAccountId: "stock", name: "Stock fixture", status: "active",
      } });
      const targets = [];
      for (const externalChannelId of ["stock-a", "stock-b", "stock-c"]) {
        const channel = await tx.commerceChannel.create({ data: {
          ...tenant, accountId: account.id, externalChannelId, name: externalChannelId,
          kind: "shop", locale: "en", currency: "EUR", status: "active", capabilities: stockCapabilities,
        } });
        await tx.commerceArticleAssignment.create({ data: {
          ...tenant, channelId: channel.id, subjectKind: "article", subjectId: article.id, status: "active",
        } });
        const listing = await tx.commerceListing.create({ data: {
          ...tenant, channelId: channel.id, articleId: article.id, externalIdentifiers: [], externalListingId: externalChannelId, desiredState: "published",
        } });
        targets.push({ channelId: channel.id, listingId: listing.id, warehouseId: warehouse.id });
      }
      return { position, targets, installation };
    });
    const channelPath = (channelId: string) => `/commerce/channels/${channelId}/stock`;
    const requests = await Promise.all(fixture.targets.map(async ({ channelId, ...target }) => {
      const response = await member(`${channelPath(channelId)}/availability?${new URLSearchParams(target)}`);
      expectStatus(response, 200);
      expect(response.json().availableQuantity).toBe(1);
      return { path: `${channelPath(channelId)}/allocations`, input: {
        ...target, requestRef: randomUUID(), quantity: 1, unitCode: "piece", expectedStockRevision: response.json().stockRevision,
      } };
    }));
    expectStatus(await member(requests[0]!.path, "POST", requests[0]!.input, primary, "editor"), 403);
    expectStatus(await member(requests[0]!.path, "POST", requests[0]!.input, foreign), 404);
    const contenders = await Promise.all(requests.map(({ path, input }) => member(path, "POST", input)));
    const winner = contenders.findIndex(response => response.statusCode === 201);
    expect(contenders.map(response => response.statusCode).sort()).toEqual([201, 409, 409]);
    const { path, input } = requests[winner]!;
    const replay = await member(path, "POST", input);
    expectStatus(replay, 201);
    expect(replay.json()).toEqual(contenders[winner]!.json());
    expectStatus(await member(path, "POST", { ...input, quantity: 2 }), 409);
    const articlePath = `/inventory/articles/${fixture.position.articleId}`;
    const nativeStock = await member(articlePath);
    expectStatus(nativeStock, 200);
    expect(nativeStock.json().positions).toMatchObject([{ id: fixture.position.id, onHand: 1, reserved: 0, available: 0, channelBound: 1 }]);
    const winnerChannel = fixture.targets[winner]!.channelId;
    const key = await issue(fixture.installation, [], { grants: [{ channelId: winnerChannel, capabilities: stockCapabilities }] });
    const connector = `${prefix}/channels/${winnerChannel}`;
    const availability = await machine(key.token, `${connector}/stock/availability?listingId=${input.listingId}`);
    expectStatus(availability, 200);
    expect(availability.json()).toMatchObject({ allocatedQuantity: 1, publishableQuantity: 1, unitCode: "piece" });
    expect(availability.headers["cache-control"]).toBe("private, no-store");
    const bufferPath = channelPath(winnerChannel) + "/rule";
    const raised = await member(bufferPath, "PUT", { expectedRevision: 0, policy: { bufferUnits: 1 } });
    expectStatus(raised, 200);
    const stillBacked = await machine(key.token, `${connector}/stock/availability?listingId=${input.listingId}`);
    expectStatus(stillBacked, 200);
    expect(stillBacked.json()).toMatchObject({ allocatedQuantity: 1, publishableQuantity: 1 });
    expectStatus(await member(bufferPath, "PUT", { expectedRevision: raised.json().revision, policy: {} }), 200);

    const channelStatus = `/commerce/channels/${winnerChannel}/status`;
    const inactive = await member(channelStatus, "POST", { status: "inactive", expectedRevision: 1 });
    expectStatus(inactive, 200);
    const paused = await member(`${channelPath(winnerChannel)}/status?listingId=${input.listingId}`);
    expectStatus(paused, 200);
    expect(paused.json()).toMatchObject({ status: "blocked", allocatedQuantity: 1, publishableQuantity: 0 });
    expectStatus(await member(channelStatus, "POST", { status: "active", expectedRevision: inactive.json().revision }), 200);
    const other = fixture.targets[(winner + 1) % fixture.targets.length]!;
    expectStatus(await machine(key.token, `${prefix}/channels/${other.channelId}/stock/availability?listingId=${other.listingId}`), 404);
    const snapshot = await machine(key.token, `${connector}/stock-sync/snapshots`, "POST", { stream: "stock", schemaRevision: 1 });
    expectStatus(snapshot, 201);
    const page = await machine(key.token, `${connector}/stock-sync/snapshots/${snapshot.json().id}`);
    expectStatus(page, 200);
    expect(page.json().items).toMatchObject([{ resourceId: input.listingId, data: { publishableQuantity: 1 } }]);
    const allocationId = replay.json().id;
    const consumption = { allocationId, requestRef: randomUUID(), expectedRevision: 1, quantity: 1, unitCode: "piece",
      externalOrderId: "fixture-order", externalLineId: "fixture-order-line", sequence: 1, occurredAt: new Date().toISOString(),
    };
    expectStatus(await machine(key.token, `${connector}/stock/consumptions`, "POST", { ...consumption, sequence: 2 }), 409);
    const consumed = await machine(key.token, `${connector}/stock/consumptions`, "POST", consumption);
    expectStatus(consumed, 200);
    expect(consumed.json()).toMatchObject({ consumedQuantity: 1, releasedQuantity: 0, revision: 2 });
    const reservationList = await member(`/commerce/worklists/reservations?channelId=${winnerChannel}&q=fixture-order`);
    expectStatus(reservationList, 200);
    expect(reservationList.json().items).toMatchObject([{
      id: consumed.json().id, listingId: input.listingId, reference: "fixture-order", status: "awaiting_native_handoff",
    }]);
    const allocationList = await member(`/commerce/worklists/stock-allocations?channelId=${winnerChannel}&sort=reference&limit=1`);
    expectStatus(allocationList, 200);
    expect(allocationList.json().items).toMatchObject([{ id: allocationId }]);
    const conflicts = await member(`/commerce/worklists/stock-conflicts?channelId=${winnerChannel}`);
    expectStatus(conflicts, 200);
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "false");
    expectStatus(await member(`/commerce/worklists/reservations?channelId=${winnerChannel}`), 404);
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "true");

    const duplicate = await machine(key.token, `${connector}/stock/consumptions`, "POST", consumption);
    expectStatus(duplicate, 200);
    expect(duplicate.json()).toEqual(consumed.json());
    const delta = await machine(key.token, `${connector}/stock-sync/changes?cursor=${snapshot.json().baseCursor}`);
    expectStatus(delta, 200);
    expect(delta.json().items).toMatchObject([{ resourceId: input.listingId, payload: { data: { publishableQuantity: 0 } } }]);
    expect(delta.json().items).toHaveLength(1);
    const checkpoint = await machine(key.token, `${connector}/stock-sync/checkpoints`, "POST", {
      stream: "stock", appliedCursor: delta.json().highWatermark, checkpointRef: randomUUID(),
    });
    expectStatus(checkpoint, 200);
    const reconciliation = { allocationId, requestRef: randomUUID(), expectedRevision: 2,
      publicationSequence: 1, closedThroughConsumptionSequence: 1, outcome: "closed",
    };
    expectStatus(await machine(key.token, `${connector}/stock/reconciliations`, "POST", reconciliation), 409);
    const publication = await machine(key.token, `${connector}/stock/publication-reports`, "POST", {
      allocationId, requestRef: randomUUID(), expectedRevision: 2, sequence: 1,
      appliedQuantity: 0, platformRevision: "fixture-platform-1", closedThroughConsumptionSequence: 1,
    });
    expectStatus(publication, 200);
    const reconciled = await machine(key.token, `${connector}/stock/reconciliations`, "POST", { ...reconciliation, expectedRevision: 3 });
    expectStatus(reconciled, 200);
    expect(reconciled.json()).toMatchObject({ consumedQuantity: 1, releasedQuantity: 0, revision: 4 });
    expectStatus(await machine(key.token, `${connector}/stock/receipts/${consumed.json().id}`), 200);

    const observed = await scoped(primary.workspaceId, primary.projectId, async (tx) => ({
      position: await tx.financeStockItem.findUnique({ where: { id: fixture.position.id } }),
      claims: await tx.inventoryChannelAllocationLine.findMany({ where: { itemId: fixture.position.id } }),
    }));
    expect(observed.position).toMatchObject({ onHand: 1, reserved: 0, blocked: 0 });
    expect(observed.claims).toMatchObject([{ quantity: 1, releasedQuantity: 0 }]);
    await expect(scoped(primary.workspaceId, primary.projectId, (tx) => applyStockDelta(tx, primary, {
      itemId: fixture.position.id, externalKey: randomUUID(), requestHash: "fixture-native-reservation",
      kind: "reservation", delta: 0, reservedDelta: 1, reason: "Synthetic native demand",
    }))).rejects.toMatchObject({ code: "STOCK_UNAVAILABLE" });
    await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      await tx.financeStockItem.update({ where: { id: fixture.position.id }, data: { onHand: 2, version: { increment: 1 } } });
    });
    const { channelId, ...target } = fixture.targets[(winner + 1) % fixture.targets.length]!;
    const fresh = await member(`${channelPath(channelId)}/availability?${new URLSearchParams(target)}`);
    expectStatus(fresh, 200);
    const stockRevision = fresh.json().stockRevision;
    const reserveNative = (reservedDelta: number) => scoped(primary.workspaceId, primary.projectId, (tx) => applyStockDelta(tx, primary, {
      itemId: fixture.position.id, externalKey: randomUUID(), requestHash: "fixture-native-race",
      kind: "reservation", delta: 0, reservedDelta, reason: "Synthetic native race",
    }));
    const race = await Promise.allSettled([
      reserveNative(1),
      member(`${channelPath(channelId)}/allocations`, "POST", {
        ...target, requestRef: randomUUID(), quantity: 1, unitCode: "piece", expectedStockRevision: stockRevision,
      }),
    ]);
    expect(race[1].status).toBe("fulfilled");
    if (race[1].status !== "fulfilled") throw race[1].reason;
    expectStatus(race[1].value, race[0].status === "fulfilled" ? 409 : 201);
    const final = await scoped(primary.workspaceId, primary.projectId, async (tx) => ({
      item: await tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.position.id } }),
      channel: await tx.inventoryChannelAllocationLine.aggregate({ where: { itemId: fixture.position.id }, _sum: { quantity: true } }),
    }));
    expect(final.item.reserved + (final.channel._sum.quantity ?? 0)).toBe(2);
    const count = await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      const bin = await tx.inventoryStockLocation.create({ data: {
        ...tenant, id: randomUUID(), warehouseId: target.warehouseId, code: "COUNT", name: "Count", legacyKey: "AP06-count-bin",
      } });
      const item = await tx.financeStockItem.create({ data: {
        ...tenant, id: randomUUID(), articleId: fixture.position.articleId, sku: fixture.position.sku,
        variant: "", unit: "piece", stockLocationId: bin.id, location: bin.legacyKey, onHand: 10, reserved: 6,
      } });
      return item;
    });
    const reason = "Confirm synthetic count";
    const created = await member("/inventory/counts", "POST", {
      requestId: randomUUID(), warehouseId: target.warehouseId, itemIds: [count.id],
      kind: "scheduled", scheduledOn: "2026-12-01", blind: false, reason,
    });
    expectStatus(created, 200);
    const countPath = `/inventory/counts/${created.json().id}`;
    const started = await member(`${countPath}/start`, "POST", { requestId: randomUUID(), version: created.json().version, reason });
    expectStatus(started, 200);
    const reviewed = await member(`${countPath}/observe`, "POST", { requestId: randomUUID(), version: started.json().version, reason,
      lines: [{ id: started.json().lines[0].id, onHand: 5, inspectionOnHand: 0 }],
    });
    expectStatus(reviewed, 200);
    const approvePath = `${countPath}/approve`;
    const approval = { requestId: randomUUID(), version: reviewed.json().version, reason };
    expectStatus(await member(approvePath, "POST", approval), 409);
    expectStatus(await member(approvePath, "POST", approval), 409);
    const evidence = await scoped(primary.workspaceId, primary.projectId, async (tx) => ({
      item: await tx.financeStockItem.findUnique({ where: { id: count.id } }),
      findings: await tx.inventoryCountConflict.findMany({ where: { itemId: count.id } }),
      movements: await tx.financeStockMovement.count({ where: { itemId: count.id } }),
    }));
    expect(evidence.item).toMatchObject({ onHand: 10, reserved: 6 });
    expect(evidence.findings).toMatchObject([{ observedQuantity: 5, minimumQuantity: 6, resolvedAt: null }]);
    expect(evidence.movements).toBe(0);
    const blockedCount = await member(articlePath);
    expectStatus(blockedCount, 200);
    expect(blockedCount.json().positions).toContainEqual(expect.objectContaining({ id: count.id, available: 0, countConflict: true }));
    const recount = await member(`${countPath}/recount`, "POST", { requestId: randomUUID(), version: reviewed.json().version, reason });
    expectStatus(recount, 200);
    const valid = await member(`${countPath}/observe`, "POST", { requestId: randomUUID(), version: recount.json().version, reason,
      lines: [{ id: recount.json().lines[0].id, onHand: 8, inspectionOnHand: 0 }],
    });
    expectStatus(valid, 200);
    expectStatus(await member(approvePath, "POST", { requestId: randomUUID(), version: valid.json().version, reason }), 200);
    const corrected = await scoped(primary.workspaceId, primary.projectId, async (tx) => ({
      item: await tx.financeStockItem.findUnique({ where: { id: count.id } }),
      findings: await tx.inventoryCountConflict.findMany({ where: { itemId: count.id } }),
    }));
    expect(corrected.item).toMatchObject({ onHand: 8, reserved: 6 });
    expect(corrected.findings).toMatchObject([{ resolvedAt: expect.any(Date) }]);
    const resolvedCount = await member(articlePath);
    expectStatus(resolvedCount, 200);
    expect(resolvedCount.json().positions.find((position: { id: string }) => position.id === count.id)?.countConflict).toBeUndefined();
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "false");
    expectStatus(await member(path, "POST", input), 404);
    expectStatus(await machine(key.token, `${connector}/stock/availability?listingId=${input.listingId}`), 404);
    const retainedStock = await member(articlePath);
    expectStatus(retainedStock, 200);
    expect(retainedStock.json().positions).toContainEqual(expect.objectContaining({
      id: fixture.position.id, available: 0, channelBound: 1,
    }));
    const drainReplay = await machine(key.token, `${connector}/stock/consumptions`, "POST", consumption);
    expectStatus(drainReplay, 200);
    expect(drainReplay.json()).toEqual(consumed.json());
    await expect(scoped(primary.workspaceId, primary.projectId, (tx) => applyStockDelta(tx, primary, {
      itemId: fixture.position.id, externalKey: randomUUID(), requestHash: "fixture-flag-off-reservation",
      kind: "reservation", delta: 0, reservedDelta: 1, reason: "Synthetic native demand with channel stock disabled",
    }))).rejects.toMatchObject({ code: "STOCK_UNAVAILABLE" });
    vi.stubEnv("ORBIT_COMMERCE_CHANNEL_STOCK", "true");
    const cancelled = await machine(key.token, `${connector}/stock/consumptions`, "POST", {
      ...consumption, requestRef: randomUUID(), cancelOfRef: consumption.requestRef, expectedRevision: 4, sequence: 2,
    });
    expectStatus(cancelled, 200);
    expect(cancelled.json()).toMatchObject({ consumedQuantity: 0, releasedQuantity: 0, revision: 5 });
    const reservation = await machine(key.token, `${connector}/stock/reservations/${cancelled.json().id}`);
    expectStatus(reservation, 200);
    expect(reservation.json()).toMatchObject({ cancelOfRef: consumption.requestRef, handoffStatus: "awaiting_native_handoff" });
    const blockedStock = await machine(key.token, `${connector}/stock/availability?listingId=${input.listingId}`);
    expectStatus(blockedStock, 200);
    expect(blockedStock.json()).toMatchObject({ publishableQuantity: 0, status: "blocked" });
    expectStatus(await machine(key.token, `${connector}/stock/publication-reports`, "POST", {
      allocationId, requestRef: randomUUID(), expectedRevision: 5, sequence: 2,
      appliedQuantity: 0, platformRevision: "fixture-platform-2", closedThroughConsumptionSequence: 2,
    }), 200);
    const released = await machine(key.token, `${connector}/stock/reconciliations`, "POST", {
      ...reconciliation, requestRef: randomUUID(), expectedRevision: 6, publicationSequence: 2, closedThroughConsumptionSequence: 2,
    });
    expectStatus(released, 200);
    expect(released.json()).toMatchObject({ consumedQuantity: 0, releasedQuantity: 1 });

    const offline = await scoped(primary.workspaceId, primary.projectId, async (tx) => {
      const tenant = { workspaceId: primary.workspaceId, projectId: primary.projectId };
      const warehouse = await tx.inventoryWarehouse.create({ data: {
        ...tenant, id: randomUUID(), code: "AP06-OFFLINE", name: "Synthetic offline warehouse",
      } });
      const bin = await tx.inventoryStockLocation.create({ data: {
        ...tenant, id: randomUUID(), warehouseId: warehouse.id, code: "OFFLINE", name: "Offline", legacyKey: "AP06-offline-bin",
      } });
      await tx.financeStockItem.create({ data: {
        ...tenant, id: randomUUID(), articleId: fixture.position.articleId, sku: fixture.position.sku,
        variant: "", unit: "piece", stockLocationId: bin.id, location: bin.legacyKey, onHand: 6,
      } });
      return { listingId: input.listingId, warehouseId: warehouse.id };
    });
    const offlinePreview = `${channelPath(winnerChannel)}/availability?${new URLSearchParams(offline)}`;
    const beforeBuffer = await member(offlinePreview);
    expectStatus(beforeBuffer, 200);
    expect(beforeBuffer.json().availableQuantity).toBe(6);
    const rulePath = channelPath(winnerChannel) + "/rule";
    const previousRule = await member(rulePath);
    expectStatus(previousRule, 200);
    const buffered = await member(rulePath, "PUT", {
      expectedRevision: previousRule.json().revision,
      policy: { safetyStock: 1, bufferBasisPoints: 1000, bufferUnits: 1 },
    });
    expectStatus(buffered, 200);
    expectStatus(await member(path, "POST", {
      ...offline, unitCode: "piece", quantity: 1, requestRef: randomUUID(),
      expectedStockRevision: beforeBuffer.json().stockRevision,
    }), 409);
    const offlineStock = await member(offlinePreview);
    expectStatus(offlineStock, 200);
    expect(offlineStock.json().availableQuantity).toBe(3);
    const occurredAt = new Date(Date.now() - 500).toISOString();
    const budget = { validFrom: new Date(Date.now() - 1000).toISOString(), validUntil: new Date(Date.now() + 1500).toISOString() };
    const offlineInput = { ...offline, unitCode: "piece", quantity: 2, requestRef: randomUUID(), budget,
      expectedStockRevision: offlineStock.json().stockRevision };
    expectStatus(await member(path, "POST", offlineInput), 409);
    vi.stubEnv("ORBIT_COMMERCE_STOCK_SIMULATOR", "true");
    const opened = await member(path, "POST", offlineInput);
    expectStatus(opened, 201);
    const restoredRule = await member(rulePath, "PUT", { expectedRevision: buffered.json().revision, policy: {} });
    expectStatus(restoredRule, 200);
    const budgetId = opened.json().id;
    const view = await machine(key.token, `${connector}/stock/budgets/${budgetId}`);
    expectStatus(view, 200);
    expect(view.json()).toMatchObject({ quantity: 2, consumedQuantity: 0, releasedQuantity: 0 });
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(budget.validUntil) - Date.now() + 20)));
    expect((await member(offlinePreview)).json().availableQuantity).toBe(4);
    const budgetConsumption = randomUUID();
    expectStatus(await machine(key.token, `${connector}/stock/consumptions`, "POST", {
      ...consumption, allocationId: budgetId, requestRef: budgetConsumption, expectedRevision: 1, occurredAt, quantity: 2,
    }), 200);
    const partialCancel = await machine(key.token, `${connector}/stock/consumptions`, "POST", {
      ...consumption, allocationId: budgetId, requestRef: randomUUID(), expectedRevision: 2,
      occurredAt, quantity: 1, cancelOfRef: budgetConsumption, sequence: 2,
    });
    expectStatus(partialCancel, 200);
    expect(partialCancel.json()).toMatchObject({ consumedQuantity: 1, releasedQuantity: 0 });
    expectStatus(await machine(key.token, `${connector}/stock/publication-reports`, "POST", {
      allocationId: budgetId, requestRef: randomUUID(), expectedRevision: 3, sequence: 1,
      appliedQuantity: 0, platformRevision: "offline-close", closedThroughConsumptionSequence: 2,
    }), 200);
    const offlineClosed = await machine(key.token, `${connector}/stock/reconciliations`, "POST", {
      ...reconciliation, allocationId: budgetId, requestRef: randomUUID(), expectedRevision: 4, closedThroughConsumptionSequence: 2,
    });
    expectStatus(offlineClosed, 200);
    expect(offlineClosed.json()).toMatchObject({ consumedQuantity: 1, releasedQuantity: 1 });
    const operatorDetail = `${channelPath(winnerChannel)}/status?listingId=${input.listingId}&details=true`;
    const stockDetails = await member(operatorDetail);
    expectStatus(stockDetails, 200);
    expect(stockDetails.json().details).toMatchObject({
      allocations: expect.arrayContaining([expect.objectContaining({ id: budgetId, consumedQuantity: 1, releasedQuantity: 1 })]),
      reservations: expect.arrayContaining([expect.objectContaining({
        allocationId: budgetId, externalOrderId: "fixture-order", cancelOfRef: budgetConsumption, handoffStatus: "awaiting_native_handoff",
      })]),
    });
    expectStatus(await member(operatorDetail, "GET", undefined, foreign), 404);
    expect((await member(offlinePreview)).json().availableQuantity).toBe(5);
    expectStatus(await member(rulePath, "PUT", { expectedRevision: restoredRule.json().revision, policy: { priority: 1 } }), 200);
    expectStatus(await member(`${channelPath(other.channelId)}/rule`, "PUT", { expectedRevision: 0, policy: { priority: 9 } }), 200);
    const group = await Promise.all([
      { channelId: winnerChannel, listingId: input.listingId },
      { channelId: other.channelId, listingId: other.listingId },
    ].map(async ({ channelId, listingId }) => {
      const target = { listingId, warehouseId: offline.warehouseId };
      const preview = await member(`${channelPath(channelId)}/availability?${new URLSearchParams(target)}`);
      expectStatus(preview, 200);
      return { channelId, ...target, requestRef: randomUUID(), quantity: 5, unitCode: "piece", expectedStockRevision: preview.json().stockRevision };
    }));
    const batch = await member("/commerce/stock/allocations/batch", "POST", group);
    expectStatus(batch, 200);
    expect(batch.json().results).toMatchObject([
      { channelId: other.channelId, receipt: { quantity: 5 }, error: null },
      { channelId: winnerChannel, receipt: null, error: "STOCK_UNAVAILABLE" },
    ]);
    const otherKey = await issue(fixture.installation, [], { grants: [{ channelId: other.channelId, capabilities: stockCapabilities }] });
    const otherConnector = `${prefix}/channels/${other.channelId}`;
    const mismatch = await machine(otherKey.token, `${otherConnector}/stock/publication-reports`, "POST", {
      allocationId: batch.json().results[0].receipt.id, requestRef: randomUUID(), expectedRevision: 1,
      sequence: 1, appliedQuantity: 6, platformRevision: "platform-reported-too-much",
    });
    expectStatus(mismatch, 200);
    expect(mismatch.json()).toMatchObject({ releasedQuantity: 0, observedQuantity: 6 });
    const fenced = await machine(otherKey.token, `${otherConnector}/stock/availability?listingId=${other.listingId}`);
    expectStatus(fenced, 200);
    expect(fenced.json()).toMatchObject({
      status: "blocked", conflictCode: "COMMERCE_STOCK_RECONCILIATION_REQUIRED",
      allocatedQuantity: 5, publishableQuantity: 0,
    });
  });

  it("prunes bounded snapshot entries and only the expiry prefix of a journal stream", async () => {
    // Retention sweeps the entire project. Keep other scenarios out of its deletion budget.
    const retentionScope = await setup();
    const { workspaceId, projectId } = retentionScope;
    const tenant = { workspaceId, projectId };
    const fixture = await scoped(workspaceId, projectId, async tx => {
      const installation = await tx.commerceInstallation.create({ data: {
        ...tenant, name: "Synthetic retention", connectorType: "test-fixture",
      } });
      const account = await tx.commercePlatformAccount.create({ data: {
        ...tenant, installationId: installation.id, platformType: "fixture-retention",
        providerNamespace: "test", externalAccountId: "retention", name: "Synthetic retention",
      } });
      const channel = await tx.commerceChannel.create({ data: {
        ...tenant, accountId: account.id, externalChannelId: "retention", name: "Synthetic retention",
        kind: "shop", locale: "en", currency: "EUR",
      } });
      const base = { ...tenant, channelId: channel.id, stream: "stock", contextHash: "a".repeat(64), revision: 1 };
      const cursor = await tx.commerceSyncCursor.create({ data: { ...base, expiresAt: new Date(Date.now() - 3_600_000) } });
      const snapshot = await tx.commerceSyncSnapshot.create({ data: {
        ...base, expiresAt: new Date(Date.now() - 3_600_000), cursorId: cursor.id, paged: true, payload: { format: "paged" },
      } });
      await tx.commerceSyncSnapshotEntry.createMany({ data: Array.from({ length: 2049 }, (_, i) => ({
        ...tenant, snapshotId: snapshot.id, entryKey: String(i).padStart(6, "0"), payload: { index: i },
      })) });
      const expired = new Date(Date.now() - 31 * 86_400_000);
      const journal = { ...tenant, channelId: channel.id, stream: "stock", operation: "tombstone" };
      await tx.commerceChannelChange.createMany({ data: [
        { ...journal, revision: 1, createdAt: expired },
        { ...journal, revision: 2, createdAt: new Date() },
        { ...journal, revision: 3, createdAt: expired },
      ] });
      return { snapshot: snapshot.id, channel: channel.id };
    });
    const read = () => scopedRead(workspaceId, projectId, async tx => ({
      entries: await tx.commerceSyncSnapshotEntry.count({ where: { snapshotId: fixture.snapshot } }),
      snapshots: await tx.commerceSyncSnapshot.count({ where: { id: fixture.snapshot } }),
      revisions: (await tx.commerceChannelChange.findMany({
        where: { ...tenant, channelId: fixture.channel, stream: "stock" }, orderBy: { revision: "asc" },
        select: { revision: true },
      })).map(row => row.revision),
    }));

    await commerceSyncRetention.run(retentionScope);
    expect(await read()).toEqual({ entries: 1, snapshots: 1, revisions: [2, 3] });
    await commerceSyncRetention.run(retentionScope);
    expect(await read()).toEqual({ entries: 0, snapshots: 0, revisions: [2, 3] });
  });
});
