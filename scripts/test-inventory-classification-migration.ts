import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.4 on a disposable local database with AP01.3 history. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database = `orbit_test_class_history_${process.pid}_${Date.now()}`;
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
const migration = "202612020004_inventory_classification";
const migrationDir = "packages/db/prisma/migrations";
const sql = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");

const ids = {
  article: randomUUID(),
  secondArticle: randomUUID(),
  category: randomUUID(),
  identifier: randomUUID(),
  party: randomUUID(),
  company: randomUUID(),
  contact: randomUUID(),
  address: randomUUID(),
  partnerContact: randomUUID(),
  maker: randomUUID(),
  brand: randomUUID(),
  file: randomUUID(),
  makerDocument: randomUUID(),
  clientDocument: randomUUID(),
  clientDocumentVersion: randomUUID(),
  stock: randomUUID(),
  movement: randomUUID(),
  offer: randomUUID(),
  order: randomUUID(),
  orderLine: randomUUID(),
  group: randomUUID(),
  secondGroup: randomUUID(),
  foreignGroup: randomUUID(),
  tag: randomUUID(),
  secondTag: randomUUID(),
  foreignTag: randomUUID(),
  customerTag: randomUUID(),
};
const own = [randomUUID(), randomUUID()];
const foreign = [randomUUID(), randomUUID()];
const tagDomain = "inventory.article";
const setScope = (client: Client, scope: string[] = own) =>
  client.query(
    "SELECT set_config('app.workspace_id',$1,false), set_config('app.project_id',$2,false)",
    scope,
  );

const historicalTables = [
  "Project",
  "InventoryArticle",
  "InventoryCategory",
  "InventoryArticleCategory",
  "InventoryUnit",
  "InventoryArticleUnit",
  "InventoryArticleIdentifier",
  "FinanceCounterparty",
  "CrmCompany",
  "CrmContact",
  "BusinessPartnerAddress",
  "BusinessPartnerContact",
  "InventoryManufacturer",
  "InventoryBrand",
  "InventoryManufacturerBrand",
  "InventoryManufacturerDocument",
  "File",
  "ClientDocument",
  "ClientDocumentVersion",
  "FinanceStockItem",
  "FinanceStockMovement",
  "FinanceSaleOffer",
  "FinanceSaleOrder",
  "FinanceSaleLine",
] as const;
const classificationTables = [
  "InventoryItemGroup",
  "ErpTag",
  "InventoryArticleTag",
] as const;

async function history() {
  const values = [];
  for (const table of historicalTables) {
    const { rows } = await migrator.query(
      'SELECT to_jsonb(history) - $1::text[] AS record FROM "' +
        table +
        '" history ORDER BY record',
      [["FinanceSaleOrder", "FinanceDelivery"].includes(table) ? ["itemGroupId", "destination"] : ["itemGroupId"]],
    );
    assert(rows.length > 0, "Synthetic history must exercise " + table);
    values.push(rows);
  }
  return values;
}

