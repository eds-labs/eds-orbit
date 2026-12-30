/** Local synthetic sidebar acceptance. No worker, provider or external delivery. */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { loadWorktreeTestEnv, isLocalTestDatabase } from "./test-database.ts";
import { moduleCatalog } from "../packages/module-contracts/src/catalog.ts";

if (!loadWorktreeTestEnv()) throw new Error("ISOLATED_WORKTREE_REQUIRED");
const testApp = new URL(process.env.TEST_DATABASE_URL!),
  testAuth = new URL(process.env.TEST_AUTH_DATABASE_URL!);
if (
  !isLocalTestDatabase(testApp) ||
  !isLocalTestDatabase(testAuth) ||
  testApp.pathname !== testAuth.pathname
)
  throw new Error("MATCHING_LOCAL_TEST_DATABASES_REQUIRED");
const odsFixture = Boolean(process.env.ODS04_MODE);
const odsOff = process.env.ODS04_STUDIO === "off";
const odsLabel = odsOff ? "ods04-off" : "ods04";
const isolatedParity = process.env.ODS02_PARITY_ISOLATED === "1";
const webPort = odsFixture ? (odsOff ? 4342 : 4340) : isolatedParity ? 4350 : process.env.E2E_ODS06 === "1" ? 4352 : 4320;
const apiPort = webPort + 1;
Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL,
  APP_ORIGIN: `http://localhost:${webPort}`,
  PORT: String(apiPort),
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  ORBIT_ENTITLEMENT_MODE: "internal",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ...(process.env.E2E_AP04_08C === "1" ? { ORBIT_CONNECTIONS: "true" } : {}),
  ORBIT_AGENTS: "true",
  ORBIT_ADMINISTRATION: "true",
  ORBIT_ACCOUNT: "true",
  ORBIT_WORK_PM: "true",
  ORBIT_KNOWLEDGE_WORKSPACE: "true",
  ORBIT_FILES: "true",
  FILES_BACKEND: "database",
  FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  WEBMAIL_ORIGIN: "http://webmail.example.invalid",
  WEBMAIL_BRIDGE_SECRET: randomBytes(32).toString("hex"),
  ...(process.env.E2E_ERP_FAVORITES === "1" ? { ORBIT_HOME_WIDGETS: "true" } : {}),
});
const modules = moduleCatalog.filter(
  (module) => module.status === "implemented",
);
for (const module of modules)
  if (module.installationFlag) process.env[module.installationFlag] = "true";
const { buildServer } = await import("../apps/api/src/server.ts");
const { authDb, scoped, closeDatabase } =
  await import("../packages/db/src/index.ts");
const { makeAuth } = await import("../apps/api/src/auth.ts");
const app = await buildServer();
const users: string[] = [],
  workspaces: string[] = [];
async function account(name: string) {
  const email = `${randomUUID()}@example.invalid`,
    password = randomBytes(24).toString("base64url");
  const created = await makeAuth().api.signUpEmail({
    body: { email, password, name },
  });
  users.push(created.user.id);
  return { email, password, userId: created.user.id };
}
const owner = await account(
  odsFixture ? "Orbit Design Fixture" : "Synthetic sidebar owner",
);
if (process.env.E2E_STUDIO && process.env.E2E_STUDIO !== "off") {
  await authDb.user.update({
    where: { id: owner.userId },
    data: { role: "admin" },
  });
}
const viewer = await account("Synthetic sidebar viewer");
const counter = process.env.E2E_AP04_07 === "1"
  ? await account("Synthetic inventory counter")
  : null;
