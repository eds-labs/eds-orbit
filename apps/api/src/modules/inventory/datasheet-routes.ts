import { z } from "zod";
import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import type { RouteContext } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { inModule } from "./http.ts";
import { WRITE } from "./permissions.ts";
import {
  datasheetSources,
  previewDatasheet,
  saveDatasheet,
} from "./datasheet.ts";
import {
  datasheetPreviewInput,
  datasheetPreviewView,
  datasheetSaveInput,
  datasheetSourceQuery,
  datasheetSourcesView,
} from "./datasheet-schemas.ts";
import { mediaAssignmentView } from "./media-schemas.ts";

type RouteContract = (
  response: z.ZodType,
  request?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;
function idOf(req: FastifyRequest) {
  return z
    .uuid()
    .parse((req.params as { id: string }).id)
    .toLowerCase();
}

export function registerInventoryDatasheetRoutes(
  { app, auth }: RouteContext,
  base: string,
  routeContract: RouteContract,
) {
  const path = `${base}/articles/:id/datasheets`;
  const scope = (req: FastifyRequest) =>
    scopeFor(auth, req, (req.params as { projectId: string }).projectId, WRITE);
  app.get(
    `${path}/sources`,
    routeContract(datasheetSourcesView, { querystring: datasheetSourceQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { language, safetyMode, market, profileId } =
        datasheetSourceQuery.parse(req.query);
      return inModule(auth, req, WRITE, (tx, actor) =>
        datasheetSources(
          tx,
          actor,
          idOf(req),
          language,
          safetyMode ? { mode: safetyMode, market, profileId } : undefined,
        ),
      );
    },
  );
  app.post(
    `${path}/preview`,
    routeContract(datasheetPreviewView, { body: datasheetPreviewInput }),
    async (req, reply) => {
      const actor = await scope(req);
      reply.header("Cache-Control", "private, no-store");
      return previewDatasheet(
        actor,
        idOf(req),
        datasheetPreviewInput.parse(req.body),
      );
    },
  );
  app.post(
    path,
    routeContract(mediaAssignmentView, { body: datasheetSaveInput }),
    async (req, reply) => {
      const actor = await scope(req);
      reply.header("Cache-Control", "private, no-store");
      return saveDatasheet(
        actor,
        idOf(req),
        datasheetSaveInput.parse(req.body),
      );
    },
  );
}
