import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  runSupplierFeedInput,
  setSupplierFeedProfileInput,
  supplierFeedKind,
  supplierFeedProfile,
  supplierFeedProfiles,
  supplierFeedRun,
} from "../../../../../packages/schemas/src/supplier-feed-profiles.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { STOCK_READ, STOCK_SETTINGS } from "./permissions.ts";
import {
  listSupplierFeedProfiles,
  runSupplierFeed,
  setSupplierFeedProfile,
} from "./supplier-feed-profiles.ts";

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

function route(response: z.ZodType, body?: z.ZodType): RouteShorthandOptions {
  return {
    ...(body ? { bodyLimit: 8192 } : {}),
    config: { openApiResponse: "declared" },
    schema: {
      ...(body && { body: jsonSchema(body, "input") }),
      response: { 200: jsonSchema(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

const supplier = z.object({ id: z.uuid().toLowerCase() });
const profile = supplier.extend({ kind: supplierFeedKind });

export function supplierFeedProfileRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const path =
    "/api/projects/:projectId/purchasing/suppliers/:id/feed-profiles";
  app.get(path, route(supplierFeedProfiles), (req) =>
    inPurchasing(req, STOCK_READ, (tx, scope) =>
      listSupplierFeedProfiles(tx, scope, supplier.parse(req.params).id),
    ),
  );
  app.put(
    `${path}/:kind`,
    route(supplierFeedProfile, setSupplierFeedProfileInput),
    (req) =>
      inPurchasing(req, STOCK_SETTINGS, (tx, scope) => {
        const { id, kind } = profile.parse(req.params);
        return setSupplierFeedProfile(
          tx,
          scope,
          id,
          kind,
          setSupplierFeedProfileInput.parse(req.body),
        );
      }),
  );
  app.post(
    `${path}/:kind/run`,
    route(supplierFeedRun, runSupplierFeedInput),
    (req) =>
      inPurchasing(req, STOCK_SETTINGS, (tx, scope) => {
        const { id, kind } = profile.parse(req.params);
        return runSupplierFeed(
          tx,
          scope,
          id,
          kind,
          runSupplierFeedInput.parse(req.body),
        );
      }),
  );
}
