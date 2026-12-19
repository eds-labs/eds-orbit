import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { recordPayment } from "../src/modules/finance/payments.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { registerModules } from "../src/modules/registry.ts";
import { createOrderDraft } from "../src/modules/sales/order-drafts.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  issueDelivery,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import {
  capabilityFeatures,
  executeCapability,
} from "../src/platform/agents/capabilities.ts";
import { agentFeatures } from "../src/platform/agents/features.ts";
import {
  projectCapabilities,
  projectMemberScope,
} from "../src/platform/agents/project-calls.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import { registeredAssistants } from "../src/platform/modules/contributions.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";
import {
  cimdFetchFor,
  clientIp,
  createFlowDriver,
  metadata,
  type Json,
} from "./mcp-oauth-flow-helpers.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const protocol = "2026-07-28";
const saleScope = "orbit:sales.read";
const baseScopes = "openid email profile offline_access orbit:read";
const allScopes = `${baseScopes} ${saleScope}`;
const clients = {
  sales: `https://client.test/sales-${randomUUID()}.json`,
  unconsented: `https://client.test/sales-unconsented-${randomUUID()}.json`,
};
const cimdFetch = cimdFetchFor(
  Object.fromEntries(
    Object.values(clients).map((id) => [
      id,
      metadata(id, { scope: allScopes }),
    ]),
  ),
);
const tools = [
  "sales_clarification_list",
  "sales_order_document_flow",
  "sales_order_get",
  "sales_orders_list",
] as const;
type SalesTool = (typeof tools)[number];
const privateAddress = "Synthetic restricted billing address";
const bankReference = "Synthetic private banking transaction";
const longCustomerName = "Synthetic customer " + '"\\'.repeat(100);
const day = "2026-12-11";

