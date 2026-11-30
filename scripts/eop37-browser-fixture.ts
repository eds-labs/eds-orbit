/** Isolated synthetic EOP37 browser server; never a production entry point. */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { loadWorktreeTestEnv } from "./test-database.ts";
import { authDb, closeDatabase } from "../packages/db/src/index.ts";
import { registerModules } from "../apps/api/src/modules/registry.ts";
import { buildServer } from "../apps/api/src/server.ts";
import {
  shippingFixture,
  FixtureCarrier,
} from "../apps/api/tests/fixtures/customer-shipping.ts";
import { setShippingCarrierForTests } from "../apps/api/src/modules/finance/shipping/carrier.ts";
import * as sales from "../apps/api/src/modules/finance/sales/service.ts";
import * as shipping from "../apps/api/src/modules/finance/shipping/service.ts";
import * as portal from "../apps/api/src/modules/finance/shipping/portal.ts";
import {
  createClientDocument,
  appendVersion,
  releaseVersion,
} from "../apps/api/src/modules/finance/client-records.ts";
if (!loadWorktreeTestEnv()) throw new Error("ISOLATED_WORKTREE_REQUIRED");
Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  AUTH_DATABASE_URL: process.env.TEST_AUTH_DATABASE_URL,
  MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL,
  APP_ORIGIN: "http://localhost:4370",
  API_ORIGIN: "http://localhost:4371",
  PORT: "4371",
  ORBIT_CUSTOMER_PORTAL: "true",
  ORBIT_FINANCE: "true",
  ORBIT_FILES: "true",
  FILES_BACKEND: "database",
  FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
});
if (!new URL(process.env.DATABASE_URL!).pathname.startsWith("/orbit_test_"))
  throw new Error("TEST_DATABASE_REQUIRED");
registerModules();
const app = await buildServer(),
  f = await shippingFixture();
const carrier = new FixtureCarrier(
  `.runtime/eop37-carrier-${f.projectId}.json`,
);
setShippingCarrierForTests(carrier);
const order = await f.replayShopMessage();
await f.replayShopMessage();
const delivery = await f.run((tx, s) =>
  sales.deliver(tx, s, order.id, {
    externalKey: "browser-delivery",
    deliveredOn: "2026-11-29",
    lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
  }),
);
const shipment = await f.run((tx, s) =>
  shipping.createShipment(tx, s, {
    externalKey: "Synthetic browser parcel",
    deliveryId: delivery.id,
    carrier: carrier.id,
    service: "test-parcel",
    parcel: f.parcel,
    lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
  }),
);
carrier.loseNextResponse = true;
const invitations: Record<string, { id: string; href: string }> = {},
  grants: Record<string, string> = {};
for (const who of ["customerA", "customerB"]) {
  invitations[who] = await f.run((tx, s) =>
    portal.inviteCustomer(tx, s, {
      contactId: f.companies[who]!.contactId,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    }),
  );
  const doc = await f.run((tx, s) =>
    createClientDocument(tx, s, {
      companyId: f.companies[who]!.id,
      title: `Released document for ${who} with a long readable customer title`,
    }),
  );
  await appendVersion(f.scope(), doc.id, {
    bytes: Buffer.from(`Customer ${who} released version one`),
    mime: "text/plain",
    name: "one.txt",
  });
  await appendVersion(f.scope(), doc.id, {
    bytes: Buffer.from(`PRIVATE ${who} version two`),
    mime: "text/plain",
    name: "two.txt",
  });
  await f.run(async (tx, s) => {
    await releaseVersion(tx, s, doc.id, 1, { released: true });
    const v = await tx.clientDocumentVersion.findFirstOrThrow({
      where: { documentId: doc.id, number: 1 },
    });
    grants[who] = (
      await portal.grantCustomerObject(tx, s, {
        memberId: invitations[who]!.id,
        kind: "document",
        objectId: v.id,
      })
    ).id;
  });
}
grants.shipment = (
  await f.run((tx, s) =>
    portal.grantCustomerObject(tx, s, {
      memberId: invitations.customerA!.id,
      kind: "shipment",
      objectId: shipment.id,
    }),
  )
).id;
const offer = await f.run((tx, s) =>
  sales.createOffer(tx, s, {
    ...f.offerInput,
    externalKey: "Browser offer acceptance",
    snapshot: {
      ...f.offerInput.snapshot,
      lines: [{ ...f.offerInput.snapshot.lines[0]!, quantity: 1 }],
    },
  }),
);
grants.offer = (
  await f.run((tx, s) =>
    portal.grantCustomerObject(tx, s, {
      memberId: invitations.customerA!.id,
      kind: "offer",
      objectId: offer.id,
      canDecide: true,
    }),
  )
).id;
// Exercise the invited customer account-creation path in the browser.
await authDb.user.delete({ where: { id: f.people.customerB!.id } });
writeFileSync(
  ".runtime/eop37-browser.json",
  JSON.stringify({
    projectId: f.projectId,
    people: f.people,
    invitations,
    grants,
    shipmentId: shipment.id,
  }),
  { mode: 0o600 },
);
await app.listen({ port: 4371, host: "127.0.0.1" });
console.log(
  "EOP37 isolated browser API ready on port 4371 (synthetic fixture saved; credentials not printed)",
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, async () => {
    await app.close();
    await closeDatabase();
    process.exit(0);
  });
