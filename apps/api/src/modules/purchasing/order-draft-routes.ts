import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createOrderDraft,
  orderDraft,
  orderDraftPage,
  orderDraftQuery,
} from "../../../../../packages/schemas/src/purchasing-order-drafts.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import {
  listOrderDrafts,
  orderDraftDetail,
  saveOrderDraft,
} from "./order-drafts.ts";
import { PRICE_READ, PRICE_WRITE } from "./permissions.ts";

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

export function purchaseOrderDraftRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const path = "/api/projects/:projectId/purchasing/order-drafts";
  app.get(
    path,
    route(orderDraftPage, { querystring: orderDraftQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listOrderDrafts(tx, scope, orderDraftQuery.parse(req.query)),
      ),
  );
  app.get(`${path}/:id`, route(orderDraft), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) =>
      orderDraftDetail(
        tx,
        scope,
        z.uuid().parse((req.params as { id: string }).id),
      ),
    ),
  );
  app.post(
    path,
    { ...route(orderDraft, { body: createOrderDraft }), bodyLimit: 16_384 },
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) =>
        saveOrderDraft(tx, scope, createOrderDraft.parse(req.body)),
      ),
  );
}
