import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { spawnSync } from "node:child_process";
import { isLocalTestDatabase, loadWorktreeTestEnv } from "./test-database.ts";

const require = createRequire(import.meta.url);
if (existsSync(".runtime/local.env")) process.loadEnvFile(".runtime/local.env");
loadWorktreeTestEnv();
const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is required`);
  return value;
};
const sourceUrls = {
  migration: new URL(required("TEST_MIGRATION_DATABASE_URL")),
  app: new URL(required("TEST_DATABASE_URL")),
  auth: new URL(required("TEST_AUTH_DATABASE_URL")),
};
for (const url of Object.values(sourceUrls)) {
  if (!isLocalTestDatabase(url))
    throw new Error("Isolated Orbit test database configuration required");
}
if (
  sourceUrls.migration.username !== "orbit_migrator" ||
  sourceUrls.app.username !== "orbit_app" ||
  sourceUrls.auth.username !== "orbit_auth"
)
  throw new Error("Expected isolated Orbit database roles");

const database = `orbit_cp07_${process.pid}_${Date.now()}`;
if (!/^orbit_cp07_\d+_\d+$/.test(database))
  throw new Error("Invalid disposable database identifier");
const quoteIdentifier = (value: string) => `"${value.replaceAll('"', '""')}"`;
const withDatabase = (url: URL) => {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
};
const disposable = {
  MIGRATION_DATABASE_URL: withDatabase(sourceUrls.migration),
  DATABASE_URL: withDatabase(sourceUrls.app),
  AUTH_DATABASE_URL: withDatabase(sourceUrls.auth),
};
const adminUrl = new URL(sourceUrls.migration);
adminUrl.pathname = "/postgres";
const admin = new Client({ connectionString: adminUrl.toString() });
let adminConnected = false;
const run = (args: string[], env: NodeJS.ProcessEnv) => {
  const result = spawnSync(process.execPath, args, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env,
    encoding: "utf8",
    maxBuffer: 4_000_000,
    timeout: 120_000,
  });
  if (result.status !== 0)
    throw new Error(
      "Disposable migration command failed; inspect local diagnostics",
    );
};

