import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const baseline = "abdffbed9921dc65599e9a68405908f1458ba1c0";
const approvedHash = "a70ab5b5e9310d7b3d89470876997daa55c34a7ba87713395cb629e429ad671f";
const migrationDir = "packages/db/prisma/migrations";
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const database = "orbit_test_ap0610_upgrade_" + randomUUID().slice(0, 8);
const target = (key: string, role: string, name = database) => {
  const url = new URL(process.env[`TEST_${key}`] ?? "postgres://invalid.invalid");
  assert.equal(url.hostname, "127.0.0.1", "Only the disposable Orbit PostgreSQL service is permitted");
  assert.equal(url.port, "55432");
  assert.match(url.pathname, /^\/orbit_test(?:_[a-z0-9_]+)?$/);
  assert.equal(url.username, role);
  url.pathname = "/" + name;
  return url.href;
};
const env = { ...process.env, EXECUTION_MODE: "test", ENABLE_EXTERNAL_WRITES: "false",
  MIGRATION_DATABASE_URL: target("MIGRATION_DATABASE_URL", "orbit_migrator"),
  DATABASE_URL: target("DATABASE_URL", "orbit_app"), AUTH_DATABASE_URL: target("AUTH_DATABASE_URL", "orbit_auth") };
const ledger = new Client({ connectionString: env.MIGRATION_DATABASE_URL });
const admin = new Client({ connectionString: target("MIGRATION_DATABASE_URL", "orbit_migrator", "postgres") });
const stage = mkdtempSync(".runtime/ap0610-upgrade-source-");
let created = false;
const readLedger = async (directory: string) => {
  const rows = (await ledger.query<{ migration_name: string; checksum: string; complete: boolean }>(
    `SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AS complete
     FROM _prisma_migrations ORDER BY migration_name`,
  )).rows;
  const expected = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    .map(name => ({ migration_name: name, checksum: digest(readFileSync(join(directory, name, "migration.sql"))), complete: true }));
  assert.deepEqual(rows, expected);
  return rows;
};
const deploy = (script: string) => {
  const result = spawnSync(process.execPath, ["--import", "tsx", script], { env, stdio: "inherit" });
  assert.equal(result.status, 0, "Prisma migration and least-privilege grant verification");
};

