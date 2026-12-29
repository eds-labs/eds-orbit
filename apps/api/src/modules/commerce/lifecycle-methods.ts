import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { lifecycleInput, lifecycleMethodDecision, lifecycleMethodView } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import { registeredPermission } from "../../platform/modules/contributions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { readSalesShipmentMethodReadiness } from "../logistics/contract.ts";
import { commerceTenant } from "./contract.ts";
import { commerceNotFound } from "./records.ts";

export const lifecycleEnabled = () => loadConfig().ORBIT_COMMERCE_ORDER_LIFECYCLE === "true";
export type MethodKind = "shipping" | "payment";
const owner = (kind: MethodKind) => kind === "shipping" ? "logistics" : "finance";
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

export async function usesLifecycleMethods(tx: DbTx, scope: Scope, channelId: string) {
  if (lifecycleEnabled()) return true;
  return Boolean(await tx.commerceMethodRevision.findFirst({
    where: { ...commerceTenant(scope), channelId, approvedBy: { not: null } }, select: { id: true },
  }));
}


export async function assertLifecycleAccess(tx: DbTx, scope: Scope, module: string, operation: "read" | "write" | "settings") {
  await assertModuleEnabled(tx, scope, module);
  const permission = registeredPermission(`${module}.${operation}`);
  if (!permission) throw new DomainError("FORBIDDEN", 403);
  authorize(moduleScope(scope, module), permission);
}

async function currentTarget(tx: DbTx, scope: Scope, kind: MethodKind, id: string, kindOfPayment = "method", on = new Date().toISOString().slice(0, 10)) {
  await assertModuleEnabled(tx, scope, owner(kind));
  if (kind === "shipping")
    return (await readSalesShipmentMethodReadiness(tx, scope, id))?.methodVersion ?? null;
  const target = await tx.financePaymentCondition.findFirst({
    where: {
      ...commerceTenant(scope), id, kind: kindOfPayment, archivedAt: null,
      AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: day(on) } }] }, { OR: [{ validUntil: null }, { validUntil: { gte: day(on) } }] }],
    }, select: { version: true },
  });
  return target?.version ?? null;
}

function methodView(row: Awaited<ReturnType<DbTx["commerceMethodRevision"]["findFirstOrThrow"]>>, active: boolean) {
  const { externalRef, version, targetId, targetVersion, paymentTermId, paymentTermVersion, enabled, validFrom, validUntil, standard } = row;
  return lifecycleMethodView.parse({ externalRef, version, targetId, targetVersion, paymentTermId, paymentTermVersion, enabled, active,
    validFrom: validFrom?.toISOString().slice(0, 10) ?? null,
    validUntil: validUntil?.toISOString().slice(0, 10) ?? null, standard });
}

async function currentRows(tx: DbTx, scope: Scope, channelId: string, kind: MethodKind) {
  const where = { ...commerceTenant(scope), channelId, kind };
  const heads = await tx.commerceOrderMapping.findMany({ where, orderBy: { externalRef: "asc" }, take: 501 });
  if (heads.length > 500) throw new DomainError("COMMERCE_METHOD_LIMIT", 409);
  const revisions = await tx.commerceMethodRevision.findMany({
    where: { ...where, OR: heads.map(row => ({ mappingId: row.id, version: row.version })) },
  });
  const byMapping = new Map(revisions.map(row => [row.mappingId, row]));
  return heads.map(head => byMapping.get(head.id) ?? {
    ...head, mappingId: head.id, targetVersion: null, paymentTermId: null, paymentTermVersion: null, enabled: true, validFrom: null,
    validUntil: null, standard: false, approvedBy: null, approvedAt: new Date(0),
  });
}

export async function readLifecycleMethods(tx: DbTx, scope: Scope, channelId: string, kind: MethodKind) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = await currentRows(tx, scope, channelId, kind);
  return Promise.all(rows.map(async row => methodView(row, (await liveTargetVersion(tx, scope, kind, row, today)) !== null)));
}

export async function resolveLifecycleMethod(tx: DbTx, scope: Scope, channelId: string, kind: MethodKind, externalRef?: string, on = new Date().toISOString().slice(0, 10), options?: { approvedShipping: true }) {
  const at = day(on);
  const candidates = (await currentRows(tx, scope, channelId, kind)).filter(row =>
    row.enabled && (externalRef ? row.externalRef === externalRef : row.standard) &&
    (!row.validFrom || row.validFrom <= at) && (!row.validUntil || row.validUntil >= at));
  if (candidates.length !== 1) return null;
  const row = candidates[0]!;
  if (options?.approvedShipping) {
    if (kind !== "shipping" || !row.approvedBy || row.targetVersion === null) return null;
    const event = await tx.commerceLifecycleEvent.findFirst({
      where: { ...commerceTenant(scope), channelId, kind: "method", businessKey: hash([kind, row.externalRef]) },
      orderBy: { sequence: "desc" },
      select: { receiptId: true },
    });
    const report = event && await tx.commerceInboxReceipt.findFirst({
      where: { ...commerceTenant(scope), channelId, id: event.receiptId },
      select: { payload: true },
    });
    if (event && lifecycleInput.method.safeParse(report?.payload).data?.available !== true) return null;
  }
  const targetVersion = await liveTargetVersion(tx, scope, kind, row, on);
  return targetVersion === null ? null : { ...methodView(row, true), targetVersion };
}

