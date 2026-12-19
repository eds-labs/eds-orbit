import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { registerModules } from "../src/modules/registry.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import { data } from "../src/shared.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";
import {
  cimdFetchFor,
  clientIp,
  createFlowDriver,
  metadata,
  type Json,
} from "./mcp-oauth-flow-helpers.ts";

const protocol = "2026-07-28";
const day = "2026-12-19";
const propose = "sales_price_revision_propose";
const quote = "sales_price_quote_preview";
const compare = "purchasing_article_cost_compare";
const baseScopes =
  "openid email profile offline_access orbit:read orbit:sales.read orbit:propose orbit:sales.propose";
const pricingScopes =
  baseScopes +
  " orbit:sales.pricing.read orbit:sales.pricing.propose orbit:purchasing.prices.read";
const clients = {
  authorized: `https://client.test/pr06-pricing-${randomUUID()}.json`,
  unconsented: `https://client.test/pr06-prior-grant-${randomUUID()}.json`,
};
const cimdFetch = cimdFetchFor(
  Object.fromEntries(
    Object.values(clients).map((id) => [
      id,
      metadata(id, { scope: pricingScopes }),
    ]),
  ),
);
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
type Actor = "owner" | "editor" | "viewer";
type Fixture = Awaited<ReturnType<typeof shippingFixture>>;

async function activateModules(fixture: Fixture) {
  const { workspaceId, projectId, people } = fixture;
  for (const moduleId of [
    "sales",
    "finance",
    "inventory",
    "crm",
    "purchasing",
  ]) {
    await authDb.organizationModule.upsert({
      where: { workspaceId_moduleId: { workspaceId, moduleId } },
      create: {
        workspaceId,
        moduleId,
        enabled: true,
        changedBy: people.owner!.id,
      },
      update: { enabled: true },
    });
    await fixture.run((tx) =>
      tx.projectModule.upsert({
        where: {
          workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId },
        },
        create: {
          workspaceId,
          projectId,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        },
        update: { enabled: true },
      }),
    );
  }
}

