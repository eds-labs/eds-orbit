import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createSupplierReturn,
  supplierReturn,
  supplierReturnableQuantity,
  supplierReturnPage,
  supplierReturnQuery,
} from "../../../../../packages/schemas/src/purchasing-returns.ts";
import {
  supplierDocumentQuery,
  supplierReturnAddressOptions,
} from "../../../../../packages/schemas/src/purchasing-supplier-document.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { ORDER_RETURN, PRICE_READ } from "./permissions.ts";
import {
  listSupplierReturns,
  readSupplierReturn,
  readSupplierReturnAddresses,
  readSupplierReturnableQuantity,
  recordSupplierReturn,
} from "./supplier-returns.ts";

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

const uuid = z.uuid().toLowerCase();
const path = "/api/projects/:projectId/purchasing/orders/:id";
const returnsPath = path + "/returns";

export function purchaseSupplierReturnRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const param = (req: FastifyRequest, name: string) =>
    uuid.parse((req.params as Record<string, unknown>)[name]);

  app.get(
    returnsPath,
    route(supplierReturnPage, { querystring: supplierReturnQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inPurchasing(req, PRICE_READ, (tx, scope) =>
        listSupplierReturns(
          tx,
          scope,
          param(req, "id"),
          supplierReturnQuery.parse(req.query).page,
        ),
      );
    },
  );
  app.get(returnsPath + "/:requestId", route(supplierReturn), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inPurchasing(req, PRICE_READ, (tx, scope) =>
      readSupplierReturn(tx, scope, param(req, "id"), param(req, "requestId")),
    );
  });
  app.get(
    path + "/return-addresses",
    route(supplierReturnAddressOptions, { querystring: supplierDocumentQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inPurchasing(req, ORDER_RETURN, (tx, scope) =>
        readSupplierReturnAddresses(
          tx,
          scope,
          param(req, "id"),
          supplierDocumentQuery.parse(req.query).q,
        ),
      );
    },
  );
  app.get(
    path + "/receipt-lines/:lineId/returnable",
    route(supplierReturnableQuantity),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        readSupplierReturnableQuantity(
          tx,
          scope,
          param(req, "id"),
          param(req, "lineId"),
        ),
      ),
  );
  app.post(
    returnsPath,
    {
      ...route(supplierReturn, { body: createSupplierReturn }),
      bodyLimit: 16_384,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inPurchasing(req, ORDER_RETURN, (tx, scope) =>
        recordSupplierReturn(
          tx,
          scope,
          param(req, "id"),
          createSupplierReturn.parse(req.body),
        ),
      );
    },
  );
}
