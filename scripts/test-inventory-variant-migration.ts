import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.5b with representative AP01.5a data in a disposable local database. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database = "orbit_test_variant_history_" + process.pid + "_" + Date.now();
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
const rival = new Client({ connectionString: appUrl.toString() });
const auth = new Client({ connectionString: authUrl.toString() });
const migration = "202612020006_inventory_variants";
const migrationDir = "packages/db/prisma/migrations";
const own = [uuid(1), uuid(2)];
const foreign = [own[0]!, uuid(3)];
const elsewhere = [uuid(4), uuid(5)];

function uuid(number: number) {
  return "10000000-0000-4000-8000-" + number.toString(16).padStart(12, "0");
}

const article = uuid(10);
const candidate = uuid(11);
const secondCandidate = uuid(12);
const archivedCandidate = uuid(13);
const foreignArticle = uuid(14);
const category = uuid(20);
const attributeGroup = uuid(30);
const foreignAttributeGroup = uuid(31);
const axisColor = uuid(32);
const axisSize = uuid(33);
const unusedText = uuid(34);
const inactiveAxis = uuid(35);
const foreignAxis = uuid(36);
const unusedSingle = uuid(37);
const red = uuid(40);
const blue = uuid(41);
const small = uuid(42);
const large = uuid(43);
const unknownOption = uuid(44);
const foreignOption = uuid(45);
const value = uuid(46);
const categoryRule = uuid(47);
const merchGroup = uuid(50);
const tag = uuid(51);
const stock = uuid(52);
const movement = uuid(53);
const partner = uuid(54);
const company = uuid(55);
const offer = uuid(56);
const order = uuid(57);
const line = uuid(58);
const otherGroup = uuid(70);
const group = uuid(71);

