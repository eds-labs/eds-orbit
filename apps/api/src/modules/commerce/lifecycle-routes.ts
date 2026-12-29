import { z } from "zod";
import type { FastifyRequest } from "fastify";
import { Prisma, scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  lifecycleKinds, lifecycleInput, lifecycleMethodView, lifecycleQuote, lifecycleQuoteInput,
  lifecycleReceipt, lifecycleReported, lifecycleShipments, lifecycleStream, type LifecycleKind, type LifecycleRecord,
} from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import { commerceCheckpoint, commerceReceiptView, commerceReconciliationRequest, commerceReconciliationView, commerceSnapshotView, commerceSyncFailure } from "../../../../../packages/schemas/src/commerce.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { requireApiScope } from "../../platform/api-keys/keys.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { authorize, PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../platform/shared.ts";
import { catalogDelta, catalogSnapshot, catalogSnapshotPage } from "./catalog-sync.ts";
import { commerceTenant, requireCommerceChannel } from "./contract.ts";
import { nativeLifecycleContext } from "./lifecycle-context.ts";
import { decideLifecycle } from "./lifecycle-decisions.ts";
import { acceptLifecycle, lifecycleOrder, lifecycleRecord, retryLifecycle } from "./lifecycle-inbox.ts";
import { approveLifecycleMethod, assertLifecycleAccess, lifecycleEnabled, readLifecycleMethods } from "./lifecycle-methods.ts";
import { lifecycleOwners as owners } from "./workspace-lists.ts";
import { lifecycleShippingQuote, lifecycleShipmentsForOrder, lifecycleStatus } from "./lifecycle-projections.ts";
import { lifecycleDelta, lifecycleIdentity, lifecycleItem, lifecyclePage, lifecycleStreamName, refreshLifecycleFeed } from "./lifecycle-sync.ts";
import { orderImportEnabled, orderPolicy } from "./order-inbox.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import { commerceNotFound, readChannel } from "./records.ts";
import { finishMachine, machineOptions, writeMachine } from "./routes.ts";
import { commerceScopes, lifecycleScopes } from "./scopes.ts";
import { reconcileStream, reportStreamFailure, saveStreamCheckpoint } from "./sync.ts";

const machine = "/api/v1/commerce/channels/:channelId";
const project = "/api/projects/:projectId/commerce";
const native = `${project}/channels/:channelId/lifecycle`;
const id = (request: FastifyRequest, key: string) => z.uuid().parse((request.params as Record<string, unknown>)[key]);
const param = (request: FastifyRequest, key: string) => (request.params as Record<string, unknown>)[key];
const retry = z.strictObject({ expectedVersion: z.int().positive() });
const listQuery = z.strictObject({
  after: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
});
const receiptList = z.strictObject({ items: z.array(lifecycleReported), nextCursor: z.uuid().nullable() });
const domains = [
  ["method", "method-reports", "method_reports.write", "method_reports.read"],
  ["payment", "payment-evidence", "payments.report", "payments.read"],
  ["fee", "fee-evidence", "fees.report", "fees.read"],
  ["refund", "refund-evidence", "refunds.report", "refunds.read"],
  ["cancellation", "cancellation-requests", "cancellations.write", "cancellations.read"],
  ["return", "return-requests", "returns.write", "returns.read"],
] as const;
const domainFor = (kind: LifecycleKind) => domains.find(([candidate]) => candidate === kind)!;


async function enabled(tx: DbTx, scope: Scope, channelId: string) {
  if (!lifecycleEnabled() || !orderImportEnabled() || !(await orderPolicy(tx, scope, channelId)).policy.enabled)
    throw commerceNotFound();
}

export const commerceLifecycleRoutes: RoutesContribution = ({ app, auth }) => {
  for (const [kind, path, write, read] of domains) {
    app.post(`${machine}/${path}`, machineOptions(lifecycleReceipt, { body: lifecycleInput[kind], status: 202 }),
      (req, reply) => finishMachine(req, reply, lifecycleScopes[write], async (tx, principal) => {
        const channelId = id(req, "channelId");
        const access = await requireCommerceChannel(tx, principal, channelId, write);
        await enabled(tx, principal.scope, channelId);
        return writeMachine(req, reply, tx, principal, async () => ({ status: 202, body: await acceptLifecycle(
          tx, principal, access, { kind, input: lifecycleInput[kind].parse(req.body) } as LifecycleRecord,
        ) }));
      }));
    app.get(`${machine}/${path}/:receiptId`, machineOptions(lifecycleReported),
      (req, reply) => finishMachine(req, reply, lifecycleScopes[read], async (tx, principal) => {
        const channelId = id(req, "channelId");
        await requireCommerceChannel(tx, principal, channelId, read);
        await enabled(tx, principal.scope, channelId);
        const receiptId = id(req, "receiptId");
        const { event } = await lifecycleRecord(tx, principal.scope, channelId, receiptId);
        if (event.kind !== kind) throw commerceNotFound();
        return lifecycleStatus(tx, principal.scope, channelId, receiptId);
      }));
  }
  app.post(`${machine}/lifecycle-receipts/:receiptId/retry`, machineOptions(lifecycleReceipt, { body: retry, status: 202 }),
    (req, reply) => finishMachine(req, reply, lifecycleScopes["lifecycle_retry.write"], async (tx, principal) => {
      const channelId = id(req, "channelId");
      const access = await requireCommerceChannel(tx, principal, channelId, "lifecycle_retry.write");
      await enabled(tx, principal.scope, channelId);
      const receiptId = id(req, "receiptId");
      const { record } = await lifecycleRecord(tx, principal.scope, channelId, receiptId);
      const capability = domainFor(record.kind)[2];
      requireApiScope(principal, lifecycleScopes[capability]);
      if (!access.effective.includes(capability)) throw commerceNotFound();
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await retryLifecycle(tx, principal.scope, channelId, receiptId, retry.parse(req.body).expectedVersion),
      }));
    }));

  for (const kind of ["shipping", "payment"] as const) {
    const cap = `${kind}_methods.read` as const;
    app.get(`${machine}/${kind}-method-mappings`, machineOptions(z.array(lifecycleMethodView)),
      (req, reply) => finishMachine(req, reply, lifecycleScopes[cap], async (tx, principal) => {
        const channelId = id(req, "channelId");
        await requireCommerceChannel(tx, principal, channelId, cap);
        await enabled(tx, principal.scope, channelId);
        return readLifecycleMethods(tx, principal.scope, channelId, kind);
      }));
  }

  app.post(`${machine}/shipping-quotes`, machineOptions(lifecycleQuote, { body: lifecycleQuoteInput }),
    (req, reply) => finishMachine(req, reply, lifecycleScopes["shipping_methods.read"], async (tx, principal) => {
      const channelId = id(req, "channelId");
      const access = await requireCommerceChannel(tx, principal, channelId, "shipping_methods.read");
      if (!access.effective.includes("orders.read")) throw commerceNotFound();
      await enabled(tx, principal.scope, channelId);
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 200, body: await lifecycleShippingQuote(tx, principal.scope, channelId, req.body),
      }));
    }));
  app.get(`${machine}/orders/:orderRef/shipments`, machineOptions(lifecycleShipments),
    (req, reply) => finishMachine(req, reply, lifecycleScopes["shipments.read"], async (tx, principal) => {
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "shipments.read");
      await enabled(tx, principal.scope, channelId);
      return lifecycleShipmentsForOrder(tx, principal.scope, channelId, id(req, "orderRef"));
    }));
  app.get(`${machine}/orders/:orderRef/payment-status`, machineOptions(receiptList, { query: listQuery }),
    (req, reply) => finishMachine(req, reply, lifecycleScopes["payments.read"], async (tx, principal) => {
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "payments.read");
      await enabled(tx, principal.scope, channelId);
      const orderRef = id(req, "orderRef");
      if (!await lifecycleOrder(tx, principal.scope, channelId, orderRef)) throw commerceNotFound();
      const { after, limit } = listQuery.parse(req.query);
      const ids = await latest(tx, principal.scope, channelId, "payment", after, limit, orderRef);
      return pageStatus(tx, principal.scope, channelId, ids, limit);
    }));
  app.get(`${machine}/returns/:returnRef`, machineOptions(lifecycleReported),
    (req, reply) => finishMachine(req, reply, lifecycleScopes["returns.read"], async (tx, principal) => {
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "returns.read");
      await enabled(tx, principal.scope, channelId);
      const head = await tx.commerceLifecycleEvent.findFirst({
        where: { ...commerceTenant(principal), channelId, kind: "return", objectRef: id(req, "returnRef") }, orderBy: { sequence: "desc" },
      });
      if (!head) throw commerceNotFound();
      return lifecycleStatus(tx, principal.scope, channelId, head.receiptId);
    }));

  const sync = `${machine}/lifecycle-sync/:stream`;
  async function synchronized(tx: DbTx, req: FastifyRequest, principal: Parameters<typeof requireCommerceChannel>[1], syncCapability: "sync.read" | "sync.report") {
    const stream = lifecycleStream.parse(param(req, "stream"));
    const channelId = id(req, "channelId");
    const cap = `${stream}.read` as const;
    const access = await requireCommerceChannel(tx, principal, channelId, cap);
    requireApiScope(principal, lifecycleScopes[cap]);
    if (!access.effective.includes(syncCapability)) throw commerceNotFound();
    await enabled(tx, principal.scope, channelId);
    return { selected: lifecycleStreamName(stream), access, projection: await refreshLifecycleFeed(tx, access, stream) };
  }
  const snapshot = z.strictObject({ schemaRevision: z.literal(1) });
  app.post(`${sync}/snapshots`, machineOptions(commerceSnapshotView, { body: snapshot, status: 201 }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        snapshot.parse(req.body);
        const { selected, access, projection } = await synchronized(tx, req, principal, "sync.report");
        return { status: 201, body: await catalogSnapshot(tx, principal, access, projection, String(req.headers["idempotency-key"]), selected) };
      })));
  const snapshotQuery = z.strictObject({ after: z.string().max(250).optional(), limit: z.coerce.number().int().min(1).max(100).default(25) });
  app.get(`${sync}/snapshots/:snapshotId/items`, machineOptions(lifecyclePage, { query: snapshotQuery }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const { selected, access, projection } = await synchronized(tx, req, principal, "sync.read");
      const { after, limit } = snapshotQuery.parse(req.query);
      return catalogSnapshotPage(tx, access, projection, id(req, "snapshotId"), after, limit, selected, lifecycleItem);
    }));
  const changeQuery = listQuery.omit({ after: true }).extend({ cursor: z.uuid() });
  app.get(`${sync}/changes`, machineOptions(lifecycleDelta, { query: changeQuery }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const { selected, access, projection } = await synchronized(tx, req, principal, "sync.read");
      const { cursor, limit } = changeQuery.parse(req.query);
      return catalogDelta(tx, access, projection, cursor, limit, selected, lifecycleItem, lifecycleIdentity);
    }));
  const checkpoint = commerceCheckpoint.omit({ stream: true });
  const reconcile = commerceReconciliationRequest.omit({ stream: true });
  app.post(`${sync}/checkpoints`, machineOptions(commerceReceiptView, { body: checkpoint }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        const { selected, access, projection } = await synchronized(tx, req, principal, "sync.report");
        return { status: 200, body: await saveStreamCheckpoint(tx, principal, access, { ...checkpoint.parse(req.body), stream: selected }, projection.head) };
      })));
  app.post(`${sync}/reconciliations`, machineOptions(commerceReconciliationView.extend({ stream: z.string() }), { body: reconcile }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        const { selected, access, projection } = await synchronized(tx, req, principal, "sync.report");
        return { status: 200, body: await reconcileStream(tx, principal, access, { ...reconcile.parse(req.body), stream: selected }, projection.head) };
      })));

  const failureReport = commerceSyncFailure.omit({ stream: true });
  app.post(`${sync}/failures`, machineOptions(commerceReceiptView, { body: failureReport, status: 202 }),
    (req, reply) => finishMachine(req, reply, commerceScopes.syncReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        const { selected, access, projection } = await synchronized(tx, req, principal, "sync.report");
        return { status: 202, body: await reportStreamFailure(tx, principal, access, { ...failureReport.parse(req.body), stream: selected }, projection.head) };
      })));

  async function member<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope, channelId: string) => Promise<T>) {
    if (!lifecycleEnabled()) throw commerceNotFound();
    const scope = await scopeFor(auth, req, id(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    const channelId = id(req, "channelId");
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async tx => {
      await assertModuleEnabled(tx, scope, "commerce");
      await readChannel(tx, scope, channelId);
      await enabled(tx, scope, channelId);
      if (write) {
        const active = await tx.project.findFirst({ where: { workspaceId: scope.workspaceId, id: scope.projectId, paused: false, archivedAt: null } });
        if (!active) throw new DomainError("PROJECT_PAUSED", 409);
      }
      return work(tx, scope, channelId);
    });
  }
  app.get(`${project}/lifecycle-context/:kind/:ref`, { config: { orbitReadOnlyModuleCheck: true } }, async (req, reply) => {
    if (!orderImportEnabled()) throw commerceNotFound();
    reply.header("Cache-Control", "private, no-store");
    const kind = z.enum(["order", "shipment", "return", "invoice"]).parse(param(req, "kind"));
    const scope = await scopeFor(auth, req, id(req, "projectId"), COMMERCE_READ);
    return scopedRead(scope.workspaceId, scope.projectId, async tx => {
      await assertModuleEnabled(tx, scope, "commerce");
      await assertLifecycleAccess(tx, scope, kind === "order" ? "sales" : kind === "invoice" ? "finance" : "logistics", "read");
      return nativeLifecycleContext(tx, scope, kind, id(req, "ref"));
    });
  });
  app.get(`${native}/sync-issues`, { config: { orbitReadOnlyModuleCheck: true } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return member(req, false, async (tx, scope, channelId) => {
      const items = await tx.commerceSyncState.findMany({
        where: { ...commerceTenant(scope), channelId, stream: { startsWith: "lifecycle-" }, errorCode: { not: null } },
        select: { stream: true, errorCode: true, nextRetryAt: true },
        orderBy: { stream: "asc" },
      });
      return { items };
    });
  });
  const nativeQuery = listQuery.extend({ kind: lifecycleKinds, status: lifecycleReceipt.shape.status.optional(), receiptId: z.uuid().optional() });
  app.get(`${native}/receipts`, { config: { orbitReadOnlyModuleCheck: true } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return member(req, false, async (tx, scope, channelId) => {
      const { kind, after, limit, status, receiptId } = nativeQuery.parse(req.query);
      await assertLifecycleAccess(tx, scope, owners[kind], "read");
      const ids = await latest(tx, scope, channelId, kind, after, limit, undefined, status, receiptId);
      const result = await pageStatus(tx, scope, channelId, ids, limit);
      const orderRefs = result.items.flatMap(row => row.receipt.orderRef ? [row.receipt.orderRef] : []);
      const orders = await tx.commerceOrderImport.findMany({ where: {
        ...commerceTenant(scope), channelId, id: { in: orderRefs },
      }, select: { id: true, orderId: true, externalOrderNumber: true } });
      const nativeOrders = kind === "cancellation" ? await tx.financeSaleOrder.findMany({
        where: { ...commerceTenant(scope), id: { in: orders.flatMap(row => row.orderId ? [row.orderId] : []) } },
        select: { id: true, version: true },
      }) : [];
      const versions = new Map(nativeOrders.map(order => [order.id, order.version]));
      const byId = new Map(orders.map(order => [order.id, { ...order, version: order.orderId ? versions.get(order.orderId) ?? null : null }]));
      const items = await Promise.all(result.items.map(async item => {
        const { record } = await lifecycleRecord(tx, scope, channelId, item.receipt.id);
        return {
          ...item, order: item.receipt.orderRef ? byId.get(item.receipt.orderRef) ?? null : null,
          request: record.kind === "return" || record.kind === "cancellation" ? { reason: record.input.reason, lines: record.input.lines } : null,
        };
      }));
      return { nextCursor: result.nextCursor, items };
    });
  });
  app.put(`${native}/methods/:kind/:externalRef`, (req) => member(req, true, async (tx, scope, channelId) => {
    authorize({ role: scope.projectRole ?? scope.role }, PROJECT_OWN);
    const kind = z.enum(["shipping", "payment"]).parse(param(req, "kind"));
    const externalRef = z.string().trim().min(1).max(160).parse(param(req, "externalRef"));
    return approveLifecycleMethod(tx, scope, channelId, kind, externalRef, req.body);
  }));
  app.get(`${native}/methods/:kind`, { config: { orbitReadOnlyModuleCheck: true } }, (req) =>
    member(req, false, async (tx, scope, channelId) => {
      const kind = z.enum(["shipping", "payment"]).parse(param(req, "kind"));
      await assertLifecycleAccess(tx, scope, kind === "shipping" ? "logistics" : "finance", "read");
      return { items: await readLifecycleMethods(tx, scope, channelId, kind) };
    }));
  app.post(`${native}/receipts/:receiptId/decision`, (req) =>
    member(req, true, (tx, scope, channelId) => decideLifecycle(tx, scope, channelId, id(req, "receiptId"), req.body)));
  app.post(`${native}/receipts/:receiptId/retry`, (req) => member(req, true, async (tx, scope, channelId) => {
    const receiptId = id(req, "receiptId");
    const { record } = await lifecycleRecord(tx, scope, channelId, receiptId);
    await assertLifecycleAccess(tx, scope, owners[record.kind], "write");
    return retryLifecycle(tx, scope, channelId, receiptId, retry.parse(req.body).expectedVersion);
  }));
};

