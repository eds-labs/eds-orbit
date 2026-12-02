import type {
  FastifyReply,
  FastifyRequest,
  RouteShorthandOptions,
} from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  fileRow,
  filesConfig,
  maxFileBytes,
  readFile,
  requireFiles,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { assertModuleEnabledFor } from "../../platform/modules/enforcement.ts";
import { audit, DomainError } from "../../shared.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  detachLegacyManufacturerDocument,
  mirrorLegacyLogo,
  mirrorLegacyManufacturerDocument,
} from "./media.ts";

const INVENTORY = "inventory";
const BASE = `/api/projects/:projectId/${INVENTORY}`;
const DOCUMENTS = `${BASE}/manufacturers/:id/documents`;
const DOCUMENT = `${DOCUMENTS}/:documentId`;
const LOGO_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const DOCUMENT_TYPES = new Set([
  "application/pdf",
  "text/plain",
  ...LOGO_TYPES,
]);
const UUID = z.uuid();
const version = z.int().positive().max(2147483647);
const queryVersion = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(version);
const versionQuery = z.strictObject({ version: queryVersion });
const fields = z.strictObject({
  kind: z.enum(["catalog", "technical", "warranty", "other"]),
  label: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\x00-\x1F\x7F]+$/),
  validFrom: z.iso.date().nullable().optional(),
  validUntil: z.iso.date().nullable().optional(),
});
const uploadQuery = fields.extend({ version: queryVersion });
const patchBody = fields.partial().extend({ version });
const logoView = z.strictObject({ logoFileId: UUID.nullable(), version });
const documentView = z.strictObject({
  id: UUID,
  fileId: UUID,
  kind: fields.shape.kind,
  label: z.string(),
  validFrom: z.iso.date().nullable(),
  validUntil: z.iso.date().nullable(),
  version,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  file: z.strictObject({
    name: z.string().nullable(),
    mime: z.string(),
    size: z.int(),
  }),
});
const documentsView = z.strictObject({
  items: z.array(documentView),
  filesAvailable: z.boolean(),
});
const uploadedView = z.strictObject({ item: documentView, version });
const editedView = z.strictObject({ item: documentView });
const detachedView = z.strictObject({ id: UUID, detached: z.literal(true) });

function schema(schema: z.ZodType, io: "input" | "output") {
  const { $schema: _dialect, ...fields } = z.toJSONSchema(schema, {
    io,
    target: "draft-7",
  });
  return fields;
}

function contract(
  response: z.ZodType,
  options: { query?: z.ZodType; body?: z.ZodType; created?: boolean } = {},
): RouteShorthandOptions {
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(options.query && { querystring: schema(options.query, "input") }),
      ...(options.body && { body: schema(options.body, "input") }),
      response: { [options.created ? 201 : 200]: schema(response, "output") },
    },
    // Validate after session, feature and module authorization.
    validatorCompiler: () => (value) => ({ value }),
  };
}

