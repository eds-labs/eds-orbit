import { createHash, randomUUID } from "node:crypto";
import { Prisma, scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, constantEqual, DomainError } from "../shared.ts";
import { registeredRegistry } from "../modules/contributions.ts";
import type { PeriodicTask } from "../jobs/types.ts";
import { decryptFile, encryptFile, FILE_ENCRYPTION } from "./crypto.ts";
import { s3Store, type ObjectStore } from "./s3.ts";
import { databaseStore } from "./db-store.ts";

/**
 * Platform files (WP4.6). Binary content is encrypted (crypto.ts) before it
 * goes to PostgreSQL or an S3-compatible bucket. The `File` table holds the
 * metadata in the project scope. Modules store and read files through this
 * service; members reach them only through the authorized routes.
 *
 * Off unless ORBIT_FILES is "true" and storage is configured. Deleting
 * marks the row first (no reader sees the file again), then removes the
 * object and the row; the hourly cleanup retries what failed. A file with
 * `retainUntil` in the future cannot be deleted (409 FILE_RETAINED); the
 * cleanup only purges rows that were marked deleted, which a retained file
 * never is.
 */

export const FILES_MAX_LIMIT = 50 * 1024 * 1024;

/** Allowed types; the binary ones must also start with their signature. */
const TYPES: Record<string, ((bytes: Uint8Array) => boolean) | null> = {
  "image/png": (b) =>
    starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": (b) => starts(b, [0xff, 0xd8, 0xff]),
  "image/gif": (b) => starts(b, [0x47, 0x49, 0x46, 0x38]),
  "image/webp": (b) =>
    starts(b, [0x52, 0x49, 0x46, 0x46]) &&
    starts(b.subarray(8), [0x57, 0x45, 0x42, 0x50]),
  "application/pdf": (b) => starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d]),
  "text/plain": null,
  "text/csv": null,
  "message/rfc822": null,
};
/**
 * Types modules may store and members download, but that Support's inbound
 * e-mail attachments do not accept: `allowedFileTypes()` leaves them out.
 */
const STORAGE_ONLY_TYPES: Record<string, (bytes: Uint8Array) => boolean> = {
  "video/mp4": (b) => starts(b.subarray(4), [0x66, 0x74, 0x79, 0x70]),
  "application/xml": (b) =>
    starts(
      b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b,
      [0x3c, 0x3f, 0x78, 0x6d, 0x6c],
    ),
  // Generated bundles (e.g. finance receipt exports): local file header.
  "application/zip": (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]),
};
const starts = (bytes: Uint8Array, signature: number[]) =>
  signature.every((value, i) => bytes[i] === value);

