import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.3 against synthetic AP01.2 history in a disposable local database. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database = `orbit_test_maker_history_${process.pid}_${Date.now()}`;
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
const auth = new Client({ connectionString: authUrl.toString() });
const migration = "202612020003_inventory_manufacturers_brands";
const migrationDir = "packages/db/prisma/migrations";
const sql = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");

const ids = {
  workspace: randomUUID(),
  project: randomUUID(),
  otherWorkspace: randomUUID(),
  otherProject: randomUUID(),
  party: randomUUID(),
  owner: randomUUID(),
  otherParty: randomUUID(),
  company: randomUUID(),
  contact: randomUUID(),
  article: randomUUID(),
  secondArticle: randomUUID(),
  stock: randomUUID(),
  movement: randomUUID(),
  category: randomUUID(),
  offer: randomUUID(),
  file: randomUUID(),
  otherFile: randomUUID(),
  maker: randomUUID(),
  otherMaker: randomUUID(),
  brand: randomUUID(),
  otherBrand: randomUUID(),
  address: randomUUID(),
  approvedContact: randomUUID(),
  document: randomUUID(),
};
const own = [ids.workspace, ids.project];
const foreign = [ids.otherWorkspace, ids.otherProject];
const setScope = (client: Client, scope = own) =>
  client.query(
    "SELECT set_config('app.workspace_id',$1,false), set_config('app.project_id',$2,false)",
    scope,
  );

async function snapshot() {
  const tables = [
    "FinanceCounterparty",
    "CrmCompany",
    "CrmContact",
    "InventoryArticle",
    "FinanceStockItem",
    "FinanceStockMovement",
    "InventoryCategory",
    "InventoryArticleCategory",
    "FinanceSaleOffer",
    "File",
  ];
  const records = [];
  for (const table of tables) {
    const { rows } = await migrator.query(
      `SELECT to_jsonb(row) - $1::text[] AS record FROM "${table}" row ORDER BY record`,
      [
        table === "InventoryArticle"
          ? ["manufacturerId", "brandId", "manufacturerPartNumber"]
          : [],
      ],
    );
    records.push(rows);
  }
  return records;
}

async function preflight(client: Client) {
  const result: unknown = await client.query(
    readFileSync("scripts/inventory-manufacturer-preflight.sql", "utf8"),
  );
  assert(Array.isArray(result));
  const select = result.find((entry) => entry.command === "SELECT");
  assert(typeof select?.rows[0]?.jsonb_pretty === "string");
  return JSON.parse(select.rows[0].jsonb_pretty);
}

