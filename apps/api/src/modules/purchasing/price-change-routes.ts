import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchasingPriceCatalogPage,
  purchasingPriceCatalogQuery,
  purchasingPriceExport,
  purchasingPriceExportInput,
} from "../../../../../packages/schemas/src/purchasing-price-changes.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import {
  PRICE_READ,
  PRICE_WRITE,
  IMPORT_DECIDE,
  PRICE_PUBLISH,
} from "./permissions.ts";
import { purchasingPriceChangeAdapter } from "./price-change-adapter.ts";
import {
  purchasingPriceCatalog,
  purchasingSelectedPrices,
} from "./price-change-catalog.ts";
import {
  purchasingPriceCsvTemplate,
  writePurchasingPriceCsv,
} from "./price-change-csv.ts";

function route(
  schema: z.ZodType,
  input?: { key: "querystring" | "body"; schema: z.ZodType },
): RouteShorthandOptions {
  return {
    ...(input?.key === "body" && { bodyLimit: 16 * 1024 }),
    config: { openApiResponse: "declared" },
    validatorCompiler: () => (value) => ({ value }),
    schema: {
      ...(input && {
        [input.key]: z.toJSONSchema(input.schema, {
          target: "draft-7",
          io: "input",
        }),
      }),
      response: {
        200: z.toJSONSchema(schema, { target: "draft-7", io: "output" }),
      },
    },
  };
}

export function purchasingPriceCatalogRoutes({ app, auth }: RouteContext) {
  const { base } = purchasingPriceChangeAdapter;
  async function read<T>(
    req: FastifyRequest,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PRICE_READ);
    return scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
      await purchasingPriceChangeAdapter.authorizeRead(tx, scope);
      return task(tx, scope);
    });
  }

  app.get(
    `${base}/capabilities`,
    route(
      z.strictObject({
        prepare: z.boolean(),
        approve: z.boolean(),
        publish: z.boolean(),
      }),
    ),
    (req) =>
      read(req, async (_tx, scope) => ({
        prepare: can(scope, PRICE_WRITE),
        approve: can(scope, IMPORT_DECIDE),
        publish: can(scope, IMPORT_DECIDE) && can(scope, PRICE_PUBLISH),
      })),
  );

  app.get(
    `${base}/catalog`,
    route(purchasingPriceCatalogPage, {
      key: "querystring",
      schema: purchasingPriceCatalogQuery,
    }),
    (req) =>
      read(req, (tx, scope) => {
        const { page, pageSize, ...query } = purchasingPriceCatalogQuery.parse(
          req.query,
        );
        return purchasingPriceCatalog(tx, scope, query, { page, pageSize });
      }),
  );

  app.post(
    `${base}/export`,
    route(purchasingPriceExport, {
      key: "body",
      schema: purchasingPriceExportInput,
    }),
    (req) =>
      read(req, async (tx, scope) => {
        const { selection } = purchasingPriceExportInput.parse(req.body);
        const rows = await purchasingSelectedPrices(tx, scope, selection);
        return { csv: writePurchasingPriceCsv(rows), rows: rows.length };
      }),
  );

  app.get(`${base}/template`, route(purchasingPriceExport), (req) =>
    read(req, async () => ({ csv: purchasingPriceCsvTemplate(), rows: 0 })),
  );
}
