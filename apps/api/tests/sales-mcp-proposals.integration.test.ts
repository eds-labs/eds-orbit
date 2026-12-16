import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { registerModules } from "../src/modules/registry.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { registeredTools } from "../src/platform/modules/contributions.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import {
  authorizeDelegatedTool,
  delegatedExecution,
  type Delegation,
} from "../src/platform/tasks/delegation.ts";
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
const deliveredOn = "2026-12-11";
const draftTool = "sales_order_draft_propose";
const deliveryTool = "sales_delivery_propose";
const salesScope = "orbit:sales.propose";
const baseScopes =
  "openid email profile offline_access orbit:read orbit:sales.read orbit:propose";
const salesScopes = `${baseScopes} ${salesScope}`;
const clients = {
  authorized: `https://client.test/sales-proposal-${randomUUID()}.json`,
  unconsented: `https://client.test/sales-no-consent-${randomUUID()}.json`,
  revoked: `https://client.test/sales-revoked-${randomUUID()}.json`,
};
const cimdFetch = cimdFetchFor(
  Object.fromEntries(
    Object.values(clients).map((id) => [
      id,
      metadata(id, { scope: salesScopes }),
    ]),
  ),
);
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
type Actor = "owner" | "editor" | "viewer";
type Fixture = Awaited<ReturnType<typeof shippingFixture>>;

