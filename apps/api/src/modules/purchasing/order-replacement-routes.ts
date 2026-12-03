import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { purchaseReceiptQuery } from "../../../../../packages/schemas/src/purchasing-receipts.ts";
import {
  approvePurchaseReplacement,
  purchaseReplacement,
  purchaseReplacementAvailability as availabilitySchema,
  purchaseReplacementPage,
  purchaseReplacementQuery,
  purchaseReplacementReceipt,
  purchaseReplacementReceiptPage,
  recordPurchaseReplacementReceipt,
} from "../../../../../packages/schemas/src/purchasing-replacements.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import {
  authorizePurchaseReplacement,
  listPurchaseReplacementReceipts,
  listPurchaseReplacements,
  purchaseReplacementAvailability,
  readPurchaseReplacement,
  readPurchaseReplacementByRequest,
  readPurchaseReplacementReceipt,
  receivePurchaseReplacement,
} from "./order-replacements.ts";
import { ORDER_RECEIVE, ORDER_REPLACE, PRICE_READ } from "./permissions.ts";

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
const order = "/api/projects/:projectId/purchasing/orders/:id";
const replacements = `${order}/replacements`;
const replacement = `${replacements}/:replacementId`;
const receipts = `${replacement}/receipts`;
const param = (req: FastifyRequest, name: string) =>
  uuid.parse((req.params as Record<string, unknown>)[name]);

export function purchaseReplacementRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  app.get(
    replacements,
    route(purchaseReplacementPage, { querystring: purchaseReplacementQuery }),
    (req) => {
      return inPurchasing(req, PRICE_READ, (tx, scope) => {
        const { page, returnLineId } = purchaseReplacementQuery.parse(
          req.query,
        );
        return listPurchaseReplacements(
          tx,
          scope,
          param(req, "id"),
          page,
          returnLineId,
        );
      });
    },
  );
  app.get(
    `${replacements}/by-request/:requestId`,
    route(purchaseReplacement),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        readPurchaseReplacementByRequest(
          tx,
          scope,
          param(req, "id"),
          param(req, "requestId"),
        ),
      ),
  );
  app.get(replacement, route(purchaseReplacement), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) =>
      readPurchaseReplacement(
        tx,
        scope,
        param(req, "id"),
        param(req, "replacementId"),
      ),
    ),
  );
  app.get(
    `${order}/replacement-availability/:returnLineId`,
    route(availabilitySchema),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        purchaseReplacementAvailability(
          tx,
          scope,
          param(req, "id"),
          param(req, "returnLineId"),
        ),
      ),
  );
  app.post(
    replacements,
    {
      ...route(purchaseReplacement, { body: approvePurchaseReplacement }),
      bodyLimit: 8192,
    },
    (req) =>
      inPurchasing(req, ORDER_REPLACE, (tx, scope) =>
        authorizePurchaseReplacement(
          tx,
          scope,
          param(req, "id"),
          approvePurchaseReplacement.parse(req.body),
        ),
      ),
  );

  app.get(
    receipts,
    route(purchaseReplacementReceiptPage, {
      querystring: purchaseReceiptQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listPurchaseReplacementReceipts(
          tx,
          scope,
          param(req, "id"),
          param(req, "replacementId"),
          purchaseReceiptQuery.parse(req.query).page,
        ),
      ),
  );
  app.get(`${receipts}/:requestId`, route(purchaseReplacementReceipt), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) =>
      readPurchaseReplacementReceipt(
        tx,
        scope,
        param(req, "id"),
        param(req, "replacementId"),
        param(req, "requestId"),
      ),
    ),
  );
  app.post(
    receipts,
    {
      ...route(purchaseReplacementReceipt, {
        body: recordPurchaseReplacementReceipt,
      }),
      bodyLimit: 8192,
    },
    (req) =>
      inPurchasing(req, ORDER_RECEIVE, (tx, scope) =>
        receivePurchaseReplacement(
          tx,
          scope,
          param(req, "id"),
          param(req, "replacementId"),
          recordPurchaseReplacementReceipt.parse(req.body),
        ),
      ),
  );
}
