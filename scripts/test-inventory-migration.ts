import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse the historical backfill and old-binary insert against synthetic local data. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { inspectInventoryIdentities } from "./inventory-identity-preflight.ts";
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
const ap01Migration = "202612020001_inventory_identity_units";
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
  issuerRelease: randomUUID(),
  issuedInvoice: randomUUID(),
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
async function snapshot({ includeArticleLink = false } = {}) {
  const relevantTables = [
    "FinanceStockItem",
    "FinanceStockMovement",
    "FinanceSaleOffer",
    "FinanceSaleOrder",
    "FinanceSaleLine",
    "FinanceDelivery",
    "FinanceIssuedInvoice",
    "FinanceShipment",
    "FinanceReturnCase",
  ];
  const snapshots = [];
  for (const table of relevantTables) {
    const { rows } = await migrator.query(
      `SELECT CASE WHEN $2 THEN to_jsonb(row) ELSE to_jsonb(row) - 'articleId' END AS record FROM "${table}" AS row WHERE "projectId"=$1 ORDER BY id`,
      [id.project, includeArticleLink],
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
           ($2,$3,$4,' same-sku ','Second independent item','Stück','south',12,0,3)`,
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
    VALUES ($1,$2,$3,$4,1,'legacy-offer',$5)`,
    [
      id.offer,
      id.workspace,
      id.project,
      id.company,
      JSON.stringify({
        currency: "EUR",
        lines: [{ itemId: id.north, quantity: 7, unitNet: "1.00" }],
      }),
    ],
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
    `INSERT INTO "FinanceIssuerRelease" (id,"workspaceId","projectId","profileVersion",snapshot,"approvedBy")
    VALUES ($1,$2,$3,1,'{}','synthetic')`,
    [id.issuerRelease, id.workspace, id.project],
  );
  await migrator.query(
    `INSERT INTO "FinanceIssuedInvoice" (id,"workspaceId","projectId","deliveryId","issuerReleaseId",number,snapshot,pdf,sha256)
    VALUES ($1,$2,$3,$4,$5,'SYN-001',$6,$7,'test-file-hash')`,
    [
      id.issuedInvoice,
      id.workspace,
      id.project,
      id.delivery,
      id.issuerRelease,
      JSON.stringify({
        currency: "EUR",
        lines: [{ quantity: 3, unitNet: "1.00" }],
      }),
      Buffer.from("synthetic invoice"),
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
    [2, 1, 1, 1, 1, 1, 1, 2, 1],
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

  const northArticle = links.find((link) => link.id === id.north)!
    .articleId as string;
  const southArticle = links.find((link) => link.id === id.south)!
    .articleId as string;
  await migrator.query(
    `UPDATE "InventoryArticle" SET ean=CASE id WHEN $1 THEN '00123456' ELSE '00000000123456' END
      WHERE id IN ($1,$2)`,
    [northArticle, southArticle],
  );
  const articleScope = { workspaceId: id.workspace, projectId: id.project };
  const reportBefore = await inspectInventoryIdentities(migrator, {
    scope: articleScope,
  });
  assert.equal(reportBefore.articleCount, 2);
  assert.equal(reportBefore.alternateIdentifierTableAvailable, false);
  assert.equal(reportBefore.skuCollisions.withinProject.groups, 1);
  assert.equal(
    reportBefore.skuCollisions.differentUnitsWithinProject.groups,
    1,
  );
  assert.equal(reportBefore.identifierCollisions.gtinWithinProject.groups, 1);
  assert.equal(
    reportBefore.identifierCollisions.ambiguousScannerLookupWithinProject
      .groups,
    2,
  );
  assert.equal(reportBefore.observations.gtinInvalidCheckDigit.records, 2);
  assert.equal(reportBefore.observations.gtinWithLeadingZero.records, 2);
  assert.equal(
    reportBefore.observations.skuWithSurroundingWhitespace.records,
    1,
  );
  assert.equal(reportBefore.observations.unitSpellings.recorded, 2);
  const expectedReferences = {
    stock_positions: 2,
    stock_positions_with_reservations: 1,
    stock_movements: 1,
    sale_offers: 1,
    sale_lines: 1,
    sale_lines_with_reservations: 1,
    deliveries: 1,
    issued_invoices: 1,
    shipments: 2,
    returns: 1,
  };
  for (const [kind, count] of Object.entries(expectedReferences)) {
    assert.equal(reportBefore.references[kind]!.references, count, kind);
    assert.equal(reportBefore.references[kind]!.unresolved, 0, kind);
    assert.equal(
      reportBefore.referencesOnConflictingArticles[kind]!.references,
      count,
      kind,
    );
  }
  const masterSnapshot = async () =>
    (
      await migrator.query(
        `
    SELECT to_jsonb(article) - 'baseUnitCode' AS record
    FROM "InventoryArticle" article WHERE "projectId"=$1 ORDER BY id`,
        [id.project],
      )
    ).rows;
  const beforeAp01 = await snapshot({ includeArticleLink: true });
  const mastersBeforeAp01 = await masterSnapshot();
  await migrator.query(sql(ap01Migration));
  assert.deepEqual(await snapshot({ includeArticleLink: true }), beforeAp01);
  assert.deepEqual(await masterSnapshot(), mastersBeforeAp01);
  const reportAfter = await inspectInventoryIdentities(migrator, {
    scope: articleScope,
  });
  assert.deepEqual(reportAfter, {
    ...reportBefore,
    alternateIdentifierTableAvailable: true,
  });

  // The snapshots above isolate AP01.1. Bring the scratch database forward
  // before applying the current grants, which cover subsequent Inventory models.
  await migrator.query(sql("202612020002_inventory_category_management"));
  await migrator.query(sql("202612020003_inventory_manufacturers_brands"));
  await migrator.query(sql("202612020004_inventory_classification"));
  await migrator.query(sql("202612020005_inventory_attributes"));
  await migrator.query(sql("202612020006_inventory_variants"));
  await migrator.query(sql("202612020007_inventory_article_master"));

  await migrator.query(sql("202612020008_inventory_localized_content"));

  await migrator.query(sql("202612020010_inventory_media"));

  for (const variantMigration of [
    "202612020011_inventory_variant_attributes",
    "202612020012_inventory_variant_media",
    "202612020013_inventory_variant_content",
    "202612020014_inventory_variant_master",
    "202612030001_inventory_trade_sets",
  ])
    await migrator.query(sql(variantMigration));

  // Bring the historical fixture forward for the current grants.
  await migrator.query(
    sql("202612030002_inventory_article_relations"),
  );
  await migrator.query(
    sql("202612030003_inventory_product_safety"),
  );

  await extendInventoryGrantProbe((statement) => migrator.query(statement));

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
  await assert.rejects(inspectInventoryIdentities(app, { scope: null }), {
    code: "42501",
  });
  assert.deepEqual(
    await inspectInventoryIdentities(app, { scope: articleScope }),
    reportAfter,
  );
  const runPreflight = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/inventory-identity-preflight.ts", ...args],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          INVENTORY_PREFLIGHT_DATABASE_URL: appUrl.toString(),
        },
      },
    );
  const scopedReport = runPreflight(
    "--workspace",
    id.workspace,
    "--project",
    id.project,
    "--details",
  );
  assert.equal(scopedReport.status, 0, "Scoped preflight CLI must succeed");
  const detailed = JSON.parse(scopedReport.stdout);
  assert.deepEqual(detailed.scope, {
    coverage: "selected_project_rows_visible_to_role",
    ...articleScope,
  });
  assert.equal(detailed.skuCollisions.acrossProjects, null);
  const detectedArticles = detailed.skuCollisions.withinProject
    .affectedGroups[0].articleIds as string[];
  assert.deepEqual(
    detectedArticles.sort(),
    [northArticle, southArticle].sort(),
  );
  assert.equal(
    detailed.identifierCollisions.ambiguousScannerLookupWithinProject
      .affectedGroups.length,
    2,
  );
  const deniedReport = runPreflight("--all");
  assert.equal(deniedReport.status, 1);
  assert.equal(deniedReport.stdout, "");
  assert.match(deniedReport.stderr, /PostgreSQL 42501/);
  assert.doesNotMatch(deniedReport.stderr, /postgresql:|orbit_app/);

  await setScope(app);
  const insertMaster = (sku: string, ean: string | null = null, client = app) =>
    client.query(
      `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,ean)
       VALUES ($1,$2,$3,$4,'Synthetic new article','piece',$5) RETURNING id`,
      [randomUUID(), id.workspace, id.project, sku, ean],
    );
  await assert.rejects(insertMaster(" Same-SKU "), {
    code: "23505",
    message: "INVENTORY_SKU_CONFLICT",
  });
  await assert.rejects(insertMaster("NEW-INVALID-EAN", "00123456"), {
    code: "23514",
    message: "INVENTORY_GTIN_INVALID",
  });
  await insertMaster("NEW-VALID-EAN", "00123457");
  await assert.rejects(insertMaster("ANOTHER-EAN", "00000000123457"), {
    code: "23505",
    message: "INVENTORY_IDENTIFIER_CONFLICT",
  });
  const contender = new Client({ connectionString: appUrl.toString() });
  await contender.connect();
  try {
    await setScope(contender);
    const writes = await Promise.allSettled([
      insertMaster("RACE-SKU"),
      insertMaster(" race-sku ", null, contender),
    ]);
    assert.equal(
      writes.filter((write) => write.status === "fulfilled").length,
      1,
    );
    const rejected = writes.find((write) => write.status === "rejected");
    assert.equal(rejected?.reason.code, "23505");
    assert.equal(rejected?.reason.message, "INVENTORY_SKU_CONFLICT");
  } finally {
    await contender.end();
  }
  assert.equal(
    (
      await app.query(
        `UPDATE "InventoryArticle" SET name='Renamed historical item' WHERE id=$1 RETURNING ean`,
        [northArticle],
      )
    ).rows[0].ean,
    "00123456",
  );
  await assert.rejects(
    app.query(`UPDATE "InventoryArticle" SET unit='kg' WHERE id=$1`, [
      northArticle,
    ]),
    { code: "23514", message: "INVENTORY_IDENTITY_IMMUTABLE" },
  );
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
    "Historical article UUIDs and all stock, reservation, offer, order, delivery, invoice and shipping snapshots remained intact. The scoped read-only preflight found one normalized SKU group with different units, one normalized GTIN group, two invalid GTIN check digits and two leading-zero GTINs. The identity guards rejected new collisions, including competing inserts, and invalid writes. The old-binary insert and tenant-scoped reads passed.",
  );
} finally {
  if (appConnected) await app.end();
  if (migrationConnected) await migrator.end();
  if (created) await admin.query(`DROP DATABASE "${database}"`);
  await admin.end();
}
