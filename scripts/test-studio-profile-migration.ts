/** Rehearse the additive AP06 migration over real AP01–AP05 synthetic revisions. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { fullArticleStudioView } from "../packages/studio/src/inventory-full.ts";
import { quickArticleStudioView } from "../packages/studio/src/inventory-quick.ts";
import {
  advancedArticleStudioView,
  articleStudioView,
} from "../packages/studio/src/inventory.ts";
import { articleListTable } from "../packages/studio/src/table-references.ts";
import { isLocalTestDatabase, loadWorktreeTestEnv } from "./test-database.ts";

const source = loadWorktreeTestEnv();
assert(
  source?.startsWith("orbit_test_"),
  "Use a migrated isolated local worktree database",
);
const migrationUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
const appUrl = new URL(process.env.TEST_DATABASE_URL!);
assert(isLocalTestDatabase(migrationUrl) && isLocalTestDatabase(appUrl));
assert.equal(migrationUrl.username, "orbit_migrator");
assert.equal(appUrl.username, "orbit_app");

const database =
  "orbit_test_studio_history_" + randomUUID().replaceAll("-", "");
const adminUrl = new URL(migrationUrl.href);
adminUrl.pathname = "/postgres";
migrationUrl.pathname = appUrl.pathname = "/" + database;

const admin = new Client({ connectionString: adminUrl.href });
const migrator = new Client({ connectionString: migrationUrl.href });
const app = new Client({ connectionString: appUrl.href });
const migration = "202612100001_orbit_studio_profiles";
const migrationDir = "packages/db/prisma/migrations";
const migrationSql = (name: string) =>
  readFileSync(join(migrationDir, name, "migration.sql"), "utf8");

const workspaceId = randomUUID();
const projectId = randomUUID();
const siblingId = randomUUID();
const userId = randomUUID();
const history = [
  {
    module: "inventory",
    entity: "article",
    key: articleStudioView.key,
    drafts: [
      articleStudioView.standardLayout,
      advancedArticleStudioView.standardLayout,
    ],
  },
  {
    module: "inventory",
    entity: "article",
    key: fullArticleStudioView.key,
    drafts: [fullArticleStudioView.standardLayout],
  },
  {
    module: "inventory",
    entity: "article",
    key: articleListTable.viewKey,
    drafts: [articleListTable.standardLayout],
  },
  {
    module: "inventory",
    entity: "article",
    key: quickArticleStudioView.key,
    drafts: [quickArticleStudioView.standardLayout],
  },
] as const;

async function setScope(client: Client, project: string) {
  await client.query(
    "SELECT set_config('app.workspace_id',$1,false), set_config('app.project_id',$2,false), set_config('app.user_id',$3,false)",
    [workspaceId, project, userId],
  );
}

async function snapshot() {
  const layouts = await migrator.query(
    'SELECT * FROM "StudioLayout" ORDER BY "viewKey"',
  );
  const revisions = await migrator.query(
    'SELECT * FROM "StudioLayoutRevision" ORDER BY "layoutId", revision',
  );
  const preferences = await migrator.query(
    'SELECT * FROM "ProjectListPreference" ORDER BY "listId"',
  );
  return [layouts.rows, revisions.rows, preferences.rows];
}

await admin.connect();
let created = false;
let migrationConnected = false;
let appConnected = false;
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
    await migrator.query(migrationSql(name));
  assert.equal(
    (
      await migrator.query(
        "SELECT to_regclass('\"StudioProfile\"') AS existing",
      )
    ).rows[0].existing,
    null,
  );

  await migrator.query('INSERT INTO "Workspace" (id, name) VALUES ($1, $2)', [
    workspaceId,
    "Synthetic AP05 organization",
  ]);
  await migrator.query(
    'INSERT INTO "Project" (id, "workspaceId", name) VALUES ($1, $2, $3), ($4, $2, $5)',
    [
      projectId,
      workspaceId,
      "Synthetic AP05 project",
      siblingId,
      "Synthetic sibling project",
    ],
  );
  await migrator.query(
    'INSERT INTO "user" (id, name, email, "updatedAt") VALUES ($1, $2, $3, CURRENT_TIMESTAMP)',
    [userId, "Synthetic AP05 user", userId + "@example.invalid"],
  );
  await setScope(migrator, projectId);
  for (const { module, entity, key, drafts } of history) {
    const id = randomUUID();
    await migrator.query(
      'INSERT INTO "StudioLayout" ("id", "workspaceId", "projectId", "module", "entity", "viewKey", "revision") VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, workspaceId, projectId, module, entity, key, drafts.length + 1],
    );
    for (const [index, layout] of drafts.entries()) {
      await migrator.query(
        'INSERT INTO "StudioLayoutRevision" ("workspaceId","projectId","layoutId","revision","status","name","schemaVersion","configuration","createdBy","updatedBy","publishedBy","publishedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$9,CURRENT_TIMESTAMP)',
        [
          workspaceId,
          projectId,
          id,
          index + 1,
          index === drafts.length - 1 ? "published" : "archived",
          key,
          layout.schemaVersion,
          JSON.stringify(layout),
          userId,
        ],
      );
    }
    const layout = drafts.at(-1)!;
    await migrator.query(
      'INSERT INTO "StudioLayoutRevision" ("workspaceId","projectId","layoutId","revision","status","name","schemaVersion","configuration","createdBy","updatedBy") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)',
      [
        workspaceId,
        projectId,
        id,
        drafts.length + 1,
        "draft",
        key + " draft",
        layout.schemaVersion,
        JSON.stringify(layout),
        userId,
      ],
    );
  }
  await migrator.query(
    'INSERT INTO "ProjectListPreference" ("workspaceId","projectId","userId","listId","preferences") VALUES ($1,$2,$3,$4,$5)',
    [
      workspaceId,
      projectId,
      userId,
      "studio.table:" + articleListTable.id,
      JSON.stringify({
        revision: 8,
        preferences: {
          schemaVersion: 1,
          activeId: "legacy-stock",
          defaultId: "legacy-stock",
          quick: articleListTable.standardLayout,
          views: [
            {
              id: "legacy-stock",
              name: "Synthetic previous stock view",
              layout: articleListTable.standardLayout,
            },
          ],
        },
      }),
    ],
  );

  const before = await snapshot();
  assert.deepEqual(
    before.map(({ length }) => length),
    [4, 9, 1],
  );
  await migrator.query(migrationSql(migration));
  assert.deepEqual(await snapshot(), before);
  for (const table of [
    "StudioProfile",
    "StudioProfileRevision",
    "StudioProfileLayoutReference",
    "StudioOrganizationTemplate",
  ])
    assert.equal(
      Number(
        (await migrator.query(`SELECT count(*) FROM "${table}"`)).rows[0].count,
      ),
      0,
    );

  await app.connect();
  appConnected = true;
  const count = async () =>
    Number(
      (await app.query('SELECT count(*) FROM "StudioLayoutRevision"')).rows[0]
        .count,
    );
  assert.equal(await count(), 0);
  await setScope(app, projectId);
  assert.equal(await count(), 9);
  await setScope(app, siblingId);
  assert.equal(await count(), 0);
  assert.equal(
    (
      await app.query(
        `SELECT has_table_privilege(current_user,'"StudioProfileRevision"','UPDATE') AS update`,
      )
    ).rows[0].update,
    false,
  );
  console.log(
    "AP06 migration preserves 4 layout series, 9 AP01–AP05 revisions and the personal AP04 named/default view. No profiles activated. Real-role scoped reads and immutable revision grants confirmed.",
  );
} finally {
  if (appConnected) await app.end();
  if (migrationConnected) await migrator.end();
  if (created) await admin.query(`DROP DATABASE "${database}"`);
  await admin.end();
}
