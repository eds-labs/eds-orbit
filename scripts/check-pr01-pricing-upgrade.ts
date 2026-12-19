/** Seed with a baseline API checkout, then verify the same fixtures through either API version. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { authDb, closeDatabase, scoped } from "../packages/db/src/index.ts";
import type { buildServer as buildServerType } from "../apps/api/src/server.ts";
import type { OrderDraftPricePreviewView } from "../packages/schemas/src/sales-order-draft.ts";

const [phase, apiRoot] = process.argv.slice(2);
const expectedMigrations = process.env.PRICING_UPGRADE_MIGRATIONS ?? "202612180001_sales_pricing_drafts";
const addedMigrations = expectedMigrations === "" ? [] : expectedMigrations.split(",");
assert.ok(addedMigrations.every((name) => /^[0-9]{12}_[a-z0-9_]+$/.test(name)));
assert.equal(new Set(addedMigrations).size, addedMigrations.length);
const includeReceipt = process.env.PRICING_UPGRADE_INCLUDE_RECEIPT === "1";
const url = new URL(process.env.DATABASE_URL!);
if (
  !["seed", "verify"].includes(phase ?? "") ||
  process.env.EXECUTION_MODE !== "test" ||
  process.env.ENABLE_EXTERNAL_WRITES !== "false" ||
  url.hostname !== "127.0.0.1" ||
  !/^\/orbit_(?:test_[a-z0-9_]+|pr0[12][a-z0-9_]*)$/.test(url.pathname)
)
  throw new Error(
    "Use an isolated, named loopback test database and pass seed or verify",
  );

const seed = JSON.parse(readFileSync(process.env.PR01_BROWSER_SEED ?? ".runtime/e2e-user.json", "utf8")) as {
  projectId: string;
  email: string;
  password: string;
};
const project = await authDb.project.findUniqueOrThrow({
  where: { id: seed.projectId },
});
process.env.ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID = project.workspaceId;
const tenant = { workspaceId: project.workspaceId, projectId: project.id };
const routes = "/api/projects/" + seed.projectId;
const pricing = "/sales/pricing";
const salesOrder = "/finance/sales/order-drafts";
const purchases = "/purchasing/order-drafts";
const output = process.env.PR01_UPGRADE_SNAPSHOT ?? ".runtime/pr01-upgrade.json";
const { buildServer } = (await import(
  pathToFileURL(resolve(apiRoot ?? ".", "apps/api/src/server.ts")).href
)) as { buildServer: typeof buildServerType };
const app = await buildServer();
const origin = process.env.APP_ORIGIN!;
const auth = await app.inject({
  method: "POST",
  url: "/api/auth/sign-in/email",
  headers: { origin },
  payload: { email: seed.email, password: seed.password },
});
assert.equal(auth.statusCode, 200);
const cookies = auth.headers["set-cookie"];
const cookie = (Array.isArray(cookies) ? cookies : [cookies!])
  .map((v) => v.split(";")[0])
  .join("; ");

async function request<T extends object = { id: string }>(
  method: "GET" | "POST",
  path: string,
  payload?: object,
) {
  const response = await app.inject({
    method,
    url: routes + path,
    headers: { origin, cookie },
    ...(payload ? { payload } : {}),
  });
  const result = response.json<T & { error?: { code: string } }>();
  assert.ok(
    response.statusCode < 300,
    `${method} ${path}: ${response.statusCode} ${result.error?.code}`,
  );
  return result;
}

const uri = new URL(process.env.MIGRATION_DATABASE_URL!);
assert.equal(uri.hostname, url.hostname);
assert.equal(uri.port, url.port);
assert.equal(uri.pathname, url.pathname);
const migrator = new Client({ connectionString: uri.toString() });
await migrator.connect();

async function ledger() {
  const rows = await migrator.query<{
    migration_name: string;
    checksum: string;
  }>(
    'SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
  );
  return rows.rows;
}

try {
  if (phase === "seed") {
    await scoped(tenant.workspaceId, tenant.projectId, async (tx) => {
      for (const moduleId of ["inventory", "sales", "finance", "purchasing"])
        await tx.projectModule.upsert({
          where: { workspaceId_projectId_moduleId: { ...tenant, moduleId } },
          create: {
            ...tenant,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          },
          update: { enabled: true },
        });
    });
    const suffix = randomUUID().slice(0, 7).toUpperCase();
    const article = await request("POST", "/inventory/articles", {
      sku: `PR01-UP-${suffix}`,
      name: "Synthetic upgrade article",
      baseUnitCode: "piece",
      ...(includeReceipt && { location: "Synthetic purchase receipt bay" }),
      activate: true,
    });
    const customer = await request("POST", "/sales/customers", {
      partnerName: `Synthetic upgrade buyer ${suffix}`,
    });
    const supplier = await request("POST", "/purchasing/suppliers", {
      partnerName: `Synthetic upgrade supplier ${suffix}`,
    });
    const sourcePath = `/purchasing/suppliers/${supplier.id}/sources`;
    const source = await request<{ id: string; version: number }>(
      "POST",
      sourcePath,
      { articleId: article.id, supplierSku: suffix },
    );
    const sourcePricePath = `${sourcePath}/${source.id}/prices`;
    const sourcePrice = await request<{ id: string; sourceVersion: number }>(
      "POST",
      sourcePricePath,
      {
        version: source.version,
        currency: "EUR",
        unitCode: "piece",
        net: "12.345001",
        validFrom: "2026-01-01",
      },
    );
    const purchase = await request("POST", purchases, {
      requestId: randomUUID(),
      supplierId: supplier.id,
      currency: "EUR",
      priceOn: "2026-12-01",
      language: "en",
      lines: [
        {
          sourceId: source.id,
          expectedSourceVersion: sourcePrice.sourceVersion,
          expectedPriceId: sourcePrice.id,
          unitCode: "piece",
          quantity: "2",
        },
      ],
    });
    const { id: issuedId, lines: issuedLines } = await request<{
      id: string;
      lines: { id: string }[];
    }>(
      "POST",
      `${purchases}/${purchase.id}/issue`,
      {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic consignor",
          street: "7 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      },
    );

    const receiptPath = `/purchasing/orders/${issuedId}/receipts`;
    if (includeReceipt) {
      const line = issuedLines[0];
      assert.ok(line);
      const stock = await request<{ items: { id: string }[] }>(
        "GET", `/purchasing/orders/${issuedId}/lines/${line.id}/positions`,
      );
      const destination = stock.items[0];
      assert.ok(destination);
      await request("POST", receiptPath, {
        requestId: randomUUID(),
        lines: [{ orderLineId: line.id, stockPositionId: destination.id, quantity: "1" }],
      });
    }

    const listId = randomUUID();
    await request("POST", `${pricing}/lists/publish`, {
      listId,
      requestId: randomUUID(),
      expectedVersion: null,
      archived: false,
      code: `UP-${suffix}`,
      name: "Synthetic historical price list",
      standard: false,
      currency: "EUR",
      validFrom: "2026-01-01",
      validUntil: null,
    });
    const ruleId = randomUUID();
    const rule = {
      ruleId,
      requestId: randomUUID(),
      expectedVersion: null,
      currency: "EUR",
      scope: "list",
      articleId: article.id,
      listId,
      customerId: null,
      groupId: null,
      unitCode: "piece",
      validFrom: "2026-01-01",
      validUntil: null,
      archived: false,
      priority: 0,
      value: {
        kind: "price",
        net: "100",
        combinable: false,
        campaign: false,
        convert: false,
      },
    };
    await request("POST", `${pricing}/rules/publish`, rule);
    await request("POST", `${pricing}/conditions/publish`, {
      ...rule,
      requestId: randomUUID(),
      ruleId: randomUUID(),
      scope: "customer",
      customerId: customer.id,
      articleId: null,
      unitCode: null,
      value: { kind: "assignment", exclusive: true },
    });
    const line = {
      id: randomUUID(),
      articleId: article.id,
      unit: "piece",
      unitCode: "piece",
      description: "Synthetic saved order price",
      quantity: "2",
      unitNet: "100.00",
      taxBasisPoints: 1900,
    };
    const quote = await request<OrderDraftPricePreviewView>(
      "POST",
      salesOrder + "/price-preview",
      {
        customerId: customer.id,
        currency: "EUR",
        lines: [
          {
            id: line.id,
            articleId: line.articleId,
            unit: line.unit,
            unitCode: line.unitCode,
            quantity: line.quantity,
            taxBasisPoints: line.taxBasisPoints,
          },
        ],
      },
    );
    const priced = quote.lines[0];
    assert.ok(priced?.status === "resolved" && priced.unitNet === "100.00");
    const saved = await request("POST", salesOrder, {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: {
        street: "Fixture",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [{ ...line, pricing: { fingerprint: priced.fingerprint } }],
    });
    await request("POST", `${pricing}/rules/publish`, {
      ...rule,
      requestId: randomUUID(),
      expectedVersion: 1,
      value: { ...rule.value, net: "110" },
    });
    const targets = [
      `/inventory/articles/${article.id}`,
      `${pricing}/lists/${listId}/history`,
      `${pricing}/rules/${ruleId}/history`,
      sourcePath,
      sourcePricePath,
      `/purchasing/orders/${issuedId}`,
      ...(includeReceipt ? [receiptPath] : []),
      `${salesOrder}/${saved.id}`,
    ];
    const historical = await Promise.all(
      targets.map((target) => request("GET", target)),
    );
    writeFileSync(
      output,
      JSON.stringify({ targets, historical, ledger: await ledger() }),
      { mode: 0o600 },
    );
    console.log(
      `Captured ${historical.length} native reads before upgrade, including a frozen sales order and issued purchase${includeReceipt ? " with an accepted receipt" : ""}.`,
    );
  } else {
    const expected = JSON.parse(readFileSync(output, "utf8")) as {
      targets: string[];
      historical: object[];
      ledger: Awaited<ReturnType<typeof ledger>>;
    };
    const actual = await Promise.all(
      expected.targets.map((target) => request("GET", target)),
    );
    assert.deepEqual(actual, expected.historical);
    const current = await ledger();
    const baseline = new Set(expected.ledger.map(({ migration_name }) => migration_name));
    assert.deepEqual(current.filter(({ migration_name }) => baseline.has(migration_name)), expected.ledger);
    assert.deepEqual(
      current.filter(({ migration_name }) => !baseline.has(migration_name)).map(({ migration_name }) => migration_name),
      [...addedMigrations].sort(),
    );
    console.log(
      `Verified ${actual.length} unchanged native reads and ${expected.ledger.length} preserved migration checksums.`,
    );
    console.log(
      `Snapshot SHA-256 ${createHash("sha256").update(JSON.stringify(actual)).digest("hex")}`,
    );
  }
} finally {
  await migrator.end();
  await app.close();
  await closeDatabase();
}