type Fixture = readonly [
  table: string,
  sql: string,
  values: readonly unknown[],
];
const historyRows: Fixture[] = [
  [
    "Workspace",
    "INSERT INTO \"Workspace\" (id,name) VALUES ($1,'Prior workspace'),($2,'Foreign workspace')",
    [own[0], elsewhere[0]],
  ],
  [
    "Project",
    "INSERT INTO \"Project\" (id,\"workspaceId\",name) VALUES ($2,$1,'Prior project'),($3,$1,'Second project'),($5,$4,'Foreign project')",
    [...own, foreign[1], ...elsewhere],
  ],
  [
    "InventoryUnit",
    "INSERT INTO \"InventoryUnit\" (\"workspaceId\",\"projectId\",code,label,dimension,\"factorNumerator\",\"factorDenominator\") VALUES ($1,$2,'piece','Piece','count','1','1'),($1,$3,'piece','Piece','count','1','1')",
    [...own, foreign[1]],
  ],
  [
    "InventoryItemGroup",
    'INSERT INTO "InventoryItemGroup" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Prior merchandise group\')',
    [...own, merchGroup],
  ],
  [
    "ErpTag",
    "INSERT INTO \"ErpTag\" (id,\"workspaceId\",\"projectId\",domain,name,color) VALUES ($3,$1,$2,'inventory.article','Prior tag','blue')",
    [...own, tag],
  ],
  [
    "InventoryArticle",
    "INSERT INTO \"InventoryArticle\" (id,\"workspaceId\",\"projectId\",sku,name,unit,\"baseUnitCode\",\"itemGroupId\") VALUES ($3,$1,$2,'HISTORY','Prior article','piece','piece',$7),($4,$1,$2,'SKU-1','Candidate article 1','piece','piece',NULL),($5,$1,$2,'SKU-2','Candidate article 2','piece','piece',NULL),($6,$1,$2,'SKU-3','Candidate article 3','piece','piece',NULL)",
    [
      ...own,
      article,
      candidate,
      secondCandidate,
      archivedCandidate,
      merchGroup,
    ],
  ],
  [
    "InventoryArticleTag",
    'INSERT INTO "InventoryArticleTag" ("workspaceId","projectId","articleId","tagId") VALUES ($1,$2,$3,$4)',
    [...own, article, tag],
  ],
  [
    "InventoryCategory",
    'INSERT INTO "InventoryCategory" (id,"workspaceId","projectId",name) VALUES ($3,$1,$2,\'Prior category\')',
    [...own, category],
  ],
  [
    "InventoryArticleCategory",
    'INSERT INTO "InventoryArticleCategory" ("workspaceId","projectId","articleId","categoryId","isPrimary") VALUES ($1,$2,$3,$4,true)',
    [...own, article, category],
  ],
  [
    "InventoryAttributeGroup",
    "INSERT INTO \"InventoryAttributeGroup\" (id,\"workspaceId\",\"projectId\",code,name) VALUES ($4,$1,$2,'AXES','Prior attributes'),($5,$1,$3,'AXES','Foreign attributes')",
    [...own, foreign[1], attributeGroup, foreignAttributeGroup],
  ],
  [
    "InventoryAttributeDefinition",
    "INSERT INTO \"InventoryAttributeDefinition\" (id,\"workspaceId\",\"projectId\",\"groupId\",code,name,kind,\"variantAxis\",active) VALUES ($6,$1,$2,$4,'COLOR','Color','single',true,true),($7,$1,$2,$4,'SIZE','Size','single',true,true),($8,$1,$2,$4,'TEXT','Text','text',true,true),($9,$1,$2,$4,'ARCHIVED','Archived','single',true,false),($10,$1,$3,$5,'FOREIGN','Foreign axis','single',true,true),($11,$1,$2,$4,'UNFLAGGED','Unflagged','single',false,true)",
    [
      ...own,
      foreign[1],
      attributeGroup,
      foreignAttributeGroup,
      axisColor,
      axisSize,
      unusedText,
      inactiveAxis,
      foreignAxis,
      unusedSingle,
    ],
  ],
  [
    "InventoryAttributeOption",
    "INSERT INTO \"InventoryAttributeOption\" (id,\"workspaceId\",\"projectId\",\"definitionId\",code,name) VALUES ($7,$1,$2,$4,'RED','Red'),($8,$1,$2,$4,'BLUE','Blue'),($9,$1,$2,$5,'SMALL','Small'),($10,$1,$2,$5,'LARGE','Large'),($11,$1,$3,$6,'FOREIGN','Foreign option')",
    [
      ...own,
      foreign[1],
      axisColor,
      axisSize,
      foreignAxis,
      red,
      blue,
      small,
      large,
      foreignOption,
    ],
  ],
  [
    "InventoryCategoryAttribute",
    'INSERT INTO "InventoryCategoryAttribute" (id,"workspaceId","projectId","categoryId","definitionId",required,inherit,"defaultValue") VALUES ($3,$1,$2,$4,$5,true,true,$6)',
    [
      ...own,
      categoryRule,
      category,
      axisColor,
      { kind: "single", optionIds: [red] },
    ],
  ],
  [
    "InventoryArticleAttribute",
    'INSERT INTO "InventoryArticleAttribute" (id,"workspaceId","projectId","articleId","definitionId",kind) VALUES ($3,$1,$2,$4,$5,\'single\')',
    [...own, value, article, axisColor],
  ],
  [
    "InventoryArticleAttributeOption",
    'INSERT INTO "InventoryArticleAttributeOption" ("workspaceId","projectId","valueId","definitionId","optionId",kind) VALUES ($1,$2,$3,$4,$5,\'single\')',
    [...own, value, axisColor, red],
  ],
  [
    "FinanceStockItem",
    'INSERT INTO "FinanceStockItem" (id,"workspaceId","projectId","articleId",sku,variant,unit,location,"onHand",reserved) VALUES ($3,$1,$2,$4,\'HISTORY\',\'Prior article\',\'piece\',\'north\',12,3)',
    [...own, stock, article],
  ],
  [
    "FinanceStockMovement",
    'INSERT INTO "FinanceStockMovement" (id,"workspaceId","projectId","itemId","externalKey",kind,delta,"reservedDelta",reason,"requestHash") VALUES ($3,$1,$2,$4,\'prior-receipt\',\'receipt\',12,0,\'Prior receipt\',\'synthetic\')',
    [...own, movement, stock],
  ],
  [
    "FinanceCounterparty",
    'INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains") VALUES ($3,$1,$2,\'Prior partner\',\'prior partner\',ARRAY[\'customer\'],ARRAY[]::text[])',
    [...own, partner],
  ],
  [
    "CrmCompany",
    'INSERT INTO "CrmCompany" (id,"workspaceId","projectId","externalKey",name,"counterpartyId") VALUES ($3,$1,$2,\'prior-company\',\'Prior company\',$4)',
    [...own, company, partner],
  ],
  [
    "FinanceSaleOffer",
    'INSERT INTO "FinanceSaleOffer" (id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot) VALUES ($3,$1,$2,$4,1,\'prior-offer\',$5)',
    [...own, offer, company, { lines: [{ itemId: stock, unitNet: "1.25" }] }],
  ],
  [
    "FinanceSaleOrder",
    'INSERT INTO "FinanceSaleOrder" (id,"workspaceId","projectId","offerId","externalKey") VALUES ($3,$1,$2,$4,\'prior-order\')',
    [...own, order, offer],
  ],
  [
    "FinanceSaleLine",
    'INSERT INTO "FinanceSaleLine" (id,"workspaceId","projectId","orderId","itemId",position,quantity,"unitNet","taxBasisPoints",description) VALUES ($3,$1,$2,$4,$5,1,3,\'1.25\',1900,\'Prior sales line\')',
    [...own, line, order, stock],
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

const variantTables = ["InventoryVariantGroup", "InventoryVariant"];
const setScope = (client: Client, scope: string[] = own) =>
  client.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    scope,
  );

const addGroup = (
  client: Client,
  id: string,
  axes: readonly (string | null)[],
  scope: string[] = own,
  code = "SHIRT",
  baseUnitCode = "piece",
) =>
  client.query(
    'INSERT INTO "InventoryVariantGroup" (id,"workspaceId","projectId",code,name,"baseUnitCode","axisIds") VALUES ($3,$1,$2,$4,\'T-shirt\',$5,$6)',
    [...scope, id, code, baseUnitCode, axes],
  );
const addChild = (
  client: Client,
  articleId: string,
  options: readonly (string | null)[],
  groupId = group,
  scope: string[] = own,
) =>
  client.query(
    'INSERT INTO "InventoryVariant" ("workspaceId","projectId","groupId","articleId","optionIds") VALUES ($1,$2,$3,$4,$5)',
    [...scope, groupId, articleId, options],
  );

const tablesProtected = (client: Client) =>
  client.query(
    "SELECT count(*)::int AS protected FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity AND relforcerowsecurity",
    [variantTables],
  );
const visibleVariants = (client: Client) =>
  client.query(
    'SELECT "articleId","optionIds" FROM "InventoryVariant" ORDER BY "articleId"',
  );

let created = false;
const connected: Client[] = [];
await admin.connect();
try {
  await admin.query(
    'CREATE DATABASE "' +
      database +
      '" OWNER orbit_migrator TEMPLATE template0',
  );
  created = true;
  await migrator.connect();
  connected.push(migrator);
  const migrationSql = (name: string) =>
    readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migration))
    await migrator.query(migrationSql(name));

  await setScope(migrator);
  for (const [, sql, params] of historyRows)
    await migrator.query(sql, [...params]);
  await setScope(migrator, foreign);
  await migrator.query(
    "INSERT INTO \"InventoryArticle\" (id,\"workspaceId\",\"projectId\",sku,name,unit,\"baseUnitCode\") VALUES ($3,$1,$2,'SKU-2','Foreign article','piece','piece')",
    [...foreign, foreignArticle],
  );
  await setScope(migrator);
  const before = await snapshot();
  await migrator.query(migrationSql(migration));
  assert.deepEqual(
    await snapshot(),
    before,
    "AP01.5a data must remain unchanged",
  );
  assert.equal(
    (await tablesProtected(migrator)).rows[0].protected,
    variantTables.length,
  );
  for (const table of variantTables)
    assert.equal(
      (await migrator.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );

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
  for (const client of [app, rival, auth]) {
    await client.connect();
    connected.push(client);
    await setScope(client);
  }
  for (const table of variantTables)
    await assert.rejects(auth.query('SELECT * FROM "' + table + '"'), {
      code: "42501",
    });

  const axesError = {
    code: "23514",
    constraint: "INVENTORY_VARIANT_AXES_INVALID",
  };
  for (const axes of [
    [],
    [null],
    [axisSize, axisColor],
    [axisColor, axisColor],
    [unusedText],
    [inactiveAxis],
    [foreignAxis],
    [unusedSingle],
    [axisColor, axisSize, unusedText, inactiveAxis, foreignAxis, unusedSingle],
  ])
    await assert.rejects(addGroup(app, group, axes), axesError);
  await assert.rejects(
    app.query(
      'INSERT INTO "InventoryVariantGroup" (id,"workspaceId","projectId",code,name,"baseUnitCode","axisIds") VALUES ($3,$1,$2,\'SHIRT\',\'Shifted array\',\'piece\',($4::text)::uuid[])',
      [...own, group, "[0:1]={" + axisColor + "," + axisSize + "}"],
    ),
    axesError,
  );
  await assert.rejects(
    addGroup(app, group, [axisColor, axisSize], own, "SHIRT", "absent"),
    {
      code: "23503",
      constraint: "inv_variant_group_unit_fkey",
    },
  );
  await addGroup(app, group, [axisColor, axisSize]);
  await assert.rejects(addGroup(app, uuid(72), [axisColor]), {
    code: "23505",
    constraint: "INVENTORY_VARIANT_GROUP_CODE_CONFLICT",
  });
  assert.equal(
    (await app.query('SELECT id FROM "InventoryArticle" WHERE id=$1', [group]))
      .rowCount,
    0,
  );
  await assert.rejects(
    migrator.query(
      'UPDATE "InventoryVariantGroup" SET "axisIds"=$1 WHERE id=$2',
      [[axisColor], group],
    ),
    { code: "23514", constraint: "INVENTORY_VARIANT_GROUP_IDENTITY_IMMUTABLE" },
  );

  const optionsError = {
    code: "23514",
    constraint: "INVENTORY_VARIANT_OPTIONS_INVALID",
  };
  for (const options of [
    [],
    [red],
    [small, red],
    [red, red],
    [red, null],
    [red, foreignOption],
    [red, unknownOption],
  ])
    await assert.rejects(addChild(app, candidate, options), optionsError);
  await assert.rejects(addChild(app, foreignArticle, [red, small]), {
    code: "23503",
    constraint: "inv_variant_article_fkey",
  });

  await setScope(app, foreign);
  await addGroup(app, otherGroup, [foreignAxis], foreign);
  await assert.rejects(
    addChild(app, foreignArticle, [foreignOption], group, foreign),
    {
      code: "23503",
      constraint: "inv_variant_group_fkey",
    },
  );
  await addChild(app, foreignArticle, [foreignOption], otherGroup, foreign);
  await setScope(app);
  assert.equal((await visibleVariants(app)).rowCount, 0);
  assert.equal(
    (
      await app.query('SELECT id FROM "InventoryVariantGroup" WHERE id=$1', [
        otherGroup,
      ])
    ).rowCount,
    0,
  );

  const competitors = await Promise.allSettled([
    addChild(app, candidate, [red, small]),
    addChild(rival, secondCandidate, [red, small]),
  ]);
  assert.equal(
    competitors.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  const loser = competitors.find(({ status }) => status === "rejected");
  assert(loser?.status === "rejected");
  assert.equal(loser.reason.code, "23505");
  assert.equal(
    loser.reason.constraint,
    "INVENTORY_VARIANT_COMBINATION_CONFLICT",
  );
  const winner = (await visibleVariants(app)).rows[0];
  assert.deepEqual(winner.optionIds, [red, small]);

  await assert.rejects(
    app.query(
      'UPDATE "InventoryVariant" SET "optionIds"=$1 WHERE "articleId"=$2',
      [[blue, large], winner.articleId],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    app.query('DELETE FROM "InventoryVariant" WHERE "articleId"=$1', [
      winner.articleId,
    ]),
    { code: "42501" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryAttributeDefinition" SET "variantAxis"=false WHERE id=$1',
      [axisSize],
    ),
    { code: "23514", constraint: "INVENTORY_VARIANT_AXIS_IN_USE" },
  );
  await assert.rejects(
    app.query(
      "UPDATE \"InventoryAttributeDefinition\" SET kind='multi' WHERE id=$1",
      [axisSize],
    ),
    { code: "23514", constraint: "INVENTORY_VARIANT_AXIS_IN_USE" },
  );
  await app.query(
    'UPDATE "InventoryAttributeOption" SET active=false WHERE id=$1',
    [red],
  );
  await assert.rejects(
    addChild(app, archivedCandidate, [red, large]),
    optionsError,
  );
  await app.query(
    'UPDATE "InventoryAttributeDefinition" SET active=false WHERE id=$1',
    [axisSize],
  );
  await assert.rejects(
    addChild(app, archivedCandidate, [blue, large]),
    optionsError,
  );
  await app.query(
    'UPDATE "InventoryVariantGroup" SET active=false,version=version+1 WHERE id=$1',
    [group],
  );
  await assert.rejects(addChild(app, archivedCandidate, [blue, large]), {
    code: "23514",
    constraint: "INVENTORY_VARIANT_GROUP_INACTIVE",
  });
  assert.deepEqual((await visibleVariants(app)).rows, [winner]);

  await setScope(app, ["", ""]);
  for (const table of variantTables)
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );
  await setScope(app, elsewhere);
  for (const table of variantTables)
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );

  await migrator.query('DELETE FROM "Project" WHERE id=$1', [own[1]]);
  for (const table of variantTables)
    assert.equal(
      (
        await migrator.query(
          'SELECT * FROM "' + table + '" WHERE "projectId"=$1',
          [own[1]],
        )
      ).rowCount,
      0,
    );
  await setScope(app, foreign);
  assert.deepEqual((await visibleVariants(app)).rows, [
    { articleId: foreignArticle, optionIds: [foreignOption] },
  ]);
  console.log(
    "AP01.5b preserved " +
      historyRows.length +
      " populated AP01.5a tables. Canonical and concurrent uniqueness, scoped identities, archived choices, forced RLS, least privilege and project cleanup passed.",
  );
} finally {
  for (const client of connected.reverse()) await client.end();
  if (created)
    await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)');
  await admin.end();
}