async function liveTargetVersion(
  tx: DbTx, scope: Scope, kind: MethodKind, row: Awaited<ReturnType<typeof currentRows>>[number], on: string,
) {
  const at = day(on);
  if (!row.enabled || (row.validFrom && row.validFrom > at) || (row.validUntil && row.validUntil < at)) return null;
  const version = await currentTarget(tx, scope, kind, row.targetId);
  if (version === null || (row.targetVersion !== null && row.targetVersion !== version)) return null;
  if (row.paymentTermId) {
    const term = await currentTarget(tx, scope, "payment", row.paymentTermId, "term");
    if (term === null || (row.paymentTermVersion !== null && row.paymentTermVersion !== term)) return null;
  }
  return version;
}

export async function approveLifecycleMethod(tx: DbTx, scope: Scope, channelId: string, kind: MethodKind, externalRef: string, raw: unknown) {
  await assertLifecycleAccess(tx, scope, owner(kind), "settings");
  const input = lifecycleMethodDecision.parse(raw);
  if (kind === "shipping" && input.paymentTermId) throw new DomainError("VALIDATION_FAILED", 422);
  const where = { ...commerceTenant(scope), channelId, kind, externalRef };
  const previous = await tx.commerceOrderMapping.findFirst({ where });
  if (input.receiptId) {
    const event = await tx.commerceLifecycleEvent.findFirst({
      where: { ...commerceTenant(scope), channelId, kind: "method", businessKey: hash([kind, externalRef]) },
      orderBy: { sequence: "desc" },
    });
    if (event?.receiptId !== input.receiptId) throw commerceNotFound();
    const receipt = await tx.commerceInboxReceipt.findFirst({
      where: { ...commerceTenant(scope), channelId, id: input.receiptId, state: "needs_review" },
    });
    if (!receipt || (!lifecycleInput.method.parse(receipt.payload).available && input.enabled))
      throw new DomainError("COMMERCE_METHOD_REPORT_UNAVAILABLE", 409);
  }
  if ((previous?.version ?? 0) !== input.expectedRevision) throw new DomainError("STALE_VERSION", 409);
  const targetVersion = await currentTarget(tx, scope, kind, input.targetId, "method", input.validFrom);
  const paymentTermVersion = input.paymentTermId
    ? await currentTarget(tx, scope, "payment", input.paymentTermId, "term", input.validFrom) : null;
  if (input.enabled && (targetVersion === null || (input.paymentTermId && paymentTermVersion === null)))
    throw new DomainError("COMMERCE_METHOD_TARGET_UNAVAILABLE", 409);
  const validFrom = input.validFrom ? day(input.validFrom) : null;
  const validUntil = input.validUntil ? day(input.validUntil) : null;
  if (input.enabled && input.standard && (await currentRows(tx, scope, channelId, kind)).some(row =>
    row.enabled && row.standard && row.externalRef !== externalRef &&
    (!row.validUntil || !validFrom || row.validUntil >= validFrom) &&
    (!validUntil || !row.validFrom || validUntil >= row.validFrom)))
    throw new DomainError("COMMERCE_METHOD_STANDARD_OVERLAP", 409);
  const mapping = previous
    ? await tx.commerceOrderMapping.update({ where: { id: previous.id }, data: { targetId: input.targetId, version: { increment: 1 } } })
    : await tx.commerceOrderMapping.create({ data: { ...ids(scope), ...where, targetId: input.targetId } });
  const saved = await tx.commerceMethodRevision.create({ data: {
    ...ids(scope), ...where, mappingId: mapping.id, version: mapping.version, targetId: input.targetId, targetVersion,
    paymentTermId: input.paymentTermId, paymentTermVersion, enabled: input.enabled, validFrom, validUntil, standard: input.standard, approvedBy: scope.userId,
  } });
  await audit(tx, scope, "commerce.method.approved", mapping.id, { channelId, kind, version: mapping.version });
  if (input.receiptId) await tx.commerceInboxReceipt.update({ where: { id: input.receiptId }, data: {
    state: "applied", errorCode: null, revision: { increment: 1 }, result: { mappingId: mapping.id, version: mapping.version },
  } });
  return methodView(saved, (await liveTargetVersion(tx, scope, kind, saved, new Date().toISOString().slice(0, 10))) !== null);
}
