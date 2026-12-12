/** Synthetic Orbit Studio 09 browser fixture. Run from the repository root. */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  loadWorktreeTestEnv,
  testUrlKeys,
  worktreeRedisNamespace,
} from "../../../scripts/test-database.ts";
import { moduleCatalog } from "../../../packages/module-contracts/src/catalog.ts";

const browserEnvironment = ".runtime/studio09-browser.env";
const hash = createHash("sha256")
  .update(process.cwd())
  .digest("hex")
  .slice(0, 6);
const browserDatabase = `orbit_test_studio09_browser_${hash}`;

async function prepareDatabase() {
  const basis = loadWorktreeTestEnv();
  if (!basis?.startsWith("orbit_test_") || basis === browserDatabase)
    throw new Error(
      "Run scripts/test-db-for-worktree.ts before preparing the browser fixture.",
    );
  const urls = testUrlKeys.map((key) => {
    const url = new URL(process.env[key]!);
    url.pathname = "/" + browserDatabase;
    return [key, url.toString()] as const;
  });
  const primary = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  primary.pathname = "/postgres";
  const { Client } = await import("pg");
  const admin = new Client({ connectionString: primary.toString() });
  await admin.connect();
  try {
    const present = await admin.query(
      "SELECT 1 FROM pg_database WHERE datname=$1",
      [browserDatabase],
    );
    if (!present.rowCount)
      await admin.query(
        `CREATE DATABASE "${browserDatabase}" OWNER orbit_migrator TEMPLATE template0`,
      );
    execFileSync(
      process.execPath,
      ["--import", "tsx", "scripts/db-deploy.ts"],
      {
        env: {
          ...process.env,
          ...Object.fromEntries(urls.map(([key, url]) => [key.slice(5), url])),
        },
        stdio: "inherit",
      },
    );
    await admin.query(
      `GRANT CONNECT ON DATABASE "${browserDatabase}" TO orbit_app, orbit_auth`,
    );
    const namespace = worktreeRedisNamespace(browserDatabase);
    await writeFile(
      browserEnvironment,
      [
        ...urls.map(([key, url]) => `${key}=${url}`),
        `QUEUE_NAMESPACE=${namespace}`,
        `PUBLISHER_INSTANCE_ID=${namespace}`,
      ].join("\n") + "\n",
      { mode: 0o600 },
    );
  } finally {
    await admin.end();
  }
  console.log("The dedicated Studio 09 browser database is ready.");
}

if (process.argv.includes("--prepare")) {
  await prepareDatabase();
  process.exit(0);
}

if (loadWorktreeTestEnv(browserEnvironment) !== browserDatabase)
  throw new Error(
    "Prepare the isolated Studio 09 browser database with --prepare.",
  );

const port = 4391;
const origin = "http://localhost:4390";
const redis = new URL("redis://127.0.0.1:59609/1");
const secret = () => randomBytes(32).toString("hex");
Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL,
  MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL,
  REDIS_URL: redis.toString(),
  AUTH_SECRET: secret(),
  ORBIT_SETUP_TOKEN: secret(),
  CREDENTIAL_KEY: secret(),
  APP_ORIGIN: origin,
  PORT: String(port),
  LOG_LEVEL: "warn",
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  ORBIT_ENTITLEMENT_MODE: "internal",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_ADMINISTRATION: "true",
  ORBIT_ACCOUNT: "true",
  ORBIT_HOME_WIDGETS: "true",
  ORBIT_STUDIO_PROFILES: "true",
  ORBIT_STUDIO_DASHBOARDS: process.env.ORBIT_STUDIO_DASHBOARDS ?? "true",
  WEBMAIL_ORIGIN: "http://webmail.example.invalid",
  WEBMAIL_BRIDGE_SECRET: secret(),
});
const modules = moduleCatalog.filter(
  (module) => module.status === "implemented",
);
const enabled = new Set([
  "ads",
  "cms",
  "crm",
  "finance",
  "inventory",
  "issues",
  "knowledge",
  "logistics",
  "marketing",
  "purchasing",
  "sales",
  "seo",
  "social",
  "support",
  "webmail",
  "work",
]);
for (const module of modules)
  if (module.installationFlag)
    process.env[module.installationFlag] = String(enabled.has(module.id));

const { buildServer } = await import("../../api/src/server.ts");
const { makeAuth } = await import("../../api/src/auth.ts");
const { authDb, scoped, closeDatabase } =
  await import("../../../packages/db/src/index.ts");
const { matomoDayOffset, matomoSiteDay } =
  await import("../../api/src/modules/marketing/analytics/matomo-sync-data.ts");
const users: string[] = [];
const workspaces: string[] = [];
const auth = makeAuth();