async function seedHistory() {
  await migrator.query(
    "INSERT INTO \"Workspace\" (id, name) VALUES ($1,'Classification A'), ($2,'Classification B')",
    [own[0], foreign[0]],
  );
  for (const project of [own, foreign])
    await migrator.query(
      'INSERT INTO "Project" (id,"workspaceId",name) VALUES ($2,$1,\'Classification project\')',
      project,
    );
  await setScope(migrator);
  await migrator.query(
    'INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains") VALUES ($3,$1,$2,\'Prior partner\',\'prior partner\',ARRAY[\'customer\',\'supplier\'],ARRAY[]::text[])',
    [...own, ids.party],
  );
  await migrator.query(
    'INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId") VALUES ($3,$1,$2,\'prior-company\',\'Prior company\',$4)',
    [...own, ids.company, ids.party],
  );
  await migrator.query(
    'INSERT INTO "CrmContact" (id,"workspaceId","projectId","companyId",name,email) VALUES ($3,$1,$2,$4,\'Prior contact\',\'contact@example.test\')',
    [...own, ids.contact, ids.company],
  );
  await migrator.query(
    'INSERT INTO "BusinessPartnerAddress" (id,"workspaceId","projectId","partnerId",street,"postalCode",city,"countryCode") VALUES ($3,$1,$2,$4,\'Prior street\',\'01234\',\'Prior city\',\'DE\')',
    [...own, ids.address, ids.party],
  );
  await migrator.query(
    'INSERT INTO "BusinessPartnerContact" (id,"workspaceId","projectId","partnerId",email) VALUES ($3,$1,$2,$4,\'support@example.test\')',
    [...own, ids.partnerContact, ids.party],
  );
  await migrator.query(
    "INSERT INTO \"File\" (id,\"workspaceId\",\"projectId\",\"moduleId\",key,name,mime,size,sha256,encryption,\"createdBy\") VALUES ($3,$1,$2,'inventory',$4,'prior.png','image/png',0,$5,'fixture','synthetic')",
    [
      ...own,
      ids.file,
      "projects/" + own[1] + "/inventory/" + ids.file,
      "0".repeat(64),
    ],
  );
  await migrator.query(
    'INSERT INTO "InventoryManufacturer" (id,"workspaceId","projectId","partnerId","logoFileId") VALUES ($3,$1,$2,$4,$5)',
    [...own, ids.maker, ids.party, ids.file],
  );
  await migrator.query(
    'INSERT INTO "InventoryBrand" (id,"workspaceId","projectId",name,"ownerPartnerId") VALUES ($3,$1,$2,\'Prior brand\',$4)',
    [...own, ids.brand, ids.party],
  );
  await migrator.query(
    'INSERT INTO "InventoryManufacturerBrand" ("workspaceId","projectId","manufacturerId","brandId") VALUES ($1,$2,$3,$4)',
    [...own, ids.maker, ids.brand],
  );
  await migrator.query(
    'INSERT INTO "InventoryManufacturerDocument" (id,"workspaceId","projectId","manufacturerId","fileId",kind,label) VALUES ($3,$1,$2,$4,$5,\'warranty\',\'Historical warranty\')',
    [...own, ids.makerDocument, ids.maker, ids.file],
  );
  await migrator.query(
    'INSERT INTO "ClientDocument" (id,"workspaceId","projectId","companyId",title,"createdBy") VALUES ($3,$1,$2,$4,\'Historical sales document\',\'synthetic\')',
    [...own, ids.clientDocument, ids.company],
  );
  await migrator.query(
    'INSERT INTO "ClientDocumentVersion" (id,"workspaceId","projectId","documentId",number,"fileId") VALUES ($3,$1,$2,$4,1,$5)',
    [...own, ids.clientDocumentVersion, ids.clientDocument, ids.file],
  );
  await migrator.query(
    "INSERT INTO \"InventoryUnit\" (\"workspaceId\",\"projectId\",code,label,dimension,\"factorNumerator\",\"factorDenominator\") VALUES ($1,$2,'piece','Piece','count','1','1'), ($1,$2,'pack','Pack','package',NULL,NULL)",
    own,
  );
  await migrator.query(
    "INSERT INTO \"InventoryArticle\" (id,\"workspaceId\",\"projectId\",sku,name,unit,ean,\"baseUnitCode\",\"manufacturerId\",\"brandId\",\"manufacturerPartNumber\") VALUES ($3,$1,$2,'HIST-CLASS-A','Historical article A','piece','0123456789012','piece',$4,$5,'00-HIST/01'), ($6,$1,$2,'HIST-CLASS-B','Historical article B','piece',NULL,'piece',NULL,NULL,NULL)",
    [...own, ids.article, ids.maker, ids.brand, ids.secondArticle],
  );
  await migrator.query(
    'INSERT INTO "InventoryArticleUnit" ("workspaceId","projectId","articleId","unitCode",roles,numerator,denominator) VALUES ($1,$2,$3,\'pack\',ARRAY[\'packaging\'],\'6\',\'1\')',
    [...own, ids.article],
  );
  await migrator.query(
    'INSERT INTO "InventoryArticleIdentifier" (id,"workspaceId","projectId","articleId",kind,value,"unitCode") VALUES ($3,$1,$2,$4,\'internal_barcode\',\'HIST-CLASS-PACK\',\'pack\')',
    [...own, ids.identifier, ids.article],
  );
  await migrator.query(
    'INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Historical category\')',
    [...own, ids.category],
  );
  await migrator.query(
    'INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary") VALUES ($1,$2,$3,$4,true)',
    [...own, ids.article, ids.category],
  );
  await migrator.query(
    'INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved) VALUES ($3,$1,$2,$4,\'HIST-CLASS-A\',\'Historical article A\',\'piece\',\'north\',12,3)',
    [...own, ids.stock, ids.article],
  );
  await migrator.query(
    'INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash") VALUES ($3,$1,$2,$4,\'historical-receipt\',\'receipt\',12,0,\'Historical receipt\',\'synthetic\')',
    [...own, ids.movement, ids.stock],
  );
  await migrator.query(
    'INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot) VALUES ($3,$1,$2,$4,1,\'prior-offer\',$5)',
    [
      ...own,
      ids.offer,
      ids.company,
      { lines: [{ itemId: ids.stock, unitNet: "1.25" }] },
    ],
  );
  await migrator.query(
    'INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey") VALUES ($3,$1,$2,$4,\'prior-order\')',
    [...own, ids.order, ids.offer],
  );
  await migrator.query(
    'INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","itemId",position,quantity,"unitNet","taxBasisPoints",description) VALUES ($3,$1,$2,$4,$5,1,3,\'1.25\',1900,\'Historical sales line\')',
    [...own, ids.orderLine, ids.order, ids.stock],
  );
}

