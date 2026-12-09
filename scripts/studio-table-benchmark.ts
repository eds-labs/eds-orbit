/**
 * AP04 synthetic PostgreSQL benchmark. Run with Node and --import tsx from a
 * migrated Orbit worktree. The script creates and drops its own local database.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { Client } from "pg";
import { listArticles } from "../apps/api/src/modules/inventory/article-list.ts";
import { articleQuery } from "../apps/api/src/modules/inventory/article-schemas.ts";
import {
  authDb,
  closeDatabase,
  scoped,
  type DbTx,
} from "../packages/db/src/index.ts";
import type { Scope } from "../packages/schemas/src/index.ts";
import { isLocalTestDatabase, loadWorktreeTestEnv, testUrlKeys } from "./test-database.ts";

assert(loadWorktreeTestEnv(), "First prepare the isolated worktree test database");
const urls = testUrlKeys.map((key) => new URL(process.env[key]!));
assert(urls.every((url) =>
  isLocalTestDatabase(url) && url.port === "55432" && url.pathname.startsWith("/orbit_test_")),
  "The benchmark requires the dedicated local Orbit PostgreSQL service",
);
assert.deepEqual(urls.map(({ username }) => username), ["orbit_app", "orbit_auth", "orbit_migrator"]);
const database = "orbit_test_studio04_" + randomBytes(6).toString("hex");
const adminUrl = new URL(urls[2]!);
adminUrl.pathname = "/postgres";
for (const url of urls) url.pathname = "/" + database;

const isolatedEnvironment = {
  DATABASE_URL: urls[0]!.href,
  AUTH_DATABASE_URL: urls[1]!.href,
  MIGRATION_DATABASE_URL: urls[2]!.href,
  ENABLE_EXTERNAL_WRITES: "false",
  EXECUTION_MODE: "test",
};
const admin = new Client({ connectionString: adminUrl.href });
const option = process.argv[2];
assert(process.argv.length <= 3 && (!option || option === "--baseline"), "Expected only an optional --baseline argument");
const resultName = option === "--baseline" ? "large-article-table-baseline" : "large-article-table";
const statementTimeoutMs = 8_000;
type Preset = {
  key: string;
  query: Record<string, string>;
  expected: (rows: number) => number;
};
const presets: Preset[] = [
  { key: "firstPage", query: { sort: "sku", direction: "asc" }, expected: (rows) => rows },
  { key: "filteredSorted", query: { q: "Sensor", sort: "name", direction: "desc" }, expected: (rows) => Math.floor(rows / 4) },
  { key: "pagedQuality", query: { page: "4", pageSize: "25", sort: "name", direction: "asc", includeQuality: "true" }, expected: (rows) => rows },
];

/** Count service-level Prisma operations, excluding scope and lock setup. */
function measureOperations(tx: DbTx, count: () => void): DbTx {
  return new Proxy(tx, {
    get(target, key) {
      const field = Reflect.get(target, key);
      if (typeof field === "function") {
        return (...args: unknown[]) => {
          count();
          return Reflect.apply(field, target, args);
        };
      }
      if (!field || typeof field !== "object") return field;
      return new Proxy(field, {
        get(model, method) {
          const methodValue = Reflect.get(model, method);
          return typeof methodValue !== "function" ? methodValue : (...args: unknown[]) => {
            count();
            return Reflect.apply(methodValue, model, args);
          };
        },
      });
    },
  });
}

