import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.2 against historical synthetic data in a disposable local database. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database = `orbit_test_category_history_${process.pid}_${Date.now()}`;
const migrationUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
const appUrl = new URL(process.env.TEST_DATABASE_URL!);
const authUrl = new URL(process.env.TEST_AUTH_DATABASE_URL!);
if (
  migrationUrl.username !== "orbit_migrator" ||
  appUrl.username !== "orbit_app" ||
  authUrl.username !== "orbit_auth"
)
  throw new Error("Expected the dedicated local database roles");

const adminUrl = new URL(migrationUrl);
adminUrl.pathname = "/postgres";
for (const url of [migrationUrl, appUrl, authUrl])
  url.pathname = "/" + database;

const admin = new Client({ connectionString: adminUrl.toString() });
const migrator = new Client({ connectionString: migrationUrl.toString() });
const app = new Client({ connectionString: appUrl.toString() });
const competingApp = new Client({ connectionString: appUrl.toString() });
const migration = "202612020002_inventory_category_management";
const migrationDir = "packages/db/prisma/migrations";
const migrationSql = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
const id = {
  workspace: randomUUID(),
  project: randomUUID(),
  otherWorkspace: randomUUID(),
  otherProject: randomUUID(),
  article: randomUUID(),
  secondArticle: randomUUID(),
  position: randomUUID(),
  root: randomUUID(),
  leaf: randomUUID(),
  sibling: randomUUID(),
  otherRoot: randomUUID(),
};

async function setScope(
  client: Client,
  workspace = id.workspace,
  project = id.project,
) {
  await client.query(
    "SELECT set_config('app.workspace_id',$1,false), set_config('app.project_id',$2,false)",
    [workspace, project],
  );
}

async function preflight(client: Client) {
  const results: unknown = await client.query(
    readFileSync("scripts/inventory-category-preflight.sql", "utf8"),
  );
  assert(Array.isArray(results));
  const result = results.find((entry) => entry.command === "SELECT");
  assert(typeof result?.rows[0]?.jsonb_pretty === "string");
  return JSON.parse(result.rows[0].jsonb_pretty);
}

async function snapshot() {
  const categories = await migrator.query(`
    SELECT to_jsonb(row) - ARRAY['categoryNumber','active','version','createdAt','updatedAt'] AS record
    FROM "InventoryCategory" row ORDER BY id
  `);
  const memberships = await migrator.query(`
    SELECT to_jsonb(row) - 'isPrimary' AS record
    FROM "InventoryArticleCategory" row ORDER BY "articleId","categoryId"
  `);
  const articles = await migrator.query(
    'SELECT * FROM "InventoryArticle" ORDER BY id',
  );
  const stock = await migrator.query(
    'SELECT * FROM "FinanceStockItem" ORDER BY id',
  );
  return [categories.rows, memberships.rows, articles.rows, stock.rows];
}

const assign = (
  client: Client,
  articleId: string,
  categoryId: string,
  isPrimary = false,
) =>
  client.query(
    `INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary")
     VALUES ($1,$2,$3,$4,$5)`,
    [id.workspace, id.project, articleId, categoryId, isPrimary],
  );

const effective = async (categoryId: string) =>
  (
    await app.query<{ active: boolean | null }>(
      "SELECT public.inventory_category_effective_active($1,$2,$3) AS active",
      [id.workspace, id.project, categoryId],
    )
  ).rows[0]!.active;

let created = false;
let migrationConnected = false;
let appConnected = false;
let competingConnected = false;

