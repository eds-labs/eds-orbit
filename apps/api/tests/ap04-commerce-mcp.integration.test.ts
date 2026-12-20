import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import { data } from "../src/shared.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";
import { cimdFetchFor, clientIp, createFlowDriver, metadata, type Json } from "./mcp-oauth-flow-helpers.ts";

const protocol = "2026-07-28";
const oldScopes = "openid email profile offline_access orbit:read orbit:propose";
const erpScopes = oldScopes + " orbit:inventory.read orbit:logistics.read orbit:inventory.propose";
const clientId = `https://client.test/ap04-commerce-${randomUUID()}.json`;
const cimdFetch = cimdFetchFor({ [clientId]: metadata(clientId, { scope: erpScopes }) });
const stock = "inventory_stock_availability";
const ledger = "inventory_stock_ledger";
const planning = "inventory_stock_planning";
const shipments = "logistics_shipments_list";
const eligibility = "logistics_shipment_eligibility";
const proposal = "inventory_propose_stock_block";
const names = [stock, ledger, planning, shipments, eligibility, proposal];
type Actor = "owner" | "editor" | "viewer";

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP04.12 project-scoped Commerce MCP", () => {
  let api: Awaited<ReturnType<typeof buildServer>>;
  let gateway: Awaited<ReturnType<typeof buildMcpServer>>;
  let f: Awaited<ReturnType<typeof shippingFixture>>;
  let config: ReturnType<typeof loadConfig>;
  let previousGrant: string;
  let editorGrant: string;
  let viewerGrant: string;
  let target: { articleId: string; warehouseId: string };
  let positionId: string;
  const cookies = new Map<Actor, string>();

  const driver = (actor: Actor) =>
    createFlowDriver({
      app: () => api,
      config: () => config,
      cookie: () => cookies.get(actor) ?? "",
      defaultClientId: clientId,
      selection: () => ({ workspaceId: f.workspaceId, projectIds: [f.projectId] }),
    });
  const apiPath = (suffix: string) => `/api/projects/${f.projectId}${suffix}`;

  async function connect(actor: Actor, consented: string) {
    const session = driver(actor);
    const flow = await session.connect({
      clientId,
      scope: erpScopes,
      consent: { scopes: consented.split(" ") },
    });
    const issued = await session.exchange(flow, { client_id: clientId });
    expect(issued.statusCode).toBe(200);
    expect(issued.json().scope.split(" ").sort()).toEqual(consented.split(" ").sort());
    return issued.json().access_token as string;
  }

  async function rpc(token: string, method: "tools/list" | "tools/call", params: Json) {
    const response = await gateway.inject({
      method: "POST",
      url: "/mcp",
      remoteAddress: clientIp(),
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "mcp-protocol-version": protocol,
        "mcp-method": method,
        ...(method === "tools/call" ? { "mcp-name": String(params.name) } : {}),
      },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocol,
            "io.modelcontextprotocol/clientInfo": { name: "ap04-commerce", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
    });
    expect(response.statusCode).toBe(200);
    return response.json<Json>();
  }

  const call = (token: string, name: string, args: Json) =>
    rpc(token, "tools/call", { name, arguments: { projectId: f.projectId, ...args } });
  async function offered(token: string) {
    const result = await rpc(token, "tools/list", {});
    return (result.result.tools as Array<{ name: string }>).map(({ name }) => name);
  }
  function content(response: Json) {
    expect(response.result?.isError, JSON.stringify(response)).toBeFalsy();
    expect(response.result?.structuredContent, JSON.stringify(response)).toBeDefined();
    return response.result.structuredContent as Json;
  }
  function denied(response: Json) {
    expect(response.error !== undefined || response.result?.isError === true).toBe(true);
    expect(response.result?.structuredContent?.actionRequestId).toBeUndefined();
  }

  async function inventoryPost(path: string, payload: Json) {
    const response = await driver("owner").inject({
      method: "POST",
      url: apiPath("/inventory" + path),
      payload,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Json>();
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MCP_OAUTH: "true",
      ORBIT_MCP_GATEWAY: "true",
      ORBIT_MCP_CIMD_HOSTS: "client.test",
      ORBIT_MCP_PROPOSALS: "true",
      ORBIT_MCP_TASKS: "false",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_FINANCE: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    })) vi.stubEnv(key, value);
    config = loadConfig();
    api = await buildServer(undefined, { cimdFetch });
    await api.listen({ port: 0, host: "127.0.0.1" });
    const { port } = api.server.address() as { port: number };
    gateway = await buildMcpServer({
      cimdFetch,
      jwksUrl: `http://127.0.0.1:${port}/api/auth/jwks`,
    });
    f = await shippingFixture();
    for (const moduleId of ["inventory", "logistics"]) {
      await authDb.organizationModule.create({
        data: {
          workspaceId: f.workspaceId,
          moduleId,
          enabled: true,
          changedBy: f.people.owner!.id,
        },
      });
      await f.run((tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: f.workspaceId,
            projectId: f.projectId,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          },
        }),
      );
    }
    for (const actor of ["owner", "editor", "viewer"] as const) {
      const { email, password } = f.people[actor]!;
      const response = await driver(actor).inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        session: false,
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const header = response.headers["set-cookie"];
      cookies.set(actor, (Array.isArray(header) ? header : [header!])
        .map((value) => value.split(";")[0]).join("; "));
    }
    previousGrant = await connect("owner", oldScopes);
    editorGrant = await connect("editor", erpScopes);
    viewerGrant = await connect("viewer", erpScopes);

    const warehouseId = randomUUID();
    await inventoryPost("/warehouses", { id: warehouseId, code: "MCP-LOCAL", name: "Synthetic warehouse" });
    const locationId = randomUUID();
    await inventoryPost(`/warehouses/${warehouseId}/locations`, {
      id: locationId, code: "BIN-1", name: "Synthetic bin", zone: "storage",
    });
    const article = await inventoryPost("/articles", {
      sku: "AP04-MCP-LOCAL", name: "Synthetic article", baseUnitCode: "piece", activate: true,
    });
    target = { articleId: article.id, warehouseId };
    const position = await inventoryPost(`/articles/${article.id}/positions`, { locationId });
    positionId = position.positions[0].id;
    await inventoryPost(`/items/${positionId}/movements`, {
      externalKey: randomUUID(), kind: "receipt", delta: 8, reason: "Synthetic receipt comment",
    });
  }, 120_000);

  afterAll(async () => {
    await gateway?.close();
    await api?.close();
    if (f) {
      const ids = Object.values(f.people).map(({ id }) => id);
      await authDb.workspace.deleteMany({ where: { id: f.workspaceId } });
      await authDb.mcpGrantEvent.deleteMany({ where: { userId: { in: ids } } });
      await authDb.user.deleteMany({ where: { id: { in: ids } } });
    }
    await authDb.oauthClient.deleteMany({ where: { clientId } });
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  it("requires explicit content scopes and current module roles on the real gateway", async () => {
    const withReadConsent = await offered(editorGrant);
    expect(withReadConsent).toEqual(expect.arrayContaining([stock, ledger, planning, shipments, eligibility]));
    expect(withReadConsent).not.toContain(proposal);
    const discovery = (await rpc(previousGrant, "tools/list", {})).result.tools as Json[];
    for (const [name, scope] of [
      [stock, "orbit:inventory.read"],
      [ledger, "orbit:inventory.read"],
      [planning, "orbit:inventory.read"],
      [shipments, "orbit:logistics.read"],
      [eligibility, "orbit:logistics.read"],
    ]) {
      expect(discovery.find((tool) => tool.name === name)).toMatchObject({
        annotations: { readOnlyHint: true },
        securitySchemes: [{ type: "oauth2", scopes: ["orbit:read", scope] }],
      });
    }
    const viewerTools = await offered(viewerGrant);
    for (const name of names) expect(viewerTools).not.toContain(name);
    denied(await call(previousGrant, stock, target));
    denied(await call(previousGrant, shipments, { cursor: null, limit: 1 }));
    denied(await call(viewerGrant, stock, target));
    const snapshot = content(await call(editorGrant, stock, target));
    expect(snapshot).toMatchObject({
      version: 1,
      projectId: f.projectId,
      ...target,
      baseUnitCode: "piece",
      availableQuantity: 8,
      channel: { status: "unsupported", reason: "CHANNEL_REQUIRED" },
    });
    expect(snapshot.revision).toMatch(/^[a-f0-9]{64}$/u);
    const history = content(await call(editorGrant, ledger, { positionId, limit: 1 }));
    expect(history.items).toMatchObject([{ itemId: positionId, kind: "receipt", delta: 8 }]);
    expect(JSON.stringify(history)).not.toContain("Synthetic receipt comment");
    expect(content(await call(editorGrant, shipments, { cursor: null, limit: 1 })))
      .toMatchObject({ version: 1, items: [], nextCursor: null });
    denied(await call(editorGrant, stock, { ...target, projectId: f.otherProjectId }));
    denied(await call(editorGrant, stock, { ...target, workspaceId: f.workspaceId }));
  });

  it("uses the owner approval path and exposes the new stock revision exactly once", async () => {
    vi.stubEnv("ORBIT_MCP_TASKS", "true");
    expect(await offered(editorGrant)).toContain(proposal);
    const before = content(await call(editorGrant, stock, target));
    const args = {
      itemId: positionId,
      quantity: 2,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      idempotencyKey: randomUUID(),
    };
    denied(await call(previousGrant, proposal, args));
    const pending = content(await call(editorGrant, proposal, args));
    expect(pending).toMatchObject({ status: "pending", requiresApproval: true });
    const id = pending.actionRequestId as string;
    expect(content(await call(editorGrant, proposal, args))).toMatchObject({
      actionRequestId: id, deduplicated: true, status: "pending",
    });
    expect(content(await call(editorGrant, stock, target)).revision).toBe(before.revision);

    const row = await f.run((tx) => tx.entity.findFirstOrThrow({
      where: { projectId: f.projectId, id, kind: "action_requests" },
    }));
    const decide = (actor: Actor) => driver(actor).inject({
      method: "POST",
      url: apiPath(`/action-requests/${id}/decide`),
      payload: { version: row.version, packageHash: data(row).packageHash, decision: "approve" },
    });
    expect((await decide("editor")).statusCode).toBe(403);
    const approved = await decide("owner");
    expect(approved.statusCode, approved.body).toBe(200);
    const replay = content(await call(editorGrant, proposal, args));
    expect(replay).toMatchObject({
      actionRequestId: id, deduplicated: true, status: "consumed",
    });
    const after = content(await call(editorGrant, stock, target));
    expect(after.availableQuantity).toBe(6);
    expect(after.revision).not.toBe(before.revision);
    const final = content(await call(editorGrant, ledger, { positionId, limit: 10 }));
    expect(final.items.filter((item: Json) => item.blockedDelta === 2)).toHaveLength(1);
  });
});
