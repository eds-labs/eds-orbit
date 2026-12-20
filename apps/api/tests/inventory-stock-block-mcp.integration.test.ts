import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import {
  decideActionRequest,
  listActionRequests,
} from "../src/modules/action-requests.ts";
import { createStockHold } from "../src/modules/inventory/stock-holds.ts";
import { registerModules } from "../src/modules/registry.ts";
import type { McpPrincipal } from "../src/platform/mcp/principal.ts";
import { INVENTORY_PROPOSE_SCOPE } from "../src/platform/mcp/scopes.ts";
import { authorizeMcpCall } from "../src/platform/mcp/visibility.ts";
import { moduleScope } from "../src/platform/tenancy/module-roles.ts";
import { data, entity } from "../src/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const toolName = "inventory_propose_stock_block";
type BlockInput = {
  itemId: string;
  quantity: number;
  expiresAt: string;
  idempotencyKey: string;
};

describe.skipIf(!enabled)("AP04.12 governed Inventory MCP stock block", () => {
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;
  let principal: McpPrincipal;

  async function setInventory(enabled: boolean, projectId = fixture.projectId) {
    await fixture.run(
      async (tx, scope) => {
        await tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId: scope.workspaceId,
              projectId,
              moduleId: "inventory",
            },
          },
          update: { enabled },
          create: {
            workspaceId: scope.workspaceId,
            projectId,
            moduleId: "inventory",
            moduleVersion: "1.0.0",
            enabled,
          },
        });
      },
      "owner",
      projectId,
    );
  }

  async function grant(
    who: "owner" | "editor" | "viewer",
    projectId = fixture.projectId,
  ) {
    const { workspaceId, userId } = fixture.scope(who, projectId);
    const clientId = `https://warehouse-proposal.invalid/${randomUUID()}.json`;
    const scopes = ["orbit:read", "orbit:propose", INVENTORY_PROPOSE_SCOPE];
    const projectIds = [projectId];
    const modules = ["inventory"];
    const row = await authDb.mcpGrant.create({
      data: {
        workspaceId,
        userId,
        clientId,
        projectIds,
        modules,
        scopes,
        status: "active",
        activatedAt: new Date(),
      },
    });
    return {
      workspaceId,
      userId,
      clientId,
      grantId: row.id,
      projectIds,
      modules,
      scopes: new Set(scopes),
    };
  }

  function input(quantity = 1): BlockInput {
    return {
      itemId: fixture.itemId,
      quantity,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      idempotencyKey: randomUUID(),
    };
  }

  async function propose(
    args: BlockInput,
    by = principal,
    projectId = fixture.projectId,
  ) {
    const { tool, scope } = await authorizeMcpCall(by, toolName, projectId);
    const response = await tool.execute(
      {
        scope: moduleScope(scope, "inventory"),
        runId: "synthetic-warehouse-proposal",
        conversationId: "synthetic-warehouse-proposal",
        callIndex: 0,
        channel: {
          kind: "mcp",
          clientId: by.clientId,
          grantId: by.grantId,
          requestId: "synthetic-warehouse-proposal",
        },
      },
      args,
    );
    expect(tool.outputSchema?.safeParse(response.output).success).toBe(true);
    return response.output as {
      actionRequestId: string;
      status: string;
      requiresApproval: boolean;
      result?: { holdId: string; movementId: string };
    };
  }

  const stored = (id: string) =>
    fixture.run((tx, scope) => entity(tx, scope, "action_requests", id));

  async function decide(id: string, who: "owner" | "editor" = "owner") {
    const row = await stored(id);
    return fixture.run(
      (tx, scope) =>
        decideActionRequest(tx, scope, id, {
          version: row.version,
          packageHash: data(row).packageHash,
          decision: "approve",
        }),
      who,
    );
  }

  const movements = () =>
    fixture.run((tx, scope) =>
      tx.financeStockMovement.findMany({
        where: {
          projectId: scope.projectId,
          itemId: fixture.itemId,
          kind: "hold_created",
        },
        orderBy: { id: "asc" },
      }),
    );

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_INVENTORY", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("ORBIT_MCP_TASKS", "true");
    vi.stubEnv("ORBIT_MCP_PROPOSALS", "true");
    registerModules();
    fixture = await shippingFixture();
    await setInventory(true);
    await setInventory(true, fixture.otherProjectId);
    principal = await grant("editor");
  }, 60_000);

  afterAll(async () => {
    if (fixture) {
      await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({
        where: {
          id: { in: Object.values(fixture.people).map(({ id }) => id) },
        },
      });
    }
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  it("uses the owner decision and native stock command once across concurrent proposal and decision retries", async () => {
    const args = input(2);
    const [first, duplicate] = await Promise.all([
      propose(args),
      propose(args),
    ]);
    expect(first).toMatchObject({ requiresApproval: true, status: "pending" });
    expect(duplicate.actionRequestId).toBe(first.actionRequestId);
    expect(await movements()).toHaveLength(0);
    expect(
      data(await stored(first.actionRequestId)).payload.approvalContext,
    ).toMatchObject({
      itemId: fixture.itemId,
      baseUnit: "piece",
      quantity: 2,
      freeBefore: 5,
      freeAfter: 3,
      expiresAt: args.expiresAt,
    });
    const inbox = await fixture.run((tx, scope) =>
      listActionRequests(tx, scope, first.actionRequestId),
    );
    expect(inbox).toMatchObject([
      {
        summary: {
          operation: {
            itemId: fixture.itemId,
            baseUnit: "piece",
            freeBefore: 5,
            freeAfter: 3,
          },
        },
      },
    ]);
    await expect(decide(first.actionRequestId, "editor")).rejects.toThrow();
    await Promise.all([
      decide(first.actionRequestId),
      decide(first.actionRequestId),
    ]);
    const replay = await propose(args);
    expect(replay).toMatchObject({
      actionRequestId: first.actionRequestId,
      requiresApproval: false,
      status: "consumed",
      result: {
        itemId: fixture.itemId,
        quantity: 2,
        expiresAt: args.expiresAt,
      },
    });
    await expect(propose({ ...args, quantity: 1 })).rejects.toThrow(
      "IDEMPOTENCY_KEY_CONFLICT",
    );
    const rows = await movements();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: replay.result?.movementId,
      stockHoldId: replay.result?.holdId,
      delta: 0,
      blockedDelta: 2,
    });
    const position = await fixture.run((tx) =>
      tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.itemId } }),
    );
    expect(position).toMatchObject({ onHand: 5, reserved: 0, blocked: 2 });
  }, 30_000);

  it("rejects a stale preview after a native hold changes the balance", async () => {
    const proposal = await propose(input());
    await fixture.run((tx, scope) =>
      createStockHold(tx, scope, fixture.itemId, {
        kind: "block",
        externalKey: randomUUID(),
        quantity: 1,
        reference: "Independent native hold",
      }),
    );
    const before = await movements();
    await expect(decide(proposal.actionRequestId)).rejects.toThrow(
      "STOCK_HOLD_PREVIEW_CHANGED",
    );
    expect(await movements()).toEqual(before);
    expect(data(await stored(proposal.actionRequestId)).status).toBe("pending");
  }, 30_000);

  it("denies missing consent, viewer access, foreign scope and approval after module disablement", async () => {
    const noConsent = {
      ...principal,
      scopes: new Set(["orbit:read", "orbit:propose"]),
    };
    await expect(propose(input(), noConsent)).rejects.toThrow();
    await expect(propose(input(), await grant("viewer"))).rejects.toThrow();
    await expect(
      propose(input(), principal, fixture.otherProjectId),
    ).rejects.toThrow();
    await expect(
      propose(
        input(),
        await grant("owner", fixture.otherProjectId),
        fixture.otherProjectId,
      ),
    ).rejects.toThrow("NOT_FOUND");

    const pending = await propose(input());
    const before = await movements();
    vi.stubEnv("ORBIT_MCP_PROPOSALS", "false");
    try {
      await expect(decide(pending.actionRequestId)).rejects.toThrow(
        "ACTION_TYPE_NOT_PROPOSABLE",
      );
      expect(await movements()).toEqual(before);
    } finally {
      vi.stubEnv("ORBIT_MCP_PROPOSALS", "true");
    }
    await setInventory(false);
    try {
      await expect(propose(input())).rejects.toThrow();
      await expect(decide(pending.actionRequestId)).rejects.toThrow();
      expect(await movements()).toEqual(before);
    } finally {
      await setInventory(true);
    }
  }, 30_000);
});