await admin.connect();
try {
  await admin.query(
    `CREATE DATABASE "${database}" OWNER orbit_migrator TEMPLATE template0`,
  );
  created = true;
  await migrator.connect();
  migrationConnected = true;
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migration)) {
    await migrator.query(migrationSql(name));
  }

  await migrator.query(
    `INSERT INTO "Workspace" (id,name) VALUES ($1,'Category history A'), ($2,'Category history B')`,
    [id.workspace, id.otherWorkspace],
  );
  await migrator.query(
    `INSERT INTO "Project" (id,"workspaceId",name)
     VALUES ($1,$2,'Category history A'), ($3,$4,'Category history B')`,
    [id.project, id.workspace, id.otherProject, id.otherWorkspace],
  );
  await setScope(migrator);
  await migrator.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit)
     VALUES ($1,$3,$4,'HIST-A','Historical article A','piece'),
            ($2,$3,$4,'HIST-B','Historical article B','piece')`,
    [id.article, id.secondArticle, id.workspace, id.project],
  );
  await migrator.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved)
     VALUES ($1,$2,$3,$4,'HIST-A','Historical article A','piece','north',9,2)`,
    [id.position, id.workspace, id.project, id.article],
  );
  await migrator.query(
    `INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name,"parentId","sortOrder")
     VALUES ($1,$5,$6,'Root',NULL,0),
            ($2,$5,$6,'Leaf',$1,8),
            ($3,$5,$6,'Sibling',$1,8),
            ($4,$7,$8,'Other Root',NULL,0)`,
    [
      id.root,
      id.leaf,
      id.sibling,
      id.otherRoot,
      id.workspace,
      id.project,
      id.otherWorkspace,
      id.otherProject,
    ],
  );
  await migrator.query(
    `INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId")
     VALUES ($1,$2,$3,$4), ($1,$2,$3,$5)`,
    [id.workspace, id.project, id.article, id.leaf, id.sibling],
  );

  // The old database allowed a cycle via SQL; the read-only preflight detects it
  // and the migration refuses to change that snapshot until it is reconciled.
  await migrator.query(
    'UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2',
    [id.leaf, id.root],
  );
  assert.equal((await preflight(migrator)).categoriesWithoutRootPath, 3);
  await assert.rejects(
    migrator.query(migrationSql(migration)),
    /does not reach a root/,
  );
  await migrator.query("ROLLBACK");
  await migrator.query(
    'UPDATE "InventoryCategory" SET "parentId"=NULL WHERE id=$1',
    [id.root],
  );

  const before = await snapshot();
  const preflightBefore = await preflight(migrator);
  assert.equal(preflightBefore.categories, 4);
  assert.equal(preflightBefore.assignments, 2);
  assert.equal(preflightBefore.categoriesWithoutRootPath, 0);
  assert.equal(preflightBefore.sortOrder.siblingTieGroups, 1);
  assert.equal(preflightBefore.sortOrder.outsideSupportedRange, 0);
  assert.equal(preflightBefore.numbering.columnPresent, false);
  assert.equal(preflightBefore.numbering.projectNumberConflictGroups, 0);

  await migrator.query(migrationSql(migration));
  assert.deepEqual(await snapshot(), before);
  const preflightAfter = await preflight(migrator);
  assert.deepEqual(preflightAfter, {
    ...preflightBefore,
    numbering: {
      ...preflightBefore.numbering,
      columnPresent: true,
      existingNumbers: 4,
    },
  });
  const historical = await migrator.query<{
    id: string;
    categoryNumber: string;
    active: boolean;
    version: number;
    createdAt: Date;
    updatedAt: Date;
  }>(
    `SELECT id,"categoryNumber",active,version,"createdAt","updatedAt"
     FROM "InventoryCategory" WHERE "projectId"=$1 ORDER BY "sortOrder",id`,
    [id.project],
  );
  assert.deepEqual(
    historical.rows.map((row) => row.categoryNumber),
    ["CAT-000001", "CAT-000002", "CAT-000003"],
  );
  assert.equal(historical.rows[0]!.id, id.root);
  assert(
    historical.rows.every(
      (row) =>
        row.active &&
        row.version === 1 &&
        row.createdAt.getTime() === row.updatedAt.getTime(),
    ),
  );
  assert.equal(
    (
      await migrator.query(
        'SELECT "categoryNumber" FROM "InventoryCategory" WHERE id=$1',
        [id.otherRoot],
      )
    ).rows[0].categoryNumber,
    "CAT-000001",
  );
  assert.equal(preflightAfter.primaryAssignments, 0);

  // The snapshots above isolate AP01.2. Advance only the scratch schema
  // before applying the current grants for subsequent Inventory catalogs.
  await migrator.query(
    migrationSql("202612020003_inventory_manufacturers_brands"),
  );
  await migrator.query(migrationSql("202612020004_inventory_classification"));
  await migrator.query(migrationSql("202612020005_inventory_attributes"));
  await migrator.query(migrationSql("202612020006_inventory_variants"));
  await migrator.query(migrationSql("202612020007_inventory_article_master"));

  await migrator.query(
    migrationSql("202612020008_inventory_localized_content"),
  );

  await migrator.query(migrationSql("202612020010_inventory_media"));

  for (const variantMigration of [
    "202612020011_inventory_variant_attributes",
    "202612020012_inventory_variant_media",
    "202612020013_inventory_variant_content",
    "202612020014_inventory_variant_master",
    "202612030001_inventory_trade_sets",
  ])
    await migrator.query(migrationSql(variantMigration));

  // Bring the historical fixture forward for the current grants.
  await migrator.query(
    migrationSql("202612030002_inventory_article_relations"),
  );
  await migrator.query(
    migrationSql("202612030003_inventory_product_safety"),
  );

  await extendInventoryGrantProbe((sql) => migrator.query(sql));

  const grants = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/db-deploy.ts", "--grants-only"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: migrationUrl.toString(),
        DATABASE_URL: appUrl.toString(),
        AUTH_DATABASE_URL: authUrl.toString(),
      },
      stdio: "ignore",
    },
  );
  assert.equal(
    grants.status,
    0,
    "Restricted roles/grants must pass on migrated database",
  );

  await app.connect();
  appConnected = true;
  assert.equal(
    (await app.query('SELECT id FROM "InventoryCategory"')).rowCount,
    0,
  );
  await assert.rejects(preflight(app), { code: "42501" });
  await app.query("ROLLBACK");
  await setScope(app);
  assert.equal(await effective(id.otherRoot), null);
  const oldBinaryInsert = await app.query<{
    id: string;
    categoryNumber: string;
  }>(
    `INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name)
     VALUES ($1,$2,$3,'Old binary insert') RETURNING id,"categoryNumber"`,
    [randomUUID(), id.workspace, id.project],
  );
  assert.equal(oldBinaryInsert.rows[0]!.categoryNumber, "CAT-000004");
  const oldBinaryEdit = await app.query<{ version: number }>(
    'UPDATE "InventoryCategory" SET name=$1 WHERE id=$2 RETURNING version',
    ["Old binary edit", oldBinaryInsert.rows[0]!.id],
  );
  assert.equal(oldBinaryEdit.rows[0]!.version, 2);
  await assert.rejects(
    app.query(
      'UPDATE "InventoryCategory" SET "categoryNumber"=$1 WHERE id=$2',
      ["CAT-000001", id.leaf],
    ),
    { code: "23505", constraint: "INVENTORY_CATEGORY_NUMBER_CONFLICT" },
  );
  await assert.rejects(assign(app, id.article, id.leaf), { code: "23505" });
  await assert.rejects(assign(app, id.article, id.otherRoot), {
    code: "23503",
  });
  await assert.rejects(
    app.query('UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2', [
      id.otherRoot,
      id.root,
    ]),
    { code: "23503" },
  );

  // The primary lives on the scoped assignment. A competing primary cannot
  // create a second flag, and moving or archiving a linked category retains it.
  await app.query(
    'UPDATE "InventoryArticleCategory" SET "isPrimary"=true WHERE "categoryId"=$1',
    [id.leaf],
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticleCategory" SET "isPrimary"=true WHERE "categoryId"=$1',
      [id.sibling],
    ),
    { code: "23505", constraint: "InventoryArticleCategory_one_primary" },
  );
  await assert.rejects(
    migrator.query('DELETE FROM "InventoryCategory" WHERE id=$1', [id.leaf]),
    { code: "23503" },
  );
  await assert.rejects(
    app.query('UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2', [
      id.leaf,
      id.root,
    ]),
    { code: "23514", constraint: "INVENTORY_CATEGORY_CYCLE" },
  );

  let parent = id.leaf;
  for (let depth = 0; depth < 40; depth++) {
    const child = randomUUID();
    await app.query(
      `INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name,"parentId")
       VALUES ($1,$2,$3,'Deep category',$4)`,
      [child, id.workspace, id.project, parent],
    );
    parent = child;
  }
  await app.query('UPDATE "InventoryCategory" SET active=false WHERE id=$1', [
    id.root,
  ]);
  assert.equal(await effective(parent), false);
  assert.equal(
    (
      await app.query('SELECT active FROM "InventoryCategory" WHERE id=$1', [
        parent,
      ])
    ).rows[0].active,
    true,
  );
  assert.equal(
    (
      await app.query(
        'SELECT "isPrimary" FROM "InventoryArticleCategory" WHERE "categoryId"=$1',
        [id.leaf],
      )
    ).rows[0].isPrimary,
    true,
  );
  await assert.rejects(assign(app, id.secondArticle, parent), {
    code: "23514",
    constraint: "INVENTORY_CATEGORY_INACTIVE",
  });
  await app.query(
    `INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId")
     VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [id.workspace, id.project, id.article, id.leaf],
  );
  await app.query('UPDATE "InventoryCategory" SET active=true WHERE id=$1', [
    id.root,
  ]);
  assert.equal(await effective(parent), true);
  await assign(app, id.secondArticle, parent);
  await app.query('UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2', [
    oldBinaryInsert.rows[0]!.id,
    id.leaf,
  ]);
  assert.equal(await effective(parent), true);
  assert.equal(
    (
      await app.query(
        'SELECT "isPrimary" FROM "InventoryArticleCategory" WHERE "categoryId"=$1',
        [id.leaf],
      )
    ).rows[0].isPrimary,
    true,
  );

  await competingApp.connect();
  competingConnected = true;
  await setScope(competingApp);
  await app.query("BEGIN");
  await competingApp.query("BEGIN");
  await app.query('UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2', [
    oldBinaryInsert.rows[0]!.id,
    id.root,
  ]);
  const cannotMoveBack = assert.rejects(
    competingApp.query(
      'UPDATE "InventoryCategory" SET "parentId"=$1 WHERE id=$2',
      [id.root, oldBinaryInsert.rows[0]!.id],
    ),
    { code: "23514", constraint: "INVENTORY_CATEGORY_CYCLE" },
  );
  // Watch the second write reach the project lock before committing the first.
  let waited = false;
  try {
    const pid = (competingApp as Client & { processID: number }).processID;
    for (let attempt = 0; attempt < 100; attempt++) {
      const locks = await migrator.query<{ waiting: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=$1 AND NOT granted) AS waiting",
        [pid],
      );
      if (locks.rows[0]!.waiting) {
        waited = true;
        break;
      }
      await delay(15);
    }
  } finally {
    await app.query("COMMIT");
    await cannotMoveBack;
    await competingApp.query("ROLLBACK");
  }
  assert(waited, "Competing hierarchy move must wait for the scope lock");
  assert.equal((await preflight(migrator)).categoriesWithoutRootPath, 0);

  // The tighter category FK protects direct category deletion, while authorized
  // removal of an article membership or its entire project still removes it.
  await app.query(
    'DELETE FROM "InventoryArticleCategory" WHERE "articleId"=$1 AND "categoryId"=$2',
    [id.article, id.leaf],
  );
  assert.equal(
    (
      await app.query(
        'SELECT 1 FROM "InventoryArticleCategory" WHERE "articleId"=$1 AND "isPrimary"',
        [id.article],
      )
    ).rowCount,
    0,
  );
  await migrator.query('DELETE FROM "Project" WHERE id=$1', [id.project]);
  const afterProjectDeletion = await preflight(migrator);
  assert.equal(afterProjectDeletion.categories, 1);
  assert.equal(afterProjectDeletion.assignments, 0);

  console.log(
    "Historical category and article UUIDs, sort orders, stock and memberships retained. Aggregate preflight detected and blocked a legacy cycle. Category numbers, assignment constraints, 40-level traversal, archive/reactivation, legacy writes, project isolation and a concurrent cycle were verified.",
  );
} finally {
  if (competingConnected) await competingApp.end();
  if (appConnected) await app.end();
  if (migrationConnected) await migrator.end();
  if (created) await admin.query(`DROP DATABASE "${database}"`);
  await admin.end();
}
