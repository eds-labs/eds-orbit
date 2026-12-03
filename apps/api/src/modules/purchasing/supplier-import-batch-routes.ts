import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  applySupplierImportBatch,
  decideSupplierImportBatch,
  prepareSupplierImportBatch,
  supplierImportApplication,
  supplierImportBatch,
  supplierImportBatchPage,
  supplierImportBatchQuery,
} from "../../../../../packages/schemas/src/supplier-import-batches.ts";
import { supplierCsvByteLimit } from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { IMPORT_DECIDE, PRICE_READ, PRICE_WRITE } from "./permissions.ts";
import { applySupplierImport } from "./supplier-import-apply.ts";
import {
  listSupplierImportBatches,
  recordSupplierImportDecision,
  stageSupplierImportBatch,
  supplierImportBatchByRequest,
  supplierImportBatchDetail,
} from "./supplier-import-batches.ts";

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
const parent = z.object({ id: uuid });
const batch = parent.extend({ batchId: uuid });
const request = parent.extend({ requestId: uuid });

export function supplierImportBatchRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const path =
    "/api/projects/:projectId/purchasing/suppliers/:id/import-batches";
  app.get(
    path,
    route(supplierImportBatchPage, { querystring: supplierImportBatchQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listSupplierImportBatches(
          tx,
          scope,
          parent.parse(req.params).id,
          supplierImportBatchQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${path}/by-request/:requestId`, route(supplierImportBatch), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) => {
      const { id, requestId } = request.parse(req.params);
      return supplierImportBatchByRequest(tx, scope, id, requestId);
    }),
  );
  app.get(`${path}/:batchId`, route(supplierImportBatch), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) => {
      const { id, batchId } = batch.parse(req.params);
      return supplierImportBatchDetail(tx, scope, id, batchId);
    }),
  );
  app.post(
    path,
    {
      ...route(supplierImportBatch, { body: prepareSupplierImportBatch }),
      bodyLimit: 4 * Math.ceil(supplierCsvByteLimit / 3) + 8192,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) =>
        stageSupplierImportBatch(
          tx,
          scope,
          parent.parse(req.params).id,
          prepareSupplierImportBatch.parse(req.body),
        ),
      ),
  );
  app.post(
    `${path}/:batchId/apply`,
    {
      ...route(supplierImportApplication, { body: applySupplierImportBatch }),
      bodyLimit: 2048,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) => {
        const { id, batchId } = batch.parse(req.params);
        return applySupplierImport(
          tx,
          scope,
          id,
          batchId,
          applySupplierImportBatch.parse(req.body),
        );
      }),
  );
  app.post(
    `${path}/:batchId/decision`,
    {
      ...route(supplierImportBatch, { body: decideSupplierImportBatch }),
      bodyLimit: 2048,
    },
    (req) =>
      inPurchasing(req, IMPORT_DECIDE, (tx, scope) => {
        const { id, batchId } = batch.parse(req.params);
        return recordSupplierImportDecision(
          tx,
          scope,
          id,
          batchId,
          decideSupplierImportBatch.parse(req.body),
        );
      }),
  );
}
