import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { authDb, scoped } from "../packages/db/src/index.ts";
import { makeAuth } from "../apps/api/src/auth.ts";
import { buildServer } from "../apps/api/src/server.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../apps/api/src/platform/entitlements/entitlements.ts";
import { materializeBaseUnit } from "../apps/api/src/modules/inventory/units.ts";

const database = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (process.env.EXECUTION_MODE !== "test" || database?.hostname !== "127.0.0.1" ||
  !/^\/orbit_test_[a-z0-9_]+$/.test(database.pathname)) {
  throw new Error("An isolated local AP06.09 test database is required");
}
const studio = process.env.E2E_AP06_09_STUDIO === "off" ? "false" : "true";
Object.assign(process.env, {
  ORBIT_COMMERCE: "true", ORBIT_COMMERCE_CHANNEL_STOCK: "true", ORBIT_COMMERCE_CHANNEL_CONTENT: "true",
  ORBIT_COMMERCE_CHANNEL_PRICING: "true", ORBIT_COMMERCE_ORDER_IMPORT: "true", ORBIT_COMMERCE_ORDER_LIFECYCLE: "true",
  ORBIT_SALES_ORDER_REVIEW: "true", ORBIT_INVENTORY: "true", ORBIT_SALES: "true", ORBIT_CRM: "true",
  ORBIT_FINANCE: "true", ORBIT_LOGISTICS: "true", ORBIT_MODULES: "true", ORBIT_MODULE_ROLES: "true",
  ORBIT_STUDIO_TABLES: studio, ORBIT_STUDIO_DASHBOARDS: studio, ORBIT_STUDIO_ARTICLE_FULL: studio,
  ORBIT_STUDIO_QUICK_EDIT: studio, ORBIT_STUDIO_PROFILES: studio, ORBIT_ENTITLEMENT_MODE: "internal",
  LOG_LEVEL: "silent",
  APP_ORIGIN: "http://localhost:4340",
});
setEntitlementsResolver(() => {
  const base = defaultEntitlements();
  return { ...base, modulesAllowed: new Set([...base.modulesAllowed!, "commerce"]) };
});
const app = await buildServer();
const email = `ap0609-${randomUUID()}@example.invalid`;
const password = randomBytes(24).toString("base64url");
const { user } = await makeAuth().api.signUpEmail({ body: { email, password, name: "Commerce acceptance" } });
async function createProject(name: string) {
  const workspace = await authDb.workspace.create({
    data: { name, members: { create: { userId: user.id, role: "owner" } } },
  });
  await authDb.organizationModule.create({ data: { workspaceId: workspace.id, moduleId: "commerce", enabled: true } });
  const project = await authDb.project.create({ data: { workspaceId: workspace.id, name } });
  await scoped(workspace.id, project.id, tx => tx.projectModule.createMany({
    data: ["commerce", "inventory", "sales", "logistics", "finance", "crm"].map(moduleId => ({
      workspaceId: workspace.id, projectId: project.id, moduleId, moduleVersion: "1.0.0", enabled: true,
    })),
  }));
  return { workspace, project };
}
const { workspace, project } = await createProject("AP06.09 Acceptance");
const { project: otherProject } = await createProject("AP06.09 Separate organization");
const tenant = { workspaceId: workspace.id, projectId: project.id };
const scope = { ...tenant, userId: user.id, role: "owner" as const };
const fixture = await scoped(workspace.id, project.id, async tx => {
  await materializeBaseUnit(tx, scope, "piece");
  const article = await tx.inventoryArticle.create({ data: {
    ...tenant, id: randomUUID(), sku: "AP0609-STOCK", name: "AP0609 stock article", unit: "piece", baseUnitCode: "piece",
  } });
  const installation = await tx.commerceInstallation.create({ data: {
    ...tenant, name: "AP0609 connector", connectorType: "fixture", status: "active", capabilities: [],
  } });
  const account = await tx.commercePlatformAccount.create({ data: {
    ...tenant, installationId: installation.id, platformType: "fixture", providerNamespace: "ap0609",
    externalAccountId: "fixture", name: "AP0609 account", status: "active",
  } });
  const channel = await tx.commerceChannel.create({ data: {
    ...tenant, accountId: account.id, name: "AP0609 channel", externalChannelId: "ap0609",
    kind: "shop", locale: "en", currency: "EUR", status: "active", capabilities: [],
  } });
  const channelScope = { ...tenant, channelId: channel.id };
  await tx.commerceArticleAssignment.create({ data: {
    ...channelScope, subjectKind: "article", subjectId: article.id, status: "active",
  } });
  const listing = await tx.commerceListing.create({ data: {
    ...channelScope, articleId: article.id, externalSku: article.sku, externalIdentifiers: [],
  } });
  const warehouse = await tx.inventoryWarehouse.create({
    data: { ...tenant, id: randomUUID(), code: "AP0609", name: "AP0609 warehouse" },
  });
  await tx.inventoryChannelAllocation.create({ data: {
    ...channelScope, id: randomUUID(), listingId: listing.id, articleId: article.id, warehouseId: warehouse.id,
    requestRef: "AP0609-allocation", requestHash: "fixture", unitCode: "piece", quantity: 1, pendingReconciliation: true,
  } });
  const receiptBase = { ...channelScope, installationId: installation.id, keyId: randomUUID(), state: "needs_review", payloadHash: "fixture" };
  const intake = await tx.commerceInboxReceipt.create({ data: {
    ...receiptBase, kind: "order_import", requestRef: "AP0609-IMPORT", errorCode: "COMMERCE_ORDER_SHIPPING_UNMAPPED",
  } });
  const order = await tx.commerceOrderImport.create({ data: {
    ...channelScope, id: randomUUID(), accountId: account.id, externalOrderId: "import", externalOrderNumber: "AP0609-IMPORT",
    currentReceiptId: intake.id, inventoryAuthority: "orbit",
  } });
  await tx.commerceOrderImportRevision.create({ data: {
    ...tenant, receiptId: intake.id, importId: order.id, sourceRevision: "r1", sequence: 1,
  } });
  await tx.commerceOrderPolicy.create({ data: { ...channelScope, id: randomUUID(), policy: { enabled: true } } });
  const followUp = await tx.commerceInboxReceipt.create({ data: {
    ...receiptBase, kind: "lifecycle-return", requestRef: "AP0609-RETURN", errorCode: "COMMERCE_NATIVE_ORDER_PENDING",
    payload: { externalRef: "AP0609-RETURN", sourceRevision: "r1", sequence: 1,
      occurredAt: new Date().toISOString(), orderRef: order.id, reason: "Synthetic evidence" },
  } });
  await tx.commerceLifecycleEvent.create({ data: {
    ...channelScope, id: randomUUID(), orderRef: order.id, receiptId: followUp.id, objectRef: randomUUID(),
    kind: "return", businessKey: "fixture", externalRef: "AP0609-RETURN", sourceRevision: "r1", sequence: 1,
  } });
  return { channelId: channel.id, articleId: article.id };
});
writeFileSync(".runtime/ap0609-browser.json", JSON.stringify({
  email, password, userId: user.id, projectId: project.id, otherProjectId: otherProject.id,
  studio: studio === "true", ...fixture,
}), { mode: 0o600 });
await app.listen({ host: "127.0.0.1", port: 4341 });
