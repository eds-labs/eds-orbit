/** Synthetic AP08.01 browser fixture. Uses this worktree's local Postgres only. */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  loadWorktreeTestEnv,
  testUrlKeys,
  worktreeTestDatabase,
} from "./test-database.ts";

const operation = process.argv[2];
if (operation !== "seed" && operation !== "serve")
  throw new Error("Use seed or serve");
if (loadWorktreeTestEnv() !== worktreeTestDatabase(process.cwd()))
  throw new Error("Prepare this worktree's isolated test database first");
for (const key of testUrlKeys) process.env[key.slice(5)] = process.env[key];

const directory = ".runtime/ap08";
const fixtureFile = `${directory}/browser-user.json`;
const mode = process.env.E2E_AP08_MODE ?? "studio";
if (!["studio", "native", "unlicensed"].includes(mode))
  throw new Error("Use studio, native or unlicensed");
Object.assign(process.env, {
  APP_ORIGIN: "http://localhost:4320",
  REDIS_URL: "redis://127.0.0.1:56379",
  AUTH_SECRET: randomBytes(32).toString("base64url"),
  ORBIT_SETUP_TOKEN: randomBytes(32).toString("base64url"),
  CREDENTIAL_KEY: randomBytes(32).toString("hex"),
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  ORBIT_ENTITLEMENT_MODE: mode === "unlicensed" ? "licensed" : "internal",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_ADMINISTRATION: "true",
  ORBIT_ACCOUNT: "true",
  ORBIT_SALES: "true",
  ORBIT_FINANCE: "true",
  ORBIT_STUDIO_SALES_WORKSPACES: String(mode !== "native"),
  ORBIT_STUDIO_ARTICLE: "false",
  ORBIT_STUDIO_ARTICLE_FULL: "false",
  ORBIT_STUDIO_ADVANCED: "false",
  ORBIT_STUDIO_PARTNER: "false",
  ORBIT_STUDIO_PARTNER_FULL: "false",
  ORBIT_STUDIO_CUSTOMERS: "false",
  ORBIT_STUDIO_SUPPLIERS: "false",
  ORBIT_STUDIO_TABLES: "false",
  ORBIT_STUDIO_QUICK_EDIT: "false",
  ORBIT_STUDIO_PROFILES: "false",
  LOG_LEVEL: "warn",
});

const { authDb, scoped, closeDatabase } =
  await import("../packages/db/src/index.ts");

if (operation === "seed") {
  const { makeAuth } = await import("../apps/api/src/auth.ts");
  try {
    const email = `ap08-${randomUUID()}@example.invalid`;
    const password = randomBytes(24).toString("base64url");
    const { user } = await makeAuth().api.signUpEmail({
      body: { email, password, name: "Synthetic Orders owner" },
    });
    await authDb.user.update({
      where: { id: user.id },
      data: { role: "admin", locale: "en" },
    });
    const workspace = await authDb.workspace.create({
      data: {
        name: "AP08 Orders Acceptance",
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    const project = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "AP08 Synthetic Orders",
        language: "en",
        timezone: "Europe/Berlin",
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    await authDb.organizationModule.createMany({
      data: ["sales", "finance"].map((moduleId) => ({
        workspaceId: workspace.id,
        moduleId,
        enabled: true,
        changedBy: user.id,
      })),
    });
    const tenant = { workspaceId: workspace.id, projectId: project.id };
    await scoped(workspace.id, project.id, async (tx) => {
      await tx.projectModule.createMany({
        data: ["sales", "finance"].map((moduleId) => ({
          ...tenant,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        })),
      });
      const name =
        "AP08 Orders Customer With a Long Synthetic Company Name GmbH";
      const partner = await tx.financeCounterparty.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name,
          normalizedName: name.toLowerCase(),
          roles: ["customer"],
        },
      });
      const company = await tx.crmCompany.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name,
          counterpartyId: partner.id,
          externalKey: "ap08-browser-partner",
        },
      });
      const createdAt = new Date("2026-01-15T12:00:00Z");
      const records = Array.from({ length: 126 }, (_, index) => {
        const number = index + 1;
        const closed = number % 3 === 0;
        return {
          orderId: randomUUID(),
          offerId: randomUUID(),
          externalKey: `AP08-ORDER-${String(number).padStart(3, "0")}`,
          closed,
          line: {
            description:
              number === 126
                ? "Isolated last-page service"
                : "Synthetic consulting service",
            quantity: 1,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        };
      });
      await tx.financeSaleOffer.createMany({
        data: records.map(({ offerId, externalKey, line }) => ({
          ...tenant,
          id: offerId,
          companyId: company.id,
          revision: 1,
          externalKey,
          createdAt,
          acceptedAt: createdAt,
          acceptedBy: user.id,
          snapshot: {
            currency: "EUR",
            businessType: "B2B",
            recipient: {
              name,
              address: "1 Sample Road, Example City",
              country: "DE",
            },
            lines: [line],
          },
        })),
      });
      await tx.financeSaleOrder.createMany({
        data: records.map(({ orderId, offerId, externalKey, closed }) => ({
          ...tenant,
          id: orderId,
          offerId,
          externalKey,
          createdAt,
          status: closed ? "closed" : "open",
        })),
      });
      await tx.financeSaleLine.createMany({
        data: records.map(({ orderId, closed, line }) => ({
          ...tenant,
          id: randomUUID(),
          orderId,
          position: 0,
          ...line,
          canceled: closed ? 1 : 0,
        })),
      });
    });
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(fixtureFile, JSON.stringify({ email, password, ...tenant }), {
      mode: 0o600,
    });
    console.log("Seeded 126 isolated synthetic Sales orders");
  } finally {
    await closeDatabase();
  }
} else {
  if (mode === "unlicensed") {
    const { defaultEntitlements, setEntitlementsResolver } =
      await import("../apps/api/src/platform/entitlements/entitlements.ts");
    const { workspaceId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      workspaceId: string;
    };
    setEntitlementsResolver((id) => {
      if (id !== workspaceId)
        throw new Error(
          "Only the synthetic orders workspace is licensed in this fixture",
        );
      return defaultEntitlements();
    });
  }
  const { buildServer } = await import("../apps/api/src/server.ts");
  const api = await buildServer();
  await api.listen({ port: 4321, host: "127.0.0.1" });
  console.log(`AP08.01 browser fixture ready (${mode})`);
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, async () => {
      if (stopping) return;
      stopping = true;
      const deadline = setTimeout(() => {
        console.error("Timed out closing the isolated AP08 browser fixture");
        process.exit(1);
      }, 10_000).unref();
      try {
        await api.close();
        await closeDatabase();
      } finally {
        clearTimeout(deadline);
      }
      process.exit(0);
    });
}
