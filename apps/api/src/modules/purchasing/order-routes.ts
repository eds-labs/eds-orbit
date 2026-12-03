import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  cancelPurchaseOrderInput,
  issuePurchaseOrderInput,
  purchaseOrder,
  purchaseOrderPage,
  purchaseOrderQuery,
} from "../../../../../packages/schemas/src/purchasing-orders.ts";
import { stockPurchaseOrderReleasePreview } from "../../../../../packages/schemas/src/purchasing-delivery-days.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import {
  issuePurchaseOrder,
  listPurchaseOrders,
  previewPurchaseOrderIssue,
  purchaseOrderDetail,
} from "./orders.ts";
import { cancelPurchaseOrder } from "./order-cancellation.ts";
import { ORDER_CANCEL, ORDER_ISSUE, PRICE_READ } from "./permissions.ts";

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

function route(
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
): RouteShorthandOptions {
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(input && "body" in input
        ? { body: jsonSchema(input.body, "input") }
        : {}),
      ...(input && "querystring" in input
        ? { querystring: jsonSchema(input.querystring, "input") }
        : {}),
      response: { 200: jsonSchema(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export function purchaseOrderRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const root = "/api/projects/:projectId/purchasing";
  const parseId = (req: FastifyRequest) =>
    z
      .uuid()
      .toLowerCase()
      .parse((req.params as { id: string }).id);

  app.get(
    `${root}/order-drafts/:id/issue-amounts`,
    route(stockPurchaseOrderReleasePreview),
    (req) =>
      inPurchasing(req, ORDER_ISSUE, (tx, scope) =>
        previewPurchaseOrderIssue(tx, scope, parseId(req)),
      ),
  );
  app.post(
    `${root}/order-drafts/:id/issue`,
    {
      ...route(purchaseOrder, { body: issuePurchaseOrderInput }),
      bodyLimit: 8192,
    },
    (req) =>
      inPurchasing(req, ORDER_ISSUE, (tx, scope) =>
        issuePurchaseOrder(
          tx,
          scope,
          parseId(req),
          issuePurchaseOrderInput.parse(req.body),
        ),
      ),
  );
  app.post(
    `${root}/orders/:id/cancel`,
    {
      ...route(purchaseOrder, { body: cancelPurchaseOrderInput }),
      bodyLimit: 4096,
    },
    (req) =>
      inPurchasing(req, ORDER_CANCEL, (tx, scope) =>
        cancelPurchaseOrder(
          tx,
          scope,
          parseId(req),
          cancelPurchaseOrderInput.parse(req.body),
        ),
      ),
  );
  app.get(
    `${root}/orders`,
    route(purchaseOrderPage, { querystring: purchaseOrderQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listPurchaseOrders(tx, scope, purchaseOrderQuery.parse(req.query)),
      ),
  );
  app.get(`${root}/orders/:id`, route(purchaseOrder), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) =>
      purchaseOrderDetail(tx, scope, parseId(req)),
    ),
  );
}
