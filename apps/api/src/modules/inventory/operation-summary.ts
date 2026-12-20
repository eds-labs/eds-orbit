import { z } from "zod";
import { inventoryOperationSummary } from "../../../../../packages/schemas/src/erp-operation-summary.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ } from "./permissions.ts";

const { $schema: _draft, ...summaryResponse } = z.toJSONSchema(
  inventoryOperationSummary,
  { target: "draft-7" },
);

export const inventoryOperationSummaryRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/inventory/operation-summary",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: summaryResponse } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        async (tx, { workspaceId, projectId }) => {
          const tenant = { workspaceId, projectId };
          const [
            activeWarehouses,
            stockedPositions,
            reservedPositions,
            blockedPositions,
          ] = await Promise.all([
            tx.inventoryWarehouse.count({ where: { ...tenant, active: true } }),
            tx.financeStockItem.count({
              where: {
                ...tenant,
                OR: [{ onHand: { gt: 0 } }, { inspectionOnHand: { gt: 0 } }],
              },
            }),
            tx.financeStockItem.count({
              where: { ...tenant, reserved: { gt: 0 } },
            }),
            tx.financeStockItem.count({
              where: { ...tenant, blocked: { gt: 0 } },
            }),
          ]);
          return {
            activeWarehouses,
            stockedPositions,
            reservedPositions,
            blockedPositions,
          };
        },
      );
    },
  );
};
