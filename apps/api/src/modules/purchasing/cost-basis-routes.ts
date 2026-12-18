import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchaseCostBasis,
  purchaseCostBasisQuery,
  purchaseManualCostHistory,
  purchaseManualCostHistoryQuery,
  purchaseManualCostInput,
  purchaseManualCostRevision,
} from "../../../../../packages/schemas/src/purchasing-cost-basis.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import {
  appendPurchaseManualCost,
  readPurchaseCostBasis,
  readPurchaseManualCostHistory,
} from "./cost-basis.ts";
import { COST_WRITE, PRICE_READ } from "./permissions.ts";

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

function route(
  response: z.ZodType,
  key: "body" | "querystring",
  input: z.ZodType,
): RouteShorthandOptions {
  return {
    config: { openApiResponse: "declared" },
    schema: {
      [key]: jsonSchema(input, "input"),
      response: { 200: jsonSchema(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

const params = z.object({ id: z.uuid().toLowerCase() });

export function purchaseCostBasisRoutes(
  app: RouteContext["app"],
  base: string,
  inPurchasing: <T>(
    request: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const path = `${base}/articles/:id/cost-basis`;
  app.get(
    path,
    route(purchaseCostBasis, "querystring", purchaseCostBasisQuery),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        readPurchaseCostBasis(
          tx,
          scope,
          params.parse(req.params).id,
          purchaseCostBasisQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${path}/manual/history`,
    route(
      purchaseManualCostHistory,
      "querystring",
      purchaseManualCostHistoryQuery,
    ),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        readPurchaseManualCostHistory(
          tx,
          scope,
          params.parse(req.params).id,
          purchaseManualCostHistoryQuery.parse(req.query),
        ),
      ),
  );
  app.post(
    `${path}/manual`,
    {
      ...route(purchaseManualCostRevision, "body", purchaseManualCostInput),
      bodyLimit: 4096,
    },
    (req) =>
      inPurchasing(req, COST_WRITE, (tx, scope) => {
        authorize(scope, PRICE_READ);
        return appendPurchaseManualCost(
          tx,
          scope,
          params.parse(req.params).id,
          purchaseManualCostInput.parse(req.body),
        );
      }),
  );
}
