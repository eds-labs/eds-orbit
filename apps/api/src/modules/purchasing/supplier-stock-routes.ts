import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  recordSupplierStockInput,
  supplierStockPage,
  supplierStockPolicy,
  supplierStockQuery,
  supplierStockReceipt,
} from "../../../../../packages/schemas/src/supplier-stock.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { STOCK_READ, STOCK_SETTINGS, STOCK_WRITE } from "./permissions.ts";
import {
  listSupplierStock,
  readSupplierStockReceipt,
  recordSupplierStock,
  updateSupplierStockPolicy,
} from "./supplier-stock.ts";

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
const supplier = z.object({ id: uuid });
const request = supplier.extend({ requestId: uuid });

export function supplierStockRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const base = "/api/projects/:projectId/purchasing/suppliers/:id";
  const path = `${base}/stock-observations`;

  app.get(
    path,
    route(supplierStockPage, { querystring: supplierStockQuery }),
    (req) =>
      inPurchasing(req, STOCK_READ, (tx, scope) =>
        listSupplierStock(
          tx,
          scope,
          supplier.parse(req.params).id,
          supplierStockQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${path}/by-request/:requestId`, route(supplierStockReceipt), (req) =>
    inPurchasing(req, STOCK_READ, (tx, scope) => {
      const { id, requestId } = request.parse(req.params);
      return readSupplierStockReceipt(tx, scope, id, requestId);
    }),
  );
  app.post(
    path,
    {
      ...route(supplierStockReceipt, { body: recordSupplierStockInput }),
      bodyLimit: 64 * 1024,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    (req) =>
      inPurchasing(req, STOCK_WRITE, (tx, scope) =>
        recordSupplierStock(
          tx,
          scope,
          supplier.parse(req.params).id,
          recordSupplierStockInput.parse(req.body),
        ),
      ),
  );
  app.put(
    `${base}/stock-policy`,
    {
      ...route(supplierStockPolicy, { body: supplierStockPolicy }),
      bodyLimit: 1024,
    },
    (req) =>
      inPurchasing(req, STOCK_SETTINGS, (tx, scope) =>
        updateSupplierStockPolicy(
          tx,
          scope,
          supplier.parse(req.params).id,
          supplierStockPolicy.parse(req.body),
        ),
      ),
  );
}
