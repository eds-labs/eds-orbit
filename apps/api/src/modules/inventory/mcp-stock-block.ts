import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { INVENTORY_PROPOSE_SCOPE } from "../../platform/mcp/scopes.ts";
import { delegatedExecution } from "../../platform/tasks/delegation.ts";
import {
  approvedOperation,
  mcp2Enabled,
} from "../../platform/tasks/operation-tools.ts";
import { DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import {
  createStockHold,
  createStockHoldInput,
  previewStockHold,
} from "./stock-holds.ts";

const input = createStockHoldInput.pick({ quantity: true }).extend({
  itemId: z.uuid(),
  expiresAt: z.iso.datetime({ offset: true }),
});
type Input = z.infer<typeof input>;

async function stockBlockPreview(tx: DbTx, scope: Scope, args: Input) {
  const { stock, articleVersion, free } = await previewStockHold(
    tx,
    scope,
    args.itemId,
    { ...args, kind: "block" },
  );
  return {
    itemId: stock.id,
    articleId: stock.articleId,
    stockLocationId: stock.stockLocationId,
    positionVersion: stock.version,
    articleVersion,
    baseUnit: stock.unit,
    quantity: args.quantity,
    freeBefore: free,
    freeAfter: free - args.quantity,
    expiresAt: new Date(args.expiresAt).toISOString(),
  };
}

const receipt = z.strictObject({
  holdId: z.uuid(),
  movementId: z.uuid(),
  itemId: z.uuid(),
  quantity: z.int().positive(),
  expiresAt: z.iso.datetime(),
});

const proposalsEnabled = () =>
  mcp2Enabled() && loadConfig().ORBIT_MCP_PROPOSALS === "true";

const operation = approvedOperation({
  name: "inventory_propose_stock_block",
  module: "inventory",
  permission: WRITE,
  mcpScopes: [INVENTORY_PROPOSE_SCOPE],
  mcpProjectRequired: true,
  assistant: false,
  policyRequired: false,
  proposable: proposalsEnabled,
  riskClass: "W0",
  description:
    "Propose a temporary block on one native untracked Inventory position in this project. Supply target itemId, quantity in base units, and a future expiresAt. The block reduces eligible free stock without changing physical stock. If the stock preview changes before approval, refresh and submit a new request.",
  input,
  async approvalContext(tx, scope, args) {
    await requireModule(tx, scope);
    return stockBlockPreview(tx, scope, args);
  },
  summary: (_args, preview) => ({ operation: preview ?? {} }),
  async revalidateContext(tx, scope, args, saved) {
    await requireModule(tx, scope);
    const current = await stockBlockPreview(tx, scope, args).catch(
      (error: unknown) => {
        if (
          !(error instanceof DomainError) ||
          ![
            "NOT_FOUND",
            "ARTICLE_STOCK_DISABLED",
            "TRACKED_STOCK_HOLD_UNSUPPORTED",
            "STOCK_HOLD_EXPIRY_INVALID",
            "STOCK_UNAVAILABLE",
          ].includes(error.code)
        )
          throw error;
        return null;
      },
    );
    if (!saved || !current || hash(saved) !== hash(current))
      throw new DomainError("STOCK_HOLD_PREVIEW_CHANGED", 409);
  },
  async run(tx, scope, args: Input, _requester, request) {
    if (!request) throw new DomainError("APPROVAL_REQUIRED", 403);
    const result = await createStockHold(tx, scope, args.itemId, {
      kind: "block",
      quantity: args.quantity,
      expiresAt: args.expiresAt,
      externalKey: `mcp:stock-block:${request.actionRequestId}`,
      reference: `Orbit approval ${request.actionRequestId}`,
    });
    return receipt.parse({
      holdId: result.hold.id,
      movementId: result.movementId,
      itemId: result.hold.itemId,
      quantity: result.hold.quantity,
      expiresAt: result.hold.expiresAt,
    });
  },
  async executionResult(tx, scope, data) {
    await requireModule(tx, scope);
    return receipt.parse(data);
  },
});

const { tool } = operation;
if (!(tool.outputSchema instanceof z.ZodObject))
  throw new Error("Inventory proposal output must be an object");

export const inventoryStockBlockTools = [
  {
    ...tool,
    outputSchema: tool.outputSchema.extend({ result: receipt.optional() }),
    mcpParameters: input.extend({ idempotencyKey: z.string().min(1).max(128) }),
    async execute(context: Parameters<typeof tool.execute>[0], args: unknown) {
      if (
        context.channel?.kind !== "mcp" ||
        context.principal ||
        context.agentTask ||
        delegatedExecution.getStore() ||
        !proposalsEnabled()
      )
        throw new DomainError("MCP_TOOL_NOT_ALLOWED", 403);
      return tool.execute(context, args);
    },
  },
];
export const inventoryStockBlockActions = {
  [operation.actionType]: operation.action,
};
