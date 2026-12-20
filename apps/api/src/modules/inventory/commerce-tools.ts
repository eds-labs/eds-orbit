import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inventoryAvailabilityInput,
  inventoryAvailabilitySnapshot,
  inventoryCommerceTarget,
} from "../../../../../packages/schemas/src/inventory-commerce.ts";
import { planningView } from "../../../../../packages/schemas/src/inventory-planning.ts";
import {
  defineTool,
  type ToolContext,
} from "../../platform/agents/tools/registry.ts";
import { INVENTORY_READ_SCOPE } from "../../platform/mcp/scopes.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import {
  readInventoryAvailability,
  readInventoryCommerce,
} from "./commerce-availability.ts";
import { inventoryPlanning } from "./planning.ts";
import { READ } from "./permissions.ts";
import { historyView, readStockHistory } from "./stock-history.ts";

const shared = {
  namespace: "inventory",
  risk: "R0_read" as const,
  permission: READ,
  exposure: { assistant: false, mcp: true },
  mcpScopes: [INVENTORY_READ_SCOPE],
  mcpProjectRequired: true,
  deferLoading: true,
};

async function read<T>(
  context: ToolContext,
  work: (tx: DbTx, scope: Scope) => Promise<T>,
) {
  const scope = moduleScope(context.scope, "inventory");
  return {
    output: await readInventoryCommerce(scope, (tx) => work(tx, scope)),
    cards: [],
  };
}

const stockAvailability = defineTool({
  ...shared,
  name: "inventory_stock_availability",
  description:
    "Read a revisioned local stock snapshot for one article and warehouse. Page its positions with nextCursor. Channel policy is unsupported and the local quantity is not a channel publication promise.",
  parameters: inventoryAvailabilityInput,
  responsesParameters: inventoryAvailabilityInput.extend({
    channelId: z.string().nullable(),
    cursor: inventoryAvailabilityInput.shape.cursor.unwrap().nullable(),
    limit: z.number().nullable(),
  }),
  outputSchema: inventoryAvailabilitySnapshot,
  async execute(context, raw) {
    const input = inventoryAvailabilityInput.parse(raw);
    return read(context, (tx, scope) =>
      readInventoryAvailability(tx, scope, input),
    );
  },
});

const ledgerInput = z.strictObject({
  positionId: z.uuid().toLowerCase(),
  cursor: z.uuid().toLowerCase().optional(),
  limit: z.int().min(1).max(100).optional(),
});
const ledgerFields = historyView.shape.items.element.pick({
  id: true,
  itemId: true,
  kind: true,
  delta: true,
  inspectionDelta: true,
  reservedDelta: true,
  blockedDelta: true,
  createdAt: true,
  reversesMovementId: true,
});
const ledgerView = z.strictObject({
  items: z.array(ledgerFields.strict()).max(100),
  nextCursor: historyView.shape.nextCursor,
});

const stockLedger = defineTool({
  ...shared,
  name: "inventory_stock_ledger",
  description:
    "Read signed stock and reservation movements for one stable position, newest first. Page with nextCursor. Free-text notes and external references are excluded.",
  parameters: ledgerInput,
  responsesParameters: ledgerInput.extend({
    cursor: ledgerInput.shape.cursor.unwrap().nullable(),
    limit: z.number().nullable(),
  }),
  outputSchema: ledgerView,
  async execute(context, raw) {
    const { positionId, cursor, limit = 25 } = ledgerInput.parse(raw);
    return read(context, async (tx, scope) => {
      const ledger = await readStockHistory(
        tx,
        scope,
        { itemId: positionId },
        { cursor, limit },
      );
      return {
        items: ledger.items.map((row) => ledgerFields.parse(row)),
        nextCursor: ledger.nextCursor,
      };
    });
  },
});

const planningFields = planningView.pick({
  articleId: true,
  warehouseId: true,
  unitCode: true,
  free: true,
  inbound: true,
  sales: true,
  coverageDays: true,
  coverageState: true,
  projected: true,
  threshold: true,
  belowSafety: true,
  suggested: true,
  exceedsMaximum: true,
});

const stockPlanning = defineTool({
  ...shared,
  name: "inventory_stock_planning",
  description:
    "Read native stock disposition and coverage for one article and warehouse, with aggregate inbound and demand signals. No purchase costs, source references or replenishment command tokens.",
  parameters: inventoryCommerceTarget,
  outputSchema: planningFields.strict(),
  async execute(context, raw) {
    const target = inventoryCommerceTarget.parse(raw);
    return read(context, async (tx, scope) =>
      planningFields.parse(await inventoryPlanning(tx, scope, target)),
    );
  },
});

export const inventoryCommerceTools = [
  stockAvailability,
  stockLedger,
  stockPlanning,
] as const;
