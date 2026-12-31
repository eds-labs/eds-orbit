import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "pg";
import { isLocalTestDatabase } from "./test-database.ts";

const base = process.argv[2] ?? "";
assert.match(base, /^[a-f0-9]{40}$/);
execFileSync("git", ["merge-base", "--is-ancestor", base, "HEAD"]);
const names = [
  "TEST_MIGRATION_DATABASE_URL",
  "TEST_DATABASE_URL",
  "TEST_AUTH_DATABASE_URL",
] as const;
const urls = names.map((name) => new URL(process.env[name] ?? ""));
assert(
  urls.every(isLocalTestDatabase),
  "Expected an isolated local test database",
);
assert.deepEqual(
  urls.map((url) => url.username),
  ["orbit_migrator", "orbit_app", "orbit_auth"],
);
const [migrator, app, auth] = urls as [URL, URL, URL];
assert(
  urls.every(
    (url) =>
      url.origin === migrator.origin &&
      url.host === migrator.host &&
      url.pathname === migrator.pathname,
  ),
);
const freshUrl = migrator.toString();
const name = `orbit_test_pack_upgrade_${randomBytes(6).toString("hex")}`;
for (const url of urls) url.pathname = "/" + name;
const adminUrl = new URL(migrator);
adminUrl.pathname = "/postgres";
const admin = new Client({ connectionString: adminUrl.toString() });
const database = new Client({ connectionString: migrator.toString() });
const fresh = new Client({ connectionString: freshUrl });
const temp = mkdtempSync(resolve(".runtime/pack-upgrade-"));
const migrations = "packages/db/prisma/migrations";
const schema = "packages/db/prisma/schema.prisma";
const targetEnv = {
  ...process.env,
  MIGRATION_DATABASE_URL: migrator.toString(),
  DATABASE_URL: app.toString(),
  AUTH_DATABASE_URL: auth.toString(),
};

