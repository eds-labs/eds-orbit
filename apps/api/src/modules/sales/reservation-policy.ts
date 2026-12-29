import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  reservationAutomationInput,
  reservationPolicyDefinition,
  reservationPolicyInput,
  reservationPolicySimulation,
  reservationPolicyView,
  type ReservationFacts,
} from "../../../../../packages/schemas/src/sales-reservation-lifecycle.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, create, DomainError, update } from "../../shared.ts";
import { requireRunningProject } from "../erp-workflows/definitions.ts";
import { selectOfferPaymentConditions } from "./customer-conditions.ts";
import { requireModule } from "./gate.ts";
import { SALES_RESERVATION_SETTINGS_KIND } from "./manifest.ts";
import { SETTINGS } from "./permissions.ts";

export const HOUR = 60 * 60 * 1000;
export const reservationScope = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

export function wakeReservationScheduler(tx: DbTx, scope: Scope, next: Date) {
  return tx.$executeRaw`UPDATE "Project" SET "workDueAt" = ${next}
    WHERE id = ${scope.projectId}::uuid AND "workspaceId" = ${scope.workspaceId}::uuid
      AND ("workDueAt" IS NULL OR "workDueAt" > ${next})`;
}

export async function reservationSettings(tx: DbTx, scope: Scope) {
  const row = await tx.entity.findFirst({
    where: { ...reservationScope(scope), kind: SALES_RESERVATION_SETTINGS_KIND },
  });
  const enabled = !!(row && (row.data as { enabled?: unknown }).enabled === true);
  return { row, enabled, version: row?.version ?? 0 };
}

type Rule = z.infer<typeof reservationPolicyView>;

function policyView(row: Omit<Rule, "definition"> & { definition: unknown }): Rule {
  return reservationPolicyView.parse({ ...row, definition: row.definition });
}

export function matchingReservationPolicy<T extends Rule>(rules: T[], facts: ReservationFacts): T | undefined {
  return rules.find((rule) => rule.active && Object.entries(rule.definition.match).every(
    ([key, value]) => facts[key as keyof ReservationFacts] === value,
  ));
}

export function expiryFromPolicy(rule: Rule | undefined, at: Date) {
  if (rule?.definition.mode !== "duration" || rule.definition.hours === undefined) return null;
  return new Date(at.valueOf() + rule.definition.hours * HOUR);
}

export function checkAt(expiresAt: Date | null, lead: number | null, at: Date) {
  return expiresAt && new Date(Math.max(at.valueOf(), expiresAt.valueOf() - (lead ?? 0) * HOUR));
}

async function listActive(tx: DbTx, scope: Scope) {
  return tx.salesReservationPolicy.findMany({
    where: { ...reservationScope(scope), active: true },
    orderBy: { priority: "desc" },
  });
}

export async function selectReservationPolicy(tx: DbTx, scope: Scope, facts: ReservationFacts) {
  const rows = await listActive(tx, scope);
  return matchingReservationPolicy(rows.map((row) => ({ ...policyView(row), id: row.id })), facts);
}

export async function readReservationAdministration(tx: DbTx, scope: Scope, at = new Date()) {
  await authorizeReservationSettings(tx, scope);
  const keys = reservationScope(scope);
  const [settings, overdue, revisions] = await Promise.all([
    reservationSettings(tx, scope),
    tx.salesReservationBinding.count({
      where: { ...keys, status: "active", expiresAt: { lte: at } },
    }),
    tx.salesReservationPolicy.findMany({
      where: keys,
      distinct: ["ruleId"],
      orderBy: [{ ruleId: "asc" }, { revision: "desc" }],
      take: 100,
    }),
  ]);
  return { enabled: settings.enabled, version: settings.version, overdue,
    rules: revisions.map(policyView).sort((a, b) => b.priority - a.priority) };
}

async function authorizeReservationSettings(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  authorize(scope, SETTINGS);
}

