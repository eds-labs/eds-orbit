/** Rehearse the historical backfill and old-binary insert against synthetic local data. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

const worktreeDatabase = loadWorktreeTestEnv();
if (!worktreeDatabase?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");
const database = `orbit_test_inventory_migration_${process.pid}_${Date.now()}`;
const migrationUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
const appUrl = new URL(process.env.TEST_DATABASE_URL!);
const authUrl = new URL(process.env.TEST_AUTH_DATABASE_URL!);
if (
  migrationUrl.username !== "orbit_migrator" ||
  appUrl.username !== "orbit_app" ||
  authUrl.username !== "orbit_auth"
)
  throw new Error("Unexpected local role configuration");
const adminUrl = new URL(migrationUrl);
adminUrl.pathname = "/postgres";
for (const url of [migrationUrl, appUrl, authUrl])
  url.pathname = "/" + database;

const admin = new Client({ connectionString: adminUrl.toString() });
const migrator = new Client({ connectionString: migrationUrl.toString() });
const app = new Client({ connectionString: appUrl.toString() });
const migration = "202612010006_inventory_article_workspace";
const migrationDir = "packages/db/prisma/migrations";
const sql = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
const id = {
  workspace: randomUUID(),
  project: randomUUID(),
  north: randomUUID(),
  south: randomUUID(),
  counterparty: randomUUID(),
  company: randomUUID(),
  offer: randomUUID(),
  order: randomUUID(),
  line: randomUUID(),
  movement: randomUUID(),
  delivery: randomUUID(),
  shipment: randomUUID(),
  returned: randomUUID(),
  rolledBackInsert: randomUUID(),
};
const setScope = async (client: Client) => {
  await client.query(
    "SELECT set_config('app.workspace_id',$1,false), set_config('app.project_id',$2,false)",
    [id.workspace, id.project],
  );
};
async function snapshot() {
  const relevantTables = [
    "FinanceStockItem",
    "FinanceStockMovement",
    "FinanceSaleLine",
    "FinanceDelivery",
    "FinanceShipment",
    "FinanceReturnCase",
  ];
  const snapshots = [];
  for (const table of relevantTables) {
    const { rows } = await migrator.query(
      `SELECT to_jsonb(row) - 'articleId' AS record FROM "${table}" AS row WHERE "projectId"=$1 ORDER BY id`,
      [id.project],
    );
    snapshots.push(rows);
  }
  return snapshots;
}
let created = false;
let migrationConnected = false;
let appConnected = false;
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
    .filter((entry) => /^\d/.test(entry) && entry < migration))
    await migrator.query(sql(name));
  await migrator.query(
    "INSERT INTO \"Workspace\" (id,name) VALUES ($1,'Legacy warehouse test')",
    [id.workspace],
  );
  await migrator.query(
    'INSERT INTO "Project" (id,"workspaceId",name) VALUES ($1,$2,\'Synthetic pre-migration project\')',
    [id.project, id.workspace],
  );
  await setScope(migrator);
  await migrator.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId",sku,variant,unit,location,"onHand",reserved,version)
    VALUES ($1,$3,$4,'SAME-SKU','First synthetic item','piece','north',23,4,9),
           ($2,$3,$4,'SAME-SKU','Second independent item','piece','south',12,0,3)`,
    [id.north, id.south, id.workspace, id.project],
  );
  await migrator.query(
    `INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash")
    VALUES ($1,$2,$3,$4,'prior-receipt','receipt',23,0,'synthetic receipt','prior-hash')`,
    [id.movement, id.workspace, id.project, id.north],
  );
  await migrator.query(
    `INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName")
    VALUES ($1,$2,$3,'Synthetic customer','synthetic customer')`,
    [id.counterparty, id.workspace, id.project],
  );
  await migrator.query(
    `INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId")
    VALUES ($1,$2,$3,'synthetic-company','Synthetic customer',$4)`,
    [id.company, id.workspace, id.project, id.counterparty],
  );
  await migrator.query(
    `INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot)
    VALUES ($1,$2,$3,$4,1,'legacy-offer','{}')`,
    [id.offer, id.workspace, id.project, id.company],
  );
  await migrator.query(
    `INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey")
    VALUES ($1,$2,$3,$4,'legacy-order')`,
    [id.order, id.workspace, id.project, id.offer],
  );
  await migrator.query(
    `INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","itemId",position,quantity,reserved,delivered,"unitNet","taxBasisPoints",description)
    VALUES ($1,$2,$3,$4,$5,1,7,4,3,'1000000',0,'Historical sale')`,
    [id.line, id.workspace, id.project, id.order, id.north],
  );
  await migrator.query(
    `INSERT INTO "FinanceDelivery" (id,"workspaceId","projectId","orderId","externalKey","requestHash","deliveredOn",lines)
    VALUES ($1,$2,$3,$4,'legacy-delivery','prior-hash',DATE '2026-11-25',$5)`,
    [
      id.delivery,
      id.workspace,
      id.project,
      id.order,
      JSON.stringify([{ lineId: id.line, itemId: id.north, quantity: 3 }]),
    ],
  );
  await migrator.query(
    `INSERT INTO "FinanceShipment" (id,"workspaceId","projectId","deliveryId","companyId","originShipmentId","externalKey","requestHash",carrier,service,parcel,lines,"providerReference")
    VALUES ($1,$3,$4,$5,$6,NULL,'legacy-outbound','prior-hash','sandbox','test','{}',$7,'outbound'),
           ($2,$3,$4,$5,$6,$1,'legacy-return','prior-hash','sandbox','test','{}',$7,'return')`,
    [
      id.shipment,
      id.returned,
      id.workspace,
      id.project,
      id.delivery,
      id.company,
      JSON.stringify([{ lineId: id.line, quantity: 3 }]),
    ],
  );
  await migrator.query(
    `INSERT INTO "FinanceReturnCase" (id,"workspaceId","projectId","companyId","originShipmentId","shipmentId","externalKey","requestHash",reason,"customerMessage","createdBy")
    VALUES ($1,$2,$3,$4,$5,$6,'legacy-return-case','prior-hash','synthetic','test','legacy-operator')`,
    [
      randomUUID(),
      id.workspace,
      id.project,
      id.company,
      id.shipment,
      id.returned,
    ],
  );

  const before = await snapshot();
  assert.deepEqual(
    before.map((rows) => rows.length),
    [2, 1, 1, 1, 2, 1],
  );
  await migrator.query(sql(migration));
  assert.deepEqual(await snapshot(), before);
  const links = (
    await migrator.query(
      `SELECT stock.id,"articleId",article.name,stock.variant
    FROM "FinanceStockItem" stock JOIN "InventoryArticle" article ON article.id = stock."articleId"
    WHERE stock."projectId"=$1 ORDER BY stock.id`,
      [id.project],
    )
  ).rows;
  assert.equal(links.length, 2);
  assert.notEqual(links[0].articleId, links[1].articleId);
  assert(
    links.every(
      (link) => link.name === link.variant && link.id !== link.articleId,
    ),
  );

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
    "Restricted roles/grants must pass on the migrated database",
  );
  await app.connect();
  appConnected = true;
  assert.equal(
    (await app.query('SELECT id FROM "InventoryArticle"')).rowCount,
    0,
  );
  await setScope(app);
  await app.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId",sku,variant,unit,location)
    VALUES ($1,$2,$3,'OLD-BINARY','Legacy app after rollback','piece','east')`,
    [id.rolledBackInsert, id.workspace, id.project],
  );
  assert.equal(
    (
      await app.query(
        `SELECT article.name FROM "FinanceStockItem" stock
    JOIN "InventoryArticle" article ON article.id=stock."articleId" WHERE stock.id=$1`,
        [id.rolledBackInsert],
      )
    ).rows[0].name,
    "Legacy app after rollback",
  );
  console.log(
    "Backfill preserved stock balances and IDs, movements, Sales lines, deliveries, shipments and returns. Duplicate SKUs stayed separate. Legacy INSERT and forced scoped reads passed.",
  );
} finally {
  if (appConnected) await app.end();
  if (migrationConnected) await migrator.end();
  if (created) await admin.query(`DROP DATABASE "${database}"`);
  await admin.end();
}
