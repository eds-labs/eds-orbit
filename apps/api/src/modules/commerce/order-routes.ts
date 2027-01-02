import { nativeCommerceOrderRecords } from "./lifecycle-context.ts";
import { z } from "zod";
import type { FastifyRequest } from "fastify";
import { Prisma, scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceOrderImport, commerceOrderIssue, commerceOrderMappingInput,
  commerceOrderPolicyInput, commerceOrderReceipt, commerceOrderStatus,
} from "../../../../../packages/schemas/src/commerce-orders.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { authorize, PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { commerceTenant, requireCommerceChannel } from "./contract.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import { orderIntakeTarget, permitsOrderIntake } from "./order-intake-target.ts";
import { commerceNotFound, readChannel, recordProfile } from "./records.ts";
import { finishMachine, machineOptions, writeMachine } from "./routes.ts";
import {
  acceptOrder, orderImportEnabled, orderPolicy, orderReceipt, orderStatus, receiptView, retryOrder,
} from "./order-inbox.ts";
import { customerCandidates, financeOrderPaymentMethodAvailable, shippingOrderMethodAvailable } from "./order-mappings.ts";
import { approveLifecycleMethod, usesLifecycleMethods } from "./lifecycle-methods.ts";
import { commerceScopes } from "./scopes.ts";

const machine = "/api/v1/commerce/channels/:channelId/orders";
const project = "/api/projects/:projectId/commerce";
const native = `${project}/channels/:channelId/orders`;
const id = (req: FastifyRequest, key: string) => z.uuid().parse((req.params as Record<string, unknown>)[key]);
const retry = z.strictObject({ expectedVersion: z.int().positive() });
const operatorRetry = retry.extend({ replaceDraftVersion: z.int().positive().optional() });
const mappingIssues = z.strictObject({
  lines: commerceOrderStatus.shape.lines,
  issues: z.array(commerceOrderIssue),
});

function enabled() {
  if (!orderImportEnabled()) throw commerceNotFound();
}