export async function saveReservationAutomation(tx: DbTx, scope: Scope, raw: unknown, at = new Date()) {
  await authorizeReservationSettings(tx, scope);
  await requireRunningProject(tx, scope);
  const input = reservationAutomationInput.parse(raw);
  const previous = await reservationSettings(tx, scope);
  if (previous.version !== input.version)
    throw new DomainError("RESERVATION_SETTINGS_CHANGED", 409);
  if (input.enabled !== previous.enabled || !previous.row) {
    if (input.enabled && !input.resumeOverdue && await tx.salesReservationBinding.findFirst({
      where: { ...reservationScope(scope), status: "active", expiresAt: { lte: at } },
      select: { id: true },
    })) throw new DomainError("RESERVATION_CONFIRM_OVERDUE", 409);
    const data = { enabled: input.enabled };
    const stored = previous.row
      ? await update(tx, scope, previous.row, data)
      : await create(tx, scope, SALES_RESERVATION_SETTINGS_KIND, data);
    await audit(tx, scope, "sales.reservation.automation_changed", stored.id, {
      ...data, version: stored.version, resumeOverdue: input.resumeOverdue ?? false,
    });
    if (input.enabled) await wakeReservationScheduler(tx, scope, at);
  }
  return readReservationAdministration(tx, scope, at);
}

export async function saveReservationPolicy(tx: DbTx, scope: Scope, raw: unknown) {
  await authorizeReservationSettings(tx, scope);
  await requireRunningProject(tx, scope);
  const input = reservationPolicyInput.parse(raw);
  const keys = reservationScope(scope);
  const { customerGroupId, paymentMethodId } = input.definition.match;
  if (input.active && customerGroupId && !await tx.salesCustomerGroup.findFirst({
    where: { ...keys, id: customerGroupId, active: true }, select: { id: true },
  })) throw new DomainError("RESERVATION_CUSTOMER_GROUP_NOT_FOUND", 404);
  if (input.active && paymentMethodId) await selectOfferPaymentConditions(tx, scope, { methodId: paymentMethodId });
  const ruleId = input.ruleId ?? randomUUID();
  const current = await tx.salesReservationPolicy.findFirst({
    where: { ...keys, ruleId }, orderBy: { revision: "desc" },
  });
  if ((current?.revision ?? 0) !== input.revision || (input.ruleId && !current))
    throw new DomainError("RESERVATION_POLICY_CHANGED", 409);
  if (!current && (await tx.salesReservationPolicy.findMany({ where: keys, distinct: ["ruleId"], select: { ruleId: true }, take: 100 })).length >= 100)
    throw new DomainError("RESERVATION_POLICY_LIMIT", 409);
  if (input.active && await tx.salesReservationPolicy.findFirst({
    where: { ...keys, active: true, priority: input.priority, ruleId: { not: ruleId } },
  })) throw new DomainError("RESERVATION_POLICY_PRIORITY_USED", 409);

  if (current?.active)
    await tx.salesReservationPolicy.update({ where: { id: current.id }, data: { active: false } });
  const row = await tx.salesReservationPolicy.create({
    data: {
      ...keys, id: randomUUID(), ruleId, revision: input.revision + 1,
      active: input.active, priority: input.priority,
      definition: json(reservationPolicyDefinition.parse(input.definition)),
      createdBy: scope.userId,
    },
  });
  const settings = await reservationSettings(tx, scope);
  if (!settings.row) await create(tx, scope, SALES_RESERVATION_SETTINGS_KIND, { enabled: false });
  await audit(tx, scope, "sales.reservation.policy_changed", row.id, {
    ruleId, version: row.revision, active: row.active, priority: row.priority,
  });
  return policyView(row);
}

export async function simulateReservationPolicy(tx: DbTx, scope: Scope, raw: unknown) {
  await authorizeReservationSettings(tx, scope);
  const input = reservationPolicySimulation.parse(raw);
  const policy = await selectReservationPolicy(tx, scope, input.facts);
  return { policy: policy ?? null,
    expiresAt: expiryFromPolicy(policy, new Date(input.reservedAt))?.toISOString() ?? null };
}