/** The extensions a name of each type may end in; the first is appended otherwise. */
const EXTENSIONS: Record<string, string[]> = {
  "video/mp4": [".mp4"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
  "text/plain": [".txt"],
  "text/csv": [".csv"],
  "application/xml": [".xml"],
  "application/zip": [".zip"],
  "message/rfc822": [".eml"],
};

export const allowedFileTypes = () => Object.keys(TYPES);

/** The largest single file the platform stores. */
export const maxFileBytes = () => loadConfig().FILES_MAX_BYTES;

const TYPE_CHECKS = { ...TYPES, ...STORAGE_ONLY_TYPES };

type FilesConfig = {
  maxBytes: number;
  /** What one project may store in all, files marked deleted included. */
  quotaBytes: number;
  keyHex: string;
  store: (scope: Scope, readTx?: DbTx) => ObjectStore;
  socialVideoStore: (() => ObjectStore) | null;
};

let override: ObjectStore | null = null;
let videoOverride: ObjectStore | null = null;
/** Tests can replace either store; null restores the configured one. */
export function setObjectStoreForTests(
  store: ObjectStore | null,
  target: "default" | "social-video" = "default",
) {
  if (target === "social-video") videoOverride = store;
  else override = store;
}

/** The shared bucket for S3-backed files and Social video objects. */
export function externalFileBucket() {
  const c = loadConfig();
  return c.FILES_S3_ENDPOINT &&
    c.FILES_S3_BUCKET &&
    c.FILES_S3_ACCESS_KEY_ID &&
    c.FILES_S3_SECRET_ACCESS_KEY
      ? {
          endpoint: c.FILES_S3_ENDPOINT,
          bucket: c.FILES_S3_BUCKET,
          region: c.FILES_S3_REGION,
          accessKeyId: c.FILES_S3_ACCESS_KEY_ID,
          secretAccessKey: c.FILES_S3_SECRET_ACCESS_KEY,
        }
      : null;
}

/**
 * The configuration, or null while files are off or incomplete. The
 * database backend needs only the encryption key; S3 also needs its bucket.
 */
export function filesConfig(): FilesConfig | null {
  const c = loadConfig();
  if (c.ORBIT_FILES !== "true" || !c.FILES_ENCRYPTION_KEY) return null;
  const bucket = externalFileBucket();
  const defaultBucket = c.FILES_BACKEND === "s3" ? bucket : null;
  if (c.FILES_BACKEND === "s3" && !defaultBucket) return null;
  return {
    maxBytes: c.FILES_MAX_BYTES,
    quotaBytes: c.FILES_PROJECT_QUOTA_BYTES,
    keyHex: c.FILES_ENCRYPTION_KEY,
    store: (scope, readTx) =>
      override ?? (defaultBucket ? s3Store(defaultBucket) : databaseStore(scope, readTx)),
    socialVideoStore: bucket
      ? () => videoOverride ?? (defaultBucket ? override : null) ?? s3Store(bucket)
      : null,
  };
}

/** The configuration, or 404 FILES_NOT_CONFIGURED. */
export function requireFiles(): FilesConfig {
  const config = filesConfig();
  if (!config) throw new DomainError("FILES_NOT_CONFIGURED", 404);
  return config;
}

type FileRow = {
  id: string;
  moduleId: string;
  key: string;
  name: string | null;
  mime: string;
  size: number;
  sha256: string;
  createdBy: string;
  createdAt: Date;
  retainUntil: Date | null;
};

function contentStore(
  config: FilesConfig,
  scope: Scope,
  file: Pick<FileRow, "moduleId" | "mime">,
  readTx?: DbTx,
) {
  // Social MP4s have always required S3. The immutable metadata also routes
  // reads and retries after deletion, including for videos saved before this change.
  if (file.moduleId === "social" && file.mime === "video/mp4") {
    if (!config.socialVideoStore)
      throw new DomainError("SOCIAL_VIDEO_STORAGE_REQUIRED", 409);
    return config.socialVideoStore();
  }
  return config.store(scope, readTx);
}

/** What a client may see of a file: never its object key. */
export const fileView = (row: FileRow) => ({
  id: row.id,
  moduleId: row.moduleId,
  name: row.name,
  mime: row.mime,
  size: row.size,
  sha256: row.sha256,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  retainUntil: row.retainUntil,
});

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/**
 * A display name without paths, control or bidi characters, at most 200
 * characters, ending in an extension of its type: a download is saved under
 * this name, so plain text never arrives as "run.bat".
 */
export function cleanFileName(raw: unknown, mime: string): string | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base
    .replace(
      /[\u0000-\u001f\u007f-\u009f"\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
      "",
    )
    .trim();
  if (!clean) return null;
  const extensions = EXTENSIONS[mime] ?? [];
  const lower = clean.toLowerCase();
  if (extensions.some((extension) => lower.endsWith(extension)))
    return clean.slice(-200);
  return `${clean.slice(0, 200 - extensions[0]!.length)}${extensions[0]}`;
}

/** Bytes the project holds, counting files marked deleted until purged. */
async function projectBytes(tx: DbTx, scope: Scope) {
  const sum = await tx.file.aggregate({
    _sum: { size: true },
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId },
  });
  return sum._sum.size ?? 0;
}