let created = false;
let migrationConnected = false;
let appConnected = false;
let authConnected = false;
await admin.connect();
try {
  await admin.query(
    'CREATE DATABASE "' +
      database +
      '" OWNER orbit_migrator TEMPLATE template0',
  );
  created = true;
  await migrator.connect();
  migrationConnected = true;
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migration))
    await migrator.query(sql(name));
  await seedHistory();
  const before = await history();
  await migrator.query(sql(migration));
  assert.deepEqual(
    await history(),
    before,
    "AP01.3 history must remain byte-equivalent",
  );
  assert.deepEqual(
    (
      await migrator.query(
        "SELECT count(*)::integer AS protected FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity AND relforcerowsecurity",
        [classificationTables],
      )
    ).rows,
    [{ protected: classificationTables.length }],
  );
  for (const table of classificationTables)
    assert.equal(
      (await migrator.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );
  assert.equal(
    (
      await migrator.query(
        'SELECT id FROM "InventoryArticle" WHERE "itemGroupId" IS NULL',
      )
    ).rowCount,
    2,
  );

  // Keep the AP01.4 snapshot above separate from the current grants.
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

  const currentSchemaHistory = await history();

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
      stdio: "inherit",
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
  await setScope(auth);
  for (const table of classificationTables)
    await assert.rejects(auth.query('SELECT * FROM "' + table + '"'), {
      code: "42501",
    });

  const addGroup = (groupId: string, scope = own, number = "") =>
    app.query(
      'INSERT INTO "InventoryItemGroup" (id,"workspaceId","projectId","groupNumber",name) VALUES ($3,$1,$2,$4,\'Commercial class\') RETURNING "groupNumber",version',
      [...scope, groupId, number],
    );
  const addTag = (
    tagId: string,
    tagName: string,
    scope = own,
    color = "purple",
    domain = tagDomain,
    client = app,
  ) =>
    client.query(
      'INSERT INTO "ErpTag" (id,"workspaceId","projectId",domain,name,color) VALUES ($3,$1,$2,$4,$5,$6) RETURNING name,color',
      [...scope, tagId, domain, tagName, color],
    );
  const assignGroup = (articleId: string, groupId: string | null) =>
    app.query(
      'UPDATE "InventoryArticle" SET "itemGroupId"=$1 WHERE id=$2 RETURNING "itemGroupId"',
      [groupId, articleId],
    );
  const assignTag = (articleId: string, tagId: string) =>
    app.query(
      'INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId") VALUES ($1,$2,$3,$4)',
      [...own, articleId, tagId],
    );

  await setScope(app, foreign);
  assert.deepEqual((await addGroup(ids.foreignGroup, foreign)).rows, [
    { groupNumber: "WG-000001", version: 1 },
  ]);
  await addTag(ids.foreignTag, "Stock Review", foreign);
  await setScope(app);
  assert.deepEqual((await addGroup(ids.group)).rows, [
    { groupNumber: "WG-000001", version: 1 },
  ]);
  assert.deepEqual((await addGroup(ids.secondGroup)).rows, [
    { groupNumber: "WG-000002", version: 1 },
  ]);
  await assert.rejects(addGroup(randomUUID(), own, "WG-000001"), {
    code: "23505",
    constraint: "INVENTORY_ITEM_GROUP_NUMBER_CONFLICT",
  });
  const peer = new Client({ connectionString: appUrl.toString() });
  await peer.connect();
  try {
    await setScope(peer);
    const insertGroup =
      'INSERT INTO "InventoryItemGroup" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Concurrent group\') RETURNING "groupNumber"';
    const allocations = await Promise.all([
      app.query(insertGroup, [...own, randomUUID()]),
      peer.query(insertGroup, [...own, randomUUID()]),
    ]);
    assert.deepEqual(
      allocations.map(({ rows }) => rows[0].groupNumber).sort(),
      ["WG-000003", "WG-000004"],
    );
  } finally {
    await peer.end();
  }
  await assert.rejects(addGroup(randomUUID(), own, "invalid"), {
    code: "23514",
  });
  await assert.rejects(addGroup(randomUUID(), foreign), { code: "42501" });
  assert.equal(
    (
      await app.query('SELECT id FROM "InventoryItemGroup" WHERE id=$1', [
        ids.foreignGroup,
      ])
    ).rowCount,
    0,
  );
  await assert.rejects(assignGroup(ids.article, ids.foreignGroup), {
    code: "23503",
  });
  assert.deepEqual((await assignGroup(ids.article, ids.group)).rows, [
    { itemGroupId: ids.group },
  ]);
  assert.deepEqual((await assignGroup(ids.article, ids.secondGroup)).rows, [
    { itemGroupId: ids.secondGroup },
  ]);
  assert.deepEqual((await assignGroup(ids.article, null)).rows, [
    { itemGroupId: null },
  ]);
  await assignGroup(ids.article, ids.group);
  const archivedGroup = await app.query(
    'UPDATE "InventoryItemGroup" SET active=false,"groupNumber"=\'MANUAL-1\' WHERE id=$1 AND version=1 RETURNING version,"updatedAt" >= "createdAt" AS chronological',
    [ids.group],
  );
  assert.deepEqual(archivedGroup.rows, [{ version: 2, chronological: true }]);
  assert.deepEqual((await assignGroup(ids.article, ids.group)).rows, [
    { itemGroupId: ids.group },
  ]);
  await assert.rejects(assignGroup(ids.secondArticle, ids.group), {
    code: "23514",
    constraint: "INVENTORY_ITEM_GROUP_INACTIVE",
  });
  await assert.rejects(
    app.query('DELETE FROM "InventoryItemGroup" WHERE id=$1', [ids.group]),
    { code: "42501" },
  );
  await assert.rejects(
    app.query('UPDATE "InventoryItemGroup" SET version=4 WHERE id=$1', [
      ids.group,
    ]),
    { code: "42501" },
  );
  await assert.rejects(
    migrator.query('DELETE FROM "InventoryItemGroup" WHERE id=$1', [ids.group]),
    { code: "23503" },
  );

  assert.deepEqual((await addTag(ids.tag, " \tStock  \nReview  ")).rows, [
    { name: "Stock Review", color: "purple" },
  ]);
  await assert.rejects(addTag(randomUUID(), "  stock REVIEW"), {
    code: "23505",
    constraint: "ERP_TAG_NAME_CONFLICT",
  });
  await assert.rejects(addTag(randomUUID(), "No", own, "custom"), {
    code: "23514",
  });
  await assert.rejects(
    addTag(randomUUID(), "Stock Review", own, "blue", "crm.customer"),
    { code: "42501" },
  );
  await addTag(
    ids.customerTag,
    "Stock Review",
    own,
    "blue",
    "crm.customer",
    migrator,
  );
  await addTag(ids.secondTag, "Seasonal", own, "green");
  assert.equal(
    (
      await app.query('SELECT id FROM "ErpTag" WHERE id IN ($1,$2)', [
        ids.customerTag,
        ids.foreignTag,
      ])
    ).rowCount,
    0,
  );
  await assert.rejects(assignTag(ids.article, ids.customerTag), {
    code: "23503",
  });
  await assert.rejects(assignTag(ids.article, ids.foreignTag), {
    code: "23503",
  });
  await assert.rejects(
    app.query(
      'INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId",domain) VALUES ($1,$2,$3,$4,\'crm.customer\')',
      [...own, ids.article, ids.customerTag],
    ),
    { code: "23514" },
  );
  await assignTag(ids.article, ids.tag);
  await assignTag(ids.article, ids.secondTag);
  await assert.rejects(assignTag(ids.article, ids.tag), { code: "23505" });
  const archivedTag = await app.query(
    "UPDATE \"ErpTag\" SET name='Review',color='red',active=false WHERE id=$1 AND version=1 RETURNING version,color,name",
    [ids.tag],
  );
  assert.deepEqual(archivedTag.rows, [
    { version: 2, color: "red", name: "Review" },
  ]);
  assert.equal(
    (
      await app.query('SELECT id FROM "ErpTag" WHERE id=$1 AND NOT active', [
        ids.tag,
      ])
    ).rowCount,
    1,
  );
  assert.equal(
    (
      await app.query(
        'SELECT "tagId" FROM "InventoryArticleTag" WHERE "articleId"=$1',
        [ids.article],
      )
    ).rowCount,
    2,
  );
  assert.equal(
    (
      await app.query(
        'INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId") VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [...own, ids.article, ids.tag],
      )
    ).rowCount,
    0,
  );
  await assert.rejects(assignTag(ids.secondArticle, ids.tag), {
    code: "23514",
    constraint: "INVENTORY_ARTICLE_TAG_INACTIVE",
  });
  await assert.rejects(
    app.query('DELETE FROM "ErpTag" WHERE id=$1', [ids.tag]),
    { code: "42501" },
  );
  await assert.rejects(
    migrator.query('DELETE FROM "ErpTag" WHERE id=$1', [ids.tag]),
    { code: "23503" },
  );
  assert.equal(
    (
      await app.query(
        'DELETE FROM "InventoryArticleTag" WHERE "articleId"=$1 AND "tagId"=$2',
        [ids.article, ids.tag],
      )
    ).rowCount,
    1,
  );
  assert.deepEqual(
    (
      await app.query(
        'SELECT "tagId" FROM "InventoryArticleTag" WHERE "articleId"=$1',
        [ids.article],
      )
    ).rows,
    [{ tagId: ids.secondTag }],
  );

  assert.deepEqual(
    await history(),
    currentSchemaHistory,
    "Group and tag changes must leave historical article and sales data intact",
  );
  await app.query(
    "INSERT INTO \"InventoryArticle\" (id,\"workspaceId\",\"projectId\",sku,name,unit) VALUES ($3,$1,$2,'OLD-WRITER','Legacy insert','piece')",
    [...own, randomUUID()],
  );
  assert.equal(
    (
      await app.query(
        'SELECT id FROM "InventoryArticle" WHERE sku=$1 AND "itemGroupId" IS NULL',
        ["OLD-WRITER"],
      )
    ).rowCount,
    1,
  );
  await setScope(app, ["", ""]);
  for (const table of classificationTables)
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );
  await migrator.query('DELETE FROM "Project" WHERE id=$1', [own[1]]);
  for (const table of classificationTables)
    assert.equal(
      (
        await migrator.query(
          'SELECT * FROM "' + table + '" WHERE "projectId"=$1',
          [own[1]],
        )
      ).rowCount,
      0,
    );

  console.log(
    "AP01.4 preserved 24 seeded AP01.3 tables, including maker, brand, partner, files, stock, categories and sales. Concurrent numbering, tag normalization, namespace and project isolation, forced row security, archived assignments, grants, legacy inserts and project cleanup passed.",
  );
} finally {
  if (appConnected) await app.end();
  if (authConnected) await auth.end();
  if (migrationConnected) await migrator.end();
  if (created)
    await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
  await admin.end();
}
