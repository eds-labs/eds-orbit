import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  priceListEdition,
  priceListEditionPage,
  priceListEditionQuery,
  publishPriceListEdition,
} from "../../../../../packages/schemas/src/purchasing-price-lists.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { PRICE_READ, PRICE_PUBLISH } from "./permissions.ts";
import {
  listPriceListEditions,
  priceListEditionDetail,
  publishPriceList,
} from "./price-lists.ts";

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
const edition = supplier.extend({ editionId: uuid });

export function supplierPriceListRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const path = "/api/projects/:projectId/purchasing/suppliers/:id/price-lists";
  app.get(
    path,
    route(priceListEditionPage, { querystring: priceListEditionQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listPriceListEditions(
          tx,
          scope,
          supplier.parse(req.params).id,
          priceListEditionQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${path}/:editionId`, route(priceListEdition), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) => {
      const { id, editionId } = edition.parse(req.params);
      return priceListEditionDetail(tx, scope, id, editionId);
    }),
  );
  app.post(
    path,
    {
      ...route(priceListEdition, { body: publishPriceListEdition }),
      bodyLimit: 256 * 1024,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    (req) =>
      inPurchasing(req, PRICE_PUBLISH, (tx, scope) =>
        publishPriceList(
          tx,
          scope,
          supplier.parse(req.params).id,
          publishPriceListEdition.parse(req.body),
        ),
      ),
  );
}