type StoreFileInput = {
  moduleId: string;
  bytes: Uint8Array;
  mime: string;
  name?: unknown;
  /** The file cannot be deleted before this time (e.g. legal retention). */
  retainUntil?: Date;
};

export function fileBytesMatchType(mime: string, bytes: Uint8Array) {
  if (!Object.hasOwn(TYPE_CHECKS, mime)) return false;
  const check = TYPE_CHECKS[mime];
  return check !== undefined && (!check || check(bytes));
}

/** Checks type, size and project quota before storing one encrypted file. */
export async function storeFile(scope: Scope, input: StoreFileInput) {
  return storeFileWithReference(scope, input, async (_tx, file) => file);
}

/**
 * Commits file metadata and a module's reference together. The database
 * backend also commits the encrypted blob in the same transaction. An
 * object in S3 is written before the reference and compensated on failure.
 */
export async function storeFileWithReference<T>(
  scope: Scope,
  input: StoreFileInput,
  attach: (tx: DbTx, file: ReturnType<typeof fileView>) => Promise<T>,
): Promise<T> {
  const config = requireFiles();
  if (
    input.moduleId !== "platform" &&
    !registeredRegistry().order.includes(input.moduleId)
  )
    throw new DomainError("MODULE_UNKNOWN", 409);
  const size = input.bytes.byteLength;
  if (!size) throw new DomainError("FILE_EMPTY", 400);
  if (size > config.maxBytes) throw new DomainError("FILE_TOO_LARGE", 413);
  const mime = input.mime.split(";")[0]!.trim().toLowerCase();
  if (
    (mime === "video/mp4" &&
      !["social", "inventory"].includes(input.moduleId)) ||
    !fileBytesMatchType(mime, input.bytes)
  ) {
    throw new DomainError("FILE_TYPE_NOT_ALLOWED", 415);
  }
  const id = randomUUID();
  const key = `projects/${scope.projectId}/${input.moduleId}/${id}`;
  const data = {
    id,
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    moduleId: input.moduleId,
    key,
    name: cleanFileName(input.name, mime),
    mime,
    size,
    sha256: sha256(input.bytes),
    encryption: FILE_ENCRYPTION,
    createdBy: scope.userId,
    retainUntil: input.retainUntil ?? null,
  };
  const transaction = <Result>(work: (tx: DbTx) => Promise<Result>) =>
    scoped(scope.workspaceId, scope.projectId, work);
  const checkQuota = async (tx: DbTx) => {
    if ((await projectBytes(tx, scope)) + size > config.quotaBytes)
      throw new DomainError("FILES_QUOTA_EXCEEDED", 413);
  };
  const writeRow = async (tx: DbTx) => {
    const row = await tx.file.create({ data });
    await audit(tx, scope, "file.stored", id, {
      moduleId: input.moduleId,
      mime,
      size,
    });
    return attach(tx, fileView(row));
  };
  const sealed = () => encryptFile(input.bytes, id, config.keyHex);
  if (
    loadConfig().FILES_BACKEND === "database" &&
    !(input.moduleId === "social" && mime === "video/mp4") &&
    !override
  ) {
    return transaction(async (tx) => {
      await checkQuota(tx);
      await tx.fileBlob.create({
        data: {
          key,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          data: Buffer.from(sealed()),
        },
      });
      return writeRow(tx);
    });
  }

  // The pending row is unreadable, counts toward quota and survives a
  // process crash during an object write. Cleanup waits for the grace
  // period so a request with an ambiguous result can finish at the store.
  const pendingAt = new Date();
  const graceUntil = new Date(+pendingAt + 15 * 60 * 1000);
  await transaction(async (tx) => {
    await checkQuota(tx);
    await tx.file.create({
      data: { ...data, deletedAt: pendingAt, retainUntil: graceUntil },
    });
  });
  const store = contentStore(config, scope, data);
  let acknowledged = false;
  try {
    await store.put(key, sealed());
    acknowledged = true;
    return await transaction(async (tx) => {
      const row = await tx.file.update({
        where: { id, deletedAt: pendingAt, retainUntil: { gt: new Date() } },
        data: { deletedAt: null, retainUntil: data.retainUntil },
      });
      await audit(tx, scope, "file.stored", id, {
        moduleId: input.moduleId,
        mime,
        size,
      });
      return attach(tx, fileView(row));
    });
  } catch (error) {
    if (acknowledged) {
      // If the attach rolled back, remove this new unreferenced object
      // now. Leave the pending row for the existing sweeper on failure.
      const pendingFile = { id, deletedAt: pendingAt };
      try {
        const pending = await transaction((tx) =>
          tx.file.findFirst({ where: pendingFile, select: { id: true } }),
        );
        if (pending) {
          await store.delete(key);
          await transaction((tx) => tx.file.deleteMany({ where: pendingFile }));
        }
      } catch {
        // Cleanup can retry independently of this request.
      }
    }
    throw error;
  }
}