try {
  const archive = execFileSync("git", ["archive", baseline, "packages/db/prisma", "packages/db/prisma.config.ts", "scripts/db-deploy.ts"],
    { maxBuffer: 32 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", stage], { input: archive });
  const baselineDir = join(stage, migrationDir);
  const names = readdirSync(baselineDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  assert.equal(names.length, 228);
  const schemaInputs = ["packages/db/prisma/schema.prisma", "packages/db/prisma.config.ts", "scripts/db-deploy.ts",
    ...names.map(name => `${migrationDir}/${name}/migration.sql`)];
  // Match scripts/check-pve-schema.sh, including the byte-sorted sha256sum lines.
  const fingerprint = digest(schemaInputs.map(file => `${digest(readFileSync(join(stage, file)))}  ${file}\n`).sort().join(""));
  assert.equal(fingerprint, approvedHash, "The starting schema inputs must match the AP06.09 rollout record");

  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}" OWNER orbit_migrator TEMPLATE template0`);
  created = true;
  await admin.query(`ALTER DATABASE "${database}" SET timezone TO 'UTC'`);
  deploy(join(stage, "scripts/db-deploy.ts"));
  await ledger.connect();
  const before = await readLedger(baselineDir);
  console.log(`AP06.09 baseline verified: ${before.length} migrations, deployment fingerprint ${fingerprint}`);

  Object.assign(process.env, env, {
    ORBIT_API_V1: "true", ORBIT_MODULES: "true", ORBIT_ENTITLEMENT_MODE: "internal", ORBIT_COMMERCE: "true",
    ORBIT_COMMERCE_CHANNEL_STOCK: "true", ORBIT_INVENTORY: "true", LOG_LEVEL: "silent",
  });
  const { authDb, scoped, db, closeDatabase } = await import("../../packages/db/src/index.ts");
  const { materializeBaseUnit } = await import("../../apps/api/src/modules/inventory/units.ts");
  const { issueCommerceKey } = await import("../../apps/api/src/modules/commerce/key-management.ts");
  const { buildServer } = await import("../../apps/api/src/server.ts");
  const { hash } = await import("../../apps/api/src/platform/shared.ts");
  const { defaultEntitlements, setEntitlementsResolver } = await import("../../apps/api/src/platform/entitlements/entitlements.ts");
  setEntitlementsResolver(() => ({ ...defaultEntitlements(), modulesAllowed: new Set([...defaultEntitlements().modulesAllowed!, "commerce"]) }));
  const effective = ["channel.read", "stock.read", "sync.read", "sync.report"];
  const seed = async (label: string) => {
    const userId = randomUUID();
    // The historical role writes only columns present in the AP06.09 schema.
    await authDb.$executeRaw`INSERT INTO "user" (id, name, email, "updatedAt") VALUES (${userId}, ${label}, ${`${label}@example.invalid`}, CURRENT_TIMESTAMP)`;
    const workspace = await authDb.workspace.create({ data: { name: label, members: { create: { userId, role: "owner" } } } });
    const project = await authDb.project.create({ data: { name: label, workspaceId: workspace.id } });
    const tenant = { workspaceId: workspace.id, projectId: project.id };
    await authDb.organizationModule.create({ data: { workspaceId: workspace.id, moduleId: "commerce", enabled: true } });
    const scope = { ...tenant, userId, role: "owner" as const };
    return scoped(workspace.id, project.id, async tx => {
      await tx.projectModule.createMany({ data: ["commerce", "inventory"].map(moduleId => ({ ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true })) });
      await materializeBaseUnit(tx, scope, "piece");
      const installation = await tx.commerceInstallation.create({ data: { ...tenant, name: label, connectorType: "upgrade-fixture", status: "active", capabilities: effective } });
      const account = await tx.commercePlatformAccount.create({ data: { ...tenant, installationId: installation.id, name: label,
        providerNamespace: "synthetic", platformType: "upgrade-fixture", externalAccountId: label, status: "active" } });
      const channel = await tx.commerceChannel.create({ data: { ...tenant, accountId: account.id, name: label, externalChannelId: label,
        kind: "shop", currency: "EUR", locale: "en", status: "active", capabilities: effective } });
      const article = await tx.inventoryArticle.create({ data: { ...tenant, id: randomUUID(), sku: label,
        name: label, unit: "piece", baseUnitCode: "piece" } });
      await tx.commerceArticleAssignment.create({ data: { ...tenant, channelId: channel.id, subjectKind: "article", subjectId: article.id } });
      const listing = await tx.commerceListing.create({ data: { ...tenant, articleId: article.id, channelId: channel.id,
        desiredState: "published", externalListingId: label, externalIdentifiers: [] } });
      const contextHash = hash({ installationId: installation.id, installationRevision: installation.revision, accountRevision: account.revision,
        channelId: channel.id, accessRevision: channel.accessRevision, effective });
      const snapshotId = randomUUID();
      const expiresAt = new Date(Date.now() + 86_400_000);
      const subject = { ...tenant, channelId: channel.id, stream: "stock" };
      const cursor = await tx.commerceSyncCursor.create({ data: { ...subject, contextHash, revision: 1, expiresAt } });
      const payload = { kind: "stock", resourceId: listing.id };
      const event = await tx.commerceChannelChange.create({ data: { ...subject, revision: 2, operation: "upsert", payload } });
      await tx.$executeRaw`INSERT INTO "CommerceSyncState" ("workspaceId", "projectId", "channelId", stream, "sourceRevision")
        VALUES (${tenant.workspaceId}::uuid, ${tenant.projectId}::uuid, ${channel.id}::uuid, 'stock', 2)`;
      await tx.$executeRaw`INSERT INTO "CommerceSyncSnapshot" (id, "workspaceId", "projectId", "channelId", stream, revision, "contextHash", "cursorId", payload, "expiresAt")
        VALUES (${snapshotId}::uuid, ${tenant.workspaceId}::uuid, ${tenant.projectId}::uuid, ${channel.id}::uuid,
          'stock', 1, ${contextHash}, ${cursor.id}::uuid, ${JSON.stringify([payload])}::jsonb, ${expiresAt})`;
      return { scope, installation, channel, snapshotId, cursor, event, payload };
    });
  };
  try {
    const primary = await seed("AP0610-PRIMARY");
    const foreign = await seed("AP0610-FOREIGN");
    deploy("scripts/db-deploy.ts");
    deploy("scripts/db-deploy.ts");
    const after = await readLedger(migrationDir);
    const originalNames = new Set(before.map(row => row.migration_name));
    const added = after.filter(row => !originalNames.has(row.migration_name)).map(row => row.migration_name);
    assert.deepEqual(after.filter(row => originalNames.has(row.migration_name)), before);
    assert.equal(added.filter(name => /_commerce_/.test(name)).length, 6);
    assert.equal(added.filter(name => /_packtisch_/.test(name)).length, 4);
    assert.equal(after.length, 238);
    const issue = (fixture: typeof primary) => issueCommerceKey(fixture.scope, fixture.installation.id, {
      name: "AP06.10 upgrade fixture", expectedRevision: fixture.installation.revision, confirmWrite: true,
      scopes: effective.map(scope => "commerce:" + scope), grants: [{ channelId: fixture.channel.id, capabilities: effective }],
    });
    const app = await buildServer();
    try {
      const key = await issue(primary);
      const other = await issue(foreign);
      const prefix = `/api/v1/commerce/channels/${primary.channel.id}/stock-sync`;
      const headers = { authorization: `Bearer ${key.token}` };
      const oldPage = await app.inject({ url: `${prefix}/snapshots/${primary.snapshotId}`, headers });
      assert.equal(oldPage.statusCode, 200);
      assert.equal(oldPage.json().items[0].resourceId, primary.payload.resourceId);
      const changes = await app.inject({ url: `${prefix}/changes?cursor=${primary.cursor.id}`, headers });
      assert.equal(changes.statusCode, 200);
      assert.equal(changes.json().items[0].eventId, primary.event.id);
      const excluded = await app.inject({ url: `${prefix}/snapshots/${primary.snapshotId}`, headers: { authorization: `Bearer ${other.token}` } });
      assert.equal(excluded.statusCode, 404);
      const { workspaceId, projectId } = foreign.scope;
      assert.equal(await scoped(workspaceId, projectId, tx => tx.commerceSyncSnapshot.count({ where: { id: primary.snapshotId } })), 0);
      assert.equal(await db.commerceSyncSnapshot.count(), 0);
      assert.deepEqual(await scoped(primary.scope.workspaceId, primary.scope.projectId, async tx =>
        (await tx.commerceSyncSnapshot.findUniqueOrThrow({ where: { id: primary.snapshotId } })).payload), [primary.payload]);
    } finally {
      await app.close();
    }
    const evidence = { baseline, fingerprint, baselineMigrations: before.length, finalMigrations: after.length,
      added, checksumsMatch: true, repeatDeploy: true,
      legacyV1SnapshotStatus: 200, legacyV1CursorStatus: 200, foreignV1Status: 404, realRoleIsolation: true };
    writeFileSync(".runtime/ap0610-upgrade-228.json", JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600 });
    console.log(JSON.stringify(evidence));
  } finally {
    await closeDatabase();
  }
} finally {
  await ledger.end();
  if (created) await admin.query(`DROP DATABASE "${database}"`);
  await admin.end();
  rmSync(stage, { recursive: true, force: true });
}
