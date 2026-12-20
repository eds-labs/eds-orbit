import { z } from "zod";
import {
  manualMovementCommit,
  manualMovementInput,
  manualMovementPreviewView,
  manualMovementResult,
} from "../../../../../packages/schemas/src/inventory-manual-movements.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import {
  commitManualMovement,
  previewManualMovement,
} from "./manual-movements.ts";
import { WRITE } from "./permissions.ts";

const uuid = z.uuid().toLowerCase();
export function registerManualMovementRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const path = `${base}/stock-items/:id/manual-movements`;
  app.post(
    `${path}/preview`,
    contract(manualMovementPreviewView, { body: manualMovementInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        previewManualMovement(
          tx,
          scope,
          uuid.parse(params.id),
          manualMovementInput.parse(req.body),
        ),
      ),
  );
  app.post(
    path,
    contract(manualMovementResult, { body: manualMovementCommit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        commitManualMovement(
          tx,
          scope,
          uuid.parse(params.id),
          manualMovementCommit.parse(req.body),
        ),
      ),
  );
}
