import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  maxFileBytes,
  readFile,
  requireFiles,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { inV1, v1RateLimit, V1_PREFIX } from "../../platform/http/v1.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { DomainError } from "../../shared.ts";
import {
  inspectInventoryUpload,
  isInventoryRaster,
  mediaImageRendition,
} from "./media-formats.ts";
import {
  attachStoredMedia,
  addStoredMediaVersion,
  requireMediaAssignment,
  requireMediaOwner,
  resolveMediaVersion,
  resolveReleasedMedia,
} from "./media.ts";
import {
  mediaAssignmentView,
  mediaKind,
  mediaOwnerKind,
  mediaUploadQuery,
  mediaVersionUploadQuery,
  type MediaOwner,
} from "./media-schemas.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";

export const INVENTORY_MEDIA_DELIVERY_SCOPE = "inventory:media.read";
const param = (req: FastifyRequest, name: string) =>
  (req.params as Record<string, unknown>)[name];
const uuid = (req: FastifyRequest, name: string) =>
  z.uuid().parse(param(req, name));
const ownerFrom = (req: FastifyRequest): MediaOwner => ({
  kind: mediaOwnerKind.parse(param(req, "ownerKind")),
  id: uuid(req, "id"),
});
const viewQuery = z.strictObject({
  view: z.enum(["thumbnail", "preview", "download"]).default("download"),
});

function uploadHeaders(req: FastifyRequest) {
  if (
    req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
    "application/octet-stream"
  ) {
    throw new DomainError("FILE_BODY_REQUIRED", 415);
  }
  const mime = z
    .string()
    .max(80)
    .parse(req.headers["x-file-type"])
    .toLowerCase()
    .trim();
  const encoded = z
    .string()
    .max(1500)
    .optional()
    .parse(req.headers["x-file-name"]);
  let name: string | null = null;
  if (encoded) {
    try {
      name = decodeURIComponent(encoded);
    } catch {
      throw new DomainError("FILE_NAME_INVALID", 400);
    }
  }
  return { mime, name };
}

function sendBytes(
  reply: FastifyReply,
  input: { bytes: Uint8Array; mime: string; name: string | null },
  inline = false,
) {
  return reply
    .header("Content-Type", input.mime)
    .header("Content-Length", input.bytes.byteLength)
    .header(
      "Content-Disposition",
      contentDisposition(
        inline ? "inline" : "attachment",
        input.name ?? "file",
      ),
    )
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "default-src 'none'; sandbox")
    .header("Cache-Control", "private, no-store")
    .send(Buffer.from(input.bytes));
}

async function rendition(
  original: Awaited<ReturnType<typeof readFile>>,
  maxSide: number,
) {
  const { bytes, file } = original;
  if (!isInventoryRaster(file.mime))
    throw new DomainError("MEDIA_PREVIEW_UNAVAILABLE", 404);
  return {
    bytes: await mediaImageRendition(bytes, file.mime, {
      maxSide,
      format: "webp",
    }),
    mime: "image/webp",
    name: `${file.name?.replace(/\.[^.]*$/u, "") ?? "image"}.webp`,
  };
}

type NewUpload = {
  operation: "create";
  input: z.infer<typeof mediaUploadQuery>;
};
type VersionUpload = {
  operation: "replace";
  input: z.infer<typeof mediaVersionUploadQuery>;
  assignmentId: string;
};
type Upload = (NewUpload | VersionUpload) & {
  scope: Scope;
  owner: MediaOwner;
  headers: ReturnType<typeof uploadHeaders>;
  kind: "image" | "document" | "video";
};