async function latest(tx: DbTx, scope: Scope, channelId: string, kind: LifecycleKind, after: string | undefined, limit: number, orderRef?: string, status?: string, receiptId?: string) {
  return tx.$queryRaw<{ receiptId: string; objectRef: string }[]>`
    SELECT head."receiptId", head."objectRef"
    FROM (
      SELECT DISTINCT ON ("objectRef") "receiptId", "objectRef"
      FROM "CommerceLifecycleEvent"
      WHERE ("workspaceId","projectId","channelId",kind) = (${scope.workspaceId}::uuid,${scope.projectId}::uuid,${channelId}::uuid,${kind})
      ${after ? Prisma.sql`AND "objectRef" > ${after}::uuid` : Prisma.empty}
      ${orderRef ? Prisma.sql`AND "orderRef" = ${orderRef}::uuid` : Prisma.empty}
      ORDER BY "objectRef", sequence DESC
    ) head
    JOIN "CommerceInboxReceipt" receipt ON receipt.id = head."receiptId"
    WHERE true
    ${status ? Prisma.sql`AND receipt.state = ${status}` : Prisma.empty}
    ${receiptId ? Prisma.sql`AND receipt.id = ${receiptId}::uuid` : Prisma.empty}
    ORDER BY head."objectRef" LIMIT ${limit + 1}
  `;
}

async function pageStatus(tx: DbTx, scope: Scope, channelId: string, rows: { receiptId: string; objectRef: string }[], limit: number) {
  const items = [];
  for (const row of rows.slice(0, limit)) items.push(await lifecycleStatus(tx, scope, channelId, row.receiptId));
  return { items, nextCursor: rows.length > limit ? rows[limit - 1]!.objectRef : null };
}
