import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceOrderImport } from "../../../../../packages/schemas/src/commerce-orders.ts";
import { commerceSalesOrderImportReceipt } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { hash } from "../../shared.ts";
import { commerceTenant } from "./contract.ts";
import { resolveLifecycleMethod } from "./lifecycle-methods.ts";
import { commerceOrderReceiptKind, orderPolicy } from "./order-inbox.ts";
import { COMMERCE_READ } from "./permissions.ts";

const releaseProof = z.object({ commerceImport: z.unknown().optional() });
const liveChannel = {
  status: "active",
  account: { status: "active", installation: { status: "active" } },
} as const;

export function commerceShipmentEnabled() {
  const config = loadConfig();
  return (
    config.ORBIT_COMMERCE === "true" &&
    config.ORBIT_COMMERCE_ORDER_IMPORT === "true" &&
    config.ORBIT_COMMERCE_ORDER_LIFECYCLE === "true"
  );
}

export async function canReadShipmentCommerce(tx: DbTx, scope: Scope) {
  return (
    commerceShipmentEnabled() &&
    can(moduleScope(scope, "commerce"), COMMERCE_READ) &&
    (await moduleActive(tx, scope, "commerce"))
  );
}

export async function shipmentRuleChannelOptions(tx: DbTx, scope: Scope) {
  if (!(await canReadShipmentCommerce(tx, scope))) return [];
  return tx.commerceChannel.findMany({
    where: { ...commerceTenant(scope), ...liveChannel },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

export async function canSetShippingRuleChannel(
  tx: DbTx,
  scope: Scope,
  channelId: string,
  active: boolean,
) {
  if (!(await canReadShipmentCommerce(tx, scope))) return false;
  return Boolean(
    await tx.commerceChannel.findFirst({
      where: {
        ...commerceTenant(scope),
        id: channelId,
        ...(active && liveChannel),
      },
      select: { id: true },
    }),
  );
}

/** Existing AP06 orders retain their channel boundary when integrations are paused. */
export async function hasCommerceOrderForShipmentLines(
  tx: DbTx,
  scope: Scope,
  lineIds: readonly string[],
) {
  const tenant = commerceTenant(scope);
  const lines = await tx.financeSaleLine.findMany({
    where: { ...tenant, id: { in: [...lineIds] } },
    distinct: ["orderId"],
    select: { orderId: true },
  });
  return Boolean(
    lines.length &&
    (await tx.commerceOrderImport.findFirst({
      where: {
        ...tenant,
        orderId: { in: lines.map(({ orderId }) => orderId) },
      },
      select: { id: true },
    })),
  );
}

type ShipmentSource = {
  orderIds: readonly string[];
  orderRevision: number | null;
  methodId: string | null;
  draftLineIds?: readonly (string | null)[];
};

const blocked = (reasonCode: string) =>
  ({ status: "blocked", reasonCode }) as const;

/** Called with saved Sales position identities inside Logistics' project scope. */
export async function readShipmentOrderChannel(
  tx: DbTx,
  scope: Scope,
  source: ShipmentSource,
) {
  const tenant = commerceTenant(scope);
  const [orders, imports] = await Promise.all([
    tx.financeSaleOrder.findMany({
      where: { ...tenant, id: { in: [...source.orderIds] } },
      select: { id: true, releaseSnapshot: true },
    }),
    tx.commerceOrderImport.findMany({
      where: { ...tenant, orderId: { in: [...source.orderIds] } },
    }),
  ]);
  const external = orders.some(
    ({ releaseSnapshot }) =>
      releaseProof.safeParse(releaseSnapshot).data?.commerceImport != null,
  );
  if (!imports.length && !external) return { status: "internal" } as const;
  const imported = imports[0];
  const proof = commerceSalesOrderImportReceipt.safeParse(
    releaseProof.safeParse(orders[0]?.releaseSnapshot).data?.commerceImport,
  ).data;
  if (
    source.orderIds.length !== 1 ||
    !imported ||
    !proof ||
    proof.source.shopId !== imported.accountId ||
    proof.source.channelId !== imported.channelId ||
    proof.source.orderId !== imported.externalOrderId ||
    !source.orderRevision
  )
    return blocked("COMMERCE_SHIPMENT_ORIGIN_UNVERIFIED");
  if (!(await moduleActive(tx, scope, "commerce")))
    return blocked("COMMERCE_SHIPMENT_CHANNEL_UNAVAILABLE");

  const channel = await tx.commerceChannel.findFirst({
    where: {
      ...tenant,
      ...liveChannel,
      id: imported.channelId,
      accountId: imported.accountId,
    },
    select: {
      id: true,
      revision: true,
      accessRevision: true,
      account: {
        select: {
          revision: true,
          installationId: true,
          installation: { select: { revision: true } },
        },
      },
    },
  });
  if (!channel || !(await orderPolicy(tx, scope, channel.id)).policy.enabled)
    return blocked("COMMERCE_SHIPMENT_CHANNEL_UNAVAILABLE");
  const [revision, links] = await Promise.all([
    tx.commerceOrderImportRevision.findFirst({
      where: {
        ...tenant,
        importId: imported.id,
        sourceRevision: proof.source.revision,
      },
    }),
    tx.commerceOrderLineLink.findMany({
      where: { ...tenant, importId: imported.id },
      select: { draftLineId: true, externalLineId: true },
    }),
  ]);
  const receipt =
    revision &&
    (await tx.commerceInboxReceipt.findFirst({
      where: {
        ...tenant,
        id: revision.receiptId,
        installationId: channel.account.installationId,
        channelId: channel.id,
        kind: commerceOrderReceiptKind,
        state: "draft_created",
      },
      select: { payload: true, payloadHash: true },
    }));
  const input = commerceOrderImport.safeParse(receipt?.payload).data;
  const draftIds = new Set(
    links
      .filter((link) =>
        input?.lines.some(
          (line) => line.externalLineId === link.externalLineId,
        ),
      )
      .map((link) => link.draftLineId),
  );
  if (
    !input ||
    input.externalOrderId !== imported.externalOrderId ||
    (source.draftLineIds &&
      (!source.draftLineIds.length ||
        source.draftLineIds.some((id) => !id || !draftIds.has(id))))
  )
    return blocked("COMMERCE_SHIPMENT_ORIGIN_UNVERIFIED");

  const method = await resolveLifecycleMethod(
    tx,
    scope,
    channel.id,
    "shipping",
    input.shippingMethodRef,
    undefined,
    { approvedShipping: true },
  );
  if (!method) return blocked("COMMERCE_SHIPMENT_METHOD_UNMAPPED");
  if (method.targetId !== source.methodId)
    return blocked("COMMERCE_SHIPMENT_METHOD_CHANGED");
  return {
    status: "mapped",
    channelId: channel.id,
    methodId: method.targetId,
    methodVersion: method.targetVersion,
    revision: hash({
      channel,
      importId: imported.id,
      sourceRevision: revision?.sourceRevision,
      receipt: receipt?.payloadHash,
      method,
      orderRevision: source.orderRevision,
    }),
  } as const;
}
