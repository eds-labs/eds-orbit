import { z } from "zod";
import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import {
  productSafetyAssessment,
  safetyArticle,
  safetyContextQuery,
  safetyDeclarationEdit,
  safetyParties,
  safetyPartyQuery,
  safetyProfile,
  safetyProfileEdit,
  safetyProfileList,
  safetySettingsEdit,
  safetyVersionEdit,
  safetyWarningEdit,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import { assessProductSafety } from "./product-safety-check.ts";
import { safetyProfiles } from "./product-safety-data.ts";
import {
  addSafetyDeclaration,
  archiveSafetyDeclaration,
  createSafetyProfile,
  readProductSafety,
  saveSafetyWarning,
  searchSafetyParties,
  writeProductSafety,
} from "./product-safety.ts";

type Contract = (
  response: z.ZodType,
  request?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;
const idOf = (req: FastifyRequest, key: "id" | "declarationId" = "id") =>
  z
    .uuid()
    .parse((req.params as Record<string, string>)[key])
    .toLowerCase();

export function registerProductSafetyRoutes(
  { app, auth }: RouteContext,
  base: string,
  contract: Contract,
) {
  const path = `${base}/articles/:id/safety`;
  app.get(path, contract(safetyArticle), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope) =>
      readProductSafety(tx, scope, idOf(req)),
    );
  });
  app.put(path, contract(safetyArticle, { body: safetySettingsEdit }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      writeProductSafety(
        tx,
        scope,
        idOf(req),
        safetySettingsEdit.parse(req.body),
      ),
    ),
  );
  app.post(
    `${path}/warnings`,
    contract(safetyArticle, { body: safetyWarningEdit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        saveSafetyWarning(
          tx,
          scope,
          idOf(req),
          safetyWarningEdit.parse(req.body),
        ),
      ),
  );
  app.post(
    `${path}/declarations`,
    contract(safetyArticle, { body: safetyDeclarationEdit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        addSafetyDeclaration(
          tx,
          scope,
          idOf(req),
          safetyDeclarationEdit.parse(req.body),
        ),
      ),
  );
  app.post(
    `${path}/declarations/:declarationId/archive`,
    contract(safetyArticle, { body: safetyVersionEdit }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope) =>
        archiveSafetyDeclaration(
          tx,
          scope,
          idOf(req),
          idOf(req, "declarationId"),
          safetyVersionEdit.parse(req.body).version,
        ),
      ),
  );
  app.get(
    `${path}/check`,
    contract(productSafetyAssessment, { querystring: safetyContextQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, scope) =>
        assessProductSafety(
          tx,
          scope,
          idOf(req),
          safetyContextQuery.parse(req.query),
        ),
      );
    },
  );
  app.get(
    `${base}/safety-profiles`,
    contract(safetyProfileList),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, safetyProfiles);
    },
  );
  app.post(
    `${base}/safety-profiles`,
    contract(safetyProfile, { body: safetyProfileEdit }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope) =>
        createSafetyProfile(tx, scope, safetyProfileEdit.parse(req.body)),
      ),
  );
  app.get(
    `${base}/safety-parties`,
    contract(safetyParties, { querystring: safetyPartyQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, scope) =>
        searchSafetyParties(tx, scope, safetyPartyQuery.parse(req.query).q),
      );
    },
  );
}