async function activateSales(
  fixture: Awaited<ReturnType<typeof shippingFixture>>,
) {
  const { workspaceId, projectId, people } = fixture;
  for (const moduleId of ["sales", "finance", "inventory", "crm"]) {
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

describe.skipIf(!enabled)("AP08.41 Sales reads through the MCP gateway", () => {
  let api: Awaited<ReturnType<typeof buildServer>>;
  let gateway: FastifyInstance;
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let foreign: Awaited<ReturnType<typeof shippingFixture>>;
  let config: ReturnType<typeof loadConfig>;
  let cookie: string;
  let token: string;
  let unconsentedToken: string;
  let orderId: string;
  let lineId: string;
  let draftId: string;
  let shortageOrderId: string;
  let deliveryId: string;
  let wideOrder: { id: string; deliveredId: string };
  let issuedId: string;
  let financeInvoiceId: string;
  let foreignOrderId: string;
  let paymentId: string;
  let paymentEntryId: string;
  let salesLicensed = true;

  const driver = createFlowDriver({
    app: () => api,
    config: () => config,
    cookie: () => cookie,
    selection: () => ({
      workspaceId: fixture.workspaceId,
      projectIds: [fixture.projectId],
    }),
    defaultClientId: clients.sales,
  });

  async function connect(clientId: string, scope: string) {
    const flow = await driver.connect({
      clientId,
      scope,
      consent: { scopes: scope.split(" ") },
    });
    const response = await driver.exchange(flow, { client_id: clientId });
    expect(response.statusCode).toBe(200);
    expect(response.json().scope.split(" ")).toEqual(
      expect.arrayContaining(scope.split(" ")),
    );
    return response.json().access_token as string;
  }

  async function rpc(
    method: "tools/list" | "tools/call",
    params: Json,
    bearer: string,
  ) {
    const response = await gateway.inject({
      method: "POST",
      url: "/mcp",
      remoteAddress: clientIp(),
      headers: {
        "content-type": "application/json",
        "mcp-protocol-version": protocol,
        "mcp-method": method,
        ...(method === "tools/call" ? { "mcp-name": params.name } : {}),
        authorization: `Bearer ${bearer}`,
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
              name: "sales-mcp-test",
              version: "1",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
    });
    expect(response.statusCode).toBe(200);
    return response.json<Json>();
  }

  const call = (name: SalesTool, args: Json = {}, bearer = token) =>
    rpc(
      "tools/call",
      { name, arguments: { projectId: fixture.projectId, ...args } },
      bearer,
    );

  async function read(name: SalesTool, args: Json = {}) {
    const response = await call(name, args);
    expect(response.result, JSON.stringify(response)).toMatchObject({
      structuredContent: { schemaVersion: 1, result: expect.any(Object) },
    });
    expect(response.result.isError).toBeFalsy();
    return response.result.structuredContent.result as Json;
  }

  async function rest(path: string) {
    const result = await driver.inject({
      url: `/api/projects/${fixture.projectId}/finance/sales${path}`,
    });
    expect(result.statusCode, result.body).toBe(200);
    return result.json<Json>();
  }

  async function scout(bearer = token) {
    const response = await rpc("tools/list", {}, bearer);
    return (response.result.tools as Json[]).filter(({ name }) =>
      name.startsWith("sales_"),
    );
  }

  function assertDenied(response: Json) {
    expect(
      response.result?.isError === true || response.error !== undefined,
    ).toBe(true);
    expect(response.result?.structuredContent?.result).toBeUndefined();
  }

  function setSales(enabled: boolean) {
    return fixture.run((tx) =>
      tx.projectModule.update({
        where: {
          workspaceId_projectId_moduleId: {
            workspaceId: fixture.workspaceId,
            projectId: fixture.projectId,
            moduleId: "sales",
          },
        },
        data: { enabled },
      }),
    );
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MCP_OAUTH: "true",
      ORBIT_MCP_GATEWAY: "true",
      ORBIT_MCP_CIMD_HOSTS: "client.test",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_CRM: "true",
      ORBIT_SALES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    registerModules();
    setEntitlementsResolver(() => {
      const grant = defaultEntitlements();
      return {
        ...grant,
        modulesAllowed: new Set(
          [...grant.modulesAllowed!].filter(
            (id) => salesLicensed || id !== "sales",
          ),
        ),
      };
    });
    config = loadConfig();
    api = await buildServer(undefined, { cimdFetch });
    await api.listen({ port: 0, host: "127.0.0.1" });
    const { port } = api.server.address() as { port: number };
    gateway = await buildMcpServer({
      cimdFetch,
      jwksUrl: `http://127.0.0.1:${port}/api/auth/jwks`,
    });
    fixture = await shippingFixture();
    foreign = await shippingFixture();
    await activateSales(fixture);
    await activateSales(foreign);
    foreignOrderId = (await foreign.replayShopMessage()).id;

    await fixture.run(async (tx, scope) => {
      const outOfStock = await createStockItem(tx, scope, {
        sku: "AP08.41-EMPTY",
        variant: "Synthetic part on backorder",
        unit: "piece",
        location: "AP08.41 test warehouse",
      });
      const wideItem = await createStockItem(tx, scope, {
        sku: "AP08.41-WIDE",
        variant: "Synthetic part for wide delivery",
        unit: "piece",
        location: "AP08.41 test warehouse",
      });
      await moveStock(tx, scope, wideItem.id, {
        externalKey: "ap08-41-wide-stock",
        kind: "receipt",
        delta: 13,
        reason: "Synthetic isolated delivery test",
      });
      for (let index = 1; index <= 30; index++) {
        const offer = await createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: `AP08.41-${String(index).padStart(3, "0")}`,
          snapshot: {
            ...fixture.offerInput.snapshot,
            ...(index === 2 && {
              lines: [
                {
                  ...fixture.offerInput.snapshot.lines[0]!,
                  itemId: outOfStock.id,
                },
              ],
            }),
            ...(index === 3 && {
              lines: Array.from({ length: 13 }, (_, position) => ({
                ...fixture.offerInput.snapshot.lines[0]!,
                description: `Synthetic wide order position ${position + 1}`,
                itemId: wideItem.id,
                quantity: 1,
              })),
            }),
            recipient: {
              ...fixture.offerInput.snapshot.recipient,
              name: longCustomerName,
              address: privateAddress,
            },
          },
        });
        await acceptOffer(tx, scope, offer.id);
        const order = await createOrder(tx, scope, offer.id);
        if (index === 1) {
          orderId = order.id;
          lineId = order.lines[0]!.id;
        }
        if (index === 2) shortageOrderId = order.id;
        if (index === 3) {
          const lines = order.lines.map(({ id }) => ({
            lineId: id,
            quantity: 1,
          }));
          await reserve(tx, scope, order.id, {
            externalKey: "ap08-41-wide-reserve",
            lines,
          });
          const delivery = await deliver(tx, scope, order.id, {
            externalKey: "ap08-41-wide-delivery",
            deliveredOn: day,
            lines,
          });
          wideOrder = { id: order.id, deliveredId: delivery.id };
        }
      }
      const { counterpartyId } = await tx.crmCompany.findUniqueOrThrow({
        where: { id: fixture.companies.customerA!.id },
        select: { counterpartyId: true },
      });
      if (!counterpartyId)
        throw new Error("Synthetic customer must have a party");
      const customer = await tx.salesCustomerProfile.create({
        data: {
          id: randomUUID(),
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          partnerId: counterpartyId,
          number: 1,
        },
      });
      const draft = await createOrderDraft(tx, scope, {
        id: randomUUID(),
        customerId: customer.id,
        currency: "EUR",
        address: {
          street: privateAddress,
          postalCode: "12345",
          city: "Synthetic City",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: "Synthetic unconfirmed consulting work",
            quantity: 3,
            unit: "hour",
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      });
      draftId = draft.id;
      await saveCompanyData(tx, scope, {
        version: 0,
        profile: {
          ...emptyCompanyProfile,
          legalName: "Synthetic AP08.41 issuer",
          address: {
            ...emptyCompanyProfile.address,
            street: "1 Test Street",
            city: "Test",
            country: "DE",
          },
        },
      });
      const issuer = await releaseIssuer(tx, scope, {
        profileVersion: 1,
        confirmed: true,
        fields: ["legalName", "address"],
      });
      await reserve(tx, scope, orderId, {
        externalKey: "ap08-41-reserve",
        lines: [{ lineId, quantity: 2 }],
      });
      const delivery = await deliver(tx, scope, orderId, {
        externalKey: "ap08-41-delivery",
        deliveredOn: day,
        lines: [{ lineId, quantity: 1 }],
      });
      deliveryId = delivery.id;
      const issued = await issueDelivery(tx, scope, delivery.id, {
        issuerReleaseId: issuer.id,
        issueDate: day,
        dueDate: day,
        confirmed: true,
      });
      issuedId = issued.id;
      if (!issued.invoiceId)
        throw new Error("Synthetic Sales invoice did not post to Finance");
      financeInvoiceId = issued.invoiceId;
      const account = await tx.financeAccount.findFirstOrThrow({
        where: { projectId: fixture.projectId, code: "1000" },
      });
      const payment = await recordPayment(tx, scope, {
        direction: "incoming",
        accountId: account.id,
        date: day,
        currency: "EUR",
        amountMicros: 10_000_000n,
        reference: bankReference,
        allocations: [
          { invoiceId: financeInvoiceId, amountMicros: 10_000_000n },
        ],
      });
      paymentId = payment.paymentId;
      paymentEntryId = payment.entryId;
    });

    const { email, password } = fixture.people.editor!;
    const login = await driver.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      session: false,
      payload: { email, password },
    });
    expect(login.statusCode).toBe(200);
    const cookies = login.headers["set-cookie"];
    cookie = (Array.isArray(cookies) ? cookies : [cookies!])
      .map((value) => value.split(";")[0])
      .join("; ");
    token = await connect(clients.sales, allScopes);
    unconsentedToken = await connect(clients.unconsented, baseScopes);
  }, 120_000);

  afterAll(async () => {
    await gateway?.close();
    await api?.close();
    const people = [fixture, foreign]
      .filter(Boolean)
      .flatMap(({ people }) => Object.values(people).map(({ id }) => id));
    for (const instance of [fixture, foreign]) {
      if (instance)
        await authDb.workspace.deleteMany({
          where: { id: instance.workspaceId },
        });
    }
    await authDb.mcpGrantEvent.deleteMany({
      where: { userId: { in: people } },
    });
    await authDb.oauthClient.deleteMany({
      where: { clientId: { in: Object.values(clients) } },
    });
    await authDb.user.deleteMany({ where: { id: { in: people } } });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  it("advertises four closed read tools and requires explicit Sales consent to call them", async () => {
    const listed = await scout(unconsentedToken);
    const ap08 = listed.filter(({ name }) =>
      (tools as readonly string[]).includes(name),
    );
    expect(ap08.map(({ name }) => name)).toEqual(tools);
    for (const tool of ap08) {
      expect(tool).toMatchObject({
        annotations: { readOnlyHint: true, openWorldHint: false },
        inputSchema: { additionalProperties: false },
        outputSchema: { additionalProperties: false },
        securitySchemes: [
          { type: "oauth2", scopes: ["orbit:read", saleScope] },
        ],
      });
      expect(tool.inputSchema.required).toContain("projectId");
    }
    assertDenied(
      await rpc(
        "tools/call",
        { name: "sales_orders_list", arguments: {} },
        token,
      ),
    );
    const response = await call("sales_orders_list", {}, unconsentedToken);
    assertDenied(response);
    expect(response.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
    expect(response.result._meta["mcp/www_authenticate"]).toEqual(
      expect.arrayContaining([expect.stringContaining(saleScope)]),
    );
  });

  it("pages the native order list before returning a bounded approved field set", async () => {
    const query = {
      q: "AP08.41-",
      sort: "orderNumber",
      direction: "asc",
      pageSize: 25,
    };
    const native = await rest(
      "/orders?" + new URLSearchParams({ ...query, pageSize: "25" }),
    );
    const page = await read("sales_orders_list", query);
    expect(page).toMatchObject({ total: 30, page: 1, pageSize: 25 });
    expect(page.items.map(({ id }: Json) => id)).toEqual(
      native.items.map(({ id }: Json) => id),
    );
    expect(page.items[0]).toMatchObject({
      id: orderId,
      orderNumber: "AP08.41-001",
    });
    for (const field of [
      "paymentStatus",
      "availability",
      "shippingStatus",
      "orderValue",
      "clarification",
      "source",
      "fulfillment",
      "deliveryDate",
    ])
      expect(page.items[0]).not.toHaveProperty(field);
    expect(page.groupCounts).not.toHaveProperty("missing_stock");
    assertDenied(await call("sales_orders_list", { workGroup: "deliverable" }));
    expect(native.items[0].customerName).toBe(longCustomerName);
    expect(page.items).toHaveLength(25);
    for (const { customerName } of page.items) {
      expect(longCustomerName.startsWith(customerName)).toBe(true);
      expect(JSON.stringify(customerName).length - 2).toBeLessThanOrEqual(80);
    }
    expect(
      JSON.stringify({ schemaVersion: 1, result: page }).length,
    ).toBeLessThan(12_000);
    const next = await read("sales_orders_list", { ...query, page: 2 });
    expect(next.items).toHaveLength(5);
    expect(next.items[0].orderNumber).toBe("AP08.41-026");
    const response = await call("sales_orders_list", { pageSize: 26 });
    assertDenied(response);
    expect(JSON.stringify(response)).not.toContain(privateAddress);
  });

  it("matches authorized order detail and clarification, including draft line quantities", async () => {
    const native = await rest(`/orders/${orderId}`);
    const record = await read("sales_order_get", { orderId });
    expect(record).toMatchObject({
      id: native.id,
      orderNumber: native.externalKey,
      total: 1,
    });
    expect(record.lines[0]).toMatchObject({
      id: lineId,
      description: native.lines[0].description,
      quantity: native.lines[0].quantity,
      reserved: native.lines[0].reserved,
      delivered: native.lines[0].delivered,
      outstanding: native.lines[0].outstanding,
    });
    expect(JSON.stringify(record)).not.toContain(privateAddress);
    expect(
      await read("sales_order_get", { orderId, page: 2, pageSize: 1 }),
    ).toMatchObject({
      lines: [],
      total: 1,
    });
    const nativeDraft = await rest(`/order-drafts/${draftId}`);
    const draft = await read("sales_order_get", { orderId: draftId });
    expect(draft).toMatchObject({
      id: nativeDraft.id,
      orderNumber: nativeDraft.reference,
      orderStatus: nativeDraft.status,
      total: 1,
      lines: [
        {
          id: nativeDraft.lines[0].id,
          quantity: nativeDraft.lines[0].quantity,
        },
      ],
    });
    expect(JSON.stringify(draft)).not.toContain(privateAddress);

    const nativeCockpit = await rest(
      "/cockpit?kind=order_clarification&pageSize=16",
    );
    const clarification = await read("sales_clarification_list", {
      pageSize: 16,
    });
    expect(clarification).toMatchObject({
      total: nativeCockpit.total,
      page: 1,
      pageSize: 16,
    });
    expect(
      clarification.items.map(({ id, cause, action }: Json) => ({
        id,
        cause,
        action,
      })),
    ).toEqual(
      nativeCockpit.items.map(({ id, cause, action }: Json) => ({
        id,
        cause,
        action: { kind: action.kind, id: action.id },
      })),
    );
    expect(
      nativeCockpit.items.find(({ cause }: Json) => cause === "stock_shortage"),
    ).toMatchObject({
      customerName: expect.any(String),
      action: { id: shortageOrderId, lineId: expect.any(String) },
    });
    for (const item of clarification.items) {
      expect(item).not.toHaveProperty("customerName");
      expect(item.action).not.toHaveProperty("lineId");
    }
    expect(clarification.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cause: "draft_needs_release",
          action: { kind: "order", id: draftId },
        }),
        expect.objectContaining({
          cause: "stock_shortage",
          action: { kind: "order", id: shortageOrderId },
        }),
      ]),
    );
  });

  it("offers Sales reads to the project Assistant and configured agents without the MCP work-order switch", async () => {
    vi.stubEnv("ORBIT_MCP_TASKS", "false");
    const scope = await projectMemberScope({
      workspaceId: fixture.workspaceId,
      projectId: fixture.projectId,
      userId: fixture.people.editor!.id,
    });
    const assistant = await projectCapabilities(scope, {
      channel: "assistant",
      features: (enabled) =>
        capabilityFeatures(registeredAssistants(enabled), {
          toolSearch: false,
          moduleOperations: false,
        }),
    });
    const agent = await projectCapabilities(scope, {
      channel: "agent",
      features: agentFeatures,
    });
    for (const available of [assistant, agent]) {
      const sales = available.filter(({ name }) => name.startsWith("sales_"));
      expect(sales.map(({ name }) => name).sort()).toEqual(tools);
      const detail = sales.find(({ name }) => name === "sales_order_get")!;
      const result = await executeCapability(
        detail,
        {
          scope,
          runId: randomUUID(),
          conversationId: randomUUID(),
          callIndex: 0,
        },
        { orderId },
        { validate: "host" },
      );
      expect(result.output).toEqual({
        schemaVersion: 1,
        result: await read("sales_order_get", { orderId }),
      });
    }
  });

  it("returns the selected native commercial graph and hides a real private Finance node", async () => {
    const native = await rest(`/orders/${orderId}/document-flow`);
    expect(native.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "payment",
          id: paymentId,
          paymentEntryId,
        }),
      ]),
    );
    const graph = await read("sales_order_document_flow", { orderId });
    expect(graph).toMatchObject({
      deliveryStatus: native.deliveryStatus,
      partial: false,
    });
    expect(graph.nodes.map(({ kind, id }: Json) => ({ kind, id }))).toEqual(
      native.nodes
        .filter(({ kind }: Json) => kind !== "payment")
        .map(({ kind, id }: Json) => ({ kind, id })),
    );
    expect(graph.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "delivery", id: deliveryId }),
        expect.objectContaining({ kind: "invoice", id: issuedId }),
      ]),
    );
    const nodeKeys = new Set(
      graph.nodes.map(({ kind, id }: Json) => `${kind}:${id}`),
    );
    expect(
      graph.edges.every(
        ({ from, to }: Json) => nodeKeys.has(from) && nodeKeys.has(to),
      ),
    ).toBe(true);
    for (const hidden of [
      paymentId,
      paymentEntryId,
      financeInvoiceId,
      bankReference,
    ])
      expect(JSON.stringify(graph)).not.toContain(hidden);

    const nativeLine = await rest(
      `/orders/${orderId}/document-flow?lineId=${lineId}`,
    );
    const lineGraph = await read("sales_order_document_flow", {
      orderId,
      lineId,
    });
    expect(lineGraph).toMatchObject({
      lineId,
      deliveryStatus: nativeLine.deliveryStatus,
    });
    expect(lineGraph.nodes.map(({ kind, id }: Json) => ({ kind, id }))).toEqual(
      nativeLine.nodes.map(({ kind, id }: Json) => ({ kind, id })),
    );
  });

  it("marks an oversized commercial graph partial and keeps its direct delivery path", async () => {
    const native = await rest(`/orders/${wideOrder.id}/document-flow`);
    expect(
      native.edges.some(({ positions }: Json) => positions.length > 12),
    ).toBe(true);
    const bounded = await read("sales_order_document_flow", {
      orderId: wideOrder.id,
    });
    expect(bounded).toMatchObject({ partial: true });
    expect(bounded.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: `order:${wideOrder.id}`,
          to: `delivery:${wideOrder.deliveredId}`,
        }),
      ]),
    );
    expect(
      bounded.edges.every(({ positions }: Json) => positions.length <= 12),
    ).toBe(true);
    const keys = new Set(
      bounded.nodes.map(({ kind, id }: Json) => `${kind}:${id}`),
    );
    expect(
      bounded.edges.every(
        ({ from, to }: Json) => keys.has(from) && keys.has(to),
      ),
    ).toBe(true);
  });

  it("refuses an unselected project, a foreign order and a forged position", async () => {
    for (const projectId of [fixture.otherProjectId, foreign.projectId]) {
      expect(
        (await call("sales_orders_list", { projectId })).result
          .structuredContent,
      ).toMatchObject({ code: "NOT_FOUND" });
    }
    for (const [name, args] of [
      ["sales_order_get", { orderId: foreignOrderId }],
      ["sales_order_document_flow", { orderId: foreignOrderId }],
      ["sales_order_document_flow", { orderId, lineId: randomUUID() }],
    ] as const) {
      const response = await call(name, args);
      assertDenied(response);
      expect(response.result.structuredContent).toMatchObject({
        code: "NOT_FOUND",
      });
      expect(JSON.stringify(response)).not.toContain(foreignOrderId);
    }
  });

  it("respects loss of Inventory permissions between calls without hiding available Sales-only clarification", async () => {
    const binding = {
      workspaceId: fixture.workspaceId,
      projectId: fixture.projectId,
      userId: fixture.people.editor!.id,
      moduleId: "inventory",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...binding, role: "none" },
    });
    try {
      await expect(
        read("sales_clarification_list", { q: "AP08.41-002" }),
      ).resolves.toMatchObject({ items: [], total: 0 });
      const remaining = await read("sales_clarification_list");
      expect(remaining.items).toMatchObject([
        { cause: "draft_needs_release", action: { id: draftId } },
      ]);
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({ where: binding });
    }
    const restored = await read("sales_clarification_list", {
      q: "AP08.41-002",
    });
    expect(restored.items).toMatchObject([
      { cause: "stock_shortage", action: { id: shortageOrderId } },
    ]);
  });

  it("reevaluates Sales role, activation and entitlement with the same OAuth token", async () => {
    const binding = {
      workspaceId: fixture.workspaceId,
      projectId: fixture.projectId,
      userId: fixture.people.editor!.id,
      moduleId: "sales",
    };
    async function denied() {
      expect(await scout()).toEqual([]);
      assertDenied(await call("sales_orders_list", { page: 2 }));
      assertDenied(await call("sales_order_get", { orderId }));
    }
    await authDb.projectMemberModuleRole.create({
      data: { ...binding, role: "none" },
    });
    try {
      await denied();
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({ where: binding });
    }
    expect(await scout()).toHaveLength(9);
    await setSales(false);
    try {
      await denied();
    } finally {
      await setSales(true);
    }
    expect(await scout()).toHaveLength(9);
    salesLicensed = false;
    try {
      await denied();
    } finally {
      salesLicensed = true;
    }
    expect(await scout()).toHaveLength(9);
    const grant = await authDb.mcpGrant.findFirstOrThrow({
      where: { workspaceId: fixture.workspaceId, clientId: clients.sales },
    });
    await authDb.mcpGrant.update({
      where: { id: grant.id },
      data: { modules: ["finance"] },
    });
    try {
      await denied();
    } finally {
      await authDb.mcpGrant.update({
        where: { id: grant.id },
        data: { modules: grant.modules },
      });
    }
    expect(await scout()).toHaveLength(9);
  });
});
