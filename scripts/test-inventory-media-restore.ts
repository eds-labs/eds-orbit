/** Synthetic database-backend restore. Only the current worktree test database is a source. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { authDb, scoped, closeDatabase } from "../packages/db/src/index.ts";
import type { Scope } from "../packages/schemas/src/index.ts";
import { registerModules } from "../apps/api/src/modules/registry.ts";
import { decryptFile } from "../apps/api/src/platform/files/crypto.ts";
import { storeFileWithReference } from "../apps/api/src/platform/files/files.ts";
import {
  addStoredMediaVersion,
  attachStoredMedia,
} from "../apps/api/src/modules/inventory/media.ts";
import { isLocalTestDatabase, loadWorktreeTestEnv } from "./test-database.ts";

const sourceDatabase = loadWorktreeTestEnv();
assert(
  sourceDatabase && sourceDatabase.startsWith("orbit_test_"),
  "A separate worktree database is required",
);
const migrator = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
const appUrl = new URL(process.env.TEST_DATABASE_URL!);
const authUrl = new URL(process.env.TEST_AUTH_DATABASE_URL!);
assert(
  [migrator, appUrl, authUrl].every(
    (url) => isLocalTestDatabase(url) && url.pathname === "/" + sourceDatabase,
  ),
);
const container = execFileSync(
  "docker",
  [
    "ps",
    "-q",
    "--filter",
    "label=com.docker.compose.project=eds-orbit-local",
    "--filter",
    "label=com.docker.compose.service=postgres",
  ],
  { encoding: "utf8" },
).trim();
assert(
  /^[a-f0-9]{12}$/u.test(container),
  "Expected one local Orbit PostgreSQL service",
);
const key = randomBytes(32).toString("hex");
Object.assign(process.env, {
  DATABASE_URL: appUrl.toString(),
  AUTH_DATABASE_URL: authUrl.toString(),
  MIGRATION_DATABASE_URL: migrator.toString(),
  ORBIT_FILES: "true",
  FILES_BACKEND: "database",
  FILES_ENCRYPTION_KEY: key,
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
});
registerModules();

const target = "orbit_restore_media_" + randomUUID().replaceAll("-", "");
const admin = new Client({ connectionString: migrator.toString() });
const bytes = [
  Buffer.from("Synthetic installation manual v1"),
  Buffer.from("Synthetic installation manual v2 — Maße"),
];
let userId: string | undefined;
let workspaceId: string | undefined;
let targetCreated = false;
let restored: Client | undefined;

try {
  const user = await authDb.user.create({
    data: {
      id: randomUUID(),
      name: "Synthetic file backup",
      email: `${randomUUID()}@example.invalid`,
    },
  });
  userId = user.id;
  const workspace = await authDb.workspace.create({
    data: {
      name: "Synthetic media restore",
      members: { create: { userId, role: "owner" } },
    },
  });
  workspaceId = workspace.id;
  const project = await authDb.project.create({
    data: {
      workspaceId,
      name: "Synthetic media restore",
      paused: true,
      mode: "observe",
    },
  });
  const scope: Scope = {
    workspaceId,
    projectId: project.id,
    userId,
    role: "owner",
  };
  const article = await scoped(workspaceId, project.id, (tx) =>
    tx.inventoryArticle.create({
      data: {
        id: randomUUID(),
        workspaceId: workspace.id,
        projectId: project.id,
        sku: "MEDIA-RESTORE",
        name: "Restore fixture",
        unit: "piece",
      },
    }),
  );
  const owner = { kind: "articles", id: article.id } as const;
  const input = {
    moduleId: "inventory",
    name: "Manual.txt",
    mime: "text/plain",
  };
  const first = await storeFileWithReference(
    scope,
    { ...input, bytes: bytes[0]! },
    (tx, file) =>
      attachStoredMedia(tx, scope, owner, file.id, {
        kind: "document",
        role: "installation",
        title: "Installation",
        language: "en",
      }),
  );
  const second = await storeFileWithReference(
    scope,
    { ...input, bytes: bytes[1]! },
    (tx, file) =>
      addStoredMediaVersion(tx, scope, owner, first.id, file.id, {
        version: first.version,
        language: "en",
      }),
  );
  await admin.connect();
  const archive = execFileSync(
    "docker",
    [
      "exec",
      container,
      "pg_dump",
      "-U",
      "orbit_migrator",
      "-Fc",
      sourceDatabase,
    ],
    {
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  await admin.query(
    `CREATE DATABASE "${target}" WITH TEMPLATE template0 OWNER orbit_migrator`,
  );
  targetCreated = true;
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "pg_restore",
      "--exit-on-error",
      "--no-owner",
      "-U",
      "orbit_migrator",
      "-d",
      target,
    ],
    { input: archive, stdio: ["pipe", "ignore", "ignore"] },
  );
  migrator.pathname = "/" + target;
  restored = new Client({ connectionString: migrator.toString() });
  await restored.connect();
  const rows = await restored.query<{
    fileId: string;
    versionId: string;
    number: number;
    predecessorId: string | null;
    currentVersionId: string;
    sha256: string;
    data: Buffer;
  }>(
    `
    SELECT f.id AS "fileId", v.id AS "versionId", v.number, v."predecessorId",
           a."currentVersionId", f.sha256, b.data
    FROM "InventoryMediaAssignment" link
    JOIN "InventoryMediaAsset" a ON (a."workspaceId", a."projectId", a.id) = (link."workspaceId", link."projectId", link."assetId")
    JOIN "InventoryMediaVersion" v ON (v."workspaceId", v."projectId", v."assetId") = (a."workspaceId", a."projectId", a.id)
    JOIN "File" f ON (f."workspaceId", f."projectId", f.id) = (v."workspaceId", v."projectId", v."fileId")
    JOIN "FileBlob" b ON (b."workspaceId", b."projectId", b.key) = (f."workspaceId", f."projectId", f.key)
    WHERE link."workspaceId"=$1 AND link."projectId"=$2 AND link.id=$3
    ORDER BY v.number
  `,
    [workspaceId, project.id, first.id],
  );
  assert.equal(rows.rowCount, 2);
  assert.deepEqual(
    rows.rows.map((row) => row.versionId),
    [first.currentVersion.id, second.currentVersion.id],
  );
  assert.deepEqual(
    rows.rows.map((row) => row.predecessorId),
    [null, first.currentVersion.id],
  );
  for (const [index, row] of rows.rows.entries()) {
    assert.equal(row.currentVersionId, second.currentVersion.id);
    assert.notDeepEqual(row.data, bytes[index]);
    const opened = Buffer.from(decryptFile(row.data, row.fileId, key));
    assert.deepEqual(opened, bytes[index]);
    assert.equal(createHash("sha256").update(opened).digest("hex"), row.sha256);
    assert.throws(
      () => decryptFile(row.data, row.fileId, randomBytes(32).toString("hex")),
      /FILE_INTEGRITY/u,
    );
  }
  console.log(
    "Restored both original file versions, verified current/predecessor pointers, decrypted exact bytes, and checked SHA-256 and wrong-key refusal.",
  );
} finally {
  await restored?.end();
  if (targetCreated) await admin.query(`DROP DATABASE "${target}"`);
  await admin.end();
  if (workspaceId)
    await authDb.workspace.deleteMany({ where: { id: workspaceId } });
  if (userId) await authDb.user.deleteMany({ where: { id: userId } });
  await closeDatabase();
}
