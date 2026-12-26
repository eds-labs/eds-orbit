import { z } from "zod";
import { logisticsOperationSummary } from "../../../../../packages/schemas/src/erp-operation-summary.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ } from "./permissions.ts";

const { $schema: _draft, ...summaryResponse } = z.toJSONSchema(
  logisticsOperationSummary,
  { target: "draft-7" },
);

export const logisticsOperationSummaryRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/finance/shipping/operation-summary",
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
          const [shipments, openReturns] = await Promise.all([
            tx.financeShipment.groupBy({
              by: ["status"],
              where: {
                ...tenant,
                originShipmentId: null,
                cancellationState: "active",
                status: {
                  in: [
                    "pending",
                    "label_created",
                    "in_transit",
                    "out_for_delivery",
                  ],
                },
              },
              _count: { _all: true },
            }),
            // Partial receipts keep the persisted case requested until all lines are received.
            tx.financeReturnCase.count({
              where: { ...tenant, state: "requested" },
            }),
          ]);
          const byStatus = new Map(
            shipments.map(({ status, _count }) => [status, _count._all]),
          );
          return {
            awaitingDispatch:
              (byStatus.get("pending") ?? 0) +
              (byStatus.get("label_created") ?? 0),
            inTransit:
              (byStatus.get("in_transit") ?? 0) +
              (byStatus.get("out_for_delivery") ?? 0),
            openReturns,
          };
        },
      );
    },
  );
};