/** The project's live file, or 404. */
export async function fileRow(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.file.findFirst({
    where: {
      id,
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      deletedAt: null,
    },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

async function readVerifiedFile(scope: Scope, row: FileRow, readTx?: DbTx) {
  const config = requireFiles();
  const sealed = await contentStore(config, scope, row, readTx).get(row.key);
  if (!sealed) throw new DomainError("FILE_CONTENT_MISSING", 404);
  let bytes: Uint8Array;
  try {
    bytes = decryptFile(sealed, row.id, config.keyHex);
  } catch {
    bytes = new Uint8Array();
  }
  if (!bytes.byteLength || !constantEqual(sha256(bytes), row.sha256)) {
    throw new DomainError("FILE_INTEGRITY", 500);
  }
  return { file: fileView(row), bytes };
}

/** Reads an authenticated artifact in the caller's existing project transaction. */
export async function readFileForScopedRecord(tx: DbTx, scope: Scope, id: string) {
  return readVerifiedFile(scope, await fileRow(tx, scope, id), tx);
}

/** A file's metadata and content, checked against its tag and hash. */
export async function readFile(scope: Scope, id: string) {
  requireFiles();
  const row = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    fileRow(tx, scope, id),
  );
  try {
    return await readVerifiedFile(scope, row);
  } catch (error) {
    if (error instanceof DomainError && error.code === "FILE_INTEGRITY") {
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        audit(tx, scope, "file.integrity_failed", row.id, {
          moduleId: row.moduleId,
        }),
      );
    }
    throw error;
  }
}

/** Removes the object and the row of one marked file; false when that failed. */
async function purge(scope: Scope, config: FilesConfig, row: FileRow) {
  try {
    await contentStore(config, scope, row).delete(row.key);
  } catch {
    return false;
  }
  await scoped(scope.workspaceId, scope.projectId, (tx) =>
    tx.file.deleteMany({ where: { id: row.id, deletedAt: { not: null } } }),
  );
  return true;
}

async function markFileDeleted(tx: DbTx, id: string) {
  try {
    await tx.file.update({ where: { id }, data: { deletedAt: new Date() } });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    )
      throw new DomainError("FILE_REFERENCED", 409);
    throw error;
  }
}

/**
 * Deletes a file: unreadable at once, object and row right after. A file
 * under retention (`retainUntil` in the future) is refused with 409.
 */
export async function deleteFile(scope: Scope, id: string) {
  const config = requireFiles();
  const row = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const found = await fileRow(tx, scope, id);
    if (found.retainUntil && found.retainUntil > new Date())
      throw new DomainError("FILE_RETAINED", 409);
    await markFileDeleted(tx, id);
    await audit(tx, scope, "file.deleted", id, { moduleId: found.moduleId });
    return found;
  });
  // A failure here is retried by the cleanup; the file is gone either way.
  await purge(scope, config, row);
  return { id, deleted: true };
}

