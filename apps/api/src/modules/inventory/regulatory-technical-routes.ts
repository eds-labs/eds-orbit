import { z } from "zod";
import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import {
  technicalEdit,
  technicalSafetyView,
  weeeRegistrationEdit,
} from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { safetyArticle } from "../../../../../packages/schemas/src/inventory-safety.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  readTechnicalSafety,
  saveTechnicalSafety,
  saveWeeeRegistration,
} from "./regulatory-technical-data.ts";

type Contract = (
  response: z.ZodType,
  request?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;
const search = z.strictObject({ q: z.string().trim().max(120).optional() });
const idOf = (req: FastifyRequest) =>
  z
    .uuid()
    .parse((req.params as Record<string, string>).id)
    .toLowerCase();

export function registerTechnicalSafetyRoutes(
  { app, auth }: RouteContext,
  base: string,
  contract: Contract,
) {
  const path = `${base}/articles/:id/safety/technical`;
  app.get(
    path,
    contract(technicalSafetyView, { querystring: search }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, scope) =>
        readTechnicalSafety(tx, scope, idOf(req), search.parse(req.query).q),
      );
    },
  );
  app.put(path, contract(safetyArticle, { body: technicalEdit }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      saveTechnicalSafety(tx, scope, idOf(req), technicalEdit.parse(req.body)),
    ),
  );
  app.post(
    `${path}/registrations`,
    contract(safetyArticle, { body: weeeRegistrationEdit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        saveWeeeRegistration(
          tx,
          scope,
          idOf(req),
          weeeRegistrationEdit.parse(req.body),
        ),
      ),
  );
}
