import { z } from "zod";
import {
  createPlanningProposal,
  planningId,
  planningPolicyInput,
  planningProposal,
  planningView,
} from "../../../../../packages/schemas/src/inventory-planning.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  createReplenishment,
  dismissReplenishment,
  inventoryPlanning,
  updatePlanningPolicy,
} from "./planning.ts";

const params = z.object({ id: planningId, warehouseId: planningId });
const target = (raw: unknown) => {
  const { id, warehouseId } = params.parse(raw);
  return { articleId: id, warehouseId };
};

export function registerPlanningRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const path = `${base}/articles/:id/warehouses/:warehouseId/planning`;
  app.get(path, contract(planningView), (req) =>
    inModule(auth, req, READ, (tx, scope) =>
      inventoryPlanning(tx, scope, target(req.params)),
    ),
  );
  app.put(
    `${path}/policy`,
    contract(planningView, { body: planningPolicyInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        updatePlanningPolicy(
          tx,
          scope,
          target(req.params),
          planningPolicyInput.parse(req.body),
        ),
      ),
  );
  app.post(
    `${path}/proposals`,
    contract(planningProposal, { body: createPlanningProposal }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        createReplenishment(
          tx,
          scope,
          target(req.params),
          createPlanningProposal.parse(req.body),
        ),
      ),
  );
  app.post(
    `${path}/proposals/:proposalId/dismiss`,
    contract(planningProposal),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) => {
        const { proposalId } = z
          .object({ proposalId: planningId })
          .parse(req.params);
        return dismissReplenishment(tx, scope, target(req.params), proposalId);
      }),
  );
}
