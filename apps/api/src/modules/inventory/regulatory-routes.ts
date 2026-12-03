import { z } from "zod";
import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import type { RouteContext } from "../../platform/http/routes.ts";
import {
  countryRestrictions,
  countryRulesEdit,
  inventoryRecall,
  recallAction,
  recallDraft,
  recallEdit,
  recallImpact,
  recallList,
  recallQuery,
  recallTask,
  recallTransition,
} from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import {
  createProductRecall,
  editProductRecall,
  listProductRecalls,
  prepareProductRecallTask,
  readCountryRestrictions,
  readProductRecall,
  saveCountryRestrictions,
  traceProductRecall,
  transitionProductRecall,
} from "./regulatory-rules.ts";

type Contract = (
  response: z.ZodType,
  request?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;
const id = (req: FastifyRequest, key: "id" | "recallId") =>
  z
    .uuid()
    .parse((req.params as Record<string, string>)[key])
    .toLowerCase();

export function registerRegulatoryRoutes(
  { app, auth }: RouteContext,
  base: string,
  contract: Contract,
) {
  const restrictions = `${base}/articles/:id/restrictions`;
  const recalls = `${base}/recalls`;
  app.get(restrictions, contract(countryRestrictions), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope) =>
      readCountryRestrictions(tx, scope, id(req, "id")),
    );
  });
  app.put(
    restrictions,
    contract(countryRestrictions, { body: countryRulesEdit }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope) =>
        saveCountryRestrictions(
          tx,
          scope,
          id(req, "id"),
          countryRulesEdit.parse(req.body),
        ),
      ),
  );
  app.get(
    recalls,
    contract(recallList, { querystring: recallQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, scope) =>
        listProductRecalls(tx, scope, recallQuery.parse(req.query).articleId),
      );
    },
  );
  app.post(recalls, contract(inventoryRecall, { body: recallDraft }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      createProductRecall(tx, scope, recallDraft.parse(req.body)),
    ),
  );
  const record = `${recalls}/:recallId`;
  app.get(record, contract(inventoryRecall), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope) =>
      readProductRecall(tx, scope, id(req, "recallId")),
    );
  });
  app.put(record, contract(inventoryRecall, { body: recallEdit }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      editProductRecall(
        tx,
        scope,
        id(req, "recallId"),
        recallEdit.parse(req.body),
      ),
    ),
  );
  for (const action of recallAction.options)
    app.post(
      `${record}/${action}`,
      contract(inventoryRecall, { body: recallTransition }),
      (req) =>
        inModule(auth, req, SETTINGS, (tx, scope) =>
          transitionProductRecall(
            tx,
            scope,
            id(req, "recallId"),
            action,
            recallTransition.parse(req.body),
          ),
        ),
    );
  app.post(`${record}/task`, contract(recallTask), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      prepareProductRecallTask(tx, scope, id(req, "recallId")),
    ),
  );
  app.get(`${record}/impact`, contract(recallImpact), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, async (tx, scope) =>
      traceProductRecall(
        tx,
        scope,
        await readProductRecall(tx, scope, id(req, "recallId")),
      ),
    );
  });
}