async function sample(scope: Scope, preset: Preset, total: number) {
  let operations = 0;
  const start = performance.now();
  const result = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(statementTimeoutMs)}, true)`;
    return listArticles(measureOperations(tx, () => { operations++; }), scope, articleQuery.parse(preset.query));
  });
  const elapsedMs = performance.now() - start;
  assert.equal(result.total, preset.expected(total), preset.key + " total");
  assert.equal(result.items.length, 25, preset.key + " page size");
  assert.equal(new Set(result.items.map(({ id }) => id)).size, 25);
  return { elapsedMs, operations, responseBytes: Buffer.byteLength(JSON.stringify(result)) };
}

async function seedArticles(client: Client, scope: Scope, previous: number, total: number) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true)", [scope.workspaceId, scope.projectId]);
    // The production duplicate-SKU trigger is intentionally expensive on bulk
    // input. Fixed, unique fixture SKUs are checked under this isolated DB's
    // owner role, and the trigger is enabled before any measurement.
    await client.query('ALTER TABLE "InventoryArticle" DISABLE TRIGGER inventory_guard_article_identity');
    const inserted = await client.query(`
      INSERT INTO "InventoryArticle" (id, "workspaceId", "projectId", sku, name, unit, "baseUnitCode")
      SELECT gen_random_uuid(), $1::uuid, $2::uuid,
        'AP04-' || lpad(item::text, 6, '0'),
        CASE WHEN item % 4 = 0 THEN 'Sensor ' ELSE 'Motor ' END || lpad(item::text, 6, '0'),
        'piece', 'piece'
      FROM generate_series($3::int, $4::int) AS data(item)
    `, [scope.workspaceId, scope.projectId, previous + 1, total]);
    assert.equal(inserted.rowCount, total - previous);
    const { rows } = await client.query('SELECT count(DISTINCT sku)::int AS count FROM "InventoryArticle" WHERE "workspaceId" = $1 AND "projectId" = $2', [scope.workspaceId, scope.projectId]);
    assert.equal(rows[0]?.count, total);
    await client.query('ALTER TABLE "InventoryArticle" ENABLE TRIGGER inventory_guard_article_identity');
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  await client.query('ANALYZE "InventoryArticle"');
}

await admin.connect();
try {
  await admin.query(`CREATE DATABASE "${database}" OWNER orbit_migrator TEMPLATE template0`);
  const seed = new Client({ connectionString: urls[2]!.href });
  try {
    execFileSync(process.execPath, ["--import", "tsx", "scripts/db-deploy.ts"], {
      env: { ...process.env, ...isolatedEnvironment },
      stdio: "inherit",
    });
    Object.assign(process.env, isolatedEnvironment);
    const workspace = await authDb.workspace.create({ data: { name: "Synthetic Studio 04 scale" } });
    const project = await authDb.project.create({
      data: { workspaceId: workspace.id, name: "Synthetic article list", language: "en" },
    });
    const scope = {
      workspaceId: workspace.id,
      projectId: project.id,
      userId: "studio04-local-benchmark",
      role: "owner",
    } satisfies Scope;
    await scoped(workspace.id, project.id, (tx) => tx.inventoryUnit.create({
      data: {
        workspaceId: workspace.id,
        projectId: project.id,
        code: "piece",
        label: "Piece",
        dimension: "count",
        factorNumerator: "1",
        factorDenominator: "1",
      },
    }));
    await seed.connect();
    let previous = 0;
    const profiles = [];
    for (const total of [100, 1_000, 10_000, 50_000]) {
      await seedArticles(seed, scope, previous, total);
      previous = total;
      const measurements = [];
      for (const preset of presets) {
        try {
          const first = await sample(scope, preset, total);
          const warm = [];
          for (let run = 0; run < 5; run++) warm.push(await sample(scope, preset, total));
          const elapsed = warm.map(({ elapsedMs }) => elapsedMs).sort((a, b) => a - b);
          measurements.push({
            scenario: preset.key,
            matched: preset.expected(total),
            pageSize: 25,
            serviceOperationCounts: [...new Set(warm.map(({ operations }) => operations))],
            responseBytes: first.responseBytes,
            firstMs: Math.round(first.elapsedMs),
            medianWarmMs: Math.round(elapsed[2]!),
            maxWarmMs: Math.round(elapsed[4]!),
          });
        } catch (error) {
          if (!(error instanceof Error && error.message.includes("statement timeout"))) throw error;
          measurements.push({ scenario: preset.key, statementTimeoutMs });
        }
      }
      profiles.push({ total, measurements });
      console.log(JSON.stringify(profiles.at(-1)));
    }
    await mkdir(".runtime/studio04-evidence", { recursive: true });
    await writeFile(`.runtime/studio04-evidence/${resultName}.json`, JSON.stringify({
      path: "Inventory listArticles in the native RLS-scoped project transaction",
      timing: "Scoped service elapsed time including PostgreSQL, excluding HTTP and browser rendering",
      seed: "Project-scoped synthetic articles with unique SKUs, simple names, and no stock or media",
      repetitions: 5,
      profiles,
    }, null, 2) + "\n");
  } finally {
    await seed.end();
    await closeDatabase();
    await admin.query(`DROP DATABASE "${database}"`);
  }
} finally {
  await admin.end();
}
