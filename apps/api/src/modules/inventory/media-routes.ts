import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { filesConfig } from "../../platform/files/files.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import { registerVariantMediaRoutes } from "./variant-media-routes.ts";
import {
  attachMedia,
  detachMedia,
  listMedia,
  listMediaLibrary,
  listMediaVersions,
  orderMedia,
  patchMedia,
  previewMediaDetach,
  releaseMedia,
  restoreMediaVersion,
  revokeMedia,
} from "./media.ts";
import {
  attachMediaInput,
  detachedMediaView,
  detachMediaQuery,
  mediaAssignmentParams,
  mediaAssignmentView,
  mediaLibraryView,
  mediaListView,
  mediaOwnerParams,
  mediaVersionsView,
  orderMediaInput,
  patchMediaInput,
  releaseMediaInput,
  restoreMediaInput,
  revokeMediaInput,
} from "./media-schemas.ts";

function contract(
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
): RouteShorthandOptions {
  function json(schema: z.ZodType, io: "input" | "output") {
    const { $schema, ...fields } = z.toJSONSchema(schema, {
      target: "draft-7",
      io,
    });
    return fields;
  }
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(input && "body" in input ? { body: json(input.body, "input") } : {}),
      ...(input && "querystring" in input
        ? { querystring: json(input.querystring, "input") }
        : {}),
      response: { 200: json(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

function ownerFrom(req: FastifyRequest) {
  const { ownerKind: kind, id } = mediaOwnerParams
    .pick({ ownerKind: true, id: true })
    .parse({
      ownerKind: (req.params as Record<string, unknown>).ownerKind,
      id: (req.params as Record<string, unknown>).id,
    });
  return { kind, id };
}
function itemFrom(req: FastifyRequest) {
  const {
    ownerKind: kind,
    id,
    assignmentId,
  } = mediaAssignmentParams.parse(req.params);
  return { owner: { kind, id }, assignmentId };
}

export function registerInventoryMediaRoutes(
  { app, auth }: RouteContext,
  base: string,
) {
  registerVariantMediaRoutes({ app, auth }, base, contract);
  const collection = base + "/:ownerKind/:id/media";
  const item = collection + "/:assignmentId";
  app.get(collection, contract(mediaListView), (req) =>
    inModule(auth, req, READ, async (tx, s) => ({
      items: await listMedia(tx, s, ownerFrom(req)),
      filesAvailable: Boolean(filesConfig()),
    })),
  );
  app.get(collection + "/library", contract(mediaLibraryView), (req) =>
    inModule(auth, req, READ, async (tx, s) => ({
      items: await listMediaLibrary(tx, s, ownerFrom(req)),
    })),
  );
  app.post(
    collection,
    contract(mediaAssignmentView, { body: attachMediaInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        attachMedia(tx, s, ownerFrom(req), attachMediaInput.parse(req.body)),
      ),
  );
  app.put(
    collection + "/order",
    contract(mediaListView, { body: orderMediaInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s) => ({
        items: await orderMedia(
          tx,
          s,
          ownerFrom(req),
          orderMediaInput.parse(req.body),
        ),
        filesAvailable: Boolean(filesConfig()),
      })),
  );
  app.patch(
    item,
    contract(mediaAssignmentView, { body: patchMediaInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        return patchMedia(
          tx,
          s,
          owner,
          assignmentId,
          patchMediaInput.parse(req.body),
        );
      }),
  );
  app.get(
    item + "/impact",
    contract(
      z.strictObject({
        version: z.int().positive(),
        otherAssignments: z.int().nonnegative(),
        retainedVersions: z.int().nonnegative(),
        liveReleases: z.int().nonnegative(),
      }),
    ),
    (req) =>
      inModule(auth, req, READ, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        return previewMediaDetach(tx, s, owner, assignmentId);
      }),
  );
  app.delete(
    item,
    contract(detachedMediaView, { querystring: detachMediaQuery }),
    (req) =>
      inModule(auth, req, WRITE, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        return detachMedia(
          tx,
          s,
          owner,
          assignmentId,
          detachMediaQuery.parse(req.query).version,
        );
      }),
  );
  app.get(item + "/versions", contract(mediaVersionsView), (req) =>
    inModule(auth, req, READ, async (tx, s) => {
      const { owner, assignmentId } = itemFrom(req);
      return { items: await listMediaVersions(tx, s, owner, assignmentId) };
    }),
  );
  app.post(
    item + "/restore",
    contract(mediaAssignmentView, { body: restoreMediaInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        const { version, versionId } = restoreMediaInput.parse(req.body);
        return restoreMediaVersion(
          tx,
          s,
          owner,
          assignmentId,
          version,
          versionId,
        );
      }),
  );
  app.post(
    item + "/release",
    contract(mediaAssignmentView, { body: releaseMediaInput }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        const { version, versionId } = releaseMediaInput.parse(req.body);
        return releaseMedia(tx, s, owner, assignmentId, version, versionId);
      }),
  );
  app.post(
    item + "/revoke",
    contract(mediaAssignmentView, { body: revokeMediaInput }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, s) => {
        const { owner, assignmentId } = itemFrom(req);
        const { version, releaseId } = revokeMediaInput.parse(req.body);
        return revokeMedia(tx, s, owner, assignmentId, version, releaseId);
      }),
  );
}
