/** Synthetic AP02 browser fixture. Run through tsx with an isolated local env. */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { makeAuth } from "../apps/api/src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../apps/api/src/platform/entitlements/entitlements.ts";
import { insertArticle } from "../apps/api/src/modules/inventory/articles.ts";
import { registerModules } from "../apps/api/src/modules/registry.ts";
import { buildServer } from "../apps/api/src/server.ts";
import { authDb, scoped, closeDatabase } from "../packages/db/src/index.ts";
import { isLocalTestDatabase } from "./test-database.ts";

const seedFile = ".runtime/ap02/browser-user.json";
const mode = process.argv[2];
if (mode !== "seed" && mode !== "serve")
  throw new Error("Use `seed` or `serve`");
const endpoints = [
  "DATABASE_URL",
  "AUTH_DATABASE_URL",
  "TEST_DATABASE_URL",
  "TEST_AUTH_DATABASE_URL",
] as const;
const databases = new Set(
  endpoints.map((key) => {
    const value = process.env[key];
    if (!value) throw new Error(`Missing local AP02 ${key}`);
    const url = new URL(value);
    const namedAp02 =
      url.hostname === "127.0.0.1" &&
      url.port === "55442" &&
      url.pathname === "/orbit_ap02";
    const worktreeTest =
      isLocalTestDatabase(url) && url.pathname.startsWith("/orbit_test_");
    if (!namedAp02 && !worktreeTest)
      throw new Error("Use an isolated local AP02 or worktree test database");
    return `${url.host}${url.pathname}`;
  }),
);
if (databases.size !== 1)
  throw new Error("DB roles must point to the same isolated AP02 database");
const redis = process.env.REDIS_URL && new URL(process.env.REDIS_URL);
if (!redis || !["127.0.0.1", "localhost"].includes(redis.hostname))
  throw new Error("Use isolated local Redis for this fixture");
if (process.env.EXECUTION_MODE !== "test")
  throw new Error("Set EXECUTION_MODE=test for this fixture");
Object.assign(process.env, {
  APP_ORIGIN: "http://localhost:4320",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_FINANCE: "true",
  ORBIT_CRM: "true",
  ORBIT_SALES: "true",
  ORBIT_INVENTORY: "true",
  ORBIT_PURCHASING: "true",
  ORBIT_ENTITLEMENT_MODE: "internal",
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  LOG_LEVEL: "silent",
});

if (mode === "seed") {
  try {
    await seed();
  } finally {
    await closeDatabase();
  }
} else {
  await serve();
}

async function seed() {
  mkdirSync(".runtime/ap02", { recursive: true });
  registerModules();
  if (existsSync(seedFile)) {
    const existing = JSON.parse(readFileSync(seedFile, "utf8")) as {
      projectId: string;
      workspaceId: string;
      userId: string;
    };
    if (
      await authDb.project.findUnique({
        where: { id: existing.projectId },
        select: { id: true },
      })
    ) {
      await ensurePurchasingArticle(
        existing.workspaceId,
        existing.projectId,
        existing.userId,
      );
      console.log("Preserved the existing isolated AP02 browser fixture");
      return;
    }
  }
  const email = `ap02-browser-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const { user } = await makeAuth().api.signUpEmail({
    body: { email, password, name: "Synthetic AP02 owner" },
  });
  const workspace = await authDb.workspace.create({
    data: {
      name: "AP02 browser workspace",
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  const project = await authDb.project.create({
    data: {
      workspaceId: workspace.id,
      name: "AP02 synthetic sales and purchasing",
      language: "en",
      timezone: "Europe/Berlin",
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  const tenant = { workspaceId: workspace.id, projectId: project.id };
  const partner = await scoped(workspace.id, project.id, async (tx) => {
    await tx.projectModule.createMany({
      data: ["crm", "sales", "finance", "purchasing", "inventory"].map(
        (moduleId) => ({
          ...tenant,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        }),
      ),
    });
    const partner = await tx.financeCounterparty.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name: "AP02 Synthetic Customer",
        normalizedName: "ap02 synthetic customer",
        roles: ["customer", "supplier"],
      },
    });
    const company = await tx.crmCompany.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name: partner.name,
        counterpartyId: partner.id,
        externalKey: "ap02-customer",
      },
    });
    for (let index = 1; index <= 12; index++) {
      const offer = await tx.financeSaleOffer.create({
        data: {
          ...tenant,
          id: randomUUID(),
          companyId: company.id,
          revision: 1,
          externalKey: `AP02-OFFER-${String(index).padStart(2, "0")}`,
          snapshot: { recipient: { name: partner.name }, lines: [] },
        },
      });
      if (index !== 1) continue;
      const order = await tx.financeSaleOrder.create({
        data: {
          ...tenant,
          id: randomUUID(),
          offerId: offer.id,
          externalKey: "AP02-SALES-ORDER-01",
        },
      });
      const delivery = await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          orderId: order.id,
          externalKey: "AP02-DELIVERY-01",
          requestHash: "synthetic",
          lines: [],
          deliveredOn: new Date(),
        },
      });
      const issuer = await tx.financeIssuerRelease.create({
        data: {
          ...tenant,
          id: randomUUID(),
          profileVersion: 1,
          approvedBy: user.id,
          snapshot: { bank: "synthetic only" },
        },
      });
      await tx.financeIssuedInvoice.create({
        data: {
          ...tenant,
          id: randomUUID(),
          number: "AP02-INVOICE-01",
          deliveryId: delivery.id,
          issuerReleaseId: issuer.id,
          snapshot: { address: "synthetic only" },
          pdf: readFileSync("apps/api/tests/fixtures/finance/invoice.pdf"),
          sha256: "synthetic",
        },
      });
    }
    return partner;
  });
  await ensurePurchasingArticle(workspace.id, project.id, user.id);
  writeFileSync(
    seedFile,
    JSON.stringify({
      email,
      password,
      userId: user.id,
      projectId: project.id,
      workspaceId: workspace.id,
      partnerId: partner.id,
    }),
    { mode: 0o600 },
  );
  console.log("Isolated AP02 browser seed ready");
}

async function ensurePurchasingArticle(
  workspaceId: string,
  projectId: string,
  userId: string,
) {
  await scoped(workspaceId, projectId, async (tx) => {
    const sku = "AP02-SOURCE-ARTICLE";
    if (
      await tx.inventoryArticle.findFirst({
        where: { workspaceId, projectId, sku },
        select: { id: true },
      })
    )
      return;
    await insertArticle(
      tx,
      { workspaceId, projectId, userId, role: "owner" },
      {
        sku,
        name: "AP02 Synthetic Purchasing Article",
        baseUnitCode: "piece",
        ean: "04006381333931",
        activate: true,
      },
    );
  });
}

async function serve() {
  const fixture = JSON.parse(readFileSync(seedFile, "utf8")) as {
    workspaceId: string;
  };
  const grant = defaultEntitlements();
  const allowed = new Set([...(grant.modulesAllowed ?? []), "purchasing"]);
  const modules = { ...grant.license!.modules, purchasing: "active" as const };
  setEntitlementsResolver((workspaceId) =>
    workspaceId === fixture.workspaceId
      ? {
          ...grant,
          modulesAllowed: allowed,
          license: { ...grant.license!, modules },
        }
      : grant,
  );
  const app = await buildServer();
  await app.listen({ port: 4321, host: "127.0.0.1" });
  console.log("Isolated AP02 browser API ready");
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      await app.close();
      await closeDatabase();
      process.exit(0);
    });
  }
}