let created = false;
let migrationConnected = false;
let appConnected = false;
let authConnected = false;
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
    `INSERT INTO "Workspace" (id,name) VALUES ($1,'Maker history A'), ($2,'Maker history B')`,
    [ids.workspace, ids.otherWorkspace],
  );
  await migrator.query(
    `INSERT INTO "Project" (id,"workspaceId",name) VALUES ($2,$1,'Maker history A'), ($4,$3,'Maker history B')`,
    [...own, ...foreign],
  );
  await setScope(migrator);
  await migrator.query(
    `INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"taxId","emailDomains")
      VALUES ($3,$1,$2,'History Partners GmbH','historypartners',ARRAY['customer','supplier'],'TEST-VAT',ARRAY['customer.example']),
             ($4,$1,$2,'History Partners Ltd','historypartners',ARRAY[]::text[],NULL,ARRAY[]::text[]),
             ($7,$5,$6,'History Partners GmbH','historypartners',ARRAY[]::text[],NULL,ARRAY[]::text[])`,
    [...own, ids.party, ids.owner, ...foreign, ids.otherParty],
  );
  await migrator.query(
    `INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId")
      VALUES ($3,$1,$2,'private-history','Preserve private CRM company',$4)`,
    [...own, ids.company, ids.party],
  );
  await migrator.query(
    `INSERT INTO "CrmContact" (id,"workspaceId","projectId","companyId",name,email)
      VALUES ($3,$1,$2,$4,'Preserve private CRM contact','person@example.test')`,
    [...own, ids.contact, ids.company],
  );
  await migrator.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,ean)
      VALUES ($3,$1,$2,'HIST-MAKER-A','Historical article A','piece','0123456789012'),
             ($4,$1,$2,'HIST-MAKER-B','Historical article B','piece',NULL)`,
    [...own, ids.article, ids.secondArticle],
  );
  await migrator.query(
    `INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,'Historical taxonomy')`,
    [...own, ids.category],
  );
  await migrator.query(
    `INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary")
      VALUES ($1,$2,$3,$4,true)`,
    [...own, ids.article, ids.category],
  );
  await migrator.query(
    `INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved)
      VALUES ($3,$1,$2,$4,'HIST-MAKER-A','Historical article A','piece','west',12,3)`,
    [...own, ids.stock, ids.article],
  );
  await migrator.query(
    `INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash")
      VALUES ($3,$1,$2,$4,'old-receipt','receipt',12,0,'Historical receipt','receipt-hash')`,
    [...own, ids.movement, ids.stock],
  );
  await migrator.query(
    `INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot)
      VALUES ($3,$1,$2,$4,1,'historic-offer',$5)`,
    [
      ...own,
      ids.offer,
      ids.company,
      JSON.stringify({
        currency: "EUR",
        lines: [{ itemId: ids.stock, quantity: 3, unitNet: "1.25" }],
      }),
    ],
  );
  const seedFile = (fileId: string, scope: string[]) =>
    migrator.query(
      `INSERT INTO "File" (id,"workspaceId","projectId","moduleId",key,name,mime,size,sha256,encryption,"createdBy")
      VALUES ($3,$1,$2,'inventory',$4,'test-metadata.png','image/png',0,$5,'fixture','synthetic')`,
      [
        ...scope,
        fileId,
        `projects/${scope[1]}/inventory/${fileId}`,
        "0".repeat(64),
      ],
    );
  await seedFile(ids.file, own);
  await seedFile(ids.otherFile, foreign);

  const before = await snapshot();
  const preflightBefore = await preflight(migrator);
  assert.deepEqual(preflightBefore.partners, {
    total: 3,
    withCustomerRole: 1,
    withSupplierRole: 1,
    withBothRoles: 1,
    normalizedNameCandidateGroups: 1,
    outsideProjectScope: 0,
  });
  assert.equal(preflightBefore.inventory.primaryCategories, 1);
  assert.equal(preflightBefore.files.inventoryActive, 2);
  assert.deepEqual(preflightBefore.shape, {
    sharedAddressPresent: false,
    sharedContactPresent: false,
    manufacturerPresent: false,
    brandPresent: false,
  });
  await migrator.query(sql(migration));
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await preflight(migrator), {
    ...preflightBefore,
    shape: {
      sharedAddressPresent: true,
      sharedContactPresent: true,
      manufacturerPresent: true,
      brandPresent: true,
    },
  });
  assert.equal(
    (
      await migrator.query(
        'SELECT id FROM "InventoryArticle" WHERE "manufacturerId" IS NOT NULL OR "brandId" IS NOT NULL OR "manufacturerPartNumber" IS NOT NULL',
      )
    ).rowCount,
    0,
  );

  // Preserve the AP01.3 verification boundary above and bring the scratch
  // database forward before exercising current grants and role checks.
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
  await auth.connect();
  authConnected = true;
  assert.equal(
    (await app.query('SELECT id FROM "InventoryManufacturer"')).rowCount,
    0,
  );
  await assert.rejects(preflight(app), { code: "42501" });
  await app.query("ROLLBACK");
  await setScope(app);
  await setScope(auth);
  await assert.rejects(auth.query('SELECT id FROM "InventoryManufacturer"'), {
    code: "42501",
  });
  const registerMaker = (makerId: string, partyId: string, scope = own) =>
    app.query(
      `INSERT INTO "InventoryManufacturer" (id,"workspaceId","projectId","partnerId") VALUES ($3,$1,$2,$4)`,
      [...scope, makerId, partyId],
    );
  await registerMaker(ids.maker, ids.party);
  await assert.rejects(registerMaker(randomUUID(), ids.party), {
    code: "23505",
  });
  await assert.rejects(registerMaker(randomUUID(), ids.otherParty), {
    code: "23503",
  });
  await assert.rejects(
    app.query('UPDATE "InventoryManufacturer" SET "partnerId"=$1 WHERE id=$2', [
      ids.owner,
      ids.maker,
    ]),
    { code: "42501" },
  );
  await app.query(
    `INSERT INTO "BusinessPartnerAddress" (id,"workspaceId","projectId","partnerId",street,"postalCode",city,"countryCode")
      VALUES ($3,$1,$2,$4,'Teststraße','01234','Teststadt','DE')`,
    [...own, ids.address, ids.party],
  );
  const preferred = (id: string) =>
    app.query(
      `INSERT INTO "BusinessPartnerContact" (id,"workspaceId","projectId","partnerId",kind,email,preferred)
      VALUES ($3,$1,$2,$4,'support','support@example.test',true)`,
      [...own, id, ids.party],
    );
  await preferred(ids.approvedContact);
  await assert.rejects(preferred(randomUUID()), { code: "23505" });
  const registerBrand = (
    brandId: string,
    name: string,
    partnerId: string,
    scope = own,
  ) =>
    app.query(
      `INSERT INTO "InventoryBrand" (id,"workspaceId","projectId",name,"ownerPartnerId") VALUES ($3,$1,$2,$4,$5)`,
      [...scope, brandId, name, partnerId],
    );
  await registerBrand(ids.brand, "Historical Brand", ids.owner);
  await assert.rejects(
    registerBrand(randomUUID(), "  HISTORICAL Brand ", ids.party),
    { code: "23505" },
  );

  await setScope(app, foreign);
  await registerMaker(ids.otherMaker, ids.otherParty, foreign);
  await registerBrand(
    ids.otherBrand,
    "Historical Brand",
    ids.otherParty,
    foreign,
  );
  assert.deepEqual(
    (await app.query('SELECT id FROM "InventoryManufacturer"')).rows,
    [{ id: ids.otherMaker }],
  );
  await setScope(app);
  const linkBrand = (brandId: string) =>
    app.query(
      `INSERT INTO "InventoryManufacturerBrand" ("workspaceId","projectId","manufacturerId","brandId") VALUES ($1,$2,$3,$4)`,
      [...own, ids.maker, brandId],
    );
  await linkBrand(ids.brand);
  await assert.rejects(linkBrand(ids.brand), { code: "23505" });
  await assert.rejects(linkBrand(ids.otherBrand), { code: "23503" });
  await assert.rejects(
    app.query(
      'UPDATE "InventoryManufacturer" SET "logoFileId"=$1 WHERE id=$2',
      [ids.otherFile, ids.maker],
    ),
    { code: "23503" },
  );
  await app.query(
    'UPDATE "InventoryManufacturer" SET "logoFileId"=$1 WHERE id=$2',
    [ids.file, ids.maker],
  );
  const attach = (fileId: string, dates: [string, string]) =>
    app.query(
      `INSERT INTO "InventoryManufacturerDocument" (id,"workspaceId","projectId","manufacturerId","fileId",kind,label,"validFrom","validUntil")
      VALUES ($3,$1,$2,$4,$5,'warranty','Historical warranty',$6,$7)`,
      [...own, ids.document, ids.maker, fileId, ...dates],
    );
  await assert.rejects(attach(ids.otherFile, ["2026-01-01", "2026-12-31"]), {
    code: "23503",
  });
  await assert.rejects(attach(ids.file, ["2026-12-31", "2026-01-01"]), {
    code: "23514",
  });
  await attach(ids.file, ["2026-01-01", "2026-12-31"]);
  await assert.rejects(
    app.query('UPDATE "InventoryArticle" SET "manufacturerId"=$1 WHERE id=$2', [
      ids.otherMaker,
      ids.article,
    ]),
    { code: "23503" },
  );
  const mpn = "00-är/#+01";
  await app.query(
    'UPDATE "InventoryArticle" SET "manufacturerId"=$1,"brandId"=$2,"manufacturerPartNumber"=$3 WHERE id IN ($4,$5)',
    [ids.maker, ids.brand, mpn, ids.article, ids.secondArticle],
  );
  await app.query(
    'UPDATE "InventoryManufacturer" SET active=false WHERE id=$1',
    [ids.maker],
  );
  assert.equal(
    (
      await app.query(
        'SELECT id FROM "InventoryArticle" WHERE "manufacturerId"=$1 AND "manufacturerPartNumber"=$2',
        [ids.maker, mpn],
      )
    ).rowCount,
    2,
  );
  assert.deepEqual(
    (
      await app.query('SELECT roles FROM "FinanceCounterparty" WHERE id=$1', [
        ids.party,
      ])
    ).rows,
    [{ roles: ["customer", "supplier"] }],
  );
  // File retention and cleanup use the Platform row. Deletion frees only the owned metadata.
  await migrator.query('DELETE FROM "File" WHERE id=$1', [ids.file]);
  assert.deepEqual(
    (
      await app.query(
        'SELECT "logoFileId" FROM "InventoryManufacturer" WHERE id=$1',
        [ids.maker],
      )
    ).rows,
    [{ logoFileId: null }],
  );
  assert.equal(
    (await app.query('SELECT id FROM "InventoryManufacturerDocument"'))
      .rowCount,
    0,
  );
  // Ownership cascades remain possible for an authorized whole-project removal.
  await migrator.query('DELETE FROM "Project" WHERE id=$1', [ids.project]);
  assert.equal(
    (await app.query('SELECT id FROM "InventoryManufacturer"')).rowCount,
    0,
  );

  console.log(
    "Historical partners, CRM, article keys, category primary flags, stock, documents and file references were preserved. Scoped maker and owner links, ambiguous textual MPN, contact constraints, file deletion semantics, role grants and project cascades passed.",
  );
} finally {
  if (appConnected) await app.end();
  if (authConnected) await auth.end();
  if (migrationConnected) await migrator.end();
  if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  await admin.end();
}