async function workspace(name: string) {
  const row = await authDb.workspace.create({
    data: {
      name,
      members: {
        create: [
          { userId: owner.userId, role: "owner" },
          { userId: viewer.userId, role: "viewer" },
          ...(counter ? [{ userId: counter.userId, role: "viewer" }] : []),
        ],
      },
    },
  });
  workspaces.push(row.id);
  return row.id;
}
async function project(
  workspaceId: string,
  name: string,
  enabled: readonly string[],
) {
  const row = await authDb.project.create({
    data: { workspaceId, name, timezone: "Europe/Berlin" },
  });
  await authDb.projectMember.create({
    data: {
      workspaceId,
      projectId: row.id,
      userId: viewer.userId,
      role: "viewer",
    },
  });
  if (counter) await authDb.projectMember.create({
    data: { workspaceId, projectId: row.id, userId: counter.userId, role: "editor" },
  });
  await scoped(workspaceId, row.id, async (tx) => {
    for (const module of modules)
      await tx.projectModule.create({
        data: {
          workspaceId,
          projectId: row.id,
          moduleId: module.id,
          moduleVersion: module.version,
          enabled: enabled.includes(module.id),
        },
      });
  });
  return row.id;
}
const workspaceId = await workspace(
  "Synthetic organization – long international operations name",
);
const projectId = await project(
  workspaceId,
  "Synthetic long project for business navigation acceptance",
  modules.map((m) => m.id),
);
let shippingConnection: { id: string; label: string; carrierId: string } | undefined;
if (process.env.E2E_AP04_08C === "1") {
  const tenant = { workspaceId, projectId };
  const carrier = await scoped(workspaceId, projectId, (tx) =>
    tx.logisticsCarrier.create({
      data: { ...tenant, id: randomUUID(), code: "AP04-UX-01-TEST", name: "Synthetic API carrier" },
    }),
  );
  const { id, label } = await authDb.connection.create({
    data: {
      ...tenant,
      scope: "project",
      provider: "shipping:ap04-ux-01-test",
      label: "Synthetic carrier sandbox",
      config: { environment: "test" },
      createdBy: owner.userId,
      grants: {
        create: {
          ...tenant,
          createdBy: owner.userId,
          purposes: ["shipping"],
          modules: ["logistics"],
        },
      },
    },
  });
  shippingConnection = { id, label, carrierId: carrier.id };
}
const channelTariffFixture = process.env.E2E_AP04_12_COMMERCE === "1";
if (channelTariffFixture) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const installation = await tx.commerceInstallation.create({ data: {
      ...tenant, name: "Synthetic channel fixture", connectorType: "test-shop", status: "active",
    } });
    const account = await tx.commercePlatformAccount.create({ data: {
      ...tenant, installationId: installation.id, platformType: "test-shop", providerNamespace: "local-fixture",
      externalAccountId: "tariff-fixture", name: "Synthetic shop account", status: "active",
    } });
    await tx.commerceChannel.create({ data: {
      ...tenant, accountId: account.id, externalChannelId: "ap04-12", name: "Synthetic tariff channel",
      kind: "shop", locale: "en", currency: "EUR", status: "active",
    } });
  });
}
if (process.env.E2E_SALES_EXPORT_EVIDENCE === "1") {
  process.env.ORBIT_SALES_CROSS_BORDER_PROJECT_ID = projectId;
  delete process.env.ORBIT_SALES_VIES_PROJECT_ID;
}
// A retained local-only draft populates the narrow-screen list; never approve,
// schedule or connect an account in this fixture.
await scoped(workspaceId, projectId, async (tx) => {
  await tx.socialPost.create({
    data: {
      id: randomUUID(),
      workspaceId,
      projectId,
      title:
        "Synthetischer Entwurf für internationale Zusammenarbeit und mehrsprachige Kundenkommunikation",
      baseText:
        "Synthetic retained draft for long-label responsive navigation acceptance. No publication.",
      scheduleTimezone: "Europe/Berlin",
      createdBy: owner.userId,
    },
  });
});
const independentProjectId = await project(
  workspaceId,
  "Independent Social Portal Contracts HR",
  ["social", "customer-portal", "contracts", "hr"],
);
const secondWorkspaceId = await workspace("Synthetic separate organization");
const secondProjectId = await project(
  secondWorkspaceId,
  "Separate organization navigation",
  modules.map((m) => m.id),
);
await authDb.projectMemberModuleRole.create({
  data: {
    workspaceId,
    projectId,
    userId: viewer.userId,
    moduleId: "sales",
    role: "none",
  },
});
const file = odsFixture
  ? `.runtime/${odsLabel}-browser.json`
  : isolatedParity ? ".runtime/ods02-parity-browser.json" : ".runtime/business-sidebar-browser.json";
writeFileSync(
  file,
  JSON.stringify({
    owner,
    viewer,
    workspaceId,
    projectId,
    independentProjectId,
    secondWorkspaceId,
    secondProjectId,
  }),
  { mode: 0o600 },
);
const legacySeed = odsFixture
  ? `.runtime/${odsLabel}-e2e-user.json`
  : isolatedParity ? ".runtime/ods02-parity-e2e-user.json" : ".runtime/business-sidebar-e2e-user.json";
writeFileSync(
  legacySeed,
  JSON.stringify({ ...owner, workspaceId, projectId, secondProjectId, shippingConnection }),
  { mode: 0o600 },
);
const favoritesFixture = process.env.E2E_ERP_FAVORITES === "1";
const planningFixture = process.env.E2E_AP04_03 === "1";
const warehouseWorkspaceFixture = process.env.E2E_AP04_11 === "1";
const articleStudioFixture = process.env.E2E_ODS06 === "1" && process.env.E2E_STUDIO === "full";
if (favoritesFixture || planningFixture || warehouseWorkspaceFixture || articleStudioFixture || channelTariffFixture) {
  const { defaultEntitlements, setEntitlementsResolver } =
    await import("../apps/api/src/platform/entitlements/entitlements.ts");
  const baseline = defaultEntitlements();
  const licensed = defaultEntitlements(true);
  const { modulesAllowed, license } = licensed;
  if (!modulesAllowed || !license) throw new Error("Missing test entitlements");
  const extraModules = [
    ...(favoritesFixture ? ["representatives"] : []),
    ...(channelTariffFixture ? ["commerce"] : []),
  ];
  const primary = extraModules.length ? {
    ...licensed,
    modulesAllowed: new Set([...modulesAllowed, ...extraModules]),
    license: {
      ...license,
      modules: { ...license.modules, ...Object.fromEntries(extraModules.map(id => [id, "active" as const])) },
    },
  } : licensed;
  setEntitlementsResolver((id) => (id === workspaceId ? primary : baseline));
}
await app.listen({ host: "127.0.0.1", port: apiPort });
console.log(
  `Synthetic browser API ready on ${apiPort}; external writes disabled; no worker.`,
);
let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.server.closeAllConnections();
    await app.close();
    for (const id of workspaces)
      await authDb.workspace.delete({ where: { id } });
    await authDb.user.deleteMany({ where: { id: { in: users } } });
    await closeDatabase();
    if (
      existsSync(file) &&
      JSON.parse(readFileSync(file, "utf8")).projectId === projectId
    )
      rmSync(file, { force: true });
    if (
      existsSync(legacySeed) &&
      JSON.parse(readFileSync(legacySeed, "utf8")).projectId === projectId
    )
      rmSync(legacySeed, { force: true });
    process.exit(0);
  });