type Owner = { kind: "manufacturers" | "brands"; id: string };
type UploadFields = z.infer<typeof uploadQuery>;
type FileMeta = { name: string | null; mime: string; size: number };
type DocumentRow = {
  id: string;
  fileId: string;
  kind: string;
  label: string;
  validFrom: Date | null;
  validUntil: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

const scopeFilter = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const queryFor = (s: Scope, owner: Owner) => ({
  ...scopeFilter(s),
  id: owner.id,
});
const param = (req: FastifyRequest, name: string) =>
  UUID.parse((req.params as Record<string, unknown>)[name]);
const recordNotFound = () => new DomainError("NOT_FOUND", 404);
const conflict = () => new DomainError("INVENTORY_FILE_VERSION_CONFLICT", 409);
const asDate = (str: string | null | undefined) =>
  str ? new Date(`${str}T00:00:00.000Z`) : null;
const asDateString = (date: Date | null) =>
  date?.toISOString().slice(0, 10) ?? null;

function dateRange(
  validFrom: string | null | undefined,
  validUntil: string | null | undefined,
) {
  if (validFrom && validUntil && validUntil < validFrom)
    throw new DomainError("INVENTORY_DOCUMENT_DATES_INVALID", 400);
}

function view(row: DocumentRow, file: FileMeta) {
  return {
    id: row.id,
    fileId: row.fileId,
    kind: row.kind,
    label: row.label,
    validFrom: asDateString(row.validFrom),
    validUntil: asDateString(row.validUntil),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    file: { name: file.name, mime: file.mime, size: file.size },
  };
}

async function ownerRecord(tx: DbTx, s: Scope, owner: Owner) {
  const query = {
    where: queryFor(s, owner),
    select: { logoFileId: true, version: true },
  } as const;
  const row =
    owner.kind === "manufacturers"
      ? await tx.inventoryManufacturer.findFirst(query)
      : await tx.inventoryBrand.findFirst(query);
  if (!row) throw recordNotFound();
  return row;
}

async function changeOwner(
  tx: DbTx,
  s: Scope,
  owner: Owner,
  version: number,
  logoFileId?: string | null,
) {
  const prior = await ownerRecord(tx, s, owner);
  if (prior.version !== version) throw conflict();
  const query = {
    where: { ...queryFor(s, owner), version },
    data: {
      version: { increment: 1 },
      ...(logoFileId !== undefined && { logoFileId }),
    },
  };
  const result =
    owner.kind === "manufacturers"
      ? await tx.inventoryManufacturer.updateMany(query)
      : await tx.inventoryBrand.updateMany(query);
  if (result.count !== 1) throw conflict();
  return ownerRecord(tx, s, owner);
}

async function documentRecord(
  tx: DbTx,
  s: Scope,
  owner: Owner,
  documentId: string,
) {
  const row = await tx.inventoryManufacturerDocument.findFirst({
    where: { ...scopeFilter(s), manufacturerId: owner.id, id: documentId },
  });
  if (!row) throw recordNotFound();
  return row;
}

async function ownFile(tx: DbTx, s: Scope, fileId: string, types: Set<string>) {
  const file = await fileRow(tx, s, fileId);
  if (file.moduleId !== INVENTORY || !types.has(file.mime))
    throw recordNotFound();
  return file;
}

function fileHeaders(req: FastifyRequest, types: Set<string>) {
  const contentType = (req.headers["content-type"] ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/octet-stream")
    throw new DomainError("FILE_BODY_REQUIRED", 415);
  const mime = String(req.headers["x-file-type"] ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (!types.has(mime)) throw new DomainError("FILE_TYPE_NOT_ALLOWED", 415);
  const raw = req.headers["x-file-name"];
  let name: string | undefined;
  if (typeof raw === "string") {
    try {
      name = decodeURIComponent(raw);
    } catch {
      /* use the unnamed file view */
    }
  }
  return { name, mime };
}

async function sendContent(
  reply: FastifyReply,
  scope: Scope,
  mode: "inline" | "attachment",
  resolveFile: () => Promise<string>,
) {
  const fileId = await resolveFile();
  const { file, bytes } = await readFile(scope, fileId);
  const types = mode === "inline" ? LOGO_TYPES : DOCUMENT_TYPES;
  // Decryption uses its own scoped transaction. Before returning bytes,
  // recheck access and the current link in case it was detached meanwhile.
  if (
    file.moduleId !== INVENTORY ||
    !types.has(file.mime) ||
    (await resolveFile()) !== fileId
  )
    throw recordNotFound();
  return reply
    .header("Content-Type", file.mime)
    .header("Content-Length", String(bytes.byteLength))
    .header(
      "Content-Disposition",
      contentDisposition(mode, file.name ?? "file"),
    )
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "default-src 'none'; sandbox")
    .header("Cache-Control", "private, no-store")
    .send(Buffer.from(bytes));
}

export const manufacturerFileRoutes: RoutesContribution = ({ app, auth }) => {
  const member = async (req: FastifyRequest, write: boolean) => {
    (req as { orbitModule?: string }).orbitModule = INVENTORY;
    const scope = await scopeFor(auth, req, param(req, "projectId"));
    await assertModuleEnabledFor(scope, INVENTORY);
    authorize(scope, write ? WRITE : READ);
    return scope;
  };
  function withScope<T>(
    s: Scope,
    write: boolean,
    work: (tx: DbTx) => Promise<T>,
  ) {
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireInventoryAccess(tx, s, write);
      return work(tx);
    });
  }
  const ownerFrom = (req: FastifyRequest, kind: Owner["kind"]): Owner => ({
    kind,
    id: param(req, "id"),
  });
  type Upload = {
    scope: Scope;
    owner: Owner;
    headers: ReturnType<typeof fileHeaders>;
    version: number;
    document?: UploadFields;
  };
  const uploads = new WeakMap<FastifyRequest, Upload>();

  app.register(async (child) => {
    const bodyLimit = maxFileBytes();
    child.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit },
      (_req, body, done) => done(null, body),
    );
    function registerUpload(
      kind: Owner["kind"],
      path: string,
      document: boolean,
    ) {
      const shape = contract(document ? uploadedView : logoView, {
        query: document ? uploadQuery : versionQuery,
        created: true,
      });
      child.post(
        path,
        {
          ...shape,
          bodyLimit,
          config: {
            ...shape.config,
            rateLimit: { max: 60, timeWindow: "1 minute" },
          },
          onRequest: async (req) => {
            const s = await member(req, true);
            requireFiles();
            const owner = ownerFrom(req, kind);
            const input = document ? uploadQuery.parse(req.query) : undefined;
            const expected =
              input?.version ?? versionQuery.parse(req.query).version;
            const headers = fileHeaders(
              req,
              document ? DOCUMENT_TYPES : LOGO_TYPES,
            );
            if (input) dateRange(input.validFrom, input.validUntil);
            await withScope(s, true, async (tx) => {
              if ((await ownerRecord(tx, s, owner)).version !== expected)
                throw conflict();
            });
            uploads.set(req, {
              scope: s,
              owner,
              headers,
              version: expected,
              document: input,
            });
          },
        },
        async (req, reply) => {
          const upload = uploads.get(req);
          if (!upload || !Buffer.isBuffer(req.body))
            throw new DomainError("FILE_BODY_REQUIRED", 415);
          const {
            scope: s,
            owner,
            headers,
            version: expected,
            document: input,
          } = upload;
          const result = await storeFileWithReference(
            s,
            {
              ...headers,
              moduleId: INVENTORY,
              bytes: req.body,
            },
            async (tx, stored) => {
              await requireInventoryAccess(tx, s, true);
              const file = await ownFile(
                tx,
                s,
                stored.id,
                input ? DOCUMENT_TYPES : LOGO_TYPES,
              );
              const record = await changeOwner(
                tx,
                s,
                owner,
                expected,
                input ? undefined : file.id,
              );
              if (!input) {
                await mirrorLegacyLogo(tx, s, owner, file.id);
                await audit(tx, s, "inventory.logo.attached", owner.id, {
                  kind: owner.kind,
                  fileId: file.id,
                });
                return record;
              }
              const row = await tx.inventoryManufacturerDocument.create({
                data: {
                  ...ids(s),
                  manufacturerId: owner.id,
                  fileId: file.id,
                  kind: input.kind,
                  label: input.label,
                  validFrom: asDate(input.validFrom),
                  validUntil: asDate(input.validUntil),
                },
              });
              await mirrorLegacyManufacturerDocument(tx, s, owner, row);
              await audit(
                tx,
                s,
                "inventory.manufacturer_document.attached",
                row.id,
                { kind: input.kind, manufacturerId: owner.id, fileId: file.id },
              );
              return { item: view(row, file), version: record.version };
            },
          );
          return reply.code(201).send(result);
        },
      );
    }
    registerUpload("manufacturers", `${BASE}/manufacturers/:id/logo`, false);
    registerUpload("brands", `${BASE}/brands/:id/logo`, false);
    registerUpload("manufacturers", DOCUMENTS, true);
  });

  for (const kind of ["manufacturers", "brands"] as const) {
    const path = `${BASE}/${kind}/:id/logo`;
    app.get(path, async (req, reply) => {
      const s = await member(req, false);
      requireFiles();
      const owner = ownerFrom(req, kind);
      return sendContent(reply, s, "inline", () =>
        withScope(s, false, async (tx) => {
          const row = await ownerRecord(tx, s, owner);
          if (!row.logoFileId) throw recordNotFound();
          await ownFile(tx, s, row.logoFileId, LOGO_TYPES);
          return row.logoFileId;
        }),
      );
    });
    app.delete(
      path,
      contract(logoView, { query: versionQuery }),
      async (req) => {
        const s = await member(req, true);
        requireFiles();
        const owner = ownerFrom(req, kind);
        const expected = versionQuery.parse(req.query).version;
        return withScope(s, true, async (tx) => {
          const result = await changeOwner(tx, s, owner, expected, null);
          await mirrorLegacyLogo(tx, s, owner, null);
          await audit(tx, s, "inventory.logo.detached", owner.id, { kind });
          return result;
        });
      },
    );
  }

  app.get(DOCUMENTS, contract(documentsView), async (req) => {
    const s = await member(req, false);
    const owner = ownerFrom(req, "manufacturers");
    return withScope(s, false, async (tx) => {
      await ownerRecord(tx, s, owner);
      if (!filesConfig()) return { items: [], filesAvailable: false };
      const rows = await tx.inventoryManufacturerDocument.findMany({
        where: { ...scopeFilter(s), manufacturerId: owner.id },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      const files = await tx.file.findMany({
        where: {
          ...scopeFilter(s),
          moduleId: INVENTORY,
          deletedAt: null,
          id: { in: rows.map((row) => row.fileId) },
          mime: { in: [...DOCUMENT_TYPES] },
        },
        select: { id: true, name: true, mime: true, size: true },
      });
      const byId = new Map(files.map((file) => [file.id, file]));
      return {
        filesAvailable: true,
        items: rows.flatMap((row) => {
          const file = byId.get(row.fileId);
          return file ? [view(row, file)] : [];
        }),
      };
    });
  });

  app.get(`${DOCUMENT}/content`, async (req, reply) => {
    const s = await member(req, false);
    requireFiles();
    const owner = ownerFrom(req, "manufacturers");
    const documentId = param(req, "documentId");
    return sendContent(reply, s, "attachment", () =>
      withScope(s, false, async (tx) => {
        const row = await documentRecord(tx, s, owner, documentId);
        await ownFile(tx, s, row.fileId, DOCUMENT_TYPES);
        return row.fileId;
      }),
    );
  });

  app.patch(
    DOCUMENT,
    contract(editedView, { body: patchBody }),
    async (req) => {
      const s = await member(req, true);
      requireFiles();
      const owner = ownerFrom(req, "manufacturers");
      const { version: expected, ...patch } = patchBody.parse(req.body);
      return withScope(s, true, async (tx) => {
        const row = await documentRecord(
          tx,
          s,
          owner,
          param(req, "documentId"),
        );
        if (row.version !== expected) throw conflict();
        const file = await ownFile(tx, s, row.fileId, DOCUMENT_TYPES);
        dateRange(
          patch.validFrom === undefined
            ? asDateString(row.validFrom)
            : patch.validFrom,
          patch.validUntil === undefined
            ? asDateString(row.validUntil)
            : patch.validUntil,
        );
        const changed = await tx.inventoryManufacturerDocument.updateMany({
          where: {
            ...scopeFilter(s),
            manufacturerId: owner.id,
            id: row.id,
            version: expected,
          },
          data: {
            kind: patch.kind,
            label: patch.label,
            ...(patch.validFrom !== undefined && {
              validFrom: asDate(patch.validFrom),
            }),
            ...(patch.validUntil !== undefined && {
              validUntil: asDate(patch.validUntil),
            }),
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) throw conflict();
        await audit(tx, s, "inventory.manufacturer_document.updated", row.id, {
          manufacturerId: owner.id,
        });
        const current = await documentRecord(tx, s, owner, row.id);
        await mirrorLegacyManufacturerDocument(tx, s, owner, current);
        return { item: view(current, file) };
      });
    },
  );

  app.delete(
    DOCUMENT,
    contract(detachedView, { query: versionQuery }),
    async (req) => {
      const s = await member(req, true);
      requireFiles();
      const owner = ownerFrom(req, "manufacturers");
      const expected = versionQuery.parse(req.query).version;
      return withScope(s, true, async (tx) => {
        const row = await documentRecord(
          tx,
          s,
          owner,
          param(req, "documentId"),
        );
        if (row.version !== expected) throw conflict();
        const detached = await tx.inventoryManufacturerDocument.deleteMany({
          where: {
            ...scopeFilter(s),
            manufacturerId: owner.id,
            id: row.id,
            version: expected,
          },
        });
        if (detached.count !== 1) throw conflict();
        await detachLegacyManufacturerDocument(tx, s, owner, row.id);
        await audit(tx, s, "inventory.manufacturer_document.detached", row.id, {
          manufacturerId: owner.id,
        });
        return { id: row.id, detached: true };
      });
    },
  );
};