function run(args: string[], label: string) {
  const result = spawnSync(process.execPath, args, {
    env: targetEnv,
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.status !== 0) throw new Error(`${label} failed`);
}

const ledger = async (client: Client) => {
  const records = (
    await client.query(
      'SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name',
    )
  ).rows;
  assert(
    records.every((row) => row.finished_at && !row.rolled_back_at),
    "Incomplete migration ledger",
  );
  return records.map(({ migration_name, checksum }) => ({
    migration_name,
    checksum,
  }));
};
const packSchema = async (client: Client) =>
  (
    await client.query(`
  SELECT table_name, column_name, data_type, is_nullable, column_default
  FROM information_schema.columns WHERE table_schema = 'public'
    AND (table_name LIKE 'Pack%' OR table_name = 'twoFactor')
  ORDER BY table_name, ordinal_position
`)
  ).rows;

let created = false;
try {
  const baseline = execFileSync(
    "git",
    ["ls-tree", "-r", "--name-only", base, migrations, schema],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  for (const path of baseline) {
    const relative = path.slice("packages/db/prisma/".length);
    const out = join(temp, relative);
    mkdirSync(join(out, ".."), { recursive: true });
    writeFileSync(out, execFileSync("git", ["show", `${base}:${path}`]));
  }
  writeFileSync(
    join(temp, "prisma.config.ts"),
    `import { defineConfig } from "prisma/config";
export default defineConfig({ schema: "schema.prisma", migrations: { path: "migrations" },
  datasource: { url: process.env.MIGRATION_DATABASE_URL! } });\n`,
  );
  await admin.connect();
  await admin.query(
    `CREATE DATABASE "${name}" OWNER orbit_migrator TEMPLATE template0`,
  );
  created = true;
  await database.connect();
  await database.query("CREATE EXTENSION IF NOT EXISTS vector");
  run(
    [
      "node_modules/prisma/build/index.js",
      "migrate",
      "deploy",
      "--config",
      join(temp, "prisma.config.ts"),
    ],
    "Main baseline deployment",
  );
  const baselineLedger = await ledger(database);
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const warehouseId = randomUUID();
  await database.query('INSERT INTO "Workspace" (id, name) VALUES ($1, $2)', [
    workspaceId,
    "Pack upgrade fixture",
  ]);
  await database.query(
    'INSERT INTO "Project" (id, "workspaceId", name) VALUES ($1, $2, $3)',
    [projectId, workspaceId, "ERP project"],
  );
  await database.query(
    'INSERT INTO "InventoryWarehouse" (id, "workspaceId", "projectId", code, name) VALUES ($1, $2, $3, $4, $5)',
    [warehouseId, workspaceId, projectId, "UPGRADE", "Retained warehouse"],
  );

  const senderId = randomUUID();
  await database.query(
    'INSERT INTO "LogisticsSenderProfile" (id, "workspaceId", "projectId", code, name, address) VALUES ($1, $2, $3, $4, $5, $6)',
    [senderId, workspaceId, projectId, "UPGRADE", "Retained sender", {}],
  );
  const methodId = randomUUID();
  await database.query(
    'INSERT INTO "LogisticsShippingMethod" (id, "workspaceId", "projectId", code, name, type, "senderProfileId") VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [methodId, workspaceId, projectId, "UPGRADE", "Retained method", "pickup", senderId],
  );

  const deploy = () =>
    run(
      ["--import", "tsx", "scripts/db-deploy.ts"],
      "Packtisch candidate migrations",
    );
  deploy();
  const upgraded = await ledger(database);
  const baselineNames = new Set(baselineLedger.map(({ migration_name }) => migration_name));
  assert.deepEqual(
    upgraded.filter(({ migration_name }) => baselineNames.has(migration_name)),
    baselineLedger,
  );
  assert.deepEqual(
    upgraded.map(({ migration_name }) => migration_name)
      .filter((name) => name.includes("_packtisch_")),
    [
      "202612280001_packtisch_pilot_mfa",
      "202612280002_packtisch_stations",
      "202612280003_packtisch_queue_priority",
      "202612290006_packtisch_project_lifecycle",
      "202612300002_packtisch_piece_shipment",
      "202612310001_packtisch_reopen_order",
    ],
  );
  deploy();
  assert.deepEqual(await ledger(database), upgraded);
  await fresh.connect();
  assert.deepEqual(await ledger(fresh), upgraded);
  assert.deepEqual(await packSchema(database), await packSchema(fresh));
  const method = await database.query(
    'SELECT version, "weightRequired" FROM "LogisticsShippingMethod" WHERE id = $1',
    [methodId],
  );
  assert.deepEqual(method.rows, [{ version: 1, weightRequired: true }]);
  const indexes = (client: Client) => client.query(
    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'PackSession' ORDER BY indexname",
  );
  const upgradedIndexes = (await indexes(database)).rows;
  assert.deepEqual((await indexes(fresh)).rows, upgradedIndexes);
  assert.match(upgradedIndexes.find(({ indexname }) => indexname === "PackSession_retained_task_key")?.indexdef ?? "",
    /UNIQUE INDEX.*WHERE.*status <> 'cancelled'/);
  const grants = await database.query(`SELECT
    has_column_privilege('orbit_app', '"LogisticsShippingMethod"', 'weightRequired', 'UPDATE') AS app,
    has_column_privilege('orbit_auth', '"LogisticsShippingMethod"', 'weightRequired', 'UPDATE') AS auth
  `);
  assert.deepEqual(grants.rows, [{ app: true, auth: false }]);
  const retained = await database.query(
    'SELECT code, name FROM "InventoryWarehouse" WHERE id = $1',
    [warehouseId],
  );
  assert.deepEqual(retained.rows, [
    { code: "UPGRADE", name: "Retained warehouse" },
  ]);
  assert.equal(
    (await database.query('SELECT count(*)::int AS count FROM "PackTask"'))
      .rows[0].count,
    0,
  );
  console.log(
    `Packtisch upgrade from ${base}: existing ledger and ERP data retained, fresh and upgraded schema match, repeat deploy is idempotent.`,
  );
} finally {
  await Promise.allSettled([database.end(), fresh.end()]);
  try {
    if (created) await admin.query(`DROP DATABASE "${name}"`);
  } finally {
    await admin.end();
    rmSync(temp, { recursive: true, force: true });
  }
}