try {
  await admin.connect();
  adminConnected = true;
  await admin.query(
    `CREATE DATABASE ${quoteIdentifier(database)} OWNER orbit_migrator`,
  );
  const migrator = new Client({
    connectionString: disposable.MIGRATION_DATABASE_URL,
  });
  let migratorConnected = false;
  try {
    await migrator.connect();
    migratorConnected = true;
    for (const migration of [
      "202609170001_foundation",
      "202609170002_index_generations",
    ]) {
      const sql = readFileSync(
        fileURLToPath(
          new URL(
            `../packages/db/prisma/migrations/${migration}/migration.sql`,
            import.meta.url,
          ),
        ),
        "utf8",
      );
      await migrator.query(sql);
      run(
        [
          require.resolve("prisma/build/index.js"),
          "migrate",
          "resolve",
          "--applied",
          migration,
          "--config",
          fileURLToPath(
            new URL("../packages/db/prisma.config.ts", import.meta.url),
          ),
        ],
        { ...process.env, ...disposable },
      );
    }
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const entityId = randomUUID();
    await migrator.query(
      `INSERT INTO "Workspace" (id,name) VALUES ($1,'Legacy workspace')`,
      [workspaceId],
    );
    await migrator.query(
      `INSERT INTO "Project" (id,"workspaceId",name) VALUES ($1,$2,'Legacy project')`,
      [projectId, workspaceId],
    );
    await migrator.query(
      `INSERT INTO "Entity" (id,"workspaceId","projectId",kind,data,"updatedAt") VALUES ($1,$2,$3,'facts',$4,now())`,
      [entityId, workspaceId, projectId, { key: "legacy.fact", value: "kept" }],
    );
    await migrator.end();
    migratorConnected = false;

    run(["--import", "tsx", "scripts/db-deploy.ts"], {
      ...process.env,
      ...disposable,
    });

    const verify = new Client({
      connectionString: disposable.MIGRATION_DATABASE_URL,
    });
    try {
      await verify.connect();
      const preserved = await verify.query(
        `SELECT data FROM "Entity" WHERE id=$1`,
        [entityId],
      );
      if (preserved.rows[0]?.data?.value !== "kept")
        throw new Error("Legacy entity was not preserved");
      const profileTables = await verify.query(
        `SELECT relname, relforcerowsecurity FROM pg_class WHERE relname = ANY($1::text[]) ORDER BY relname`,
        [["ProjectMarketingProfile", "ProjectMarketingProfileVersion"]],
      );
      if (
        profileTables.rowCount !== 2 ||
        profileTables.rows.some((row) => row.relforcerowsecurity !== true)
      )
        throw new Error("Marketing profile tables or forced RLS missing");
      const chatTables = await verify.query(
        `SELECT relname, relforcerowsecurity FROM pg_class WHERE relname = ANY($1::text[]) ORDER BY relname`,
        [["ChatConversation", "ChatMessage", "ChatProposal", "ChatRun"]],
      );
      if (
        chatTables.rowCount !== 4 ||
        chatTables.rows.some((row) => row.relforcerowsecurity !== true)
      )
        throw new Error("Chat tables or forced RLS missing");
      const chatUserFk = await verify.query(
        `SELECT 1 FROM pg_constraint WHERE conname='ChatConversation_user_fkey' AND contype='f'`,
      );
      if (chatUserFk.rowCount !== 1)
        throw new Error("Chat user cascade missing");
      const proposalGuard = await verify.query(
        `SELECT 1 FROM pg_trigger WHERE tgname='chat_proposal_preserve_version' AND NOT tgisinternal`,
      );
      if (proposalGuard.rowCount !== 1)
        throw new Error("Chat proposal version guard missing");
      const chatGrant = await verify.query(
        `SELECT has_table_privilege('orbit_app','"ChatConversation"','SELECT') AS allowed`,
      );
      if (chatGrant.rows[0]?.allowed !== true)
        throw new Error("Chat app grant missing");
      const applied = await verify.query(
        `SELECT 1 FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL`,
        ["202609180003_project_marketing_profile"],
      );
      if (applied.rowCount !== 1)
        throw new Error("Marketing profile migration was not recorded");
      // Module activation (WP1.4): the legacy project keeps both modules,
      // recorded explicitly, under forced RLS and without a delete grant.
      const modules = await verify.query(
        `SELECT "moduleId", enabled, "changedBy" FROM "ProjectModule" WHERE "projectId"=$1 ORDER BY "moduleId"`,
        [projectId],
      );
      if (
        JSON.stringify(modules.rows) !==
        JSON.stringify([
          { moduleId: "knowledge", enabled: true, changedBy: "migration" },
          { moduleId: "marketing", enabled: true, changedBy: "migration" },
        ])
      )
        throw new Error("Module activation backfill missing");
      const moduleTable = await verify.query(
        `SELECT relforcerowsecurity FROM pg_class WHERE relname='ProjectModule'`,
      );
      if (moduleTable.rows[0]?.relforcerowsecurity !== true)
        throw new Error("Module activation forced RLS missing");
      const moduleGrants = await verify.query(
        `SELECT has_table_privilege('orbit_app','"ProjectModule"','UPDATE') AS write, has_table_privilege('orbit_app','"ProjectModule"','DELETE') AS remove`,
      );
      if (
        moduleGrants.rows[0]?.write !== true ||
        moduleGrants.rows[0]?.remove !== false
      )
        throw new Error("Module activation grants wrong");
      const moduleApplied = await verify.query(
        `SELECT 1 FROM "_prisma_migrations" WHERE migration_name=$1 AND finished_at IS NOT NULL`,
        ["202610130001_platform_project_module"],
      );
      if (moduleApplied.rowCount !== 1)
        throw new Error("Module activation migration was not recorded");
      const schedulingTables = await verify.query(`
        SELECT relname, relrowsecurity, relforcerowsecurity
          FROM pg_class WHERE relname IN ('AgentScheduleSlot', 'AgentScheduleCursor')
      `);
      if (schedulingTables.rowCount !== 2 ||
          schedulingTables.rows.some((table) => !table.relrowsecurity || !table.relforcerowsecurity))
        throw new Error("Configured agent schedule records are missing FORCE RLS");
      const scheduleBoundary = await verify.query(
        `UPDATE "Project" SET timezone = 'Europe/Berlin' WHERE id = $1
          RETURNING timezone, "scheduleResumedAt", "workDueAt"`,
        [projectId],
      );
      const changed = scheduleBoundary.rows[0];
      if (changed?.timezone !== "Europe/Berlin" || !(changed.scheduleResumedAt instanceof Date) ||
          changed.workDueAt > changed.scheduleResumedAt)
        throw new Error("Project timezone change did not fence prior slots and wake the scheduler");

    } finally {
      await verify.end();
    }
  } finally {
    if (migratorConnected) await migrator.end();
  }
  console.log(
    "CP07 passed: forward migration preserved legacy data, backfilled module activation and enforced profile/chat/module RLS, chat user cascade and grants in a disposable local database.",
  );
} finally {
  if (adminConnected) {
    await admin.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()",
      [database],
    );
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(database)}`);
    await admin.end();
    adminConnected = false;
  }
}
