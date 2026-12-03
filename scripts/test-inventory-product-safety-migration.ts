/** AP01.7a preservation, lock and scoped role rehearsal over historical products and PDFs. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import {
  decryptFile,
  encryptFile,
  FILE_ENCRYPTION,
} from "../apps/api/src/platform/files/crypto.ts";
import { AP01_7B_MIGRATIONS, extendAp02GrantProbe, loadWorktreeTestEnv } from "./test-database.ts";

assert(
  loadWorktreeTestEnv()?.startsWith("orbit_test_"),
  "A separate worktree database is required",
);
const target = "orbit_test_safety_history_" + randomBytes(6).toString("hex");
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
const migrationName = "202612030003_inventory_product_safety";
const readMigration = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");
const migration = readMigration(migrationName);
assert.match(migration.trimEnd(), /\bCOMMIT;$/);
const unfinishedMigration = migration.replace(/\bCOMMIT;\s*$/, "");
const id = (value: number) =>
  "517a0000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const workspace = id(1);
const project = id(2);
const sibling = id(3);
const makerParty = id(4);
const manufacturer = id(5);
const makerAddress = id(6);
const makerContact = id(7);
const otherParty = id(8);
const otherAddress = id(9);
const first = id(10);
const second = id(11);
const asset = id(12);
const assignment = id(13);
const release = id(14);
const files = [id(15), id(16)];
const versions = [id(17), id(18)];
const relation = id(19);
const warning = id(20);
const declaration = id(21);
const profile = id(22);
const newer = id(23);
const scope = [workspace, project];
const encryptionKey = randomBytes(32).toString("hex");
const original = [
  Buffer.from("%PDF-1.4\n% Synthetic historical data sheet v1\n%%EOF\n"),
  Buffer.from("%PDF-1.4\n% Synthetic historical data sheet v2\n%%EOF\n"),
];
const protectedTables = [
  "InventoryProductSafety",
  "InventoryProductSafetyRevision",
  "InventorySafetyWarningRevision",
  "InventoryProductDeclaration",
  "InventoryProductDeclarationArticle",
  "InventorySafetyProfile",
] as const;
const legacyTables = [
  "InventoryArticle",
  "FinanceCounterparty",
  "BusinessPartnerAddress",
  "BusinessPartnerContact",
  "InventoryManufacturer",
  "InventoryArticleRelation",
  "InventoryMediaAsset",
  "InventoryMediaAssignment",
  "InventoryMediaVersion",
  "InventoryMediaRelease",
  "File",
  "FileBlob",
] as const;

async function setScope(client: Client, projectId = project) {
  await client.query(
    "SELECT set_config('app.workspace_id',$1,false),set_config('app.project_id',$2,false)",
    [workspace, projectId],
  );
}

async function insertHistory() {
  await database.query(
    `INSERT INTO "Workspace" (id,name) VALUES ($1,'AP01.6b fixture')`,
    [workspace],
  );
  await database.query(
    `INSERT INTO "Project" (id,"workspaceId",name) VALUES ($2,$1,'Historic'),($3,$1,'Sibling')`,
    [...scope, sibling],
  );
  await setScope(database);
  await database.query(
    `INSERT INTO "FinanceCounterparty" (id,"workspaceId","projectId",name,"normalizedName",roles,"emailDomains")
      VALUES ($3,$1,$2,'Synthetic maker','synthetic maker',ARRAY[]::text[],ARRAY[]::text[]),
             ($4,$1,$2,'Other partner','other partner',ARRAY['supplier'],ARRAY[]::text[])`,
    [...scope, makerParty, otherParty],
  );
  await database.query(
    `INSERT INTO "BusinessPartnerAddress" (id,"workspaceId","projectId","partnerId",street,"postalCode",city,"countryCode")
      VALUES ($3,$1,$2,$5,'Fixture 1','10115','Berlin','DE'),($4,$1,$2,$6,'Fixture 2','10115','Berlin','DE')`,
    [...scope, makerAddress, otherAddress, makerParty, otherParty],
  );
  await database.query(
    `INSERT INTO "BusinessPartnerContact" (id,"workspaceId","projectId","partnerId",name,email)
      VALUES ($3,$1,$2,$4,'Safety contact','safety@example.invalid')`,
    [...scope, makerContact, makerParty],
  );
  await database.query(
    `INSERT INTO "InventoryManufacturer" (id,"workspaceId","projectId","partnerId","displayName")
      VALUES ($3,$1,$2,$4,'Historical maker')`,
    [...scope, manufacturer, makerParty],
  );
  await database.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit,"manufacturerId")
      VALUES ($3,$1,$2,'HIST-A','Historical model A','piece',$5),($4,$1,$2,'HIST-B','Historical model B','piece',$5)`,
    [...scope, first, second, manufacturer],
  );
  await database.query(
    `INSERT INTO "InventoryArticleRelation" (id,"workspaceId","projectId","sourceArticleId","targetArticleId",kind,"createdBy","updatedBy")
      VALUES ($3,$1,$2,$4,$5,'accessory','fixture','fixture')`,
    [...scope, relation, first, second],
  );
  await database.query(
    `INSERT INTO "InventoryMediaAsset" (id,"workspaceId","projectId",kind)
      VALUES ($3,$1,$2,'document')`,
    [...scope, asset],
  );
  for (const [index, plain] of original.entries()) {
    const file = files[index]!;
    const version = versions[index]!;
    const key =
      "projects/" + project + "/fixture/historical-datasheet-" + (index + 1);
    const digest = createHash("sha256").update(plain).digest("hex");
    await database.query(
      `INSERT INTO "File" (id,"workspaceId","projectId","moduleId",key,name,mime,size,sha256,encryption,"createdBy")
      VALUES ($3,$1,$2,'inventory',$4,'historical.pdf','application/pdf',$5,$6,$7,'fixture')`,
      [...scope, file, key, plain.length, digest, FILE_ENCRYPTION],
    );
    await database.query(
      `INSERT INTO "FileBlob" (key,"workspaceId","projectId",data) VALUES ($3,$1,$2,$4)`,
      [...scope, key, Buffer.from(encryptFile(plain, file, encryptionKey))],
    );
    await database.query(
      `INSERT INTO "InventoryMediaVersion" (id,"workspaceId","projectId","assetId",number,label,"fileId","predecessorId",snapshot,"distributionSafe","createdBy")
      VALUES ($3,$1,$2,$4,$5,$6,$7,$8,$9,true,'fixture')`,
      [
        ...scope,
        version,
        asset,
        index + 1,
        String(index + 1),
        file,
        versions[index - 1] ?? null,
        { articleId: first, fixture: "legacy" },
      ],
    );
  }
  await database.query(
    `UPDATE "InventoryMediaAsset" SET "currentVersionId"=$2 WHERE id=$1`,
    [asset, versions[1]],
  );
  await database.query(
    `INSERT INTO "InventoryMediaAssignment" (id,"workspaceId","projectId","assetId",kind,role,"ownerKind","articleId",visibility)
      VALUES ($3,$1,$2,$4,'document','datasheet','articles',$5,'external')`,
    [...scope, assignment, asset, first],
  );
  await database.query(
    `INSERT INTO "InventoryMediaRelease" (id,"workspaceId","projectId","assignmentId","assetId","versionId",scope,"releasedBy")
      VALUES ($3,$1,$2,$4,$5,$6,'public','fixture')`,
    [...scope, release, assignment, asset, versions[0]],
  );
}

async function legacySnapshot() {
  const values = [];
  for (const table of legacyTables) {
    const { rows } = await database.query(
      'SELECT to_jsonb(t) AS record FROM "' + table + '" t ORDER BY record',
    );
    assert(rows.length > 0, "Missing populated history for " + table);
    values.push(rows);
  }
  return values;
}

async function verifyPlaintext() {
  const { rows } =
    await database.query(`SELECT v.id,"fileId",v."predecessorId",f.sha256,b.data
    FROM "InventoryMediaVersion" v
    JOIN "File" f ON (f."workspaceId",f."projectId",f.id)=(v."workspaceId",v."projectId",v."fileId")
    JOIN "FileBlob" b USING (key)
    ORDER BY v.number`);
  assert.equal(rows.length, 2);
  for (const [index, row] of rows.entries()) {
    assert.equal(row.id, versions[index]);
    assert.equal(row.fileId, files[index]);
    assert.equal(row.predecessorId, versions[index - 1] ?? null);
    const plain = Buffer.from(decryptFile(row.data, row.fileId, encryptionKey));
    assert.deepEqual(plain, original[index]);
    assert.equal(createHash("sha256").update(plain).digest("hex"), row.sha256);
    assert.throws(
      () => decryptFile(row.data, row.fileId, randomBytes(32).toString("hex")),
      { message: "FILE_INTEGRITY" },
    );
  }
  assert.equal(
    (
      await database.query(
        `SELECT "versionId" FROM "InventoryMediaRelease" WHERE id=$1`,
        [release],
      )
    ).rows[0].versionId,
    versions[0],
  );
  assert.equal(
    (
      await database.query(
        `SELECT "currentVersionId" FROM "InventoryMediaAsset" WHERE id=$1`,
        [asset],
      )
    ).rows[0].currentVersionId,
    versions[1],
  );
}

async function verifyRegulatoryHistory() {
  const identities = [id(31), id(32), id(33)];
  const company = id(34);
  await database.query(
    `INSERT INTO "CrmCompany" ("workspaceId","projectId",id,"counterpartyId","externalKey",name)
    VALUES ($1,$2,$3,$4,'history-company','Synthetic historic customer')`,
    [...scope, company, makerParty],
  );
  await database.query(
    `INSERT INTO "FinanceSaleOffer" ("workspaceId","projectId",id,"companyId",revision,"externalKey",snapshot)
    VALUES ($1,$2,$3,$4,1,'legacy-regulatory-offer','{"immutable":true}'::jsonb)`,
    [...scope, identities[0], company],
  );
  await database.query(
    `INSERT INTO "FinanceSaleOrder" ("workspaceId","projectId",id,"offerId","externalKey")
    VALUES ($1,$2,$3,$4,'legacy-regulatory-order')`,
    [...scope, identities[1], identities[0]],
  );
  await database.query(
    `INSERT INTO "FinanceDelivery" ("workspaceId","projectId",id,"orderId","externalKey","requestHash","deliveredOn",lines)
    VALUES ($1,$2,$3,$4,'legacy-regulatory-delivery','fixture','2026-12-01','[]'::jsonb)`,
    [...scope, identities[2], identities[1]],
  );
  const snapshot = () =>
    database.query(
      `
    SELECT (SELECT snapshot FROM "FinanceSaleOffer" WHERE id=$1) AS offer,
      (SELECT to_jsonb(o)-'destination' FROM "FinanceSaleOrder" o WHERE id=$2) AS "order",
      (SELECT to_jsonb(d)-'destination' FROM "FinanceDelivery" d WHERE id=$3) AS delivery`,
      identities,
    );
  const old = (await snapshot()).rows;
  const legacy = await legacySnapshot();
  const measured = [];
  for (const [index, name] of AP01_7B_MIGRATIONS.entries()) {
    const sql = readMigration(name);
    let contentionMilliseconds: number | null = null;
    if (index === 1) {
      await blocker.query(
        'BEGIN; LOCK TABLE "FinanceSaleOrder" IN ACCESS SHARE MODE;',
      );
      const started = performance.now();
      await assert.rejects(
        database.query(
          sql.replace(
            "SET LOCAL lock_timeout = '10s';",
            "SET LOCAL lock_timeout = '125ms';",
          ),
        ),
        { code: "55P03" },
      );
      contentionMilliseconds = performance.now() - started;
      await database.query("ROLLBACK");
      await blocker.query("ROLLBACK");
      assert.deepEqual((await snapshot()).rows, old);
      assert.equal(
        (
          await database.query(
            `SELECT to_regclass('"InventoryRecallRevision"') AS rel`,
          )
        ).rows[0].rel,
        null,
      );
    }
    const start = performance.now();
    const unfinished = sql.replace(/\bCOMMIT;\s*$/, "");
    await database.query(unfinished);
    const migrationMilliseconds = performance.now() - start;
    const { rows: locks } = await database.query(`
      SELECT c.relname AS relation, l.mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
      WHERE l.pid=pg_backend_pid() AND l.granted AND c.relname IN ('FinanceSaleOrder','FinanceDelivery','InventoryArticle','InventorySafetyProfile','InventoryMediaVersion')
      ORDER BY c.relname,l.mode`);
    await database.query("ROLLBACK");
    assert.deepEqual((await snapshot()).rows, old);
    await database.query(sql);
    assert.deepEqual((await snapshot()).rows, old);
    assert.deepEqual(await legacySnapshot(), legacy);
    measured.push({
      name,
      migrationMilliseconds,
      contentionMilliseconds,
      locks,
    });
  }
  for (const [name, id] of [
    ["FinanceSaleOrder", identities[1]],
    ["FinanceDelivery", identities[2]],
  ]) {
    const { rows } = await database.query(
      `SELECT destination FROM "${name}" WHERE id=$1`,
      [id],
    );
    assert.deepEqual(rows, [{ destination: null }]);
  }
  const regulated = [
    "InventoryWeeeRegistration",
    "InventoryWeeeRegistrationRevision",
    "InventoryEnergyScheme",
    "InventoryRegulatoryArticleRevision",
    "InventoryRegulatoryWeeeCoverage",
    "InventoryRegulatoryTechnicalEvidence",
    "InventoryCountryRuleRevision",
    "InventoryRecallRevision",
    "InventoryRecallArticle",
    "InventoryProductOperationCheck",
  ];
  for (const name of regulated) {
    const { rows } = await database.query(
      `SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=$1`,
      [name],
    );
    assert.deepEqual(rows, [
      { relrowsecurity: true, relforcerowsecurity: true },
    ]);
    assert.equal((await database.query(`SELECT * FROM "${name}"`)).rowCount, 0);
  }
  return measured;
}

async function verifyRoles() {
  await extendAp02GrantProbe((sql) => database.query(sql));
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
  const { rows } = await database.query(
    `SELECT relname,relrowsecurity,relforcerowsecurity
    FROM pg_class WHERE relname=ANY($1::text[]) ORDER BY relname`,
    [[...protectedTables]],
  );
  assert.equal(rows.length, protectedTables.length);
  assert(rows.every((row) => row.relrowsecurity && row.relforcerowsecurity));
  for (const table of protectedTables) {
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
      0,
    );
    await assert.rejects(auth.query('SELECT * FROM "' + table + '"'), {
      code: "42501",
    });
  }

  const writeSafety = (articleId: string, addressId: string) =>
    app.query(
      `INSERT INTO "InventoryProductSafety" ("workspaceId","projectId","articleId",model,"partnerId","addressId","contactId","responsibleRole","responsibleReason","updatedBy")
      VALUES ($1,$2,$3,'Synthetic model',$4,$5,$6,'manufacturer','Explicit designated maker','fixture')`,
      [...scope, articleId, makerParty, addressId, makerContact],
    );
  await writeSafety(first, makerAddress);
  const settingsRevision = id(24);
  await app.query(
    `INSERT INTO "InventoryProductSafetyRevision" (id,"workspaceId","projectId","articleId","articleVersion",settings,"recordedBy")
      VALUES ($3,$1,$2,$4,1,$5,'fixture')`,
    [...scope, settingsRevision, first, { model: "Synthetic model" }],
  );
  await assert.rejects(
    app.query(
      `UPDATE "InventoryProductSafetyRevision" SET settings='{}' WHERE id=$1`,
      [settingsRevision],
    ),
    { code: "42501" },
  );
  await assert.rejects(writeSafety(second, otherAddress), { code: "23503" });
  await assert.rejects(
    app.query(
      `UPDATE "InventoryProductSafety" SET "ceMarking"='CE' WHERE "articleId"=$1`,
      [first],
    ),
    { code: "23514" },
  );
  await app.query(
    `INSERT INTO "InventorySafetyWarningRevision" (id,"workspaceId","projectId","articleId",language,revision,status,body,"recordedBy")
    VALUES ($3,$1,$2,$4,'de',1,'ready','{"type":"doc","content":[]}','fixture')`,
    [...scope, warning, first],
  );
  await assert.rejects(
    app.query(
      `UPDATE "InventorySafetyWarningRevision" SET body=NULL WHERE id=$1`,
      [warning],
    ),
    { code: "42501" },
  );
  await app.query(
    `INSERT INTO "InventoryProductDeclaration" (id,"workspaceId","projectId","ownerArticleId","assignmentId","assetId","fileVersionId",reference,"recordedBy")
    VALUES ($3,$1,$2,$4,$5,$6,$7,'Synthetic declaration','fixture')`,
    [...scope, declaration, first, assignment, asset, versions[0]],
  );
  await app.query(
    `INSERT INTO "InventoryProductDeclarationArticle" ("workspaceId","projectId","declarationId","articleId")
    VALUES ($1,$2,$3,$4),($1,$2,$3,$5)`,
    [...scope, declaration, first, second],
  );
  await app.query(
    `INSERT INTO "InventorySafetyProfile" (id,"workspaceId","projectId",key,label,version,market,language,channel,rules,"requireGtin","requireModel","includeComponents","recordedBy")
    VALUES ($3,$1,$2,'fixture','Synthetic profile',1,'DE','de','datasheet',ARRAY['identity','warning'],false,true,false,'fixture')`,
    [...scope, profile],
  );
  await assert.rejects(
    app.query(
      `UPDATE "InventoryProductDeclaration" SET "fileVersionId"=$2 WHERE id=$1`,
      [declaration, versions[1]],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    app.query(
      `UPDATE "InventorySafetyProfile" SET "requireGtin"=true WHERE id=$1`,
      [profile],
    ),
    { code: "42501" },
  );
  await app.query(
    `INSERT INTO "InventoryArticle" (id,"workspaceId","projectId",sku,name,unit) VALUES ($3,$1,$2,'HIST-C','Later product','piece')`,
    [...scope, newer],
  );
  assert.deepEqual(
    (
      await app.query(
        `SELECT "articleId" FROM "InventoryProductDeclarationArticle" WHERE "declarationId"=$1 ORDER BY "articleId"`,
        [declaration],
      )
    ).rows,
    [{ articleId: first }, { articleId: second }],
  );
  await setScope(app, sibling);
  for (const table of protectedTables)
    assert.equal(
      (await app.query('SELECT * FROM "' + table + '"')).rowCount,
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
  const before = await legacySnapshot();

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
    'BEGIN; LOCK TABLE "BusinessPartnerAddress" IN ACCESS SHARE MODE;',
  );
  const waitingSince = performance.now();
  await assert.rejects(database.query(shortLockProbe), { code: "55P03" });
  const contentionMilliseconds = performance.now() - waitingSince;
  await database.query("ROLLBACK");
  await blocker.query("ROLLBACK");
  assert.deepEqual(await legacySnapshot(), before);
  assert.equal(
    (
      await database.query(
        `SELECT to_regclass('"InventoryProductSafety"') AS relation`,
      )
    ).rows[0].relation,
    null,
  );

  const started = performance.now();
  await database.query(unfinishedMigration);
  const migrationMilliseconds = performance.now() - started;
  const { rows: locks } = await database.query(`
    SELECT c.relname AS relation, l.mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
    WHERE l.pid=pg_backend_pid() AND l.granted AND c.relname IN ('InventoryArticle','BusinessPartnerAddress','BusinessPartnerContact','InventoryMediaAssignment','InventoryMediaVersion','File','FileBlob')
    ORDER BY c.relname,l.mode`);
  await database.query("COMMIT");
  assert.deepEqual(
    await legacySnapshot(),
    before,
    "Business, article, relation and media history must survive",
  );
  const regulatory = await verifyRegulatoryHistory();
  await verifyRoles();
  await verifyPlaintext();
  console.log(
    JSON.stringify(
      {
        migration: migrationName,
        migrationMilliseconds,
        contentionMilliseconds,
        locks,
        regulatory,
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