async function activateSales(fixture: Fixture) {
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

describe.skipIf(!enabled)(
  "AP08.42 Sales proposals through OAuth and the MCP gateway",
  () => {
    let api: Awaited<ReturnType<typeof buildServer>>;
    let gateway: FastifyInstance;
    let fixture: Fixture;
    let config: ReturnType<typeof loadConfig>;
    let customerId: string;
    let token: string;
    let unconsentedToken: string;
    let revokedToken: string;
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
          ...(method === "tools/call"
            ? { "mcp-name": String(params.name) }
            : {}),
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
                name: "ap08-sales-proposals",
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
      expect(
        response.result?.structuredContent?.actionRequestId,
      ).toBeUndefined();
    }

    const draftArgs = () => ({
      idempotencyKey: randomUUID(),
      customerId,
      address: {
        street: "Synthetic Review Street",
        postalCode: "12345",
        city: "Synthetic City",
        countryCode: "DE",
      },
      currency: "EUR",
      promisedDeliveryOn: deliveredOn,
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic consulting package",
          quantity: 3,
          unit: "hour",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    });

    async function makeDeliveryOrder() {
      return fixture.run(async (tx, scope) => {
        const stock = await createStockItem(tx, scope, {
          sku: randomUUID(),
          variant: "Synthetic delivery article",
          unit: "piece",
          location: "AP08.42 isolated warehouse",
        });
        await moveStock(tx, scope, stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 9,
          reason: "Synthetic Sales proposal receipt",
        });
        const { snapshot } = fixture.offerInput;
        const offer = await createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: randomUUID(),
          snapshot: {
            ...snapshot,
            destination: { kind: "delivery", country: "DE" },
            lines: [{ ...snapshot.lines[0]!, itemId: stock.id, quantity: 5 }],
          },
        });
        await acceptOffer(tx, scope, offer.id);
        const order = await createOrder(tx, scope, offer.id);
        return { id: order.id, lineId: order.lines[0]!.id, stockId: stock.id };
      });
    }

    const deliveryArgs = (
      order: Awaited<ReturnType<typeof makeDeliveryOrder>>,
      quantity = 2,
    ) => ({
      idempotencyKey: randomUUID(),
      orderId: order.id,
      deliveredOn,
      lines: [{ lineId: order.lineId, quantity }],
    });

    const countDrafts = () =>
      fixture.run((tx) =>
        tx.financeSaleOrder.count({
          where: { projectId: fixture.projectId, status: "draft" },
        }),
      );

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

    const receipt = async (id: string) =>
      content(await call("orbit_get_action_result", { actionRequestId: id }));

    const deliveryState = (
      order: Awaited<ReturnType<typeof makeDeliveryOrder>>,
    ) =>
      fixture.run(async (tx) => ({
        deliveries: await tx.financeDelivery.count({
          where: { projectId: fixture.projectId, orderId: order.id },
        }),
        ledger: await tx.financeStockMovement.findMany({
          where: { projectId: fixture.projectId, reason: order.id },
          orderBy: [{ kind: "asc" }, { id: "asc" }],
          select: { kind: true, delta: true, reservedDelta: true },
        }),
        line: await tx.financeSaleLine.findFirstOrThrow({
          where: { projectId: fixture.projectId, id: order.lineId },
          select: { delivered: true, reserved: true },
        }),
      }));

    const salesRest = (path: string) =>
      driver("owner").inject({
        url: `/api/projects/${fixture.projectId}/finance/sales${path}`,
      });

    const grant = (clientId = clients.authorized, actor: Actor = "editor") =>
      authDb.mcpGrant.findFirstOrThrow({
        where: {
          workspaceId: fixture.workspaceId,
          userId: fixture.people[actor]!.id,
          clientId,
          status: "active",
        },
      });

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
      await activateSales(fixture);
      customerId = await fixture.run(async (tx, scope) => {
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
          select: { counterpartyId: true },
        });
        if (!company.counterpartyId)
          throw new Error("Synthetic company needs its party");
        const customer = await tx.salesCustomerProfile.create({
          data: {
            id: randomUUID(),
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            partnerId: company.counterpartyId,
            number: 1,
          },
        });
        return customer.id;
      });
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
      token = await connect("editor", clients.authorized, salesScopes);
      unconsentedToken = await connect(
        "editor",
        clients.unconsented,
        baseScopes,
      );
      revokedToken = await connect("editor", clients.revoked, salesScopes);
      viewerToken = await connect("viewer", clients.authorized, salesScopes);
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

    it("publishes exactly two Sales proposals with explicit consent and denies an unconsented, read-only or foreign caller", async () => {
      const listed = (await rpc("tools/list", {})).result.tools as Json[];
      const tools = listed.filter(
        ({ name, annotations }) =>
          name.startsWith("sales_") && annotations?.readOnlyHint === false,
      );
      expect(tools.map(({ name }) => name).sort()).toEqual([
        deliveryTool,
        draftTool,
      ]);
      for (const tool of tools) {
        expect(tool.securitySchemes).toEqual([
          { type: "oauth2", scopes: ["orbit:propose", salesScope] },
        ]);
        expect(tool.annotations.readOnlyHint).toBe(false);
        expect(tool.inputSchema.additionalProperties).toBe(false);
        expect(tool.inputSchema.required).toEqual(
          expect.arrayContaining(["projectId", "idempotencyKey"]),
        );
      }
      const draft = draftArgs();
      const unconsented = await call(draftTool, draft, unconsentedToken);
      expect(unconsented.result.structuredContent).toMatchObject({
        code: "INSUFFICIENT_SCOPE",
      });
      expect(unconsented.result._meta["mcp/www_authenticate"][0]).toContain(
        salesScope,
      );
      denied(await call(draftTool, draft, viewerToken));
      denied(
        await call(draftTool, { ...draft, projectId: fixture.otherProjectId }),
      );
      denied(
        await call(draftTool, { ...draft, actorId: fixture.people.owner!.id }),
      );
      denied(await call(draftTool, { ...draft, confirmed: true }));
      denied(await call(draftTool, { ...draft, immediateSale: true }));
    });

    it("stores one exact draft proposal, accepts one owner decision and returns the persisted Sales record", async () => {
      const request = draftArgs();
      const before = await countDrafts();
      const proposed = (
        await Promise.all([call(draftTool, request), call(draftTool, request)])
      ).map(content);
      expect(proposed.map(({ actionRequestId }) => actionRequestId)).toEqual([
        proposed[0]!.actionRequestId,
        proposed[0]!.actionRequestId,
      ]);
      expect(proposed.map(({ deduplicated }) => deduplicated).sort()).toEqual([
        false,
        true,
      ]);
      const id = proposed[0]!.actionRequestId as string;
      expect(proposed[0]).toMatchObject({
        status: "pending",
        requiresApproval: true,
      });
      expect(await receipt(id)).toMatchObject({
        actionRequestId: id,
        status: "pending",
        result: null,
      });
      expect(await countDrafts()).toBe(before);
      const row = await actionRow(id);
      expect(data(row)).toMatchObject({
        requestedBy: {
          kind: "mcp",
          userId: fixture.people.editor!.id,
          clientId: clients.authorized,
        },
        payload: {
          actorId: fixture.people.editor!.id,
          idempotencyKey: request.idempotencyKey,
        },
      });
      const inbox = await driver("owner").inject({ url: actionPath() });
      expect(inbox.statusCode, inbox.body).toBe(200);
      const shown = (inbox.json<Json>().items as Json[]).find(
        (item) => item.id === id,
      );
      expect(shown?.summary?.sales).toMatchObject({
        kind: "order_draft",
        schemaVersion: 1,
        draftVersion: 1,
        approvalHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        customerId,
        address: request.address,
        currency: request.currency,
        promisedDeliveryOn: request.promisedDeliveryOn,
        lines: [
          {
            lineId: request.lines[0]!.id,
            description: request.lines[0]!.description,
            quantity: request.lines[0]!.quantity,
            unitNet: request.lines[0]!.unitNet,
            taxBasisPoints: request.lines[0]!.taxBasisPoints,
          },
        ],
      });
      const exact = await decisionPayload(id);
      const wrongHash = await decision(id, {
        ...exact,
        packageHash: "0".repeat(64),
      });
      expect(wrongHash.json()).toMatchObject({
        error: { code: "ACTION_REQUEST_STALE" },
      });
      const byEditor = await decision(id, exact, "editor");
      expect(byEditor.json()).toMatchObject({
        error: { code: "OWNER_REQUIRED" },
      });
      const changed = await call(draftTool, { ...request, currency: "USD" });
      expect(changed.result.structuredContent).toMatchObject({
        code: "IDEMPOTENCY_KEY_CONFLICT",
      });
      expect(await countDrafts()).toBe(before);

      await Promise.all([approval(id, exact), approval(id, exact)]);
      const completed = await receipt(id);
      expect(completed).toMatchObject({
        status: "consumed",
        result: { kind: "order_draft" },
      });
      expect(await countDrafts()).toBe(before + 1);
      const stored = await salesRest(`/order-drafts/${completed.result.id}`);
      expect(stored.statusCode, stored.body).toBe(200);
      expect(stored.json()).toMatchObject({
        id: completed.result.id,
        reference: completed.result.reference,
        customerId,
        status: "draft",
        version: 1,
        lines: request.lines,
      });
      expect(content(await call(draftTool, request))).toMatchObject({
        actionRequestId: id,
        deduplicated: true,
        status: "consumed",
        requiresApproval: false,
        approvedBy: "person",
        result: completed.result,
      });
      expect(await countDrafts()).toBe(before + 1);
    });

    it("binds the selected quantities and books a partial delivery and the exact remainder once each", async () => {
      const order = await makeDeliveryOrder();
      const request = deliveryArgs(order);
      const proposal = content(await call(deliveryTool, request));
      expect(proposal).toMatchObject({
        status: "pending",
        requiresApproval: true,
      });
      expect(await deliveryState(order)).toMatchObject({
        deliveries: 0,
        ledger: [],
      });
      const inbox = await driver("owner").inject({ url: actionPath() });
      expect(inbox.statusCode, inbox.body).toBe(200);
      const shown = (inbox.json<Json>().items as Json[]).find(
        (item) => item.id === proposal.actionRequestId,
      );
      expect(shown?.summary?.sales).toMatchObject({
        kind: "delivery",
        schemaVersion: 1,
        approvalHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        orderId: order.id,
        orderVersion: expect.any(Number),
        deliveredOn,
        lines: [{ lineId: order.lineId, quantity: 2, remaining: 3 }],
      });
      const exact = await decisionPayload(proposal.actionRequestId);
      await Promise.all([
        approval(proposal.actionRequestId, exact),
        approval(proposal.actionRequestId, exact),
      ]);
      const partial = await receipt(proposal.actionRequestId);
      expect(partial).toMatchObject({
        status: "consumed",
        result: { kind: "delivery", orderId: order.id },
      });
      const afterFirst = await deliveryState(order);
      expect(afterFirst.deliveries).toBe(1);
      expect(Number(afterFirst.line.delivered)).toBe(2);
      expect(Number(afterFirst.line.reserved)).toBe(0);
      const duplicate = content(await call(deliveryTool, request));
      expect(duplicate).toMatchObject({
        actionRequestId: proposal.actionRequestId,
        status: "consumed",
        result: partial.result,
      });
      expect(await deliveryState(order)).toEqual(afterFirst);

      const rest = content(await call(deliveryTool, deliveryArgs(order, 3)));
      expect(await deliveryState(order)).toEqual(afterFirst);
      await approval(rest.actionRequestId);
      const final = await receipt(rest.actionRequestId);
      expect(final).toMatchObject({
        status: "consumed",
        result: { kind: "delivery", orderId: order.id },
      });
      expect(final.result.id).not.toBe(partial.result.id);
      const afterFinal = await deliveryState(order);
      expect(afterFinal.deliveries).toBe(2);
      expect(Number(afterFinal.line.delivered)).toBe(5);
      expect(Number(afterFinal.line.reserved)).toBe(0);
      expect(
        afterFinal.ledger.reduce((sum, entry) => sum + Number(entry.delta), 0),
      ).toBe(-5);
      const graph = await salesRest(`/orders/${order.id}/document-flow`);
      expect(graph.statusCode, graph.body).toBe(200);
      expect(graph.json<Json>().nodes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "delivery",
            id: partial.result.id,
            reference: partial.result.reference,
          }),
          expect.objectContaining({
            kind: "delivery",
            id: final.result.id,
            reference: final.result.reference,
          }),
        ]),
      );
    });

    it("requires a fresh draft proposal after the resolved customer identity changes", async () => {
      const before = await countDrafts();
      const pending = content(await call(draftTool, draftArgs()));
      const exact = await decisionPayload(pending.actionRequestId);
      const customer = await fixture.run(async (tx) => {
        const profile = await tx.salesCustomerProfile.findFirstOrThrow({
          where: { projectId: fixture.projectId, id: customerId },
          select: { partnerId: true },
        });
        const where = { id: profile.partnerId };
        const identity = await tx.financeCounterparty.findUniqueOrThrow({
          where,
          select: { id: true, name: true },
        });
        await tx.financeCounterparty.update({
          where,
          data: { name: "Renamed synthetic customer" },
        });
        return identity;
      });
      try {
        const refused = await decision(pending.actionRequestId, exact);
        expect(refused.statusCode, refused.body).toBe(409);
        expect(refused.json()).toMatchObject({
          error: { code: "SALES_DRAFT_PROPOSAL_CHANGED" },
        });
        expect(await countDrafts()).toBe(before);
      } finally {
        await fixture.run((tx) =>
          tx.financeCounterparty.update({
            where: { id: customer.id },
            data: { name: customer.name },
          }),
        );
      }
    });

    it("refuses a stale native delivery plan after the stock revision advanced", async () => {
      const order = await makeDeliveryOrder();
      const pending = content(await call(deliveryTool, deliveryArgs(order)));
      const original = await decisionPayload(pending.actionRequestId);
      await fixture.run((tx, scope) =>
        moveStock(tx, scope, order.stockId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 1,
          reason: "Synthetic stock correction after proposal",
        }),
      );
      const rejected = await decision(pending.actionRequestId, original);
      expect(rejected.statusCode, rejected.body).toBe(409);
      expect(rejected.json()).toMatchObject({
        error: { code: "DELIVERY_PREVIEW_CHANGED" },
      });
      expect(await deliveryState(order)).toMatchObject({
        deliveries: 0,
        ledger: [],
      });
      expect(await receipt(pending.actionRequestId)).toMatchObject({
        status: "pending",
        result: null,
      });
    });

    it("refuses a stored quantity after another native delivery changes the order version", async () => {
      const order = await makeDeliveryOrder();
      const proposal = content(await call(deliveryTool, deliveryArgs(order)));
      const exact = await decisionPayload(proposal.actionRequestId);
      const assistant = `/api/projects/${fixture.projectId}/finance/sales/orders/${order.id}/delivery-assistant`;
      const lines = [{ lineId: order.lineId, quantity: 1 }];
      const payload = { deliveredOn, lines };
      const preview = await driver("owner").inject({
        method: "POST",
        url: `${assistant}/preview`,
        payload,
      });
      expect(preview.statusCode, preview.body).toBe(200);
      const recorded = await driver("owner").inject({
        method: "POST",
        url: `${assistant}/book`,
        payload: {
          ...payload,
          externalKey: randomUUID(),
          confirmed: true,
          approvalHash: preview.json().approvalHash,
        },
      });
      expect(recorded.statusCode, recorded.body).toBe(200);
      const latest = await deliveryState(order);
      expect(latest.deliveries).toBe(1);
      const refused = await decision(proposal.actionRequestId, exact);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({
        error: { code: "DELIVERY_PREVIEW_CHANGED" },
      });
      expect(await deliveryState(order)).toEqual(latest);
    });

    it("refuses a pending action after the Sales proposal consent has been withdrawn", async () => {
      const before = await countDrafts();
      const pending = content(await call(draftTool, draftArgs(), revokedToken));
      const exact = await decisionPayload(pending.actionRequestId);
      const authorization = await grant(clients.revoked);
      await authDb.mcpGrant.update({
        where: { id: authorization.id },
        data: {
          scopes: authorization.scopes.filter((entry) => entry !== salesScope),
        },
      });
      const refused = await decision(pending.actionRequestId, exact);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({
        error: { code: "MCP_GRANT_ENDED" },
      });
      expect(await countDrafts()).toBe(before);
      const disconnected = await driver("editor").inject({
        method: "DELETE",
        url: `/api/mcp-grants/${authorization.id}`,
      });
      expect(disconnected.statusCode, disconnected.body).toBe(204);
      expect(data(await actionRow(pending.actionRequestId)).status).toBe(
        "canceled",
      );
    });

    it("denies a delegated editor who lost Sales write access and refuses approval of their stored proposal", async () => {
      const before = await countDrafts();
      const pending = content(await call(draftTool, draftArgs()));
      const exact = await decisionPayload(pending.actionRequestId);
      const authorization = await grant();
      const scope = fixture.scope("editor");
      const delegated: Delegation = {
        taskId: randomUUID(),
        grantId: authorization.id,
        clientId: authorization.clientId,
        userId: scope.userId,
        scopes: authorization.scopes,
        modules: ["sales"],
        mode: "draft",
        ceilingMicros: 0,
      };
      const proposalTool = registeredTools().find(
        ({ name }) => name === draftTool,
      )!;
      expect(proposalTool.exposure?.assistant).toBe(false);
      expect(proposalTool.exposure?.agent).not.toBe(true);
      await expect(
        delegatedExecution.run(delegated, () =>
          proposalTool.execute(
            {
              scope,
              runId: randomUUID(),
              conversationId: randomUUID(),
              callIndex: 1,
              channel: {
                kind: "mcp",
                clientId: authorization.clientId,
                grantId: authorization.id,
                requestId: randomUUID(),
              },
            },
            draftArgs(),
          ),
        ),
      ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: scope.userId,
          moduleId: "sales",
          role: "viewer",
        },
      });
      try {
        await expect(
          authorizeDelegatedTool(scope, delegated, proposalTool),
        ).rejects.toMatchObject({ code: "MCP_TOOL_NOT_ALLOWED" });
        const deniedApproval = await decision(pending.actionRequestId, exact);
        expect(deniedApproval.statusCode, deniedApproval.body).toBe(403);
        expect(await countDrafts()).toBe(before);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: {
            projectId: fixture.projectId,
            userId: scope.userId,
            moduleId: "sales",
          },
        });
      }
    });

    it("never executes an expired proposal or a proposal after the gateway switch was turned off", async () => {
      const before = await countDrafts();
      const expiredRequest = draftArgs();
      const expiring = content(await call(draftTool, expiredRequest));
      const expiredRow = await actionRow(expiring.actionRequestId);
      await fixture.run((tx) =>
        tx.entity.update({
          where: { id: expiredRow.id },
          data: {
            data: {
              ...data(expiredRow),
              expiresAt: "2000-01-01T00:00:00.000Z",
            },
          },
        }),
      );
      expect(content(await call(draftTool, expiredRequest))).toMatchObject({
        actionRequestId: expiring.actionRequestId,
        deduplicated: true,
        status: "expired",
        requiresApproval: false,
      });
      const old = await decision(
        expiring.actionRequestId,
        await decisionPayload(expiring.actionRequestId),
      );
      expect(old.json()).toMatchObject({
        error: { code: "ACTION_REQUEST_EXPIRED" },
      });
      const pending = content(await call(draftTool, draftArgs()));
      const exact = await decisionPayload(pending.actionRequestId);
      vi.stubEnv("ORBIT_MCP_PROPOSALS", "false");
      try {
        const refused = await decision(pending.actionRequestId, exact);
        expect(refused.statusCode, refused.body).toBe(403);
        expect(refused.json()).toMatchObject({
          error: { code: "ACTION_TYPE_NOT_PROPOSABLE" },
        });
        expect(await countDrafts()).toBe(before);
      } finally {
        vi.stubEnv("ORBIT_MCP_PROPOSALS", "true");
      }
    });
  },
);
