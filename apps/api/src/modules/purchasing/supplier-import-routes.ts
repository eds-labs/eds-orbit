import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  supplierCsvByteLimit,
  supplierImportInput,
  supplierImportPreview,
  type SupplierImportPreview,
} from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { WRITE } from "./permissions.ts";
import { previewSupplierImport } from "./supplier-import-preview.ts";

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

export function supplierImportPreviewRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: (
    req: FastifyRequest,
    permission: PermissionDef,
    work: (tx: DbTx, scope: Scope) => Promise<SupplierImportPreview>,
  ) => Promise<SupplierImportPreview>,
) {
  app.post(
    "/api/projects/:projectId/purchasing/suppliers/:id/import-preview",
    {
      bodyLimit: 4 * Math.ceil(supplierCsvByteLimit / 3) + 2048,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
      schema: {
        body: jsonSchema(supplierImportInput, "input"),
        response: { 200: jsonSchema(supplierImportPreview, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        previewSupplierImport(
          tx,
          scope,
          z.uuid().parse((req.params as { id: string }).id),
          req.body,
        ),
      ),
  );
}
