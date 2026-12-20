import {
  stockCorrectionCommit,
  stockCorrectionInput,
  stockCorrectionPreview,
  stockCorrectionResult,
  stockOperationId,
  stockTransferAction,
  stockTransferCommit,
  stockTransferInput,
  stockTransferList,
  stockTransferPreview,
  stockTransferQuantityAction,
  stockTransferQuery,
  stockTransferResult,
} from "../../../../../packages/schemas/src/inventory-stock-operations.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  commitStockCorrection,
  previewStockCorrection,
} from "./stock-corrections.ts";
import {
  advanceStockTransfer,
  createStockTransfer,
  listStockTransfers,
  previewStockTransfer,
} from "./stock-transfers.ts";

export function registerStockOperationRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const transfers = `${base}/stock-transfers`;
  app.get(
    transfers,
    contract(stockTransferList, { querystring: stockTransferQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        listStockTransfers(tx, scope, stockTransferQuery.parse(req.query)),
      ),
  );
  app.post(
    `${transfers}/preview`,
    contract(stockTransferPreview, { body: stockTransferInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        previewStockTransfer(tx, scope, stockTransferInput.parse(req.body)),
      ),
  );
  app.post(
    transfers,
    contract(stockTransferResult, { body: stockTransferCommit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        createStockTransfer(tx, scope, stockTransferCommit.parse(req.body)),
      ),
  );
  for (const kind of ["dispatch", "cancel", "receive", "return"] as const) {
    const body =
      kind === "dispatch" || kind === "cancel"
        ? stockTransferAction
        : stockTransferQuantityAction;
    app.post(
      `${transfers}/:id/${kind}`,
      contract(stockTransferResult, { body }),
      (req) =>
        inModule(auth, req, WRITE, (tx, scope, { id }) =>
          advanceStockTransfer(
            tx,
            scope,
            stockOperationId.parse(id),
            kind,
            body.parse(req.body),
          ),
        ),
    );
  }
  const corrections = `${base}/stock-items/:id/corrections`;
  app.post(
    `${corrections}/preview`,
    contract(stockCorrectionPreview, { body: stockCorrectionInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, { id }) =>
        previewStockCorrection(
          tx,
          scope,
          stockOperationId.parse(id),
          stockCorrectionInput.parse(req.body),
        ),
      ),
  );
  app.post(
    corrections,
    contract(stockCorrectionResult, { body: stockCorrectionCommit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, { id }) =>
        commitStockCorrection(
          tx,
          scope,
          stockOperationId.parse(id),
          stockCorrectionCommit.parse(req.body),
        ),
      ),
  );
}