export function registerInventoryMediaFileRoutes(
  { app, auth }: RouteContext,
  base: string,
) {
  const path = `${base}/:ownerKind/:id/media`;
  const itemPath = `${path}/:assignmentId`;
  const uploads = new WeakMap<FastifyRequest, Upload>();
  app.register(async (child) => {
    const bodyLimit = maxFileBytes();
    child.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit },
      (_req, body, done) => done(null, body),
    );

    function upload(url: string, operation: Upload["operation"]) {
      const inputSchema =
        operation === "create" ? mediaUploadQuery : mediaVersionUploadQuery;
      const { $schema: _inputDialect, ...querystring } = z.toJSONSchema(
        inputSchema,
        { target: "draft-7", io: "input" },
      );
      const { $schema: _responseDialect, ...response } = z.toJSONSchema(
        z.strictObject({ item: mediaAssignmentView }),
        { target: "draft-7" },
      );
      child.post(
        url,
        {
          bodyLimit,
          config: {
            openApiResponse: "declared",
            rateLimit: { max: 30, timeWindow: "1 minute" },
          },
          schema: { querystring, response: { 201: response } },
          validatorCompiler: () => (value) => ({ value }),
          onRequest: async (req) => {
            const scope = await scopeFor(
              auth,
              req,
              uuid(req, "projectId"),
              WRITE,
            );
            requireFiles();
            const owner = ownerFrom(req);
            const headers = uploadHeaders(req);
            const prepared = await scoped(
              scope.workspaceId,
              scope.projectId,
              async (tx): Promise<Upload> => {
                await requireInventoryAccess(tx, scope, true);
                await requireMediaOwner(tx, scope, owner);
                const base = { scope, owner, headers };
                if (operation === "create") {
                  const input = mediaUploadQuery.parse(req.query);
                  return { ...base, operation, input, kind: input.kind };
                }
                const input = mediaVersionUploadQuery.parse(req.query);
                const assignmentId = uuid(req, "assignmentId");
                const assignment = await requireMediaAssignment(
                  tx,
                  scope,
                  owner,
                  assignmentId,
                );
                if (assignment.version !== input.version)
                  throw new DomainError(
                    "INVENTORY_MEDIA_VERSION_CONFLICT",
                    409,
                  );
                return {
                  ...base,
                  operation,
                  input,
                  assignmentId,
                  kind: mediaKind.parse(assignment.kind),
                };
              },
            );
            uploads.set(req, prepared);
          },
        },
        async (req, reply) => {
          const upload = uploads.get(req);
          if (!upload || !Buffer.isBuffer(req.body))
            throw new DomainError("FILE_BODY_REQUIRED", 415);
          const { scope, owner, headers, kind } = upload;
          const validation = await inspectInventoryUpload(
            req.body,
            headers.mime,
            kind,
          );
          const item = await storeFileWithReference(
            scope,
            { ...headers, bytes: req.body, moduleId: "inventory" },
            async (tx, file) => {
              await requireInventoryAccess(tx, scope, true);
              return upload.operation === "create"
                ? attachStoredMedia(tx, scope, owner, file.id, {
                    ...upload.input,
                    ...validation,
                  })
                : addStoredMediaVersion(
                    tx,
                    scope,
                    owner,
                    upload.assignmentId,
                    file.id,
                    { ...upload.input, ...validation },
                  );
            },
          );
          return reply.code(201).send({ item });
        },
      );
    }
    upload(`${path}/upload`, "create");
    upload(`${itemPath}/versions`, "replace");
  });

  app.get(`${itemPath}/versions/:versionId/content`, async (req, reply) => {
    const scope = await scopeFor(auth, req, uuid(req, "projectId"), READ);
    const owner = ownerFrom(req);
    const assignmentId = uuid(req, "assignmentId");
    const versionId = uuid(req, "versionId");
    const { view } = viewQuery.parse(req.query);
    const version = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        await requireInventoryAccess(tx, scope);
        return resolveMediaVersion(tx, scope, owner, assignmentId, versionId);
      },
    );
    if (!version.file) throw new DomainError("NOT_FOUND", 404);
    const original = await readFile(scope, version.file.id);
    const data =
      view === "download"
        ? { bytes: original.bytes, ...original.file }
        : await rendition(original, view === "thumbnail" ? 320 : 1280);
    // Detached assignments stop authorizing new responses, including when a
    // request was already reading or decoding the original.
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireInventoryAccess(tx, scope);
      await resolveMediaVersion(tx, scope, owner, assignmentId, versionId);
    });
    return sendBytes(reply, data, view !== "download");
  });

  app.get(
    `${V1_PREFIX}/inventory/media/:releaseId`,
    { config: v1RateLimit("preview") },
    async (req, reply) => {
      const { scope, releaseId, version } = await inV1(
        req,
        INVENTORY_MEDIA_DELIVERY_SCOPE,
        async (tx, principal) => {
          const releaseId = uuid(req, "releaseId");
          const version = await resolveReleasedMedia(
            tx,
            principal.scope,
            releaseId,
          );
          return { scope: principal.scope, releaseId, version };
        },
      );
      if (!version.file) throw new DomainError("NOT_FOUND", 404);
      const original = await readFile(scope, version.file.id);
      const data = isInventoryRaster(original.file.mime)
        ? await rendition(original, 1600)
        : { bytes: original.bytes, ...original.file };
      await scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await assertModuleEnabled(tx, scope, "inventory");
        const current = await resolveReleasedMedia(tx, scope, releaseId);
        if (current.id !== version.id) throw new DomainError("NOT_FOUND", 404);
      });
      return sendBytes(reply.header("Vary", "Authorization"), data);
    },
  );
}