describe.skipIf(!enabled)("PR06 pricing over MCP and native approvals", () => {
  let api: Awaited<ReturnType<typeof buildServer>>;
  let gateway: FastifyInstance;
  let fixture: Fixture;
  let config: ReturnType<typeof loadConfig>;
  let token: string;
  let unconsentedToken: string;
  let editorToken: string;
  let viewerToken: string;
  const cookies = new Map<Actor, string>();

  const driver = (actor: Actor) =>
    createFlowDriver({
      app: () => api,
      config: () => config,
      cookie: () => cookies.get(actor) ?? "",
      defaultClientId: clients.authorized,
      selection: () => ({
        workspaceId: fixture.workspaceId,
        projectIds: [fixture.projectId],
      }),
    });

  async function connect(actor: Actor, clientId: string, scope: string) {
    const flow = await driver(actor).connect({
      clientId,
      scope,
      consent: { scopes: scope.split(" ") },
    });
    const response = await driver(actor).exchange(flow, {
      client_id: clientId,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().scope.split(" ")).toEqual(
      expect.arrayContaining(scope.split(" ")),
    );
    return response.json().access_token as string;
  }

  async function rpc(
    method: "tools/list" | "tools/call",
    params: Json,
    bearer = token,
  ) {
    const response = await gateway.inject({
      method: "POST",
      url: "/mcp",
      remoteAddress: clientIp(),
      headers: {
        authorization: `Bearer ${bearer}`,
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
            "io.modelcontextprotocol/clientInfo": {
              name: "pr06-mcp-pricing",
              version: "1",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Json>();
  }

  const call = (name: string, args: Json, bearer = token) =>
    rpc(
      "tools/call",
      { name, arguments: { projectId: fixture.projectId, ...args } },
      bearer,
    );

  function content(response: Json) {
    expect(response.result, JSON.stringify(response)).toHaveProperty(
      "structuredContent",
    );
    expect(response.result.isError, JSON.stringify(response)).toBeFalsy();
    return response.result.structuredContent as Json;
  }

  function denied(response: Json) {
    expect(
      response.result?.isError === true || response.error !== undefined,
    ).toBe(true);
    expect(response.result?.structuredContent?.actionRequestId).toBeUndefined();
  }

  const actionRow = (id: string) =>
    fixture.run((tx) =>
      tx.entity.findFirstOrThrow({
        where: { projectId: fixture.projectId, id, kind: "action_requests" },
      }),
    );

  const actionPath = (suffix = "") =>
    `/api/projects/${fixture.projectId}/action-requests${suffix}`;
  const decision = (id: string, payload: Json, actor: Actor = "owner") =>
    driver(actor).inject({
      method: "POST",
      url: actionPath(`/${id}/decide`),
      payload,
    });

  async function decisionPayload(id: string) {
    const row = await actionRow(id);
    return {
      version: row.version,
      packageHash: data(row).packageHash,
      decision: "approve",
    };
  }

  async function approval(id: string, payload?: Json) {
    const result = await decision(id, payload ?? (await decisionPayload(id)));
    expect(result.statusCode, result.body).toBe(200);
    return result.json<Json>();
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MCP_OAUTH: "true",
      ORBIT_MCP_GATEWAY: "true",
      ORBIT_MCP_TASKS: "true",
      ORBIT_MCP_PROPOSALS: "true",
      ORBIT_MCP_CIMD_HOSTS: "client.test",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_CRM: "true",
      ORBIT_PURCHASING: "true",
      ORBIT_SALES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    registerModules();
    config = loadConfig();
    api = await buildServer(undefined, { cimdFetch });
    await api.listen({ port: 0, host: "127.0.0.1" });
    const { port } = api.server.address() as { port: number };
    gateway = await buildMcpServer({
      cimdFetch,
      jwksUrl: `http://127.0.0.1:${port}/api/auth/jwks`,
    });
    fixture = await shippingFixture();
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", fixture.workspaceId);
    await activateModules(fixture);
    for (const actor of ["owner", "editor", "viewer"] as const) {
      const { email, password } = fixture.people[actor]!;
      const login = await driver(actor).inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        session: false,
        payload: { email, password },
      });
      expect(login.statusCode).toBe(200);
      const headers = login.headers["set-cookie"];
      cookies.set(
        actor,
        (Array.isArray(headers) ? headers : [headers!])
          .map((value) => value.split(";")[0])
          .join("; "),
      );
    }

    token = await connect("owner", clients.authorized, pricingScopes);
    unconsentedToken = await connect("owner", clients.unconsented, baseScopes);
    editorToken = await connect("editor", clients.authorized, pricingScopes);
    viewerToken = await connect("viewer", clients.authorized, pricingScopes);
  }, 120_000);
  afterAll(async () => {
    await gateway?.close();
    await api?.close();
    if (fixture) {
      const users = Object.values(fixture.people).map(({ id }) => id);
      await authDb.workspace.deleteMany({
        where: { id: fixture.workspaceId },
      });
      await authDb.mcpGrantEvent.deleteMany({
        where: { userId: { in: users } },
      });
      await authDb.user.deleteMany({ where: { id: { in: users } } });
    }
    await authDb.oauthClient.deleteMany({
      where: { clientId: { in: Object.values(clients) } },
    });
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  const projectPath = (suffix: string) =>
    `/api/projects/${fixture.projectId}${suffix}`;

  async function post(suffix: string, payload: Json) {
    const result = await driver("owner").inject({
      method: "POST",
      url: projectPath(suffix),
      payload,
    });
    expect(result.statusCode, result.body).toBe(200);
    return result.json<Json>();
  }

  async function article() {
    return post("/inventory/articles", {
      sku: `PR06-${randomUUID()}`,
      name: "Synthetic MCP price article",
      baseUnitCode: "piece",
      activate: true,
    });
  }

  const asOf = (articleId: string) => ({
    articleId,
    quantity: "1",
    currency: "EUR",
    on: day,
    unit: "piece",
  });

  const fixedPrice = (articleId: string, listId: string) => ({
    ruleId: randomUUID(),
    expectedVersion: null,
    articleId,
    listId,
    currency: "EUR",
    unitCode: "piece",
    net: "12.5",
    validFrom: day,
    validUntil: null,
  });

  const proposed = (fixed: ReturnType<typeof fixedPrice>) => ({
    idempotencyKey: randomUUID(),
    reason: "Synthetic December catalog change",
    fixedPrice: fixed,
  });

  it("advertises strict bounded tools and requires explicit pricing consent and project membership for calls", async () => {
    const rows = (await rpc("tools/list", {}, unconsentedToken)).result
      .tools as Json[];
    for (const [name, scope] of [
      ["sales_price_lists_list", "orbit:sales.pricing.read"],
      ["sales_price_list_get", "orbit:sales.pricing.read"],
      ["sales_article_price_overview", "orbit:sales.pricing.read"],
      ["sales_article_price_history", "orbit:sales.pricing.read"],
      [quote, "orbit:sales.pricing.read"],
      [compare, "orbit:purchasing.prices.read"],
      [propose, "orbit:sales.pricing.propose"],
    ]) {
      const tool = rows.find((row) => row.name === name);
      expect(tool).toMatchObject({
        inputSchema: { additionalProperties: false },
        annotations: { readOnlyHint: name !== propose, openWorldHint: false },
        securitySchemes: [
          {
            type: "oauth2",
            scopes: [name === propose ? "orbit:propose" : "orbit:read", scope],
          },
        ],
      });
      expect(tool!.inputSchema.required).toContain("projectId");
    }

    const { id } = await article();
    denied(await call(quote, asOf(id), unconsentedToken));
    denied(await call(quote, asOf(id), viewerToken));
    denied(await call(quote, { ...asOf(id), projectId: randomUUID() }));
    denied(await call(quote, { ...asOf(id), articleId: randomUUID() }));
    denied(await call(quote, { ...asOf(id), overrideNet: "1.00" }));
    denied(
      await call(quote, { ...asOf(id), partnerId: randomUUID() }, editorToken),
    );
    denied(await call("sales_price_lists_list", { pageSize: 13 }));
  });

  it("reads native list, quotes, history and supplier tiers and replays one approved revision only", async () => {
    const { id } = await article();
    const listId = randomUUID();
    await post("/sales/pricing/lists/publish", {
      listId,
      code: "MCP-LOCAL",
      name: "Local list",
      currency: "EUR",
      expectedVersion: null,
      requestId: randomUUID(),
      standard: true,
      archived: false,
      validFrom: day,
      validUntil: null,
    });
    const args = proposed(fixedPrice(id, listId));
    denied(await call(propose, args, editorToken));
    denied(
      await call(propose, {
        ...args,
        fixedPrice: { ...args.fixedPrice, listId: null },
      }),
    );
    const [left, right] = await Promise.all([
      call(propose, args),
      call(propose, args),
    ]);
    const request = content(left);
    expect(request).toMatchObject({
      status: "pending",
      requiresApproval: true,
    });
    const deduped = content(right);
    expect(deduped.actionRequestId).toBe(request.actionRequestId);
    expect([request.deduplicated, deduped.deduplicated].sort()).toEqual([
      false,
      true,
    ]);
    const old = content(await call(quote, asOf(id))).result;
    expect(old.status).toBe("unresolved");
    const action = await actionRow(request.actionRequestId);
    expect(data(action).payload.approvalContext).toMatchObject({
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      before: null,
      rule: { ruleId: args.fixedPrice.ruleId, value: { net: "12.5" } },
    });
    const exact = await decisionPayload(action.id);
    const inbox = await driver("owner").inject({ url: actionPath() });
    expect(inbox.statusCode, inbox.body).toBe(200);
    expect(inbox.json<Json>().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: action.id,
          summary: expect.objectContaining({
            pricing: data(action).payload.approvalContext,
          }),
        }),
      ]),
    );
    expect(
      (await decision(action.id, { ...exact, packageHash: "a".repeat(64) }))
        .statusCode,
    ).toBe(409);
    expect((await decision(action.id, exact, "editor")).statusCode).toBe(403);
    await approval(action.id, exact);
    await approval(action.id, exact);
    const receipt = content(await call(propose, args));
    expect(receipt).toMatchObject({
      status: "consumed",
      deduplicated: true,
      result: { kind: "fixed_price", version: 1 },
    });
    denied(await call(propose, { ...args, reason: "Changed after approval" }));
    const savedResult = content(
      await call("orbit_get_action_result", { actionRequestId: action.id }),
    );
    expect(savedResult).toMatchObject({
      status: "consumed",
      result: receipt.result,
    });

    const lists = content(
      await call("sales_price_lists_list", { q: "MCP-LOCAL", pageSize: 1 }),
    ).result;
    expect(lists.items).toMatchObject([
      { listId, name: "Local list", version: 1 },
    ]);
    const get = content(
      await call("sales_price_list_get", { listId, on: day }),
    ).result;
    expect(get).toMatchObject({ listId, currency: "EUR" });
    expect(get).not.toHaveProperty("recordedBy");
    const quoted = content(await call(quote, { ...asOf(id), listId })).result;
    expect(quoted).toMatchObject({ status: "resolved", unitNet: "12.50" });
    expect(quoted).not.toHaveProperty("evidence");
    const overview = content(
      await call("sales_article_price_overview", asOf(id)),
    ).result;
    expect(overview.items).toMatchObject([
      { list: { listId }, quote: { unitNet: "12.50" } },
    ]);
    const history = content(
      await call("sales_article_price_history", { articleId: id }),
    ).result;
    expect(history.items).toMatchObject([
      { version: 1, value: { net: "12.500000" } },
    ]);
    expect(history.items[0]).not.toHaveProperty("recordedBy");

    const partner = await fixture.run((tx, scope) =>
      tx.financeCounterparty.create({
        data: {
          id: randomUUID(),
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          name: "Synthetic MCP supplier",
          normalizedName: "synthetic mcp supplier",
          roles: ["supplier"],
          taxId: "PRIVATE-TAX-FIXTURE",
        },
      }),
    );
    const supplier = await post("/purchasing/suppliers", {
      partnerId: partner.id,
    });
    const path = `/purchasing/suppliers/${supplier.id}/sources`;
    const source = await post(path, {
      articleId: id,
      supplierSku: "PRIVATE-SUPPLIER-SKU",
    });
    await post(`${path}/${source.id}/prices`, {
      version: source.version,
      currency: "EUR",
      unitCode: "piece",
      net: "10.00",
      validFrom: day,
      conditions: { tiers: [{ minQuantity: "10", net: "8.00" }] },
    });
    const comparison = {
      articleId: id,
      quantity: "10",
      currency: "EUR",
      asOf: day,
    };
    const compared = content(await call(compare, comparison)).result;
    expect(compared.cheapest).toMatchObject({
      sourceId: source.id,
      quote: { appliedTierMinimum: "10.000000", unitNet: "8.000000" },
    });
    expect(JSON.stringify(compared)).not.toContain("PRIVATE");
    denied(await call(compare, comparison, viewerToken));
    denied(await call(compare, comparison, unconsentedToken));
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", randomUUID());
    try {
      denied(await call(compare, comparison));
    } finally {
      vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", fixture.workspaceId);
    }
    await fixture.run((tx, scope) =>
      tx.projectModule.update({
        where: {
          workspaceId_projectId_moduleId: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            moduleId: "purchasing",
          },
        },
        data: { enabled: false },
      }),
    );
    denied(await call(compare, comparison));
  });

  it("leaves a stale list proposal pending when a different exact rename was already approved", async () => {
    const listId = randomUUID();
    await post("/sales/pricing/lists/publish", {
      listId,
      code: "MCP-RENAME",
      name: "Original list",
      currency: "EUR",
      expectedVersion: null,
      requestId: randomUUID(),
      standard: false,
      archived: false,
      validFrom: day,
      validUntil: null,
    });
    const target = { listId, expectedVersion: 1, validFrom: day };
    const body = (name: string) => ({
      renameList: { ...target, name },
      reason: "Synthetic list rename",
      idempotencyKey: randomUUID(),
    });
    const stale = content(await call(propose, body("Outdated rename")));
    const fresh = content(await call(propose, body("Approved local rename")));
    await approval(fresh.actionRequestId);
    const refused = await decision(
      stale.actionRequestId,
      await decisionPayload(stale.actionRequestId),
    );
    expect(refused.statusCode, refused.body).toBe(409);
    expect(data(await actionRow(stale.actionRequestId)).status).toBe("pending");
    const result = content(
      await call("sales_price_list_get", { listId }),
    ).result;
    expect(result).toMatchObject({ version: 2, name: "Approved local rename" });
  });
});
