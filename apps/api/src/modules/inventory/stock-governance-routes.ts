import { z } from "zod";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  historyQuery,
  historyView,
  readStockHistory,
} from "./stock-history.ts";
import {
  createStockHold,
  createStockHoldInput,
  holdReceiptView,
  listStockHolds,
  releaseStockHold,
  releaseStockHoldInput,
  stockHoldView,
} from "./stock-holds.ts";

export function registerStockGovernanceRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const id = z.uuid();
  const items = `${base}/stock-items/:id`;
  app.get(
    `${items}/history`,
    contract(historyView, { querystring: historyQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        readStockHistory(
          tx,
          scope,
          { itemId: id.parse(params.id) },
          historyQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${base}/articles/:id/history`,
    contract(historyView, { querystring: historyQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        readStockHistory(
          tx,
          scope,
          { articleId: id.parse(params.id) },
          historyQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${items}/holds`,
    contract(z.object({ items: z.array(stockHoldView) })),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        listStockHolds(tx, scope, id.parse(params.id)),
      ),
  );
  app.post(
    `${items}/holds`,
    contract(holdReceiptView, { body: createStockHoldInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        createStockHold(
          tx,
          scope,
          id.parse(params.id),
          createStockHoldInput.parse(req.body),
        ),
      ),
  );
  app.post(
    `${items}/holds/:holdId/release`,
    contract(holdReceiptView, { body: releaseStockHoldInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        releaseStockHold(
          tx,
          scope,
          id.parse(params.id),
          id.parse((params as typeof params & { holdId?: string }).holdId),
          releaseStockHoldInput.parse(req.body),
        ),
      ),
  );
}
