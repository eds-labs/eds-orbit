import { extendInventoryGrantProbe } from "./test-database.ts";
/** AP01.6b migration and grants over existing variant, successor and trade-set history. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

assert(
  loadWorktreeTestEnv()?.startsWith("orbit_test_"),
  "A separate worktree database is required",
);
const target = "orbit_test_relation_history_" + randomBytes(6).toString("hex");
const migratorUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
const appUrl = new URL(process.env.TEST_DATABASE_URL!);
const authUrl = new URL(process.env.TEST_AUTH_DATABASE_URL!);
assert.deepEqual(
  [migratorUrl.username, appUrl.username, authUrl.username],
  ["orbit_migrator", "orbit_app", "orbit_auth"],
);
const adminUrl = new URL(migratorUrl);
adminUrl.pathname = "/postgres";
for (const url of [migratorUrl, appUrl, authUrl]) url.pathname = "/" + target;
const admin = new Client({ connectionString: adminUrl.toString() });
const database = new Client({ connectionString: migratorUrl.toString() });
const blocker = new Client({ connectionString: migratorUrl.toString() });
const app = new Client({ connectionString: appUrl.toString() });
const auth = new Client({ connectionString: authUrl.toString() });

const migrationDir = "packages/db/prisma/migrations";
const migrationName = "202612030002_inventory_article_relations";
const readMigration = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
const migration = readMigration(migrationName);
assert.match(migration.trimEnd(), /\bCOMMIT;$/);
const unfinishedMigration = migration.replace(/\bCOMMIT;\s*$/, "");
const id = (value: number) =>
  "516b0000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const workspace = id(1);
const project = id(2);
const sibling = id(3);
const child = id(4);
const successor = id(5);
const foreign = id(6);
const group = id(7);
const attributeGroup = id(8);
const axis = id(9);
const choice = id(10);
const bundle = id(11);
const definition = id(12);
const setVersion = id(13);
const setComponent = id(14);
const stock = id(15);
const counterparty = id(16);
const company = id(17);
const offer = id(18);
const order = id(19);
const line = id(20);
const scope = [workspace, project];
const snapshot = {
  articleId: bundle,
  versionId: setVersion,
  version: 1,
  location: "Warehouse",
  components: [
    {
      articleId: child,
      itemId: stock,
      sku: "VAR-RED",
      name: "Concrete red variant",
      baseUnitCode: "piece",
      quantityPerSet: 2,
    },
  ],
};
const legacyTables = [
  "InventoryArticle",
  "InventoryVariantGroup",
  "InventoryVariant",
  "InventoryVariantGroupAttribute",
  "InventorySetDefinition",
  "InventorySetVersion",
  "InventorySetComponent",
  "FinanceStockItem",
  "FinanceSaleOffer",
  "FinanceSaleOrder",
  "FinanceSaleLine",
] as const;

async function setScope(client: Client, projectId = project) {
  await client.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    [workspace, projectId],
  );
}

async function insertHistory() {
  await database.query(
    `INSERT INTO "Workspace" (id,name) VALUES ($1,'AP01.6a fixture')`,
    [workspace],
  );
  await database.query(
    `INSERT INTO "Project" (id,"workspaceId",name) VALUES ($2,$1,'Historic'),($3,$1,'Sibling')`,
    [...scope, sibling],
  );
  await setScope(database);
  await database.query(
    `INSERT INTO "InventoryUnit" ("workspaceId","projectId",code,label,dimension,"factorNumerator","factorDenominator") VALUES ($1,$2,'piece','Piece','count','1','1')`,
    scope,
  );
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,"baseUnitCode") VALUES
    ($3,$1,$2,'VAR-RED','Concrete red variant','piece','piece'),
    ($4,$1,$2,'REPLACEMENT','Native successor','piece','piece')`,
    [...scope, child, successor],
  );
  await setScope(database, sibling);
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit) VALUES
    ($3,$1,$2,'SIBLING','Sibling article','piece')`,
    [workspace, sibling, foreign],
  );
  await setScope(database);
  await database.query(
    `UPDATE "InventoryArticle" SET "successorArticleId"=$2 WHERE id=$1`,
    [child, successor],
  );
  await database.query(
    `INSERT INTO "InventoryAttributeGroup" (id,"workspaceId","projectId",code,name) VALUES ($3,$1,$2,'AXES','Axes')`,
    [...scope, attributeGroup],
  );
  await database.query(
    `INSERT INTO "InventoryAttributeDefinition" (id,"workspaceId","projectId","groupId",code,name,kind,"variantAxis") VALUES ($3,$1,$2,$4,'COLOR','Colour','single',true)`,
    [...scope, axis, attributeGroup],
  );
  await database.query(
    `INSERT INTO "InventoryAttributeOption" (id,"workspaceId","projectId","definitionId",code,name) VALUES ($3,$1,$2,$4,'RED','Red')`,
    [...scope, choice, axis],
  );
  await database.query(
    `INSERT INTO "InventoryVariantGroup" (id,"workspaceId","projectId",code,name,"baseUnitCode","axisIds") VALUES ($3,$1,$2,'VAR','Variant family','piece',ARRAY[$4::uuid])`,
    [...scope, group, axis],
  );
  await database.query(
    `INSERT INTO "InventoryVariant" ("workspaceId","projectId","groupId","articleId","optionIds") VALUES ($1,$2,$3,$4,ARRAY[$5::uuid])`,
    [...scope, group, child, choice],
  );
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,"baseUnitCode","articleType","stockMode","purchasingEnabled") VALUES ($3,$1,$2,'SET','Historical set','piece','piece','bundle','none',false)`,
    [...scope, bundle],
  );
  await database.query(
    `INSERT INTO "InventorySetDefinition" (id,"workspaceId","projectId","articleId","createdBy") VALUES ($3,$1,$2,$4,'fixture')`,
    [...scope, definition, bundle],
  );
  await database.query(
    `INSERT INTO "InventorySetVersion" (id,"workspaceId","projectId","articleId","definitionId",version,"createdBy","updatedBy") VALUES ($3,$1,$2,$4,$5,1,'fixture','fixture')`,
    [...scope, setVersion, bundle, definition],
  );
  await database.query(
    `INSERT INTO "InventorySetComponent" (id,"workspaceId","projectId","setArticleId","versionId","articleId",quantity,"unitCode","baseUnitCode","quantityPerSet","sortOrder") VALUES ($3,$1,$2,$4,$5,$6,'2','piece','piece',2,0)`,
    [...scope, setComponent, bundle, setVersion, child],
  );
  await database.query(
    `UPDATE "InventorySetVersion" SET "validFrom"=CURRENT_DATE,"activatedAt"=CURRENT_TIMESTAMP,"activatedBy"='fixture' WHERE id=$1`,
    [setVersion],
  );
  await database.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved) VALUES ($3,$1,$2,$4,'VAR-RED','Concrete red variant','piece','Warehouse',12,4)`,
    [...scope, stock, child],
  );
  await database.query(
    `INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains") VALUES ($3,$1,$2,'Historical buyer','historical buyer',ARRAY['customer'],ARRAY[]::text[])`,
    [...scope, counterparty],
  );
  await database.query(
    `INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId") VALUES ($3,$1,$2,'history-company','Historical company',$4)`,
    [...scope, company, counterparty],
  );
  await database.query(
    "SELECT set_config('app.inventory_bundles_v1','on',false)",
  );
  await database.query(
    `INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot,"setSnapshots","acceptedAt","acceptedBy") VALUES ($3,$1,$2,$4,1,'history-offer',$5,$6,CURRENT_TIMESTAMP,'fixture')`,
    [
      ...scope,
      offer,
      company,
      { lines: [{ articleId: bundle, quantity: 2, unitNet: "1.25" }] },
      JSON.stringify([snapshot]),
    ],
  );
  await database.query(
    `INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey") VALUES ($3,$1,$2,$4,'history-order')`,
    [...scope, order, offer],
  );
  await database.query(
    `INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","articleId",position,quantity,reserved,"unitNet","taxBasisPoints",description,"setVersionId","setSnapshot") VALUES ($3,$1,$2,$4,$5,1,2,2,'1.25',1900,'Historical priced set',$6,$7)`,
    [...scope, line, order, bundle, setVersion, snapshot],
  );
  await database.query(
    "SELECT set_config('app.inventory_bundles_v1','',false)",
  );
}

async function fingerprints() {
  const values = [];
  for (const table of legacyTables) {
    const { rows } = await database.query(
      'SELECT to_jsonb(t) - $1::text[] AS record FROM "' + table + '" t ORDER BY record',
      [["FinanceSaleOrder", "FinanceDelivery"].includes(table) ? ["destination"] : []],
    );
    values.push(rows);
  }
  return values;
}

async function verifyRolesAndRelations() {
  // The earlier relation snapshots have been checked. Current grants need the safety schema.
  await database.query(readMigration("202612030003_inventory_product_safety"));
  await extendInventoryGrantProbe((sql) => database.query(sql));

  const grants = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/db-deploy.ts", "--grants-only"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: migratorUrl.toString(),
        DATABASE_URL: appUrl.toString(),
        AUTH_DATABASE_URL: authUrl.toString(),
      },
      stdio: "inherit",
    },
  );
  assert.equal(grants.status, 0, "Current least-privilege grants must apply");
  for (const client of [app, auth]) {
    await client.connect();
    connected.push(client);
    await setScope(client);
  }

  const effective = (client: Client) =>
    client.query(`
    SELECT kind,"sourceId","targetId",origin FROM "InventoryEffectiveArticleRelation"
    ORDER BY kind,"sourceId","targetId"`);
  assert.deepEqual((await effective(app)).rows, [
    {
      kind: "successor",
      sourceId: child,
      targetId: successor,
      origin: "successor",
    },
  ]);
  assert.equal(
    (
      await app.query(
        'SELECT count(*)::int AS count FROM "InventoryArticleRelation"',
      )
    ).rows[0].count,
    0,
  );
  for (const relation of [
    "InventoryArticleRelation",
    "InventoryArticleRelationPolicy",
    "InventoryArticleRelationExclusion",
    "InventoryEffectiveArticleRelation",
  ]) {
    await assert.rejects(auth.query('SELECT * FROM "' + relation + '"'), {
      code: "42501",
    });
  }
  const link = (
    edge: number,
    fromArticle: string | null,
    fromGroup: string | null,
    destination: string,
    type: string,
  ) =>
    app.query(
      `INSERT INTO "InventoryArticleRelation" (id,"workspaceId","projectId","sourceArticleId","sourceGroupId","targetArticleId",kind,"createdBy","updatedBy") VALUES ($3,$1,$2,$4,$5,$6,$7,'fixture','fixture')`,
      [...scope, id(edge), fromArticle, fromGroup, destination, type],
    );
  await link(30, child, null, successor, "compatible");
  await assert.rejects(link(31, successor, null, child, "compatible"), {
    code: "23514",
    constraint: "inventory_relation_pair_check",
  });
  await assert.rejects(link(32, child, null, successor, "compatible"), {
    code: "23505",
  });
  await assert.rejects(link(33, child, null, foreign, "alternative"), {
    code: "23503",
  });
  await assert.rejects(link(34, null, group, successor, "spare_part"), {
    code: "23514",
    constraint: "inventory_relation_source_check",
  });
  await link(35, null, group, successor, "accessory");
  await link(36, null, group, child, "accessory");
  await link(37, child, null, successor, "accessory");
  const rows = (await effective(app)).rows;
  assert.equal(rows.filter((row) => row.kind === "compatible").length, 2);
  assert.deepEqual(
    rows.filter((row) => row.kind === "accessory"),
    [
      {
        kind: "accessory",
        sourceId: child,
        targetId: successor,
        origin: "own",
      },
    ],
  );
  await app.query(
    'UPDATE "InventoryArticleRelation" SET active=false WHERE id=$1',
    [id(37)],
  );
  assert.deepEqual(
    (await effective(app)).rows.filter((row) => row.kind === "accessory"),
    [
      {
        kind: "accessory",
        sourceId: child,
        targetId: successor,
        origin: "group",
      },
    ],
  );
  await app.query(
    `INSERT INTO "InventoryArticleRelationExclusion" ("workspaceId","projectId","articleId",kind,"targetArticleId") VALUES ($1,$2,$3,'accessory',$4)`,
    [...scope, child, successor],
  );
  assert.equal(
    (await effective(app)).rows.filter((row) => row.kind === "accessory")
      .length,
    0,
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticleRelation" SET "targetArticleId"=$2 WHERE id=$1',
      [id(30), child],
    ),
    { code: "42501" },
  );
  await setScope(app, sibling);
  assert.equal((await effective(app)).rowCount, 0);
  assert.equal(
    (await app.query('SELECT * FROM "InventoryArticleRelationExclusion"'))
      .rowCount,
    0,
  );
}

const connected: Client[] = [];
let created = false;
await admin.connect();
try {
  await admin.query(
    'CREATE DATABASE "' + target + '" OWNER orbit_migrator TEMPLATE template0',
  );
  created = true;
  await database.connect();
  connected.push(database);
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migrationName)) {
    await database.query(readMigration(name));
  }
  await insertHistory();
  const before = await fingerprints();

  const shortLockProbe = migration.replace(
    /SET LOCAL lock_timeout = '[^']+';/,
    "SET LOCAL lock_timeout = '125ms';",
  );
  assert.notEqual(
    shortLockProbe,
    migration,
    "Migration must set its DDL lock budget",
  );
  await blocker.connect();
  connected.push(blocker);
  await blocker.query(
    'BEGIN; LOCK TABLE "InventoryArticle" IN ACCESS EXCLUSIVE MODE;',
  );
  const waitingSince = performance.now();
  await assert.rejects(database.query(shortLockProbe), { code: "55P03" });
  const contentionMilliseconds = performance.now() - waitingSince;
  await database.query("ROLLBACK");
  await blocker.query("ROLLBACK");
  assert.deepEqual(await fingerprints(), before);
  assert.equal(
    (
      await database.query(
        `SELECT to_regclass('"InventoryArticleRelation"') AS relation`,
      )
    ).rows[0].relation,
    null,
  );

  const started = performance.now();
  await database.query(unfinishedMigration);
  const migrationMilliseconds = performance.now() - started;
  const { rows: locks } = await database.query(`
    SELECT c.relname AS relation, l.mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
    WHERE l.pid=pg_backend_pid() AND l.granted AND c.relname IN ('InventoryArticle','InventoryVariant','InventoryVariantGroup')
    ORDER BY c.relname,l.mode`);
  await database.query("COMMIT");
  assert.deepEqual(
    await fingerprints(),
    before,
    "Native successor, variant, stock and Sales/BOM snapshots must survive",
  );
  await verifyRolesAndRelations();
  assert.deepEqual(
    await fingerprints(),
    before,
    "Article relations cannot mutate operational snapshot tables",
  );
  console.log(
    JSON.stringify(
      {
        migration: migrationName,
        migrationMilliseconds,
        contentionMilliseconds,
        locks,
      },
      null,
      2,
    ),
  );
} finally {
  for (const client of connected) await client.end();
  if (created) await admin.query('DROP DATABASE "' + target + '" WITH (FORCE)');
  await admin.end();
}
