import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import { inModule as inFinance } from "./http.ts";
import { READ as FINANCE_READ, WRITE as FINANCE_WRITE } from "./permissions.ts";
import * as sales from "./service.ts";
export const routes: RoutesContribution = ({ app, auth }) => {
  const b = "/api/projects/:projectId/finance";
  const id = (p: { id?: string }) => z.uuid().parse(p.id);
  app.get("/api/projects/:projectId/inventory/items", (req) =>
    inFinance(auth, req, FINANCE_READ, async (tx, s) => ({
      items: await sales.listItems(tx, s),
    })),
  );
  for (const itemBase of [
    b + "/sales/items",
    "/api/projects/:projectId/inventory/items",
  ]) {
    app.post(itemBase, (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.createStockItem(tx, s, req.body),
      ),
    );
    app.post(itemBase + "/:id/movements", (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        sales.moveStock(tx, s, id(p), req.body),
      ),
    );
  }
};
