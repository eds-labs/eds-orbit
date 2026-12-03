import { extendInventoryGrantProbe } from "./test-database.ts";
/** Rehearse AP01.4b against representative AP01.5b data in a disposable local database. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { loadWorktreeTestEnv } from "./test-database.ts";

if (!loadWorktreeTestEnv()?.startsWith("orbit_test_"))
  throw new Error("Worktree database required");

const database =
  "orbit_test_article_master_history_" + process.pid + "_" + Date.now();
const migration = "202612020007_inventory_article_master";
const migrationDir = "packages/db/prisma/migrations";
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

function uuid(number: number) {
  return "10000000-0000-4000-8000-" + number.toString(16).padStart(12, "0");
}

const own = { workspaceId: uuid(1), projectId: uuid(2) };
const neighbor = { workspaceId: own.workspaceId, projectId: uuid(3) };
const stockArticle = uuid(10);
const noPositionArticle = uuid(11);
const childArticle = uuid(12);
const neighborArticle = uuid(13);
const serviceArticle = uuid(14);
const unit = "piece";
const category = uuid(20);
const attributeGroup = uuid(30);
const axis = uuid(31);
const option = uuid(32);
const value = uuid(33);
const variantGroup = uuid(34);
const stock = uuid(40);
const movement = uuid(41);
const partner = uuid(50);
const company = uuid(51);
const offer = uuid(52);
const order = uuid(53);
const line = uuid(54);
const delivery = uuid(55);
const issuer = uuid(56);
const invoice = uuid(57);
const shipment = uuid(58);
const ownTax = uuid(60);
const neighborTax = uuid(61);

function quoteIdentifier(key: string) {
  assert(
    /^[A-Za-z][A-Za-z0-9]*$/.test(key),
    "Use a trusted fixture identifier",
  );
  return '"' + key + '"';
}

function insert(
  client: Client,
  table: string,
  fields: Record<string, unknown>,
) {
  const values = Object.values(fields);
  return client.query(
    "INSERT INTO " +
      quoteIdentifier(table) +
      " (" +
      Object.keys(fields).map(quoteIdentifier).join(",") +
      ") VALUES (" +
      values.map((_, index) => "$" + String(index + 1)).join(",") +
      ")",
    values,
  );
}

const trackedTables = new Set<string>();
async function seed(table: string, fields: Record<string, unknown>) {
  await insert(migrator, table, fields);
  trackedTables.add(table);
}

const scope = (client: Client, value = own) =>
  client.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    [value.workspaceId, value.projectId],
  );

async function seedHistory() {
  await seed("Workspace", { id: own.workspaceId, name: "Synthetic workspace" });
  await seed("Project", {
    id: own.projectId,
    workspaceId: own.workspaceId,
    name: "Main project",
  });
  await seed("Project", {
    id: neighbor.projectId,
    workspaceId: neighbor.workspaceId,
    name: "Sibling project",
  });

  await scope(migrator, neighbor);
  await seed("InventoryArticle", {
    ...neighbor,
    id: neighborArticle,
    sku: "PART",
    name: "Sibling article",
    unit,
  });
  await scope(migrator);
  await seed("InventoryUnit", {
    ...own,
    code: unit,
    label: "Piece",
    dimension: "count",
    factorNumerator: "1",
    factorDenominator: "1",
  });
  for (const [id, sku, name] of [
    [stockArticle, "PART", "Existing stocked article"],
    [noPositionArticle, "UNLOCATED", "Existing article without a position"],
    [childArticle, "CHILD", "Existing sellable variant"],
  ]) {
    await seed("InventoryArticle", {
      ...own,
      id,
      sku,
      name,
      unit,
      baseUnitCode: unit,
    });
  }
  await seed("InventoryCategory", {
    ...own,
    id: category,
    name: "Existing category",
  });
  await seed("InventoryArticleCategory", {
    ...own,
    articleId: stockArticle,
    categoryId: category,
    isPrimary: true,
  });
  await seed("InventoryAttributeGroup", {
    ...own,
    id: attributeGroup,
    code: "AXES",
    name: "Variant dimensions",
  });
  await seed("InventoryAttributeDefinition", {
    ...own,
    id: axis,
    groupId: attributeGroup,
    code: "SIZE",
    name: "Size",
    kind: "single",
    variantAxis: true,
  });
  await seed("InventoryAttributeOption", {
    ...own,
    id: option,
    definitionId: axis,
    code: "STANDARD",
    name: "Standard",
  });
  await seed("InventoryArticleAttribute", {
    ...own,
    id: value,
    articleId: childArticle,
    definitionId: axis,
    kind: "single",
  });
  await seed("InventoryArticleAttributeOption", {
    ...own,
    valueId: value,
    definitionId: axis,
    optionId: option,
    kind: "single",
  });
  await seed("InventoryVariantGroup", {
    ...own,
    id: variantGroup,
    code: "FAMILY",
    name: "Existing variant family",
    baseUnitCode: unit,
    axisIds: [axis],
  });
  await seed("InventoryVariant", {
    ...own,
    articleId: childArticle,
    groupId: variantGroup,
    optionIds: [option],
  });
  await seed("FinanceStockItem", {
    ...own,
    id: stock,
    articleId: stockArticle,
    sku: "PART",
    variant: "Existing stocked article",
    unit,
    location: "Warehouse",
    onHand: 12,
    reserved: 2,
  });
  await seed("FinanceStockMovement", {
    ...own,
    id: movement,
    itemId: stock,
    externalKey: "legacy-receipt",
    kind: "receipt",
    delta: 12,
    reservedDelta: 0,
    reason: "Historical receipt",
    requestHash: "synthetic",
  });

  await seed("FinanceCounterparty", {
    ...own,
    id: partner,
    name: "Existing customer",
    normalizedName: "existing customer",
    roles: ["customer"],
    emailDomains: [],
  });
  await seed("CrmCompany", {
    ...own,
    id: company,
    externalKey: "legacy-company",
    name: "Existing customer",
    counterpartyId: partner,
  });
  const historicalLine = {
    itemId: stock,
    unitNet: "1.25",
    taxBasisPoints: 1900,
  };
  await seed("FinanceSaleOffer", {
    ...own,
    id: offer,
    companyId: company,
    revision: 1,
    externalKey: "legacy-offer",
    snapshot: { lines: [historicalLine] },
  });
  await seed("FinanceSaleOrder", {
    ...own,
    id: order,
    offerId: offer,
    externalKey: "legacy-order",
  });
  await seed("FinanceSaleLine", {
    ...own,
    id: line,
    orderId: order,
    position: 1,
    quantity: 3,
    reserved: 2,
    delivered: 1,
    description: "Historical stock line",
    ...historicalLine,
  });
  const deliveryLines = JSON.stringify([
    { lineId: line, itemId: stock, quantity: 1 },
  ]);
  await seed("FinanceDelivery", {
    ...own,
    id: delivery,
    orderId: order,
    externalKey: "legacy-delivery",
    requestHash: "synthetic",
    deliveredOn: "2026-11-28",
    lines: deliveryLines,
  });
  await seed("FinanceIssuerRelease", {
    ...own,
    id: issuer,
    profileVersion: 1,
    snapshot: {},
    approvedBy: "synthetic",
  });
  await seed("FinanceIssuedInvoice", {
    ...own,
    id: invoice,
    deliveryId: delivery,
    issuerReleaseId: issuer,
    number: "HIST-INV",
    snapshot: { lines: [historicalLine] },
    pdf: Buffer.from("historical-invoice"),
    sha256: "a".repeat(64),
  });
  await seed("FinanceShipment", {
    ...own,
    id: shipment,
    deliveryId: delivery,
    companyId: company,
    externalKey: "legacy-shipment",
    requestHash: "synthetic",
    carrier: "dhl",
    service: "parcel",
    parcel: {},
    lines: deliveryLines,
    providerReference: "legacy-provider-reference",
  });
}

const articleMasterFields = [
  "articleType",
  "lifecycle",
  "salesEnabled",
  "purchasingEnabled",
  "stockMode",
  "releasedAt",
  "internalNote",
  "releaseDate",
  "discontinueDate",
  "successorArticleId",
  "originCountry",
  "customsCode",
  "customsSystem",
  "condition",
  "taxClassId",
];
async function snapshot(
  stage: "article-master" | "localized-content" = "article-master",
) {
  const rows = new Map<string, unknown[]>();
  for (const table of trackedTables) {
    const added =
      stage === "localized-content"
        ? ((
            {
              InventoryArticle: ["canonicalNameLanguage"],
              InventoryCategory: ["canonicalNameLanguage"],
              FinanceSaleOffer: ["requestHash"],
              FinanceSaleLine: ["articleName", "salesDescription"],
            } as Record<string, string[]>
          )[table] ?? [])
        : table === "InventoryArticle"
          ? articleMasterFields
          : table === "FinanceSaleLine"
            ? ["articleId"]
            : [];
    const result = await migrator.query(
      "SELECT to_jsonb(row) - $1::text[] AS record FROM " +
        quoteIdentifier(table) +
        " row ORDER BY record",
      [added],
    );
    assert(result.rows.length > 0, "Synthetic history must exercise " + table);
    rows.set(table, result.rows);
  }
  return rows;
}

const connect = async (client: Client) => {
  await client.connect();
  connected.push(client);
};
const connected: Client[] = [];
let created = false;
await admin.connect();
try {
  await admin.query(
    'CREATE DATABASE "' +
      database +
      '" OWNER orbit_migrator TEMPLATE template0',
  );
  created = true;
  await connect(migrator);
  const migrationSql = (name: string) =>
    readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
  for (const name of readdirSync(migrationDir)
    .sort()
    .filter((entry) => /^\d/.test(entry) && entry < migration))
    await migrator.query(migrationSql(name));

  await seedHistory();
  const before = await snapshot();
  await migrator.query(migrationSql(migration));
  assert.deepEqual(
    await snapshot(),
    before,
    "Historical AP01.5b identity, stock and Beleg snapshots",
  );

  const { rows: historicDefaults } = await migrator.query(
    'SELECT "articleType", lifecycle, "salesEnabled", "purchasingEnabled", "stockMode", condition, "releasedAt" FROM "InventoryArticle"',
  );
  for (const historic of historicDefaults)
    assert.deepEqual(historic, {
      articleType: "stock",
      lifecycle: "active",
      salesEnabled: true,
      purchasingEnabled: true,
      stockMode: "tracked",
      condition: "unknown",
      releasedAt: null,
    });
  const [{ articleId }] = (
    await migrator.query(
      'SELECT "articleId" FROM "FinanceSaleLine" WHERE id=$1',
      [line],
    )
  ).rows;
  assert.equal(articleId, null);
  assert.equal(
    (await migrator.query('SELECT count(*)::int AS count FROM "ErpTaxClass"'))
      .rows[0].count,
    0,
  );

  const beforeLocalizedContent = await snapshot("localized-content");
  await migrator.query(
    migrationSql("202612020008_inventory_localized_content"),
  );
  await migrator.query(
    migrationSql("202612020009_sales_localized_text_snapshots"),
  );
  assert.deepEqual(
    await snapshot("localized-content"),
    beforeLocalizedContent,
    "AP01.4c preserves all existing identity, stock and document data",
  );
  for (const table of ["InventoryArticleContent", "InventoryCategoryContent"]) {
    assert.equal(
      (await migrator.query("SELECT * FROM " + quoteIdentifier(table)))
        .rowCount,
      0,
      "The migration does not attribute historical names to a content language",
    );
  }
  for (const table of ["InventoryArticle", "InventoryCategory"]) {
    assert.equal(
      (
        await migrator.query(
          "SELECT id FROM " +
            quoteIdentifier(table) +
            ' WHERE "canonicalNameLanguage" IS NOT NULL',
        )
      ).rowCount,
      0,
    );
  }

  const enrichedLegacyRows = await migrator.query(
    'SELECT id FROM "FinanceSaleOffer" WHERE "requestHash" IS NOT NULL ' +
      'UNION ALL SELECT id FROM "FinanceSaleLine" WHERE "articleName" IS NOT NULL OR "salesDescription" IS NOT NULL',
  );
  assert.equal(
    enrichedLegacyRows.rowCount,
    0,
    "Historical Sales rows remain untagged",
  );

  const legacyMaker = uuid(90);
  const legacyBrand = uuid(91);
  const legacyFile = uuid(92);
  const legacyDocument = uuid(93);
  await insert(migrator, "File", {
    ...own,
    id: legacyFile,
    moduleId: "inventory",
    key: "historical-owned-media",
    name: "Original catalog.png",
    mime: "image/png",
    size: 12,
    sha256: "f".repeat(64),
    encryption: "fixture",
    createdBy: "past-user",
  });
  await insert(migrator, "InventoryManufacturer", {
    ...own,
    id: legacyMaker,
    partnerId: partner,
    logoFileId: legacyFile,
  });
  await insert(migrator, "InventoryBrand", {
    ...own,
    id: legacyBrand,
    name: "Original brand",
    logoFileId: legacyFile,
  });
  await insert(migrator, "InventoryManufacturerDocument", {
    ...own,
    id: legacyDocument,
    manufacturerId: legacyMaker,
    fileId: legacyFile,
    kind: "catalog",
    label: "Historical catalog",
    validFrom: "2020-01-01",
  });
  const retainedMediaTables = [
    "File",
    "InventoryManufacturer",
    "InventoryManufacturerDocument",
    "InventoryBrand",
  ];
  async function captureLegacyMedia() {
    const rows = [];
    for (const table of retainedMediaTables)
      rows.push(
        (
          await migrator.query(
            "SELECT * FROM " + quoteIdentifier(table) + " ORDER BY id",
          )
        ).rows,
      );
    return rows;
  }
  const originals = await captureLegacyMedia();
  await migrator.query(migrationSql("202612020010_inventory_media"));
  assert.deepEqual(await captureLegacyMedia(), originals);
  assert.deepEqual(
    (
      await migrator.query(`
      SELECT link.kind, link.role, link.visibility, version.title, version.number, version."fileId",
        version."distributionSafe", version."predecessorId"
      FROM "InventoryMediaAssignment" link
      JOIN "InventoryMediaAsset" asset ON asset.id = link."assetId"
      JOIN "InventoryMediaVersion" version ON version.id = asset."currentVersionId"
      ORDER BY link.kind, link.role
    `)
    ).rows,
    [
      {
        kind: "document",
        role: "catalog",
        visibility: "internal",
        title: "Historical catalog",
        number: 1,
        fileId: legacyFile,
        distributionSafe: false,
        predecessorId: null,
      },
      {
        kind: "image",
        role: "logo",
        visibility: "internal",
        title: null,
        number: 1,
        fileId: legacyFile,
        distributionSafe: false,
        predecessorId: null,
      },
      {
        kind: "image",
        role: "logo",
        visibility: "internal",
        title: null,
        number: 1,
        fileId: legacyFile,
        distributionSafe: false,
        predecessorId: null,
      },
    ],
  );

  const beforeVariantInheritance = await snapshot("localized-content");
  for (const variantMigration of [
    "202612020011_inventory_variant_attributes",
    "202612020012_inventory_variant_media",
    "202612020013_inventory_variant_content",
    "202612020014_inventory_variant_master",
  ])
    await migrator.query(migrationSql(variantMigration));

  assert.deepEqual(
    await snapshot("localized-content"),
    beforeVariantInheritance,
    "The four AP01.5c migrations preserve existing article, variant, stock and document history",
  );
  assert.deepEqual(await captureLegacyMedia(), originals);
  await migrator.query(migrationSql("202612030001_inventory_trade_sets"));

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
      stdio: "inherit",
      env: {
        ...process.env,
        MIGRATION_DATABASE_URL: migrationUrl.toString(),
        DATABASE_URL: appUrl.toString(),
        AUTH_DATABASE_URL: authUrl.toString(),
      },
    },
  );
  assert.equal(grants.status, 0, "Current least-privilege grants must apply");
  await connect(app);
  await connect(auth);
  await connect(rival);
  await scope(app);
  await assert.rejects(
    app.query('UPDATE "File" SET "deletedAt"=CURRENT_TIMESTAMP WHERE id=$1', [
      legacyFile,
    ]),
    { code: "23503", constraint: "inventory_media_version_file_active" },
  );
  await assert.rejects(
    app.query(
      `UPDATE "InventoryMediaVersion" SET label='changed' WHERE "fileId"=$1`,
      [legacyFile],
    ),
    { code: "42501" },
  );
  const groupImageAsset = uuid(94);
  const groupImageVersion = uuid(95);
  const groupImageAssignment = uuid(96);
  await insert(app, "InventoryMediaAsset", {
    ...own,
    id: groupImageAsset,
    kind: "image",
  });
  await insert(app, "InventoryMediaVersion", {
    ...own,
    id: groupImageVersion,
    fileId: legacyFile,
    assetId: groupImageAsset,
    number: 1,
    label: "Initial",
    createdBy: "past-user",
  });
  await app.query(
    'UPDATE "InventoryMediaAsset" SET "currentVersionId"=$1 WHERE id=$2',
    [groupImageVersion, groupImageAsset],
  );
  await insert(app, "InventoryMediaAssignment", {
    ...own,
    id: groupImageAssignment,
    assetId: groupImageAsset,
    kind: "image",
    role: "product",
    variantGroupId: variantGroup,
    ownerKind: "variant-groups",
  });
  await insert(app, "InventoryVariantOptionImage", {
    ...own,
    groupId: variantGroup,
    assignmentId: groupImageAssignment,
    definitionId: axis,
    optionId: option,
    preferredMain: true,
  });
  await insert(app, "InventoryVariantMediaExclusion", {
    ...own,
    groupId: variantGroup,
    articleId: childArticle,
    assignmentId: groupImageAssignment,
    sourceKind: "image",
  });
  await insert(app, "InventoryVariantMediaPreference", {
    ...own,
    groupId: variantGroup,
    articleId: childArticle,
    replaceGallery: true,
  });
  await insert(app, "InventoryVariantMediaGroupPreference", {
    ...own,
    groupId: variantGroup,
    axisPriority: [axis],
  });
  await assert.rejects(
    insert(app, "InventoryVariantMediaExclusion", {
      ...own,
      groupId: variantGroup,
      articleId: stockArticle,
      assignmentId: groupImageAssignment,
      sourceKind: "image",
    }),
    { code: "23503", constraint: "inv_variant_media_exclusion_article_fkey" },
  );
  await scope(app, neighbor);
  assert.equal(
    (await app.query('SELECT id FROM "InventoryMediaVersion"')).rowCount,
    0,
  );
  await app.query("RESET app.workspace_id; RESET app.project_id");

  for (const table of ["InventoryArticleContent", "InventoryCategoryContent"]) {
    await assert.rejects(
      auth.query("SELECT locale FROM " + quoteIdentifier(table)),
      { code: "42501" },
    );
    assert.equal(
      (await app.query("SELECT locale FROM " + quoteIdentifier(table)))
        .rowCount,
      0,
    );
  }
  await scope(app, neighbor);
  await insert(app, "InventoryArticleContent", {
    ...neighbor,
    articleId: neighborArticle,
    locale: "en",
    slug: "shared-slug",
  });
  await scope(app);
  await insert(app, "InventoryArticleContent", {
    ...own,
    articleId: stockArticle,
    locale: "en",
    slug: "shared-slug",
  });
  await insert(app, "InventoryCategoryContent", {
    ...own,
    categoryId: category,
    locale: "en",
    slug: "shared-slug",
  });
  await insert(app, "InventoryArticleContent", {
    ...own,
    articleId: noPositionArticle,
    locale: "en",
    slug: "",
  });
  await insert(app, "InventoryArticleContent", {
    ...own,
    articleId: childArticle,
    locale: "en",
    slug: "",
  });
  assert.equal(
    (await app.query('SELECT locale FROM "InventoryArticleContent"')).rowCount,
    3,
  );
  assert.equal(
    (await app.query('SELECT locale FROM "InventoryCategoryContent"')).rowCount,
    1,
  );
  await assert.rejects(
    insert(app, "InventoryArticleContent", {
      ...own,
      articleId: neighborArticle,
      locale: "en",
    }),
    { code: "23503", constraint: "inv_article_content_article_fkey" },
  );
  await assert.rejects(
    insert(app, "InventoryArticleContent", {
      ...neighbor,
      articleId: neighborArticle,
      locale: "de",
    }),
    { code: "42501" },
  );
  await assert.rejects(
    insert(app, "InventoryArticleContent", {
      ...own,
      articleId: noPositionArticle,
      locale: "de_DE",
    }),
    { code: "23514" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticleContent" SET slug=$1 WHERE "articleId"=$2',
      ["shared-slug", noPositionArticle],
    ),
    { code: "23505", constraint: "inv_article_content_slug_key" },
  );
  await assert.rejects(
    app.query('UPDATE "InventoryCategoryContent" SET locale=$1', ["de"]),
    { code: "42501" },
  );

  const [taxClass] = (
    await app.query(
      "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname='ErpTaxClass'",
    )
  ).rows;
  assert.deepEqual(taxClass, {
    relrowsecurity: true,
    relforcerowsecurity: true,
  });
  await assert.rejects(auth.query('SELECT id FROM "ErpTaxClass"'), {
    code: "42501",
  });
  await scope(app, neighbor);
  await insert(app, "ErpTaxClass", {
    ...neighbor,
    id: neighborTax,
    code: "STANDARD",
    name: "Sibling class",
  });
  await scope(app);
  await insert(app, "ErpTaxClass", {
    ...own,
    id: ownTax,
    code: "STANDARD",
    name: "Project class",
  });
  assert.deepEqual((await app.query('SELECT id FROM "ErpTaxClass"')).rows, [
    { id: ownTax },
  ]);
  await assert.rejects(
    insert(app, "ErpTaxClass", {
      ...own,
      id: uuid(62),
      code: "STANDARD",
      name: "Duplicate",
    }),
    { code: "23505", constraint: "ERP_TAX_CLASS_CODE_CONFLICT" },
  );
  await assert.rejects(
    app.query('UPDATE "ErpTaxClass" SET code=$1 WHERE id=$2', ["NEW", ownTax]),
    { code: "42501" },
  );
  await assert.rejects(
    app.query('DELETE FROM "ErpTaxClass" WHERE id=$1', [ownTax]),
    { code: "42501" },
  );
  await assert.rejects(
    app.query('UPDATE "InventoryArticle" SET "taxClassId"=$1 WHERE id=$2', [
      neighborTax,
      stockArticle,
    ]),
    { code: "23503", constraint: "inventory_article_tax_class_fkey" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticle" SET "successorArticleId"=$1 WHERE id=$2',
      [neighborArticle, stockArticle],
    ),
    { code: "23503", constraint: "inventory_article_successor_fkey" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticle" SET "successorArticleId"=id WHERE id=$1',
      [stockArticle],
    ),
    { code: "23514", constraint: "INVENTORY_SUCCESSOR_CYCLE" },
  );

  await scope(rival);
  await app.query("BEGIN");
  await app.query(
    'UPDATE "InventoryArticle" SET "successorArticleId"=$1 WHERE id=$2',
    [noPositionArticle, stockArticle],
  );
  const opposing = assert.rejects(
    rival.query(
      'UPDATE "InventoryArticle" SET "successorArticleId"=$1 WHERE id=$2',
      [stockArticle, noPositionArticle],
    ),
    { code: "23514", constraint: "INVENTORY_SUCCESSOR_CYCLE" },
  );
  let serialized = false;
  try {
    const pid = (rival as Client & { processID: number }).processID;
    for (let attempt = 0; attempt < 50; attempt++) {
      const probe = await migrator.query(
        "SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND pid=$1 AND NOT granted) AS waiting",
        [pid],
      );
      if (probe.rows[0].waiting) {
        serialized = true;
        break;
      }
      await delay(15);
    }
  } finally {
    await app.query("COMMIT");
    await opposing;
  }
  assert(
    serialized,
    "A competing successor update must wait for the scope lock",
  );

  const legacyNewArticle = uuid(15);
  await insert(app, "InventoryArticle", {
    ...own,
    id: legacyNewArticle,
    sku: "LEGACY-NEW",
    name: "Old client creation",
    unit,
  });
  assert.deepEqual(
    (
      await app.query(
        'SELECT lifecycle,"stockMode","releasedAt" FROM "InventoryArticle" WHERE id=$1',
        [legacyNewArticle],
      )
    ).rows,
    [{ lifecycle: "active", stockMode: "tracked", releasedAt: null }],
  );

  await assert.rejects(
    insert(app, "InventoryArticle", {
      ...own,
      id: serviceArticle,
      sku: "SERVICE",
      name: "Service",
      unit,
      articleType: "service",
    }),
    { code: "23514", constraint: "inventory_article_stock_mode_check" },
  );
  await assert.rejects(
    app.query(
      'UPDATE "InventoryArticle" SET "releaseDate"=$1,"discontinueDate"=$2 WHERE id=$3',
      ["2027-01-02", "2027-01-01", stockArticle],
    ),
    { code: "23514", constraint: "inventory_article_date_order_check" },
  );
  await assert.rejects(
    app.query('UPDATE "InventoryArticle" SET "articleType"=$1 WHERE id=$2', [
      "unsupported",
      stockArticle,
    ]),
    { code: "23514", constraint: "inventory_article_type_check" },
  );

  await insert(app, "InventoryArticle", {
    ...own,
    id: serviceArticle,
    sku: "SERVICE",
    name: "Service",
    unit,
    articleType: "service",
    lifecycle: "draft",
    stockMode: "none",
    salesEnabled: false,
    purchasingEnabled: true,
    taxClassId: ownTax,
    internalNote: "Internal only",
    originCountry: "DE",
    customsCode: "001234",
    customsSystem: "CN",
    releaseDate: "2027-02-01",
    discontinueDate: "2027-05-01",
    condition: "refurbished",
  });
  assert.deepEqual(
    (
      await app.query(
        'SELECT "customsCode","originCountry","releaseDate"::text AS "releaseDate" FROM "InventoryArticle" WHERE id=$1',
        [serviceArticle],
      )
    ).rows,
    [{ customsCode: "001234", originCountry: "DE", releaseDate: "2027-02-01" }],
  );

  await app.query(
    'UPDATE "InventoryArticle" SET lifecycle=$1,"releasedAt"=now(),"salesEnabled"=true WHERE id=$2',
    ["active", serviceArticle],
  );
  const newLine = {
    ...own,
    id: uuid(65),
    orderId: order,
    position: 2,
    quantity: 1,
    description: "Article-backed service",
    unitNet: "2.50",
    taxBasisPoints: 0,
  };
  await assert.rejects(
    insert(app, "FinanceSaleLine", {
      ...newLine,
      itemId: stock,
      articleId: serviceArticle,
    }),
    { code: "23514", constraint: "finance_sale_line_one_article_source_check" },
  );
  await assert.rejects(
    insert(app, "FinanceSaleLine", { ...newLine, articleId: neighborArticle }),
    { code: "23503", constraint: "finance_sale_line_article_fkey" },
  );
  await insert(app, "FinanceSaleLine", {
    ...newLine,
    articleId: serviceArticle,
  });
  assert.deepEqual(
    (
      await app.query(
        'SELECT "itemId","articleId" FROM "FinanceSaleLine" WHERE id=$1',
        [newLine.id],
      )
    ).rows,
    [{ itemId: null, articleId: serviceArticle }],
  );
  assert.equal(
    (
      await app.query(
        'SELECT count(*)::int AS count FROM "FinanceStockItem" WHERE "articleId"=$1',
        [serviceArticle],
      )
    ).rows[0].count,
    0,
  );

  await scope(app, neighbor);
  assert.deepEqual((await app.query('SELECT id FROM "ErpTaxClass"')).rows, [
    { id: neighborTax },
  ]);
  assert.equal(
    (await app.query('SELECT id FROM "FinanceSaleLine" WHERE id=$1', [line]))
      .rowCount,
    0,
  );
  await scope(app, { workspaceId: "", projectId: "" });
  assert.equal((await app.query('SELECT id FROM "ErpTaxClass"')).rowCount, 0);
  await scope(migrator);
  await migrator.query('DELETE FROM "Project" WHERE id=$1', [own.projectId]);
  assert.equal(
    (
      await migrator.query(
        'SELECT * FROM "InventoryVariantOptionImage" WHERE "projectId"=$1',
        [own.projectId],
      )
    ).rowCount,
    0,
  );
  assert.equal(
    (
      await migrator.query(
        'SELECT * FROM "InventoryVariantMediaExclusion" WHERE "projectId"=$1',
        [own.projectId],
      )
    ).rowCount,
    0,
  );

  assert.deepEqual(
    (await migrator.query('SELECT id FROM "ErpTaxClass"')).rows,
    [{ id: neighborTax }],
  );
  console.log(
    "AP01.5c preserved previous records and stabilized option image links, exclusions and whole-project cleanup.",
  );
  console.log(
    "AP01.4d preserved manufacturer documents and logos; initial versions, scoped access, append-only grants and file retention passed.",
  );
  console.log(
    "AP01.4c preserved prior names and all populated AP01.4b data. Unscoped access, scoped foreign keys, immutable locale keys and normalized slug namespaces passed.",
  );
  console.log(
    "AP01.4b preserved " +
      trackedTables.size +
      " populated AP01.5b tables, including variant, stock, Sales, invoice and shipment history. Legacy defaults, tax and successor isolation, concurrent cycle rejection, typed nonstock line references, RLS and project cleanup passed.",
  );
} finally {
  for (const client of connected) await client.end();
  try {
    if (created) await admin.query('DROP DATABASE "' + database + '"');
  } finally {
    await admin.end();
  }
}
