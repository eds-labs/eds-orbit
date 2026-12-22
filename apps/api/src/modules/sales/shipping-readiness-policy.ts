import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesShippingReadinessPolicyInput } from "../../../../../packages/schemas/src/sales-shipping-readiness.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash, update } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { SALES_SHIPPING_READINESS_POLICY_KIND } from "./manifest.ts";
import { orderDocumentContext } from "./operations-context.ts";
import { READ, WRITE } from "./permissions.ts";
import { activeOrderPickLock } from "./pick-lock.ts";
import { orderOutstanding } from "./service.ts";
import { physicalLine } from "./set-fulfilment.ts";

const storedPolicy = z.strictObject({
  orderId: z.uuid(),
  partialDeliveryAllowed: z.boolean(),
});

function policyKey(s: Scope, orderId: string) {
  const workspaceId = s.workspaceId.toLowerCase();
  const projectId = s.projectId.toLowerCase();
  const bytes = Buffer.from(
    hash([
      SALES_SHIPPING_READINESS_POLICY_KIND,
      workspaceId,
      projectId,
      orderId,
    ]).slice(0, 32),
    "hex",
  );
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex");
  return {
    workspaceId,
    projectId,
    id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
  };
}

const policyIdentity = (s: Scope, orderId: string) => ({
  ...policyKey(s, orderId),
  kind: SALES_SHIPPING_READINESS_POLICY_KIND,
});

function policyView(
  row: { data: unknown; version: number } | null,
  orderId: string,
) {
  if (!row) return { partialDeliveryAllowed: false, policyVersion: 0 };
  const stored = storedPolicy.safeParse(row.data);
  if (!stored.success || stored.data.orderId !== orderId)
    throw new DomainError("SHIPPING_READINESS_POLICY_UNAVAILABLE", 409);
  return {
    partialDeliveryAllowed: stored.data.partialDeliveryAllowed,
    policyVersion: row.version,
  };
}

export async function readShippingReadinessPolicy(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  await requireModule(tx, s);
  authorize(s, READ);
  const order = await tx.financeSaleOrder.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: { id: true },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  const row = await tx.entity.findFirst({
    where: policyIdentity(s, order.id),
    select: { data: true, version: true },
  });
  return policyView(row, order.id);
}

export async function updateShippingReadinessPolicy(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const { expectedPolicyVersion, partialDeliveryAllowed } =
    salesShippingReadinessPolicyInput.parse(raw);
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant, id },
    select: {
      id: true,
      status: true,
      offerId: true,
      releaseVersion: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      directFulfillment: true,
      immediateSale: true,
      noChargeReplacement: true,
      destination: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  const unavailable = () =>
    new DomainError("SHIPPING_READINESS_POLICY_UNAVAILABLE", 409);
  if (
    order.status !== "open" ||
    (order.releaseVersion === null && order.offerId === null) ||
    order.directFulfillment ||
    order.immediateSale ||
    order.noChargeReplacement
  )
    throw unavailable();
  const { destination } = await orderDocumentContext(tx, s, order);
  if (destination?.kind !== "delivery") throw unavailable();
  const lines = await tx.financeSaleLine.findMany({
    where: { ...tenant, orderId: order.id },
    select: {
      id: true,
      itemId: true,
      setSnapshot: true,
      quantity: true,
      delivered: true,
      performed: true,
      canceled: true,
    },
  });
  if (
    !lines.some(
      (line) =>
        physicalLine(line) &&
        compareSalesQuantities(orderOutstanding(line), "0") > 0,
    )
  )
    throw unavailable();

  const identity = policyIdentity(s, order.id);
  const current = await tx.entity.findFirst({ where: identity });
  const previous = policyView(current, order.id);
  // Each persisted revision flips the setting, so only the preceding version can replay the last change.
  if (
    partialDeliveryAllowed === previous.partialDeliveryAllowed &&
    (expectedPolicyVersion === previous.policyVersion ||
      expectedPolicyVersion + 1 === previous.policyVersion)
  )
    return previous;
  const conflict = () =>
    new DomainError("SHIPPING_READINESS_POLICY_CONFLICT", 409);
  if (
    expectedPolicyVersion !== previous.policyVersion ||
    previous.policyVersion === 2_147_483_647
  )
    throw conflict();
  if (await activeOrderPickLock(tx, s, order.id))
    throw new DomainError("ORDER_PICK_HEADER_LOCKED", 409);

  const data = storedPolicy.parse({
    orderId: order.id,
    partialDeliveryAllowed,
  });
  const policyVersion = previous.policyVersion + 1;
  if (current) {
    try {
      await update(tx, s, current, data);
    } catch (error) {
      if (error instanceof DomainError && error.code === "VERSION_CONFLICT")
        throw conflict();
      throw error;
    }
  } else {
    const created = await tx.entity.createMany({
      data: { ...identity, data },
      skipDuplicates: true,
    });
    if (created.count !== 1) throw conflict();
    await tx.entityVersion.create({
      data: { ...tenant, entityId: identity.id, version: policyVersion, data },
    });
  }
  await audit(tx, s, "sales.shipping_readiness.policy_updated", order.id, {
    previousPartialDeliveryAllowed: previous.partialDeliveryAllowed,
    partialDeliveryAllowed,
    policyVersion,
  });
  return { partialDeliveryAllowed, policyVersion };
}
