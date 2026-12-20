import { z } from "zod";
import {
  inventoryValuationReadiness,
  type InventoryValuationReadiness,
} from "../../../../../packages/schemas/src/inventory-valuation-readiness.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { registeredInventoryValuationReceiptEvidence } from "../../platform/modules/contributions.ts";
import { ensureArticle } from "./articles.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ } from "./permissions.ts";

const articleId = z.uuid().toLowerCase();

export function registerValuationReadiness(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  app.get(
    `${base}/articles/:id/valuation-readiness`,
    contract(inventoryValuationReadiness),
    (req) => inModule<InventoryValuationReadiness>(auth, req, READ, async (tx, scope, params) => {
      const id = articleId.parse(params.id);
      await ensureArticle(tx, scope, id);
      const readEvidence = registeredInventoryValuationReceiptEvidence();
      const receiptCostEvidence = await readEvidence?.(tx, scope, id) ?? "unavailable";
      return {
        status: "unvalued",
        value: null,
        method: null,
        currency: null,
        reason: "valuation_policy_approval_required",
        receiptCostEvidence,
        fxEvidence: "not_evaluated",
      };
    }),
  );
}