/**
 * Marks files deleted inside the caller's transaction, so a module can
 * decide and make them unreadable atomically; `purgeMarkedFiles` removes
 * them after the commit. Retained files are refused with 409.
 */
export async function markFilesDeleted(tx: DbTx, scope: Scope, ids: string[]) {
  for (const id of ids) {
    const found = await fileRow(tx, scope, id);
    if (found.retainUntil && found.retainUntil > new Date())
      throw new DomainError("FILE_RETAINED", 409);
    await markFileDeleted(tx, id);
    await audit(tx, scope, "file.deleted", id, { moduleId: found.moduleId });
  }
}

/** Removes objects and rows of files marked deleted; the cleanup retries failures. */
export async function purgeMarkedFiles(scope: Scope, ids: string[]) {
  const config = requireFiles();
  const rows = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    tx.file.findMany({
      where: {
        id: { in: ids },
        projectId: scope.projectId,
        deletedAt: { not: null },
        OR: [{ retainUntil: null }, { retainUntil: { lte: new Date() } }],
      },
    }),
  );
  for (const row of rows) await purge(scope, config, row);
}

// One cleanup per project at most this often.
const CLEANUP_MS = 3_600_000;
const lastCleanup = new Map<string, number>();

/** Hourly: objects and rows of files marked deleted whose removal failed. */
export const fileCleanup: PeriodicTask = {
  name: "file-cleanup",
  async run(scope) {
    const config = filesConfig();
    if (!config) return;
    const now = Date.now();
    if (now - (lastCleanup.get(scope.projectId) ?? 0) < CLEANUP_MS) return;
    lastCleanup.set(scope.projectId, now);
    const marked = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      tx.file.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          deletedAt: { not: null },
          OR: [{ retainUntil: null }, { retainUntil: { lte: new Date(now) } }],
        },
        take: 50,
      }),
    );
    for (const row of marked) await purge(scope, config, row);
  },
};

/**
 * Persist a generated PDF and its encrypted bytes in the caller's transaction.
 * Used when the file pointer and a reconciled booking must commit atomically.
 * The pilot deliberately requires the database backend; S3 needs a durable
 * object-finalization protocol before enabling a production carrier there.
 */
export async function storeGeneratedPdf(
  tx: DbTx,
  scope: Scope,
  input: { moduleId: string; bytes: Uint8Array; name: string },
) {
  const config = requireFiles();
  if (loadConfig().FILES_BACKEND !== "database")
    throw new DomainError("ATOMIC_FILE_STORAGE_REQUIRED", 409);
  if (!registeredRegistry().order.includes(input.moduleId))
    throw new DomainError("MODULE_UNKNOWN", 409);
  if (!input.bytes.byteLength || !starts(input.bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    throw new DomainError("FILE_TYPE_NOT_ALLOWED", 415);
  if (input.bytes.byteLength > config.maxBytes)
    throw new DomainError("FILE_TOO_LARGE", 413);
  if ((await projectBytes(tx, scope)) + input.bytes.byteLength > config.quotaBytes)
    throw new DomainError("FILES_QUOTA_EXCEEDED", 413);
  const id = randomUUID(), key = `projects/${scope.projectId}/${input.moduleId}/${id}`;
  await tx.fileBlob.create({ data: {
    key, workspaceId: scope.workspaceId, projectId: scope.projectId,
    data: Buffer.from(encryptFile(input.bytes, id, config.keyHex)),
  } });
  const row = await tx.file.create({ data: {
    id, workspaceId: scope.workspaceId, projectId: scope.projectId,
    moduleId: input.moduleId, key, name: cleanFileName(input.name, "application/pdf"),
    mime: "application/pdf", size: input.bytes.byteLength, sha256: sha256(input.bytes),
    encryption: FILE_ENCRYPTION, createdBy: scope.userId,
  } });
  await audit(tx, scope, "file.stored", id, { moduleId: input.moduleId, mime: row.mime, size: row.size });
  return fileView(row);
}
