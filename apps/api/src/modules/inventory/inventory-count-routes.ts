import { z } from "zod";
import {
  countAction,
  countId,
  countList,
  countQuery,
  countSession,
  createCount,
  observeCount,
  reassignCount,
} from "../../../../../packages/schemas/src/inventory-counts.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { stockOperationError } from "./stock-transit-guard.ts";
import { COUNT_APPROVE, READ, WRITE } from "./permissions.ts";
import { advanceCount, createCountSession, listCountAssignees, listCounts, readCount } from "./inventory-counts.ts";

export function registerInventoryCountRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const members = z.object({
    items: z.array(z.object({ userId: z.string(), name: z.string(), role: z.enum(["owner", "editor"]) })),
  });
  app.get(`${base}/members`, contract(members), (req) =>
    inModule(auth, req, WRITE, async (_tx, scope) => ({ items: await listCountAssignees(scope) })),
  );
  const path = `${base}/counts`;
  app.get(path, contract(countList, { querystring: countQuery }), (req) =>
    inModule(auth, req, READ, (tx, scope) => listCounts(tx, scope, countQuery.parse(req.query))),
  );
  app.get(`${path}/:id`, contract(countSession), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) => readCount(tx, scope, countId.parse(id))),
  );
  app.post(path, contract(countSession, { body: createCount }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) => createCountSession(tx, scope, createCount.parse(req.body))),
  );
  for (const [action, body] of [
    ["start", countAction],
    ["observe", observeCount],
    ["recount", countAction],
    ["reassign", reassignCount],
    ["approve", countAction],
  ] as const) {
    app.post(`${path}/:id/${action}`, contract(countSession, { body }), async (req) => {
      const result = await inModule(auth, req, action === "approve" ? COUNT_APPROVE : WRITE, (tx, scope, { id }) =>
        advanceCount(tx, scope, countId.parse(id), action, body.parse(req.body)),
      );
      // Reject the booking after committing the observed conflict.
      if (!result) stockOperationError("STOCK_UNAVAILABLE");
      return result;
    });
  }
}
