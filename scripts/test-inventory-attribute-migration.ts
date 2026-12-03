import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.5a with representative AP01.4 data in a disposable local database. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database =
  "orbit_test_attributes_history_" + process.pid + "_" + Date.now();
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
const migration = "202612020005_inventory_attributes";
const migrationDir = "packages/db/prisma/migrations";
const own = [randomUUID(), randomUUID()];
const foreign = [randomUUID(), randomUUID()];
const ids = {
  article: randomUUID(),
  category: randomUUID(),
  party: randomUUID(),
  company: randomUUID(),
  group: randomUUID(),
  tag: randomUUID(),
  maker: randomUUID(),
  brand: randomUUID(),
  stock: randomUUID(),
  movement: randomUUID(),
  offer: randomUUID(),
  order: randomUUID(),
  line: randomUUID(),
  attributeGroup: randomUUID(),
  foreignAttributeGroup: randomUUID(),
  optionFirst: randomUUID(),
  optionSecond: randomUUID(),
  optionFromMulti: randomUUID(),
};
const setScope = (client: Client, scope: string[] = own) =>
  client.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    scope,
  );

type Fixture = readonly [
  table: string,
  sql: string,
  params: readonly unknown[],
];
const historyRows: Fixture[] = [
  [
    "Workspace",
    "INSERT INTO \"Workspace\" (id,name) VALUES ($1,'Prior workspace'),($2,'Foreign workspace')",
    [own[0], foreign[0]],
  ],
  [
    "Project",
    "INSERT INTO \"Project\" (id,\"workspaceId\",name) VALUES ($2,$1,'Prior project'),($4,$3,'Foreign project')",
    [...own, ...foreign],
  ],
  [
    "FinanceCounterparty",
    'INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains") VALUES ($3,$1,$2,\'Prior partner\',\'prior partner\',ARRAY[\'customer\'],ARRAY[]::text[])',
    [...own, ids.party],
  ],
  [
    "CrmCompany",
    'INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId") VALUES ($3,$1,$2,\'prior-company\',\'Prior company\',$4)',
    [...own, ids.company, ids.party],
  ],
  [
    "InventoryManufacturer",
    'INSERT INTO "InventoryManufacturer" (id,"workspaceId","projectId","partnerId") VALUES ($3,$1,$2,$4)',
    [...own, ids.maker, ids.party],
  ],
  [
    "InventoryBrand",
    'INSERT INTO "InventoryBrand" (id,"workspaceId","projectId",name,"ownerPartnerId") VALUES ($3,$1,$2,\'Prior brand\',$4)',
    [...own, ids.brand, ids.party],
  ],
  [
    "InventoryManufacturerBrand",
    'INSERT INTO "InventoryManufacturerBrand" ("workspaceId","projectId","manufacturerId","brandId") VALUES ($1,$2,$3,$4)',
    [...own, ids.maker, ids.brand],
  ],
  [
    "InventoryUnit",
    "INSERT INTO \"InventoryUnit\" (\"workspaceId\",\"projectId\",code,label,dimension,\"factorNumerator\",\"factorDenominator\") VALUES ($1,$2,'piece','Piece','count','1','1')",
    own,
  ],
  [
    "InventoryItemGroup",
    'INSERT INTO "InventoryItemGroup" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Prior merchandise group\')',
    [...own, ids.group],
  ],
  [
    "ErpTag",
    "INSERT INTO \"ErpTag\" (id,\"workspaceId\",\"projectId\",domain,name,color) VALUES ($3,$1,$2,'inventory.article','Prior tag','blue')",
    [...own, ids.tag],
  ],
  [
    "InventoryArticle",
    'INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,ean,"baseUnitCode","manufacturerId","brandId","manufacturerPartNumber","itemGroupId") VALUES ($3,$1,$2,\'HIST-ATTR\',\'Prior article\',\'piece\',\'0123456789012\',\'piece\',$4,$5,\'00-HIST/02\',$6)',
    [...own, ids.article, ids.maker, ids.brand, ids.group],
  ],
  [
    "InventoryArticleTag",
    'INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId") VALUES ($1,$2,$3,$4)',
    [...own, ids.article, ids.tag],
  ],
  [
    "InventoryCategory",
    'INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Prior category\')',
    [...own, ids.category],
  ],
  [
    "InventoryArticleCategory",
    'INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary") VALUES ($1,$2,$3,$4,true)',
    [...own, ids.article, ids.category],
  ],
  [
    "FinanceStockItem",
    'INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved) VALUES ($3,$1,$2,$4,\'HIST-ATTR\',\'Prior article\',\'piece\',\'north\',12,3)',
    [...own, ids.stock, ids.article],
  ],
  [
    "FinanceStockMovement",
    'INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash") VALUES ($3,$1,$2,$4,\'prior-receipt\',\'receipt\',12,0,\'Prior receipt\',\'synthetic\')',
    [...own, ids.movement, ids.stock],
  ],
  [
    "FinanceSaleOffer",
    'INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot) VALUES ($3,$1,$2,$4,1,\'prior-offer\',$5)',
    [
      ...own,
      ids.offer,
      ids.company,
      { lines: [{ itemId: ids.stock, unitNet: "1.25" }] },
    ],
  ],
  [
    "FinanceSaleOrder",
    'INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey") VALUES ($3,$1,$2,$4,\'prior-order\')',
    [...own, ids.order, ids.offer],
  ],
  [
    "FinanceSaleLine",
    'INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","itemId",position,quantity,"unitNet","taxBasisPoints",description) VALUES ($3,$1,$2,$4,$5,1,3,\'1.25\',1900,\'Prior sales line\')',
    [...own, ids.line, ids.order, ids.stock],
  ],
];
async function snapshot() {
  const values = [];
  for (const [table] of historyRows) {
    const { rows } = await migrator.query(
      'SELECT to_jsonb(t) AS record FROM "' + table + '" t ORDER BY record',
    );
    assert(rows.length > 0, "Synthetic history must exercise " + table);
    values.push(rows);
  }
  return values;
}

