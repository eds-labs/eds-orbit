/** AP01.6a compatibility and lock rehearsal against synthetic AP01.5c history. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

assert(
  loadWorktreeTestEnv(process.env.ORBIT_TRADE_SET_HISTORY_TEST_ENV)?.startsWith(
    "orbit_test_",
  ),
  "A separate worktree database is required",
);
const target = "orbit_test_trade_set_history_" + randomBytes(6).toString("hex");
const url = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
assert.equal(url.username, "orbit_migrator");
url.pathname = "/postgres";
const admin = new Client({ connectionString: url.toString() });
url.pathname = "/" + target;
const database = new Client({ connectionString: url.toString() });
const blocker = new Client({ connectionString: url.toString() });

const migrationDir = "packages/db/prisma/migrations";
const migrationName = "202612030001_inventory_trade_sets";
const readMigration = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
const migration = readMigration(migrationName);
assert.match(migration.trimEnd(), /\bCOMMIT;$/);
const unfinishedMigration = migration.replace(/\bCOMMIT;\s*$/, "");
const legacyFingerprint = readFileSync(
  "scripts/inventory-trade-set-fingerprint.sql",
  "utf8",
);

const ids = Array.from(
  { length: 24 },
  (_, i) => "4aba0000-0000-4000-8000-" + (i + 1).toString(16).padStart(12, "0"),
);
const [
  workspace,
  project,
  article,
  stock,
  movement,
  counterparty,
  company,
  offer,
  order,
  line,
  delivery,
  shipment,
  issuer,
  invoice,
  file,
  category,
  otherOffer,
  accountingInvoice,
  setArticle,
  definition,
  setVersion,
  component,
  bundleOffer,
  rejectedStock,
] = ids;

async function insertHistory() {
  await database.query('INSERT INTO "Workspace" (id,name) VALUES ($1,$2)', [
    workspace,
    "AP01.5c fixture",
  ]);
  await database.query(
    'INSERT INTO "Project" (id,"workspaceId",name) VALUES ($1,$2,$3)',
    [project, workspace, "AP01.5c fixture"],
  );
  await database.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    [workspace, project],
  );
  await database.query(
    `INSERT INTO "InventoryUnit" ("workspaceId","projectId",code,label,dimension,"factorNumerator","factorDenominator") VALUES ($1,$2,'piece','Piece','count','1','1')`,
    [workspace, project],
  );
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,"baseUnitCode") VALUES ($3,$1,$2,'HIST-SET-PART','Historical product','piece','piece')`,
    [workspace, project, article],
  );
  await database.query(
    `INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,'Historical category')`,
    [workspace, project, category],
  );
  await database.query(
    `INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary") VALUES ($1,$2,$3,$4,true)`,
    [workspace, project, article, category],
  );
  await database.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved) VALUES ($3,$1,$2,$4,'HIST-SET-PART','Historical product','piece','North',12,3)`,
    [workspace, project, stock, article],
  );
  await database.query(
    `INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash") VALUES ($3,$1,$2,$4,'historical-reservation','reserve',0,3,'Historical reservation','fixture')`,
    [workspace, project, movement, stock],
  );
  await database.query(
    `INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains") VALUES ($3,$1,$2,'Historical partner','historical partner',ARRAY['customer'],ARRAY[]::text[])`,
    [workspace, project, counterparty],
  );
  await database.query(
    `INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId") VALUES ($3,$1,$2,'historical-company','Historical company',$4)`,
    [workspace, project, company, counterparty],
  );
  await insertLegacyOffer(offer!, "historical-offer");
  await database.query(
    `INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey") VALUES ($3,$1,$2,$4,'historical-order')`,
    [workspace, project, order, offer],
  );
  await database.query(
    `INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","itemId",position,quantity,reserved,delivered,"unitNet","taxBasisPoints",description) VALUES ($3,$1,$2,$4,$5,1,6,3,3,'1.25',1900,'Historical line')`,
    [workspace, project, line, order, stock],
  );
  await database.query(
    `INSERT INTO "FinanceDelivery" (id,"workspaceId","projectId","orderId","externalKey","requestHash","deliveredOn",lines) VALUES ($3,$1,$2,$4,'historical-delivery','fixture','2026-12-02',$5)`,
    [
      workspace,
      project,
      delivery,
      order,
      JSON.stringify([{ orderLineId: line, quantity: 3 }]),
    ],
  );
  await database.query(
    `INSERT INTO "FinanceShipment" (id,"workspaceId","projectId","deliveryId","companyId","externalKey","requestHash",carrier,service,parcel,lines,"providerReference") VALUES ($3,$1,$2,$4,$5,'historical-shipment','fixture','manual','standard','{}',$6,'fixture-provider')`,
    [
      workspace,
      project,
      shipment,
      delivery,
      company,
      JSON.stringify([{ orderLineId: line, quantity: 3 }]),
    ],
  );
  await database.query(
    `INSERT INTO "FinanceIssuerRelease" (id,"workspaceId","projectId","profileVersion",snapshot,"approvedBy") VALUES ($3,$1,$2,1,'{}','fixture')`,
    [workspace, project, issuer],
  );
  await database.query(
    `INSERT INTO "FinanceInvoice" (id,"workspaceId","projectId",kind,direction,"counterpartyId",number,"issueDate",currency,"netMicros","taxMicros","totalMicros") VALUES ($3,$1,$2,'invoice','receivable',$4,'HIST-0001','2026-12-02','EUR',3750000,712500,4462500)`,
    [workspace, project, accountingInvoice, counterparty],
  );
  const pdf = Buffer.from("%PDF-1.0 historical fixture");
  await database.query(
    `INSERT INTO "FinanceIssuedInvoice" (id,"workspaceId","projectId","deliveryId","issuerReleaseId","invoiceId",number,snapshot,pdf,sha256) VALUES ($3,$1,$2,$4,$5,$6,'HIST-0001','{}',$7,$8)`,
    [
      workspace,
      project,
      invoice,
      delivery,
      issuer,
      accountingInvoice,
      pdf,
      createHash("sha256").update(pdf).digest("hex"),
    ],
  );
  const fileData = Buffer.from("historical encrypted storage fixture");
  const fileKey = "projects/" + project + "/fixture/historical-file";
  await database.query(
    `INSERT INTO "File" (id,"workspaceId","projectId","moduleId",key,name,mime,size,sha256,encryption,"createdBy") VALUES ($3,$1,$2,'inventory',$4,'fixture.pdf','application/pdf',$5,$6,'fixture','fixture')`,
    [
      workspace,
      project,
      file,
      fileKey,
      fileData.length,
      createHash("sha256").update(fileData).digest("hex"),
    ],
  );
  await database.query(
    'INSERT INTO "FileBlob" (key,"workspaceId","projectId",data) VALUES ($3,$1,$2,$4)',
    [workspace, project, fileKey, fileData],
  );
}

async function insertLegacyOffer(id: string, key: string) {
  await database.query(
    `INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot) VALUES ($3,$1,$2,$4,1,$5,$6)`,
    [
      workspace,
      project,
      id,
      company,
      key,
      { lines: [{ itemId: stock, quantity: 6, unitNet: "1.25" }] },
    ],
  );
}

/** The previous image may continue regular transactions, but cannot take on new set obligations. */
async function verifySetWriteBoundaries() {
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,"baseUnitCode","articleType","stockMode","purchasingEnabled") VALUES ($3,$1,$2,'HIST-TEST-SET','Set test','piece','piece','bundle','none',false)`,
    [workspace, project, setArticle],
  );
  await database.query(
    `INSERT INTO "InventorySetDefinition" (id,"workspaceId","projectId","articleId","createdBy") VALUES ($3,$1,$2,$4,'fixture')`,
    [workspace, project, definition, setArticle],
  );
  await database.query(
    `INSERT INTO "InventorySetVersion" (id,"workspaceId","projectId","articleId","definitionId",version,"createdBy","updatedBy") VALUES ($3,$1,$2,$4,$5,1,'fixture','fixture')`,
    [workspace, project, setVersion, setArticle, definition],
  );
  await database.query(
    `INSERT INTO "InventorySetComponent" (id,"workspaceId","projectId","setArticleId","versionId","articleId",quantity,"unitCode","baseUnitCode","quantityPerSet","sortOrder") VALUES ($3,$1,$2,$4,$5,$6,'2','piece','piece',2,0)`,
    [workspace, project, component, setArticle, setVersion, article],
  );
  await database.query(
    `UPDATE "InventorySetVersion" SET "validFrom"=CURRENT_DATE,"activatedAt"=CURRENT_TIMESTAMP,"activatedBy"='fixture' WHERE id=$1`,
    [setVersion],
  );
  await assert.rejects(
    database.query('DELETE FROM "InventorySetComponent" WHERE id=$1', [
      component,
    ]),
    { code: "23514", message: "INVENTORY_BOM_IMMUTABLE" },
  );
  await assert.rejects(
    database.query('UPDATE "InventorySetVersion" SET revision=2 WHERE id=$1', [
      setVersion,
    ]),
    { code: "23514", message: "INVENTORY_BOM_IMMUTABLE" },
  );
  await assert.rejects(
    database.query(
      `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location) VALUES ($3,$1,$2,$4,'HIST-TEST-SET','Set test','piece','North')`,
      [workspace, project, rejectedStock, setArticle],
    ),
    { code: "23514", message: "INVENTORY_BUNDLE_PHYSICAL_POSITION" },
  );
  await database.query(
    `INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot,"setSnapshots") VALUES ($3,$1,$2,$4,1,'set-offer','{}','[]')`,
    [workspace, project, bundleOffer, company],
  );
  await assert.rejects(
    database.query(
      'UPDATE "FinanceSaleOffer" SET "acceptedAt"=CURRENT_TIMESTAMP WHERE id=$1',
      [bundleOffer],
    ),
    { code: "23514", message: "SALE_BUNDLE_RUNTIME_REQUIRED" },
  );
}

async function fingerprint() {
  const result = await database.query(legacyFingerprint);
  const statements = Array.isArray(result) ? result : [result];
  return statements.find((entry) => entry.command === "SELECT")?.rows;
}

let created = false;
let blockerConnected = false;
let databaseConnected = false;

await admin.connect();
try {
  await admin.query(
    'CREATE DATABASE "' + target + '" OWNER orbit_migrator TEMPLATE template0',
  );
  created = true;
  await database.connect();
  databaseConnected = true;
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migrationName)) {
    await database.query(readMigration(name));
  }
  await insertHistory();
  const before = await fingerprint();
  assert(
    before && before.length >= 13,
    "Representative history must exist before the migration",
  );
  await blocker.connect();
  blockerConnected = true;
  await blocker.query(
    'BEGIN; LOCK TABLE "FinanceSaleLine" IN ACCESS SHARE MODE',
  );
  const shortLockProbe = migration.replace(
    /SET LOCAL lock_timeout = '[^']+';/,
    "SET LOCAL lock_timeout = '125ms';",
  );
  assert.notEqual(
    shortLockProbe,
    migration,
    "Migration must set its DDL lock budget",
  );
  const waitingSince = performance.now();
  await assert.rejects(database.query(shortLockProbe), { code: "55P03" });
  const contentionMilliseconds = performance.now() - waitingSince;
  await database.query("ROLLBACK");
  await blocker.query("ROLLBACK");
  assert.deepEqual(
    await fingerprint(),
    before,
    "Canceled DDL must preserve the baseline rows and bytes",
  );
  assert.equal(
    (
      await database.query(
        `SELECT to_regclass('"InventorySetVersion"') AS version`,
      )
    ).rows[0].version,
    null,
  );

  const started = performance.now();
  await database.query(unfinishedMigration);
  const migrationMilliseconds = performance.now() - started;
  const { rows: locks } = await database.query(`
    SELECT c.relname AS relation, l.mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
    WHERE l.pid=pg_backend_pid() AND l.granted AND c.relname IN
    ('InventoryArticle','InventoryVariant','FinanceStockItem','FinanceSaleOffer','FinanceSaleLine')
    ORDER BY c.relname,l.mode`);
  for (const relation of [
    "InventoryArticle",
    "FinanceSaleOffer",
    "FinanceSaleLine",
  ]) {
    assert(
      locks.some(
        (lock) =>
          lock.relation === relation && lock.mode === "AccessExclusiveLock",
      ),
    );
  }
  await database.query("COMMIT");
  assert.deepEqual(
    await fingerprint(),
    before,
    "Migration must preserve historical rows and file bytes",
  );
  const { rows: nullable } = await database.query(`
    SELECT
      (SELECT count(*)::int FROM "FinanceSaleOffer" WHERE "setSnapshots" IS NOT NULL) AS offers,
      (SELECT count(*)::int FROM "FinanceSaleLine" WHERE "setVersionId" IS NOT NULL OR "setSnapshot" IS NOT NULL) AS lines`);
  assert.deepEqual(nullable, [{ offers: 0, lines: 0 }]);
  await insertLegacyOffer(otherOffer!, "legacy-writer-after-migration");
  assert.equal(
    (
      await database.query(
        'UPDATE "FinanceSaleLine" SET reserved=2 WHERE id=$1',
        [line],
      )
    ).rowCount,
    1,
  );
  await verifySetWriteBoundaries();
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
  if (blockerConnected) await blocker.end();
  if (databaseConnected) await database.end();
  if (created) await admin.query('DROP DATABASE "' + target + '" WITH (FORCE)');
  await admin.end();
}