async function account(name: string, admin = false) {
  const email = `${randomUUID()}@example.invalid`;
  const password = secret();
  const { user } = await auth.api.signUpEmail({
    body: { email, password, name },
  });
  users.push(user.id);
  if (admin)
    await authDb.user.update({
      where: { id: user.id },
      data: { role: "admin" },
    });
  return { email, password, userId: user.id };
}

async function clearFixture() {
  for (const id of workspaces) await authDb.workspace.delete({ where: { id } });
  await authDb.user.deleteMany({ where: { id: { in: users } } });
}

let server: Awaited<ReturnType<typeof buildServer>> | undefined;
try {
  const owner = await account("Robin Dashboard", true);
  const viewer = await account("Taylor Viewer");
  const org = await authDb.workspace.create({
    data: {
      name: "Synthetic Orbit Studio 09",
      members: {
        create: [
          { userId: owner.userId, role: "owner" },
          { userId: viewer.userId, role: "viewer" },
        ],
      },
    },
  });
  const workspaceId = org.id;
  workspaces.push(workspaceId);
  process.env.ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID = workspaceId;
  const timeZone = "Europe/Berlin";
  const project = await authDb.project.create({
    data: {
      workspaceId,
      name: "Dashboard demo",
      timezone: timeZone,
      language: "en",
    },
  });
  const projectId = project.id;
  await authDb.projectMember.create({
    data: { workspaceId, projectId, userId: viewer.userId, role: "viewer" },
  });
  const context = { workspaceId, projectId };
  await scoped(workspaceId, projectId, async (tx) => {
    await tx.projectModule.createMany({
      data: modules.map((module) => ({
        ...context,
        moduleId: module.id,
        moduleVersion: module.version,
        enabled: enabled.has(module.id),
      })),
    });
    const contact = await tx.supportContact.create({
      data: { ...context, id: randomUUID(), name: "Synthetic contact" },
    });
    const inbox = await tx.supportInbox.create({
      data: {
        ...context,
        id: randomUUID(),
        name: "Demo support",
        channels: ["email"],
        createdBy: owner.userId,
      },
    });
    await tx.supportTicket.createMany({
      data: [
        "Update onboarding request",
        "Delivery status question",
        "Renewal documentation",
      ].map((subject, index) => ({
        ...context,
        id: randomUUID(),
        number: index + 1,
        contactId: contact.id,
        inboxId: inbox.id,
        subject,
        channel: "email",
        status: index === 1 ? "open" : "new",
      })),
    });
    const connectorId = randomUUID();
    const site = { connectorId, siteId: 7, currency: "EUR" };
    await tx.entity.create({
      data: {
        ...context,
        kind: "matomo_schedules",
        data: {
          ...site,
          siteTimezone: timeZone,
          enabled: false,
          organicSearch: false,
          methods: ["VisitsSummary.get", "Actions.get"],
        },
      },
    });
    const today = matomoSiteDay(new Date(), timeZone);
    const days = Array.from({ length: 28 }, (_, index) => index + 1);
    await tx.entity.createMany({
      data: days
        .filter((day) => day !== 2)
        .flatMap((day) => {
          const sample = {
            ...site,
            source: "matomo",
            synthetic: false,
            segment: null,
            timezone: timeZone,
            date: matomoDayOffset(today, -day),
          };
          const sessions = day === 4 ? 0 : 7 + ((day * 17) % 46);
          // The isolated historical fixture follows the same contract as stored reports.
          // No provider connection, credential or worker is configured.
          return [
            {
              ...context,
              kind: "metrics",
              data: {
                ...sample,
                accountId: "ap09-visits",
                reportMethod: "VisitsSummary.get",
                sessions,
              },
            },
            {
              ...context,
              kind: "metrics",
              data: {
                ...sample,
                accountId: "ap09-actions",
                reportMethod: "Actions.get",
                pageviews: sessions * 3,
              },
            },
          ];
        }),
    });
  });
  const path = resolve(process.env.E2E_SEED ?? ".runtime/studio09-user.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify({
      ...owner,
      viewer,
      workspaceId,
      projectId,
    }),
    { mode: 0o600 },
  );
  server = await buildServer();
  await server.listen({ host: "127.0.0.1", port });
  console.log(`Synthetic Studio 09 API ready on ${port}.`);
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, async () => {
      if (stopping) return;
      stopping = true;
      server?.server.closeAllConnections();
      await server?.close();
      try {
        await clearFixture();
      } finally {
        await closeDatabase();
      }
    });
} catch (error) {
  try {
    await server?.close();
    await clearFixture();
  } finally {
    await closeDatabase();
  }
  throw error;
}