const attributeTables = [
  "InventoryAttributeGroup",
  "InventoryAttributeDefinition",
  "InventoryAttributeOption",
  "InventoryCategoryAttribute",
  "InventoryArticleAttribute",
  "InventoryArticleAttributeOption",
];

const kinds = [
  "text",
  "multiline",
  "integer",
  "decimal",
  "boolean",
  "single",
  "multi",
  "measurement",
] as const;
type Kind = (typeof kinds)[number];
const definitions = new Map<Kind, string>(
  kinds.map((kind) => [kind, randomUUID()]),
);
const values = new Map<Kind, string>(kinds.map((kind) => [kind, randomUUID()]));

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
  const migrationSql = (name: string) =>
    readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migration))
    await migrator.query(migrationSql(name));

  await setScope(migrator);
  for (const [, sql, params] of historyRows)
    await migrator.query(sql, [...params]);
  const before = await snapshot();
  await migrator.query(migrationSql(migration));
  assert.deepEqual(
    await snapshot(),
    before,
    "AP01.4 data must remain unchanged",
  );

  const protectedTables = await migrator.query(
    "SELECT count(*)::integer AS protected FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity AND relforcerowsecurity",
    [attributeTables],
  );
  assert.equal(protectedTables.rows[0].protected, attributeTables.length);
  for (const table of attributeTables)
    assert.equal(
      (await migrator.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );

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
  for (const table of attributeTables)
    await assert.rejects(auth.query('SELECT * FROM "' + table + '"'), {
      code: "42501",
    });

  const addGroup = (scope: string[], id: string) =>
    app.query(
      'INSERT INTO "InventoryAttributeGroup" (id,"workspaceId","projectId",code,name,translations) VALUES ($3,$1,$2,\'TECH\',\'Technical properties\',$4)',
      [...scope, id, { de: { name: "Technische Daten" } }],
    );
  await setScope(app, foreign);
  await addGroup(foreign, ids.foreignAttributeGroup);
  await setScope(app);
  await addGroup(own, ids.attributeGroup);
  await assert.rejects(addGroup(own, randomUUID()), { code: "23505" });
  await assert.rejects(addGroup(foreign, randomUUID()), { code: "42501" });
  const addDefinition = (id: string, kind: Kind, group: string) =>
    app.query(
      'INSERT INTO "InventoryAttributeDefinition" (id,"workspaceId","projectId","groupId",code,name,kind,"unitCode") VALUES ($3,$1,$2,$4,$5,$6,$6,$7)',
      [
        ...own,
        id,
        group,
        kind.toUpperCase(),
        kind,
        kind === "measurement" ? "mm" : null,
      ],
    );
  await assert.rejects(
    addDefinition(randomUUID(), "text", ids.foreignAttributeGroup),
    { code: "23503" },
  );
  for (const kind of kinds)
    await addDefinition(definitions.get(kind)!, kind, ids.attributeGroup);
  await assert.rejects(
    addDefinition(randomUUID(), "text", ids.attributeGroup),
    { code: "23505" },
  );

  await app.query(
    'INSERT INTO "InventoryCategoryAttribute" (id,"workspaceId","projectId","categoryId","definitionId",required,inherit,"defaultValue") VALUES ($3,$1,$2,$4,$5,true,true,$6)',
    [
      ...own,
      randomUUID(),
      ids.category,
      definitions.get("boolean"),
      { kind: "boolean", boolean: false },
    ],
  );

  const data: Record<
    Kind,
    readonly [string | null, string | null, boolean | null, string | null]
  > = {
    text: ["", null, null, null],
    multiline: ["Layer 1\nLayer 2", null, null, null],
    integer: [null, "0.000000000000", null, null],
    decimal: [null, "10.123456789012", null, null],
    boolean: [null, null, false, null],
    single: [null, null, null, null],
    multi: [null, null, null, null],
    measurement: [null, "12.500000000000", null, "mm"],
  };
  const writeValue = (
    kind: Kind,
    id: string,
    definition: string,
    columns = data[kind],
  ) =>
    app.query(
      'INSERT INTO "InventoryArticleAttribute" (id,"workspaceId","projectId","articleId","definitionId",kind,"textValue","numericValue","booleanValue","unitCode") VALUES ($3,$1,$2,$4,$5,$6,$7,$8,$9,$10)',
      [...own, id, ids.article, definition, kind, ...columns],
    );
  await assert.rejects(
    writeValue("integer", randomUUID(), definitions.get("integer")!, [
      null,
      "0.5",
      null,
      null,
    ]),
    { code: "23514" },
  );
  await assert.rejects(
    writeValue("boolean", randomUUID(), definitions.get("text")!),
    { code: "23503" },
  );
  await assert.rejects(
    writeValue("measurement", randomUUID(), definitions.get("measurement")!, [
      null,
      "12.5",
      null,
      "kg",
    ]),
    { code: "23503" },
  );
  for (const kind of kinds)
    await writeValue(kind, values.get(kind)!, definitions.get(kind)!);
  const stored = await app.query(
    'SELECT kind,"textValue","numericValue"::text,"booleanValue","unitCode" FROM "InventoryArticleAttribute" WHERE "articleId"=$1 ORDER BY kind',
    [ids.article],
  );
  assert.deepEqual(
    stored.rows.map((row) => [
      row.kind,
      row.textValue,
      row.numericValue,
      row.booleanValue,
      row.unitCode,
    ]),
    Object.entries(data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([kind, columns]) => [kind, ...columns]),
  );
  await assert.rejects(
    app.query(
      "UPDATE \"InventoryAttributeDefinition\" SET kind='decimal' WHERE id=$1",
      [definitions.get("integer")],
    ),
    { code: "23503" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryAttributeDefinition" SET "unitCode"=\'cm\' WHERE id=$1',
      [definitions.get("measurement")],
    ),
    { code: "23503" },
  );

  const addOption = (kind: Kind, id: string, code: string) =>
    app.query(
      'INSERT INTO "InventoryAttributeOption" (id,"workspaceId","projectId","definitionId",code,name) VALUES ($3,$1,$2,$4,$5,$5)',
      [...own, id, definitions.get(kind), code],
    );
  await addOption("single", ids.optionFirst, "RED");
  await addOption("single", ids.optionSecond, "GREEN");
  await addOption("multi", ids.optionFromMulti, "RED");
  const selectOption = (option: string) =>
    app.query(
      'INSERT INTO "InventoryArticleAttributeOption" ("workspaceId","projectId","valueId","definitionId","optionId",kind) VALUES ($1,$2,$3,$4,$5,\'single\')',
      [...own, values.get("single"), definitions.get("single"), option],
    );
  await assert.rejects(selectOption(ids.optionFromMulti), { code: "23503" });
  await selectOption(ids.optionFirst);
  await assert.rejects(selectOption(ids.optionFirst), { code: "23505" });
  await assert.rejects(selectOption(ids.optionSecond), { code: "23505" });
  await app.query(
    'UPDATE "InventoryAttributeOption" SET active=false WHERE id=$1',
    [ids.optionFirst],
  );
  assert.equal(
    (await app.query('SELECT * FROM "InventoryArticleAttributeOption"'))
      .rowCount,
    1,
  );
  await assert.rejects(
    app.query('DELETE FROM "InventoryAttributeOption" WHERE id=$1', [
      ids.optionFirst,
    ]),
    { code: "42501" },
  );
  await assert.rejects(
    app.query(
      "UPDATE \"InventoryAttributeDefinition\" SET code='EDITED' WHERE id=$1",
      [definitions.get("decimal")],
    ),
    { code: "42501" },
  );

  await setScope(app, foreign);
  assert.equal(
    (await app.query('SELECT * FROM "InventoryArticleAttribute"')).rowCount,
    0,
  );
  assert.equal(
    (
      await app.query('SELECT * FROM "InventoryAttributeGroup" WHERE id=$1', [
        ids.attributeGroup,
      ])
    ).rowCount,
    0,
  );
  await setScope(app, ["", ""]);
  for (const table of attributeTables)
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );

  await migrator.query('DELETE FROM "Project" WHERE id=$1', [own[1]]);
  for (const table of attributeTables)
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
    "AP01.5a preserved " +
      historyRows.length +
      " populated AP01.4 tables. Typed values, exact decimals, scoped links, single-selection uniqueness, forced RLS, limited grants and project cleanup passed.",
  );
} finally {
  if (appConnected) await app.end();
  if (authConnected) await auth.end();
  if (migrationConnected) await migrator.end();
  if (created)
    await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
  await admin.end();
}