export const commerceOrderRoutes: RoutesContribution = ({ app, auth }) => {
  app.post(`${machine}/imports`, machineOptions(commerceOrderReceipt, { body: commerceOrderImport, status: 202 }),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderWrite, async (tx, principal) => {
      enabled();
      const access = await requireCommerceChannel(tx, principal, id(req, "channelId"), "orders.write");
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await acceptOrder(tx, principal, access, commerceOrderImport.parse(req.body)),
      }));
    }));
  app.get(`${machine}/imports/:receiptId`, machineOptions(commerceOrderReceipt),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderRead, async (tx, principal) => {
      enabled();
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "orders.read");
      return receiptView(tx, principal.scope, channelId, id(req, "receiptId"));
    }));
  app.post(`${machine}/imports/:receiptId/retry`, machineOptions(commerceOrderReceipt, { body: retry, status: 202 }),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderRetry, async (tx, principal) => {
      enabled();
      const channelId = id(req, "channelId");
      const access = await requireCommerceChannel(tx, principal, channelId, "order_retry.write");
      if (!access.effective.includes("orders.write")) throw commerceNotFound();
      return writeMachine(req, reply, tx, principal, async () => ({
        status: 202, body: await retryOrder(tx, principal.scope, channelId, id(req, "receiptId"), retry.parse(req.body).expectedVersion, { keyId: principal.keyId }),
      }));
    }));
  app.get(`${machine}/:orderRef`, machineOptions(commerceOrderStatus),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderRead, async (tx, principal) => {
      enabled();
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "orders.read");
      return orderStatus(tx, principal.scope, channelId, id(req, "orderRef"));
    }));
  app.get(`${machine}/:orderRef/issues`, machineOptions(z.array(commerceOrderIssue)),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderRead, async (tx, principal) => {
      enabled();
      const channelId = id(req, "channelId");
      await requireCommerceChannel(tx, principal, channelId, "orders.read");
      return (await orderStatus(tx, principal.scope, channelId, id(req, "orderRef"))).receipt.issues;
    }));
  app.get(`${machine}/:orderRef/mappings`, machineOptions(mappingIssues),
    (req, reply) => finishMachine(req, reply, commerceScopes.orderMappingRead, async (tx, principal) => {
      enabled();
      const channelId = id(req, "channelId");
      const access = await requireCommerceChannel(tx, principal, channelId, "order_mappings.read");
      if (!access.effective.includes("orders.read")) throw commerceNotFound();
      const { lines, receipt } = await orderStatus(tx, principal.scope, channelId, id(req, "orderRef"));
      return { lines, issues: receipt.issues };
    }));

  async function member<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope) => Promise<T>) {
    enabled();
    const scope = await scopeFor(auth, req, id(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    if (write) authorize({ role: scope.projectRole ?? scope.role }, PROJECT_OWN);
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "commerce");
      return work(tx, scope);
    });
  }

  app.get(`${project}/order-imports`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => member(req, false, async (tx, scope) => {
    const { channelId, after, limit, status, receiptId } = z.strictObject({
      channelId: z.uuid().optional(), after: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(25).default(15),
      status: commerceOrderReceipt.shape.status.optional(), receiptId: z.uuid().optional(),
    }).parse(req.query);
    const rows = await tx.$queryRaw<{ id: string; channelId: string; currentReceiptId: string; externalOrderNumber: string }[]>`
      SELECT head.id, head."channelId", head."currentReceiptId", head."externalOrderNumber"
      FROM "CommerceOrderImport" head
      JOIN "CommerceInboxReceipt" receipt ON (receipt."workspaceId", receipt."projectId", receipt.id)
        = (head."workspaceId", head."projectId", head."currentReceiptId")
      WHERE (head."workspaceId", head."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
        ${channelId ? Prisma.sql`AND head."channelId" = ${channelId}::uuid` : Prisma.empty}
        ${status ? Prisma.sql`AND receipt.state = ${status}` : Prisma.empty}
        ${receiptId ? Prisma.sql`AND receipt.id = ${receiptId}::uuid` : Prisma.empty}
        ${after ? Prisma.sql`AND head.id > ${after}::uuid` : Prisma.empty}
      ORDER BY head.id LIMIT ${limit + 1}
    `;
    const channels = await tx.commerceChannel.findMany({
      where: { ...commerceTenant(scope), id: { in: rows.map(row => row.channelId) } },
      select: { id: true, name: true },
    });
    const channelNames = new Map(channels.map(channel => [channel.id, channel.name]));
    return {
      items: await Promise.all(rows.slice(0, limit).map(async (row) => ({
        ...await receiptView(tx, scope, row.channelId, row.currentReceiptId),
        channelId: row.channelId, externalOrderNumber: row.externalOrderNumber,
        channelName: channelNames.get(row.channelId) ?? null,
      }))),
      next: rows.length > limit ? rows[limit - 1]!.id : null,
    };
  }));
  app.get(`${project}/order-imports/:orderRef/native-records`, { config: { orbitReadOnlyModuleCheck: true } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return member(req, false, (tx, scope) => nativeCommerceOrderRecords(tx, scope, id(req, "orderRef")));
  });
  app.get(`${native}/policy`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => member(req, false, async (tx, scope) => {
    const channelId = id(req, "channelId");
    await readChannel(tx, scope, channelId);
    return orderPolicy(tx, scope, channelId);
  }));
  app.put(`${native}/policy`, (req) => member(req, true, async (tx, scope) => {
    const channelId = id(req, "channelId");
    const target = orderIntakeTarget();
    if (!permitsOrderIntake(scope.projectId, channelId, target)) throw commerceNotFound();
    const channel = await readChannel(tx, scope, channelId);
    const where = { ...commerceTenant(scope), channelId };
    const { expectedRevision, ...policy } = commerceOrderPolicyInput.parse(req.body);
    const prior = await tx.commerceOrderPolicy.findFirst({ where });
    if ((prior?.version ?? 0) !== expectedRevision) throw new DomainError("STALE_VERSION", 409);
    if (target && policy.enabled) {
      const installation = channel.account.installation;
      const declarations = ["channel.read", "orders.read", "orders.write"];
      const addDeclarations = (existing: string[]) => [...new Set([...existing, ...declarations])].sort();
      const tenant = commerceTenant(scope);
      if (declarations.some((capability) => !installation.capabilities.includes(capability))) {
        await tx.commerceInstallation.update({ where: { ...tenant, id: installation.id }, data: {
          capabilities: addDeclarations(installation.capabilities), revision: { increment: 1 },
        } });
      }
      if (declarations.some((capability) => !channel.capabilities.includes(capability))) {
        const updated = await tx.commerceChannel.update({ where: { ...tenant, id: channelId }, data: {
          capabilities: addDeclarations(channel.capabilities), revision: { increment: 1 },
        } });
        await recordProfile(tx, updated);
      }
    }
    const row = prior
      ? await tx.commerceOrderPolicy.update({ where: { id: prior.id }, data: { policy, version: { increment: 1 } } })
      : await tx.commerceOrderPolicy.create({ data: { ...ids(scope), ...where, policy } });
    await audit(tx, scope, "commerce.order_policy.saved", channelId, { version: row.version });
    return { version: row.version, policy };
  }));
  app.get(`${native}/mappings`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => member(req, false, async (tx, scope) => {
    const channelId = id(req, "channelId");
    await readChannel(tx, scope, channelId);
    return mapsForOperator(tx, scope, channelId);
  }));
  app.put(`${native}/mappings`, (req) => member(req, true, async (tx, scope) => {
    const channelId = id(req, "channelId");
    const channel = await readChannel(tx, scope, channelId);
    const tenant = commerceTenant(scope);
    const { kind, externalRef, targetId, expectedRevision } = commerceOrderMappingInput.parse(req.body);
    if (kind === "customer") {
      await assertModuleEnabled(tx, scope, "sales");
      await assertModuleEnabled(tx, scope, "crm");
      const customer = await tx.salesCustomerProfile.findFirst({
        where: { ...tenant, id: targetId, active: true }, select: { id: true },
      });
      if (!customer) throw commerceNotFound();
      const where = { ...tenant, accountId: channel.accountId, externalRef };
      const prior = await tx.commerceCustomerIdentity.findFirst({ where });
      if ((prior?.version ?? 0) !== expectedRevision) throw new DomainError("STALE_VERSION", 409);
      const row = prior
        ? await tx.commerceCustomerIdentity.update({
          where: { id: prior.id }, data: { customerId: targetId, version: { increment: 1 } },
        })
        : await tx.commerceCustomerIdentity.create({ data: { ...ids(scope), ...where, customerId: targetId } });
      await audit(tx, scope, "commerce.order_customer_mapping.saved", row.id, { channelId, version: row.version });
      return { id: row.id, version: row.version };
    }
    if (await usesLifecycleMethods(tx, scope, channelId)) {
      const where = { ...tenant, channelId, kind, externalRef };
      const previous = await tx.commerceMethodRevision.findFirst({ where: { ...where, version: expectedRevision } });
      const row = await approveLifecycleMethod(tx, scope, channelId, kind, externalRef, {
        expectedRevision, targetId,
        ...(previous && {
          enabled: previous.enabled, standard: previous.standard, paymentTermId: previous.paymentTermId ?? undefined,
          validFrom: previous.validFrom?.toISOString().slice(0, 10), validUntil: previous.validUntil?.toISOString().slice(0, 10),
        }),
      });
      const mapping = await tx.commerceOrderMapping.findFirstOrThrow({ where, select: { id: true } });
      return { id: mapping.id, version: row.version };
    }
    const available = kind === "shipping"
      ? await shippingOrderMethodAvailable(tx, scope, targetId)
      : await financeOrderPaymentMethodAvailable(tx, scope, targetId);
    if (!available) throw commerceNotFound();
    const where = { ...tenant, channelId, kind, externalRef };
    const prior = await tx.commerceOrderMapping.findFirst({ where });
    if ((prior?.version ?? 0) !== expectedRevision) throw new DomainError("STALE_VERSION", 409);
    const row = prior
      ? await tx.commerceOrderMapping.update({ where: { id: prior.id }, data: { targetId, version: { increment: 1 } } })
      : await tx.commerceOrderMapping.create({ data: { ...ids(scope), ...where, targetId } });
    await audit(tx, scope, "commerce.order_method_mapping.saved", row.id, { channelId, kind, version: row.version });
    return { id: row.id, version: row.version };
  }));
  app.get(`${native}/:orderRef/customer-clarification`, { config: { orbitReadOnlyModuleCheck: true } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return member(req, false, async (tx, scope) => {
      authorize({ role: scope.projectRole ?? scope.role }, PROJECT_OWN);
      const channelId = id(req, "channelId");
      const tenant = commerceTenant(scope);
      const row = await tx.commerceOrderImport.findFirst({
        where: { ...tenant, channelId, id: id(req, "orderRef") },
      });
      if (!row) throw commerceNotFound();
      await assertModuleEnabled(tx, scope, "sales");
      await assertModuleEnabled(tx, scope, "crm");
      const { receipt } = await orderReceipt(tx, scope, channelId, row.currentReceiptId);
      const { customer } = commerceOrderImport.parse(receipt.payload);
      const { candidates } = await customerCandidates(tx, scope, customer);
      return {
        receiptId: receipt.id, version: receipt.revision, externalRef: customer.externalCustomerId ?? null,
        guest: customer.kind === "guest", candidates,
      };
    });
  });
  app.put(`${native}/:orderRef/guest-customer`, (req) => member(req, true, async (tx, scope) => {
    const channelId = id(req, "channelId");
    const tenant = commerceTenant(scope);
    const order = await tx.commerceOrderImport.findFirst({ where: { ...tenant, channelId, id: id(req, "orderRef") } });
    if (!order) throw commerceNotFound();
    const { expectedVersion, expectedReceiptId, customerId } = retry.extend({ expectedReceiptId: z.uuid(), customerId: z.uuid() }).parse(req.body);
    const { receipt } = await orderReceipt(tx, scope, channelId, order.currentReceiptId);
    if (receipt.id !== expectedReceiptId || receipt.revision !== expectedVersion || receipt.state !== "needs_review" || order.orderId)
      throw new DomainError("STALE_VERSION", 409);
    const { customer } = commerceOrderImport.parse(receipt.payload);
    if (customer.kind !== "guest" || customer.externalCustomerId) throw commerceNotFound();
    await assertModuleEnabled(tx, scope, "sales");
    await assertModuleEnabled(tx, scope, "crm");
    const { candidates } = await customerCandidates(tx, scope, customer);
    if (!candidates.some(candidate => candidate.id === customerId)) throw commerceNotFound();
    await tx.commerceOrderImport.update({ where: { id: order.id }, data: { customerId } });
    await audit(tx, scope, "commerce.order_guest_mapping.saved", order.id, { receiptId: receipt.id, customerId });
    return retryOrder(tx, scope, channelId, receipt.id, expectedVersion);
  }));
  app.get(`${native}/:orderRef`, { config: { orbitReadOnlyModuleCheck: true } }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return member(req, false, async (tx, scope) => {
      const channelId = id(req, "channelId");
      const status = await orderStatus(tx, scope, channelId, id(req, "orderRef"));
      const { receipt } = await orderReceipt(tx, scope, channelId, status.receipt.id);
      const { orderedAt, currency, totals, shipping, lines } = commerceOrderImport.parse(receipt.payload);
      const pricing = lines.map(({ externalLineId, unitNet, amounts, quantity, unitCode }) =>
        ({ externalLineId, unitNet, amounts, quantity, unitCode }));
      const native = status.receipt.orderId && await tx.financeSaleOrder.findFirst({ where: {
        ...commerceTenant(scope), id: status.receipt.orderId, status: "draft",
      }, select: { version: true } });
      return { ...status, nativeDraftVersion: native ? native.version : null, sourcePrices: { orderedAt, currency, totals, shipping, lines: pricing } };
    });
  });
  app.post(`${native}/imports/:receiptId/retry`, (req) =>
    member(req, true, (tx, scope) => {
      const { expectedVersion, replaceDraftVersion } = operatorRetry.parse(req.body);
      return retryOrder(tx, scope, id(req, "channelId"), id(req, "receiptId"), expectedVersion, { replaceDraftVersion });
    }));
};

async function mapsForOperator(tx: DbTx, scope: Scope, channelId: string) {
  const tenant = commerceTenant(scope);
  const channel = await readChannel(tx, scope, channelId);
  const [methods, customers] = await Promise.all([
    tx.commerceOrderMapping.findMany({ where: { ...tenant, channelId }, orderBy: { id: "asc" }, take: 100 }),
    tx.commerceCustomerIdentity.findMany({ where: { ...tenant, accountId: channel.accountId }, orderBy: { id: "asc" }, take: 100 }),
  ]);
  return {
    items: [
      ...methods.map(({ kind, externalRef, targetId, version }) => ({ kind, externalRef, targetId, version })),
      ...customers.map(({ externalRef, customerId, version }) => ({ kind: "customer", externalRef, targetId: customerId, version })),
    ],
  };
}
